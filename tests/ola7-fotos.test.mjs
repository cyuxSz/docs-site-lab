// Ola 7: «Incluir fotos» en la descarga para leer sin conexión. src/lib/descarga.ts mide y guarda las fotos de las páginas
// que la persona puede leer, public/sw.js las sirve sin red y las borra con lo demás, y la página dice cuáles faltan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const ORIGEN = "https://docs.ejemplo.dev";
const AHORA = Date.UTC(2026, 11, 8, 12);
const VERSION = "0123456789abcdef";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const abs = (u) => new URL(u, ORIGEN).href;
const foto = (n, p = "uuv") => `/api/archivos/?proyecto=${p}&id=${id(n)}`;
const LETRA = "00000000-0000-4000-8000-00000000abcd";
const INDICE = "/api/hardware/?proyecto=uuv&disciplina=electronica";
const PAGINA = (s) => `${INDICE}&pagina=${s}`;
const LISTA_FOTOS = "/api/archivos/?proyecto=uuv&lista=1";
const cargar = () => import("../src/lib/descarga.ts");

function basica(cuerpo, status = 200) {
  const marcar = (r) => {
    Object.defineProperty(r, "type", { value: "basic" });
    const clonar = r.clone.bind(r);
    Object.defineProperty(r, "clone", { value: () => marcar(clonar()) });
    return r;
  };
  return marcar(new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { status }));
}

// `cupo`: entradas que caben en total. Borrar una libera su sitio.
function almacen({ cupo = Infinity } = {}) {
  const datos = new Map();
  const usadas = () => [...datos.values()].reduce((n, m) => n + m.size, 0);
  const clave = (r) => abs(typeof r === "string" ? r : r.url);
  return {
    datos,
    async open(n) {
      if (!datos.has(n)) datos.set(n, new Map());
      const m = datos.get(n);
      return {
        async put(r, res) {
          if (!m.has(clave(r)) && usadas() >= cupo) throw new DOMException("lleno", "QuotaExceededError");
          m.set(clave(r), res);
        },
        match: async (r) => m.get(clave(r))?.clone(),
        delete: async (r) => m.delete(clave(r)),
        keys: async () => [...m.keys()].map((url) => ({ url })),
      };
    },
    has: async (n) => datos.has(n),
    keys: async () => [...datos.keys()],
    delete: async (n) => datos.delete(n),
  };
}

const ARCHIVOS = [
  { id: id(1), nombre: "placa.jpg", tipo: "jpg", tamano: 100 },
  { id: id(2), nombre: "motor.webp", tipo: "webp", tamano: 50 },
  { id: id(3), nombre: "plano.pdf", tipo: "pdf", tamano: 9000 },
  { id: id(4), nombre: "dibujo.svg", tipo: "svg", tamano: 800 },
  { id: id(5), nombre: "papelera.png", tipo: "png", tamano: 7000 },
  { id: LETRA, nombre: "banco.png", tipo: "png", tamano: 10 },
];

// `paginas`: slug → md. `rutas`: respuestas a medida.
function red(paginas, rutas = {}, archivos = ARCHIVOS) {
  const pedidas = [];
  const fn = async (entrada, init) => {
    const x = new URL(entrada, ORIGEN);
    const r = x.pathname + x.search;
    pedidas.push({ r, init });
    if (rutas[r]) return rutas[r]();
    if (r === "/descarga.json") return basica({ version: VERSION, urls: ["/", "/uuv/electronica/"], hardware: [{ proyecto: "uuv", disciplina: "electronica" }] });
    if (r === INDICE) return basica({ paginas: Object.keys(paginas).map((slug) => ({ slug, titulo: slug.toUpperCase() })) });
    if (r === LISTA_FOTOS) return basica({ archivos });
    const slug = x.searchParams.get("pagina");
    if (slug) return basica({ pagina: { slug, titulo: slug.toUpperCase(), md: paginas[slug] } });
    if (x.pathname === "/api/archivos/") return basica("x".repeat(archivos.find((a) => a.id === x.searchParams.get("id"))?.tamano ?? 1));
    return basica("ok");
  };
  return { fn, pedidas, fotos: () => pedidas.map((p) => p.r).filter((r) => r.startsWith("/api/archivos/") && !r.includes("lista=1")) };
}
const deps = (caches, r, extra = {}) => ({ caches, fetch: r.fn, storage: null, locks: null, almacen: { getItem: () => "ana" }, origen: ORIGEN, ahora: () => AHORA, fotos: true, ...extra });
const nombres = (c) => [...c.datos.keys()].filter((n) => n.startsWith("vtdocs-descarga-"));
const PURGA = abs("/__vtdocs/purga"); // marca del service worker en una descarga sin terminar
const guardadas = (c, n = nombres(c)[0]) => [...(c.datos.get(n)?.keys() ?? [])].filter((u) => !u.startsWith(PURGA));
const MD = { pcb: `![Placa](${foto(1)})\n\n[Plano](${foto(3)})\n\n![Dibujo](${foto(4)})`, motor: `Texto\n\n![Motor](${foto(2)})` };

