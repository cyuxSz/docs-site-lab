// Ola 5 · Validación de la wiki y «Revisar» cuando cambia el código: tools/validar-wiki.mjs, tools/revision-citas.mjs,
// tools/fetch.mjs con repos git de verdad y wiki_claims.py del kit (se salta sin Python).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hashLineas, leerRegistro, lineasDeBytes, revisarPagina } from "../tools/revision-citas.mjs";
import { splitFrontmatter } from "../tools/frontmatter.mjs";
import { citasWiki, validarWiki } from "../tools/validar-wiki.mjs";
import { avisoRevision, revisionSoftware } from "../src/lib/auditoria.ts";
import { textoEstadoWiki } from "../src/lib/admin-wiki.ts";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (p) => readFileSync(join(RAIZ, p), "utf8");
const PY = ["python3", "python"].find((b) => spawnSync(b, ["--version"]).status === 0);
let T;
before(() => { T = mkdtempSync(join(tmpdir(), "ola5-citas-")); });
after(() => {
  try { unlinkSync(join(T, "sitio", "node_modules")); } catch {}
  rmSync(T, { recursive: true, force: true });
});
function escribir(dir, archivos) {
  for (const [rel, c] of Object.entries(archivos)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), c);
  }
  return dir;
}

// ---------- validación antes de proponer ----------

const PAG = "openwiki/packages/a.md";
const BIEN = "---\ntitle: A\ntype: page\n---\n# A\n\nVer [b](b.md).\n\n- Vale 1 [`x.py:1`](../../src/x.py#L1)\n";
const validar = (md, original = BIEN) =>
  validarWiki({ md, original, pagina: PAG, existe: (p) => [PAG, "openwiki/packages/b.md", "openwiki/índice raro.md"].includes(p), leerLineas: async (r) => ({ "src/x.py": ["x = 1", "y = 2", ""], "src/grande.py": undefined })[r] ?? (r === "src/grande.py" ? undefined : null) });
const errores = async (md, original) => (await validar(md, original)).errores.map((e) => `${e.linea}: ${e.mensaje}`);

test("validar: una página correcta no da nada; editar una línea con cita solo avisa", async () => {
  assert.deepEqual(await validar(BIEN), { errores: [], avisos: [] });
  const r = await validar(BIEN.replace("Vale 1", "Vale uno"));
  assert.deepEqual(r.errores, []);
  assert.match(r.avisos[0].mensaje, /Editaste una línea que cita src\/x\.py \(línea 1\)/);
});

test("validar: citas nuevas rotas, con el motivo y cómo arreglarlo", async () => {
  const con = (cita) => `${BIEN}- Otra ${cita}\n`;
  for (const [cita, re] of [
    ["[`no.py:1`](../../src/no.py#L1)", /ese archivo no existe\. Corrige/],
    ["[`x.py:9`](../../src/x.py#L9)", /tiene 3 líneas/],
    ["[`x.py`](../../src/x.py#L2-L1)", /al revés/],
    ["[`x.py`](../../src/x.py#L0)", /en cero/],
    ["[`x`](../../../fuera.py#L1)", /fuera del repositorio/],
  ]) {
    const e = await errores(con(cita));
    assert.equal(e.length, 1, cita);
    assert.match(e[0], re);
    assert.match(e[0], /^10: /, "dice la línea");
    assert.deepEqual(await errores(con(cita), con(cita)), [], "lo que ya estaba roto no impide corregir otra cosa");
  }
  assert.deepEqual(await errores(con("[`x.py:2-3`](../../src/x.py#L2-L3)")), []);
  assert.match((await validar(con("[`g`](../../src/grande.py#L1)"))).avisos[0].mensaje, /No se pudo comprobar/);
  assert.deepEqual(await errores(`${BIEN}\nEjemplo \`[a](../../src/no.py#L1)\`\n\n\`\`\`\n[a](no.md) [b](../../src/no.py#L1)\n\`\`\`\n`), [], "el código no cuenta");
});

