// Lote P1 · Tutorial «Agregar un proyecto»: página /guia/agregar-proyecto/ (src/pages/guia/agregar-proyecto.astro)
// y sus enlaces desde /acerca/ y /admin/. Comprobaciones estáticas sobre las fuentes: la página es prosa fija,
// sin datos de usuario ni script. Los comandos y rutas que cuenta se contrastan con el código real del repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../", import.meta.url));
const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const existe = (rel) => existsSync(ruta(rel));
// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza para que los patrones valgan en los dos casos.
const leer = (rel) => readFileSync(ruta(rel), "utf8").replace(/\r\n/g, "\n");

const GUIA = "src/pages/guia/agregar-proyecto.astro";
const ACERCA = "src/pages/acerca.astro";
const HREF_GUIA = "/guia/agregar-proyecto/";

const decodificar = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
const sinEtiquetas = (s) => decodificar(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

// Fuente de la página; falla con un mensaje claro mientras no exista.
function guia() {
  assert.ok(existe(GUIA), `falta ${GUIA}`);
  return leer(GUIA);
}
// Solo el marcado (sin el frontmatter de Astro).
const cuerpo = () => guia().replace(/^---[\s\S]*?\n---\s*\n/, "");
const texto = () => sinEtiquetas(cuerpo());
const bloquesPre = () => [...cuerpo().matchAll(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/g)].map((m) => decodificar(m[1]));
const codigos = () => [...cuerpo().matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/g)].map((m) => decodificar(m[1]).trim());
const titulosH2 = () => [...cuerpo().matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => sinEtiquetas(m[1]));
// Texto de la sección cuyo <h2> cumple el patrón (hasta el siguiente <h2>).
function seccion(re) {
  const c = cuerpo();
  const partes = c.split(/(?=<h2\b)/).filter((p) => p.startsWith("<h2"));
  const s = partes.find((p) => re.test(sinEtiquetas(p.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? "")));
  assert.ok(s, `falta una sección <h2> que cumpla ${re}`);
  return sinEtiquetas(s);
}
const ayuda = (herramienta) => {
  const r = spawnSync(process.execPath, [herramienta, "--help"], { cwd: RAIZ, encoding: "utf8", timeout: 30_000 });
  assert.equal(r.status, 0, `${herramienta} --help: ${r.stderr}`);
  return r.stdout;
};
// Líneas de comando de los <pre> que invocan una herramienta dada.
const lineasDe = (herramienta) => bloquesPre().flatMap((b) => b.split(/\r?\n/)).filter((l) => l.includes(herramienta));
const flagsDe = (lineas) => [...new Set(lineas.flatMap((l) => l.match(/(?<![\w-])--[a-z][a-z-]*/g) ?? []))];

// ---------- 1. Estructura de la página ----------

test("c1 · la página existe, usa Base.astro, main#contenido y un solo <h1> «Agregar un proyecto»", () => {
  const s = guia();
  assert.match(s, /import Base from "\.\.\/\.\.\/layouts\/Base\.astro"/);
  assert.match(s, /<Base\b[^>]*\btitle="[^"]*Agregar un proyecto[^"]*"/, "título del documento");
  assert.match(s, /<Base\b[^>]*\bdescription="[^"]+"/, "descripción propia");
  assert.doesNotMatch(s, /<Base\b[^>]*\bproject=/, "no es una página de proyecto: sin pestañas ni tema de proyecto");
  assert.match(s, /<main\b[^>]*id="contenido"[^>]*tabindex="-1"|<main\b[^>]*tabindex="-1"[^>]*id="contenido"/, "destino del enlace «Saltar al contenido»");
  const h1 = [...s.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => sinEtiquetas(m[1]));
  assert.equal(h1.length, 1, "un solo <h1>");
  assert.match(h1[0], /^Agregar un proyecto/);
});

test("c1 · prosa en una columna con los estilos que ya existen: clase prose, sin <style>, sin style= y sin clases nuevas", () => {
  const s = guia();
  assert.match(s, /class="[^"]*\bprose\b[^"]*"/, "usa .prose (ancho de lectura y estilos de h2, pre y listas)");
  assert.doesNotMatch(s, /<style\b/, "sin CSS propio");
  assert.doesNotMatch(s, /\sstyle=/, "sin estilos en línea");
  const clases = new Set([...s.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)));
  const conocidas = new Set(["container", "narrow", "prose", "lead", "hint"]);
  assert.deepEqual([...clases].filter((c) => !conocidas.has(c)), [], "solo clases que ya existen en global.css");
  const css = leer("src/styles/global.css");
  for (const c of clases) assert.ok(css.includes(`.${c}`), `.${c} existe en global.css`);
});

