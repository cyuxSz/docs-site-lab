// Lote U0a · prueba de no-pérdida (tools/no-perdida.mjs): por cada ruta HTML de un dist/ extrae el texto (también el
// oculto, el de <dialog> y el de atributos aria-label/title/alt/placeholder), los enlaces con su destino, los controles
// (botones, campos, diálogos) y los atajos declarados; `snapshot` guarda la línea base y `comparar` lista lo que falta por
// ruta. Se tolera el orden, los espacios y la envoltura (el mismo texto en otro elemento).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(RAIZ, "tools", "no-perdida.mjs");
const mod = await import("../tools/no-perdida.mjs").catch(() => ({}));
const fn = (name) => (...args) => {
  assert.equal(typeof mod[name], "function", `falta tools/no-perdida.mjs → ${name}`);
  return mod[name](...args);
};
const normalizar = fn("normalizar");
const rutaDe = fn("rutaDe");
const extraer = fn("extraer");
const faltantes = fn("faltantes");
const snapshot = fn("snapshot");
const comparar = fn("comparar");
const resumen = fn("resumen");

const pagina = (cuerpo, titulo = "Prueba") => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title>
<style>.oculto{display:none}</style><script>const nada = "texto de script que no cuenta";</script></head><body>${cuerpo}</body></html>`;

// Un dist/ de mentira en una carpeta temporal: { "ruta/relativa.html": html }.
function distDe(archivos) {
  const dir = mkdtempSync(join(tmpdir(), "u0a-dist-"));
  for (const [rel, html] of Object.entries(archivos)) {
    const f = join(dir, ...rel.split("/"));
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, html);
  }
  return dir;
}
const limpiar = (...dirs) => dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));

// Página de proyecto de prueba con todo lo que el script debe ver.
const PORTADA = pagina(`
<header><a href="/" aria-label="Inicio de VantTEC Docs">VantTEC</a><nav><a href="grafo/">Grafo</a> <a href="./novedades/">Novedades</a></nav>
<button type="button" aria-label="Buscar en la documentación"><span>Buscar</span><kbd data-search-kbd>Ctrl K</kbd></button></header>
<main>
  <h1>Proyecto <em>UUV</em></h1>
  <p>Vehículo   submarino
     autónomo de <strong>VantTEC</strong>.</p>
  <ul><li>Uno<ul><li>Dos</li></ul></li><li>Tres</li></ul>
  <table><tr><th>Nodo</th><th>Estado</th></tr><tr><td>ejemplo</td><td><span class="badge">en uso</span></td></tr></table>
  <pre><code>ros2 launch
    demo_modulo  sequence.launch.py</code></pre>
  <div class="chips"><span class="badge">en uso · 4</span><span class="badge">legado · 2</span></div>
  <p hidden>Página no encontrada</p>
  <img src="/foto.png" alt="Foto del submarino">
  <span title="Última visita hace 2 días">Continuar</span>
  <label for="filtro">Filtrar nodos</label><input id="filtro" type="search" placeholder="Nombre del nodo">
  <a href="https://ejemplo.invalid/repositorio">Repositorio</a>
  <a href="#">sin destino</a>
  <button type="button">Leer sin conexión</button>
  <div role="button" tabindex="0">Más</div>
  <template><p>Texto de plantilla</p></template>
</main>
<dialog id="atajos" aria-labelledby="atajos-titulo">
  <h2 id="atajos-titulo">Atajos de teclado</h2><button type="button">Cerrar</button>
  <ul>
    <li><span><kbd>g</kbd><kbd>w</kbd></span><span>Ir a la wiki</span></li>
    <li><span><kbd>g</kbd> <kbd>g</kbd></span><span>Ir al grafo</span></li>
    <li><span><kbd>?</kbd></span><span>Mostrar u ocultar esta ayuda</span></li>
  </ul>
  <p>Guarda con <kbd>Ctrl</kbd>+<kbd>S</kbd> (o <kbd>Cmd</kbd>+<kbd>S</kbd>).</p>
