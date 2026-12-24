// Ola 7, lo que la spec deja al programador: consultas de D1, límite por minuto, seguimiento sin repintar, y las formas de fallar
// que no cubren los otros tests del lote.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { T0, alta, crearEnv, darRol, pedir } from "./fixtures/r8-borrado.mjs";
import { ESPERA_ESTADO_MS, pintarPublicacion, publicacionDe, seguirPublicacion } from "../src/lib/publicar.ts";
import { descargar } from "../src/lib/descarga.ts";

const RUTA = "/api/proyectos/publicar";
const DESDE = "2026-12-03T12:00:00Z";
const EJECUCIONES = "https://github.com/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml";
const turnos = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test("ola7 · las dos consultas nuevas usan pocas lecturas de D1 y el estado tiene su propio límite por minuto", async () => {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  try {
    const env = crearEnv();
    await alta(env);
    darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
    let n = 0;
    const db = env.DB;
    env.DB = new Proxy(db, { get: (o, k) => (k === "prepare" ? (q) => (n++, o.prepare(q)) : typeof o[k] === "function" ? o[k].bind(o) : o[k]) });
    assert.equal((await pedir(env, `${RUTA}?proyecto=p-uno&editar=1`, { login: "elena" })).status, 200);
    assert.ok(n > 0 && n <= 50, `editar: ${n} consultas`);
    n = 0;
    const estado = () => pedir(env, `${RUTA}?proyecto=p-uno&desde=${DESDE}`, { login: "ana" });
    assert.equal((await estado()).status, 200);
    assert.ok(n > 0 && n <= 50, `desde: ${n} consultas`);
    for (let i = 1; i < 30; i++) assert.equal((await estado()).status, 200, `consulta ${i + 1}`);
    const lleno = await estado();
    assert.equal(lleno.status, 429);
    assert.ok(Number(lleno.headers.get("retry-after")) > 0);
    assert.equal((await pedir(env, RUTA, { login: "ana", method: "POST", body: { proyecto: "p-uno" } })).status, 200, "preguntar no gasta el límite de publicar");
  } finally {
    mock.timers.reset();
  }
});

// `respuestas`: una por pregunta; la última se repite.
function seguimiento(respuestas, extra = {}) {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const f = { pintadas: [], preguntas: 0, olvidadas: 0 };
  f.detener = seguirPublicacion({
    proyecto: "p-uno", publicacion: { desde: DESDE, ejecuciones: EJECUCIONES }, nueva: true,
    pedir: async () => {
      const [status, cuerpo] = respuestas[Math.min(f.preguntas++, respuestas.length - 1)];
      return { status, json: async () => cuerpo };
    },
    pintar: (v) => f.pintadas.push(v),
    olvidar: () => f.olvidadas++,
    ...extra,
  });
  f.avanzar = async (ms = ESPERA_ESTADO_MS) => { mock.timers.tick(ms); await turnos(); };
  return f;
}
const en = (estado, hora = DESDE) => [200, { estado, hora, ejecuciones: EJECUCIONES }];

test("ola7 · mientras nada cambia no se repinta, y a los 40 minutos deja de preguntar", async () => {
  try {
    const f = seguimiento([en("en-curso")]);
    await turnos();
    for (let i = 0; i < 5; i++) await f.avanzar();
    assert.equal(f.preguntas, 6);
    assert.equal(f.pintadas.length, 1);
    for (let i = 0; i < 200; i++) await f.avanzar();
    assert.match(f.pintadas.at(-1).texto, /No se pudo comprobar/);
    assert.equal(f.pintadas.length, 2);
    assert.equal(f.preguntas, 160);
  } finally {
    mock.timers.reset();
  }
});

test("ola7 · 400 se olvida en silencio, 401 y 403 se dicen a la primera, 429 y 5xx se reintentan, y detenido no pinta", async () => {
  const casos = [
    [[[400, {}]], 1, null, 1],
    [[[401, {}]], 1, /sesión/, 0],
    [[[403, {}]], 1, /permiso/, 0],
    [[[429, {}], [503, {}], en("termino")], 3, /terminó/, 0],
    [[[200, { estado: "otra" }]], 3, /No se pudo comprobar/, 0],
  ];
  for (const [respuestas, preguntas, texto, olvidadas] of casos) {
    try {
      const f = seguimiento(respuestas);
      await turnos();
      for (let i = 0; i < 5; i++) await f.avanzar();
      assert.equal(f.preguntas, preguntas, JSON.stringify(respuestas));
      if (texto) assert.match(f.pintadas.at(-1).texto, texto);
      else assert.equal(f.pintadas.at(-1), null);
      assert.equal(f.olvidadas, olvidadas);
    } finally {
      mock.timers.reset();
    }
  }
  try {
    const f = seguimiento([en("termino")]);
    f.detener();
    await turnos();
    assert.equal(f.pintadas.length, 1, "solo el «en curso» del principio");
  } finally {
    mock.timers.reset();
  }
});

