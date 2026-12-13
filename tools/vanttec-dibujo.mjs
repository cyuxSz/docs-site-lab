#!/usr/bin/env node
// CLI vanttec-dibujo: entrar, salir, estado y subir un adjunto (.drawio, .svg, .kicad_sch, .kicad_pcb).
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { statSync, readFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PORTAL_POR_DEFECTO, rutaToken, tokenValido, validarPortal } from "./dibujo/config.mjs";
import { leerToken, guardarToken, borrarToken, existeArchivo } from "./dibujo/almacen.mjs";
import { ErrorCli, pedir, descargar, mensajeHttp } from "./dibujo/api.mjs";
import { sanearNombre, extension, TIPOS } from "../lib/archivos-nombre.mjs";
import { tipoPorContenido, TIPOS_SUBIDA } from "../lib/contenido-subida.mjs";
import { limpiarTexto, ocultarTokens } from "./dibujo/texto.mjs";
import { cargarReglas, SLUG, UUID_MIN } from "./dibujo/diagrama.mjs";
import { comandoAbrir, entornoHijo, lanzarSeparado } from "./dibujo/lanzar.mjs";
import { detectarDrawio, exportarSvg } from "./dibujo/drawio.mjs";
import { resolverCarpeta, comprobarDestino, nombreDescarga } from "./dibujo/rutas.mjs";
import { baseDe, rutaManifiesto, leerManifiesto, escribirManifiesto, serializar, estadoDestino, guardarFuente } from "./dibujo/manifiesto.mjs";

const VAR_TOKEN = "VANTTEC_DIBUJO_TOKEN";
const USO_SUBIR = "subir <archivo> [--proyecto <proyecto> --disciplina <disciplina>] [--pagina <slug> [--svg <archivo.svg>] [--reemplazar <uuid>]] [--portal <url>]";
const USO_LISTA = "lista --proyecto <proyecto> --disciplina <disciplina> [--pagina <slug>] [--portal <url>]";
const USO_ABRIR = "abrir <página> --proyecto <proyecto> --disciplina <disciplina> [--fuente <uuid>] [--carpeta <dir>] [--forzar] [--portal <url>]";

const AYUDA = `vanttec-dibujo: sube diagramas y esquemas al portal de documentación.

Uso:
  node tools/vanttec-dibujo.mjs entrar [--portal <url>]   Guarda el token de subida (vts_) leído de stdin o de un prompt sin eco
  node tools/vanttec-dibujo.mjs salir [--portal <url>]    Revoca el token y borra el archivo local
  node tools/vanttec-dibujo.mjs estado [--portal <url>]   Muestra la sesión actual
  node tools/vanttec-dibujo.mjs ${USO_LISTA}
                                                          Sin --pagina: una línea «slug<TAB>título» por página. Con --pagina: «fuente<TAB>editor<TAB>título» por diagrama
  node tools/vanttec-dibujo.mjs ${USO_ABRIR}
                                                          Baja la fuente .drawio de la página a <carpeta>/<página>/ (con su manifiesto) y la abre con la app del sistema
  node tools/vanttec-dibujo.mjs ${USO_SUBIR}
                                                          Tipos admitidos: ${TIPOS_SUBIDA.join(", ")}
  node tools/vanttec-dibujo.mjs ayuda | --help | -h

Opciones:
  --portal <url>    Portal (por defecto ${PORTAL_POR_DEFECTO}; también VANTTEC_DIBUJO_PORTAL). Solo https, salvo localhost.
  --proyecto <p>    Proyecto de destino (subir)
  --disciplina <d>  Disciplina de destino (subir)
  --pagina <slug>   Sube un .drawio con su .svg y lo pone en esa página (acción diagrama); sin esta opción es un adjunto suelto
  --svg <archivo>   SVG del diagrama (con --pagina). Sin --svg se busca <base>.svg junto al .drawio
  --reemplazar <uuid>  UUID (minúsculas) de la fuente del bloque que se cambia (con --pagina); sin él se añade al final
  --fuente <uuid>   Fuente (.drawio) que se baja con abrir, si la página tiene varios diagramas de draw.io
  --carpeta <dir>   Carpeta de destino de abrir (por defecto el directorio actual; siempre dentro de él)
  --forzar          Con abrir, reemplaza el .drawio y su manifiesto si ya existen

Manifiesto:
  abrir deja junto al .drawio un <base>.vanttec.json (portal, proyecto, disciplina, pagina, fuente, version; nunca el token).
  subir <archivo.drawio> lo lee y completa --proyecto, --disciplina, --pagina y --reemplazar; tras aplicar lo actualiza.
  Con manifiesto, subir sube el diagrama a esa página aunque no se escriba --pagina. Los argumentos explícitos ganan.

draw.io Desktop:
  Con --pagina y sin --svg, subir exporta el SVG con draw.io Desktop (-x -f svg) si lo encuentra (PATH o su carpeta de instalación);
  si no, usa <base>.svg junto al .drawio, y si tampoco existe hay que dar --svg.
  VANTTEC_DIBUJO_DRAWIO=<ruta absoluta> usa ese draw.io; VANTTEC_DIBUJO_DRAWIO=ninguno no lo busca.
  VANTTEC_DIBUJO_ABRIR=<ruta absoluta> abre los archivos de abrir con ese programa; VANTTEC_DIBUJO_ABRIR=ninguno no abre nada.

Token:
  Emite un token de subida (vts_) en <portal>/auth/dispositivos. Nunca se pasa como argumento:
  entrar lo lee de stdin o lo pide sin eco. Para usarlo sin guardarlo, define ${VAR_TOKEN}.`;

