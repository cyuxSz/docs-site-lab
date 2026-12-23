// Lote U3a · Portada de proyecto en tablero (spec: .factory/spec.md).
// 1. rutasPorArea: rutas de rutas.md repartidas en Software · Electrónica · Mecánica (nada inventado).
// 2. novedadDestacada: página más reciente con día y mes corto; pieza de acento sin «Por escribir».
// 3. progreso-lectura: almacén de páginas leídas por proyecto y etiqueta «Has leído N de M páginas».
// 4. Tablero /<p>/: cabecera, Rutas en la tarjeta principal de UUV, anillos por área y Novedades.
// 5. Pestañas de Rutas: ARIA tablist/tab/tabpanel y teclado (flechas, Home/End) con siguientePestana.
// 6. tablero.css: rejilla 12 col a 1280, una columna a 375; UUV: Rutas·anillos·Novedades, foco 2 px, 150 ms, reduced-motion.
// 7. No-pérdida en /uuv/: 0 faltantes; lo retirado lleva motivo «decisión del usuario 15-dic (U3)».
// 8. dist/uuv/: pestañas reales (Software: Software·Visión·Control; Electrónica: Electrónica; Mecánica: Por documentar).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const raiz = new URL("../", import.meta.url);
const existe = (rel) => existsSync(new URL(rel, raiz));
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const sinComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const PORTADA = () => leer("src/pages/[project]/index.astro");
const SCRIPT = () => leerSi("src/scripts/caratula.ts");
const TAB = () => sinComentariosCss(leerSi("src/styles/tablero.css"));
const MOTIVO_U3 = "decisión del usuario 15-dic (U3)";

function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion}`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion}`, j);
  }
  return partes.join("\n");
}
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (css, re) => reglas(css).filter((r) => r.sel.split(",").some((s) => re.test(s.trim()))).map((r) => r.cuerpo).join(";");

function almacen(inicial = {}) {
  const m = new Map(Object.entries(inicial));
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => void m.set(k, String(v)), remove: (k) => void m.delete(k), _m: m };
}

const paso = (page) => ({ route: `/uuv/${page.replace(/\.md$/, "")}/`, page, title: page, nota: "" });
const RUTAS = [
  { id: "software", nombre: "Software", pasos: [paso("quickstart.md"), paso("architecture/overview.md")] },
  { id: "vision", nombre: "Visión", pasos: [paso("quickstart.md")] },
  { id: "control", nombre: "Control", pasos: [paso("quickstart.md")] },
  { id: "electronica", nombre: "Electrónica", pasos: [paso("operations/hardware.md")] },
];

// ---------- 1. rutasPorArea ----------
test("1 · rutasPorArea reparte por área: id de disciplina a su pestaña, el resto a Software, sin inventar", async () => {
  const { rutasPorArea } = await import("../src/lib/portada-proyecto.ts");
  const r = rutasPorArea(RUTAS, ["software", "electronica", "mecanica"]);
  assert.deepEqual(Object.keys(r), ["software", "electronica", "mecanica"], "una entrada por área, en el orden dado");
  assert.deepEqual(r.software.map((x) => x.nombre), ["Software", "Visión", "Control"]);
  assert.deepEqual(r.electronica.map((x) => x.nombre), ["Electrónica"]);
  assert.deepEqual(r.mecanica, [], "Mecánica sin ruta real: vacía (la vista pone «Por documentar»)");
  // Proyecto sin Software (solo hardware): las rutas que no son de una disciplina no se muestran.
  const hw = rutasPorArea(RUTAS, ["electronica"]);
  assert.deepEqual(Object.keys(hw), ["electronica"]);
  assert.deepEqual(hw.electronica.map((x) => x.id), ["electronica"]);
  // Entradas raras: nunca lanza.
  assert.deepEqual(rutasPorArea(undefined, ["software"]), { software: [] });
  assert.deepEqual(rutasPorArea([null, { id: 3 }], ["software"]), { software: [] });
});