async function anterior(c, fotos) {
  const n = "vtdocs-descarga-ffffffffffffffff-1700000000000";
  const cache = await c.open(n);
  await cache.put("/uuv/", basica("vieja"));
  await cache.put("/__vtdocs/descarga", basica({ version: "ffffffffffffffff", fecha: "2026-12-01T00:00:00.000Z", bytes: 5, guardadas: 1, paginas: 1, omitidas: 0, fallidas: 0, persistente: true, ...(fotos ? { fotos } : {}) }));
  return n;
}

// ---------- descargar ----------

test("ola7 fotos · normal: guarda las fotos que usan las páginas; ni PDF, ni SVG, ni las que ya nadie usa", async () => {
  const { descargar, leerDescarga } = await cargar();
  const c = almacen();
  const r = red(MD);
  const x = await descargar(deps(c, r));
  assert.equal(x.estado, "lista");
  assert.deepEqual(x.fotos, { guardadas: 2, bytes: 150, fallidas: [] });
  assert.deepEqual(r.fotos().sort(), [foto(1), foto(2)]);
  for (const f of [foto(1), foto(2)]) assert.ok(guardadas(c).includes(abs(f)), f);
  assert.deepEqual((await leerDescarga(c)).fotos, x.fotos);
  for (const p of r.pedidas) assert.equal(new Headers(p.init.headers).get("x-vtdocs-descarga"), "1", p.r);
});

test("ola7 fotos · apagada por defecto: sin la opción no se pide ninguna ni cambia la meta", async () => {
  const { descargar } = await cargar();
  for (const fotos of [undefined, false]) {
    const r = red(MD);
    const x = await descargar(deps(almacen(), r, { fotos }));
    assert.equal(x.estado, "lista");
    assert.equal("fotos" in x, false);
    assert.ok(r.pedidas.every((p) => !p.r.startsWith("/api/archivos")));
  }
});

test("ola7 fotos · vacío: páginas sin fotos dejan la descarga lista con cero fotos", async () => {
  const { descargar } = await cargar();
  const x = await descargar(deps(almacen(), red({ pcb: "Solo texto" })));
  assert.equal(x.estado, "lista");
  assert.deepEqual(x.fotos, { guardadas: 0, bytes: 0, fallidas: [] });
});

test("ola7 fotos · repetida, con otra forma de escribir la dirección o enlazada: una sola copia con la dirección normal", async () => {
  const { descargar } = await cargar();
  const c = almacen();
  const r = red({ a: `![x](${foto(1)}) ![x](/api/archivos?id=${id(1)}&proyecto=uuv)`, b: `[foto](${foto(1)}) ![y](/api/archivos/?proyecto=uuv&id=${LETRA.toUpperCase()})` });
  const x = await descargar(deps(c, r));
  assert.equal(x.fotos.guardadas, 2);
  const normal = `/api/archivos/?proyecto=uuv&id=${LETRA}`;
  assert.deepEqual(r.fotos().sort(), [foto(1), normal].sort());
  assert.ok(guardadas(c).includes(abs(normal)));
});

test("ola7 fotos · ambiguo: la de otro proyecto o la de un bloque de código no se pide", async () => {
  const { descargar } = await cargar();
  const r = red({ pcb: `![x](${foto(1, "otro")})\n\n\`\`\`\n![y](${foto(2)})\n\`\`\`\n` });
  const x = await descargar(deps(almacen(), r));
  assert.equal(x.estado, "lista");
  assert.deepEqual(r.fotos(), []);
});