test("validar: enlaces a páginas que no existen, distinguiendo mayúsculas; los demás enlaces no cuentan", async () => {
  for (const mal of ["[x](no.md)", "[x](B.md)", "[x](../packages/no.md#a)", '[x](no.md "título")', "[x](<no hay.md>)", "\n\n[ref]: no.md"]) {
    const e = await errores(`${BIEN}\n${mal}\n`);
    assert.equal(e.length, 1, mal);
    assert.match(e[0], /no lleva a ninguna página .*Corrige la ruta o quita el enlace/);
  }
  assert.deepEqual(await errores(`${BIEN}\n[a](b.md#x) [b](../%C3%ADndice%20raro.md) [c](https://x.y/no.md) [d](/no.md) [e](../../README.md) [f](carpeta/) [g](#h) \`[h](no.md)\`\n`), []);
});

test("validar: casos trampa del encabezado", async () => {
  const con = (cab) => `---\n${cab}\n---\n# A\n`;
  for (const [md, re] of [
    ["---\ntitle: A\n\n# A\n", /no se cierra/],
    [con("title: A\ntexto suelto"), /^3: «texto suelto» no es un campo/],
    [con("title:A"), /con un espacio/],
    [con("title: A\ntitle: B"), /repetido/],
    [con('title: "A'), /comillas/],
    [con("title: A\nestado: Auditada"), /no es válido\. Usa sin-auditar/],
    [con("  sangrado: 1\ntitle: A"), /no pertenece/],
  ]) {
    const e = await errores(md);
    assert.equal(e.length, 1, md);
    assert.match(e[0], re);
  }
  for (const bien of [con('title: "A: \\"b\\"" # nota\ntags:\n  - a\n- b\n# comentario\nestado: "auditada"'), con("title: 'L''eau'"), "---\n\nTexto entre rayas\n\n---\n", "\ufeff---\r\ntitle: A\r\n---\r\n# A\r\n", "# Sin encabezado\n"]) assert.deepEqual(await errores(bien), [], bien);
  assert.match((await validar("# Sin encabezado\n")).avisos[0].mensaje, /no tiene encabezado/);
  assert.match((await errores(`${BIEN}\n\`\`\`py\nx\n`))[0], /bloque de código no se cierra/);
});

test("validar: una página de 200 KB hecha para atascar el analizador se comprueba en un momento", async () => {
  const MAX = 200 * 1024;
  const lleno = (s, cola = "") => s.repeat(Math.floor((MAX - cola.length) / s.length)) + cola;
  const blancos = " ".repeat(MAX / 2);
  const casos = {
    "comillas sueltas": lleno("`a"),
    corchetes: lleno("["),
    "enlaces sin cerrar": lleno("](a"),
    "enlaces sin cerrar y blancos": lleno("](a", blancos),
    "enlaces <> y blancos": lleno("](<a>x", blancos),
    "títulos sin cerrar": lleno(`](a "](b '`),
    "citas sin cerrar": lleno("[](a"),
    "citas sin cerrar y un número enorme": lleno("[](a", `#L${"1".repeat(MAX / 2)}`),
    "citas en una línea": lleno("[](a#L1)"),
    "código y citas en una línea": lleno("`x`[](a#L1)"),
    "código y enlaces en una línea": lleno("`x`[](a.md)"),
    "blancos en el estado": `---\nestado: a${" ".repeat(MAX - 40)}b\n---\n`,
  };
  for (const [caso, md] of Object.entries(casos)) {
    for (const original of [BIEN, md]) {
      const t = performance.now();
      await validar(md, original);
      const ms = performance.now() - t;
      assert.ok(ms < 5000, `${caso}: ${Math.round(ms)} ms`);
    }
  }
});

test("validar: enlaces y citas raros se leen igual que con una expresión regular", async () => {
  const citas = (md) => citasWiki(md, PAG).map((c) => [c.destino, c.inicio, c.fin, c.texto]);
  assert.deepEqual(citas("- a [b [c](x#L1) d [e](y#L2-L3)"), [["x", 1, 1, "a b [c d e"], ["y", 2, 3, "a b [c d e"]]);
  assert.deepEqual(citas("[a](x#L1 [b](#L2) [c](x#M1) [d] (x#L1) [e](x#L) []( x#L1) [](z#L4)"), [["z", 4, 4, "[a](x#L1 [b](#L2) [c](x#M1) [d] (x#L1) [e](x#L) []( x#L1)"]]);
  assert.deepEqual(citas("`a` [b `c](x#L1)` [d](y#L2)"), [["x", 1, 1, "`a` b `c` d"], ["y", 2, 2, "`a` b `c` d"]]);
  const rotos = async (md) => (await errores(`${BIEN}${md}\n`)).map((e) => /enlace a «(.*?)»/.exec(e)[1]);
  assert.deepEqual(await rotos("[a](no.md [b](no2.md 'x') [c]( <no 3.md> \"t\" ) [d](<no4.md) [e](no5.md x) [f](no6.md\"x\")"), ["no2.md", "no 3.md", "<no4.md"]);
});

