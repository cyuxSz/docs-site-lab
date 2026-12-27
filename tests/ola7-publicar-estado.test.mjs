// Ola 7: tras «Publicar» se sabe si está en curso, terminó o falló, con la hora. El servidor lee las ejecuciones con el
// DEPLOY_DISPATCH_TOKEN que ya tiene; si no puede, «No se pudo comprobar» con enlace. GitHub va siempre simulado.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { T0, alta, crearEnv, darRol, pedir } from "./fixtures/r8-borrado.mjs";

const RUTA = "/api/proyectos/publicar";
const TOKEN = "ghp_SECRETO_OLA7";
const DESDE = "2026-12-03T12:00:00Z";
const EJECUCIONES = "https://github.com/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml";
const consulta = (desde = DESDE, proyecto = "p-uno") => `${RUTA}?proyecto=${proyecto}&desde=${encodeURIComponent(desde)}`;
const real = globalThis.fetch;
let llamadas;
let github;
const ejecucion = (extra = {}) => ({ id: 9, event: "workflow_dispatch", head_branch: "main", status: "completed", conclusion: "success", created_at: "2026-12-03T12:00:02Z", run_started_at: "2026-12-03T12:00:02Z", updated_at: "2026-12-03T12:05:00Z", html_url: "https://github.com/cyuxSz/docs-site-lab/actions/runs/9", ...extra });
const lista = (...workflow_runs) => () => Response.json({ total_count: workflow_runs.length, workflow_runs });

beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  llamadas = [];
  github = lista();
  globalThis.fetch = async (entrada, init = {}) => {
    const url = new URL(String(entrada));
    assert.equal(url.origin, "https://api.github.com");
    llamadas.push({ url, init });
    return url.pathname.endsWith("/dispatches") ? new Response(null, { status: 204 }) : github();
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = real;
});
async function entorno(extra = { DEPLOY_DISPATCH_TOKEN: TOKEN }) {
  const env = crearEnv(extra);
  await alta(env);
  llamadas = [];
  return env;
}
const estado = async (env, desde) => {
  const r = await pedir(env, consulta(desde), { login: "ana" });
  assert.equal(r.status, 200);
  const texto = await r.text();
  assert.ok(!texto.includes(TOKEN));
  return JSON.parse(texto);
};

// ---------- servidor ----------

test("ola7 publicar · al despachar, la respuesta trae desde cuándo mirar y la página de ejecuciones", async () => {
  const r = await (await pedir(await entorno(), RUTA, { login: "ana", method: "POST", body: { proyecto: "p-uno" } })).json();
  assert.equal(r.despachado, true);
  assert.equal(r.desde, DESDE);
  assert.equal(r.ejecuciones, EJECUCIONES);
});