test("ola7 fotos · falla una, llega cortada o ya no existe: dice cuáles y no se da por completa", async () => {
  const { descargar, leerDescarga } = await cargar();
  const c = almacen();
  const x = await descargar(deps(c, red({ pcb: `![a](${foto(1)}) ![b](${foto(2)}) ![c](${foto(9)})`, otra: `![d](${foto(5)})` }, {
    [foto(1)]: () => basica("no", 500),
    [foto(5)]: () => basica("corta"),
  })));
  assert.equal(x.estado, "parcial");
  assert.equal(x.fallidas, 0, "los demás archivos no fallaron");
  assert.equal(x.fotos.guardadas, 1);
  assert.deepEqual(
    x.fotos.fallidas.map((f) => [f.nombre, f.pagina, f.motivo]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    [["Foto", "PCB", "falta"], ["papelera.png", "OTRA", "fallo"], ["placa.jpg", "PCB", "fallo"]],
  );
  assert.ok(!guardadas(c).includes(abs(foto(5))), "la cortada no se guarda");
  assert.deepEqual((await leerDescarga(c)).fotos, x.fotos);
});

test("ola7 fotos · sin la lista de archivos no se sabe el tipo: las imágenes de las páginas salen como fallidas", async () => {
  const { descargar } = await cargar();
  const x = await descargar(deps(almacen(), red(MD, { [LISTA_FOTOS]: () => basica("", 503) })));
  assert.equal(x.estado, "parcial");
  assert.ok(x.fotos.fallidas.some((f) => f.pagina === "MOTOR"));
  assert.ok(x.fotos.fallidas.every((f) => f.motivo === "fallo"));
});

test("ola7 fotos · límite: si se acaba el espacio en las fotos, el texto se conserva y dice cuáles faltan", async () => {
  const { descargar, leerDescarga } = await cargar();
  // 2 páginas del sitio + índice + 2 páginas de hardware = 5. Con 6 cabe una cosa más: la foto o la nota final, no las dos.
  for (const [cupo, fotos] of [[7, 1], [6, 0]]) {
    const c = almacen({ cupo });
    const x = await descargar(deps(c, red(MD), { concurrencia: 1 }));
    assert.equal(x.estado, "parcial", `cupo ${cupo}`);
    assert.equal(x.fotos.guardadas, fotos, `cupo ${cupo}`);
    assert.equal(x.fotos.fallidas.length, 2 - fotos);
    assert.ok(x.fotos.fallidas.every((f) => f.motivo === "espacio" && f.nombre));
    assert.equal(guardadas(c).filter((u) => u.includes("/api/archivos/")).length, fotos, "lo contado es lo guardado");
    assert.ok(guardadas(c).includes(abs(PAGINA("motor"))));
    assert.equal((await leerDescarga(c))?.fotos.fallidas.length, 2 - fotos);
  }
  // Si no cabe ni el texto, sigue siendo «espacio», como siempre.
  assert.deepEqual(await descargar(deps(almacen({ cupo: 3 }), red(MD))), { estado: "espacio" });
});

test("ola7 fotos · no se pierde lo anterior: una copia completa con fotos se queda si a la nueva le falta alguna", async () => {
  const { descargar } = await cargar();
  const mal = { [foto(1)]: () => basica("", 500) };
  const c = almacen();
  const previa = await anterior(c, { guardadas: 2, bytes: 150, fallidas: [] });
  const x = await descargar(deps(c, red(MD, mal)));
  assert.equal(x.estado, "incompleta");
  assert.deepEqual(x.fotos.fallidas.map((f) => f.nombre), ["placa.jpg"]);
  assert.deepEqual(nombres(c), [previa]);
  // Si la anterior no tenía fotos, la nueva la mejora: se queda la nueva.
  const d = almacen();
  const sinFotos = await anterior(d);
  assert.equal((await descargar(deps(d, red(MD, mal)))).estado, "parcial");
  assert.ok(!nombres(d).includes(sinFotos));
});

test("ola7 fotos · sesión vencida en una foto: «sesion» y no queda nada", async () => {
  const { descargar } = await cargar();
  const c = almacen();
  await anterior(c, { guardadas: 2, bytes: 150, fallidas: [] });
  assert.deepEqual(await descargar(deps(c, red(MD, { [foto(1)]: () => basica("", 401) }))), { estado: "sesion" });
  assert.deepEqual(nombres(c), []);
});

test("ola7 fotos · permisos: si el servidor niega la disciplina, no se pide ninguna foto suya", async () => {
  const { descargar, medirFotos } = await cargar();
  const r = red(MD, { [INDICE]: () => basica("", 403) });
  const x = await descargar(deps(almacen(), r));
  assert.deepEqual(x.fotos, { guardadas: 0, bytes: 0, fallidas: [] });
  assert.deepEqual(await medirFotos(deps(almacen(), r)), { estado: "lista", cuantas: 0, bytes: 0, aproximado: false });
  assert.deepEqual(r.fotos(), []);
});

// ---------- medir ----------

test("ola7 fotos · medirFotos: cuántas y cuánto ocupan, sin bajar ninguna ni guardar nada", async () => {
  const { medirFotos } = await cargar();
  const c = almacen();
  const r = red(MD);
  assert.deepEqual(await medirFotos(deps(c, r)), { estado: "lista", cuantas: 2, bytes: 150, aproximado: false });
  assert.deepEqual(r.fotos(), []);
  assert.deepEqual([...c.datos.keys()], []);
  const sinTamano = ARCHIVOS.map((a) => (a.id === id(2) ? { ...a, tamano: undefined } : a));
  assert.deepEqual(await medirFotos(deps(c, red(MD, {}, sinTamano))), { estado: "lista", cuantas: 2, bytes: 100, aproximado: true });
  assert.equal((await medirFotos(deps(c, red(MD, { [PAGINA("motor")]: () => basica("", 500) })))).aproximado, true, "una página que no se pudo leer");
});

test("ola7 fotos · medirFotos: sin red, sin sesión o sin lista lo dice y nunca lanza", async () => {
  const { medirFotos } = await cargar();
  const corte = () => { throw new TypeError("sin red"); };
  assert.deepEqual(await medirFotos(deps(almacen(), red(MD, { "/descarga.json": corte }))), { estado: "red" });
  assert.deepEqual(await medirFotos(deps(almacen(), red(MD, { "/descarga.json": () => basica("", 401) }))), { estado: "sesion" });
  assert.deepEqual(await medirFotos(deps(almacen(), red(MD, { [LISTA_FOTOS]: () => basica("", 503) }))), { estado: "fallo" });
  assert.deepEqual(await medirFotos({}), { estado: "fallo" });
});

// ---------- service worker ----------

function sw(responder) {
  const oyentes = {};
  const caches = almacen();
  class Peticion extends Request {}
  const ctx = {
    URL, Request: Peticion, Response, Headers, console, setTimeout, clearTimeout, caches,
    location: new URL(`${ORIGEN}/sw.js`), fetch: async (r) => responder(typeof r === "string" ? r : r.url),
    addEventListener: (t, f) => (oyentes[t] = f), skipWaiting() {}, registration: { scope: `${ORIGEN}/` },
    clients: { claim: async () => {}, matchAll: async () => [] },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), ctx);
  return {
    caches,
    async pedir(url, mode = "no-cors") {
      const espera = [];
      let r;
      oyentes.fetch({ request: { url: abs(url), method: "GET", mode, headers: new Headers() }, respondWith: (p) => (r = Promise.resolve(p)), waitUntil: (p) => espera.push(p) });
      const res = await r;
      for (let i = 0; i < espera.length; i++) await espera[i];
      return res;
    },
    async mensaje(data) {
      const espera = [];
      oyentes.message({ data, waitUntil: (p) => espera.push(p), ports: [] });
      await Promise.all(espera);
    },
  };
}
const COPIA = `vtdocs-descarga-${VERSION}-${AHORA}`;
async function sembrar(c, urls, marca = Date.now() - 1000) {
  const cache = await c.open(COPIA);
  for (const u of urls) await cache.put(u, basica(`copia ${u}`));
  await (await c.open("vtdocs-sesion")).put("/__vtdocs/sesion", basica({ ms: marca }));
}
const sinRed = () => { throw new TypeError("sin red"); };