test("c2 · los pasos son secciones <h2> numeradas y seguidas («1. …», «2. …»), siete como mínimo", () => {
  const h2 = titulosH2();
  const numeradas = h2.filter((t) => /^\d+\.\s+\S/.test(t));
  assert.ok(numeradas.length >= 7, `hay ${numeradas.length} pasos numerados: ${JSON.stringify(h2)}`);
  numeradas.forEach((t, i) => assert.ok(t.startsWith(`${i + 1}. `), `el paso ${i + 1} está en orden: «${t}»`));
  assert.ok(numeradas.every((t) => t.length <= 60), "títulos cortos");
  assert.ok(numeradas.every((t) => t !== t.toUpperCase()), "sin títulos en mayúsculas sostenidas");
});

test("c2 · el orden sigue el flujo real: alta, kit, wiki, auditar y pedir revisión", () => {
  const t = texto();
  const pos = ["/admin/proyectos/", "tools/kit-proyecto.mjs", "/generar-wiki", "/actualizar-docs", "«Revisión»"].map((x) => [x, t.indexOf(x)]);
  for (const [x, i] of pos) assert.ok(i >= 0, `la página nombra ${x}`);
  for (let i = 1; i < pos.length; i += 1) assert.ok(pos[i - 1][1] < pos[i][1], `${pos[i - 1][0]} va antes que ${pos[i][0]}`);
});

