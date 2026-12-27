// Actividad de cada persona separada por cuenta: rutas, limpieza, búsquedas recientes, favoritos, tutoriales y altas.
// Varias pestañas comparten un localStorage, como en un mismo perfil del navegador.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { textoPlano } from "../lib/buscar-hardware.mjs";
import { almacenDeCuenta, cuentaComprobada, almacenPersonal, claveDeCuenta, claveSinCuenta, conCuenta, EVENTO_CUENTA_INVALIDADA, fijarCuenta, hayTextoEscrito, invalidarCuenta } from "../src/lib/cuenta-lectura.ts";
import { alCargarUsuario, CLAVE_USUARIO } from "../src/lib/pwa.ts";
import { almacenSeguro, reiniciar } from "../src/lib/rutas.ts";
import { leerVistas } from "../src/lib/vistas.ts";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
const guiones = new Map();
const guion = (nombre) => {
  if (!guiones.has(nombre)) guiones.set(nombre, buildSync({ entryPoints: [join(RAIZ, `src/scripts/${nombre}.ts`)], bundle: true, platform: "browser", format: "iife", write: false }).outputFiles[0].text);
  return guiones.get(nombre);
};
const ventanas = [];
after(() => ventanas.forEach((w) => w.close()));

const almacenLocal = (datos) => ({
  getItem: (k) => datos.get(k) ?? null,
  setItem: (k, v) => void datos.set(k, String(v)),
  removeItem: (k) => void datos.delete(k),
  key: (i) => [...datos.keys()][i] ?? null,
  get length() { return datos.size; },
});
const attr = (x) => JSON.stringify(x).replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// `datos` null: el navegador bloquea el almacenamiento (leer localStorage lanza).
function pestana(datos, nombre, html, { url = "https://docs.ejemplo/uuv/", preparar } = {}) {
  const { window: w } = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url, runScripts: "outside-only", pretendToBeVisual: true });
  ventanas.push(w);
  Object.defineProperty(w, "localStorage", datos ? { value: almacenLocal(datos) } : { get() { throw new w.DOMException("bloqueado", "SecurityError"); } });
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.scrollTo = () => {};
  w.CSS = { escape: (x) => x };
  preparar?.(w);
  w.eval(guion(nombre));
  const d = w.document;
  const alAbrir = datos?.get(CLAVE_USUARIO) ?? null;
  return {
    w, d, $: (s) => d.querySelector(s),
    entrar: (login, rechazada = false) => alCargarUsuario(login && { login }, { doc: d, caches: undefined, almacen: () => w.localStorage, sesion: () => (login || rechazada ? login : undefined), alAbrir }),
    pulsar: (s) => d.querySelector(s).click(),
  };
}

const paso = (page) => ({ route: `/uuv/${page}/`, page: `${page}.md`, title: page, nota: "" });
const RUTAS = [{ id: "control", nombre: "Control", pasos: [paso("a"), paso("b")] }, { id: "vision", nombre: "Visión", pasos: [paso("c")] }];
const HTML_RUTAS = `<div class="rutas" data-proyecto="uuv" data-rutas="${attr(RUTAS)}">${RUTAS.map((r) => `<input type="radio" name="rol" value="${r.id}">
  <section class="rutas-panel" data-rol="${r.id}">${r.pasos.map((_, i) => `<input type="checkbox" data-i="${i}">`).join("")}<p class="rutas-contador"></p></section>`).join("")}</div>`;
const HTML_PIE = `<h1>A</h1><aside class="ruta-paso" data-proyecto="uuv" data-page="a.md" data-rutas="${attr(RUTAS)}" hidden></aside>`;
const casilla = (rol, i) => `[data-rol="${rol}"] input[data-i="${i}"]`;
const rolVisto = (p) => p.$(".rutas-panel:not([hidden])").dataset.rol;