test("ola7 fotos · sin conexión la foto sale de la descarga, escrita de cualquiera de sus formas; vencida o sin copia, no", async () => {
  const s = sw(sinRed);
  await sembrar(s.caches, [foto(1)]);
  for (const u of [foto(1), `/api/archivos?id=${id(1)}&proyecto=uuv`]) assert.equal(await (await s.pedir(u))?.text(), `copia ${foto(1)}`, u);
  assert.equal((await s.pedir(foto(2)))?.type, "error");
  assert.equal(await s.pedir(`${foto(1)}&x=1`), undefined, "otra consulta no se intercepta");
  assert.equal(await s.pedir(LISTA_FOTOS), undefined);
  assert.equal(await (await s.pedir(foto(1), "navigate")).text(), `copia ${foto(1)}`, "abierta desde un enlace");
  assert.match(await (await s.pedir(foto(2), "navigate")).text(), /Sin conexión/);
  const v = sw(sinRed);
  await sembrar(v.caches, [foto(1)], Date.now() - 31 * 864e5);
  assert.equal((await v.pedir(foto(1)))?.type, "error");
  const v2 = sw(sinRed);
  await sembrar(v2.caches, [foto(1)], Date.now() - 31 * 864e5);
  assert.match(await (await v2.pedir(foto(1), "navigate")).text(), /venció/);
});