</dialog>
<button type="button" aria-keyshortcuts="Alt+Shift+F">Enfoque</button>`);

const incluye = (arr, v, m) => assert.ok(Array.isArray(arr) && arr.includes(v), `${m ?? ""} falta «${v}» en ${JSON.stringify(arr)}`);
const noIncluye = (arr, v) => assert.ok(Array.isArray(arr) && !arr.includes(v), `sobra «${v}» en ${JSON.stringify(arr)}`);

// ---------- 1. normalizar y rutas ----------
test("normalizar: colapsa espacios (también NBSP y saltos), recorta y pasa a NFC", () => {
  assert.equal(normalizar("  Hola \n\t  mundo  "), "Hola mundo");
  assert.equal(normalizar("Camiño"), "Camiño".normalize("NFC"));
  assert.equal(normalizar(""), "");
});

test("rutaDe: index.html es la carpeta, las .html generadas conservan su nombre", () => {
  assert.equal(rutaDe("index.html"), "/");
  assert.equal(rutaDe("uuv/index.html"), "/uuv/");
  assert.equal(rutaDe("uuv/packages/modulo_demo/index.html"), "/uuv/packages/modulo_demo/");
  assert.equal(rutaDe("uuv/arch/diagrama-demo.html"), "/uuv/arch/diagrama-demo.html");
  assert.equal(rutaDe("404.html"), "/404.html");
  assert.equal(rutaDe("uuv\\grafo\\index.html"), "/uuv/grafo/", "acepta separadores de Windows");
});

// ---------- 2. extraer ----------
test("extraer: textos de títulos, párrafos, listas, tablas, código e insignias, normalizados y sin script/style", () => {
  const e = extraer(PORTADA, "/uuv/");
  for (const t of ["Proyecto UUV", "Vehículo submarino autónomo de VantTEC.", "Uno", "Dos", "Tres", "Nodo", "Estado", "ejemplo", "en uso",
    "ros2 launch demo_modulo sequence.launch.py", "en uso · 4", "legado · 2", "Repositorio", "Leer sin conexión", "Más"]) incluye(e.textos, t);
  assert.ok(!e.textos.some((t) => /texto de script|display:none/.test(t)), "no entra el contenido de <script> ni <style>");
  assert.ok(!e.textos.includes("Uno Dos"), "una lista anidada no se funde con su padre");
  assert.ok(!e.textos.includes("en uso · 4legado · 2") && !e.textos.includes("en uso · 4 legado · 2"), "cada insignia es su propio texto");
});

test("extraer: entran el texto oculto, el de <dialog>, el de <template> y el de aria-label, title, alt y placeholder", () => {
  const e = extraer(PORTADA, "/uuv/");
  for (const t of ["Página no encontrada", "Atajos de teclado", "Ir a la wiki", "Mostrar u ocultar esta ayuda", "Texto de plantilla",
    "Inicio de VantTEC Docs", "Buscar en la documentación", "Foto del submarino", "Última visita hace 2 días", "Nombre del nodo"]) incluye(e.textos, t);
});

test("extraer: sin repetidos y en orden estable", () => {
  const e = extraer(pagina("<p>B</p><p>A</p><p>B</p><span>en uso</span><span>en uso</span>"), "/x/");
  assert.deepEqual(e.textos, [...new Set(e.textos)].sort(), "textos únicos y ordenados");
  assert.deepEqual(e.enlaces, [...new Set(e.enlaces)].sort());
  assert.deepEqual(e.controles, [...new Set(e.controles)].sort());
  assert.deepEqual(e.atajos, [...new Set(e.atajos)].sort());
});

test("extraer: enlaces con su destino resuelto respecto a la ruta (sin index.html ni «#» suelto)", () => {
  const e = extraer(PORTADA, "/uuv/");
  for (const h of ["/", "/uuv/grafo/", "/uuv/novedades/", "https://ejemplo.invalid/repositorio"]) incluye(e.enlaces, h);
  noIncluye(e.enlaces, "#");
  noIncluye(e.enlaces, "/uuv/#");
  const g = extraer(pagina(`<a href="y.html">Y</a><a href="../../grafo/index.html">G</a><a href="?p=bom">BOM</a><a href="#seccion">S</a>`), "/uuv/arch/x.html");
  for (const h of ["/uuv/arch/y.html", "/grafo/", "/uuv/arch/x.html?p=bom", "/uuv/arch/x.html#seccion"]) incluye(g.enlaces, h);
});

test("extraer: controles (botones, role=button, campos y diálogos) por tipo y nombre accesible", () => {
  const e = extraer(PORTADA, "/uuv/");
  for (const c of ["boton:Buscar en la documentación", "boton:Leer sin conexión", "boton:Más", "boton:Cerrar", "boton:Enfoque",
    "campo:Filtrar nodos", "dialogo:Atajos de teclado"]) incluye(e.controles, c);
});

test("extraer: atajos declarados (kbd seguidos, con «+» o espacios entre ellos, y aria-keyshortcuts)", () => {
  const e = extraer(PORTADA, "/uuv/");
  for (const a of ["g w", "g g", "?", "Ctrl K", "Ctrl S", "Cmd S", "Alt+Shift+F"]) incluye(e.atajos, a);
  noIncluye(e.atajos, "Ctrl S Cmd S");
});

// ---------- 3. faltantes: tolerancias y detección ----------
test("faltantes: la misma página reordenada, con otros espacios y otra envoltura no pierde nada", () => {
  const base = extraer(PORTADA, "/uuv/");
  const otra = pagina(`