const FILAS = ["n1", "n2", "n3"].map((id) => ({ id, paquete: "p", ejecutable: id }));
const HTML_LIMPIEZA = `<main data-limpieza data-proyecto="uuv"><p data-resumen></p><table data-seccion="sinuso">${FILAS.map((f) => `<tr data-fila="${attr(f)}"><td><input type="checkbox" data-id="${f.id}"></td></tr>`).join("")}</table></main>`;
const caja = (id) => `input[data-id="${id}"]`;
const revisados = (p) => FILAS.map((f) => f.id).filter((id) => p.$(caja(id)).checked);

const DIALOGO = leer("src/layouts/Base.astro").match(/<dialog class="search-dialog"[\s\S]*?<\/dialog>/)[0].replace(/\{sugerencias[\s\S]*?\n\s*\)\}/, "");
const HTML_BUSCAR = `<button data-search-open></button>${DIALOGO}`;
const recientes = (p) => {
  p.pulsar("[data-search-open]");
  const vistos = [...p.d.querySelectorAll("[data-recientes] button")].map((b) => b.textContent);
  p.$("#search").close();
  return vistos;
};
const buscarYAbrir = (p, texto) => {
  p.$("[data-busqueda-provisional]").value = texto;
  p.$("[data-busqueda-hw-lista]").innerHTML = '<li><a href="#x">r</a></li>';
  p.pulsar("[data-busqueda-hw-lista] a");
  p.$("[data-busqueda-provisional]").value = "";
};

const TUTORIAL = { id: "t", route: "/uuv/rutas/t/", pasos: [{ id: "uno" }, { id: "dos" }] };
const HTML_TUTORIAL = `<div class="tutorial" data-proyecto="uuv" data-tutorial="${attr(TUTORIAL)}"><input type="checkbox" data-paso="uno"><input type="checkbox" data-paso="dos"><p data-contador></p></div>`;

const HTML_PAGINA = `<div data-pagina data-proyecto="uuv" data-route="/uuv/a/" data-title="A" data-firma="f2"><p class="aviso-cambio" hidden></p></div>
  <button data-favorito hidden></button><nav data-favoritos-lista data-proyecto="uuv" hidden></nav><a data-continuar-visita data-proyecto="uuv" hidden></a>`;
const favoritos = (p) => [...p.d.querySelectorAll("[data-favoritos-lista] li a")].map((a) => a.textContent);

// Cada actividad con: qué hace la persona, qué se ve si está hecha y cómo se guardaba antes de separarla por cuenta.
const ACTIVIDADES = {
  "paso de una ruta": { nombre: "rutas", html: HTML_RUTAS, hacer: (p) => p.pulsar(casilla("control", 0)), ver: (p) => p.$(casilla("control", 0)).checked, viejo: ["rutas:uuv:control:pagina:a.md", "1"] },
  "paso de una ruta, clave por índice": { nombre: "rutas", html: HTML_RUTAS, hacer: (p) => p.pulsar(casilla("control", 0)), ver: (p) => p.$(casilla("control", 0)).checked, viejo: ["rutas:uuv:control:0", "1"] },
  "rol elegido": { nombre: "rutas", html: HTML_RUTAS, hacer: (p) => p.pulsar('input[value="vision"]'), ver: (p) => rolVisto(p) === "vision", viejo: ["rutas:uuv:rol", "vision"] },
  "revisados de limpieza": { nombre: "limpieza", html: HTML_LIMPIEZA, hacer: (p) => p.pulsar(caja("n1")), ver: (p) => revisados(p).includes("n1"), viejo: ["limpieza-revisados-uuv", '["n1"]'] },
  "búsquedas recientes": { nombre: "busqueda", html: HTML_BUSCAR, hacer: (p) => buscarYAbrir(p, "motor"), ver: (p) => recientes(p).includes("motor"), viejo: ["busqueda:recientes", '["motor"]'] },
  "paso de un tutorial": { nombre: "tutoriales", html: HTML_TUTORIAL, hacer: (p) => p.pulsar('[data-paso="uno"]'), ver: (p) => p.$('[data-paso="uno"]').checked, viejo: ["tutoriales:uuv:t:paso:uno", "1"] },
  favorito: { nombre: "personal", html: HTML_PAGINA, hacer: (p) => p.pulsar("[data-favorito]"), ver: (p) => p.$("[data-favorito]").getAttribute("aria-pressed") === "true" && favoritos(p).length === 1, viejo: ["personal:uuv:favoritos", '[{"route":"/uuv/a/","title":"A"}]'] },
};
const deCuenta = (datos, cuenta) => [...datos].filter(([k]) => k.startsWith(claveDeCuenta(cuenta, ""))).sort();

