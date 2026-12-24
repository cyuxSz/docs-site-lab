// Credencial de la GitHub App que propone cambios a la wiki. El Worker firma un JWT con la clave privada (WebCrypto) y pide
// un token de instalación limitado a UN repo y a los permisos justos. El token vive solo durante la petición: no se guarda,
// no se devuelve y ningún error lleva nada de lo que respondió GitHub.
const API = "https://api.github.com";
const PLAZO_MS = 15_000;
export const VARIABLES_APP = ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"];

const valor = (env, nombre) => (typeof env?.[nombre] === "string" ? env[nombre].trim() : "");
export const faltanDeApp = (env) => VARIABLES_APP.filter((n) => !valor(env, n));

// `estado` es el código HTTP de GitHub; 0 si no hubo respuesta y no se sabe si la petición llegó.
export class ErrorGithub extends Error {
  constructor(estado, paso) {
    super(`GitHub respondió ${estado || "sin conexión"} (${paso})`);
    this.estado = estado;
    this.paso = paso;
  }
}

const b64url = (datos) => Buffer.from(datos).toString("base64url");

// GitHub entrega la clave en PKCS#1 («BEGIN RSA PRIVATE KEY») y WebCrypto solo lee PKCS#8: se envuelve aquí.
function largoDer(n) {
  if (n < 128) return [n];
  const bytes = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) bytes.unshift(x % 256);
  return [128 + bytes.length, ...bytes];
}
const ALGORITMO_RSA = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
export async function importarClave(pem) {
  // Al pegarla en un secret los saltos de línea pueden quedar escritos como «\n».
  const m = /-----BEGIN (RSA )?PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END (?:RSA )?PRIVATE KEY-----/.exec(String(pem).replace(/\\n/g, "\n"));
  if (!m) throw new Error("GITHUB_APP_PRIVATE_KEY no es una clave privada PEM");
  let der = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
  if (m[1]) {
    const octetos = Buffer.concat([Buffer.from([0x04, ...largoDer(der.length)]), der]);
    const cuerpo = Buffer.concat([Buffer.from([0x02, 0x01, 0x00, ...ALGORITMO_RSA]), octetos]);
    der = Buffer.concat([Buffer.from([0x30, ...largoDer(cuerpo.length)]), cuerpo]);
  }
  try {
    return await crypto.subtle.importKey("pkcs8", new Uint8Array(der), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new Error("GITHUB_APP_PRIVATE_KEY no es una clave privada válida");
  }
}

// JWT de la App: 9 minutos, con uno de margen hacia atrás por si los relojes no coinciden.
export async function jwtDeApp(env, ahora = Date.now()) {
  const s = Math.floor(ahora / 1000);
  const texto = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: s - 60, exp: s + 540, iss: valor(env, "GITHUB_APP_ID") }))}`;
  const firma = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importarClave(valor(env, "GITHUB_APP_PRIVATE_KEY")), new TextEncoder().encode(texto));
  return `${texto}.${b64url(new Uint8Array(firma))}`;
}

// Lee el cuerpo hasta `max` bytes; más allá, null.
async function leerAcotado(res, max) {
  const lector = res.body?.getReader();
  const trozos = [];
  for (let total = 0; lector; ) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await lector.cancel().catch(() => {});
      return null;
    }
    trozos.push(value);
  }
  return Buffer.concat(trozos);
}

async function llamar(fetchFn, credencial, paso, metodo, ruta, { cuerpo, acepta = "application/vnd.github+json" } = {}) {
  try {
    return await fetchFn(`${API}${ruta}`, {
      method: metodo,
      redirect: "manual", // un repo renombrado responde 301: no se sigue con la credencial puesta
      signal: AbortSignal.timeout(PLAZO_MS),
      headers: {
        Accept: acepta,
        Authorization: `Bearer ${credencial}`,
        "User-Agent": "docs-site-lab",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(cuerpo ? { "Content-Type": "application/json" } : {}),
      },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
    });
  } catch {
    throw new ErrorGithub(0, paso);
  }
}

async function leerJson(res, paso) {
  if (!res.ok) {
    await res.body?.cancel?.().catch(() => {});
    throw new ErrorGithub(res.status, paso);
  }
  if (res.status === 204) return null;
  try {
    return await res.json();
  } catch {
    throw new ErrorGithub(0, paso);
  }
}

// Cliente de un repo («dueño/nombre») con los permisos pedidos. `rutaRepo` empieza en /repos/<dueño>/<nombre>.
export async function abrirRepo({ env, repo, permisos, fetchFn = fetch, ahora = Date.now }) {
  const jwt = await jwtDeApp(env, ahora());
  const base = `/repos/${repo.split("/").map(encodeURIComponent).join("/")}`;
  const instalacion = await leerJson(await llamar(fetchFn, jwt, "instalacion", "GET", `${base}/installation`), "instalacion");
  if (!Number.isSafeInteger(instalacion?.id)) throw new ErrorGithub(0, "instalacion");
  const cuerpo = { repositories: [repo.split("/")[1]], permissions: permisos };
  const acceso = await leerJson(await llamar(fetchFn, jwt, "token", "POST", `/app/installations/${instalacion.id}/access_tokens`, { cuerpo }), "token");
  if (typeof acceso?.token !== "string" || !acceso.token) throw new ErrorGithub(0, "token");
  const token = acceso.token;
  return {
    pedir: async (paso, metodo, ruta, cuerpo) => leerJson(await llamar(fetchFn, token, paso, metodo, `${base}${ruta}`, { cuerpo }), paso),
    // Contenido de un archivo en un commit: bytes, null si no existe o undefined si no es un archivo o es muy grande.
    archivo: async (ruta, sha, max) => {
      const res = await llamar(fetchFn, token, "archivo", "GET", `${base}/contents/${ruta.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(sha)}`, { acepta: "application/vnd.github.raw+json" });
      if (res.status === 404) return null;
      if (!res.ok || /^application\/json\b/i.test(res.headers.get("content-type") ?? "")) return undefined; // una carpeta llega como lista JSON
      return (await leerAcotado(res, max)) ?? undefined;
    },
  };
}