test("ola7 · un dato guardado raro se ignora y un enlace que solo empieza parecido no se pinta", () => {
  for (const x of [null, 3, [], {}, { despachado: true }, { despachado: true, desde: "ayer" }, { despachado: "true", desde: DESDE }]) assert.equal(publicacionDe(x), null, JSON.stringify(x));
  for (const ejecuciones of ["http://github.com/x", "https://github.com.evil.example/", "javascript:alert(1)", 7]) assert.equal(publicacionDe({ despachado: true, desde: DESDE, ejecuciones }).ejecuciones, null);
  const caja = new JSDOM("<p></p>").window.document.querySelector("p");
  pintarPublicacion(caja, { texto: "<b>x</b>", hora: null, enlace: null, tono: "error" });
  assert.equal(caja.innerHTML, "&lt;b&gt;x&lt;/b&gt;");
});

// ---------- fotos ----------

const ORIGEN = "https://docs.ejemplo.dev";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const foto = (n) => `/api/archivos/?proyecto=uuv&id=${id(n)}`;
const basica = (cuerpo, status = 200) => {
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: "basic" });
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  return marcar(new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { status }));
};
function almacen() {
  const datos = new Map();
  const clave = (r) => new URL(typeof r === "string" ? r : r.url, ORIGEN).href;
  return {
    datos,
    async open(n) {
      if (!datos.has(n)) datos.set(n, new Map());
      const m = datos.get(n);
      return { put: async (r, res) => void m.set(clave(r), res), match: async (r) => m.get(clave(r))?.clone(), delete: async (r) => m.delete(clave(r)) };
    },
    keys: async () => [...datos.keys()],
    delete: async (n) => datos.delete(n),
  };
}
async function bajar(md, rutas = {}, caches = almacen()) {
  const pedidas = [];
  const archivos = [1, 2].map((n) => ({ id: id(n), nombre: `${n}.jpg`, tipo: "jpg", tamano: 3 }));
  const fetch = async (u) => {
    pedidas.push(u);
    if (rutas[u]) return rutas[u]();
    if (u === "/descarga.json") return basica({ version: "0123456789abcdef", urls: ["/"], hardware: [{ proyecto: "uuv", disciplina: "mecanica" }] });
    if (u.includes("lista=1")) return basica({ archivos });
    if (u.includes("&pagina=")) return basica({ pagina: { slug: "a", titulo: "A", md } });
    if (u.startsWith("/api/hardware/")) return basica({ paginas: [{ slug: "a" }] });
    return basica("abc");
  };
  const r = await descargar({ caches, fetch, storage: null, locks: null, almacen: null, origen: ORIGEN, ahora: () => T0, fotos: true });
  return { r, pedidas, caches };
}

test("ola7 fotos · si la red se corta en las fotos el texto se queda; un 404 dice que ya no existe y un 403 que falló", async () => {
  const { r } = await bajar(`![a](${foto(1)}) ![b](${foto(2)})`, { [foto(1)]: () => { throw new TypeError("sin red"); }, [foto(2)]: () => basica("", 404) });
  assert.equal(r.estado, "parcial");
  assert.equal(r.paginas, 2);
  assert.deepEqual(r.fotos.fallidas.map((f) => [f.nombre, f.motivo]).sort(), [["1.jpg", "fallo"], ["2.jpg", "falta"]]);
  const b = await bajar(`![a](${foto(1)})`, { [foto(1)]: () => basica("", 403) });
  assert.deepEqual(b.r.fotos.fallidas.map((f) => f.motivo), ["fallo"]);
});

test("ola7 fotos · también cuentan la dirección completa del portal y la escrita con &amp;; la de otro sitio, no", async () => {
  const { r, pedidas } = await bajar(`![a](${ORIGEN}${foto(1)}) ![b](${foto(2).replace("&", "&amp;")}) ![c](https://otro.example${foto(1)})`);
  assert.equal(r.estado, "lista");
  assert.equal(r.fotos.guardadas, 2);
  assert.ok(pedidas.every((u) => u.startsWith("/")));
});

test("ola7 fotos · si falla texto, se queda la copia anterior con todo el texto aunque le faltara una foto", async () => {
  const c = almacen();
  const previa = "vtdocs-descarga-ffffffffffffffff-1";
  await (await c.open(previa)).put("/__vtdocs/descarga", basica({ version: "ffffffffffffffff", fallidas: 0, fotos: { guardadas: 1, bytes: 3, fallidas: [{ nombre: "x", pagina: "A", motivo: "fallo" }] } }));
  const { r } = await bajar("texto", { "/api/hardware/?proyecto=uuv&disciplina=mecanica&pagina=a": () => basica("", 500) }, c);
  assert.equal(r.estado, "incompleta");
  assert.deepEqual([...c.datos.keys()], [previa]);
});

test("ola7 · una consulta que se queda sin respuesta también termina a los 40 minutos, y detenerlo la corta", async () => {
  try {
    let senal;
    let fin = 0;
    const colgada = { pedir: (_u, init) => ((senal = init.signal), new Promise(() => {})), alTerminar: () => fin++ };
    const f = seguimiento([], colgada);
    await turnos();
    await f.avanzar(39 * 60_000);
    assert.deepEqual([fin, senal.aborted], [0, false]);
    await f.avanzar(60_000);
    assert.match(f.pintadas.at(-1).texto, /No se pudo comprobar/);
    assert.deepEqual([fin, senal.aborted], [1, true]);
    mock.timers.reset();
    const g = seguimiento([], colgada);
    await turnos();
    g.detener();
    assert.equal(senal.aborted, true);
  } finally {
    mock.timers.reset();
  }
});