// ---------- salida (con redacción de cualquier token conocido) ----------
const secretos = new Set();
function recordar(token) {
  if (typeof token === "string" && token.length > 4) secretos.add(token).add(token.slice(4));
}
function limpio(texto) {
  let s = String(texto);
  for (const t of secretos) s = s.split(t).join("[oculto]");
  return s.replace(/vt[ds]_[A-Za-z0-9_-]{10,}/g, "[oculto]");
}
const out = (t) => process.stdout.write(limpio(t) + "\n");
const err = (t) => process.stderr.write(limpio(t) + "\n");

// ---------- argumentos ----------
function revisarArgv(args) {
  for (const a of args) {
    if (a === "--token" || a.startsWith("--token=") || /vt[ds]_[A-Za-z0-9_-]{8,}/.test(a)) {
      throw new ErrorCli("El token no se pasa como argumento (queda en el historial y en la lista de procesos). Usa `entrar`, que lo lee de stdin o lo pide sin eco.");
    }
  }
}

function parsear(args, conocidas, uso, sinValor = []) {
  const opciones = {};
  const posicionales = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      if (!conocidas.includes(a) && !sinValor.includes(a)) throw new ErrorCli(`Opción desconocida: ${a.slice(0, 30)}.`, { uso });
      if (sinValor.includes(a)) {
        if (a in opciones) throw new ErrorCli(`La opción ${a} está repetida.`, { uso });
        opciones[a] = true;
        continue;
      }
      const v = args[i + 1];
      if (v === undefined || v.startsWith("--")) throw new ErrorCli(`La opción ${a} necesita un valor.`, { uso });
      if (a in opciones) throw new ErrorCli(`La opción ${a} está repetida.`, { uso });
      opciones[a] = v;
      i++;
    } else posicionales.push(a);
  }
  return { opciones, posicionales };
}

function portalSolicitado(opciones) {
  const texto = opciones["--portal"] ?? (process.env.VANTTEC_DIBUJO_PORTAL || undefined);
  if (texto === undefined) return null;
  try {
    return validarPortal(texto);
  } catch (e) {
    throw new ErrorCli(e.message);
  }
}

// ---------- token ----------
const RUTA = () => rutaToken({ plataforma: process.platform, env: process.env, home: homedir() });

// Devuelve {token, portal, origen} o null si no hay sesión.
function resolverSesion(opciones) {
  const solicitado = portalSolicitado(opciones);
  const deVar = process.env[VAR_TOKEN];
  if (deVar) {
    if (!tokenValido(deVar)) {
      throw new ErrorCli(`${VAR_TOKEN} no tiene un formato válido: hace falta un token de subida que empiece por vts_ (se emite en /auth/dispositivos).`);
    }
    recordar(deVar);
    return { token: deVar, portal: solicitado ?? PORTAL_POR_DEFECTO, origen: `variable ${VAR_TOKEN}` };
  }
  const ruta = RUTA();
  const g = leerToken(ruta);
  if (!g) return null;
  recordar(g.token);
  let guardado;
  try {
    guardado = validarPortal(g.portal);
  } catch {
    throw new ErrorCli("El portal guardado en el archivo del token no es válido. Ejecuta `salir` y vuelve a `entrar`.");
  }
  if (solicitado && solicitado !== guardado) {
    throw new ErrorCli(`El token guardado pertenece a otro portal (${guardado}) y no se envía a ${solicitado}. Ejecuta \`salir\` y vuelve a \`entrar\` con ese portal.`);
  }
  return { token: g.token, portal: guardado, origen: `archivo ${ruta}` };
}

