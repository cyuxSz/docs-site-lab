// Ola 5 · /api/wiki: credencial de la GitHub App, lectura del original, propuesta (rama + commit + PR), permisos, conflictos
// y reintentos. GitHub es falso (tests/fixtures/github-falso.mjs) y el almacén es D1 en memoria.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { crearWorker } from "../worker/index.mjs";
import { faltanDeApp, importarClave } from "../lib/github-app.mjs";
import { rutaValida, textoInerte } from "../lib/wiki-core.mjs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { githubFalso, PEM_PKCS1, PEM_PKCS8, shaBlob, TOKEN } from "./fixtures/github-falso.mjs";

const SECRET = "s".repeat(40);
const ORIGEN = "https://docs.ejemplo.dev";
const MD = "---\ntitle: Control\ntype: page\n---\n# Control\n\nTexto.\n\n- Vale 1 [`a.py:1`](../../src/a.py#L1)\n";
const ARCHIVOS = { "openwiki/index.md": "# Inicio\n", "openwiki/packages/control.md": MD, "src/a.py": "x = 1\ny = 2\n" };
const PROYECTOS = [
  { id: "sub", name: "Sub", repo: "org/wiki", branch: "main", editoresDocs: ["ana"] },
  { id: "secreto", name: "Secreto", repo: "org/privado", branch: "main", editoresDocs: ["ana", "eva"] },
  { id: "metal", name: "Solo hardware", repo: "", disciplinas: { mecanica: { editores: ["ana"] } } },
];

const cookie = (login) => {
  const cuerpo = Buffer.from(JSON.stringify({ login, exp: Date.now() + 60_000 })).toString("base64url");
  return `docs_session=${cuerpo}.${createHmac("sha256", SECRET).update(cuerpo).digest("base64url")}`;
};

function montar({ gh = githubFalso({ archivos: ARCHIVOS }), env = {} } = {}) {
  const worker = crearWorker({ restringidos: { secreto: ["eva"] }, proyectos: PROYECTOS });
  const DB = crearD1();
  const entorno = { SESSION_SECRET: SECRET, GITHUB_CLIENT_ID: "x", GITHUB_CLIENT_SECRET: "y", ALLOWED_USERS: "ana", ADMIN_USERS: "jefa", GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: PEM_PKCS1, DB, ASSETS: { fetch: async () => new Response("x") }, ...env };
  const pedir = async (metodo, { login = "ana", query = "", cuerpo, headers = {} } = {}) => {
    globalThis.fetch = gh.fetch; // no se restaura: dos peticiones a la vez no deben salir nunca a la red
    {
      const h = { ...(login ? { cookie: cookie(login) } : {}), ...(metodo === "POST" ? { origin: ORIGEN, "content-type": "application/json" } : {}), ...headers };
      const res = await worker.fetch(new Request(`${ORIGEN}/api/wiki/${query}`, { method: metodo, headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }), entorno, {});
      const texto = await res.text();
      assert.ok(!texto.includes(TOKEN) && !texto.includes("PRIVATE KEY-----\n") && !texto.includes("secreto del repo"), "ninguna respuesta lleva la credencial ni lo que dijo GitHub");
      return { status: res.status, json: JSON.parse(texto), headers: res.headers };
    }
  };
  const base = { proyecto: "sub", ruta: "packages/control.md", md: MD.replace("Texto.", "Texto nuevo."), sha: shaBlob(MD) };
  return { gh, DB, entorno, worker, pedir, base, enviar: (extra = {}, op = {}) => pedir("POST", { cuerpo: { ...base, ...extra }, ...op }), leer: (q, op = {}) => pedir("GET", { query: `?${new URLSearchParams(q)}`, ...op }) };
}

// ---------- 1. credencial ----------

