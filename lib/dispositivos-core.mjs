// Tokens de subida (`vts_…`): credencial opaca para la línea de comandos. Solo valen para la lista blanca de
// lib/alcance-subida.mjs. Los emite crearTokenSubida (formulario de /auth/dispositivos, solo con sesión de navegador).
// Esquema en migrations/0002_tokens.sql. El primer argumento de las funciones del almacén es el binding D1 (env.DB).
//
// - En D1 solo se guarda el SHA-256 del token.
// - Revocar y anotar el último uso son cada uno UNA sentencia condicionada: una escritura tardía no puede resucitar
//   un token revocado.
// - Ningún error de este módulo lleva el token ni el mensaje de D1.
// - El reloj se lee con Date.now() en el momento de usarlo.
// Sin imports de node:* ni paquetes: corre en workerd (Buffer sí, por nodejs_compat).
import { COOKIE } from "./sesion.mjs";

const VIDA_TOKEN_MS = 30 * 864e5;
const HORA_MS = 3_600_000;
const PREFIJO_SUBIDA = "vts_";
// Tope de tokens de subida vivos por login.
export const MAX_TOKENS_SUBIDA = 5;
// Id público de una fila de `tokens` (el mismo patrón que valida el formulario de revocación).
const RE_ID_PUBLICO = /^[A-Za-z0-9_-]{16,64}$/;

const RE_TOKEN = /^vts_[A-Za-z0-9_-]{43}$/;
// La única fila que vale: prefijo del token → `tipo` y `alcance` exactos. Cualquier otra combinación es un token inválido.
const FILAS_VALIDAS = new Map([["vts_", { tipo: "subida", alcance: "subida" }]]);
// Controles C0/C1, separadores de línea y marcas de dirección: el nombre se muestra tal cual en la lista de tokens.
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;

const enc = new TextEncoder();
const aleatorio = (bytes) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
const sha256hex = async (texto) => Buffer.from(await crypto.subtle.digest("SHA-256", enc.encode(texto))).toString("hex");

// Devuelve el nombre recortado o null si no vale.
export function nombreValido(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length >= 1 && t.length <= 60 && !CONTROL.test(t) ? t : null;
}

// ---------- Tokens de subida ----------

const filaPublica = (f) => ({
  id: f.id,
  nombre: f.nombre,
  creado: Number(f.creado),
  ultimoUso: f.ultimo_uso === null || f.ultimo_uso === undefined ? null : Number(f.ultimo_uso),
  expira: Number(f.expira),
});

// Tokens de subida vivos de un login (sin distinguir mayúsculas), el más reciente primero. Mismo criterio que la
// cuenta del tope de crearTokenSubida (`tipo = 'subida'`). Ni el hash ni la plataforma salen de aquí.
export async function listarTokensSubida(db, login) {
  if (typeof login !== "string" || !login) return [];
  const { results } = await db
    .prepare("SELECT id, nombre, creado, ultimo_uso, expira FROM tokens WHERE lower(login) = ? AND tipo = 'subida' AND expira > ? ORDER BY creado DESC, id")
    .bind(login.toLowerCase(), Date.now())
    .all();
  return (results ?? []).map(filaPublica);
}

