// Sub-lote f1c · hallazgos BAJA abiertos (#1, #2, #3, #6, #20 y #30 de .factory/bajas.md):
// - tools/kit-proyecto.mjs: comprobar cada commit (git log -z sin trim) y abortar si no se resuelve la rama base.
// - tools/lista-descarga.mjs: saltar <script>, <style> y comentarios, y recuperarse de comillas sin cerrar.
// - src/styles/global.css: .sidenav .extra sin borde ni margen superior cuando es el primer elemento visible.
// - lib/dispositivos-paginas.mjs: etiqueta «Nombre del token» en el formulario de crear token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { JSDOM } from "jsdom";
import { htmlDispositivos } from "../lib/dispositivos-paginas.mjs";
import { DEMO } from "./fixtures/acceso-demo.mjs";

const moduloKit = () => import("../tools/kit-proyecto.mjs");
const moduloLista = () => import("../tools/lista-descarga.mjs");

// ======================================================================
// 1 · tools/kit-proyecto.mjs (#1, #2, #3)
// ======================================================================

const RAMA_KIT = "docs/kit-portal";
const REPO = "vanttec/proyecto";
const URL_PR = "https://github.com/vanttec/proyecto/pull/19";
const OPC = { repo: REPO, id: "proyecto" };

function gitLocal(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function crearRepo() {
  const base = mkdtempSync(join(tmpdir(), "f1c-kit-"));
  const bare = join(base, "remoto.git");
  const semilla = join(base, "semilla");
  gitLocal(["init", "--bare", "--initial-branch", "main", bare]);
  gitLocal(["clone", bare, semilla]);
  gitLocal(["-C", semilla, "config", "user.name", "Prueba Kit"]);
  gitLocal(["-C", semilla, "config", "user.email", "prueba@vanttec.local"]);
  gitLocal(["-C", semilla, "checkout", "-B", "main"]);
  writeFileSync(join(semilla, "README.md"), "# Proyecto de prueba\n", "utf8");
  gitLocal(["-C", semilla, "add", "."]);
  gitLocal(["-C", semilla, "commit", "-m", "chore: commit inicial"]);
  gitLocal(["-C", semilla, "push", "-u", "origin", "main"]);
  gitLocal(["-C", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
  return { base, bare, semilla };
}

function existeRef(gitDir, ref) {
  try {
    gitLocal(["-C", gitDir, "rev-parse", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

function commitEn(dir, rel, contenido, mensaje) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), contenido, "utf8");
  gitLocal(["-C", dir, "add", "--", rel]);
  gitLocal(["-C", dir, "commit", "-m", mensaje]);
}

function crearEjecutor(estado = {}) {
  estado.pushes ??= 0;
  estado.creates ??= 0;
  estado.comandos ??= [];
  const ejecutar = (cmd, args, opts) => {
    estado.comandos.push([cmd, ...args]);
    if (cmd === "git" && args.includes("remote") && args.includes("get-url")) return `git@github.com:${REPO}.git\n`;
    if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") {
      if (estado.clonar) return estado.clonar(args[3]);
      return gitLocal(["clone", estado.bare, args[3]]);
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "list") return "[]";
    if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
      estado.creates++;
      return `${URL_PR}\n`;
    }
    assert.equal(cmd, "git", `comando inesperado: ${cmd} ${args.join(" ")}`);
    if (args.includes("push")) estado.pushes++;
    return gitLocal(args, opts);
  };
  return { ejecutar, estado };
}

test("f1c #1 · kit-proyecto: un commit ajeno que añade y otro que borra el mismo archivo (diff neto vacío) se rechazan", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    gitLocal(["-C", repo.semilla, "checkout", "-b", RAMA_KIT]);
    commitEn(repo.semilla, "notas/borrado.txt", "contenido privado\n", "wip: añadir borrador");
    gitLocal(["-C", repo.semilla, "rm", "--", "notas/borrado.txt"]);
    gitLocal(["-C", repo.semilla, "commit", "-m", "wip: borrar borrador"]);
    gitLocal(["-C", repo.semilla, "checkout", "main"]);

    // El diff neto contra main está vacío, pero el historial de la rama contiene el archivo ajeno.
    assert.equal(gitLocal(["-C", repo.semilla, "diff", "--name-only", `origin/main...refs/heads/${RAMA_KIT}`]).trim(), "");

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /docs\/kit-portal/);
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, /notas\/borrado\.txt/);
        return true;
      }
    );
    assert.equal(estado.pushes, 0, "no se empuja el historial ajeno");
    assert.equal(estado.creates, 0, "no se abre ningún PR");
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);
    assert.equal(
      Number(gitLocal(["-C", repo.semilla, "rev-list", "--count", `main..${RAMA_KIT}`]).trim()),
      2,
      "no se añade el commit del kit sobre los commits ajenos"
    );
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("f1c #2 · kit-proyecto: si no se resuelve la rama base (clon --single-branch), aborta con error claro sin publicar", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    gitLocal(["-C", repo.semilla, "checkout", "-b", RAMA_KIT]);
    commitEn(repo.semilla, "secreto.txt", "no debe publicarse\n", "wip: historial ajeno");
    gitLocal(["-C", repo.semilla, "push", "-u", "origin", RAMA_KIT]);

    // Clon --single-branch de docs/kit-portal: ni origin/main ni main existen en el clon.
    const { ejecutar, estado } = crearEjecutor({
      clonar(destino) {
        gitLocal(["clone", "--single-branch", "--branch", RAMA_KIT, repo.bare, destino]);
        gitLocal(["-C", destino, "config", "user.name", "Prueba Kit"]);
        gitLocal(["-C", destino, "config", "user.email", "prueba@vanttec.local"]);
        return "";
      },
    });

    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, rama: "main" }, { ejecutar }),
      (err) => {
        assert.match(err.message, /main/);
        assert.match(err.message, /base|referencia|resolv|encontr/i);
        return true;
      }
    );
    assert.equal(estado.pushes, 0, "sin rama base no se empuja nada");
    assert.equal(estado.creates, 0, "sin rama base no se abre PR");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("f1c #3 · kit-proyecto: rutas con espacio final o inicial no pasan como permitidas (usa -z sin trim)", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    // 1) Ruta con espacio final ("openwiki/index.md ") en el historial (creada con mktree/commit-tree para funcionar en NTFS).
    const baseSha = gitLocal(["-C", repo.semilla, "rev-parse", "main"]).trim();
    const baseTree = gitLocal(["-C", repo.semilla, "rev-parse", "main^{tree}"]).trim();
    const blobSha = execFileSync("git", ["-C", repo.semilla, "hash-object", "-w", "--stdin"], {
      input: "# ajeno con espacio final\n",
      encoding: "utf8",
    }).trim();
    const subTree = execFileSync("git", ["-C", repo.semilla, "mktree"], {
      input: `100644 blob ${blobSha}\tindex.md \n`,
      encoding: "utf8",
    }).trim();
    const rootEntries = gitLocal(["-C", repo.semilla, "ls-tree", baseTree]);
    const treeConEspacioFinal = execFileSync("git", ["-C", repo.semilla, "mktree"], {
      input: `${rootEntries}040000 tree ${subTree}\topenwiki\n`,
      encoding: "utf8",
    }).trim();
    const c1 = gitLocal(["-C", repo.semilla, "commit-tree", treeConEspacioFinal, "-p", baseSha, "-m", "wip: espacio final"]).trim();
    const c2 = gitLocal(["-C", repo.semilla, "commit-tree", baseTree, "-p", c1, "-m", "wip: limpiar espacio final"]).trim();
    gitLocal(["-C", repo.semilla, "update-ref", `refs/heads/${RAMA_KIT}`, c2]);

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, /openwiki\/index\.md /);
        return true;
      }
    );
    assert.equal(estado.pushes, 0);
    assert.equal(estado.creates, 0);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }

  // 2) Ruta con espacio inicial (" openwiki/index.md") en un commit normal.
  const repo2 = crearRepo();
  try {
    gitLocal(["-C", repo2.semilla, "checkout", "-b", RAMA_KIT]);
    commitEn(repo2.semilla, " openwiki/index.md", "# ajeno con espacio inicial\n", "wip: espacio inicial");
    gitLocal(["-C", repo2.semilla, "checkout", "main"]);

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ ...OPC, dir: repo2.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /no son del kit/i);
        assert.match(err.message, / openwiki\/index\.md/);
        return true;
      }
    );
    assert.equal(estado.pushes, 0);
    assert.equal(estado.creates, 0);
  } finally {
    rmSync(repo2.base, { recursive: true, force: true });
  }
});