// ---------- 2. Novedad destacada ----------
test("2 · novedadDestacada: la página más reciente (sin meta) con día y mes corto en es-MX", async () => {
  const { novedadDestacada } = await import("../src/lib/portada-proyecto.ts");
  const pages = [
    { route: "/uuv/a/", title: "Vieja", type: "guide", updated: "2026-10-02T18:00:00Z" },
    { route: "/uuv/b/", title: "Arquitectura", type: "guide", updated: "2026-11-28T18:00:00Z" },
    { route: "/uuv/m/", title: "Meta", type: "meta", updated: "2026-12-10T18:00:00Z" },
    { route: "/uuv/x/", title: "Sin fecha", type: "guide", updated: null },
  ];
  const n = novedadDestacada(pages);
  assert.deepEqual(n, { route: "/uuv/b/", titulo: "Arquitectura", iso: "2026-11-28T18:00:00Z", dia: 28, mes: "nov" });
  assert.equal(novedadDestacada([]), null);
  assert.equal(novedadDestacada(undefined), null);
  // Medianoche UTC sigue siendo el día anterior en Monterrey.
  assert.equal(novedadDestacada([{ route: "/u/", title: "T", type: "guide", updated: "2026-12-01T03:00:00Z" }]).dia, 30);
});

// ---------- 3. Progreso de lectura ----------
test("3 · progreso-lectura: clave por proyecto, robusto, sin duplicados ni rutas ajenas", async () => {
  const L = await import("../src/lib/progreso-lectura.ts");
  assert.equal(L.claveLeidas("uuv"), "lectura:uuv:leidas");
  const a = almacen();
  assert.deepEqual(L.leidas(a, "uuv"), []);
  L.marcarLeida(a, "uuv", "/uuv/quickstart/#pasos");
  L.marcarLeida(a, "uuv", "/uuv/quickstart/");
  L.marcarLeida(a, "uuv", "/uuv/electronica/?p=bom");
  L.marcarLeida(a, "uuv", "/usv/quickstart/");
  L.marcarLeida(a, "uuv", "https://evil.example/uuv/");
  assert.deepEqual(L.leidas(a, "uuv"), ["/uuv/quickstart/", "/uuv/electronica/?p=bom"], "sin hash, sin duplicados, solo /<p>/");
  // Basura en el almacén: lista vacía, nunca lanza.
  for (const v of ["{", "42", '{"a":1}', '[1,null,"/uuv/ok/"]']) {
    const b = almacen({ "lectura:uuv:leidas": v });
    const r = L.leidas(b, "uuv");
    assert.ok(Array.isArray(r));
    assert.ok(r.every((x) => typeof x === "string" && x.startsWith("/uuv/")));
  }
  const roto = { get() { throw new Error("x"); }, set() { throw new Error("x"); }, remove() {} };
  assert.deepEqual(L.leidas(roto, "uuv"), []);
  assert.doesNotThrow(() => L.marcarLeida(roto, "uuv", "/uuv/a/"));
  // Conteo e etiqueta accesible.
  assert.equal(L.contarLeidas(["/uuv/a/", "/uuv/b/"], ["/uuv/a/", "/uuv/c/"]), 1);
  assert.equal(L.contarConPrefijo(["/uuv/electronica/?p=bom", "/uuv/a/"], "/uuv/electronica/?p="), 1);
  assert.equal(L.etiquetaLectura(3, 19), "Has leído 3 de 19 páginas");
  assert.equal(L.etiquetaLectura(0, 1), "Has leído 0 de 1 página");
});

