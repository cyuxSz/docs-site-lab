// Ayudantes de los tests de la sesión con `iat` y del login completo. Amplían los de tokens-1b.mjs.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { pedir, mockGitHub, SECRET, DIA } from "./tokens-1b.mjs";

export * from "./tokens-1b.mjs";
// La cookie sin `iat` ({ login, exp }): es la que tienen los navegadores con una sesión emitida antes de existir ese
// campo. Sigue valiendo para todo el portal salvo para crear un token de subida.
export { sesion as sesionSinIat } from "./tokens-app.mjs";

// Crear un token de subida exige que la sesión haya pasado por el login hace como mucho 10 minutos.
export const VENTANA_LOGIN = 10 * 60_000;

// Cookie de sesión con la carga que se quiera: { login, exp (un día), ...extra }. Misma firma que sign() de lib/sesion.mjs.
export function sesionCon(login, extra = {}, secret = SECRET) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + DIA, ...extra })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`)}`;
}

// Sesión recién iniciada, como la que emite /auth/callback: `iat` = ahora (ms). Sustituye a la `sesion` de
// tokens-app.mjs, que no lleva `iat` (esa se exporta como `sesionSinIat`).
export function sesion(login, secret = SECRET) {
  return sesionCon(login, { iat: Date.now() }, secret);
}

// Cookie docs_session que pone una respuesta: su carga (JSON) y la cabecera `cookie` para reenviarla. null si no la
// pone o si la borra. Comprueba de paso que va firmada con el formato de siempre.
export function sesionDeRespuesta(res) {
  const linea = res.headers.getSetCookie().find((c) => c.startsWith("docs_session="));
  const valor = linea ? decodeURIComponent(/^docs_session=([^;]*)/.exec(linea)[1]) : "";
  if (!valor) return null;
  const [body, mac] = valor.split(".");
  assert.equal(mac, createHmac("sha256", SECRET).update(body).digest("base64url"), "la cookie va firmada con SESSION_SECRET: base64url(JSON).base64url(HMAC)");
  return { carga: JSON.parse(Buffer.from(body, "base64url").toString("utf8")), cookie: `docs_session=${encodeURIComponent(valor)}`, linea };
}

// El login completo tal como lo recorre el navegador: GET /auth/login?next=… (cookie oauth_state) y GET /auth/callback
// con GitHub simulado (`github` son las opciones de mockGitHub). `cookieVieja` es la docs_session que el navegador
// todavía tiene y envía. Devuelve la respuesta del callback.
export async function pasarPorLogin(env, rutaLogin, github, cookieVieja) {
  const login = await pedir(rutaLogin, { env, cookie: cookieVieja });
  assert.equal(login.status, 302, "GET /auth/login redirige a GitHub");
  assert.match(login.headers.get("location") ?? "", /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  const estado = /^oauth_state=([^;]*)/.exec(login.headers.getSetCookie().find((c) => c.startsWith("oauth_state=")) ?? "");
  assert.ok(estado, "el login guarda oauth_state");
  const { state } = JSON.parse(decodeURIComponent(estado[1]));
  mockGitHub(github);
  const cookie = [cookieVieja, `oauth_state=${estado[1]}`].filter(Boolean).join("; ");
  return pedir(`/auth/callback?state=${encodeURIComponent(state)}&code=C`, { env, cookie });
}

// Directivas de una CSP como objeto { nombre: valor }.
export const directivasCsp = (res) =>
  Object.fromEntries((res.headers.get("content-security-policy") ?? "").split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v.join(" ")]));

// Un D1 que falla siempre, con un mensaje que no debe llegar al cliente.
export const d1Roto = () => ({
  prepare() {
    throw new Error("D1_ERROR: tabla secreta codigos_app");
  },
  batch() {
    throw new Error("D1_ERROR: tabla secreta codigos_app");
  },
});