for (const [actividad, { nombre, html, hacer, ver, viejo }] of Object.entries(ACTIVIDADES)) {
  test(`${actividad}: otra cuenta no lo ve y al volver la primera sigue ahí`, async () => {
    const datos = new Map();
    const ana = pestana(datos, nombre, html);
    await ana.entrar("Ana");
    assert.equal(ver(ana), false);
    hacer(ana);
    assert.equal(ver(ana), true);
    const beto = pestana(datos, nombre, html);
    assert.equal(ver(beto), false, "antes de comprobar la sesión no se enseña lo de nadie");
    await beto.entrar("beto");
    assert.equal(ver(beto), false);
    const vuelve = pestana(datos, nombre, html);
    await vuelve.entrar("ana");
    assert.equal(ver(vuelve), true, "el login no distingue mayúsculas");
  });

  test(`${actividad}: una pestaña vieja de otra cuenta no escribe en la nueva`, async () => {
    const datos = new Map();
    const vieja = pestana(datos, nombre, html);
    await vieja.entrar("ana");
    const nueva = pestana(datos, nombre, html);
    await nueva.entrar("beto");
    const antes = deCuenta(datos, "beto");
    hacer(vieja);
    assert.deepEqual(deCuenta(datos, "beto"), antes);
    const recarga = pestana(datos, nombre, html);
    await recarga.entrar("beto");
    assert.equal(ver(recarga), false);
  });

  test(`${actividad}: lo guardado sin cuenta no se atribuye a nadie ni se borra`, async () => {
    for (const [guardado, login] of [["ana", "ana"], ["ana", "beto"], [null, "beto"], ["ana", null]]) {
      const datos = new Map([viejo, ...(guardado ? [[CLAVE_USUARIO, guardado]] : [])]);
      const p = pestana(datos, nombre, html);
      await p.entrar(login);
      assert.equal(ver(p), false, `${guardado} → ${login}`);
      assert.equal(datos.get(viejo[0]), viejo[1], `${guardado} → ${login}`);
    }
  });

  test(`${actividad}: lo hecho antes de comprobar la cuenta no se pierde; sin sesión o bloqueado, sigue funcionando`, async () => {
    const datos = new Map([[CLAVE_USUARIO, "ana"]]);
    const p = pestana(datos, nombre, html);
    hacer(p);
    assert.equal(ver(p), true);
    await p.entrar("ana");
    assert.equal(ver(p), true);
    const recarga = pestana(datos, nombre, html);
    await recarga.entrar("ana");
    assert.equal(ver(recarga), true, "quedó guardado en su cuenta");

    const sinSesion = new Map([[CLAVE_USUARIO, "ana"]]);
    const q = pestana(sinSesion, nombre, html);
    await q.entrar(null, true);
    hacer(q);
    assert.equal(ver(q), true, "dentro de la página se puede usar");
    assert.deepEqual([...sinSesion], [[CLAVE_USUARIO, "ana"]], "y no se guarda en ninguna cuenta");

    const bloqueada = pestana(null, nombre, html);
    await bloqueada.entrar("ana");
    assert.doesNotThrow(() => hacer(bloqueada));
  });
}