// ---------- 4. Tablero de la portada ----------
test("4 · /<p>/: todos los tableros con Rutas en la pieza principal, áreas y Novedades; sin «Por escribir» ni «auditadas»", () => {
  const src = PORTADA();
  assert.match(src, /import\s*\{[^}]*rutasPorArea[^}]*novedadDestacada|import\s*\{[^}]*novedadDestacada[^}]*rutasPorArea/, "usa la lógica pura de portada-proyecto");
  assert.match(src, /class="tb tb-veh" data-rutas-principal>/, "todos usan la misma plantilla");
  assert.match(src, /const piezas = \["rutas", "areas", "nov"\]/, "tres piezas y Rutas se lee primero");
  assert.equal(src.match(/class="tb-p tb-rutas"/g)?.length, 1, "un solo componente de Rutas");
  for (const c of ["tb-areas", "tb-nov", "tb-rutas"]) assert.match(src, new RegExp(`class="tb-p ${c}`), `falta la pieza ${c}`);
  assert.doesNotMatch(src, /Por escribir|tb-pend/, "«Por escribir» se quitó por decisión del usuario");
  assert.doesNotMatch(src, /auditad|escritas/i, "los anillos no hablan de auditadas ni escritas");
  assert.match(src, /<h1[^>]*>\{corto\}<\/h1>/, "h1 con el nombre corto");
  assert.match(src, /tagline/, "lema bajo el h1");
  assert.match(leer("src/pages/[project]/software.astro"), /href=\{`\/\$\{p\.id\}\/grafo\/`\}/, "Software conserva una entrada operativa al grafo técnico");
  assert.doesNotMatch(src, /tb-mapa|esUuv/, "el mapa técnico vive dentro del proyecto, no en la plantilla");
  assert.match(src, /Novedades/);
  assert.match(src, /href=\{p\.repo \? [^\n]+\/novedades\/[^:]*: undefined\}/, "Novedades solo enlaza si hay repositorio");
  assert.match(src, /Rutas para empezar/);
  assert.match(src, /data-lectura-area/, "cada anillo de área declara su área para el script de lectura");
  // La descripción general queda aquí; cada anillo es el acceso a su área, sin segunda lista.
  assert.match(src, /p\.descripcionCaratula \?\? p\.summary/);
  assert.match(src, /data-caratula-hw=\{disponible && !esSw \? t\.id : undefined\}/);
  assert.doesNotMatch(src, /Detalle por área|data-caratula="software"|resumen\.diagrams/);
  // Los proyectos con error conservan su diagnóstico; los de solo Software también abren la plantilla.
  assert.match(src, /EstadoProyecto/);
  assert.doesNotMatch(src, /data-caratula-redirige/);
});

test("plantilla común: áreas faltantes no crean enlaces y sólo se enlaza una guía que existe", async () => {
  const { areasDePortada, rutaGuiadaDePortada } = await import("../src/lib/portada-proyecto.ts");
  assert.deepEqual(areasDePortada([]), [
    { id: "software", titulo: "Software" }, { id: "electronica", titulo: "Electrónica" }, { id: "mecanica", titulo: "Mecánica" },
  ]);
  const software = { id: "software", titulo: "Software", href: "/otro/software/" };
  const extra = { id: "datos", titulo: "Datos", href: "/otro/datos/" };
  assert.deepEqual(areasDePortada([extra, software]).map((x) => x.href), ["/otro/software/", undefined, undefined, "/otro/datos/"]);
  assert.deepEqual(areasDePortada([extra, software], false).map((x) => x.href), [undefined, undefined, undefined, "/otro/datos/"]);
  assert.equal(rutaGuiadaDePortada("otro", [{ route: "/uuv/rutas/" }]), undefined);
  assert.equal(rutaGuiadaDePortada("otro", [{ route: "/otro/rutas/" }]), "/otro/rutas/");
  assert.match(PORTADA(), /const Area = disponible \? "a" : "div"/);
});