test("c3 · sin datos de usuario ni código en el navegador: sin <script>, fetch, expresiones dinámicas ni formularios", () => {
  const c = cuerpo();
  assert.doesNotMatch(c, /<script\b/, "sin script");
  assert.doesNotMatch(c, /is:inline|client:/, "sin islas ni scripts en línea");
  assert.doesNotMatch(c, /\bfetch\(|\/auth\/me|\/api\//, "no pide datos al Worker");
  assert.doesNotMatch(c, /<(form|input|select|textarea|button|dialog)\b/, "sin controles: es una página de lectura");
  assert.doesNotMatch(c, /=\{/, "sin atributos calculados");
  assert.doesNotMatch(guia(), /readFileSync|projects\.json"|\.content/, "no lee proyectos ni contenido en el build");
});

test("c4 · sin adornos: ni tarjetas, ni iconos, ni imágenes, ni botones, ni etiquetas en mayúsculas", () => {
  const c = cuerpo();
  assert.doesNotMatch(c, /<(svg|img|picture|figure|details|table)\b/, "solo títulos, párrafos, listas y bloques de código");
  assert.doesNotMatch(c, /class="[^"]*\b(card|btn|badge|chip|eyebrow|admin-[a-z-]+)\b/, "sin tarjetas, botones, insignias ni etiquetas");
  assert.doesNotMatch(c, /[—–]/, "sin rayas largas");
  const visibles = sinEtiquetas(c.replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, " "));
  assert.doesNotMatch(visibles, /(?:\b[A-ZÁÉÍÓÚÑ]{3,}\b[ ,]+){2,}\b[A-ZÁÉÍÓÚÑ]{3,}\b/, "sin frases en mayúsculas sostenidas");
  assert.doesNotMatch(visibles, /\p{Extended_Pictographic}/u, "sin emojis");
});

test("c4 · los comandos van en <pre><code>, uno por línea y sin el símbolo del sistema", () => {
  const pres = bloquesPre();
  assert.ok(pres.length >= 2, `hay ${pres.length} bloques <pre><code> (el del kit y el de Notion como mínimo)`);
  assert.equal((cuerpo().match(/<pre\b/g) ?? []).length, pres.length, "todo <pre> lleva dentro un <code>");
  for (const b of pres) {
    for (const l of b.split(/\r?\n/).filter((x) => x.trim())) {
      assert.doesNotMatch(l, /^\s*[$>]\s/, `sin «$» delante, para poder copiar: ${l}`);
      assert.ok(l.length <= 100, `línea de comando corta (${l.length}): ${l}`);
    }
  }
});

// ---------- 2. Contenido: cada paso, contrastado con el código ----------

test("c5 · alta: /admin/proyectos/ solo para admin, Borrador y Activo, «Publicar» y proyecto solo de hardware sin repositorio", () => {
  const c = cuerpo();
  assert.match(c, /<a\b[^>]*href="\/admin\/proyectos\/"/, "enlace a /admin/proyectos/");
  const s = seccion(/alta/i);
  assert.match(s, /administrador|admin\b/i, "dice que solo lo hace quien administra");
  assert.match(s, /Borrador/);
  assert.match(texto(), /Activo/, "para publicar hay que pasarlo a Activo");
  assert.match(s, /solo de hardware/i);
  assert.match(s, /sin repositorio|no tiene repositorio/i);
  assert.match(texto(), /«Publicar»/);
  // Los mismos textos que muestra el formulario real.
  const form = leer("src/pages/admin/proyectos.astro");
  for (const t of ["Borrador", "Activo", "solo de hardware"]) assert.ok(form.includes(t), `/admin/proyectos/ sigue diciendo «${t}»`);
  assert.match(leer("src/lib/admin-proyectos.ts"), /«Publicar»/);
});

test("c5 · el id: minúsculas, números y guiones, y los nombres reservados por el portal", () => {
  const s = seccion(/alta/i);
  assert.match(s, /minúsculas/i);
  assert.match(s, /guion/i);
  assert.match(s, /reservad/i, "avisa de que hay ids reservados");
  for (const r of ["admin", "api", "auth", "acerca", "guia"]) assert.ok(codigos().includes(r), `nombra el id reservado «${r}» en <code>`);
});

test("c6 · kit: comando exacto de tools/kit-proyecto.mjs, gh autenticado y PR en la rama docs/kit-portal", () => {
  const lineas = lineasDe("tools/kit-proyecto.mjs");
  assert.ok(lineas.length >= 1, "el comando del kit va en un <pre><code>");
  assert.ok(lineas.every((l) => /^node tools\/kit-proyecto\.mjs \S+/.test(l.trim())), `forma «node tools/kit-proyecto.mjs <owner/repo> …»: ${lineas.join(" | ")}`);
  assert.ok(lineas.some((l) => /^node tools\/kit-proyecto\.mjs <owner\/repo> --id <id>/.test(l.trim())), "muestra la forma general con <owner/repo> --id <id>");
  const t = texto();
  for (const f of ["--ros", "--seco"]) assert.ok(t.includes(f), `explica ${f}`);
  assert.match(t, /gh auth (login|status)/, "dice cómo comprobar o iniciar la sesión de gh");
  assert.ok(codigos().includes("docs/kit-portal"), "nombra la rama del PR");
  assert.match(leer("tools/kit-proyecto.mjs"), /const RAMA_KIT = "docs\/kit-portal"/, "la rama sigue siendo esa en el código");
  assert.match(seccion(/kit/i), /\bPR\b|pull request/i);
});

test("c6 · kit: ningún flag inventado (todos salen en --help) y nunca un token en los argumentos", () => {
  const flags = flagsDe(lineasDe("tools/kit-proyecto.mjs"));
  assert.ok(flags.includes("--id"));
  const h = ayuda("tools/kit-proyecto.mjs");
  for (const f of flags) assert.match(h, new RegExp(`(^|\\s)${f}(\\s|$)`, "m"), `${f} existe en tools/kit-proyecto.mjs --help`);
  assert.deepEqual(flags.filter((f) => /token/.test(f)), []);
});

test("c7 · wiki en local: /generar-wiki o PROMPT-WIKI.md, y lo existente se guarda tal cual en openwiki/importado/ como sin-auditar", () => {
  const s = seccion(/wiki/i);
  assert.match(s, /\/generar-wiki/);
  assert.match(s, /PROMPT-WIKI\.md/);
  assert.match(s, /openwiki\/importado\//);
  assert.match(s, /estado: sin-auditar/);
  assert.match(s, /tal cual|sin reescribir/i);
  assert.match(s, /local/i, "se hace en el clon local, no desde la web");
  assert.ok(existe("plantillas/kit/PROMPT-WIKI.md") && existe("plantillas/kit/.claude/skills/generar-wiki/SKILL.md"));
});

test("c8 · auditar: /actualizar-docs validar, los cinco veredictos y los tres estados del frontmatter", () => {
  const t = texto();
  assert.match(t, /\/actualizar-docs validar/);
  const skill = leer("plantillas/kit/.claude/skills/actualizar-docs/SKILL.md");
  for (const v of ["Confirmada", "Parcial", "Falsa", "No verificable", "No documentado"]) {
    assert.ok(t.includes(v), `nombra el veredicto ${v}`);
    assert.ok(skill.includes(`**${v}**`), `la skill sigue usando ${v}`);
  }
  const cs = codigos();
  for (const e of ["sin-auditar", "en-revision", "auditada"]) assert.ok(cs.some((c) => c === e || c === `estado: ${e}`), `nombra el estado ${e} en <code>`);
  assert.doesNotMatch(t, /en-revisión/, "el valor va sin tilde: en-revision");
  assert.match(t, /solo (la |lo )?(marca|pone|cambia)[^.]*(editor|persona)|ningún(a)? (agente|herramienta)[^.]*auditada/i, "«auditada» la pone una persona, no el agente");
});

test("c8 · auditar: en hardware el selector «Estado de auditoría» (solo editores) y la lista en /<id>/auditoria/", () => {
  const t = texto();
  assert.match(t, /«Estado de auditoría»/);
  assert.ok(leer("src/pages/[project]/[disciplina].astro").includes(">Estado de auditoría</label>"), "la etiqueta real del selector");
  assert.ok(codigos().includes("/<id>/auditoria/"), "ruta /<id>/auditoria/ en <code>");
  assert.ok(existe("src/pages/[project]/auditoria.astro"));
});

test("c9 · pedir revisión: comentario de tipo «Revisión» que solo crean y resuelven los editores; en software, PR y CODEOWNERS", () => {
  const s = seccion(/revisi[oó]n/i);
  assert.match(s, /«Revisión»/);
  assert.match(s, /editor/i);
  assert.match(s, /resuelv|resolver/i);
  assert.match(s, /CODEOWNERS/);
  assert.match(s, /\bPR\b|pull request/i);
  assert.match(leer("src/lib/comentarios.ts"), /etiqueta: "Revisión"/, "la etiqueta real del tipo");
});

test("c10 · acceso de editores: /admin/, por proyecto o por disciplina, y ADMIN_USERS para los administradores", () => {
  const c = cuerpo();
  assert.match(c, /<a\b[^>]*href="\/admin\/"/, "enlace a /admin/");
  const s = seccion(/editor|acceso/i);
  assert.match(s, /proyecto/i);
  assert.match(s, /disciplina/i);
  assert.match(s, /usuario de GitHub|login/i);
  assert.ok(codigos().includes("ADMIN_USERS"));
  assert.match(leer("lib/roles-core.mjs"), /ADMIN_USERS/);
});

test("c11 · Notion: comandos reales de tools/importar-notion.mjs, hacia openwiki/importado o a un .zip para «Importar»", () => {
  const lineas = lineasDe("tools/importar-notion.mjs");
  assert.ok(lineas.length >= 2, "dos comandos: a Markdown y a .zip");
  assert.ok(lineas.every((l) => /^node tools\/importar-notion\.mjs --(pagina|db) \S+/.test(l.trim())), lineas.join(" | "));
  assert.ok(lineas.some((l) => /--salida openwiki\/importado\b/.test(l)), "--salida openwiki/importado");
  assert.ok(lineas.some((l) => /--zip \S+\.zip\b/.test(l)), "--zip <archivo>.zip");
  const h = ayuda("tools/importar-notion.mjs");
  for (const f of flagsDe(lineas)) assert.match(h, new RegExp(`(^|\\s)${f}(\\s|$)`, "m"), `${f} existe en tools/importar-notion.mjs --help`);
  const s = seccion(/Notion/);
  assert.match(s, /«Importar»/);
  assert.match(s, /sin-auditar/);
});

test("c11 · Notion: NOTION_TOKEN va en el entorno y nunca en los argumentos ni escrito en la página", () => {
  const s = seccion(/Notion/);
  assert.match(s, /NOTION_TOKEN/);
  assert.match(s, /entorno/i);
  assert.match(s, /nunca|no (lo )?(pases|escribas|pongas)/i);
  const todo = bloquesPre().join("\n");
  assert.doesNotMatch(todo, /--token\b|-t\s/, "ningún comando pasa el token como argumento");
  assert.doesNotMatch(cuerpo(), /\b(secret|ntn)_[A-Za-z0-9]{4,}|gh[pousr]_[A-Za-z0-9]{4,}|github_pat_/, "sin tokens de ejemplo con forma real");
  assert.doesNotMatch(todo, /NOTION_TOKEN=\S*[A-Za-z0-9]{8,}/, "sin un valor de token de ejemplo");
});

// ---------- 3. Lo que cuenta existe ----------

test("c12 · toda ruta del repo citada en <code> existe (en el portal o en el kit que se copia al repo del proyecto)", () => {
  const rutas = [...new Set(codigos().filter((c) => /^(tools|plantillas|lib|src|migrations|worker|\.claude|\.github)\/[\w./\[\]-]+$/.test(c)))];
  assert.ok(rutas.length >= 1, `la página cita rutas reales: ${JSON.stringify(rutas)}`);
  for (const r of rutas) {
    const limpia = r.replace(/\/$/, "");
    assert.ok(existe(limpia) || existe(`plantillas/kit/${limpia}`), `no existe ${r}`);
  }
});

test("c12 · los enlaces internos apuntan a páginas que existen y no hay enlaces http:// ni javascript:", () => {
  const hrefs = [...cuerpo().matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 2);
  const internas = new Set(["/", "/acerca/", "/admin/", "/admin/proyectos/", "/auth/dispositivos"]);
  for (const h of hrefs) {
    if (h.startsWith("#")) continue;
    if (h.startsWith("https://")) continue;
    assert.ok(internas.has(h), `enlace no esperado: ${h}`);
  }
  for (const m of cuerpo().matchAll(/<a\b[^>]*\bhref="https:\/\/[^"]*"[^>]*>/g)) {
    assert.match(m[0], /rel="[^"]*noopener[^"]*"/, `los enlaces externos llevan rel="noopener": ${m[0]}`);
  }
});

test("c13 · español llano: frases cortas y sin lenguaje de venta", () => {
  const visibles = sinEtiquetas(cuerpo().replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, " x "));
  assert.doesNotMatch(visibles, /\b(potente|robust[oa]|sin fricción|fácilmente|simplemente|de forma sencilla|increíble|revolucion|optimiza|maximiza|impulsa|experiencia fluida|a continuación)\b/i);
  const frases = visibles.split(/(?<=[.:;?!])\s+/).filter((f) => f.trim());
  const largas = frases.filter((f) => f.split(/\s+/).length > 40);
  assert.deepEqual(largas, [], "ninguna frase pasa de 40 palabras");
  assert.ok(visibles.split(/\s+/).length <= 1100, "la guía se lee de una sentada (1100 palabras como mucho, sin contar el código)");
});

// ---------- 4. Enlaces desde /acerca/ y /admin/ ----------

test("c14 · /acerca/ enlaza la guía con un enlace discreto y sin bloques nuevos", () => {
  const s = leer(ACERCA);
  const enlaces = [...s.matchAll(/<a\b[^>]*href="\/guia\/agregar-proyecto\/"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(enlaces.length, 1, "un solo enlace a la guía");
  assert.doesNotMatch(enlaces[0][0], /class="[^"]*\bbtn\b/, "enlace de texto, no botón");
  assert.match(sinEtiquetas(enlaces[0][1]), /agregar un proyecto/i);
  assert.equal((s.match(/<ol\b/g) ?? []).length, 2, "siguen siendo dos listas");
  assert.equal((s.match(/<section\b/g) ?? []).length, 1, "sin secciones nuevas");
  assert.equal((s.match(/<h2\b/g) ?? []).length, 1, "sin títulos nuevos");
  assert.equal((s.match(/<h3\b/g) ?? []).length, 2);
  assert.doesNotMatch(s, /<script\b|is:inline/);
});

test("c15 · /admin/ y /admin/proyectos/ conservan su único enlace a la guía, dentro de la navegación que ya existe", () => {
  for (const f of ["src/pages/admin/index.astro", "src/pages/admin/proyectos.astro"]) {
    const s = leer(f);
    assert.equal(s.split(`href="${HREF_GUIA}"`).length - 1, 1, `${f}: un enlace a la guía`);
    const nav = s.match(/<nav\b[^>]*class="admin-nav"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.ok(nav.includes(`href="${HREF_GUIA}"`), `${f}: el enlace está en .admin-nav`);
  }
});

test("c15 · el enlace de /admin/ no queda roto: la página a la que apunta existe", () => {
  assert.ok(leer("src/pages/admin/index.astro").includes(`href="${HREF_GUIA}"`));
  assert.ok(existe(GUIA), `/admin/ enlaza ${HREF_GUIA} y falta ${GUIA}`);
});