test("la clave de GitHub (PKCS#1), la PKCS#8 y la pegada con \\n literales sirven; otra cosa se rechaza sin mostrarla", async () => {
  for (const pem of [PEM_PKCS1, PEM_PKCS8, PEM_PKCS1.replace(/\n/g, "\\n"), PEM_PKCS8.replace(/\n/g, "\r\n")]) assert.equal((await importarClave(pem)).type, "private");
  for (const mala of ["", "hola", PEM_PKCS1.slice(0, 400), "-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----"]) {
    await assert.rejects(importarClave(mala), (e) => /GITHUB_APP_PRIVATE_KEY/.test(e.message) && !e.message.includes("QUJD"));
  }
  assert.deepEqual(faltanDeApp({ GITHUB_APP_ID: " " }), ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"]);
});

test("el token se pide para un solo repo; escribir pide contents y pull_requests, leer solo contents: read", async () => {
  const m = montar();
  assert.equal((await m.leer({ proyecto: "sub", ruta: "packages/control.md" })).status, 200);
  assert.equal((await m.enviar()).status, 201);
  assert.deepEqual(m.gh.permisos, [
    { repositories: ["wiki"], permissions: { contents: "read" } },
    { repositories: ["wiki"], permissions: { contents: "write", pull_requests: "write" } },
  ]);
  assert.equal(m.gh.jwt.iss, "123");
  assert.ok(m.gh.jwt.exp - m.gh.jwt.iat <= 600);
  // Nada de la credencial queda en D1.
  const { results } = await m.DB.prepare("SELECT k, v FROM claves").all();
  assert.ok(!JSON.stringify(results).includes(TOKEN));
});

test("el login sigue pidiendo solo read:org, con la GitHub App configurada o sin ella", async () => {
  for (const env of [{}, { GITHUB_APP_ID: "", GITHUB_APP_PRIVATE_KEY: "" }]) {
    const m = montar({ env });
    const res = await m.worker.fetch(new Request(`${ORIGEN}/auth/login?next=/sub/&scope=repo`), m.entorno, {});
    assert.equal(res.status, 302);
    const destino = new URL(res.headers.get("location"));
    assert.equal(destino.origin + destino.pathname, "https://github.com/login/oauth/authorize");
    assert.deepEqual(destino.searchParams.getAll("scope"), ["read:org"]);
  }
});

test("sin configurar: apagada, sin llamar a GitHub; solo el administrador ve qué falta", async () => {
  const m = montar({ env: { GITHUB_APP_PRIVATE_KEY: "" } });
  assert.deepEqual((await m.leer({ proyecto: "sub" })).json, { puede: false });
  const r = await m.enviar();
  assert.equal(r.status, 503);
  assert.equal(r.json.codigo, "apagada");
  assert.doesNotMatch(JSON.stringify(r.json), /GITHUB_APP/);
  assert.equal((await m.leer({ estado: "1" })).status, 403);
  assert.deepEqual((await m.leer({ estado: "1" }, { login: "jefa" })).json, { activa: false, faltan: ["GITHUB_APP_PRIVATE_KEY"], problema: "" });
  assert.equal(m.gh.peticiones.length, 0);
  const mala = await montar({ env: { GITHUB_APP_PRIVATE_KEY: "no es una clave" } }).leer({ estado: "1" }, { login: "jefa" });
  assert.match(mala.json.problema, /GITHUB_APP_PRIVATE_KEY/);
  assert.equal((await montar().leer({ estado: "1" }, { login: "jefa" })).json.activa, true);
});

test("App sin instalar en el repo o sin permiso: mensaje claro, sin la respuesta de GitHub", async () => {
  const m = montar();
  m.gh.instalada = false;
  assert.equal((await m.enviar()).json.codigo, "sin-instalar");
  const n = montar();
  n.gh.fallar(/POST .*\/git\/refs$/, 403);
  const r = await n.enviar();
  assert.deepEqual([r.status, r.json.codigo], [502, "permisos"]);
  assert.equal(n.gh.ramas.size, 0);
});

// ---------- 2. leer y proponer ----------

test("leer: devuelve el Markdown original byte por byte y su SHA", async () => {
  const raro = "\ufeff---\r\ntitle: X\r\n---\r\n# Ñandú 🚀\r\n\r\n<b>html</b>   \r\n";
  const m = montar({ gh: githubFalso({ archivos: { ...ARCHIVOS, "openwiki/raro.md": raro } }) });
  assert.deepEqual((await m.leer({ proyecto: "sub", ruta: "raro.md" })).json, { md: raro, sha: shaBlob(raro) });
});

test("proponer: una rama propia, un commit con un solo archivo y un PR hacia la rama del registro; main no se toca", async () => {
  const m = montar();
  // Lo que mande el navegador sobre repo o rama no cuenta.
  const r = await m.enviar({ repo: "otro/repo", rama: "main", base: "otra", branch: "otra", nota: "Corrijo una errata" });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json, { propuesta: { url: "https://github.com/org/wiki/pull/1", numero: 1, estado: "abierta" }, repetida: false });
  const [pr] = m.gh.prs;
  assert.equal(pr.base, "main");
  assert.match(pr.head.ref, /^portal\/wiki-[0-9a-f]{24}$/);
  const esc = m.gh.escrituras();
  assert.deepEqual(esc.map((p) => p.ruta.replace("/repos/org/wiki", "")), ["/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.deepEqual(esc[0].cuerpo.tree, [{ path: "openwiki/packages/control.md", mode: "100644", type: "blob", content: m.base.md }]);
  assert.equal(esc[1].cuerpo.parents.length, 1);
  assert.ok(!esc.some((p) => p.metodo === "PATCH" || p.metodo === "PUT" || /merge/.test(p.ruta)));
  assert.equal(m.gh.archivos["openwiki/packages/control.md"], MD, "la rama principal sigue igual");
  assert.match(pr.body, /La propuso: `ana`/);
  assert.match(pr.body, /Corrijo una errata/);
  assert.doesNotMatch(pr.body + pr.title + JSON.stringify(esc[1].cuerpo), /@/, "sin menciones ni correos");
});

test("el texto de la persona no puede mencionar, cerrar issues, dar órdenes a bots ni meter HTML", async () => {
  const malo = "@todos /merge\n@dependabot merge\r\n/approve closes #12 fixes org/wiki#3 `x` <!-- bot --> [x](https://evil.example) &#64;ana \u202e\u200b[skip ci]";
  const limpio = textoInerte(malo);
  assert.doesNotMatch(limpio, /[@#/`<>[\]&\n\r\u202e\u200b]/);
  const m = montar();
  assert.equal((await m.enviar({ nota: malo })).status, 201);
  const linea = m.gh.prs[0].body.split("\n").find((l) => l.startsWith("> "));
  assert.ok(linea.includes("todos") && linea.includes("closes"), "el texto se conserva legible");
  assert.doesNotMatch(m.gh.prs[0].body.replace(/tools\/wiki_claims|`[^`]*`/g, ""), /@|#\d|^\s*\//m);
  assert.doesNotMatch(m.gh.prs[0].title + m.gh.escrituras()[1].cuerpo.message, /todos|skip ci/, "ni el título ni el commit llevan su texto");
  assert.equal((await montar().enviar({ nota: "x".repeat(301) })).status, 400);
});

// ---------- 3. solo documentación ----------

test("casos trampa de la ruta: solo .md existentes de openwiki/, con su nombre exacto", async () => {
  for (const ok of ["index.md", "packages/control.md", "guía rápida/uso ñ.md", "a..b.md", "INSTRUCTIONS.md"]) assert.ok(rutaValida(ok), ok);
  const malas = ["", "x", "x.MD", "x.md/", "/x.md", "../src/a.md", "a/../b.md", "a/./b.md", "a//b.md", "..%2fx.md", "%2e%2e/x.md", "a\\b.md", ".claims/x.md", "a/.x.md", "x.md\0.md", "x\u202e.md", "x\u200b.md", "x.md?y.md", "a#b.md", "C:x.md", " x.md", "a /b.md", `${"x".repeat(300)}.md`, null, 3, ["x.md"], {}];
  const m = montar();
  for (const ruta of malas) {
    assert.equal(rutaValida(ruta), false, JSON.stringify(ruta));
    assert.equal((await m.enviar({ ruta })).status, 404, JSON.stringify(ruta));
  }
  assert.equal(m.gh.peticiones.length, 0);
});

test("no existe, mayúsculas engañosas, enlace simbólico, submódulo o carpeta: 404 y ninguna escritura", async () => {
  const gh = githubFalso({ archivos: { ...ARCHIVOS, "openwiki/enlace.md": "../../src/a.py", "openwiki/sub.md": "x" }, modos: { "openwiki/enlace.md": "120000", "openwiki/sub.md": "160000" } });
  for (const ruta of ["nueva.md", "Index.md", "Packages/control.md", "packages/CONTROL.md", "enlace.md", "sub.md", "openwiki/index.md"]) {
    const m = montar({ gh });
    assert.equal((await m.leer({ proyecto: "sub", ruta })).status, 404, ruta);
    const r = await m.enviar({ ruta, sha: shaBlob("../../src/a.py") });
    assert.ok(r.status === 404 || r.status === 409, `${ruta}: ${r.status}`);
  }
  assert.equal(gh.escrituras().length, 0);
  assert.equal(gh.ramas.size, 0);
});

test("contenido: vacío, sin cambios, muy grande, con NUL o mal formado se rechaza; un archivo que no es UTF-8 no se abre", async () => {
  const casos = [["", 400], ["  \n", 400], [MD, 400], ["x".repeat(200 * 1024 + 1), 413], ["ñ".repeat(103_000), 413], ["a\0b", 400], [null, 400], [3, 400]];
  for (const [md, status] of casos) assert.equal((await montar().enviar({ md })).status, status, String(md).slice(0, 10));
  const suelto = await montar().pedir("POST", { cuerpo: { ...montar().base, md: "a\ud800b" } });
  assert.equal(suelto.status, 400);
  const gh = githubFalso({ archivos: { ...ARCHIVOS, "openwiki/latin.md": "x", "openwiki/grande.md": "x" }, bytes: { "openwiki/latin.md": Buffer.from([0x63, 0x61, 0x66, 0xe9]), "openwiki/grande.md": Buffer.alloc(200 * 1024 + 1, 97) } });
  assert.deepEqual([(await montar({ gh }).leer({ proyecto: "sub", ruta: "latin.md" })).status, (await montar({ gh }).leer({ proyecto: "sub", ruta: "grande.md" })).status], [422, 413]);
  // 200 KB justos sí caben, aunque en JSON ocupen más.
  assert.equal((await montar().enviar({ md: `${MD}${"\n".repeat(200 * 1024 - MD.length)}` })).status, 201);
});

// ---------- 4. permisos ----------

test("permisos: hace falta sesión, rol de documentación, mismo origen y JSON; un token de subida no entra", async () => {
  const m = montar();
  assert.equal((await m.enviar({}, { login: null })).status, 401);
  assert.equal((await m.enviar({}, { login: "beto" })).status, 403);
  assert.equal((await m.enviar({}, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await m.enviar({}, { headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await m.enviar({}, { login: null, headers: { authorization: "Bearer vts_x" } })).status, 401);
  assert.equal((await m.pedir("DELETE")).status, 405);
  assert.equal(m.gh.peticiones.length, 0);
  assert.deepEqual([(await m.leer({ proyecto: "sub" })).json, (await m.leer({ proyecto: "sub" }, { login: "beto" })).json], [{ puede: true }, { puede: false }]);
  // Un editor de una sola disciplina no edita la wiki; el de todo el proyecto y el global, sí.
  for (const [login, proyecto, disciplina, status] of [["disc", "sub", "mecanica", 403], ["proy", "sub", "", 201], ["glob", "", "", 201]]) {
    const n = montar();
    await n.DB.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (?, 'editor', ?, ?, 'jefa', 1)").bind(login, proyecto, disciplina).run();
    assert.equal((await n.enviar({}, { login })).status, status, login);
  }
});

test("un proyecto restringido responde igual que uno que no existe o que no tiene repo, también a un administrador", async () => {
  for (const login of ["ana", "jefa", "beto"]) {
    for (const op of [(p) => montar().leer({ proyecto: p, ruta: "index.md" }, { login }), (p) => montar().leer({ proyecto: p }, { login }), (p) => montar().enviar({ proyecto: p }, { login })]) {
      const [restringido, inexistente, hardware] = [await op("secreto"), await op("nada"), await op("metal")];
      assert.deepEqual([restringido.status, restringido.json], [inexistente.status, inexistente.json]);
      assert.deepEqual([hardware.status, hardware.json], [inexistente.status, inexistente.json]);
    }
  }
  assert.equal((await montar({ gh: githubFalso({ repo: "org/privado", archivos: ARCHIVOS }) }).enviar({ proyecto: "secreto" }, { login: "eva" })).status, 201);
});

test("límites: 5 envíos por minuto y 20 propuestas al día por persona", async () => {
  const m = montar();
  for (let i = 0; i < 5; i++) assert.equal((await m.enviar({ md: `${m.base.md}${i}\n` })).status, 201);
  const r = await m.enviar({ md: `${m.base.md}otra\n` });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  const n = montar();
  const dia = new Date().toISOString().slice(0, 10);
  const gastar = async (DB, cuantas) => {
    const k = `wiki:propuestas:ana:${dia}`;
    await DB.prepare("INSERT INTO claves (k, tipo) VALUES (?, 'set')").bind(k).run();
    for (let i = 0; i < cuantas; i++) await DB.prepare("INSERT INTO conjunto (k, m) VALUES (?, ?)").bind(k, `rama-${i}`).run();
  };
  await gastar(n.DB, 20);
  assert.equal((await n.enviar()).status, 429);
  assert.equal(n.gh.ramas.size, 0);
  assert.equal((await n.enviar()).status, 429, "rechazada: repetirla no se salta el límite");
  assert.deepEqual((await Promise.all([n.enviar(), n.enviar()])).map((r) => r.status), [429, 429], "dos iguales a la vez tampoco");
  assert.equal(n.gh.ramas.size, 0);
  // Completar la propuesta n.º 20, que quedó a medias, no gasta otra plaza.
  const o = montar();
  await gastar(o.DB, 19);
  o.gh.fallar(/POST .*\/pulls$/, 500);
  assert.equal((await o.enviar()).json.codigo, "a-medias");
  assert.equal((await o.enviar()).status, 201);
  assert.equal((await o.enviar({ md: `${o.base.md}otra\n` })).status, 429);
});

// ---------- 5. conflictos y reintentos ----------

test("conflicto: si el archivo cambió en GitHub, 409 con la versión actual y nada escrito", async () => {
  const m = montar();
  const otra = MD.replace("Texto.", "Otra persona.");
  m.gh.archivos["openwiki/packages/control.md"] = otra;
  const r = await m.enviar();
  assert.equal(r.status, 409);
  assert.deepEqual([r.json.codigo, r.json.actual], ["conflicto", { md: otra, sha: shaBlob(otra) }]);
  assert.equal(m.gh.escrituras().length, 0);
  assert.equal((await m.enviar({ soloValidar: true })).json.codigo, "conflicto");
  // Que cambie OTRA página no es un conflicto.
  const n = montar();
  n.gh.archivos["openwiki/index.md"] = "# Otro inicio\n";
  assert.equal((await n.enviar()).status, 201);
  // Página borrada en GitHub.
  const b = montar();
  delete b.gh.archivos["openwiki/packages/control.md"];
  assert.equal((await b.enviar()).json.codigo, "borrada");
});

test("doble clic, reintento y respuesta perdida: siempre un solo PR", async () => {
  const m = montar();
  const [a, b] = await Promise.all([m.enviar(), m.enviar()]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.json.propuesta.url, b.json.propuesta.url);
  const c = await m.enviar();
  assert.deepEqual([c.status, c.json.repetida, c.json.propuesta.numero], [200, true, 1]);
  assert.deepEqual([m.gh.prs.length, m.gh.ramas.size], [1, 1]);
  // La respuesta del PR se pierde: se encuentra el que ya se creó.
  const n = montar();
  n.gh.fallar(/POST .*\/pulls$/, 0, { despues: true });
  const r = await n.enviar();
  assert.deepEqual([r.status, r.json.repetida], [200, true]);
  assert.equal(n.gh.prs.length, 1);
  // Aunque la página cambie después en GitHub, repetir el mismo envío devuelve su PR y no un conflicto.
  n.gh.archivos["openwiki/packages/control.md"] = "# Cambió\n";
  assert.equal((await n.enviar()).status, 200);
  // Otra persona con el mismo texto tiene su propia propuesta.
  await n.DB.prepare("INSERT INTO roles (login, rol, proyecto, disciplina, otorgado_por, creado) VALUES ('luz', 'editor', 'sub', '', 'jefa', 1)").run();
  n.gh.archivos["openwiki/packages/control.md"] = MD;
  assert.equal((await n.enviar({}, { login: "luz" })).status, 201);
});

test("a medias: se avisa de la rama y repetir el envío lo completa sin duplicar", async () => {
  for (const [patron, op] of [[/POST .*\/pulls$/, {}], [/POST .*\/git\/refs$/, { despues: true }]]) {
    const m = montar();
    m.gh.fallar(patron, op.despues ? 0 : 500, op);
    const r = await m.enviar();
    assert.deepEqual([r.status, r.json.codigo], [502, "a-medias"]);
    const [rama] = m.gh.ramas.keys();
    assert.ok(r.json.rama === rama && r.json.error.includes(rama));
    assert.equal((await m.enviar()).status, 201);
    assert.deepEqual([m.gh.ramas.size, m.gh.prs.length], [1, 1]);
  }
});

test("si GitHub rechaza el PR, la rama se queda y se dice; al repetir se completa", async () => {
  for (const estado of [403, 422]) {
    const m = montar();
    m.gh.fallar(/POST .*\/pulls$/, estado);
    const r = await m.enviar();
    const [rama] = m.gh.ramas.keys();
    assert.deepEqual([r.status, r.json.codigo, r.json.rama], [502, "a-medias", rama]);
    assert.match(r.json.error, /GitHub no aceptó abrir la propuesta y quedó la rama portal\/wiki-\w+\..*vuelve a enviarla/);
    assert.equal((await m.enviar()).status, 201);
    assert.deepEqual([m.gh.ramas.size, m.gh.prs.length], [1, 1]);
  }
  // Si lo rechazado es la rama, no quedó nada y no se habla de ella.
  const n = montar();
  n.gh.fallar(/POST .*\/git\/refs$/, 403);
  const r = await n.enviar();
  assert.deepEqual([r.json.codigo, r.json.rama, n.gh.ramas.size], ["permisos", undefined, 0]);
});

test("una rama con el mismo nombre y otro contenido no se reutiliza ni se pisa", async () => {
  const m = montar();
  m.gh.fallar(/POST .*\/pulls$/, 500);
  await m.enviar();
  const [rama] = m.gh.ramas.keys();
  m.gh.ramas.set(rama, "0".repeat(40));
  const r = await m.enviar();
  assert.deepEqual([r.status, r.json.codigo, m.gh.prs.length], [409, "rama", 0]);
  assert.equal(m.gh.ramas.get(rama), "0".repeat(40));
});

const CONTROL = "openwiki/packages/control.md";
// Un envío que dejó su rama en GitHub sin PR.
async function aMedias(op) {
  const m = montar(op);
  m.gh.fallar(/POST .*\/pulls$/, 500);
  assert.equal((await m.enviar()).json.codigo, "a-medias");
  const [rama] = m.gh.ramas.keys();
  return { ...m, rama };
}

test("reutilizar una rama: si lleva cualquier otra cosa además de este cambio, no se abre el PR ni se toca la rama", async () => {
  const trampas = {
    "otro archivo en un commit encima": (m) => m.gh.empujar(m.rama, { "src/a.py": "malo = 1\n" }),
    "un commit encima que no cambia nada": (m) => m.gh.empujar(m.rama, {}),
    "otro archivo dentro del mismo commit": (m) => {
      const { parents, message } = m.gh.commit(m.gh.ramas.get(m.rama));
      m.gh.empujar(m.rama, { ".github/workflows/x.yml": "on: push\n" }, { parents, message });
    },
    "mismo árbol y otro mensaje": (m) => m.gh.empujar(m.rama, {}, { parents: m.gh.commit(m.gh.ramas.get(m.rama)).parents }),
    "sale de un commit que no está en la rama principal": (m) => {
      const { message } = m.gh.commit(m.gh.ramas.get(m.rama));
      m.gh.empujar(m.rama, { [CONTROL]: MD, "src/a.py": "malo = 1\n" });
      m.gh.empujar(m.rama, { [CONTROL]: m.base.md }, { message });
    },
    "commit de fusión": (m) => {
      const { parents, message } = m.gh.commit(m.gh.ramas.get(m.rama));
      m.gh.empujar(m.rama, {}, { parents: [...parents, "a".repeat(40)], message });
    },
  };
  for (const [caso, preparar] of Object.entries(trampas)) {
    const m = await aMedias();
    preparar(m);
    const antes = m.gh.ramas.get(m.rama);
    const r = await m.enviar();
    assert.deepEqual([r.status, r.json.codigo, r.json.rama, m.gh.prs.length, m.gh.ramas.get(m.rama)], [409, "rama", m.rama, 0, antes], caso);
  }
  // Válido que parece inválido: la rama principal avanzó con otra página y la rama sigue siendo solo este cambio.
  const m = await aMedias();
  m.gh.archivos["openwiki/index.md"] = "# Otro inicio\n";
  assert.equal((await m.enviar()).status, 201);
  assert.deepEqual([m.gh.ramas.size, m.gh.prs.length], [1, 1]);
});

test("una rama suelta de un envío que ya no vale nunca se borra: se queda y se avisa", async () => {
  const casos = {
    "intacta y sin PR": () => {},
    "alguien siguió trabajando en ella": (m) => m.gh.empujar(m.rama, { "openwiki/index.md": "# Mío\n" }),
    "un PR hacia otra rama la usa": (m) => m.gh.prs.push({ number: 9, html_url: "https://github.com/org/wiki/pull/9", state: "open", merged_at: null, head: { ref: m.rama, repo: { full_name: "org/wiki" } }, base: "otra" }),
    "no se pudo leer la rama": (m) => m.gh.fallar(/GET .*\/git\/ref\/heads\/portal/, 500),
    "sin red al leer la rama": (m) => m.gh.fallar(/GET .*\/git\/ref\/heads\/portal/, 0),
  };
  for (const [caso, preparar] of Object.entries(casos)) {
    for (const borrada of [false, true]) {
      const m = await aMedias();
      preparar(m);
      const antes = m.gh.ramas.get(m.rama);
      if (borrada) delete m.gh.archivos[CONTROL];
      else m.gh.archivos[CONTROL] = "# Cambió\n";
      const r = await m.enviar();
      assert.deepEqual([r.status, r.json.codigo, r.json.rama], [409, borrada ? "borrada" : "conflicto", m.rama], caso);
      assert.ok(r.json.aviso.includes(m.rama) && (!borrada || r.json.error.includes(m.rama)), caso);
      assert.match(r.json.aviso, caso.includes("leer la rama") ? /puede haber quedado la rama/ : /quedó la rama/, caso);
      assert.equal(m.gh.ramas.get(m.rama), antes, caso);
      assert.ok(!m.gh.escrituras().some((p) => p.metodo === "DELETE"), caso);
    }
  }
  // Si no quedó ninguna rama, no se avisa de nada.
  const m = montar();
  delete m.gh.archivos[CONTROL];
  const r = await m.enviar();
  assert.deepEqual([r.json.codigo, r.json.aviso, r.json.rama], ["borrada", undefined, undefined]);
});

test("GitHub rechaza el PR: la rama recién creada no se borra si alguien la movió, otro PR la usa o no se pudo saber", async () => {
  const casos = {
    movida: (m, rama) => m.gh.empujar(rama, { "src/a.py": "z = 3\n" }),
    "otro PR": (m, rama) => m.gh.prs.push({ number: 9, html_url: "https://github.com/org/wiki/pull/9", state: "open", merged_at: null, head: { ref: rama, repo: { full_name: "org/wiki" } }, base: "otra" }),
    "sin saber": (m) => m.gh.fallar(/GET .*\/pulls\?/, 500),
  };
  for (const [caso, preparar] of Object.entries(casos)) {
    const gh = githubFalso({ archivos: ARCHIVOS });
    const real = gh.fetch;
    const m = montar({ gh });
    gh.fetch = async (url, init = {}) => {
      if (init.method !== "POST" || !String(url).endsWith("/pulls")) return real(url, init);
      preparar(m, [...gh.ramas.keys()][0]);
      return new Response("{}", { status: 422 });
    };
    const r = await m.enviar();
    assert.deepEqual([r.json.codigo, gh.ramas.size], ["a-medias", 1], caso);
    assert.ok(!gh.escrituras().some((p) => p.metodo === "DELETE"), caso);
  }
});

test("repetir una propuesta ya cerrada o fusionada devuelve esa y dice cómo quedó", async () => {
  const m = montar();
  await m.enviar();
  m.gh.prs[0].state = "closed";
  assert.equal((await m.enviar()).json.propuesta.estado, "cerrada");
  m.gh.prs[0].merged_at = "2026-12-22T00:00:00Z";
  assert.equal((await m.enviar()).json.propuesta.estado, "fusionada");
});

test("sin red con GitHub: 502 y nada creado", async () => {
  const m = montar();
  m.gh.fallar(/access_tokens/, 0);
  assert.deepEqual([(await m.enviar()).json.codigo, m.gh.ramas.size], ["github", 0]);
});

// ---------- 7. validación en el servidor ----------

test("validar no escribe nada; con errores tampoco se propone", async () => {
  const m = montar();
  const rota = m.base.md + "\nVer [x](falta.md) y [`b.py:9`](../../src/a.py#L9).\n";
  const v = await m.enviar({ md: rota, soloValidar: true });
  assert.equal(v.status, 200);
  assert.equal(v.json.errores.length, 2, JSON.stringify(v.json));
  assert.deepEqual(m.gh.permisos, [{ repositories: ["wiki"], permissions: { contents: "read" } }], "validar solo lee");
  const r = await m.enviar({ md: rota });
  assert.deepEqual([r.status, r.json.codigo, r.json.errores.length], [422, "validacion", 2]);
  assert.equal(m.gh.escrituras().length, 0);
  const bien = await m.enviar({ soloValidar: true });
  assert.deepEqual(bien.json, { errores: [], avisos: [] });
});

test("validar no revela archivos del repo: uno que la wiki no cita responde lo mismo exista o no, y no se pide a GitHub", async () => {
  const archivos = { ...ARCHIVOS, "src/llave.py": "clave = 1\n", ".env": "A=1\n", "openwiki/.interno/nota.md": "# Nota\n", "openwiki/sub/.borrador.md": "# B\n" };
  const con = (m, ...citas) => `${m.base.md}\n${citas.map((c) => `- Otra [\`x\`](../../${c})`).join("\n")}\n`;
  const casos = [["src/llave.py", "#L1"], ["src/llave.py", "#L1-L9999"], ["src/nadie.py", "#L1"], ["src", "#L1"], [".env", "#L1"], ["src/A.py", "#L1"], ["openwiki/.interno/nota.md", "#L1"], ["openwiki/.interno/nada.md", "#L1"], ["openwiki/sub/.borrador.md", "#L1"]];
  for (const [archivo, lineas] of casos) {
    const m = montar({ gh: githubFalso({ archivos }) });
    const md = con(m, archivo + lineas);
    const v = await m.enviar({ md, soloValidar: true });
    assert.equal(v.status, 200, archivo);
    // «src/x.md#L1» también es un enlace a una página: lo oculto no se publica, así que tampoco existe como página.
    const pagina = archivo.endsWith(".md") ? 1 : 0;
    assert.deepEqual([v.json.errores.length, v.json.avisos.length], [pagina, 1], `${archivo}: ${JSON.stringify(v.json)}`);
    assert.match(v.json.avisos[0].mensaje, /^No se pudo comprobar la cita a \S+ \(líneas? [\d-]+\)\. Revísala antes de enviar\.$/, archivo);
    if (pagina) assert.match(v.json.errores[0].mensaje, /no lleva a ninguna página/);
    // Enviar de verdad tampoco lo dice.
    const e = await m.enviar({ md });
    if (pagina) assert.deepEqual([e.status, e.json.avisos], [422, v.json.avisos], archivo);
    else assert.equal(e.status, 201, archivo);
    assert.ok(!m.gh.peticiones.some((p) => p.ruta.includes("/contents/")), `${archivo}: ni se pregunta a GitHub`);
  }
});

test("validar: un archivo que la wiki ya cita, en la página o en claims.json, sí se comprueba", async () => {
  const cita = (path, extra = {}) => ({ page: "openwiki/index.md", statement: "x", evidence: { path, lines: [1, 1], sha256: "0".repeat(64) }, ...extra });
  const validar = async (claims, destino, preparar = () => {}) => {
    const gh = githubFalso({ archivos: { ...ARCHIVOS, "src/llave.py": "clave = 1\n", ...(claims === null ? {} : { "openwiki/.claims/claims.json": claims }) } });
    preparar(gh);
    const m = montar({ gh });
    const r = await m.enviar({ md: `${m.base.md}\n- Otra [\`x\`](../../${destino})\n`, soloValidar: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return [...r.json.errores, ...r.json.avisos].map((x) => x.mensaje).join("\n");
  };
  const registrado = JSON.stringify({ claims: [cita("src/llave.py"), cita("src/quitado.py")] });
  assert.match(await validar(null, "src/a.py#L9"), /está rota: el archivo tiene 3 líneas/);
  assert.match(await validar(registrado, "src/llave.py#L9"), /está rota: el archivo tiene 2 líneas/);
  assert.match(await validar(registrado, "src/llave.py#L1"), /^Cita nueva a src\/llave\.py/);
  assert.match(await validar(registrado, "src/quitado.py#L1"), /ese archivo no existe/);
  // Sin registro que se pueda leer no se consulta nada: se avisa.
  const sinComprobar = /^No se pudo comprobar la cita a src\/llave\.py/;
  for (const claims of ["", "{", "[]", '{"claims":[{"evidence":{"path":"src/llave.py"}}]}', JSON.stringify({ claims: [cita("src/LLAVE.py")] }), ...["README.md", "openwiki/.interno/x.md", "openwiki/borrada.md"].map((page) => JSON.stringify({ claims: [cita("src/llave.py", { page })] }))]) assert.match(await validar(claims, "src/llave.py#L1"), sinComprobar, claims);
  assert.match(await validar(registrado, "src/llave.py#L1", (gh) => gh.fallar(new RegExp(`GET .*/git/blobs/${shaBlob(registrado)}`), 500)), sinComprobar);
});