// ---------- 5. Pestañas de Rutas ----------
test("5 · Rutas: tablist accesible y teclado con siguientePestana (flechas con vuelta, Home, End)", async () => {
  const { siguientePestana } = await import("../src/lib/portada-proyecto.ts");
  assert.equal(siguientePestana(0, 3, "ArrowRight"), 1);
  assert.equal(siguientePestana(2, 3, "ArrowRight"), 0);
  assert.equal(siguientePestana(0, 3, "ArrowLeft"), 2);
  assert.equal(siguientePestana(1, 3, "Home"), 0);
  assert.equal(siguientePestana(0, 3, "End"), 2);
  assert.equal(siguientePestana(1, 3, "Enter"), null);
  assert.equal(siguientePestana(0, 0, "ArrowRight"), null);

  const src = PORTADA();
  assert.match(src, /role="tablist"/);
  assert.match(src, /aria-label="Rutas para empezar"/);
  assert.match(src, /role="tab"/);
  assert.match(src, /aria-selected=/);
  assert.match(src, /aria-controls=/);
  assert.match(src, /role="tabpanel"/);
  assert.match(src, /aria-labelledby=/);
  assert.match(src, /Por documentar/, "área sin ruta: «Por documentar»");
  assert.match(src, /tabindex=\{[^}]*-1/, "tabindex itinerante: solo la pestaña activa es tabulable");

  const js = SCRIPT();
  assert.match(js, /siguientePestana/, "el script usa siguientePestana");
  assert.match(js, /keydown/);
  assert.match(js, /aria-selected/);
  assert.match(js, /leidos|progreso-lectura/, "los puntos de pasos se rellenan con lo leído");
});

// ---------- 6. CSS ----------
test("6 · tablero.css: rejilla de vehículo, acento, una columna a 375, foco 2 px, 150 ms y reduced-motion", () => {
  const css = TAB();
  const veh = cuerpoDe(css, /^\.tb-veh$/);
  assert.match(veh, /grid-template-columns:\s*repeat\(12,\s*minmax\(0,\s*1fr\)\)/, "12 columnas a 1280");
  assert.match(veh, /gap:\s*14px/);
  assert.match(veh, /grid-template-areas/);
  const nov = cuerpoDe(css, /^\.tb-nov$/);
  assert.match(nov, /background(-color)?:\s*var\(--brand\)/, "Novedades es la pieza de acento");
  assert.match(cuerpoDe(css, /^\.tb-nov\b/), /var\(--on-brand\)/);
  assert.match(cuerpoDe(css, /^\.tb-fecha b$/), /clamp\(56px,[^)]*88px\)/, "día en cifra grande");
  assert.match(cuerpoDe(css, /\[role="tab"\]:focus-visible$/), /outline:\s*2px/);
  assert.match(cuerpoDe(css, /\[role="tabpanel"\]$/), /150ms/);
  const movil = bloqueMedia(css, "(max-width: 760px)");
  assert.match(cuerpoDe(movil, /^\.tb-veh$/), /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  const areas = cuerpoDe(movil, /^\.tb-veh$/).match(/grid-template-areas:([^;]*)/)?.[1] ?? "";
  const orden = [...areas.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(orden, ["nov", "rutas", "areas", "mapa"], "la plantilla común reemplaza este diseño anterior");
  const uuvCss = PORTADA().match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  assert.match(uuvCss, /"rutas rutas rutas rutas rutas rutas areas areas areas areas areas areas"\s+"rutas rutas rutas rutas rutas rutas nov\s+nov\s+nov\s+nov\s+nov\s+nov"/, "Rutas ocupa la antigua pieza grande, sin celdas vacantes");
  const uuvMovil = bloqueMedia(uuvCss, "(max-width: 760px)");
  assert.match(uuvMovil, /grid-template-areas:\s*"rutas"\s*"areas"\s*"nov";/, "a 375 px, el orden visual coincide con lectura y teclado");
  const quieto = bloqueMedia(css, "(prefers-reduced-motion: reduce)");
  assert.match(quieto, /\[role="tabpanel"\]/, "sin transición del panel con reduced-motion");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "solo tokens, sin hex");
});