test("lo hecho antes de comprobar la cuenta se suma a lo guardado, no lo pisa", async () => {
  const datos = new Map([
    [CLAVE_USUARIO, "ana"],
    [claveDeCuenta("ana", "limpieza-revisados-uuv"), '["n2","n3"]'],
    [claveDeCuenta("ana", "busqueda:recientes"), '["sonar"]'],
    [claveDeCuenta("ana", "personal:uuv:favoritos"), '[{"route":"/uuv/a/","title":"A"},{"route":"/uuv/b/","title":"B"}]'],
    [claveDeCuenta("ana", "rutas:uuv:rol"), "vision"],
  ]);
  const limpieza = pestana(datos, "limpieza", HTML_LIMPIEZA);
  limpieza.pulsar(caja("n1"));
  limpieza.pulsar(caja("n2"));
  limpieza.pulsar(caja("n2"));
  await limpieza.entrar("ana");
  assert.deepEqual(revisados(limpieza), ["n1", "n3"], "n2 se marcó y se desmarcó: manda lo último");
  assert.deepEqual(JSON.parse(datos.get(claveDeCuenta("ana", "limpieza-revisados-uuv"))).sort(), ["n1", "n3"]);

  const buscador = pestana(datos, "busqueda", HTML_BUSCAR);
  buscarYAbrir(buscador, "motor");
  await buscador.entrar("ana");
  assert.deepEqual(recientes(buscador), ["motor", "sonar"]);

  const pagina = pestana(datos, "personal", HTML_PAGINA);
  pagina.pulsar("[data-favorito]");
  await pagina.entrar("ana");
  assert.deepEqual(favoritos(pagina), ["A", "B"], "pedir guardar lo que ya era favorito no lo quita");

  const rutas = pestana(datos, "rutas", HTML_RUTAS);
  assert.equal(rolVisto(rutas), "control");
  rutas.pulsar(casilla("control", 1));
  await rutas.entrar("ana");
  assert.equal(rolVisto(rutas), "vision", "su rol guardado");
  assert.equal(datos.get(claveDeCuenta("ana", "rutas:uuv:control:pagina:b.md")), "1");
  assert.equal(datos.has(claveDeCuenta("ana", "rutas:uuv:control:pagina:a.md")), false);
});

test("ruta activa: el pie del paso y el botón de salir son de la cuenta que la empezó", async () => {
  const activa = claveDeCuenta("ana", "rutas:uuv:activa");
  const datos = new Map([[activa, "control"], ["rutas:uuv:activa", "control"]]);
  const beto = pestana(datos, "rutas", HTML_PIE);
  await beto.entrar("beto");
  assert.equal(beto.$(".ruta-paso").hidden, true);
  const ana = pestana(datos, "rutas", HTML_PIE);
  await ana.entrar("ana");
  assert.match(ana.$(".ruta-paso").textContent, /Ruta Control · paso 1 de 2/);
  ana.pulsar(".ruta-paso input");
  assert.equal(datos.get(claveDeCuenta("ana", "rutas:uuv:control:pagina:a.md")), "1");
  ana.pulsar(".ruta-salir");
  assert.equal(datos.has(activa), false);
  assert.equal(datos.get("rutas:uuv:activa"), "control");
});

test("reiniciar una ruta borra también los pasos retirados, solo en su cuenta", () => {
  const claves = ["rutas:uuv:control:7", "rutas:uuv:control:pagina:retirada.md", "rutas:uuv:vision:pagina:c.md"];
  const datos = new Map(["ana", "beto"].flatMap((c) => claves.map((k) => [claveDeCuenta(c, k), "1"])));
  reiniciar(almacenDeCuenta(almacenSeguro(() => almacenLocal(datos)), "ana"), "uuv", RUTAS[0]);
  assert.deepEqual(deCuenta(datos, "ana").map(([k]) => k), [claveDeCuenta("ana", claves[2])]);
  assert.equal(deCuenta(datos, "beto").length, 3);
});

test("última visita y aviso de cambios: cada cuenta tiene los suyos", async () => {
  const datos = new Map([
    [claveDeCuenta("ana", "personal:uuv:ultima"), '{"route":"/uuv/b/","title":"B","scroll":0.5}'],
    [claveDeCuenta("ana", "personal:uuv:visto:/uuv/a/"), "f1"],
  ]);
  const PORTADA = '<a data-continuar-visita data-proyecto="uuv" hidden></a>';
  const portada = async (login) => {
    const p = pestana(datos, "personal", PORTADA);
    await p.entrar(login);
    return p.$("a").hidden ? null : p.$("a").textContent;
  };
  assert.equal(await portada("beto"), null);
  assert.equal(await portada("ana"), "Continuar: B");
  const aviso = async (login) => {
    const p = pestana(datos, "personal", HTML_PAGINA);
    await p.entrar(login);
    return !p.$(".aviso-cambio").hidden;
  };
  assert.equal(await aviso("beto"), false, "beto no la había visto");
  assert.equal(await aviso("ana"), true, "cambió desde la visita de ana");
  assert.equal(await portada("ana"), "Continuar: A");
});