test("ola7 fotos · con conexión responde la red y no guarda nada", async () => {
  const s = sw(() => basica("nueva"));
  await sembrar(s.caches, []);
  assert.equal(await (await s.pedir(foto(1))).text(), "nueva");
  assert.deepEqual(guardadas(s.caches, COPIA), []);
});

test("ola7 fotos · al salir, con un 401 o sin acceso al proyecto se borran; las de otro proyecto siguen", async () => {
  const urls = [foto(1), foto(2), foto(1, "usv"), INDICE, PAGINA("pcb")];
  for (const accion of [(s) => s.mensaje({ tipo: "salir" }), (s) => s.pedir(foto(1))]) {
    const s = sw(() => basica("", 401));
    await sembrar(s.caches, urls);
    await accion(s);
    assert.equal(s.caches.datos.has(COPIA), false);
  }
  const s = sw(() => basica("", 403));
  await sembrar(s.caches, urls);
  await s.pedir(INDICE, "cors");
  assert.deepEqual(guardadas(s.caches, COPIA), [abs(foto(1, "usv"))]);
  const una = sw(() => basica("", 404));
  await sembrar(una.caches, urls);
  await una.pedir(`/api/archivos?proyecto=uuv&id=${id(1)}`);
  assert.deepEqual(guardadas(una.caches, COPIA), urls.slice(1).map(abs), "un 404 borra solo esa foto");
});

test("ola7 fotos · la nota de la descarga resta lo que ocupaba cada foto quitada, también con dos rechazos a la vez", async () => {
  const s = sw(() => basica("", 403));
  await sembrar(s.caches, []);
  const cache = await s.caches.open(COPIA);
  await cache.put(foto(1), basica("x".repeat(100)));
  await cache.put(foto(2, "usv"), basica("x".repeat(50)));
  const nota = async () => (await cache.match("/__vtdocs/descarga")).json();
  const inicial = { ...META, bytes: 1150, fotos: { guardadas: 2, bytes: 150, fallidas: [] } };
  await cache.put("/__vtdocs/descarga", basica(inicial));
  await s.pedir(foto(1));
  let meta = await nota();
  assert.deepEqual([meta.bytes, meta.fotos.bytes, meta.fotos.guardadas], [1050, 50, 1]);

  await cache.put(foto(1), basica("x".repeat(100)));
  await cache.put("/__vtdocs/descarga", basica(inicial));
  await Promise.all([s.pedir(foto(1)), s.pedir(foto(2, "usv"))]);
  meta = await nota();
  assert.deepEqual([meta.bytes, meta.fotos.bytes, meta.fotos.guardadas], [1000, 0, 0]);
  assert.deepEqual(meta.fotos.fallidas.map((f) => f.pagina).sort(), ["usv", "uuv"]);
});

// ---------- página ----------