<dialog aria-label="Atajos de teclado"><div class="bar"><h3>Atajos de teclado</h3><button>Cerrar</button></div>
  <dl><dt><kbd>?</kbd></dt><dd>Mostrar u ocultar esta ayuda</dd><dt><kbd>g</kbd><kbd>g</kbd></dt><dd>Ir al grafo</dd>
  <dt><kbd>g</kbd><kbd>w</kbd></dt><dd>Ir a la wiki</dd></dl>
  <div>Guarda con <kbd>Ctrl</kbd>+<kbd>S</kbd> (o <kbd>Cmd</kbd>+<kbd>S</kbd>).</div></dialog>
<aside><ul><li class="chip">legado · 2</li><li class="chip">en uso · 4</li></ul></aside>
<main><section><h2>Proyecto UUV</h2><div><span>Vehículo submarino autónomo</span> de VantTEC.</div></section>
  <div class="tabla"><div>ejemplo</div><div>en uso</div><div>Estado</div><div>Nodo</div></div>
  <ol><li>Tres</li><li>Uno</li><li>Dos</li></ol>
  <pre>ros2 launch demo_modulo sequence.launch.py</pre>
  <div hidden>Página no encontrada</div>
  <figure><img src="/foto.png" alt="Foto del submarino"></figure>
  <a href="/" title="Inicio de VantTEC Docs">Continuar</a><small>Última visita hace 2 días</small>
  <input type="search" aria-label="Filtrar nodos" placeholder="Nombre del nodo">
  <p>Más enlaces: <a href="/uuv/novedades/">Novedades</a> <a href="https://ejemplo.invalid/repositorio">Repositorio</a> <a href="/uuv/grafo/">Grafo</a></p>
  <button aria-label="Buscar en la documentación">Buscar <kbd>Ctrl K</kbd></button>
  <button>Leer sin conexión</button><button>Más</button><button aria-keyshortcuts="Alt+Shift+F">Enfoque</button>
  <template><div>Texto de plantilla</div></template><p>VantTEC</p><a href="#">sin destino</a></main>`);
  const f = faltantes(base, otra, "/uuv/");
  assert.deepEqual(f, { textos: [], enlaces: [], controles: [], atajos: [] });
});

test("faltantes: un texto de aria-label que pasa a ser visible (o al revés) no falta", () => {
  const base = extraer(pagina(`<button aria-label="Cerrar diálogo">×</button><p>Ver más</p>`), "/x/");
  const f = faltantes(base, pagina(`<button aria-label="×">Cerrar diálogo</button><a href="/y/" title="Ver más">→</a>`), "/x/");
  assert.deepEqual(f.textos, []);
});

test("faltantes: detecta el texto quitado de una página de prueba", () => {
  const base = extraer(PORTADA, "/uuv/");
  const sin = PORTADA.replace("<li>Tres</li>", "").replace("<p hidden>Página no encontrada</p>", "");
  const f = faltantes(base, sin, "/uuv/");
  assert.deepEqual(f.textos, ["Página no encontrada", "Tres"]);
});

test("faltantes: detecta botón, enlace con otro destino, diálogo y atajo quitados", () => {
  const base = extraer(PORTADA, "/uuv/");
  const cambiada = PORTADA
    .replace(`<button type="button">Leer sin conexión</button>`, `<span>Leer sin conexión</span>`)
    .replace(`href="grafo/"`, `href="mapa/"`)
    .replace(`<dialog id="atajos" aria-labelledby="atajos-titulo">`, `<div id="atajos">`).replace("</dialog>", "</div>")
    .replace(`<li><span><kbd>g</kbd> <kbd>g</kbd></span><span>Ir al grafo</span></li>`, "");
  const f = faltantes(base, cambiada, "/uuv/");
  incluye(f.controles, "boton:Leer sin conexión");
  incluye(f.controles, "dialogo:Atajos de teclado");
  incluye(f.enlaces, "/uuv/grafo/");
  incluye(f.atajos, "g g");
  incluye(f.textos, "Ir al grafo");
  noIncluye(f.textos, "Leer sin conexión");
});

test("faltantes: los patrones de ignorar dejan fuera textos y enlaces volátiles", () => {
  const base = extraer(pagina(`<p>Actualizado el 14 dic 2026</p><p>Fijo</p><a href="/_astro/app.ABC123.js">js</a>`), "/x/");
  const nueva = pagina(`<p>Actualizado el 15 dic 2026</p><p>Fijo</p><a href="/_astro/app.XYZ789.js">js</a>`);
  assert.equal(faltantes(base, nueva, "/x/").textos.length, 1);
  const f = faltantes(base, nueva, "/x/", { textos: [/^Actualizado el /], enlaces: [/^\/_astro\//] });
  assert.deepEqual(f, { textos: [], enlaces: [], controles: [], atajos: [] });
});

// ---------- 4. snapshot y comparar sobre un dist ----------
const DIST_A = {
  "index.html": pagina(`<h1>Portada</h1><a href="/uuv/">UUV</a>`),
  "404.html": pagina(`<h1>No encontrada</h1>`),
  "uuv/index.html": PORTADA,
  "uuv/arch/diagrama-demo.html": pagina(`<h1>Misión</h1><p>Diagrama generado</p>`),
  "uuv/electronica/index.html": pagina(`<p data-hw-estado>Cargando electrónica…</p><button>Nueva página</button>`),
  "_astro/chunk.html": pagina(`<p>no es una ruta</p>`),
  "pagefind/fragmento.html": pagina(`<p>tampoco</p>`),
  "uuv/ros.json": "{}",
};

test("snapshot: recorre todas las .html (generadas y 404 incluidas), sin _astro ni pagefind, determinista", () => {
  const dist = distDe(DIST_A);
  try {
    const b = snapshot({ dist });
    assert.equal(b.version, 1);
    assert.deepEqual(Object.keys(b.rutas), ["/", "/404.html", "/uuv/", "/uuv/arch/diagrama-demo.html", "/uuv/electronica/"]);
    incluye(b.rutas["/uuv/arch/diagrama-demo.html"].textos, "Diagrama generado");
    incluye(b.rutas["/uuv/"].controles, "boton:Leer sin conexión");
    assert.deepEqual(snapshot({ dist }), b, "dos snapshots del mismo dist son iguales");
  } finally { limpiar(dist); }
});

test("snapshot y comparar: rutas ?p= renderizadas (carpeta de vivas con rutas.json) entran como rutas propias", () => {
  const dist = distDe(DIST_A);
  const vivas = distDe({
    "bom.html": pagina(`<h1>BOM</h1><table><tr><td>Resistencia 10k</td></tr></table><button>Editar</button>`),
    "rutas.json": JSON.stringify({ "bom.html": "/uuv/electronica/?p=bom" }),
  });
  const vivas2 = distDe({
    "bom.html": pagina(`<h1>BOM</h1><button>Editar</button>`),
    "rutas.json": JSON.stringify({ "bom.html": "/uuv/electronica/?p=bom" }),
  });
  try {
    const b = snapshot({ dist, vivas });
    incluye(Object.keys(b.rutas), "/uuv/electronica/?p=bom");
    incluye(b.rutas["/uuv/electronica/?p=bom"].textos, "Resistencia 10k");
    assert.equal(comparar({ base: b, dist, vivas }).total, 0);
    const r = comparar({ base: b, dist, vivas: vivas2 });
    assert.deepEqual(r.rutas["/uuv/electronica/?p=bom"].textos, ["Resistencia 10k"]);
  } finally { limpiar(dist, vivas, vivas2); }
});

test("comparar: el build contra su propia base da 0 faltantes", () => {
  const dist = distDe(DIST_A);
  try {
    const r = comparar({ base: snapshot({ dist }), dist });
    assert.equal(r.total, 0);
    assert.deepEqual(r.rutas, {});
  } finally { limpiar(dist); }
});

test("comparar: quitar un texto de una página de prueba se detecta en su ruta y solo en ella", () => {
  const dist = distDe(DIST_A);
  const otro = distDe({ ...DIST_A, "uuv/arch/diagrama-demo.html": pagina(`<h1>Misión</h1>`) });
  try {
    const r = comparar({ base: snapshot({ dist }), dist: otro });
    assert.equal(r.total, 1);
    assert.deepEqual(Object.keys(r.rutas), ["/uuv/arch/diagrama-demo.html"]);
    assert.deepEqual(r.rutas["/uuv/arch/diagrama-demo.html"].textos, ["Diagrama generado"]);
  } finally { limpiar(dist, otro); }
});

test("comparar: una ruta que desaparece se marca entera como faltante", () => {
  const dist = distDe(DIST_A);
  const { ["uuv/electronica/index.html"]: _quitada, ...resto } = DIST_A;
  const otro = distDe(resto);
  try {
    const r = comparar({ base: snapshot({ dist }), dist: otro });
    const f = r.rutas["/uuv/electronica/"];
    assert.ok(f, "la ruta quitada aparece en el resultado");
    assert.equal(f.rutaFaltante, true);
    incluye(f.textos, "Cargando electrónica…");
    incluye(f.controles, "boton:Nueva página");
    assert.equal(r.total, f.textos.length + f.enlaces.length + f.controles.length + f.atajos.length);
  } finally { limpiar(dist, otro); }
});

test("comparar: una ruta vacía que desaparece también cuenta", () => {
  const dist = distDe({ "index.html": pagina("<p>Hola</p>") });
  try {
    const base = snapshot({ dist });
    base.rutas["/vacia/"] = { textos: [], enlaces: [], controles: [], atajos: [] };
    const r = comparar({ base, dist });
    assert.equal(r.total, 1);
    assert.equal(r.rutas["/vacia/"].rutaFaltante, true);
    assert.match(resumen(r, "d.json"), /\/vacia\/: 1 \(ruta faltante\)/);
  } finally { limpiar(dist); }
});

test("faltantes: envolver una palabra en un <span> no cuenta como pérdida; partirla en dos bloques, sí", () => {
  const base = extraer(pagina("<p>Hola mundo.</p>"));
  assert.deepEqual(faltantes(base, pagina("<p>Hola <span>mundo</span>.</p>")).textos, []);
  assert.deepEqual(faltantes(base, pagina("<p>Hola mun</p><p>do.</p>")).textos, ["Hola mundo."]);
});

test("resumen: salida corta (≤ 15 líneas) con el total, las rutas afectadas y el archivo de detalle", () => {
  const r = { total: 3, rutas: { "/uuv/": { textos: ["A", "B"], enlaces: [], controles: ["boton:C"], atajos: [] } } };
  const s = resumen(r, "salida/detalle.json");
  assert.ok(s.split("\n").length <= 15, s);
  assert.match(s, /3/);
  assert.match(s, /\/uuv\//);
  assert.match(s, /salida\/detalle\.json/);
  assert.match(resumen({ total: 0, rutas: {} }, "d.json"), /0 faltantes/);
});

// ---------- 5. CLI ----------
const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd: RAIZ });

test("CLI: snapshot escribe la base; comparar sale 0 sin faltantes y 1 con faltantes, con salida corta y detalle", () => {
  const dist = distDe(DIST_A);
  const otro = distDe({ ...DIST_A, "uuv/arch/diagrama-demo.html": pagina(`<h1>Misión</h1>`) });
  const tmp = mkdtempSync(join(tmpdir(), "u0a-cli-"));
  const base = join(tmp, "base", "base.json");
  const detalle = join(tmp, "detalle.json");
  try {
    const s = cli("snapshot", "--dist", dist, "--base", base);
    assert.equal(s.status, 0, s.stderr);
    assert.equal(JSON.parse(readFileSync(base, "utf8")).version, 1);

    const ok = cli("comparar", "--dist", dist, "--base", base, "--detalle", detalle);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /0 faltantes/);

    const mal = cli("comparar", "--dist", otro, "--base", base, "--detalle", detalle);
    assert.equal(mal.status, 1, mal.stdout + mal.stderr);
    assert.ok(mal.stdout.trim().split("\n").length <= 15, mal.stdout);
    assert.match(mal.stdout, /diagrama-demo\.html/);
    assert.match(readFileSync(detalle, "utf8"), /Diagrama generado/);

    assert.equal(cli("comparar", "--dist", join(tmp, "no-existe"), "--base", base).status, 2, "dist inexistente: error de uso");
    assert.equal(cli("otra-cosa").status, 2, "orden desconocida: error de uso");
  } finally { limpiar(dist, otro, tmp); }
});

test("las rutas de baselines y capturas locales están excluidas de Git", () => {
  const reglas = readFileSync(join(RAIZ, ".gitignore"), "utf8").split(/\r?\n/);
  for (const p of ["local", "base", "vivas"]) assert.ok(reglas.includes("tools/no-perdida/" + p + "/"));
});

test("tools/no-perdida/ignorar.json existe y sus patrones compilan", () => {
  const f = join(RAIZ, "tools", "no-perdida", "ignorar.json");
  assert.ok(existsSync(f), "falta tools/no-perdida/ignorar.json");
  const ig = JSON.parse(readFileSync(f, "utf8"));
  for (const k of ["textos", "enlaces"]) {
    assert.ok(Array.isArray(ig[k]), `ignorar.${k} debe ser una lista`);
    for (const p of ig[k]) assert.doesNotThrow(() => new RegExp(p), p);
  }
});

test("el detalle de comparar va a tools/no-perdida/salida/, fuera de git", () => {
  assert.match(readFileSync(join(RAIZ, ".gitignore"), "utf8"), /^\/?tools\/no-perdida\/salida\/?$/m);
  assert.match(readFileSync(SCRIPT, "utf8"), /tools[\\/]+no-perdida[\\/]+salida|no-perdida["'`], ["'`]salida/);
});