test("tablero de Software y portada del proyecto: el avance de las rutas es el de la cuenta", async () => {
  const datos = new Map([[claveDeCuenta("ana", "rutas:uuv:rol"), "vision"], ["rutas:uuv:rol", "vision"], [claveDeCuenta("ana", "rutas:uuv:control:pagina:a.md"), "1"], ["rutas:uuv:control:pagina:b.md", "1"]]);
  const seccion = `<div data-seccion-tablero="uuv" data-seccion-rutas="${attr(["/uuv/a/", "/uuv/b/", "/uuv/c/"])}" data-rutas-proyecto="${attr(RUTAS)}"><div class="tb-sec-cab"><p data-seccion-ambito></p></div></div>`;
  const ambito = async (login) => {
    const p = pestana(datos, "seccion", seccion);
    await p.entrar(login);
    return p.$("[data-seccion-ambito]").textContent;
  };
  assert.match(await ambito("ana"), /Visión/);
  assert.doesNotMatch(await ambito("beto"), /Visión/);
  const caratula = `<div data-proyecto-tablero="uuv"><div class="tb-rutas" data-rutas="${attr(RUTAS)}"><a class="tb-rt" data-ruta-id="control"><i data-ruta-paso></i><i data-ruta-paso></i></a></div></div>`;
  const puntos = async (login) => {
    const p = pestana(datos, "caratula", caratula);
    await p.entrar(login);
    return [...p.d.querySelectorAll("[data-ruta-paso]")].map((x) => x.classList.contains("is-done"));
  };
  assert.deepEqual(await puntos("ana"), [true, false]);
  assert.deepEqual(await puntos("beto"), [false, false]);
});

test("tablero de Software: una página leída con acentos se marca en su tramo y en la etiqueta", async () => {
  const rutas = ["/uuv/operación/", "/uuv/b/"];
  const html = `<div data-seccion-tablero="uuv" data-seccion-rutas="${attr(rutas)}" data-rutas-proyecto="[]"><div class="tb-grupo"><div class="tb-seg">${rutas.map((r) => `<i data-ruta="${r}"></i>`).join("")}</div></div></div>`;
  for (const guardada of ["/uuv/operaci%C3%B3n/", "/uuv/operación/"]) {
    const p = pestana(new Map([[claveDeCuenta("ana", "lectura:uuv:leidas"), JSON.stringify([guardada])]]), "seccion", html);
    await p.entrar("ana");
    assert.deepEqual([...p.d.querySelectorAll("i")].map((i) => i.classList.contains("on")), [true, false], guardada);
    assert.equal(p.$(".tb-seg").getAttribute("aria-label"), "1 de 2 páginas leídas");
  }
});

test("almacén bloqueado: los tutoriales siguen en memoria al saberse la cuenta", async () => {
  const p = pestana(null, "tutoriales", HTML_TUTORIAL);
  p.pulsar('[data-paso="uno"]');
  await p.entrar("ana");
  p.pulsar('[data-paso="dos"]');
  assert.equal(p.$("[data-contador]").textContent, "2 de 2 pasos hechos");
});

test("almacén bloqueado: favoritos, búsquedas y pasos hechos antes de saber la cuenta siguen a la vista", async () => {
  const pagina = pestana(null, "personal", HTML_PAGINA);
  pagina.pulsar("[data-favorito]");
  await pagina.entrar("ana");
  assert.deepEqual(favoritos(pagina), ["A"]);
  const buscador = pestana(null, "busqueda", HTML_BUSCAR);
  buscarYAbrir(buscador, "motor");
  await buscador.entrar("ana");
  assert.deepEqual(recientes(buscador), ["motor"]);
  const rutas = pestana(null, "rutas", HTML_RUTAS);
  rutas.pulsar(casilla("control", 1));
  await rutas.entrar("ana");
  assert.equal(rutas.$(casilla("control", 1)).checked, true);
  invalidarCuenta(pagina.d, null);
  pagina.pulsar("[data-favorito]");
  assert.deepEqual(favoritos(pagina), [], "lo que estaba en memoria tampoco se usa si la cuenta se invalida");
});