// Crea un token de subida (`vts_…`) para ese login. `id` es el id público de la fila: lo generó el servidor al pintar
// el formulario, así que un mismo formulario solo puede crear un token. Devuelve:
//   { estado: "creado", token, expira }  única vez que el token existe en claro: en D1 solo queda su SHA-256
//   { estado: "repetido" }               ya hay una fila con ese id (el formulario se reenvió)
//   { estado: "tope" }                   el login ya tiene MAX_TOKENS_SUBIDA vivos
// La purga y el alta van en un batch (una transacción). La cuenta de vivos, la comprobación del id y la inserción son
// UNA sentencia: dos envíos simultáneos no pasan del tope ni crean dos filas con el mismo id. La purga solo borra los
// tokens de subida caducados de ese login. Lanza si falla D1 o si los argumentos no valen (no se crea nada).
export async function crearTokenSubida(db, { login, nombre, id } = {}) {
  if (typeof login !== "string" || !login) throw new Error("Login inválido");
  const limpio = nombreValido(nombre);
  if (limpio === null) throw new Error("Nombre inválido");
  if (typeof id !== "string" || !RE_ID_PUBLICO.test(id)) throw new Error("Id inválido");
  const minusculas = login.toLowerCase();
  const token = PREFIJO_SUBIDA + aleatorio(32);
  const hash = await sha256hex(token);
  const ahora = Date.now();
  const expira = ahora + VIDA_TOKEN_MS;
  const [, alta] = await db.batch([
    db.prepare("DELETE FROM tokens WHERE lower(login) = ? AND tipo = 'subida' AND expira <= ?").bind(minusculas, ahora),
    db
      .prepare(
        "INSERT INTO tokens (hash, id, login, nombre, plataforma, tipo, alcance, creado, ultimo_uso, expira) " +
          "SELECT ?, ?, ?, ?, 'cli', 'subida', 'subida', ?, NULL, ? " +
          "WHERE (SELECT count(*) FROM tokens WHERE lower(login) = ? AND tipo = 'subida' AND expira > ?) < ? " +
          "AND NOT EXISTS (SELECT 1 FROM tokens WHERE id = ?)",
      )
      .bind(hash, id, login, limpio, ahora, expira, minusculas, ahora, MAX_TOKENS_SUBIDA, id),
  ]);
  if (Number(alta?.meta?.changes ?? 0) === 1) return { estado: "creado", token, expira };
  // No se insertó nada: se mira por qué. Si el id ya existe, el formulario se reenvió; en cualquier otro caso, tope.
  const usado = await db.prepare("SELECT 1 AS usado FROM tokens WHERE id = ?").bind(id).first();
  return { estado: usado ? "repetido" : "tope" };
}

// Borra el token solo si es de ese login, en una sola sentencia. false si no existe o es de otro.
export async function revocarDispositivo(db, login, id) {
  if (typeof login !== "string" || !login || typeof id !== "string" || !id) return false;
  const r = await db.prepare("DELETE FROM tokens WHERE id = ? AND lower(login) = ?").bind(id, login.toLowerCase()).run();
  return Number(r?.meta?.changes ?? 0) > 0;
}

export const borradoDeTokens = (db, login) => db.prepare("DELETE FROM tokens WHERE lower(login) = ?").bind(login.toLowerCase());

// Borra todos los tokens de un login (quien pierde el acceso), en una sola sentencia y por igualdad. Devuelve cuántos.
export async function revocarTodos(db, login) {
  if (typeof login !== "string" || !login) return 0;
  const r = await borradoDeTokens(db, login).run();
  return Number(r?.meta?.changes ?? 0);
}

// ---------- Authorization: Bearer ----------

// Resultado de mirar la cabecera Authorization de una petición:
//   { estado: "ninguno" }        no hay esquema Bearer: sigue el flujo de cookie
//   { estado: "ok", login, id, tipo, alcance }  token vivo (id público; el hash no sale de este módulo). `tipo` y
//                                `alcance` son siempre los de FILAS_VALIDAS
//   { estado: "invalido" }       desconocido, mal formado, vacío, revocado, caducado, o con un `tipo` o `alcance`
//                                que no cuadra con su prefijo (no se distingue)
//   { estado: "ambos" }          llegó también la cookie de sesión
//   { estado: "no-disponible" }  sin binding DB o D1 falló: falla cerrado
const memo = new WeakMap(); // Request → Promise<resultado>: Worker + core hacen una sola lectura de D1 por petición
const validadas = new WeakMap(); // Request → hash del token: solo las que se comprobaron contra D1 y estaban vivas
const porLaPuerta = new WeakSet(); // Request con token que la puerta de manejarLogin dejó pasar