async function pagina({ meta = null, medir, descargar, borrar }) {
  const { conectarLeerSinConexion } = await import("../src/lib/leer-sin-conexion.ts");
  const src = readFileSync(new URL("../src/pages/leer-sin-conexion.astro", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const doc = new JSDOM(src.replace(/^---\n[^]*?\n---\n/, "").replace(/<script>[^]*?<\/script>/g, "")).window.document;
  const casilla = doc.querySelector("[data-lsc-fotos]");
  assert.ok(casilla, "falta la casilla [data-lsc-fotos]");
  const pedidos = [];
  const medidas = [];
  await conectarLeerSinConexion(doc, {
    caches: {}, origen: ORIGEN, zona: "UTC", ahora: () => AHORA, confirmar: () => true,
    acciones: {
      leerDescarga: async () => meta, leerMarca: async () => AHORA, consultarVersion: async () => VERSION, borrarDescarga: async () => { await borrar?.(); meta = null; },
      medirFotos: async (d) => (medidas.push(d), medir()), descargar: async (d) => (pedidos.push(d), descargar?.() ?? { estado: "lista", ...META }),
    },
  });
  const turno = () => new Promise((r) => setTimeout(r, 0));
  return {
    doc, casilla, pedidos, medidas, turno,
    boton: doc.querySelector("[data-lsc-descargar]"),
    marcar: async (v = true) => { casilla.checked = v; casilla.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true })); await turno(); },
    tamano: () => doc.querySelector("[data-lsc-fotos-tamano]").textContent,
    faltan: () => [...doc.querySelectorAll("[data-lsc-fotos-faltan] li")].filter((x) => !x.closest("[hidden]")).map((x) => x.textContent),
  };
}
const META = { version: VERSION, fecha: new Date(AHORA).toISOString(), bytes: 1000, guardadas: 5, paginas: 3, omitidas: 0, fallidas: 0, persistente: true };
const MEDIDA = { estado: "lista", cuantas: 12, bytes: 34 * 1048576, aproximado: false };

test("ola7 fotos · la página: casilla con etiqueta, apagada, y el aviso menciona las fotos", async () => {
  const f = await pagina({ medir: () => MEDIDA });
  assert.equal(f.casilla.type, "checkbox");
  assert.equal(f.casilla.checked, false);
  assert.equal(f.casilla.labels[0]?.textContent.trim(), "Incluir fotos");
  assert.match(f.doc.querySelector(".lsc-notas").textContent, /fotos/i);
  f.boton.click();
  await f.turno();
  assert.ok(!f.pedidos[0].fotos);
  assert.equal(f.medidas.length, 0, "sin marcarla no se mide nada");
});

test("ola7 fotos · al marcarla se ve el tamaño antes de poder descargar; al quitarla se descarga sin fotos", async () => {
  let soltar;
  const f = await pagina({ medir: () => new Promise((r) => (soltar = r)) });
  await f.marcar();
  assert.match(f.tamano(), /calculando/i);
  assert.equal(f.boton.disabled, true);
  soltar(MEDIDA);
  await f.turno();
  assert.match(f.tamano(), /12 fotos/);
  assert.match(f.tamano(), /34 MB/);
  assert.equal(f.boton.disabled, false);
  f.boton.click();
  await f.turno();
  assert.equal(f.pedidos[0].fotos, true);
  await f.marcar(false);
  assert.equal(f.tamano(), "");
  f.boton.click();
  await f.turno();
  assert.ok(!f.pedidos[1].fotos);
});

test("ola7 fotos · tamaño aproximado, una sola foto, ninguna y medida fallida se dicen claro", async () => {
  const con = async (medida) => {
    const f = await pagina({ medir: () => medida });
    await f.marcar();
    return f;
  };
  assert.match((await con({ ...MEDIDA, aproximado: true })).tamano(), /al menos/i);
  assert.match((await con({ ...MEDIDA, cuantas: 1 })).tamano(), /\b1 foto\b/);
  assert.match((await con({ ...MEDIDA, cuantas: 0, bytes: 0 })).tamano(), /no hay fotos/i);
  const mal = await con({ estado: "red" });
  assert.match(mal.tamano(), /no se pudo calcular/i);
  assert.equal(mal.casilla.checked, false, "sin tamaño no se incluyen");
  assert.equal(mal.boton.disabled, false, "el texto se puede descargar igual");
});

test("ola7 fotos · si se quita la casilla mientras calcula, la respuesta tardía no cuenta", async () => {
  let soltar;
  const f = await pagina({ medir: () => new Promise((r) => (soltar = r)) });
  await f.marcar();
  await f.marcar(false);
  assert.equal(f.boton.disabled, false);
  soltar(MEDIDA);
  await f.turno();
  assert.equal(f.tamano(), "");
});