test("editor de bloques: guardar no reemplaza sin preguntar un borrador que no se llegó a mostrar", async () => {
  const clave = claveDeCuenta("ana", "vanttec:demo-bloques:v1:tablero");
  const previo = JSON.stringify([{ id: "mio", titulo: "Mío", texto: "de antes" }]);
  const HTML = `<main data-editor-demo><select data-contexto><option value="tablero"></option><option value="pagina"></option></select><button data-vista></button>
    <button data-guardar></button><p data-estado></p><section data-edicion><ol data-fichas></ol><button data-agregar></button></section>
    <section data-hoja hidden><h2 data-titulo></h2><div data-cuerpo></div></section></main>`;
  for (const [editar, aceptar] of [[false, null], [true, false], [true, true]]) {
    const datos = new Map([[CLAVE_USUARIO, "ana"], [clave, previo]]);
    const preguntas = [];
    const p = pestana(datos, "bloques-editor-demo", HTML, { preparar: (w) => { w.confirm = (t) => { preguntas.push(t); return aceptar; }; } });
    const titulo = () => p.$("[data-fichas] input");
    if (editar) {
      titulo().value = "Nuevo";
      titulo().dispatchEvent(new p.w.Event("input"));
    }
    await p.entrar("ana");
    assert.equal(titulo().value, editar ? "Nuevo" : "Mío");
    p.pulsar("[data-guardar]");
    assert.equal(preguntas.length, editar ? 1 : 0);
    assert.equal(JSON.parse(datos.get(clave))[0].titulo, aceptar ? "Nuevo" : "Mío");
    if (aceptar) p.pulsar("[data-guardar]");
    assert.equal(preguntas.length, editar ? 1 : 0, "una vez decidido no se vuelve a preguntar");
  }
});

test("almacenPersonal: si la cuenta ya se conoce no pasa por memoria; claveSinCuenta solo reconoce la propia", () => {
  const { window: w } = new JSDOM("");
  ventanas.push(w);
  const datos = new Map();
  assert.equal(claveSinCuenta(w.document, "cuenta:ana:x"), null, "aún no se sabe la cuenta");
  fijarCuenta(w.document, "Ana");
  let avisos = 0, veces = 0;
  const { alm, cambiar } = almacenPersonal(w.document, almacenSeguro(() => almacenLocal(datos)), () => avisos++);
  cambiar(() => { veces++; alm.set("x", "1"); });
  assert.deepEqual([[...datos], avisos, veces], [[["cuenta:ana:x", "1"]], 0, 1]);
  assert.equal(claveSinCuenta(w.document, "cuenta:ana:x"), "x");
  assert.equal(claveSinCuenta(w.document, "cuenta:beto:x"), null);
  assert.equal(claveSinCuenta(w.document, "x"), null);
});

test("cuenta invalidada: los almacenes ya entregados no leen ni guardan; con la misma cuenta no cambia nada", () => {
  const { window: w } = new JSDOM("<textarea>a</textarea><input type=checkbox>");
  ventanas.push(w);
  const d = w.document;
  const datos = new Map([[claveDeCuenta("ana", "x"), "1"]]);
  const base = almacenSeguro(() => almacenLocal(datos));
  assert.equal(invalidarCuenta(d, null), false, "la página no era de nadie");
  fijarCuenta(d, "Ana");
  let propio;
  conCuenta(d, base, (alm) => { propio = alm; });
  const { alm } = almacenPersonal(d, base);
  assert.equal(invalidarCuenta(d, "ana"), false);
  assert.deepEqual([propio.get("x"), alm.get("x"), propio.claves()], ["1", "1", ["x"]]);
  assert.equal(invalidarCuenta(d, "beto"), true);
  for (const a of [propio, alm]) {
    a.set("y", "2");
    a.remove("x");
    assert.deepEqual([a.get("x"), a.claves()], [null, []]);
  }
  assert.deepEqual([...datos], [[claveDeCuenta("ana", "x"), "1"]]);
  assert.equal(hayTextoEscrito(d), false);
  d.querySelector("input").checked = true;
  assert.equal(hayTextoEscrito(d), false);
  d.querySelector("textarea").value = "ab";
  assert.equal(hayTextoEscrito(d), true);
  d.body.innerHTML = '<div contenteditable="true"></div>';
  assert.equal(hayTextoEscrito(d), true, "editor visual abierto");
});

