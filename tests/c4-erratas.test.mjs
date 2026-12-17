// Lote C4 (erratas y textos del portal), hallazgos A1–A6:
// A1 sin doble punto tras una fecha «p.m.» · A2 Novedades en singular con 1 página · A3 marca VantTEC en todo texto
// visible · A4 meta description con software, electrónica y mecánica · A5 README con el tamaño medido de la descarga
// · A6 la guía de alta nombra DOCS_GITHUB_TOKEN, DOCS_SITE_DISPATCH_TOKEN y el rol «Editor global».
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");

const ui = () => import("../src/lib/borradores-ui.ts");
// Módulo nuevo del lote: si aún no existe, el test falla con un mensaje claro en vez de un error de import.
const frases = async () => {
  if (!existsSync(join(RAIZ, "src/lib/frases.ts"))) assert.fail("falta src/lib/frases.ts (exporta cerrarFrase)");
  return import("../src/lib/frases.ts");
};
const nov = () => import("../src/lib/novedades.ts");

const PM = "13 dic 2026, 4:53 p.m.";
const T = Date.parse("2026-12-13T22:53:00Z");
const borrador = (extra = {}) => ({
  id: "b1",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB",
  versionOrigen: 3,
  creado: T - 60_000,
  actualizado: T,
  estado: "local",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

// ---------- A1: sin «p.m..» ----------

test("A1a cerrarFrase: añade el punto final solo si el texto no acaba ya en punto (ni en ? ! …)", async () => {
  const { cerrarFrase } = await frases();
  assert.equal(typeof cerrarFrase, "function");
  assert.equal(cerrarFrase(`Portal construido el ${PM}`), `Portal construido el ${PM}`);
  assert.equal(cerrarFrase("Portal construido el 13 dic 2026"), "Portal construido el 13 dic 2026.");
  assert.equal(cerrarFrase("¿Seguro?"), "¿Seguro?");
  assert.equal(cerrarFrase("Hecho!"), "Hecho!");
  assert.equal(cerrarFrase("Espera…"), "Espera…");
  assert.equal(cerrarFrase("4:53 p. m."), "4:53 p. m.", "ICU con espacio fino: tampoco duplica");
  assert.equal(cerrarFrase(""), "");
});

test("A1b textoOferta «sin guardar»: con una fecha que acaba en «p.m.» sale un solo punto", async () => {
  const { textoOferta } = await ui();
  const t = textoOferta(borrador(), () => PM);
  assert.equal(t, `Tienes un borrador sin guardar de ${PM}`);
  assert.doesNotMatch(t, /\.\.$/);
});

test("A1c textoOferta «sin guardar»: con una fecha sin punto final sigue cerrando con punto", async () => {
  const { textoOferta } = await ui();
  assert.equal(textoOferta(borrador(), () => "13 dic 2026, 16:53"), "Tienes un borrador sin guardar de 13 dic 2026, 16:53.");
  assert.equal(textoOferta(borrador({ actualizado: "x" }), () => PM), "Tienes un borrador sin guardar.");
});

test("A1d textoOferta: conflicto y no-enviable no cambian (la fecha no va al final)", async () => {
  const { textoOferta } = await ui();
  assert.equal(
    textoOferta(borrador({ estado: "conflicto" }), () => PM),
    `Tienes un borrador de ${PM} en conflicto: la página cambió en el servidor. Compara las dos versiones.`,
  );
  const ne = textoOferta(borrador({ estado: "no-enviable", motivo: "red" }), () => PM);
  assert.match(ne, new RegExp(`^Tienes un borrador de ${PM.replace(/\./g, "\\.")} que no se pudo enviar\\.`));
  assert.doesNotMatch(ne, /\.\./);
});

test("A1e portada: el pie «Portal construido el …» no pone un punto pegado a la fecha con hora", () => {
  const s = leer("src/pages/index.astro");
  assert.match(s, /Portal construido el/);
  assert.doesNotMatch(s, /\{built\}\./, "la hora es-MX acaba en «p.m.»: «{built}.» da «p.m..»");
});

// ---------- A2: Novedades en singular ----------

test("A2a textoNovedades: 0 → sin frase, 1 → singular completo, 2+ → plural con la cifra", async () => {
  const { textoNovedades } = await nov();
  assert.equal(typeof textoNovedades, "function");
  assert.equal(textoNovedades(0), "");
  const uno = textoNovedades(1);
  assert.match(uno, /^La página de la wiki con cambios más recientes/);
  assert.doesNotMatch(uno, /\bLas\b|\bpáginas\b|\b1\b/);
  assert.match(textoNovedades(2), /^Las 2 páginas de la wiki con cambios más recientes/);
  assert.match(textoNovedades(20), /^Las 20 páginas de la wiki con cambios más recientes/);
  for (const n of [1, 2, 20]) assert.match(textoNovedades(n), /según el historial de git del repo\.$/);
});

test("A2b novedades.astro usa textoNovedades y ya no arma «Las {items.length} páginas»", () => {
  const s = leer("src/pages/[project]/novedades.astro");
  assert.match(s, /textoNovedades\(/);
  assert.doesNotMatch(s, /Las \{items\.length\}/);
});

// ---------- A3: marca VantTEC ----------

const TEXTO = /\.(astro|ts|mts|mjs|js|css|md|json|webmanifest|html|svg|txt|yml|yaml|py|toml)$/i;
function archivos(dir) {
  const abs = join(RAIZ, dir);
  if (!existsSync(abs)) return [];
  const out = [];
  for (const e of readdirSync(abs)) {
    const rel = `${dir}/${e}`;
    if (statSync(join(RAIZ, rel)).isDirectory()) out.push(...archivos(rel));
    else if (TEXTO.test(e)) out.push(rel);
  }
  return out;
}

test("A3a ningún archivo de src/, public/ ni plantillas/ contiene «VantTec» (la marca es VantTEC)", () => {
  const malos = [];
  for (const f of [...archivos("src"), ...archivos("public"), ...archivos("plantillas")]) {
    leer(f).split("\n").forEach((l, i) => {
      if (l.includes("VantTec")) malos.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(malos, []);
});

test("A3b manifest: name y short_name dicen VantTEC (short_name ≤ 12)", () => {
  const m = JSON.parse(leer("public/manifest.webmanifest"));
  assert.equal(m.name, "VantTEC Docs");
  assert.match(m.short_name, /VantTEC/);
  assert.ok(m.short_name.length <= 12);
});

test("A3c títulos de portada, 404, sin conexión y proyecto con VantTEC", () => {
  assert.match(leer("src/pages/index.astro"), /<Base title="VantTEC · Documentación"/);
  assert.match(leer("src/pages/404.astro"), /title="Página no encontrada · VantTEC Docs"/);
  assert.match(leer("src/pages/sin-conexion.astro"), /title="Sin conexión · VantTEC Docs"/);
  assert.match(leer("src/pages/leer-sin-conexion.astro"), /title="Leer sin conexión · VantTEC Docs"/);
  const pi = leer("src/pages/[project]/index.astro");
  assert.equal((pi.match(/· VantTEC Docs`/g) ?? []).length, 2);
  assert.match(leer("src/pages/[project]/software.astro"), /· VantTEC Docs`/);
  assert.match(leer("plantillas/kit/openwiki/INSTRUCTIONS.md"), /portal de documentación de VantTEC/);
});

// ---------- A4: meta description por defecto ----------

test("A4 Base.astro: la description por defecto nombra software, electrónica y mecánica, y VantTEC", () => {
  const s = leer("src/layouts/Base.astro");
  const m = s.match(/description = "([^"]+)"/);
  assert.ok(m, "Base.astro tiene una description por defecto");
  const d = m[1];
  for (const w of ["software", "electrónica", "mecánica", "VantTEC"]) assert.ok(d.includes(w), `falta «${w}» en «${d}»`);
  assert.doesNotMatch(d, /proyectos de software de/);
  assert.ok(d.length <= 160, "cabe en un resultado de búsqueda");
});

// ---------- A5: README con la cifra medida ----------

test("A5 README: «Descarga completa» aclara que el tamaño depende del build", () => {
  const l = leer("README.md").split("\n").find((x) => x.includes("**Descarga completa**"));
  assert.ok(l, "el README conserva la línea de «Descarga completa»");
  assert.doesNotMatch(l, /30 a 80/);
  assert.match(l, /tamaño depende del contenido del build/);
});

// ---------- A6: la guía de alta ----------

const guia = () => leer("src/pages/guia/agregar-proyecto.astro");
function seccion(id) {
  const s = guia();
  const i = s.indexOf(`<h2 id="${id}">`);
  assert.ok(i >= 0, `falta la sección #${id}`);
  const j = s.indexOf("<h2", i + 4);
  return s.slice(i, j < 0 ? s.indexOf("</main>", i) : j);
}

test("A6a alta: DOCS_GITHUB_TOKEN necesita acceso de lectura al repo nuevo", () => {
  const s = seccion("alta");
  assert.match(s, /DOCS_GITHUB_TOKEN/);
  assert.match(s, /lectura/i);
});

test("A6b kit: el aviso al portal necesita el secret DOCS_SITE_DISPATCH_TOKEN con Actions: Read and write sobre docs-site-lab", () => {
  const s = seccion("kit");
  assert.match(s, /DOCS_SITE_DISPATCH_TOKEN/);
  assert.match(s, /notify-docs-site/);
  assert.match(s, /docs-site-lab/);
  assert.match(s, /Actions: Read and write/);
});

test("A6c editores: el rol «Editor global» vale en cualquier proyecto y disciplina, y no es admin", () => {
  const s = seccion("editores");
  assert.match(s, /Editor global/);
  assert.match(s, /cualquier proyecto/i);
  assert.match(s, /no es (admin|administrador)/i);
});