// ---------- hash y comparación ----------

test("hash: misma normalización que Python (espacios al final, CRLF, Unicode) y nada más", () => {
  const h = hashLineas(["a", "b"]);
  assert.equal(h, hashLineas(["a  \t", "b\u00a0\u2003"]));
  assert.notEqual(h, hashLineas([" a", "b"]));
  assert.notEqual(h, hashLineas(["a\ufeff", "b"]), "Python no quita U+FEFF");
  assert.deepEqual(lineasDeBytes(Buffer.from("a\r\nb\rc\n")), ["a", "b", "c", ""]);
  assert.equal(lineasDeBytes(Buffer.from([0xff, 0x00])), null);
});

const cita = (lineas, a, b, extra = {}) => ({ page: PAG, statement: "Vale x:1", evidence: { path: "src/x.py", lines: [a, b], sha256: hashLineas(lineas.slice(a - 1, b)) }, ...extra });
const MD1 = "- Vale [`x:1`](../../src/x.py#L1-L2)\n";
const revisar = (registro, actual, md = MD1) => revisarPagina({ md, pagina: PAG, registro, leer: () => actual });

test("revisar una página: igual, cambiada, movida, corta, borrada, ilegible, sin registrar y sin claims.json", () => {
  const v1 = ["a", "b", "c"];
  const reg = [cita(v1, 1, 2)];
  assert.deepEqual(revisar(reg, v1), { cambiadas: [], sinComprobar: 0 });
  assert.deepEqual(revisar(reg, ["a  ", "b\t"]), { cambiadas: [], sinComprobar: 0 }, "solo espacios al final");
  assert.equal(revisar(reg, ["a", "B"]).cambiadas[0].motivo, "el código cambió");
  assert.equal(revisar(reg, ["z", "a", "b"]).cambiadas[0].motivo, "el código se movió a las líneas 2-3");
  assert.equal(revisar(reg, ["z", "a", "b", "a", "b"]).cambiadas[0].motivo, "el código cambió", "dos sitios posibles: no se afirma cuál");
  assert.match(revisar(reg, ["a"]).cambiadas[0].motivo, /tiene 1 línea$/);
  assert.equal(revisarPagina({ md: "- Vale [`x:3`](../src/x.py#L3-L4)", pagina: "openwiki/a.md", registro: [{ page: "openwiki/a.md", statement: "Vale `x:3`", evidence: { path: "src/x.py", lines: [3, 4], sha256: hashLineas(["a", "b"]) } }], leer: () => ["a", "b"] }).cambiadas[0].motivo, "el código se movió a las líneas 1-2", "archivo más corto, bloque intacto");
  assert.match(revisar(reg, null).cambiadas[0].motivo, /ya no existe/);
  assert.deepEqual(revisar(reg, undefined), { cambiadas: [], sinComprobar: 1 });
  assert.deepEqual(revisar([], v1), { cambiadas: [], sinComprobar: 1 });
  assert.deepEqual(revisar(null, v1), { cambiadas: [], sinComprobar: 1 });
  assert.deepEqual(revisar(null, v1, "Sin citas\n"), { cambiadas: [], sinComprobar: 0 });
  // La línea se editó en la wiki: se sigue comparando con el código registrado.
  assert.equal(revisar(reg, ["a", "B"], MD1.replace("Vale", "Ahora vale")).cambiadas.length, 1);
  // Una cita que la página ya no tiene no cuenta.
  assert.deepEqual(revisar(reg, ["otra"], "Nada\n"), { cambiadas: [], sinComprobar: 0 });
});

test("registro mal formado: no tumba nada y cuenta como no comprobado", () => {
  for (const mal of [null, "", "{", "[]", '{"claims":3}', "null"]) assert.equal(leerRegistro(mal), null, String(mal));
  assert.deepEqual(leerRegistro('{"claims":[null,{},{"page":"a","evidence":{"path":"x","lines":["1",2],"sha256":"z"}}]}'), []);
});