test("vistas guardadas y recorridos del grafo van por cuenta; rama y minimapa son del aparato", () => {
  const s = leer("src/components/RoboticsGraph.tsx");
  const usos = [...s.matchAll(/\bstorage(?:\.(?:get|set|remove)\(([^,)]+)|, )/g)].map((m) => m[1] ?? "conCuenta");
  assert.deepEqual([...new Set(usos)].sort(), ["claveMinimapa", "claveRama(projectId", "conCuenta"]);
  assert.match(s, /conCuenta\(document, storage, setPropio\)/);
  assert.deepEqual(leerVistas(null), []);
});

test("ningún otro archivo guarda en el navegador sin pasar por la cuenta, salvo preferencias del aparato", () => {
  const DEL_APARATO = new Set([
    "components/ComparadorToggles.tsx", // capas visibles del comparador
    "lib/kicad-fondo.ts", // fondo del visor
    "scripts/barras.ts", "scripts/nav-grupos.ts", // barras y grupos plegados
    "scripts/lectura.ts", // letra y ancho
    "scripts/rama.ts", // rama del código
    "scripts/tema-inline.js", "scripts/tablero-inline.js", // se aplican antes de pintar
    "layouts/Base.astro", // tema; el resto son las comprobaciones de la sesión
  ]);
  const sinCuenta = readdirSync(join(RAIZ, "src"), { recursive: true })
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /\.(ts|tsx|astro|js|mjs)$/.test(f) && !DEL_APARATO.has(f))
    .filter((f) => {
      const s = leer(`src/${f}`).replace(/\/\/.*$/gm, "");
      return /localStorage\s*(\)|\.|\?\.)/.test(s) && !/\b(conCuenta|almacenPersonal)\(/.test(s);
    });
  assert.deepEqual(sinCuenta, []);
});

// ---------- textoPlano ----------
const CASOS = {
  "normal": ["antes\n```js\ncodigo\n```\ndespués", "antes después"],
  "otro carácter no cierra": ["a\n```\nx\n~~~\ny\n```\nb", "a b"],
  "más corto no cierra": ["a\n````\nx\n```\ny\n````\nb", "a b"],
  "más largo y con espacios sí cierra": ["a\n```\nx\n`````  \nb", "a b"],
  "con texto detrás no cierra": ["a\n~~~\nx\n~~~ y\nz\n~~~\nb", "a b"],
  "sangrado de cuatro espacios no cierra": ["a\n```\nx\n    ```\ny\n```\nb", "a b"],
  "hasta tres espacios sí": ["a\n   ```\nx\n  ```\nb", "a b"],
  "saltos de Windows": ["a\r\n```\r\nx\r\n```\r\nb", "a b"],
  "sin cerrar: lo de antes se conserva": ["a\n```\nx\nb", "a"],
  "dos marcas no son un bloque": ["a\n``\nb", "a b"],
  "vacío": ["", ""],
  "código sangrado, también si parece un cerco": ["    ```js\n    identificador\n    ```", ""],
  "código sangrado tras un título o una línea en blanco": ["# T\n    x\n\n\ty\n\nb", "T b"],
  "línea sangrada que continúa un párrafo": ["a\n    b", "a b"],
  "tabulador después del marcador": ["-\tuno\n\n\tdos", "- uno dos"],
  "cerco en cita": ["> ~~~\n> oculto\n> ~~~\nvisible", "visible"],
  "lista anidada y texto sangrado de una lista": ["- a\n    - b\n\n    c\n\nd\n\n    x", "- a - b c d"],
  "un cerco al margen termina la lista": ["- a\n```\nx\n    ```\ny\n```\nb", "- a b"],
  "cerco dentro de una lista": ["1. a\n\n    ```\n    x\n    ```\n\n    b", "1. a b"],
};
test("textoPlano cierra los bloques de código con la misma regla que la auditoría", () => {
  for (const [caso, [md, esperado]] of Object.entries(CASOS)) assert.equal(textoPlano(md), esperado, caso);
});