// ======================================================================
// 2 · tools/lista-descarga.mjs (#6)
// ======================================================================

function distFalso(archivos) {
  const dir = mkdtempSync(join(tmpdir(), "f1c-dist-"));
  for (const [rel, contenido] of Object.entries(archivos)) {
    const p = join(dir, ...rel.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, contenido);
  }
  return dir;
}

const claves = (hw) => hw.map((h) => `${h.proyecto}/${h.disciplina}`).sort();

test("f1c #6 · lista-descarga: <script>, <style> y comentarios con comillas sin cerrar no pierden data-hw-* posteriores ni dan falsos positivos", async () => {
  const { generarLista } = await moduloLista();
  const dir = distFalso({
    "uuv/electronica/index.html": [
      "<!doctype html><html><head>",
      `<script type="module">const a = "<a title='sin cerrar"; const fake = '<div data-hw-proyecto="falso" data-hw-disciplina="script"></div>'; if (x < y) {}</script>`,
      `<STYLE>/* <b data-x="sin cerrar */ .x::after { content: '<div data-hw-proyecto="falso" data-hw-disciplina="style"></div>'; }</STYLE>`,
      `<!-- <span title="sin cerrar <div data-hw-proyecto="falso" data-hw-disciplina="comentario"></div> -->`,
      "</head><body>",
      `<div class="doc" data-hw-proyecto="uuv" data-hw-disciplina="electronica"></div>`,
      "</body></html>",
    ].join("\n"),
    // Caso específico de corte por comilla sin cerrar dentro de <script> sin ninguna otra comilla simple en el documento.
    "vtol/potencia/index.html":
      `<!doctype html><html><head><script>const s = "<a title='sin cerrar";</script></head><body><div data-hw-proyecto="vtol" data-hw-disciplina="potencia"></div></body></html>`,
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(claves(hardware), ["uuv/electronica", "vtol/potencia"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("f1c #6 · lista-descarga: una etiqueta con comilla sin cerrar fuera de script/style no corta los data-hw-* siguientes", async () => {
  const { generarLista } = await moduloLista();
  const dir = distFalso({
    "asv/mecanica/index.html": `<p>Nota <a title='sin cerrar</p><div data-hw-proyecto="asv" data-hw-disciplina="mecanica"></div>`,
  });
  try {
    const { hardware } = generarLista(dir, { restringidos: DEMO });
    assert.deepEqual(claves(hardware), ["asv/mecanica"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ======================================================================
// 3 · src/styles/global.css (#20)
// ======================================================================

function reglasPlanas(css) {
  css = css.replace(/\/\*[^]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim().replace(/^@media[^{]*$/, "").trim(),
    decls: Object.fromEntries(
      m[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => [d.slice(0, d.indexOf(":")).trim().toLowerCase(), d.slice(d.indexOf(":") + 1).trim()])
    ),
  }));
}

function declarado(reglas, el, prop) {
  let v = null;
  for (const r of reglas) {
    if (!(prop in r.decls)) continue;
    let casa = false;
    try {
      casa = el.matches(r.selector);
    } catch {
      /* selector no soportado por jsdom */
    }
    if (casa) v = r.decls[prop];
  }
  return v;
}

const cssGlobal = reglasPlanas(readFileSync(new URL("../src/styles/global.css", import.meta.url), "utf8"));
const esCeroONada = (v) => v === null || /^(0|0px|none)$/i.test(v);

function sidenavCon(hijosHtml) {
  const dom = new JSDOM(`<!doctype html><html><body><nav class="sidenav"><div class="sidenav-list">${hijosHtml}</div></nav></body></html>`);
  return dom.window.document.querySelector(".sidenav .extra");
}

test("f1c #20 · global.css: .sidenav .extra no tiene borde ni margen superior cuando es el primer elemento visible", () => {
  // Caso real de SideNav.astro sin páginas wiki y sin favoritos visibles: solo le precede .favoritos[hidden].
  const soloFavoritosOculto = sidenavCon(
    `<div class="favoritos" data-favoritos-lista hidden><h2>Favoritos</h2></div><ul class="extra"><li><a href="/p/comentarios/">Comentarios abiertos</a></li></ul>`
  );
  assert.ok(esCeroONada(declarado(cssGlobal, soloFavoritosOculto, "border-top")), `border-top sobrante: ${declarado(cssGlobal, soloFavoritosOculto, "border-top")}`);
  assert.ok(esCeroONada(declarado(cssGlobal, soloFavoritosOculto, "margin-top")), `margin-top sobrante: ${declarado(cssGlobal, soloFavoritosOculto, "margin-top")}`);
  assert.ok(esCeroONada(declarado(cssGlobal, soloFavoritosOculto, "padding-top")), `padding-top sobrante: ${declarado(cssGlobal, soloFavoritosOculto, "padding-top")}`);

  // Caso .extra como :first-child literal.
  const primerHijo = sidenavCon(`<ul class="extra"><li><a href="/p/comentarios/">Comentarios abiertos</a></li></ul>`);
  assert.ok(esCeroONada(declarado(cssGlobal, primerHijo, "border-top")));
  assert.ok(esCeroONada(declarado(cssGlobal, primerHijo, "margin-top")));
  assert.ok(esCeroONada(declarado(cssGlobal, primerHijo, "padding-top")));

  // No regresión: con grupos wiki o con favoritos visibles, .extra conserva su separador y espaciado.
  const conGrupos = sidenavCon(
    `<details class="nav-grupo"><summary>Software</summary><ul><li><a href="/p/software/">Resumen</a></li></ul></details><div class="favoritos" hidden></div><ul class="extra"><li><a href="/p/comentarios/">Comentarios abiertos</a></li></ul>`
  );
  assert.match(declarado(cssGlobal, conGrupos, "border-top") ?? "", /1px solid/);
  assert.equal(declarado(cssGlobal, conGrupos, "margin-top"), "18px");
  assert.equal(declarado(cssGlobal, conGrupos, "padding-top"), "12px");

  const conFavoritosVisibles = sidenavCon(
    `<div class="favoritos"><h2>Favoritos</h2><ul><li><a href="/p/a/">A</a></li></ul></div><ul class="extra"><li><a href="/p/comentarios/">Comentarios abiertos</a></li></ul>`
  );
  assert.match(declarado(cssGlobal, conFavoritosVisibles, "border-top") ?? "", /1px solid/);
  assert.equal(declarado(cssGlobal, conFavoritosVisibles, "margin-top"), "18px");
  assert.equal(declarado(cssGlobal, conFavoritosVisibles, "padding-top"), "12px");
});

// ======================================================================
// 4 · lib/dispositivos-paginas.mjs (#30)
// ======================================================================

test("f1c #30 · dispositivos-paginas: el formulario de crear token etiqueta el campo como «Nombre del token» y conserva la ayuda accesible", () => {
  const html = htmlDispositivos("csrf-revocar", { tokens: [], crear: { id: "tok12345678901234", csrf: "csrf-crear" } });
  const doc = new JSDOM(`<!doctype html><html lang="es"><body>${html}</body></html>`).window.document;
  const campo = doc.querySelector('form input[name="nombre"]');
  assert.ok(campo, "existe el campo nombre");
  const etiqueta = doc.querySelector(`label[for="${campo.id}"]`);
  assert.ok(etiqueta, "existe la etiqueta asociada");
  assert.equal(etiqueta.textContent.trim(), "Nombre del token");

  const ayudaId = campo.getAttribute("aria-describedby");
  assert.ok(ayudaId, "conserva aria-describedby");
  const ayuda = doc.getElementById(ayudaId);
  assert.ok(ayuda && campo.form.contains(ayuda), "conserva el texto de ayuda visible dentro del formulario");
  assert.ok(!campo.hasAttribute("placeholder"), "sin placeholder");
  assert.ok(!campo.hasAttribute("autofocus"), "sin autofocus");
});

// Deja docs/kit-portal con un merge de main sin confirmar, lo termina `resolver` y vuelve a main.
function mergeEnKit(dir, resolver) {
  gitLocal(["-C", dir, "checkout", "-b", RAMA_KIT]);
  commitEn(dir, "openwiki/index.md", "# Wiki\n", "docs: kit");
  gitLocal(["-C", dir, "checkout", "main"]);
  commitEn(dir, "src/base.txt", "cambio de la base\n", "feat: base");
  gitLocal(["-C", dir, "push", "origin", "main"]);
  gitLocal(["-C", dir, "checkout", RAMA_KIT]);
  gitLocal(["-C", dir, "merge", "--no-ff", "--no-commit", "main"]);
  resolver();
  gitLocal(["-C", dir, "commit", "-m", "merge main"]);
}

for (const [caso, ajeno, resolver] of [
  ["añadido solo en el merge", "secreto.txt", (dir) => {
    writeFileSync(join(dir, "secreto.txt"), "privado\n", "utf8");
    gitLocal(["-C", dir, "add", "--", "secreto.txt"]);
  }],
  ["añadido en un merge y borrado en otro", "secreto.txt", (dir) => {
    writeFileSync(join(dir, "secreto.txt"), "privado\n", "utf8");
    gitLocal(["-C", dir, "add", "--", "secreto.txt"]);
  }],
  ["de la base descartado en el merge", "src/base.txt", (dir) => gitLocal(["-C", dir, "rm", "-f", "--", "src/base.txt"])],
]) {
  test(`kit-proyecto: un archivo ${caso} se rechaza sin publicar`, async () => {
    const { instalarKitProyecto } = await moduloKit();
    const repo = crearRepo();
    try {
      mergeEnKit(repo.semilla, () => resolver(repo.semilla));
      if (caso.includes("borrado")) {
        // El diff neto queda limpio y ningún commit normal menciona el archivo.
        gitLocal(["-C", repo.semilla, "checkout", "main"]);
        commitEn(repo.semilla, "src/otro.txt", "otro cambio\n", "feat: otro");
        gitLocal(["-C", repo.semilla, "push", "origin", "main"]);
        gitLocal(["-C", repo.semilla, "checkout", RAMA_KIT]);
        gitLocal(["-C", repo.semilla, "merge", "--no-ff", "--no-commit", "main"]);
        gitLocal(["-C", repo.semilla, "rm", "-f", "--", ajeno]);
        gitLocal(["-C", repo.semilla, "commit", "-m", "segundo merge"]);
      }
      gitLocal(["-C", repo.semilla, "checkout", "main"]);
      const { ejecutar, estado } = crearEjecutor();
      await assert.rejects(
        () => instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar }),
        (err) => /no son del kit/i.test(err.message) && err.message.includes(ajeno)
      );
      assert.equal(estado.pushes, 0);
      assert.equal(estado.creates, 0);
    } finally {
      rmSync(repo.base, { recursive: true, force: true });
    }
  });
}

test("kit-proyecto: un merge limpio de la base en docs/kit-portal no se confunde con cambios ajenos", async () => {
  const { instalarKitProyecto } = await moduloKit();
  const repo = crearRepo();
  try {
    mergeEnKit(repo.semilla, () => {});
    gitLocal(["-C", repo.semilla, "checkout", "main"]);
    const { ejecutar, estado } = crearEjecutor();
    await instalarKitProyecto({ ...OPC, dir: repo.semilla }, { ejecutar });
    assert.ok(estado.pushes > 0);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});