// ---------- 7. No-pérdida ----------
test("7 · ignorar.json: todo patrón nuevo de U3 va anclado y con el motivo exacto", () => {
  const ig = JSON.parse(leer("tools/no-perdida/ignorar.json"));
  for (const [p, m] of Object.entries(ig.motivos ?? {})) {
    if (!/U3/.test(m)) continue;
    assert.equal(m, MOTIVO_U3, `${p}: motivo`);
    assert.match(p, /^\^.*\$$/, `${p}: anclado`);
    assert.ok(ig.textos.includes(p), `${p}: está en textos`);
  }
  // Nada que siga en la portada de proyecto puede ignorarse.
  const res = ig.textos.map((p) => new RegExp(p));
  for (const t of ["UUV", "Vehículo submarino autónomo", "Software", "Electrónica", "Mecánica", "Nota del proyecto ficticio", "Repositorio ficticio"]) {
    assert.ok(!res.some((re) => re.test(t)), `no se puede ignorar «${t}»`);
  }
});

test("7 · dist/uuv/index.html: tablero U3a y conserva sus destinos", async (t) => {
  if (!existe("dist/uuv/index.html")) {
    t.skip("sin dist/ (correr npm run build)");
    return;
  }
  const html = leer("dist/uuv/index.html");
  assert.match(html, /tb-veh/, "dist/ es de antes de U3a: reconstruir");
  const sw = leer("dist/uuv/software/index.html");
  const electronica = leer("dist/uuv/electronica/index.html");
  const mecanica = leer("dist/uuv/mecanica/index.html");
  const { JSDOM } = await import("jsdom");
  const seccion = new JSDOM(sw).window.document;
  const texto = new JSDOM(leer("dist/uuv/software/acerca/index.html")).window.document.querySelector("main").textContent;
  const cfg = JSON.parse(leer("projects.json")).find((p) => p.id === "uuv");
  for (const esperado of [cfg.note, cfg.name, cfg.summary]) assert.ok(texto.includes(esperado));
  for (const campo of ["Páginas", "Citas", "Elementos ROS", "Actualizado"]) {
    assert.ok([...seccion.querySelectorAll(".stats-proyecto dt")].some((n) => n.textContent.includes(campo)), campo);
  }
  assert.ok(seccion.querySelector("#diagramas"));
  assert.match(electronica, /Arquitectura eléctrica, PCB y conexiones\./);
  assert.match(mecanica, /Ensamble, piezas y planos del vehículo\./);

});