test("cuenta invalidada con texto sin guardar: se avisa a la página para que retire lo de la cuenta anterior", () => {
  const { window: w } = new JSDOM("");
  ventanas.push(w);
  let avisos = 0;
  w.document.addEventListener(EVENTO_CUENTA_INVALIDADA, () => avisos++);
  fijarCuenta(w.document, "ana");
  invalidarCuenta(w.document, "ana");
  assert.equal(avisos, 0);
  invalidarCuenta(w.document, "beto");
  assert.equal(avisos, 1);
});

test("portada del proyecto: solo cuentan los pasos marcados, y al volver con «Atrás» se ponen al día", async () => {
  const pasoA = claveDeCuenta("ana", "rutas:uuv:control:pagina:a.md");
  const datos = new Map([[claveDeCuenta("ana", "lectura:uuv:leidas"), '["/uuv/a/"]']]);
  const p = pestana(datos, "caratula", `<div data-proyecto-tablero="uuv"><div class="tb-rutas" data-rutas="${attr(RUTAS)}"><a class="tb-rt" data-ruta-id="control"><i data-ruta-paso></i><i data-ruta-paso></i></a></div></div>`);
  await p.entrar("ana");
  const hechos = () => [...p.d.querySelectorAll("[data-ruta-paso]")].map((x) => x.classList.contains("is-done"));
  assert.deepEqual(hechos(), [false, false], "abrir la página no completa el paso");
  datos.set(pasoA, "1");
  const volver = (persisted) => p.w.dispatchEvent(Object.assign(new p.w.Event("pageshow"), { persisted }));
  volver(false);
  assert.deepEqual(hechos(), [false, false]);
  volver(true);
  assert.deepEqual(hechos(), [true, false]);
});

test("si ya se comprobó que no hay cuenta, no se espera otra vez el aviso", async () => {
  const d = new JSDOM("").window.document;
  fijarCuenta(d, null);
  assert.equal(await Promise.race([cuentaComprobada(d, 200).then(() => "ya"), new Promise((r) => setTimeout(r, 20, "espera"))]), "ya");
  assert.equal(d.documentElement.dataset.cuentaLectura, undefined);
});

test("«Empezar» antes de saber la cuenta espera y sigue donde iba esa cuenta; sin cuenta, desde el principio", async () => {
  const pasos = ["a", "b"].map((x) => ({ route: `/uuv/#${x}`, page: "guia.md", title: x, nota: "" }));
  const ruta = [{ id: "control", nombre: "Control", pasos }];
  const html = `<div class="rutas" data-proyecto="uuv" data-rutas="${attr(ruta)}"><section class="rutas-panel" data-rol="control"><button data-continuar></button></section></div>`;
  for (const [login, destino] of [["ana", "#b"], [null, "#a"]]) {
    const datos = new Map([[claveDeCuenta("ana", "rutas:uuv:control:pagina:guia.md#a"), "1"]]);
    const p = pestana(datos, "rutas", html);
    p.pulsar("[data-continuar]");
    await new Promise((r) => setTimeout(r));
    assert.equal(p.w.location.hash, "", "aún no se sabe de quién es");
    await p.entrar(login, true);
    await new Promise((r) => setTimeout(r));
    assert.equal(p.w.location.hash, destino);
    assert.equal([...datos].some(([k, v]) => k.startsWith("cuenta:ana:") && v === "control"), login === "ana", "la ruta elegida queda guardada");
  }
});