test("textos: «Revisar: 2 citas cambiaron», sin comprobar, y nunca «al día»", () => {
  const c = { archivo: "x", inicio: 1, fin: 1, texto: "", motivo: "" };
  assert.equal(avisoRevision({ cambiadas: [c, c], sinComprobar: 3 }).texto, "Revisar: 2 citas cambiaron");
  assert.equal(avisoRevision({ cambiadas: [c], sinComprobar: 0 }).texto, "Revisar: 1 cita cambió");
  assert.equal(avisoRevision({ cambiadas: [], sinComprobar: 1 }).texto, "No se pudo comprobar: 1 cita");
  for (const nada of [undefined, null, {}, { cambiadas: [], sinComprobar: 0 }]) assert.equal(avisoRevision(nada), null);
  assert.equal(revisionSoftware({ pageList: [] }).comprobado, false, "sin dato no se da por comprobado");
  for (const f of ["src/lib/auditoria.ts", "src/pages/[project]/auditoria.astro", "src/pages/[project]/[...slug].astro"]) assert.doesNotMatch(leer(f).replace(/\/\/.*$/gm, ""), /al día/i, f);
  assert.match(textoEstadoWiki({ activa: false, faltan: ["GITHUB_APP_ID"], problema: "" }), /Apagada\. Falta configurar en Cloudflare: GITHUB_APP_ID\./);
  assert.match(textoEstadoWiki(null), /No se pudo comprobar/);
});

// ---------- construcción con repos de verdad ----------

const git = (dir, ...a) => execFileSync("git", ["-C", dir, "-c", "user.name=P", "-c", "user.email=p@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
function repo(nombre, archivos) {
  const dir = join(T, "repos", nombre);
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "--quiet", "-b", "main", dir]);
  escribir(dir, archivos);
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", "inicio");
  return dir;
}

