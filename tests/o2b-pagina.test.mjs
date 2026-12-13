// Lote O2b (leer sin conexión): la página /leer-sin-conexion/. src/lib/leer-sin-conexion.ts tiene la parte pura (tamaños,
// fechas y qué se muestra en cada estado: vistaPara) y el controlador (conectarLeerSinConexion) que conecta los botones
// con src/lib/descarga.ts y pinta todo con textContent. Las acciones se inyectan (dobles); el DOM es jsdom con los mismos
// ganchos data-lsc-* que la página.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { JSDOM } from "jsdom";

const raiz = new URL("../", import.meta.url);
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8");
const existe = (rel) => existsSync(new URL(rel, raiz));
const cargar = () => import("../src/lib/leer-sin-conexion.ts");
const PAGINA = "src/pages/leer-sin-conexion.astro";
const LIB = "src/lib/leer-sin-conexion.ts";
const DIA = 864e5;
const AHORA = Date.UTC(2026, 11, 8, 12, 0, 0);
const VERSION = "0123456789abcdef";
const OTRA = "fedcba9876543210";
const ENTRAR = "/auth/login?next=%2Fleer-sin-conexion%2F";
const fechaUTC = (v) => new Intl.DateTimeFormat("es-MX", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(new Date(v));

const META = { version: VERSION, fecha: new Date(AHORA - DIA).toISOString(), bytes: 5 * 1048576, guardadas: 120, paginas: 37, omitidas: 2, fallidas: 0, persistente: true };

// ---------- formatos ----------

test("o2b · formatearBytes: B, KB, MB, GB (base 1024), un decimal por debajo de 10 y sin «.0»; lo inválido es «0 B»", async () => {
  const { formatearBytes } = await cargar();
  const casos = [
    [0, "0 B"],
    [512, "512 B"],
    [1023, "1023 B"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [10 * 1024, "10 KB"],
    [5 * 1048576, "5 MB"],
    [123.4 * 1048576, "123 MB"],
    [1.2 * 1073741824, "1.2 GB"],
    [-1, "0 B"],
    [NaN, "0 B"],
    ["12", "0 B"],
    [undefined, "0 B"],
  ];
  for (const [n, esperado] of casos) assert.equal(formatearBytes(n), esperado, String(n));
});

test("o2b · formatearFecha: fecha larga y hora corta en español de México; acepta ISO o ms; lo inválido es cadena vacía", async () => {
  const { formatearFecha } = await cargar();
  assert.equal(formatearFecha(META.fecha, "UTC"), fechaUTC(META.fecha));
  assert.equal(formatearFecha(AHORA, "UTC"), fechaUTC(AHORA));
  for (const malo of ["", "ayer", null, undefined, NaN, {}, "<img src=x onerror=alert(1)>"]) assert.equal(formatearFecha(malo, "UTC"), "", String(malo));
});

// ---------- vistaPara: qué se muestra en cada estado ----------

const detalle = (v, etiqueta) => v.detalles.find(([e]) => e === etiqueta)?.[1];

test("o2b · vistaPara «sin-descargar»: insignia, qué hacer y solo el botón Descargar", async () => {
  const { vistaPara } = await cargar();
  const v = vistaPara({ estado: "sin-descargar" });
  assert.deepEqual(v.insignia, { texto: "Sin descargar", tono: "neutro" });
  assert.match(v.mensaje, /Descarga/);
  assert.equal(v.descargar, "Descargar");
  assert.equal(v.borrar, false);
  assert.equal(v.entrar, false);
  assert.equal(v.progreso, null);
  assert.equal(v.version, null);
  assert.deepEqual(v.detalles, []);
});

test("o2b · vistaPara «descargando»: avance N de M y porcentaje entero acotado; sin botones", async () => {
  const { vistaPara } = await cargar();
  const v = vistaPara({ estado: "descargando", avance: { hechas: 1, total: 3 } });
  assert.deepEqual(v.insignia, { texto: "Descargando", tono: "neutro" });
  assert.deepEqual({ ...v.progreso }, { hechas: 1, total: 3, porcentaje: 33 });
  assert.equal(v.descargar, null);
  assert.equal(v.borrar, false);
  assert.deepEqual({ ...vistaPara({ estado: "descargando", avance: { hechas: 0, total: 0 } }).progreso }, { hechas: 0, total: 0, porcentaje: 0 });
  assert.equal(vistaPara({ estado: "descargando", avance: { hechas: 9, total: 4 } }).progreso.porcentaje, 100);
  assert.equal(vistaPara({ estado: "descargando" }).progreso.porcentaje, 0);
});

test("o2b · vistaPara «lista»: tamaño, fecha, páginas, almacenamiento y vencimiento; Actualizar y Borrar", async () => {
  const { vistaPara } = await cargar();
  const marca = AHORA - 2 * DIA;
  const v = vistaPara({ estado: "lista", meta: META, marca, versionSitio: VERSION, zona: "UTC" });
  assert.deepEqual(v.insignia, { texto: "Lista", tono: "ok" });
  assert.match(v.mensaje, /sin conexión/);
  assert.equal(detalle(v, "Ocupa"), "5 MB");
  assert.equal(detalle(v, "Última descarga"), fechaUTC(META.fecha));
  assert.equal(detalle(v, "Páginas"), "37");
  assert.equal(detalle(v, "Almacenamiento"), "Persistente");
  assert.equal(detalle(v, "Vence"), fechaUTC(marca + 30 * DIA));
  assert.equal(v.descargar, "Actualizar");
  assert.equal(v.borrar, true);
  assert.equal(v.version, null, "misma versión: sin aviso");
  assert.equal(v.progreso, null);
  const noPersistente = vistaPara({ estado: "lista", meta: { ...META, persistente: false }, marca, zona: "UTC" });
  assert.match(detalle(noPersistente, "Almacenamiento"), /puede borrar/i);
  const sinMarca = vistaPara({ estado: "lista", meta: META, marca: null, zona: "UTC" });
  assert.equal(detalle(sinMarca, "Vence"), undefined, "sin marca no se inventa una fecha");
  const metaVieja = { ...META };
  delete metaVieja.paginas;
  const vieja = vistaPara({ estado: "lista", meta: metaVieja, marca, zona: "UTC" });
  assert.equal(detalle(vieja, "Páginas"), undefined);
  assert.equal(detalle(vieja, "Archivos"), "120", "una meta de O2a (sin paginas) muestra los archivos guardados");
});

test("o2b · vistaPara: con otra versión del sitio avisa y ofrece actualizar; sin versión del sitio, no", async () => {
  const { vistaPara } = await cargar();
  const v = vistaPara({ estado: "lista", meta: META, marca: AHORA, versionSitio: OTRA, zona: "UTC" });
  assert.match(v.version ?? "", /versión nueva/);
  assert.match(v.version ?? "", /Actualiza/);
  assert.equal(v.descargar, "Actualizar");
  for (const versionSitio of [null, undefined, "", "XYZ"]) assert.equal(vistaPara({ estado: "lista", meta: META, marca: AHORA, versionSitio, zona: "UTC" }).version, null, String(versionSitio));
});

test("o2b · vistaPara de los fallos: qué pasó y qué hacer, con su botón", async () => {
  const { vistaPara } = await cargar();
  const tabla = [
    ["fallo", "Falló", "danger", /Vuelve a intentarlo/, "Reintentar"],
    ["red", "Sin conexión", "warn", /conexión/, "Reintentar"],
    ["espacio", "Sin espacio", "danger", /Libera espacio.*borra la descarga|borra la descarga.*Libera espacio/s, "Reintentar"],
    ["sesion", "Sesión vencida", "warn", /Entra de nuevo/, null],
    ["cancelada", "Cancelada", "warn", /Vuelve a descargar/, "Descargar"],
  ];
  for (const [estado, texto, tono, mensaje, boton] of tabla) {
    const sin = vistaPara({ estado, meta: null });
    assert.deepEqual(sin.insignia, { texto, tono }, estado);
    assert.match(sin.mensaje, mensaje, estado);
    assert.equal(sin.descargar, boton, estado);
    assert.equal(sin.borrar, false, `${estado} sin descarga anterior: no hay qué borrar`);
    assert.equal(sin.entrar, estado === "sesion", estado);
    assert.equal(sin.progreso, null, estado);
  }
  for (const estado of ["fallo", "red", "espacio", "cancelada"]) {
    const con = vistaPara({ estado, meta: META, marca: AHORA, zona: "UTC" });
    assert.equal(con.borrar, true, `${estado} con descarga anterior: se puede borrar`);
    assert.match(con.mensaje, /anterior/, `${estado}: dice que la anterior sigue`);
  }
  const sesion = vistaPara({ estado: "sesion", meta: META });
  assert.equal(sesion.borrar, false, "con la sesión vencida ya se borró todo");
  assert.deepEqual(vistaPara({ estado: "otra-cosa" }).insignia, { texto: "Falló", tono: "danger" }, "un estado desconocido cuenta como fallo");
});

test("o2b · textos: segunda persona, sin frases de venta ni la aplicación nativa anterior", async () => {
  const { vistaPara } = await cargar();
  const estados = ["sin-descargar", "descargando", "lista", "fallo", "red", "espacio", "sesion", "cancelada"];
  const textos = estados.flatMap((estado) => {
    const v = vistaPara({ estado, meta: META, marca: AHORA, versionSitio: OTRA, avance: { hechas: 1, total: 2 }, zona: "UTC" });
    return [v.insignia.texto, v.mensaje, v.version ?? "", v.anuncio ?? "", ...v.detalles.flat()];
  });
  const todo = textos.join("\n") + leer(LIB) + (existe(PAGINA) ? leer(PAGINA) : "");
  // El nombre del framework de la app anterior va por partes para no dejar el literal (lo vigila quitar-app-rust, c4).
  const anterior = new RegExp([["Tau", "ri"].join(""), "Rust", "escritorio", "\\bapp\\b"].join("|"), "i");
  assert.doesNotMatch(todo, anterior);
  assert.doesNotMatch(todo, /increíble|potente|fácil|rápid[oa]mente|¡/i);
  assert.doesNotMatch(todo, /\busted\b/i);
});

// ---------- controlador en jsdom ----------

const FIXTURE = `<main id="contenido" tabindex="-1">
  <section data-lsc>
    <h2>Descarga en este dispositivo <span class="badge" data-lsc-insignia></span></h2>
    <p data-lsc-mensaje></p>
    <p data-lsc-version hidden></p>
    <div data-lsc-progreso role="progressbar" aria-label="Avance de la descarga" aria-valuemin="0" aria-valuemax="100" hidden><span class="lsc-barra"></span></div>
    <p data-lsc-avance hidden></p>
    <dl data-lsc-detalles hidden></dl>
    <button type="button" class="btn btn-primary" data-lsc-descargar>Descargar</button>
    <button type="button" class="btn" data-lsc-borrar hidden>Borrar la descarga</button>
    <a class="btn" data-lsc-entrar href="${ENTRAR}" hidden>Entrar de nuevo</a>
    <p class="sr-only" role="status" data-lsc-estado></p>
  </section>
</main>`;

function montar() {
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${FIXTURE}</body></html>`);
  const doc = dom.window.document;
  const $ = (s) => doc.querySelector(`[data-lsc-${s}]`);
  return { dom, doc, $ };
}

function diferido() {
  let resolver;
  const promesa = new Promise((r) => (resolver = r));
  return { promesa, resolver };
}

// Acciones falsas: registran llamadas. `descargar` puede esperar a un diferido y avanzar antes.
function acciones({ meta = null, marca = AHORA, versionSitio = VERSION, descargar } = {}) {
  const llamadas = { descargar: [], borrar: [], leer: 0, version: 0 };
  const estado = { meta };
  return {
    llamadas,
    estado,
    impl: {
      async leerDescarga() {
        llamadas.leer++;
        return estado.meta;
      },
      async leerMarca() {
        return marca;
      },
      async consultarVersion() {
        llamadas.version++;
        return versionSitio;
      },
      async borrarDescarga(caches) {
        llamadas.borrar.push(caches);
        estado.meta = null;
      },
      async descargar(deps) {
        llamadas.descargar.push(deps);
        const r = descargar ? await descargar(deps) : { estado: "lista", ...META };
        if (r.estado === "lista") estado.meta = { ...META, ...r, estado: undefined };
        return r;
      },
    },
  };
}

const CACHES = { soy: "caches" };
const deps = (a, extra = {}) => ({ caches: CACHES, fetch: async () => new Response(""), storage: null, origen: "https://docs.ejemplo.dev", ahora: () => AHORA, zona: "UTC", confirmar: () => true, acciones: a.impl, ...extra });
const textoDetalles = ($) => [...$("detalles").querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
const turno = () => new Promise((r) => setTimeout(r, 0));

test("o2b · al abrir sin descarga: «Sin descargar», Descargar visible, lo demás oculto; consulta la versión del sitio", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { $ } = montar();
  const a = acciones();
  await conectarLeerSinConexion($("descargar").ownerDocument, deps(a));
  assert.equal($("insignia").textContent, "Sin descargar");
  assert.equal($("insignia").dataset.tono, "neutro");
  assert.ok($("mensaje").textContent.length > 0);
  assert.equal($("descargar").hidden, false);
  assert.equal($("descargar").textContent, "Descargar");
  assert.equal($("borrar").hidden, true);
  assert.equal($("entrar").hidden, true);
  assert.equal($("progreso").hidden, true);
  assert.equal($("avance").hidden, true);
  assert.equal($("detalles").hidden, true);
  assert.equal($("version").hidden, true);
  assert.equal(a.llamadas.leer >= 1, true);
});

test("o2b · al abrir con descarga: «Lista», detalles en <dt>/<dd>, Actualizar y Borrar; con otra versión, el aviso", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { doc, $ } = montar();
  const a = acciones({ meta: META, marca: AHORA - DIA, versionSitio: OTRA });
  await conectarLeerSinConexion(doc, deps(a));
  assert.equal($("insignia").textContent, "Lista");
  assert.equal($("insignia").dataset.tono, "ok");
  assert.equal($("descargar").textContent, "Actualizar");
  assert.equal($("borrar").hidden, false);
  assert.equal($("detalles").hidden, false);
  const d = Object.fromEntries(textoDetalles($));
  assert.equal(d["Ocupa"], "5 MB");
  assert.equal(d["Páginas"], "37");
  assert.equal(d["Última descarga"], fechaUTC(META.fecha));
  assert.equal(d["Vence"], fechaUTC(AHORA - DIA + 30 * DIA));
  assert.equal($("version").hidden, false);
  assert.match($("version").textContent, /versión nueva/);
  assert.equal(a.llamadas.version, 1);
});

test("o2b · Descargar: estado «Descargando» con barra accesible (aria-valuenow, aria-valuetext) y N de M; botones bloqueados; doble clic no descarga dos veces", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { doc, $, dom } = montar();
  const fin = diferido();
  let avanzar;
  const a = acciones({
    descargar: async (d) => {
      avanzar = d.alAvanzar;
      d.alAvanzar({ hechas: 1, total: 4 });
      return fin.promesa;
    },
  });
  await conectarLeerSinConexion(doc, deps(a));
  $("descargar").click();
  $("descargar").click();
  await turno();
  assert.equal(a.llamadas.descargar.length, 1, "un solo descargar a la vez");
  const d0 = a.llamadas.descargar[0];
  assert.equal(d0.caches, CACHES, "pasa las dependencias a descargar()");
  assert.equal(typeof d0.alAvanzar, "function");
  assert.equal($("insignia").textContent, "Descargando");
  const barra = $("progreso");
  assert.equal(barra.hidden, false);
  assert.equal(barra.getAttribute("role"), "progressbar");
  assert.equal(barra.getAttribute("aria-valuemin"), "0");
  assert.equal(barra.getAttribute("aria-valuemax"), "100");
  assert.equal(barra.getAttribute("aria-valuenow"), "25");
  assert.equal(barra.getAttribute("aria-valuetext"), "1 de 4");
  assert.equal($("avance").hidden, false);
  assert.equal($("avance").textContent, "1 de 4");
  assert.ok($("descargar").disabled || $("descargar").hidden, "Descargar no se puede pulsar");
  assert.ok($("borrar").disabled || $("borrar").hidden, "Borrar no se puede pulsar");
  assert.match($("estado").textContent, /Descargando/, "se anuncia el inicio");
  const anuncioInicio = $("estado").textContent;
  avanzar({ hechas: 3, total: 4 });
  assert.equal(barra.getAttribute("aria-valuenow"), "75");
  assert.equal($("avance").textContent, "3 de 4");
  assert.equal($("estado").textContent, anuncioInicio, "el avance no se anuncia en cada paso");
  fin.resolver({ estado: "lista", ...META, version: OTRA });
  await turno();
  await turno();
  assert.equal($("insignia").textContent, "Lista");
  assert.equal(barra.hidden, true);
  assert.equal($("avance").hidden, true);
  assert.equal($("descargar").disabled, false);
  assert.equal($("descargar").textContent, "Actualizar");
  assert.match($("estado").textContent, /lista/i, "se anuncia el final");
  assert.equal($("version").hidden, true, "recién descargada la versión del sitio es la de la descarga");
  dom.window.close();
});

test("o2b · cada resultado de descargar() pinta su estado; con la sesión vencida, el enlace «Entrar de nuevo» y el foco pasa a él", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const tabla = [
    ["fallo", "Falló", "Reintentar"],
    ["red", "Sin conexión", "Reintentar"],
    ["espacio", "Sin espacio", "Reintentar"],
    ["cancelada", "Cancelada", "Descargar"],
    ["sesion", "Sesión vencida", null],
  ];
  for (const [estado, insignia, boton] of tabla) {
    const { doc, $ } = montar();
    const a = acciones({ meta: estado === "sesion" ? null : META, descargar: async () => ({ estado }) });
    if (estado === "sesion") a.estado.meta = META;
    const original = a.impl.descargar;
    a.impl.descargar = async (d) => {
      const r = await original(d);
      if (estado === "sesion") a.estado.meta = null;
      return r;
    };
    await conectarLeerSinConexion(doc, deps(a));
    $("descargar").focus();
    $("descargar").click();
    await turno();
    await turno();
    assert.equal($("insignia").textContent, insignia, estado);
    assert.equal($("progreso").hidden, true, estado);
    if (boton) {
      assert.equal($("descargar").hidden, false, estado);
      assert.equal($("descargar").disabled, false, estado);
      assert.equal($("descargar").textContent, boton, estado);
      assert.equal($("entrar").hidden, true, estado);
      assert.equal($("borrar").hidden, false, `${estado}: la descarga anterior sigue y se puede borrar`);
    } else {
      assert.equal($("descargar").hidden, true, estado);
      assert.equal($("borrar").hidden, true, estado);
      assert.equal($("entrar").hidden, false, estado);
      assert.equal($("entrar").getAttribute("href"), ENTRAR);
      assert.equal(doc.activeElement, $("entrar"), "el foco no se queda en un botón oculto");
    }
    assert.ok($("estado").textContent.length > 0, `${estado}: se anuncia`);
  }
});

test("o2b · Borrar la descarga pide confirmación; si se cancela no borra; si se acepta borra solo con borrarDescarga y el foco va a Descargar", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const preguntas = [];
  let respuesta = false;
  const { doc, $ } = montar();
  const a = acciones({ meta: META });
  await conectarLeerSinConexion(
    doc,
    deps(a, {
      confirmar: (texto) => {
        preguntas.push(texto);
        return respuesta;
      },
    }),
  );
  $("borrar").focus();
  $("borrar").click();
  await turno();
  assert.equal(preguntas.length, 1);
  assert.match(preguntas[0], /Borrar/);
  assert.equal(a.llamadas.borrar.length, 0, "cancelado: no borra");
  assert.equal($("insignia").textContent, "Lista");
  respuesta = true;
  $("borrar").click();
  await turno();
  await turno();
  assert.deepEqual(a.llamadas.borrar, [CACHES]);
  assert.equal(a.llamadas.descargar.length, 0);
  assert.equal($("insignia").textContent, "Sin descargar");
  assert.equal($("borrar").hidden, true);
  assert.equal(doc.activeElement, $("descargar"), "el foco pasa a Descargar");
  assert.match($("estado").textContent, /borr/i, "se anuncia el borrado");
});

test("o2b · los datos se pintan como texto: nada de la meta se interpreta como HTML", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { doc, $ } = montar();
  const a = acciones({ meta: { ...META, paginas: "<img src=x onerror=alert(1)>", fecha: "<b>x</b>" }, versionSitio: "<i>x</i>" });
  await conectarLeerSinConexion(doc, deps(a));
  assert.equal(doc.querySelector("[data-lsc] img, [data-lsc] b, [data-lsc] i"), null);
});

test("o2b · el controlador no lanza sin ganchos en la página ni si una acción lanza", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const vacio = new JSDOM("<!doctype html><body></body>").window.document;
  await assert.doesNotReject(conectarLeerSinConexion(vacio, deps(acciones())));
  const { doc, $ } = montar();
  const a = acciones();
  a.impl.leerDescarga = async () => {
    throw new Error("x");
  };
  a.impl.consultarVersion = async () => {
    throw new Error("x");
  };
  await assert.doesNotReject(conectarLeerSinConexion(doc, deps(a)));
  assert.equal($("insignia").textContent, "Sin descargar");
});

// ---------- la página ----------

test("o2b · /leer-sin-conexion/: Base, main#contenido, h1 y los mismos ganchos que usa el controlador", () => {
  assert.ok(existe(PAGINA), `falta ${PAGINA}`);
  const s = leer(PAGINA);
  assert.match(s, /import\s+Base\s+from\s+["']\.\.\/layouts\/Base\.astro["']/);
  assert.match(s, /<main\b[^>]*id="contenido"/);
  assert.match(s, /<main\b[^>]*tabindex="-1"/);
  assert.match(s, /<h1>\s*Leer sin conexión\s*<\/h1>/);
  for (const gancho of ["data-lsc", "data-lsc-insignia", "data-lsc-mensaje", "data-lsc-version", "data-lsc-progreso", "data-lsc-avance", "data-lsc-detalles", "data-lsc-descargar", "data-lsc-borrar", "data-lsc-entrar", "data-lsc-estado"]) {
    assert.match(s, new RegExp(`\\s${gancho}[\\s>=]`), `falta ${gancho}`);
  }
  const barra = s.match(/<[^>]*data-lsc-progreso[^>]*>/)?.[0] ?? "";
  assert.match(barra, /role="progressbar"/);
  assert.match(barra, /aria-valuemin="0"/);
  assert.match(barra, /aria-valuemax="100"/);
  assert.match(barra, /aria-label="[^"]+"/);
  assert.match(s.match(/<[^>]*data-lsc-estado[^>]*>/)?.[0] ?? "", /role="status"/);
  assert.match(s.match(/<[^>]*data-lsc-insignia[^>]*>/)?.[0] ?? "", /class="badge"/);
  for (const b of ["data-lsc-descargar", "data-lsc-borrar"]) {
    const boton = s.match(new RegExp(`<button\\b[^>]*${b}[^>]*>`))?.[0] ?? "";
    assert.match(boton, /type="button"/, b);
    assert.match(boton, /class="btn\b/, b);
  }
  assert.match(s.match(/<a\b[^>]*data-lsc-entrar[^>]*>/)?.[0] ?? "", new RegExp(`href="${ENTRAR.replace(/[?]/g, "\\?")}"`));
  assert.match(s, /<dl\b[^>]*data-lsc-detalles/);
  assert.match(s, /conectarLeerSinConexion/);
  assert.match(s, /from\s+["']\.\.\/lib\/leer-sin-conexion(\.ts)?["']/);
});

test("o2b · la página dice en una línea qué no se descarga y cuándo se borra", () => {
  const s = leer(PAGINA);
  assert.match(s, /restringidos/i, "los proyectos restringidos no se descargan");
  assert.match(s, /adjuntos/i);
  assert.match(s, /necesitan conexión/i, "los adjuntos de hardware necesitan red");
  assert.match(s, /30 días/, "vence a los 30 días sin entrar con conexión");
  assert.match(s, /Salir/, "al salir se borra");
});

test("o2b · nada de innerHTML, outerHTML, insertAdjacentHTML ni set:html en la página y su lógica", () => {
  for (const f of [PAGINA, LIB]) {
    const s = leer(f);
    assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|set:html|document\.write/, f);
  }
});

test("o2b · enlace discreto en el pie de Base (no en la cabecera)", () => {
  const b = leer("src/layouts/Base.astro");
  const i = b.indexOf("<footer");
  const pie = b.slice(i, b.indexOf("</footer>", i));
  const enlace = pie.match(/<a\b[^>]*href="\/leer-sin-conexion\/"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(enlace, "el pie enlaza a /leer-sin-conexion/");
  assert.match(enlace[1], /Leer sin conexión/);
  assert.doesNotMatch(enlace[0], /class="[^"]*\bbtn\b/, "enlace, no botón");
  const cabecera = b.slice(b.indexOf("<header"), b.indexOf("</header>"));
  assert.doesNotMatch(cabecera, /leer-sin-conexion/, "la cabecera no cambia");
});

test("o2b · CSS mínimo en global.css: barra de avance con tokens, tonos de la insignia y sin animación con movimiento reducido", () => {
  const css = leer("src/styles/global.css");
  const regla = (sel) => css.match(new RegExp(`${sel.replace(/[.[\]="-]/g, (c) => `\\${c}`)}[^{]*\\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(regla(".lsc-progreso"), /var\(--/, "la barra usa los tokens del tema");
  assert.match(regla(".lsc-barra"), /var\(--/);
  for (const tono of ["ok", "warn", "danger"]) assert.match(regla(`.badge[data-tono="${tono}"]`), new RegExp(`var\\(--${tono}\\)`), tono);
  const reducido = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/g)?.join("\n") ?? "";
  assert.match(reducido, /\.lsc-barra/, "sin transición de la barra con movimiento reducido");
});

test("o2b · el Worker no cambia: /leer-sin-conexion/ queda detrás del login como todo (no entra en PUBLICAS)", () => {
  const w = leer("worker/index.mjs");
  assert.match(w, /const PUBLICAS = new Set\(\["\/sw\.js", "\/manifest\.webmanifest", "\/icono-192\.png", "\/icono-512\.png", "\/icono-maskable-512\.png"\]\);/);
  assert.doesNotMatch(w, /leer-sin-conexion/);
});

test("o2b · sin dependencias nuevas", () => {
  const pkg = JSON.parse(leer("package.json"));
  const nombres = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort();
  assert.deepEqual(nombres, ["@astrojs/react", "@codemirror/language-data", "@excalidraw/excalidraw", "@fontsource-variable/nunito", "@fontsource-variable/raleway", "@fontsource-variable/urbanist", "@milkdown/crepe", "astro", "dompurify", "esbuild", "graphology", "graphology-layout-forceatlas2", "jsdom", "marked", "mdast-util-to-markdown", "mermaid", "pagefind", "react", "react-dom", "satteri", "sigma", "wrangler"]);
});

// ---------- revisión 1 ----------

// Como montar(), pero con la barra enfocable (tabindex="-1"), como en la página tras la revisión 1.
function montarR1() {
  const html = FIXTURE.replace('data-lsc-progreso role="progressbar"', 'data-lsc-progreso role="progressbar" tabindex="-1"');
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${html}</body></html>`);
  const doc = dom.window.document;
  const $ = (s) => doc.querySelector(`[data-lsc-${s}]`);
  return { dom, doc, $ };
}

// Texto visible dentro de la sección: sin lo oculto (hidden en él o en un ancestro) ni la región sr-only.
function textoVisible(doc) {
  const raiz = doc.querySelector("[data-lsc]");
  const partes = [];
  for (const el of raiz.querySelectorAll("*")) {
    if (el.closest("[hidden]") || el.closest(".sr-only") || el.closest('[role="status"]')) continue;
    for (const n of el.childNodes) if (n.nodeType === 3) partes.push(n.textContent);
  }
  return partes.join(" ").replace(/\s+/g, " ");
}

const NO_BORRO = "No se pudo borrar la descarga. Vuelve a intentarlo.";

test("o2b r1 · si falla «Borrar la descarga» el error se ve (no solo en la región sr-only) y el foco queda en «Borrar la descarga»", async () => {
  const { conectarLeerSinConexion } = await cargar();
  for (const falla of ["lanza", "no borra"]) {
    const { doc, $ } = montar();
    const a = acciones({ meta: META });
    a.impl.borrarDescarga = async (caches) => {
      a.llamadas.borrar.push(caches);
      if (falla === "lanza") throw new Error("no se pudo");
    };
    await conectarLeerSinConexion(doc, deps(a));
    $("borrar").focus();
    $("borrar").click();
    await turno();
    await turno();
    assert.equal(a.llamadas.borrar.length, 1, falla);
    assert.equal($("insignia").textContent, "Lista", `${falla}: la descarga sigue`);
    assert.ok(textoVisible(doc).includes(NO_BORRO), `${falla}: «${NO_BORRO}» visible en la sección`);
    assert.equal($("estado").textContent, NO_BORRO, `${falla}: también se anuncia`);
    assert.equal($("borrar").hidden, false, falla);
    assert.equal($("borrar").disabled, false, falla);
    assert.equal(doc.activeElement, $("borrar"), `${falla}: el foco queda en «Borrar la descarga»`);
  }
});

test("o2b r1 · durante la descarga el botón queda desactivado y el foco pasa a la barra de avance (no cae a body); al terminar vuelve al botón", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { doc, $, dom } = montarR1();
  const fin = diferido();
  const a = acciones({ descargar: async () => fin.promesa });
  await conectarLeerSinConexion(doc, deps(a));
  $("descargar").focus();
  $("descargar").click();
  await turno();
  assert.equal($("descargar").disabled, true, "desactivado mientras descarga");
  assert.notEqual(doc.activeElement, doc.body, "el foco no cae a body");
  assert.equal(doc.activeElement, $("progreso"), "el foco pasa a la barra de avance");
  fin.resolver({ estado: "lista", ...META });
  await turno();
  await turno();
  assert.equal($("descargar").disabled, false);
  assert.equal(doc.activeElement, $("descargar"), "al terminar el foco vuelve a Actualizar");
  dom.window.close();
  const s = leer(PAGINA);
  assert.match(s.match(/<[^>]*data-lsc-progreso[^>]*>/)?.[0] ?? "", /tabindex="-1"/, "la barra se puede enfocar por programa");
});

// Ajuste (lote bajas-pwa): el estilo pasa a la regla general .btn:disabled (sin duplicado en .lsc-acciones); se
// comprueban las mismas propiedades en ella.
test("o2b r1 · CSS del botón desactivado: opacidad .6, cursor normal y el hover no cambia el borde", () => {
  const css = leer("src/styles/global.css");
  const reglas = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
  const desactivado = reglas.find((r) => r.sel.split(",").some((s) => /^\.btn:disabled$/.test(s.trim())));
  assert.ok(desactivado, "falta .btn:disabled");
  assert.match(desactivado.cuerpo, /opacity:\s*\.6/);
  assert.match(desactivado.cuerpo, /cursor:\s*default/);
  const hover = reglas.filter((r) => r.sel.split(",").some((s) => /^\.btn(-primary)?:disabled:hover$/.test(s.trim())));
  assert.ok(hover.length > 0, "el hover de un botón desactivado tiene su regla");
  assert.ok(hover.every((r) => /border-color:\s*var\(--(line|brand)\)/.test(r.cuerpo)), "el borde se queda como sin hover");
});

test("o2b r1 · estado inicial neutro «Comprobando…» sin Descargar activo hasta el primer pintado", async () => {
  const { conectarLeerSinConexion, vistaPara } = await cargar();
  const v = vistaPara({ estado: "comprobando" });
  assert.deepEqual(v.insignia, { texto: "Comprobando…", tono: "neutro" });
  assert.equal(v.descargar, null);
  assert.equal(v.borrar, false);
  assert.equal(v.entrar, false);
  assert.equal(v.progreso, null);
  const { doc, $ } = montar();
  const lectura = diferido();
  const a = acciones();
  a.impl.leerDescarga = async () => lectura.promesa;
  const listo = conectarLeerSinConexion(doc, deps(a));
  await turno();
  assert.equal($("insignia").textContent, "Comprobando…");
  assert.equal($("insignia").dataset.tono, "neutro");
  assert.ok($("descargar").hidden || $("descargar").disabled, "Descargar no está activo mientras se comprueba");
  assert.equal($("borrar").hidden, true);
  lectura.resolver(null);
  await listo;
  assert.equal($("insignia").textContent, "Sin descargar");
  assert.equal($("descargar").hidden, false);
  assert.equal($("descargar").disabled, false);
  const s = leer(PAGINA);
  assert.match(s.match(/<[^>]*data-lsc-insignia[^>]*>([^<]*)</)?.[1] ?? "", /^\s*Comprobando…\s*$/, "la página sale con «Comprobando…»");
  assert.match(s.match(/<button\b[^>]*data-lsc-descargar[^>]*>/)?.[0] ?? "", /\s(hidden|disabled)[\s>=]/, "la página sale sin Descargar activo");
});

test("o2b r1 · la insignia de estado no está dentro del <h2> (el nombre del encabezado no cambia con el estado)", () => {
  const s = leer(PAGINA);
  const seccion = s.slice(s.indexOf("data-lsc>"), s.indexOf("</section>"));
  const h2 = seccion.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/);
  assert.ok(h2, "la sección tiene su <h2>");
  assert.doesNotMatch(h2[1], /data-lsc-insignia/, "la insignia sale del <h2>");
  assert.doesNotMatch(h2[1], /<span\b/, "el <h2> es solo texto");
  assert.match(seccion, /data-lsc-insignia/, "la insignia sigue en la sección");
});

test("o2b r1 · sin Cache API: mensaje propio y sin botón Descargar (ni descarga al pulsarlo)", async () => {
  const { conectarLeerSinConexion, vistaPara } = await cargar();
  const TEXTO = "Este navegador no permite guardar la documentación para leerla sin conexión.";
  const v = vistaPara({ estado: "sin-soporte" });
  assert.equal(v.mensaje, TEXTO);
  assert.equal(v.descargar, null);
  assert.equal(v.borrar, false);
  assert.equal(v.entrar, false);
  for (const caches of [undefined, null]) {
    const { doc, $ } = montar();
    const a = acciones();
    await conectarLeerSinConexion(doc, deps(a, { caches }));
    assert.equal($("mensaje").textContent, TEXTO, String(caches));
    assert.equal($("descargar").hidden, true, String(caches));
    assert.equal($("borrar").hidden, true, String(caches));
    $("descargar").click();
    await turno();
    assert.equal(a.llamadas.descargar.length, 0, `${caches}: no descarga`);
  }
});

test("o2b r1 · el avance «N de M» se oculta mientras el total es 0", async () => {
  const { conectarLeerSinConexion } = await cargar();
  const { doc, $, dom } = montar();
  const fin = diferido();
  let avanzar;
  const a = acciones({
    descargar: async (d) => {
      avanzar = d.alAvanzar;
      return fin.promesa;
    },
  });
  await conectarLeerSinConexion(doc, deps(a));
  $("descargar").click();
  await turno();
  assert.equal($("insignia").textContent, "Descargando");
  assert.equal($("avance").hidden, true, "sin total aún: no se muestra «0 de 0»");
  assert.notEqual($("progreso").getAttribute("aria-valuetext"), "0 de 0");
  avanzar({ hechas: 0, total: 0 });
  assert.equal($("avance").hidden, true, "total 0: sigue oculto");
  avanzar({ hechas: 0, total: 5 });
  assert.equal($("avance").hidden, false);
  assert.equal($("avance").textContent, "0 de 5");
  fin.resolver({ estado: "lista", ...META });
  await turno();
  await turno();
  dom.window.close();
});

test("o2b r1 · 375 px: botones a todo el ancho con el texto centrado; «Qué debes saber» no hereda el gris (solo la lista)", () => {
  const css = leer("src/styles/global.css");
  const movil = css.match(/@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\n\}/g)?.find((b) => b.includes(".lsc-acciones")) ?? "";
  const boton = movil.match(/\.lsc-acciones \.btn\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(boton, /width:\s*100%/);
  assert.match(boton, /justify-content:\s*center/);
  const notas = css.match(/(^|\n)\.lsc-notas\s*\{([^}]*)\}/)?.[2] ?? "";
  assert.doesNotMatch(notas, /(^|;|\s)color:/, ".lsc-notas no pone el color a toda la sección (ni al <h2>)");
  assert.match(css, /\.lsc-notas (ul|li)\s*\{[^}]*color:\s*var\(--muted\)/, "el gris es solo para la lista");
});

test("o2b r1 · sin marca de sesión no ofrece Descargar y dice por qué (con un reintento de lectura antes)", async () => {
  const { conectarLeerSinConexion, vistaPara } = await cargar();
  const v = vistaPara({ estado: "sin-marca" });
  assert.match(v.mensaje, /No se pudo confirmar tu sesión en este navegador/);
  assert.match(v.mensaje, /[Ee]ntra de nuevo/);
  assert.equal(v.descargar, null);
  assert.equal(v.entrar, true);
  assert.equal(vistaPara({ estado: "sin-marca", meta: META }).borrar, true, "con una descarga guardada se puede borrar");
  for (const meta of [null, META]) {
    const { doc, $ } = montar();
    const a = acciones({ meta, marca: null });
    await conectarLeerSinConexion(doc, deps(a, { esperaMarcaMs: 0 }));
    assert.equal($("descargar").hidden, true, `meta ${!!meta}: no ofrece Descargar`);
    assert.match($("mensaje").textContent, /No se pudo confirmar tu sesión en este navegador/, `meta ${!!meta}`);
    assert.equal($("entrar").hidden, false, `meta ${!!meta}: enlace para entrar de nuevo`);
    assert.equal($("borrar").hidden, !meta, `meta ${!!meta}`);
    $("descargar").click();
    await turno();
    assert.equal(a.llamadas.descargar.length, 0, `meta ${!!meta}: no descarga`);
  }
  // La marca puede llegar un poco después (Base la renueva en paralelo): se lee otra vez antes de rendirse.
  const { doc, $ } = montar();
  const a = acciones();
  let lecturas = 0;
  a.impl.leerMarca = async () => (++lecturas === 1 ? null : AHORA);
  await conectarLeerSinConexion(doc, deps(a, { esperaMarcaMs: 0 }));
  assert.ok(lecturas >= 2, "vuelve a leer la marca");
  assert.equal($("insignia").textContent, "Sin descargar");
  assert.equal($("descargar").hidden, false);
});