function exigirSesion(opciones) {
  const s = resolverSesion(opciones);
  if (!s) throw new ErrorCli("Sin sesión. Ejecuta `entrar` para guardar un token de subida.");
  return s;
}

function validarFormato(token) {
  if (tokenValido(token)) return;
  if (typeof token === "string" && token.startsWith("vtd_")) {
    throw new ErrorCli("Ese es un token de dispositivo (vtd_), de alcance completo, y no se acepta. Hace falta un token de subida (vts_) emitido en /auth/dispositivos.");
  }
  throw new ErrorCli("Token no válido: debe ser un token de subida que empiece por vts_ (se emite en /auth/dispositivos).");
}

// ---------- entrada del token ----------
function leerStdin() {
  return new Promise((ok) => {
    let buf = "";
    let hecho = false;
    const fin = () => {
      if (hecho) return;
      hecho = true;
      process.stdin.removeAllListeners("data");
      process.stdin.pause();
      ok(buf.split(/\r?\n/, 1)[0].trim());
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => {
      buf += d;
      if (buf.includes("\n") || buf.length > 4096) fin();
    });
    process.stdin.on("end", fin);
    process.stdin.on("error", fin);
  });
}

function pedirSinEco() {
  return new Promise((ok, mal) => {
    process.stderr.write("Token de subida (vts_…, no se muestra): ");
    let buf = "";
    const stdin = process.stdin;
    const terminar = (fn) => {
      stdin.setRawMode(false);
      stdin.removeListener("data", alDato);
      stdin.pause();
      process.stderr.write("\n");
      fn();
    };
    const alDato = (d) => {
      for (const c of d.toString("utf8")) {
        if (c === "\x03" || c === "\x04") return terminar(() => mal(new ErrorCli("Cancelado.")));
        if (c === "\r" || c === "\n") return terminar(() => ok(buf.trim()));
        if (c === "\x7f" || c === "\b") buf = buf.slice(0, -1);
        else if (c >= " ") buf += c;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", alDato);
  });
}

// ---------- comandos ----------
async function entrar(args) {
  const { opciones, posicionales } = parsear(args, ["--portal"]);
  if (posicionales.length) throw new ErrorCli("`entrar` no recibe argumentos; el token se lee de stdin.");
  const portal = portalSolicitado(opciones) ?? PORTAL_POR_DEFECTO;
  const token = process.stdin.isTTY ? await pedirSinEco() : await leerStdin();
  recordar(token);
  validarFormato(token);
  const r = await pedir(portal, "/auth/me", { token });
  if (r.status !== 200) throw new ErrorCli(mensajeHttp(r));
  if (typeof r.json?.login !== "string" || !r.json.login) throw new ErrorCli("Respuesta inesperada del portal: no devolvió el login.");
  guardarToken(RUTA(), { portal, token });
  out(`Sesión iniciada como ${limpiarTexto(r.json.login)} en ${portal}`);
}

async function estado(args) {
  const { opciones, posicionales } = parsear(args, ["--portal"]);
  if (posicionales.length) throw new ErrorCli("`estado` no recibe argumentos.");
  const s = exigirSesion(opciones);
  const r = await pedir(s.portal, "/auth/me", { token: s.token });
  if (r.status !== 200) throw new ErrorCli(mensajeHttp(r));
  if (typeof r.json?.login !== "string") throw new ErrorCli("Respuesta inesperada del portal: no devolvió el login.");
  out(`Sesión: ${limpiarTexto(r.json.login)}`);
  out(`Portal: ${s.portal}`);
  out(`Token: ${s.origen}`);
  out(`Caducidad: no disponible desde la CLI; consúltala en ${s.portal}/auth/dispositivos`);
}

async function revocar(portal, token) {
  try {
    const r = await pedir(portal, "/auth/app/revocar", { metodo: "POST", token });
    if (r.status === 200 || r.status === 401) return null;
    return mensajeHttp(r);
  } catch (e) {
    return e instanceof ErrorCli ? e.message : "No se pudo revocar el token.";
  }
}

async function salir(args) {
  const { opciones, posicionales } = parsear(args, ["--portal"]);
  if (posicionales.length) throw new ErrorCli("`salir` no recibe argumentos.");
  const ruta = RUTA();
  const hayArchivo = existeArchivo(ruta);
  const g = hayArchivo ? leerToken(ruta) : null;
  let solicitado = null;
  const problemas = [];
  try {
    solicitado = portalSolicitado(opciones);
  } catch (e) {
    problemas.push(e.message);
  }
  const deVar = process.env[VAR_TOKEN] || null;
  const objetivos = [];
  if (g) {
    recordar(g.token);
    try {
      objetivos.push({ portal: validarPortal(g.portal), token: g.token });
    } catch {
      problemas.push("El portal guardado en el archivo no es válido; no se pudo revocar ese token.");
    }
  }
  if (deVar) {
    recordar(deVar);
    if (!tokenValido(deVar)) problemas.push(`${VAR_TOKEN} no tiene formato vts_; no se revocó.`);
    else if (!objetivos.some((o) => o.token === deVar)) objetivos.push({ portal: solicitado ?? PORTAL_POR_DEFECTO, token: deVar });
  }
  if (!hayArchivo && !deVar && !problemas.length) return out("No había sesión.");
  let fallo = problemas.length > 0;
  for (const p of problemas) err(p);
  for (const o of objetivos) {
    const motivo = await revocar(o.portal, o.token);
    if (motivo) {
      fallo = true;
      err(motivo);
      err(`El token sigue vivo hasta que lo revoques en ${o.portal}/auth/dispositivos o caduque.`);
    }
  }
  if (hayArchivo) {
    try {
      borrarToken(ruta);
    } catch {
      err("No se pudo borrar el archivo del token.");
      fallo = true;
    }
  }
  if (deVar) err(`Recuerda quitar la variable ${VAR_TOKEN} de tu entorno.`);
  if (fallo) process.exitCode = 1;
  else out(!objetivos.length ? "Sesión cerrada." : hayArchivo ? "Sesión cerrada: token revocado y archivo borrado." : "Sesión cerrada: token revocado.");
}

// Valida y lee un archivo local: tipo por extensión, tamaño y contenido. Todo antes de cualquier petición.
function cargarArchivo(ruta, { permitidas, errorTipo }) {
  const nombre = sanearNombre(basename(ruta));
  const ext = extension(nombre);
  if (!ext || !permitidas.includes(ext)) throw new ErrorCli(errorTipo);
  let st;
  try {
    st = statSync(ruta);
  } catch {
    throw new ErrorCli(`El archivo ${nombre} no existe o no se pudo leer.`);
  }
  if (!st.isFile()) throw new ErrorCli(`La ruta de ${nombre} no es un archivo regular.`);
  if (st.size < 1) throw new ErrorCli(`El archivo ${nombre} está vacío.`);
  const tope = TIPOS[ext].max;
  if (st.size > tope) throw new ErrorCli(`El archivo ${nombre} es demasiado grande: el tope para .${ext} es ${Math.floor(tope / 1048576)} MB.`);
  let datos;
  try {
    datos = readFileSync(ruta);
  } catch {
    throw new ErrorCli(`El archivo ${nombre} no existe o no se pudo leer.`);
  }
  if (datos.length < 1 || datos.length > tope) throw new ErrorCli(`El archivo ${nombre} cambió mientras se leía.`);
  if (tipoPorContenido(datos) !== ext) throw new ErrorCli(`El contenido de ${nombre} no corresponde al tipo .${ext}.`);
  return { nombre, ext, datos };
}

function subirAdjunto(s, opciones, id, { nombre, datos }) {
  return pedir(s.portal, "/api/archivos", {
    metodo: "POST",
    token: s.token,
    query: { proyecto: opciones["--proyecto"], disciplina: opciones["--disciplina"], id, nombre },
    cuerpo: datos,
    cabeceras: { "content-type": "application/octet-stream" },
  });
}

async function subirSuelto(opciones, ruta) {
  const f = cargarArchivo(ruta, { permitidas: TIPOS_SUBIDA, errorTipo: `Tipo de archivo no permitido. Tipos admitidos: ${TIPOS_SUBIDA.join(", ")}.` });
  const s = exigirSesion(opciones);
  const id = randomUUID();
  const r = await subirAdjunto(s, opciones, id, f);
  if (r.status !== 201) throw new ErrorCli(mensajeHttp(r));
  // Lo que coincide con lo que envió la CLI se imprime tal cual; cualquier otro valor es texto del servidor.
  const delServidor = (v, local) => (v === local ? local : ocultarTokens(limpiarTexto(v)));
  out(`Subido: ${typeof r.json?.nombre === "string" ? delServidor(r.json.nombre, f.nombre) : f.nombre}`);
  out(`id: ${typeof r.json?.id === "string" ? delServidor(r.json.id, id) : ""}`);
}

async function leerPagina(s, opciones, slug) {
  const r = await pedir(s.portal, "/api/hardware", {
    token: s.token,
    query: { proyecto: opciones["--proyecto"], disciplina: opciones["--disciplina"], pagina: slug },
  });
  if (r.status === 404) throw new ErrorCli(`La página ${slug} no existe (o el proyecto o la disciplina).`);
  if (r.status !== 200) throw new ErrorCli(mensajeHttp(r, "hardware"));
  if (r.grande) throw new ErrorCli("La respuesta del portal es demasiado grande.");
  const p = r.json?.pagina;
  if (typeof p?.md !== "string" || !Number.isInteger(p?.version) || p.version < 1) throw new ErrorCli("Respuesta inesperada del portal al leer la página.");
  return { md: p.md, version: p.version };
}

const MAX_REINTENTOS = 2;

// Exporta el .drawio a SVG con draw.io Desktop en un directorio temporal propio y lo valida como cualquier SVG.
async function exportarConDrawio(dr, ruta) {
  const entrada = resolve(ruta);
  const tmp = mkdtempSync(join(tmpdir(), "vanttec-dibujo-"));
  try {
    const salida = join(tmp, "salida.svg");
    await exportarSvg(dr, entrada, salida, { env: entornoHijo(process.env, [...secretos]) });
    try {
      if (!statSync(salida).isFile()) throw new Error("no es un archivo");
    } catch {
      throw new ErrorCli("draw.io Desktop terminó sin dejar ningún SVG.");
    }
    let svg;
    try {
      svg = cargarArchivo(salida, { permitidas: ["svg"], errorTipo: "draw.io Desktop no dejó un .svg." });
    } catch (e) {
      throw e instanceof ErrorCli ? new ErrorCli(`El SVG que dejó draw.io Desktop no sirve: ${e.message}`) : e;
    }
    return { ...svg, nombre: sanearNombre(`${baseDe(ruta)}.svg`) };
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* nada */ }
  }
}

async function subirDiagrama(opciones, ruta, { sesion = null, manifiesto = null } = {}) {
  const slug = opciones["--pagina"];
  if (!SLUG.test(slug)) throw new ErrorCli("--pagina no es válido: la página usa minúsculas, números y guiones (máximo 60 caracteres).");
  const reemplazar = opciones["--reemplazar"] ?? null;
  if (reemplazar !== null && !UUID_MIN.test(reemplazar)) throw new ErrorCli("--reemplazar tiene que ser un UUID en minúsculas (el de la fuente del bloque).");
  const drawio = cargarArchivo(ruta, { permitidas: ["drawio"], errorTipo: "Con --pagina el archivo principal tiene que ser un .drawio." });
  let s = sesion;
  let svg;
  if (opciones["--svg"] !== undefined) {
    svg = cargarArchivo(opciones["--svg"], { permitidas: ["svg"], errorTipo: "--svg tiene que ser un archivo .svg." });
  } else {
    // Con draw.io Desktop se exporta siempre (el <base>.svg de al lado puede estar viejo respecto al .drawio).
    const dr = detectarDrawio({ plataforma: process.platform, env: process.env });
    if (dr) {
      s ??= exigirSesion(opciones);
      svg = await exportarConDrawio(dr, ruta);
    } else {
      const rutaSvg = join(dirname(ruta), `${baseDe(ruta)}.svg`);
      let existe = false;
      try {
        existe = statSync(rutaSvg).isFile();
      } catch { /* no existe */ }
      if (!existe) {
        throw new ErrorCli(`No hay SVG junto al .drawio (se buscó ${basename(rutaSvg)}) y no se encontró draw.io Desktop para exportarlo. Indica uno con --svg <archivo.svg>.`);
      }
      svg = cargarArchivo(rutaSvg, { permitidas: ["svg"], errorTipo: "--svg tiene que ser un archivo .svg." });
    }
  }
  s ??= exigirSesion(opciones);
  const reglas = await cargarReglas();

  let pagina;
  try {
    pagina = await leerPagina(s, opciones, slug);
  } catch (e) {
    if (e instanceof ErrorCli && !e.uso) throw new ErrorCli(`${e.message} No se subió nada.`);
    throw e;
  }
  if (reemplazar && !reglas.bloqueCambiable(pagina.md, reemplazar)) {
    throw new ErrorCli("La página no tiene un único bloque de diagrama de draw.io con esa fuente (falta, está repetido, es de otro editor o está dentro de una cita); no se puede reemplazar. No se subió nada.");
  }

  const idFuente = randomUUID();
  const idSvg = randomUUID();
  const rf = await subirAdjunto(s, opciones, idFuente, drawio);
  if (rf.status !== 201) throw new ErrorCli(mensajeHttp(rf));
  let rs;
  try {
    rs = await subirAdjunto(s, opciones, idSvg, svg);
  } catch (e) {
    throw new ErrorCli(`${e.message} No se aplicó nada; la fuente ya quedó subida con id ${idFuente}.`);
  }
  if (rs.status !== 201) throw new ErrorCli(`${mensajeHttp(rs)} No se aplicó nada; la fuente ya quedó subida con id ${idFuente}.`);
  const ids = `Adjuntos subidos, quedaron sueltos: fuente ${idFuente}, svg ${idSvg}.`;
  const fallo = (m) => new ErrorCli(`${m} ${ids}`);
  const cuerpo = (version) =>
    JSON.stringify({ proyecto: opciones["--proyecto"], disciplina: opciones["--disciplina"], accion: "diagrama", pagina: slug, version, fuenteAnterior: reemplazar, fuente: idFuente, svg: idSvg });

  for (let intento = 0; ; intento++) {
    let r;
    try {
      r = await pedir(s.portal, "/api/hardware", { metodo: "POST", token: s.token, cuerpo: cuerpo(pagina.version), cabeceras: { "content-type": "application/json" } });
    } catch {
      throw fallo("Se perdió la conexión al aplicar el cambio: no se sabe si se aplicó. Revisa la página antes de reintentar.");
    }
    if (r.status === 200) {
      const v = Number.isInteger(r.json?.pagina?.version) ? r.json.pagina.version : "desconocida";
      out(`Diagrama aplicado en la página ${slug}, versión ${v}.`);
      out(`fuente: ${idFuente}`);
      out(`svg: ${idSvg}`);
      if (manifiesto) {
        try {
          if (!Number.isSafeInteger(v) || v < 1) throw new Error("versión desconocida");
          escribirManifiesto(manifiesto.ruta, { ...manifiesto.datos, portal: s.portal, fuente: idFuente, version: v });
        } catch {
          err(`Aviso: el diagrama se aplicó, pero no se pudo actualizar ${basename(manifiesto.ruta)}. La fuente nueva es ${idFuente}.`);
        }
      }
      return;
    }
    if (!(r.status === 409 && r.json?.codigo === "version")) throw fallo(mensajeHttp(r, "hardware"));
    if (intento >= MAX_REINTENTOS) throw fallo("La página cambió varias veces mientras se aplicaba y se agotaron los reintentos.");
    try {
      pagina = await leerPagina(s, opciones, slug);
    } catch (e) {
      throw fallo(`La página cambió y no se pudo releer (${e.message.replace(/\.$/, "")}).`);
    }
    if (!reglas.puedeReintentar(pagina.md, { fuenteAnterior: reemplazar, fuente: idFuente, svg: idSvg })) {
      throw fallo("La página cambió y ya no es seguro reintentar solo (el bloque cambió o ya cita estos adjuntos). Enlázalos a mano o reintenta.");
    }
  }
}

async function subir(args) {
  const { opciones, posicionales } = parsear(args, ["--portal", "--proyecto", "--disciplina", "--pagina", "--svg", "--reemplazar"], USO_SUBIR);
  if (posicionales.length !== 1) throw new ErrorCli("Faltan argumentos.", { uso: USO_SUBIR });
  const ruta = posicionales[0];
  // Manifiesto de al lado (solo para .drawio): entrada no confiable, se valida antes de cualquier petición.
  let datos = null;
  let rutaMan = null;
  let sesion = null;
  if (/\.drawio$/i.test(basename(ruta))) {
    rutaMan = rutaManifiesto(ruta);
    datos = leerManifiesto(rutaMan);
  }
  let manifiesto = null;
  if (datos) {
    sesion = exigirSesion(opciones);
    if (datos.portal !== sesion.portal) {
      throw new ErrorCli(`El portal del manifiesto (${datos.portal}) no es el de la sesión (${sesion.portal}); el token no se envía a ninguno. Corrige o borra el manifiesto.`);
    }
    const efectivo = {
      proyecto: opciones["--proyecto"] ?? datos.proyecto,
      disciplina: opciones["--disciplina"] ?? datos.disciplina,
      pagina: opciones["--pagina"] ?? datos.pagina,
    };
    opciones["--proyecto"] = efectivo.proyecto;
    opciones["--disciplina"] = efectivo.disciplina;
    opciones["--pagina"] = efectivo.pagina;
    // La fuente del manifiesto solo vale como --reemplazar si el destino es el del manifiesto.
    if (efectivo.proyecto === datos.proyecto && efectivo.disciplina === datos.disciplina && efectivo.pagina === datos.pagina) {
      if (!("--reemplazar" in opciones)) opciones["--reemplazar"] = datos.fuente;
      manifiesto = { ruta: rutaMan, datos };
    }
  }
  if (!opciones["--proyecto"] || !opciones["--disciplina"]) throw new ErrorCli("Faltan argumentos.", { uso: USO_SUBIR });
  if (!("--pagina" in opciones)) {
    for (const o of ["--svg", "--reemplazar"]) if (o in opciones) throw new ErrorCli(`${o} solo se usa junto con --pagina.`, { uso: USO_SUBIR });
    return subirSuelto(opciones, ruta);
  }
  return subirDiagrama(opciones, ruta, { sesion, manifiesto });
}

// ---------- lista ----------
const seguro = (x) => ocultarTokens(limpiarTexto(x));
// Un slug que cumple SLUG se imprime tal cual (ocultarTokens taparía uno de 32+ caracteres).
const slugSeguro = (x) => (SLUG.test(x) ? x : seguro(x));

async function lista(args) {
  const { opciones, posicionales } = parsear(args, ["--portal", "--proyecto", "--disciplina", "--pagina"], USO_LISTA);
  if (posicionales.length || !opciones["--proyecto"] || !opciones["--disciplina"]) throw new ErrorCli("Faltan argumentos.", { uso: USO_LISTA });
  const slug = opciones["--pagina"];
  if (slug !== undefined && !SLUG.test(slug)) throw new ErrorCli("--pagina no es válido: la página usa minúsculas, números y guiones (máximo 60 caracteres).");
  const s = exigirSesion(opciones);
  if (slug !== undefined) {
    const reglas = await cargarReglas();
    const pagina = await leerPagina(s, opciones, slug);
    const d = reglas.listarDiagramas(pagina.md);
    if (!d.length) return out("La página no tiene diagramas.");
    for (const b of d) out(`${b.fuente}\t${seguro(b.editor)}\t${seguro(b.titulo)}`);
    return;
  }
  const r = await pedir(s.portal, "/api/hardware", { token: s.token, query: { proyecto: opciones["--proyecto"], disciplina: opciones["--disciplina"] } });
  if (r.status !== 200) throw new ErrorCli(mensajeHttp(r, "hardware"));
  if (r.grande) throw new ErrorCli("La respuesta del portal es demasiado grande.");
  const ps = r.json?.paginas;
  if (!Array.isArray(ps) || !ps.every((p) => p && typeof p === "object" && typeof p.slug === "string" && typeof p.titulo === "string")) {
    throw new ErrorCli("Respuesta inesperada del portal al listar las páginas.");
  }
  if (!ps.length) return out("No hay páginas en esa disciplina.");
  for (const p of ps) out(`${slugSeguro(p.slug)}\t${seguro(p.titulo)}`);
}

// ---------- abrir ----------
async function abrir(args) {
  const { opciones, posicionales } = parsear(args, ["--portal", "--proyecto", "--disciplina", "--fuente", "--carpeta"], USO_ABRIR, ["--forzar"]);
  if (posicionales.length !== 1 || !opciones["--proyecto"] || !opciones["--disciplina"]) throw new ErrorCli("Faltan argumentos.", { uso: USO_ABRIR });
  const slug = posicionales[0];
  if (!SLUG.test(slug)) throw new ErrorCli("La página no es válida: usa minúsculas, números y guiones (máximo 60 caracteres).", { uso: USO_ABRIR });
  const fuente = opciones["--fuente"];
  if (fuente !== undefined && !UUID_MIN.test(fuente)) throw new ErrorCli("--fuente tiene que ser un UUID en minúsculas (el de la fuente del bloque).", { uso: USO_ABRIR });
  const cwd = process.cwd();
  const carpeta = resolverCarpeta(opciones["--carpeta"], cwd);
  const dir = join(carpeta, slug);
  comprobarDestino(dir, cwd);
  comandoAbrir({ plataforma: process.platform, env: process.env, ruta: join(cwd, "archivo.drawio") }); // valida VANTTEC_DIBUJO_ABRIR
  const s = exigirSesion(opciones);
  const reglas = await cargarReglas();

  const pagina = await leerPagina(s, opciones, slug);
  const candidatos = [...new Set(reglas.listarDiagramas(pagina.md).filter((b) => b.editor === "drawio").map((b) => b.fuente))];
  let elegida;
  if (fuente !== undefined) {
    if (!candidatos.includes(fuente)) throw new ErrorCli("--fuente no es la fuente de un diagrama de draw.io de esa página.");
    elegida = fuente;
  } else if (!candidatos.length) {
    throw new ErrorCli("La página no tiene ningún diagrama de draw.io que abrir.");
  } else if (candidatos.length > 1) {
    throw new ErrorCli(`La página tiene varios diagramas de draw.io: elige uno con --fuente <uuid>. Fuentes: ${candidatos.join(", ")}.`);
  } else elegida = candidatos[0];

  const r = await descargar(s.portal, "/api/archivos", { token: s.token, query: { proyecto: opciones["--proyecto"], id: elegida }, max: TIPOS.drawio.max });
  if (r.status === 404) throw new ErrorCli(`No se encontró en el portal el archivo de la fuente ${elegida}.`);
  if (r.status !== 200) throw new ErrorCli(mensajeHttp(r));
  if (r.datos.length < 1) throw new ErrorCli("El archivo bajado está vacío (sin contenido).");
  if (tipoPorContenido(r.datos) !== "drawio") throw new ErrorCli("El contenido bajado no corresponde a un .drawio; no se guardó.");

  const nombre = nombreDescarga(r.disposicion, slug);
  const rutaDrawio = join(dir, nombre);
  const rutaMan = join(dir, `${nombre.replace(/\.drawio$/i, "")}.vanttec.json`);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    throw new ErrorCli("No se pudo crear la carpeta de destino.");
  }
  comprobarDestino(dir, cwd);
  const hay = (ruta) => {
    try { return estadoDestino(ruta) === "regular"; } catch { return true; }
  };
  if ("--forzar" in opciones) {
    estadoDestino(rutaDrawio);
    estadoDestino(rutaMan);
  } else if (hay(rutaDrawio) || hay(rutaMan)) {
    throw new ErrorCli(`Ya existe ${nombre} o su manifiesto en ${dir}; no se pisa. Usa --forzar para reemplazarlos.`);
  }
  const manifiesto = { portal: s.portal, proyecto: opciones["--proyecto"], disciplina: opciones["--disciplina"], pagina: slug, fuente: elegida, version: pagina.version };
  guardarFuente(rutaDrawio, r.datos, rutaMan, serializar(manifiesto));
  out(`Guardado: ${rutaDrawio}`);
  out(`Manifiesto: ${rutaMan}`);

  const cmd = comandoAbrir({ plataforma: process.platform, env: process.env, ruta: rutaDrawio });
  if (!cmd) return out("No se abrió ninguna aplicación (VANTTEC_DIBUJO_ABRIR=ninguno).");
  try {
    await lanzarSeparado({ ...cmd, env: entornoHijo(process.env, [...secretos]) });
  } catch {
    err(`Aviso: no se pudo abrir el archivo con la aplicación del sistema. Ábrelo a mano: ${rutaDrawio}`);
  }
}

const COMANDOS = { entrar, salir, estado, subir, lista, abrir };

async function main(args) {
  revisarArgv(args);
  const [cmd, ...resto] = args;
  if (cmd === "ayuda" || cmd === "--help" || cmd === "-h") return out(AYUDA);
  if (!cmd || !Object.hasOwn(COMANDOS, cmd)) {
    err(cmd ? `Comando desconocido: ${cmd.slice(0, 30)}\n` : "Falta el comando.\n");
    err(AYUDA);
    process.exitCode = 2;
    return;
  }
  await COMANDOS[cmd](resto);
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof ErrorCli) {
    err(`Error: ${e.message}`);
    if (e.uso) err(`Uso: node tools/vanttec-dibujo.mjs ${e.uso}`);
  } else {
    err(`Error inesperado${e instanceof Error && /^[\w .,:'-]{1,80}$/.test(e.message) ? `: ${e.message}` : "."}`);
  }
  process.exitCode = process.exitCode || 1;
}