// ---------- 8. Render real ----------
test("8 · dist/uuv/: pestañas reales y Novedades de acento", async (t) => {
  if (!existe("dist/uuv/index.html")) {
    t.skip("sin dist/ (correr npm run build)");
    return;
  }
  const { JSDOM } = await import("jsdom");
  const d = new JSDOM(leer("dist/uuv/index.html")).window.document;
  assert.equal(d.querySelector("h1")?.textContent?.trim(), "UUV");
  assert.equal(d.body.textContent.includes("Por escribir"), false);
  const tablero = d.querySelector(".tb-veh[data-rutas-principal]");
  assert.ok(tablero, "dist/ debe recompilarse con el nuevo diseño");
  assert.deepEqual([...tablero.children].map((n) => n.className), ["tb-p tb-rutas", "tb-p tb-areas", "tb-p tb-nov"]);
  assert.equal(tablero.querySelector(".tb-mapa, a[href='/uuv/grafo/']"), null, "UUV ya no repite su grafo técnico en la carátula");
  const sw = new JSDOM(leer("dist/uuv/software/index.html")).window.document;
  assert.ok(sw.querySelector('main a[href="/uuv/grafo/"]'), "la ruta de Software conserva el enlace");
  const tabs = [...d.querySelectorAll('.tb-rutas [role="tab"]')];
  assert.deepEqual(tabs.map((x) => x.textContent.trim()), ["Software", "Electrónica", "Mecánica"]);
  assert.deepEqual(tabs.map((x) => x.getAttribute("aria-selected")), ["true", "false", "false"]);
  assert.deepEqual(tabs.map((x) => x.getAttribute("tabindex")), ["0", "-1", "-1"]);
  const panel = (i) => d.getElementById(tabs[i].getAttribute("aria-controls"));
  const filas = (i) => [...panel(i).querySelectorAll(".tb-rt")].map((x) => x.querySelector(".tb-rt-n")?.textContent?.trim());
  assert.deepEqual(filas(0), ["Software", "Visión", "Control"]);
  assert.deepEqual(filas(1), ["Electrónica"]);
  assert.equal(panel(0).hidden, false);
  assert.equal(panel(1).hidden, true);
  assert.match(panel(2).textContent, /Por documentar/);
  assert.equal(panel(2).querySelector("a"), null, "«Por documentar» sin enlace");
  for (const i of [0, 1, 2]) assert.equal(panel(i).getAttribute("aria-labelledby"), tabs[i].id);
  const nov = d.querySelector(".tb-nov");
  assert.ok(nov?.querySelector("time[datetime] b")?.textContent?.match(/^\d{1,2}$/), "día en cifra");
  assert.match(nov.textContent, /Novedades/);
  const anillos = [...d.querySelectorAll(".tb-areas [data-lectura-area]")].map((x) => x.dataset.lecturaArea);
  assert.deepEqual(anillos, ["software", "electronica", "mecanica"]);
  assert.match(d.querySelector('.tb-areas [data-lectura-area="software"] [aria-label]')?.getAttribute("aria-label") ?? "", /^Has leído 0 de \d+ páginas$/);
});

test("Rutas: cada enlace abre la ruta elegida, no la guardada", async () => {
  assert.match(PORTADA(), /class="tb-rt" href=\{`\$\{rutaGuiada\}#rol-\$\{r\.id\}`\}/);
  const { build } = await import("esbuild");
  const { JSDOM } = await import("jsdom");
  const { fileURLToPath } = await import("node:url");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../src/scripts/rutas.ts", import.meta.url))],
    bundle: true, write: false, format: "iife",
  });
  const rutas = ["software", "vision", "electronica"].map((id) => ({ id, nombre: id, pasos: [] }));
  const abrir = (hash) => {
    const w = new JSDOM(`<div class="rutas" data-proyecto="uuv">${rutas.map((r) => `<input type="radio" name="rol" value="${r.id}"><section class="rutas-panel" data-rol="${r.id}"></section>`).join("")}</div>`,
      { url: "https://docs.example/uuv/rutas/" + hash, runScripts: "outside-only" }).window;
    w.document.querySelector(".rutas").dataset.rutas = JSON.stringify(rutas);
    w.document.documentElement.dataset.cuentaLectura = "ana";
    w.localStorage.setItem("cuenta:ana:rutas:uuv:rol", "vision");
    w.eval(outputFiles[0].text);
    const visto = {
      paneles: [...w.document.querySelectorAll(".rutas-panel:not([hidden])")].map((x) => x.dataset.rol),
      radio: w.document.querySelector("input:checked").value,
      guardado: w.localStorage.getItem("cuenta:ana:rutas:uuv:rol"),
      hash: w.location.hash,
    };
    w.close();
    return visto;
  };
  assert.deepEqual(abrir("#rol-electronica"), { paneles: ["electronica"], radio: "electronica", guardado: "electronica", hash: "" });
  assert.deepEqual(abrir("#rol-inventado"), { paneles: ["vision"], radio: "vision", guardado: "vision", hash: "#rol-inventado" });
  assert.deepEqual(abrir(""), { paneles: ["vision"], radio: "vision", guardado: "vision", hash: "" });
});