// La cookie de sesión cuenta con cualquier valor (también vacío o mal codificado); otras cookies no.
function traeCookieSesion(request) {
  for (const parte of (request.headers.get("cookie") || "").split(";")) {
    const i = parte.indexOf("=");
    if ((i < 0 ? parte : parte.slice(0, i)).trim() === COOKIE) return true;
  }
  return false;
}

async function resolver(request, env) {
  const m = /^bearer(?:\s+(.*))?$/is.exec((request.headers.get("authorization") || "").trim());
  if (!m) return { estado: "ninguno" };
  if (traeCookieSesion(request)) return { estado: "ambos" };
  const token = (m[1] ?? "").trim();
  // Sin forma de token no se consulta D1.
  if (!RE_TOKEN.test(token)) return { estado: "invalido" };
  const db = env?.DB;
  if (!db) return { estado: "no-disponible" };
  let hash, fila, ahora;
  try {
    hash = await sha256hex(token);
    fila = await db.prepare("SELECT id, login, tipo, alcance, expira, ultimo_uso FROM tokens WHERE hash = ?").bind(hash).first();
    ahora = Date.now();
  } catch {
    return { estado: "no-disponible" };
  }
  if (!fila || typeof fila.login !== "string" || !fila.login || !(Number(fila.expira) > ahora)) return { estado: "invalido" };
  // Falla cerrado: el prefijo decide qué fila se espera y la comparación es exacta. Una fila rechazada no anota nada.
  const esperada = FILAS_VALIDAS.get(token.slice(0, 4));
  if (!esperada || fila.tipo !== esperada.tipo || fila.alcance !== esperada.alcance) return { estado: "invalido" };
  // Último uso: como mucho una escritura por hora y por token, y solo si la fila leída lo pide. La condición va en la
  // propia sentencia, así que si el token se revocó entretanto no se toca nada. Un fallo aquí no tumba la petición.
  const corte = ahora - HORA_MS;
  if (fila.ultimo_uso === null || fila.ultimo_uso === undefined || Number(fila.ultimo_uso) <= corte) {
    try {
      await db.prepare("UPDATE tokens SET ultimo_uso = ? WHERE hash = ? AND (ultimo_uso IS NULL OR ultimo_uso <= ?)").bind(ahora, hash, corte).run();
    } catch {}
  }
  validadas.set(request, hash);
  return { estado: "ok", login: fila.login, id: typeof fila.id === "string" ? fila.id : null, tipo: esperada.tipo, alcance: esperada.alcance };
}

export function resolverBearer(request, env) {
  let p = memo.get(request);
  if (!p) memo.set(request, (p = resolver(request, env).catch(() => ({ estado: "no-disponible" }))));
  return p;
}

// true solo si ESTA petición ya pasó por resolverBearer con un token vivo. Llevar la cabecera no basta.
export const validadaConBearer = (request) => validadas.has(request);

// Marca de «pasó la puerta de alcance»: la pone manejarLogin cuando la lista blanca admite ESTA petición y la exige
// exigirSesion a todo token. Solo se puede marcar una petición ya validada con un token vivo.
export function marcarPuerta(request) {
  if (validadas.has(request)) porLaPuerta.add(request);
}
export const pasoPuerta = (request) => porLaPuerta.has(request);

// Revoca el token con el que se autenticó ESTA petición: una sola sentencia, por su hash. No acepta ningún id: un
// token solo puede revocarse a sí mismo. Devuelve:
//   "no-identificado"  la petición no pasó por resolverBearer con un token vivo: no se toca D1
//   "revocado"         el DELETE borró la fila
//   "ya-revocado"      la petición estaba identificada pero la fila ya no existía
// Lanza solo si falla D1 (el token sigue vivo).
export async function revocarPropio(request, env) {
  const hash = validadas.get(request);
  if (typeof hash !== "string" || !hash) return "no-identificado";
  const r = await env.DB.prepare("DELETE FROM tokens WHERE hash = ?").bind(hash).run();
  return Number(r?.meta?.changes ?? 0) > 0 ? "revocado" : "ya-revocado";
}
