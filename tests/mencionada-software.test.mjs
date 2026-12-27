// «Mencionada en» con las páginas de Software: qué enlaces de la wiki cuentan, cómo llegan del build y cómo se pintan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { JSDOM } from "jsdom";
import { enlacesMencionada } from "../src/lib/hardware-editor.ts";
import { mencionesSoftware } from "../src/lib/hw-enlaces.ts";
import { mencionesDeSoftware } from "../src/lib/menciones-software.ts";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const pagina = (nombre, md, extra = {}) => ({ titulo: `T ${nombre}`, href: `/uuv/${nombre}/`, md, ...extra });

test("cuentan las páginas del proyecto que enlazan a la disciplina, una vez cada una", () => {
  const r = mencionesDeSoftware("uuv", "electronica", [
    pagina("control", "[a](/uuv/electronica/?p=placa#pines) y [b](/uuv/electronica/?p=placa)"),
    pagina("completa", "[a](https://docs.vanttec.workers.dev/uuv/electronica/?p=%70laca)"),
    pagina("mecanica", "[a](/uuv/mecanica/?p=placa)"),
    pagina("ajenas", "[a](/usv/electronica/?p=placa) [b](https://otro.example/uuv/electronica/?p=placa) [c](/uuv/electronica/)"),
    pagina("codigo", "`[a](/uuv/electronica/?p=placa)`\n\n```\n[a](/uuv/electronica/?p=placa)\n```"),
    pagina("rara", "[a](/uuv/electronica/?p=../x) [b](/uuv/electronica/?p=__proto__)"),
    pagina("rutas/armar", "[a](/uuv/electronica/?p=no-se-ve)", { tutorial: { pasos: [{ enlace: { href: "/uuv/electronica/?p=placa" } }, { enlace: { href: "/uuv/control/" } }] } }),
  ]);
  assert.deepEqual(r, { placa: ["control", "completa", "rutas/armar"].map((n) => ({ titulo: `T ${n}`, href: `/uuv/${n}/` })) });
});

test("el navegador descarta lo que no tenga la forma esperada", () => {
  const datos = JSON.stringify({ placa: [{ titulo: "A", href: "/uuv/a/" }, { titulo: "B", href: "javascript:alert(1)" }, { titulo: "C", href: "//otro.example/" }, { titulo: 1, href: "/uuv/b/" }, null] });
  assert.deepEqual(mencionesSoftware(datos, "placa"), [{ titulo: "A", href: "/uuv/a/" }]);
  for (const [texto, slug] of [[datos, "otra"], [datos, "toString"], ["{ no", "placa"], ["null", "placa"], ['{"placa":"x"}', "placa"], [undefined, "placa"]]) assert.deepEqual(mencionesSoftware(texto, slug), []);
});

test("la página las añade a las de hardware, como texto, y quedan aunque falle la consulta", async () => {
  const src = readFileSync(join(RAIZ, "src/scripts/hardware-referencias.ts"), "utf8").replace(/\r\n/g, "\n");
  const [fn] = src.match(/ {2}async function pintarMencionada\([^]*?\n {2}\}\n/);
  const xss = "<img src=x onerror=alert(1)>";
  for (const [json, esperados] of [[{ mencionada: [{ disciplina: "mecanica", slug: "montaje", titulo: "Montaje" }] }, ["/uuv/mecanica/?p=montaje", "/uuv/control/"]], [null, ["/uuv/control/"]], [{ mencionada: [], parcial: true }, []]]) {
    const d = new JSDOM("<div id=r></div><ul id=l></ul><section id=s hidden></section>").window.document;
    const [root, lista, sec] = ["r", "l", "s"].map((i) => d.getElementById(i));
    if (!json?.parcial) root.dataset.hwMencionadaSoftware = JSON.stringify({ placa: [{ titulo: xss, href: "/uuv/control/" }] });
    const pintar = new Function("api", "paginaActual", "proyecto", "root", "listaMencionada", "secMencionada", "estaEditando", "document", "enlacesMencionada", "mencionesSoftware", `${transformSync(fn, { loader: "ts" }).code}\nreturn pintarMencionada;`)(
      async () => ({ json }), () => ({ slug: "placa" }), "uuv", root, lista, sec, () => false, d, enlacesMencionada, mencionesSoftware,
    );
    await pintar("placa");
    assert.deepEqual([...lista.querySelectorAll("a")].map((a) => a.getAttribute("href")), esperados);
    if (json?.parcial) assert.match(lista.textContent, /Faltan páginas por revisar/);
    else assert.equal(lista.querySelector("li:last-child a").textContent, xss);
    assert.equal(sec.hidden, false);
  }
});

test("fetch: el enlace a una página de hardware del proyecto se queda en el portal; los demás siguen yendo al repo", () => {
  const T = mkdtempSync(join(tmpdir(), "mencionada-software-"));
  try {
    const [sitio, repo] = [join(T, "sitio"), join(T, "repo")];
    mkdirSync(join(repo, "openwiki"), { recursive: true });
    mkdirSync(sitio);
    cpSync(join(RAIZ, "tools"), join(sitio, "tools"), { recursive: true });
    symlinkSync(join(RAIZ, "node_modules"), join(sitio, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(sitio, "package.json"), '{"type":"module","private":true}');
    writeFileSync(join(sitio, "projects.json"), JSON.stringify([{ id: "u", name: "U", summary: "U", repo: "local/u", branch: "main", disciplinas: { electronica: { plantilla: "electronica", editores: [] } } }]));
    writeFileSync(join(repo, "openwiki", "index.md"), "# U\n\n[placa](/u/electronica/?p=placa#pines) [área](/u/electronica/) [otra](/u/quimica/?p=x) [src](/u/electronica/main.c)\n");
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=P", "-c", "user.email=p@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
    git("init", "--quiet", "-b", "main");
    git("add", "-A");
    git("commit", "--quiet", "-m", "inicio");
    const env = { ...process.env, DOCS_LOCAL_REPOS: `u=${repo}` };
    for (const k of ["DOCS_GITHUB_TOKEN", "DOCS_SOLO_PROYECTO", "DOCS_STRICT"]) delete env[k];
    const r = spawnSync(process.execPath, [join(sitio, "tools", "fetch.mjs")], { cwd: sitio, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const md = readFileSync(join(sitio, ".content", "docs", "u", "index.md"), "utf8");
    assert.ok(md.includes("[placa](/u/electronica/?p=placa#pines)") && md.includes("[área](/u/electronica/)"), md);
    const sha = git("rev-parse", "HEAD");
    for (const ruta of ["u/quimica/?p=x", "u/electronica/main.c"]) assert.ok(md.includes(`](https://github.com/local/u/blob/${sha}/openwiki/${ruta})`), md);
  } finally {
    try { unlinkSync(join(T, "sitio", "node_modules")); } catch {}
    rmSync(T, { recursive: true, force: true });
  }
});