test("ola7 fotos · las que faltan salen por su nombre, como texto, y la descarga no dice «Lista», tampoco al volver", async () => {
  const fotos = { guardadas: 1, bytes: 50, fallidas: [{ nombre: "<img src=x>.jpg", pagina: "PCB", motivo: "espacio" }, { nombre: "b.png", pagina: "Motor", motivo: "fallo" }] };
  const f = await pagina({ medir: () => MEDIDA, descargar: () => ({ estado: "parcial", ...META, fotos }) });
  await f.marcar();
  f.boton.click();
  await f.turno();
  const g = await pagina({ meta: { ...META, fotos }, medir: () => MEDIDA });
  for (const x of [f, g]) {
    assert.equal(x.doc.querySelector("[data-lsc-insignia]").textContent, "Incompleta");
    assert.match(x.doc.querySelector("[data-lsc-mensaje]").textContent, /2 fotos/);
    assert.doesNotMatch(x.doc.querySelector("[data-lsc-mensaje]").textContent, /0 archivos/);
    assert.equal(x.faltan().length, 2);
    assert.match(x.faltan()[0], /<img src=x>\.jpg.*PCB.*espacio/i);
    assert.equal(x.doc.querySelector("[data-lsc-fotos-faltan] img"), null);
  }
});

test("ola7 fotos · con una copia completa se ven cuántas fotos tiene y se avisa de que actualizar sin la casilla las quita", async () => {
  const f = await pagina({ meta: { ...META, fotos: { guardadas: 12, bytes: 9, fallidas: [] } }, medir: () => MEDIDA });
  assert.equal(f.doc.querySelector("[data-lsc-insignia]").textContent, "Lista");
  const filas = [...f.doc.querySelectorAll("[data-lsc-detalles] dt")].map((d) => [d.textContent, d.nextElementSibling.textContent]);
  assert.deepEqual(filas.find(([n]) => n === "Fotos"), ["Fotos", "12"]);
  assert.equal(f.casilla.checked, false);
  assert.match(f.tamano(), /12 fotos/);
  assert.match(f.tamano(), /marca|casilla/i);
});

test("ola7 fotos · un 403 en una foto borra las demás de su proyecto; un 404, solo esa", async () => {
  const urls = [foto(1), foto(2), foto(1, "usv"), PAGINA("pcb")];
  for (const [status, quedan] of [[403, [foto(1, "usv"), PAGINA("pcb")]], [404, [foto(2), foto(1, "usv"), PAGINA("pcb")]]]) {
    const s = sw(() => basica("", status));
    await sembrar(s.caches, urls);
    await s.pedir(foto(1));
    assert.deepEqual(guardadas(s.caches, COPIA).map(abs).sort(), quedan.map(abs).sort(), String(status));
  }
});

test("ola7 fotos · sin la lista, un enlace que quizá sea una foto cuenta como fallido; el PDF de un bloque no", async () => {
  const { descargar } = await cargar();
  const pedir = (md) => descargar(deps(almacen(), red({ a: md }, { [LISTA_FOTOS]: () => basica("", 503) })));
  const enlace = await pedir(`# A\n\n[Ver](${foto(1)})\n`);
  assert.deepEqual([enlace.estado, enlace.fotos.fallidas.length], ["parcial", 1]);
  const bloque = await pedir(`# A\n\n\`\`\`pdf\narchivo: ${id(3)}\n\`\`\`\n`);
  assert.deepEqual([bloque.estado, bloque.fotos.fallidas.length], ["lista", 0]);
});

test("ola7 fotos · si al quitar la casilla la medida descubre que la sesión venció, la página lo dice", async () => {
  let soltar;
  const f = await pagina({ medir: () => new Promise((r) => (soltar = r)) });
  await f.marcar();
  await f.marcar(false);
  soltar({ estado: "sesion" });
  await f.turno();
  assert.match(f.doc.body.textContent, /Sesión vencida/);
});

test("ola7 fotos · un 403 en una descarga terminada: su nota deja de decir que están todas y la página las cuenta", async () => {
  const { descargar, leerDescarga } = await cargar();
  const { fotosQueFaltan, vistaPara } = await import("../src/lib/leer-sin-conexion.ts");
  const s = sw(() => basica("", 403));
  assert.equal((await descargar(deps(s.caches, red(MD)))).estado, "lista");
  const antes = await leerDescarga(s.caches);
  await s.pedir(foto(7));
  const meta = await leerDescarga(s.caches);
  assert.ok(guardadas(s.caches).every((u) => !u.includes("/api/archivos/")));
  assert.deepEqual([meta.fotos.guardadas, meta.fotos.bytes, meta.bytes], [0, 0, antes.bytes - 150]);
  assert.equal(fotosQueFaltan(meta).length, 2);
  assert.match(vistaPara({ estado: "parcial", meta }).mensaje, /Faltan 2 fotos/);
  await s.pedir(foto(7));
  assert.equal(fotosQueFaltan(await leerDescarga(s.caches)).length, 2, "otro 403 no las cuenta dos veces");
});