test("build: la revisión sale por página; sin claims.json o con uno roto el proyecto se publica y dice que no se comprobó", () => {
  const sitio = join(T, "sitio");
  mkdirSync(sitio, { recursive: true });
  cpSync(join(RAIZ, "tools"), join(sitio, "tools"), { recursive: true });
  symlinkSync(join(RAIZ, "node_modules"), join(sitio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(sitio, "package.json"), '{"type":"module"}');
  const codigo = ["a", "b", "c", ""];
  const registro = JSON.stringify({ claims: [cita(codigo, 1, 2), { ...cita(codigo, 3, 3), statement: "Tres x:3" }] });
  const wiki = { [PAG]: `# A\n\n${MD1}- Tres [\`x:3\`](../../src/x.py#L3)\n`, "openwiki/index.md": "# Inicio\n" };
  const repos = {
    bien: repo("bien", { ...wiki, "src/x.py": "a\r\nb  \r\nc\r\n", "openwiki/.claims/claims.json": registro }),
    cambia: repo("cambia", { ...wiki, "src/x.py": "a\nB\nc\n", "openwiki/.claims/claims.json": registro }),
    sin: repo("sin", { ...wiki, "src/x.py": "a\nb\nc\n" }),
    roto: repo("roto", { ...wiki, "src/x.py": "a\nb\nc\n", "openwiki/.claims/claims.json": "{" }),
  };
  writeFileSync(join(sitio, "projects.json"), JSON.stringify(Object.keys(repos).map((id) => ({ id, name: id, summary: id, repo: `l/${id}`, branch: "main" }))));
  const env = { ...process.env, DOCS_LOCAL_REPOS: Object.entries(repos).map(([k, d]) => `${k}=${d}`).join(","), DOCS_STRICT: "1" };
  for (const k of ["DOCS_GITHUB_TOKEN", "DOCS_SOLO_PROYECTO"]) delete env[k];
  const r = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const datos = (id) => JSON.parse(readFileSync(join(sitio, ".content", "data", `${id}.json`), "utf8"));
  const rev = (id) => datos(id).pageList.find((p) => p.path === "packages/a.md").revision;
  assert.deepEqual(rev("bien"), { cambiadas: [], sinComprobar: 0 });
  assert.deepEqual(rev("cambia"), { cambiadas: [{ archivo: "src/x.py", inicio: 1, fin: 2, texto: "Vale `x:1`", motivo: "el código cambió" }], sinComprobar: 0 });
  assert.deepEqual([rev("sin"), rev("roto")], [{ cambiadas: [], sinComprobar: 2 }, { cambiadas: [], sinComprobar: 2 }]);
  assert.deepEqual(Object.keys(repos).map((id) => datos(id).citasRegistradas), [true, true, false, false]);
  const aud = revisionSoftware(datos("cambia"));
  assert.deepEqual(aud.cambios, [{ titulo: "A", href: "/cambia/packages/a/", texto: "Revisar: 1 cita cambió" }]);
  assert.match(r.stderr, /sin: falta openwiki\/\.claims\/claims\.json/);
});

test("registro público: en GitHub Actions el build no escribe rutas, textos ni errores de los repos, ni proyectos que solo están en D1", async () => {
  const sitio = join(T, "sitio-ci");
  mkdirSync(sitio, { recursive: true });
  cpSync(join(RAIZ, "tools"), join(sitio, "tools"), { recursive: true });
  symlinkSync(join(RAIZ, "node_modules"), join(sitio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(sitio, "package.json"), '{"type":"module"}');
  // Todo lo que no debe salir lleva «reservad».
  const codigo = ["a", "b", "c", ""];
  const pagina = "openwiki/packages/reservada.md";
  const wiki = {
    [pagina]: `---\ntitle: A\nestado: reservado\n---\n# A\n\n## Bloque reservado\n\n${MD1}\n![](reservada.png)\n![x](../../../reservada.png)\n`,
    "openwiki/rutas.md": "# Rutas\n\n## Reservada\n\n1. [Reservado](packages/reservado-falta.md)\n",
    "openwiki/index.md": "# Inicio\n",
    "src/x.py": "a\nB\nc\n",
    "openwiki/.claims/claims.json": JSON.stringify({ claims: [{ ...cita(codigo, 1, 2), page: pagina }] }),
  };
  repo("fijo.git", wiki);
  repo("reservado-uno.git", wiki);
  repo("reservado-roto.git", { ...wiki, "openwiki/.graph/ros.json": "reservado: esto no es JSON" });
  repo("reservado-vacio.git", { "README.md": "x\n" });
  const fila = (id, repoDe, rama = "main") => ({ id, nombre: id, resumen: "Reservado", repo: repoDe, rama, kind: "generico", tagline: "x", theme_accent: "#112233", theme_deep: "#223344", theme_warm: "#334455", disciplinas: repoDe ? "{}" : JSON.stringify({ electronica: { plantilla: "electronica", editores: [] } }), editores_docs: "[]", estado: "activo" });
  const filas = [fila("reservado-uno", "l/reservado-uno"), fila("reservado-roto", "l/reservado-roto"), fila("reservado-vacio", "l/reservado-vacio"), fila("reservado-no-esta", "l/reservado-no-esta"), fila("reservado-rama", "l/reservado-uno", "reservada"), fila("reservado-hw", "")];
  const registro = (lista) => writeFileSync(join(sitio, ".registro-d1.json"), JSON.stringify([{ results: lista, success: true }]));
  registro(filas);
  writeFileSync(join(sitio, "projects.json"), JSON.stringify([{ id: "fijo", name: "Fijo", summary: "x", repo: "l/fijo", branch: "main" }]));
  // Sin red: git cambia github.com por los repos de aquí.
  const env = { ...process.env, GITHUB_ACTIONS: "true", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: `url.${pathToFileURL(join(T, "repos")).href}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/l/", GIT_CONFIG_KEY_1: "protocol.file.allow", GIT_CONFIG_VALUE_1: "always" };
  for (const k of ["DOCS_GITHUB_TOKEN", "DOCS_SOLO_PROYECTO", "DOCS_LOCAL_REPOS", "DOCS_STRICT"]) delete env[k];
  const correr = (extra = {}) => {
    const r = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env: { ...env, ...extra }, encoding: "utf8" });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const r = correr();
  assert.equal(r.status, 0, r.out);
  const { projects } = JSON.parse(readFileSync(join(sitio, ".content", "projects.json"), "utf8"));
  assert.deepEqual(projects.map((p) => p.causa ?? p.pages), [3, 3, "datos", "vacio", "desconocido", "rama", 0], "los datos del sitio salen completos");
  assert.doesNotMatch(r.out, /reservad/i);
  assert.match(r.out, /✓ fijo: 3 páginas/, "lo que ya está en projects.json conserva su nombre");
  assert.match(r.out, /✓ proyecto 2 de D1: 3 páginas/);
  assert.match(r.out, /✗ proyecto 3 de D1 \(datos\)\n/);
  assert.match(r.out, /○ proyecto 4 de D1: sin openwiki/);
  assert.match(r.out, /✓ proyecto 7 de D1: solo hardware/);
  for (const quien of ["fijo", "proyecto 2 de D1"]) assert.match(r.out, new RegExp(`⚠ ${quien}: [2-9] avisos sin detallar, porque este registro es público`));
  // Refrescar un solo proyecto y podar otro que ya no está en el registro.
  registro(filas.slice(0, 1));
  const solo = correr({ DOCS_SOLO_PROYECTO: "fijo" });
  assert.equal(solo.status, 0, solo.out);
  assert.doesNotMatch(solo.out, /reservad/i);
  assert.match(solo.out, /↺ proyecto 2 de D1: desde caché/);
  assert.match(solo.out, /− un proyecto: fuera del registro, se quita de \.content\/data\//);
  // Fuera de Actions se ve todo, que es donde se arregla.
  assert.match(correr({ GITHUB_ACTIONS: "" }).out, /⚠ reservado-uno: openwiki\/packages\/reservada\.md: 1 cita cambió/);
});

test("registro público: en GitHub Actions Astro no escribe la ruta de cada página", async () => {
  const antes = process.env.GITHUB_ACTIONS;
  try {
    process.env.GITHUB_ACTIONS = "true";
    assert.equal((await import("../astro.config.mjs?registro=ci")).default.logger.config.level, "error");
    process.env.GITHUB_ACTIONS = "";
    assert.equal((await import("../astro.config.mjs?registro=local")).default.logger, undefined);
  } finally {
    if (antes === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = antes;
  }
});

// ---------- wiki_claims.py ----------

function kit(nombre, archivos) {
  const dir = escribir(join(T, "kit", nombre), archivos);
  mkdirSync(join(dir, "tools"), { recursive: true });
  cpSync(join(RAIZ, "plantillas/kit/tools/wiki_claims.py"), join(dir, "tools/wiki_claims.py"));
  const correr = (...a) => {
    const r = spawnSync(PY, ["tools/wiki_claims.py", ...a], { cwd: dir, encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  return { dir, correr };
}

test("wiki_claims.py: editar una línea con cita avisa (NUEVA) y no falla; una cita rota sí", (t) => {
  if (!PY) return t.skip("sin Python");
  const md = "---\ntitle: A\n---\n\n- Vale 1 [`x.py:1`](../src/x.py#L1)\n";
  const { dir, correr } = kit("editar", { "openwiki/a.md": md, "src/x.py": "x = 1\n" });
  assert.match(correr("check").out, /SIN_REGISTRO/);
  assert.equal(correr("check").status, 1, "sin claims.json no hay nada con qué comparar");
  assert.equal(correr("stamp").status, 0);
  escribir(dir, { "openwiki/a.md": md.replace("Vale 1", "Vale uno") });
  const r = correr("check");
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /NUEVA .*a\.md:5/);
  assert.doesNotMatch(r.out, /siguen respaldadas/);
  // Editar la frase no esconde que el código cambió.
  escribir(dir, { "src/x.py": "x = 2\n" });
  assert.equal(correr("check").status, 1);
  assert.match(correr("check").out, /CAMBIADA/);
  assert.equal(correr("stamp").status, 1, "editar la frase no confirma el código nuevo");
  assert.equal(correr("stamp", "--revisado").status, 0);
  escribir(dir, { "openwiki/a.md": `${md}- Rota [\`no.py:1\`](../src/no.py#L1)\n` });
  assert.equal(correr("check").status, 1);
  escribir(dir, { "openwiki/.claims/claims.json": "{" });
  const roto = correr("check");
  assert.ok(roto.status === 1 && /no es un JSON válido/.test(roto.out) && !/Traceback/.test(roto.out), roto.out);
});

test("validar y wiki_claims.py: comillas de varias líneas, código en línea con ``` y enlaces sin cerrar", async (t) => {
  const cab = '---\ntitle: A\ndescription: "Primera línea\n  segunda \\\"línea\\\"\n\n  tercera" # nota\n---\n';
  const bien = `${cab}\n\`\`\`hola\`\`\`\n\n[x](a.md)\n`;
  const probar = (md) => validarWiki({ md, original: "---\ntitle: A\n---\n", pagina: "openwiki/a.md", existe: (p) => p === "openwiki/a.md", leerLineas: async () => null });
  assert.deepEqual((await probar(bien)).errores, []);
  const mal = bien.replace('tercera"', "tercera");
  assert.match((await probar(mal)).errores[0].mensaje, /comillas de «description»/);
  assert.equal((await probar(bien.replace("a.md", "no.md"))).errores.length, 1, "la línea con ``` no esconde lo que sigue");
  const campos = splitFrontmatter('---\ntitle: "A"\nd: "uno\n  dos"\ne: \'it\'\'s\n\n  tres\'\nestado: auditada\n---\n').fields;
  assert.deepEqual(campos, { title: "A", d: "uno dos", e: "it''s tres", estado: "auditada" }, "el portal publica el valor entero");
  if (!PY) return t.skip("sin Python");
  const { dir, correr } = kit("comillas", { "openwiki/a.md": bien });
  assert.equal(correr("check").status, 0, correr("check").out);
  escribir(dir, { "openwiki/a.md": mal });
  assert.match(correr("check").out, /comillas de «description»/);
  escribir(dir, { "openwiki/a.md": `${bien}\n${"](a".repeat(60_000)}\n\n[y](<no hay.md> "t") [z](no.md 't') [w](a.md)\n` });
  const antes = Date.now();
  const r = correr("check");
  assert.ok(Date.now() - antes < 8000, "no se repite el recorrido");
  assert.deepEqual([...r.out.matchAll(/ENLACE\s+\S+\s+(.+) no existe/g)].map((m) => m[1]), ["no hay.md", "no.md"]);
});

test("wiki_claims.py: encabezado y enlaces rotos fallan con su línea y cómo arreglarlo; las trampas válidas no", (t) => {
  if (!PY) return t.skip("sin Python");
  const { dir, correr } = kit("paginas", {
    "openwiki/mal.md": "---\ntitle: A\ntexto suelto\n---\n\n[x](no.md) [y](BIEN.md)\n",
    "openwiki/abierto.md": "---\ntitle: A\n\n# A\n",
    "openwiki/bien.md": '---\ntitle: "A: b" # nota\ntags:\n  - a\n---\n\n[a](otra%20p%C3%A1gina.md#x) [b](https://x.y/no.md) [c](/no.md) [d](../README.md) [e](carpeta/) `[f](no.md)`\n\n```\n[g](no.md)\n```\n',
    "openwiki/otra página.md": "---\n\nEntre rayas\n\n---\n",
    "openwiki/sin.md": "# Sin encabezado\n",
  });
  const r = correr("check");
  assert.equal(r.status, 1);
  assert.match(r.out, /ENCABEZADO openwiki\/mal\.md:3 .*campo: valor/);
  assert.match(r.out, /ENCABEZADO openwiki\/abierto\.md:1 .*no se cierra/);
  assert.match(r.out, /ENLACE +openwiki\/mal\.md:6 +no\.md no existe .*corrige la ruta/);
  assert.match(r.out, /ENLACE +openwiki\/mal\.md:6 +BIEN\.md no existe/, "distingue mayúsculas como GitHub");
  assert.doesNotMatch(r.out, /bien\.md:|otra página\.md:/);
  assert.match(r.out, /4 problema\(s\)/);
  for (const f of ["mal.md", "abierto.md"]) rmSync(join(dir, "openwiki", f));
  assert.equal(correr("check").status, 0, "una página sin encabezado solo avisa");
});

test("JavaScript y Python leen las mismas citas, los mismos textos y los mismos hashes", (t) => {
  if (!PY) return t.skip("sin Python");
  const md = [
    "# A", "", "1. Vale  \t`x` [`x.py:1`](../src/x.py#L1) y [b](../src/x.py#L2-L3)", "| [`c`](../src/x.py#L3) | d |", "* ``[no](../src/x.py#L1)`` [sí](../src/x.py#L2)",
    "~~~", "[no](../src/x.py#L1)", "```", "~~~", "`suelta [e](../src/x.py#L4)", "[f](https://x.y/a#L1)", "",
  ].join("\r\n");
  const codigo = "\ufeffa \u00a0\r\nb\u2003\x1c\rc\ufeff\nñ = 'x'\u0085\n";
  const { dir, correr } = kit("paridad", { "openwiki/a.md": md, "src/x.py": codigo });
  const r = correr("stamp");
  assert.equal(r.status, 0, r.out);
  const { claims } = JSON.parse(readFileSync(join(dir, "openwiki/.claims/claims.json"), "utf8"));
  const lineas = lineasDeBytes(Buffer.from(codigo));
  const mias = citasWiki(md, "openwiki/a.md").map((c) => ({ statement: c.texto, evidence: { path: c.ruta, lines: [c.inicio, c.fin], sha256: hashLineas(lineas.slice(c.inicio - 1, c.fin)) } }));
  assert.deepEqual(mias, claims.map(({ statement, evidence }) => ({ statement, evidence })));
  assert.equal(mias.length, 5);
});

// ---------- workflow diario ----------

// El bash de Git: en Windows, `bash` a secas puede ser el de WSL.
function bash() {
  if (process.platform !== "win32") return "bash";
  return join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe");
}

test("workflow: con credenciales simuladas, la construcción diaria no despliega sin secretos ni pide un proyecto", () => {
  const y = leer(".github/workflows/deploy-cloudflare.yml").replace(/\r\n/g, "\n");
  assert.match(y, /\n {2}schedule:\n {4}- cron: "\d+ \d+ \* \* \*"/);
  const pasos = y.slice(y.indexOf("\n    steps:\n")).split(/\n {6}- /).slice(1).map((texto) => ({ texto, nombre: /^name: (.*)/.exec(texto)?.[1], si: /\n {8}if: (.*)/.exec(texto)?.[1] }));
  const comprobar = pasos.find((p) => /\n {8}id: cf\n/.test(p.texto));
  const guion = comprobar.texto.split("\n        run: |\n")[1].replace(/^ {10}/gm, "");
  const salida = join(T, "github-output");
  // Corre el paso de verdad y evalúa después el `if` de los demás con lo que dejó en GITHUB_OUTPUT.
  function correr(evento, { cf = "", cuenta = "", docs = "" }) {
    writeFileSync(salida, "");
    const r = spawnSync(bash(), ["-e", "-c", guion], { encoding: "utf8", env: { ...process.env, EVENTO: evento, CF_TOKEN: cf, CF_ACCOUNT: cuenta, DOCS_TOKEN: docs, GITHUB_OUTPUT: salida.replaceAll("\\", "/") } });
    assert.equal(r.status, 0, r.stderr);
    const outputs = Object.fromEntries(readFileSync(salida, "utf8").trim().split("\n").map((l) => l.split("=")));
    const contexto = { steps: { cf: { outputs } }, github: { event_name: evento, ref: "refs/heads/main" } };
    const corre = (p) => !p.si || Boolean(new Function("steps", "github", `return (${p.si});`)(contexto.steps, contexto.github));
    const activos = pasos.filter((p) => p !== comprobar && corre(p));
    return { aviso: /^::warning::/m.test(r.stdout), secretos: r.stdout.includes("secreto-"), cloudflare: activos.filter((p) => p.texto.includes("secrets.CLOUDFLARE_")).map((p) => p.nombre), nombres: activos.map((p) => p.nombre) };
  }
  const todo = { cf: "secreto-cf", cuenta: "secreto-cuenta", docs: "secreto-docs" };
  for (const evento of ["schedule", "push", "workflow_dispatch", "repository_dispatch"]) {
    const completo = correr(evento, todo);
    assert.ok(completo.cloudflare.includes("Deploy") && completo.cloudflare.includes("Migraciones de D1") && !completo.aviso, evento);
    const faltas = [{}, { ...todo, cf: "" }, { ...todo, cuenta: "" }, ...(evento === "schedule" ? [{ ...todo, docs: "" }] : [])];
    for (const f of faltas) {
      const r = correr(evento, f);
      assert.deepEqual([r.cloudflare, r.aviso, r.secretos], [[], true, false], `${evento} ${JSON.stringify(f)}`);
      assert.ok(r.nombres.includes("Build"), "se construye igual");
    }
    assert.equal(completo.nombres.includes("Validar proyecto, sha y remitente"), evento.endsWith("dispatch"), evento);
  }
  assert.ok(correr("push", { ...todo, docs: "" }).cloudflare.includes("Deploy"), "un push no depende de DOCS_GITHUB_TOKEN");
});