test("ola7 publicar · en curso, terminó y falló salen de la ejecución, con su hora", async () => {
  const env = await entorno();
  const casos = [
    [{ status: "queued", conclusion: null }, "en-curso", "2026-12-03T12:00:02Z"],
    [{ status: "in_progress", conclusion: null }, "en-curso", "2026-12-03T12:00:02Z"],
    [{ status: "un-estado-nuevo", conclusion: null }, "en-curso", "2026-12-03T12:00:02Z"],
    [{}, "termino", "2026-12-03T12:05:00Z"],
    ...["failure", "cancelled", "timed_out", "startup_failure", "otra-cosa", null].map((conclusion) => [{ conclusion }, "fallo", "2026-12-03T12:05:00Z"]),
  ];
  for (const [datos, esperado, hora] of casos) {
    github = lista(ejecucion(datos));
    assert.deepEqual(await estado(env), { estado: esperado, hora, ejecuciones: EJECUCIONES }, JSON.stringify(datos));
  }
  const { url, init } = llamadas.at(-1);
  assert.equal(url.pathname, "/repos/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml/runs");
  assert.equal(url.searchParams.get("event"), "workflow_dispatch");
  assert.equal(url.searchParams.get("branch"), "main");
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${TOKEN}`);
  assert.ok(!init.method || init.method === "GET", "solo lee");
});

test("ola7 publicar · elige la primera ejecución posterior al clic; una anterior no cuenta", async () => {
  const env = await entorno();
  github = lista(
    ejecucion({ id: 3, status: "in_progress", conclusion: null, created_at: "2026-12-03T12:01:00Z" }),
    ejecucion({ id: 2, conclusion: "failure" }),
    ejecucion({ id: 1, created_at: "2026-12-03T11:59:59Z" }),
  );
  assert.equal((await estado(env)).estado, "fallo");
  github = lista(ejecucion({ created_at: "2026-12-03T11:59:59Z" }));
  assert.deepEqual(await estado(env), { estado: "en-curso", hora: DESDE, ejecuciones: EJECUCIONES }, "GitHub aún no la lista");
  mock.timers.setTime(T0 + 5 * 60_000);
  assert.equal((await estado(env)).estado, "sin-comprobar", "a los 5 minutos sin aparecer ya no se afirma que siga en curso");
});

test("ola7 publicar · sin token, sin permiso para leer o con GitHub caído: «sin-comprobar» con enlace, nunca un falso «terminó»", async () => {
  const nada = { estado: "sin-comprobar", hora: null, ejecuciones: EJECUCIONES };
  assert.deepEqual(await estado(await entorno({})), nada);
  assert.equal(llamadas.length, 0, "sin token no se llama a GitHub");
  const env = await entorno();
  for (const g of [
    () => new Response(TOKEN, { status: 403 }),
    () => new Response("", { status: 404 }),
    () => new Response("no es json"),
    () => Response.json({ workflow_runs: "x" }),
    () => { throw new TypeError("sin red"); },
  ]) {
    github = g;
    assert.deepEqual(await estado(env), nada, String(g));
  }
});

test("ola7 publicar · el estado pide los mismos permisos que publicar y una fecha válida y reciente", async () => {
  const env = await entorno();
  darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
  for (const login of ["nadie", "elena"]) assert.equal((await pedir(env, consulta(), { login })).status, 403, login);
  assert.equal((await pedir(env, consulta())).status, 401);
  for (const desde of ["", "ayer", "2026-13-40T00:00:00Z", "2026-12-03", "2026-12-01T12:00:00Z", "2026-12-04T12:00:00Z"]) {
    assert.equal((await pedir(env, consulta(desde), { login: "ana" })).status, 400, desde);
  }
  assert.equal((await pedir(env, `${consulta()}&desde=x`, { login: "ana" })).status, 400, "repetida");
  assert.equal(llamadas.length, 0);
});

// ---------- página de auditoría ----------

let guion;
async function auditoria({ post, estados, guardado, bloqueado = false }) {
  guion ??= buildSync({ entryPoints: [fileURLToPath(new URL("../src/scripts/auditoria.ts", import.meta.url))], bundle: true, write: false, format: "iife", platform: "neutral" }).outputFiles[0].text;
  const bloque = /<div class="auditoria-publicar"[^]*?<\/div>/.exec(readFileSync(new URL("../src/pages/[project]/auditoria.astro", import.meta.url), "utf8"))[0];
  const listas = ["sin-auditar", "en-revision", "revisiones"].map((c) => `<ul data-auditoria-lista="${c}"></ul><p data-auditoria-vacio="${c}" hidden></p>`).join("");
  const w = new JSDOM(`<section data-auditoria data-proyecto="p-uno" data-disciplinas="[]">${bloque}<p data-auditoria-estado></p><p data-auditoria-error hidden></p>${listas}</section>`, { url: "https://docs.example/p-uno/auditoria/", runScripts: "outside-only" }).window;
  const esperas = [];
  // El tope de 40 minutos va aparte: aquí solo se avanza de pregunta en pregunta.
  w.setTimeout = (fn, ms) => { if (ms < 40 * 60_000) esperas.push({ fn, ms }); return esperas.length; };
  w.clearTimeout = () => {};
  if (guardado) w.sessionStorage.setItem(guardado[0], guardado[1]);
  if (bloqueado) for (const n of ["localStorage", "sessionStorage"]) Object.defineProperty(w, n, { get() { throw new Error("bloqueado"); } });
  const consultas = [];
  const resp = (status, cuerpo) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => cuerpo });
  w.fetch = async (u, init = {}) => {
    const url = new URL(String(u), w.location.href);
    if (init.method === "POST") return resp(200, post);
    if (url.pathname === RUTA && url.searchParams.has("desde")) {
      consultas.push(url.search);
      const e = estados.length > 1 ? estados.shift() : estados[0];
      if (e instanceof Error) throw e;
      return resp(e.status ?? 200, e);
    }
    if (url.pathname === RUTA) return resp(200, { puedePublicar: true });
    return resp(200, { paginas: [] });
  };
  w.eval(guion);
  const turnos = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  await turnos();
  const caja = w.document.querySelector("[data-auditoria-publicar]");
  const visible = () => [...caja.querySelectorAll("p, a, time")].filter((x) => !x.closest("[hidden]"));
  return {
    w, consultas, esperas,
    publicar: async () => (caja.querySelector("[data-publicar-btn]").click(), turnos()),
    avanzar: async () => { const e = esperas.pop(); assert.ok(e, "debe volver a preguntar"); esperas.length = 0; e.fn(); await turnos(); return e.ms; },
    texto: () => visible().map((x) => x.textContent).join(" "),
    hora: () => visible().find((x) => x.localName === "time")?.getAttribute("datetime"),
    enlace: () => visible().find((x) => x.localName === "a")?.getAttribute("href"),
  };
}
const POST = { publicado: false, despachado: true, mensaje: "Despliegue solicitado", desde: DESDE, ejecuciones: EJECUCIONES };
const en = (e, hora = DESDE) => ({ estado: e, hora, ejecuciones: EJECUCIONES });

test("ola7 publicar · la página pasa de «en curso» a «terminó» con la hora y deja de preguntar", async () => {
  const f = await auditoria({ post: POST, estados: [en("en-curso"), en("en-curso"), en("termino", "2026-12-03T12:05:00Z")] });
  await f.publicar();
  assert.match(f.texto(), /en curso/i);
  assert.equal(f.hora(), DESDE);
  assert.ok((await f.avanzar()) >= 10_000, "sin preguntar demasiado seguido");
  await f.avanzar();
  assert.match(f.texto(), /terminó/i);
  assert.doesNotMatch(f.texto(), /en curso/i);
  assert.equal(f.hora(), "2026-12-03T12:05:00Z");
  assert.equal(f.esperas.length, 0);
  assert.equal(f.consultas.length, 3);
  assert.equal(new URLSearchParams(f.consultas[0]).get("desde"), DESDE);
});

test("ola7 publicar · «falló» y «No se pudo comprobar» llevan a la página de ejecuciones", async () => {
  const mal = await auditoria({ post: POST, estados: [en("fallo", "2026-12-03T12:03:00Z")] });
  await mal.publicar();
  assert.match(mal.texto(), /falló/i);
  assert.equal(mal.hora(), "2026-12-03T12:03:00Z");
  assert.equal(mal.enlace(), EJECUCIONES);
  const nada = await auditoria({ post: POST, estados: [en("sin-comprobar", null)] });
  await nada.publicar();
  assert.match(nada.texto(), /No se pudo comprobar/);
  assert.equal(nada.enlace(), EJECUCIONES);
  assert.equal(nada.esperas.length, 0);
});

test("ola7 publicar · un corte breve se reintenta; tres seguidos dicen que no se pudo comprobar, con enlace", async () => {
  const corte = new TypeError("sin red");
  const f = await auditoria({ post: POST, estados: [en("en-curso"), corte, en("termino")] });
  await f.publicar();
  await f.avanzar();
  assert.match(f.texto(), /en curso/i);
  await f.avanzar();
  assert.match(f.texto(), /terminó/i);
  const g = await auditoria({ post: POST, estados: [corte] });
  await g.publicar();
  await g.avanzar();
  await g.avanzar();
  assert.match(g.texto(), /No se pudo comprobar/);
  assert.equal(g.enlace(), EJECUCIONES);
  assert.equal(g.esperas.length, 0);
});

test("ola7 publicar · al recargar sigue mostrando la última publicación de esta pestaña; con el almacenamiento bloqueado publica igual", async () => {
  const f = await auditoria({ post: POST, estados: [en("en-curso")] });
  await f.publicar();
  assert.equal(f.w.sessionStorage.length, 1, "se recuerda en la pestaña");
  const clave = f.w.sessionStorage.key(0);
  const g = await auditoria({ post: POST, estados: [en("termino")], guardado: [clave, f.w.sessionStorage.getItem(clave)] });
  assert.match(g.texto(), /terminó/i);
  const roto = await auditoria({ post: POST, estados: [en("termino")], guardado: [clave, "{roto"] });
  assert.equal(roto.consultas.length, 0);
  const b = await auditoria({ post: POST, estados: [en("termino")], bloqueado: true });
  await b.publicar();
  assert.match(b.texto(), /terminó/i);
});

test("ola7 publicar · un enlace que no es de GitHub no se pinta; sin despacho no se pregunta", async () => {
  const f = await auditoria({ post: { ...POST, ejecuciones: "javascript:alert(1)" }, estados: [{ ...en("fallo"), ejecuciones: "https://github.com.evil.example/x" }] });
  await f.publicar();
  assert.match(f.texto(), /falló/i);
  assert.equal(f.enlace(), undefined);
  const g = await auditoria({ post: { publicado: false, mensaje: "Se publicará en el próximo despliegue" }, estados: [en("termino")] });
  await g.publicar();
  assert.equal(g.consultas.length, 0);
  assert.match(g.texto(), /próximo despliegue/);
});

// ---------- administración ----------

test("ola7 publicar · en /admin/proyectos/ «Publicar» también dice cómo terminó", async () => {
  const { iniciarAdminProyectos } = await import("../src/scripts/admin-proyectos.ts");
  const src = readFileSync(new URL("../src/pages/admin/proyectos.astro", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const w = new JSDOM(src.replace(/^---\n[^]*?\n---\n/, "").replace(/<\/?Base\b[^>]*>/g, "").replace(/<script>[^]*?<\/script>/g, "").replace(/=\{[^}]*\}/g, '=""')).window;
  const root = w.document.querySelector("[data-admin-proyectos]");
  root.dataset.proyectosBase = "[]";
  const item = { id: "p-uno", nombre: "Uno", resumen: "R", repo: "", rama: "", kind: "rover", tagline: "", theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" }, disciplinas: ["mecanica"], editores: [], estado: "activo" };
  await iniciarAdminProyectos(root, { fetchFn: async (u, init = {}) => {
    if (init.method === "POST") return Response.json(POST);
    if (String(u).includes("desde=")) return Response.json(en("fallo", "2026-12-03T12:03:00Z"));
    return Response.json({ yo: "jefe", proyectosRegistro: [item], proyectosJson: [] });
  } });
  root.querySelector("[data-admin-publicar-btn]").click();
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  const visibles = [...root.querySelectorAll("time, a")].filter((x) => !x.closest("[hidden]"));
  assert.ok(visibles.some((x) => x.getAttribute("datetime") === "2026-12-03T12:03:00Z"), "con la hora");
  assert.ok(visibles.some((x) => x.getAttribute("href") === EJECUCIONES), "con el enlace");
  assert.match(root.textContent, /falló/i);
});

test("ola7 publicar · en /admin/proyectos/ dos publicaciones seguidas: la primera que termina no quita el aviso de la otra", async (t) => {
  const { iniciarAdminProyectos } = await import("../src/scripts/admin-proyectos.ts");
  const src = readFileSync(new URL("../src/pages/admin/proyectos.astro", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const w = new JSDOM(src.replace(/^---\n[^]*?\n---\n/, "").replace(/<\/?Base\b[^>]*>/g, "").replace(/<script>[^]*?<\/script>/g, "").replace(/=\{[^}]*\}/g, '=""')).window;
  const root = w.document.querySelector("[data-admin-proyectos]");
  root.dataset.proyectosBase = "[]";
  const uno = { id: "p-uno", nombre: "Uno", resumen: "R", repo: "", rama: "", kind: "rover", tagline: "", theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" }, disciplinas: ["mecanica"], editores: [], estado: "activo" };
  const items = [uno, { ...uno, id: "p-dos", nombre: "Dos" }];
  let acabarUno;
  await iniciarAdminProyectos(root, { fetchFn: async (u, init = {}) => {
    if (init.method === "POST") return Response.json(POST);
    if (String(u).includes("desde=")) return String(u).includes("p-uno") ? new Promise((r) => { acabarUno = () => r(Response.json(en("termino"))); }) : Response.json(en("en-curso"));
    return Response.json({ yo: "jefe", proyectosRegistro: items, proyectosJson: [] });
  } });
  // Aunque falle una comprobación: volver a iniciar detiene el seguimiento, que tiene relojes de hasta 40 minutos.
  t.after(async () => {
    await iniciarAdminProyectos(root, { fetchFn: async () => Response.json({ yo: "jefe", proyectosRegistro: [], proyectosJson: [] }) });
    w.close();
  });
  const turnos = async () => { for (let k = 0; k < 12; k++) await new Promise((r) => setImmediate(r)); };
  const publicar = async (id) => (root.querySelector(`[data-admin-proy-id="${id}"] [data-admin-publicar-btn]`).click(), turnos());
  await publicar("p-uno");
  await publicar("p-dos");
  const aviso = root.querySelector("[data-admin-aviso]");
  assert.equal(aviso.textContent, POST.mensaje);
  acabarUno();
  await turnos();
  assert.match(root.textContent, /La publicación terminó/);
  assert.equal(aviso.textContent, POST.mensaje, "la segunda sigue en curso");
});