test("ola7 fotos · si se pierde el acceso con la descarga en curso, no queda ninguna copia de ella", async () => {
  const { descargar } = await cargar();
  const s = sw(() => basica("", 403));
  const vieja = await anterior(s.caches);
  const r = red(MD, { [foto(2)]: async () => { await s.pedir(foto(1)); return basica("x".repeat(50)); } });
  assert.equal((await descargar(deps(s.caches, r))).estado, "cancelada");
  assert.deepEqual(nombres(s.caches), [vieja]);
});

test("ola7 fotos · perder el acceso a otro proyecto no cancela la descarga en curso", async () => {
  const { descargar } = await cargar();
  const s = sw(() => basica("", 403));
  const r = red(MD, { [foto(2)]: async () => {
    await s.pedir(foto(1, "usv"));
    await s.pedir("/api/hardware/?proyecto=usv&disciplina=electronica");
    return basica("x".repeat(50));
  } });
  assert.equal((await descargar(deps(s.caches, r))).estado, "lista");
});

test("ola7 fotos · un 403 no vuelve a crear una descarga ya borrada, y cuenta bien si la descarga termina a la vez", async () => {
  const s = sw(() => basica("", 403));
  await sembrar(s.caches, [foto(1)]);
  const listar = s.caches.keys;
  s.caches.keys = async () => {
    const lista = await listar();
    s.caches.keys = listar;
    await s.caches.delete(COPIA); // se borra entre que se ve y le toca el turno
    return lista;
  };
  await s.pedir(foto(1));
  assert.deepEqual(nombres(s.caches), []);

  for (const lleno of [false, true]) {
    await sembrar(s.caches, []);
    const cache = await s.caches.open(COPIA);
    await cache.put(foto(1), basica("x".repeat(100)));
    const abrir = s.caches.open;
    let fallos = lleno ? 1 : 0;
    s.caches.open = async (n) => {
      const c = await abrir(n);
      const poner = c.put;
      c.put = async (r, res) => {
        if (n === COPIA && r === "/__vtdocs/purga/uuv") {
          if (fallos-- > 0) throw new DOMException("lleno", "QuotaExceededError");
          if (!lleno) await poner("/__vtdocs/descarga", basica({ ...META, bytes: 1100, fotos: { guardadas: 1, bytes: 100, fallidas: [] } }));
        }
        return poner(r, res);
      };
      return c;
    };
    await s.pedir(foto(1));
    s.caches.open = abrir;
    if (lleno) assert.ok(await cache.match(PURGA + "/uuv"), "la marca se pone cuando ya hay sitio");
    else {
      const nota = await (await cache.match("/__vtdocs/descarga")).json();
      assert.deepEqual([nota.bytes, nota.fotos.guardadas, nota.fotos.fallidas.length], [1000, 0, 1]);
    }
    await s.caches.delete(COPIA);
  }
});

test("ola7 fotos · si la sesión vence mientras se borra sin quitar la casilla, o mientras se descarga, también lo dice", async () => {
  for (const accion of ["borrar", "descargar"]) {
    let soltar;
    let acabar;
    const espera = () => new Promise((r) => (acabar = r));
    const f = await pagina({ meta: accion === "borrar" ? META : null, medir: () => new Promise((r) => (soltar = r)), borrar: espera, descargar: espera });
    await f.marcar();
    if (accion === "descargar") await f.marcar(false);
    f.doc.querySelector(`[data-lsc-${accion}]`).click();
    await f.turno();
    soltar({ estado: "sesion" });
    await f.turno();
    acabar({ estado: "cancelada" });
    for (let i = 0; i < 4; i++) await f.turno();
    assert.match(f.doc.body.textContent, /Sesión vencida/, accion);
  }
});

test("ola7 fotos · si la sesión vence mientras se borra la descarga, al terminar lo dice", async () => {
  let soltar;
  let borrada;
  const f = await pagina({ meta: META, medir: () => new Promise((r) => (soltar = r)), borrar: () => new Promise((r) => (borrada = r)) });
  await f.marcar();
  await f.marcar(false);
  f.doc.querySelector("[data-lsc-borrar]").click();
  soltar({ estado: "sesion" });
  await f.turno();
  borrada();
  await f.turno();
  await f.turno();
  assert.match(f.doc.body.textContent, /Sesión vencida/);
});
