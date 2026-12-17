// Lote cr83-kit · Defectos 10 a 13 del PR 83 en tools/kit-proyecto.mjs.
// Sin red ni GitHub real: repos bare locales y un ejecutor inyectado que contesta por gh
// y por `git remote get-url --push origin` (la URL que tendría un clon real de GitHub).
// bajas-servidor (al final): --dir valida todas las pushurl de origin, no solo la primera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const modulo = () => import("../tools/kit-proyecto.mjs");
const RAMA_KIT = "docs/kit-portal";
const REPO = "vanttec/proyecto";
const URL_PR = "https://github.com/vanttec/proyecto/pull/7";

function gitLocal(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function crearRepo({ archivosExtra = {} } = {}) {
  const base = mkdtempSync(join(tmpdir(), "cr83-kit-"));
  const bare = join(base, "remoto.git");
  const semilla = join(base, "semilla");
  gitLocal(["init", "--bare", "--initial-branch", "main", bare]);
  gitLocal(["clone", bare, semilla]);
  gitLocal(["-C", semilla, "config", "user.name", "Prueba Kit"]);
  gitLocal(["-C", semilla, "config", "user.email", "prueba@vanttec.local"]);
  gitLocal(["-C", semilla, "checkout", "-B", "main"]);
  writeFileSync(join(semilla, "README.md"), "# Proyecto de prueba\n", "utf8");
  for (const [rel, contenido] of Object.entries(archivosExtra)) {
    mkdirSync(dirname(join(semilla, rel)), { recursive: true });
    writeFileSync(join(semilla, rel), contenido, "utf8");
  }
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

const esGetUrlOrigen = (cmd, args) => cmd === "git" && args.includes("remote") && args.includes("get-url");

/**
 * Ejecutor falso: git real contra el bare local, salvo la URL de origin (se contesta `origen`)
 * y gh (pr list / pr create). `estado` permite simular fallos y un PR que ya existe.
 */
function crearEjecutor({ origen = `git@github.com:${REPO}.git`, estado = {} } = {}) {
  estado.pushes ??= 0;
  estado.creates ??= 0;
  estado.lists ??= 0;
  estado.prAbierto ??= null;
  estado.llamadas ??= [];
  const ejecutar = (cmd, args, opts) => {
    estado.llamadas.push([cmd, ...args]);
    if (esGetUrlOrigen(cmd, args)) {
      if (origen === null) return gitLocal(args, opts);
      return `${origen}\n`;
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
      estado.lists++;
      assert.equal(args[args.indexOf("--repo") + 1], REPO, "gh pr list debe apuntar al repo pedido");
      assert.equal(args[args.indexOf("--head") + 1], RAMA_KIT, "gh pr list debe filtrar por la rama del kit");
      return JSON.stringify(estado.prAbierto ? [{ url: estado.prAbierto }] : []);
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
      estado.creates++;
      if (estado.fallarCreate) {
        estado.fallarCreate = false;
        if (estado.prQuedoCreado) estado.prAbierto = URL_PR;
        throw new Error("fallo simulado al abrir el PR");
      }
      estado.prAbierto = URL_PR;
      return `${URL_PR}\n`;
    }
    assert.equal(cmd, "git", `comando inesperado: ${cmd} ${args.join(" ")}`);
    if (args.includes("push")) {
      estado.pushes++;
      if (estado.fallarPush) {
        estado.fallarPush = false;
        throw new Error("fallo simulado de push");
      }
    }
    return gitLocal(args, opts);
  };
  return { ejecutar, estado };
}

function commitsDelKit(bare) {
  return Number(gitLocal(["-C", bare, "rev-list", "--count", `refs/heads/main..refs/heads/${RAMA_KIT}`]).trim());
}

function crearEnlaceOSaltar(t, destino, ruta, tipo) {
  try {
    symlinkSync(destino, ruta, tipo);
    return true;
  } catch (err) {
    if (err && (err.code === "EPERM" || err.code === "EACCES" || err.code === "ENOSYS")) {
      t.skip(`el sistema no permite crear enlaces simbólicos (${err.code})`);
      return false;
    }
    throw err;
  }
}

const OPCIONES_KIT = { id: "proyecto", nombre: "Proyecto", repo: REPO, rama: "main" };

// ---------- Defecto 10 · enlaces simbólicos rotos en el destino ----------

test("cr83 #10: un archivo del kit que es un enlace simbólico roto se rechaza y no se escribe fuera del clon", (t) => {
  return (async () => {
    const { aplicarKitEnDir } = await modulo();
    const dir = mkdtempSync(join(tmpdir(), "cr83-sl-dir-"));
    const fuera = mkdtempSync(join(tmpdir(), "cr83-sl-fuera-"));
    try {
      const robado = join(fuera, "robado.md");
      if (!crearEnlaceOSaltar(t, robado, join(dir, "PROMPT-WIKI.md"), "file")) return;
      assert.throws(() => aplicarKitEnDir(dir, OPCIONES_KIT), /enlace simbólico/i);
      assert.equal(existsSync(robado), false, "no debe crearse nada fuera del clon a través del enlace roto");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(fuera, { recursive: true, force: true });
    }
  })();
});

test("cr83 #10: una carpeta intermedia que es un enlace roto se rechaza con el mensaje de enlace simbólico", (t) => {
  return (async () => {
    const { aplicarKitEnDir } = await modulo();
    const dir = mkdtempSync(join(tmpdir(), "cr83-sl-dir-"));
    const fuera = mkdtempSync(join(tmpdir(), "cr83-sl-fuera-"));
    try {
      const nuevo = join(fuera, "nuevo");
      if (!crearEnlaceOSaltar(t, nuevo, join(dir, "openwiki"), "junction")) return;
      assert.throws(() => aplicarKitEnDir(dir, OPCIONES_KIT), /enlace simbólico/i);
      assert.equal(existsSync(nuevo), false, "no debe crearse la carpeta de fuera");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(fuera, { recursive: true, force: true });
    }
  })();
});

test("cr83 #10: si el propio destino es un enlace roto, aplicarKitEnDir e instalarKitProyecto --dir lo rechazan sin clonar", (t) => {
  return (async () => {
    const { aplicarKitEnDir, instalarKitProyecto } = await modulo();
    const base = mkdtempSync(join(tmpdir(), "cr83-sl-raiz-"));
    try {
      const enlace = join(base, "clon");
      if (!crearEnlaceOSaltar(t, join(base, "no-existe"), enlace, "junction")) return;
      assert.throws(() => aplicarKitEnDir(enlace, OPCIONES_KIT), /enlace simbólico/i);

      const llamadas = [];
      await assert.rejects(
        () =>
          instalarKitProyecto(
            { repo: REPO, id: "proyecto", dir: enlace },
            {
              ejecutar: (cmd, args) => {
                llamadas.push([cmd, ...args]);
                throw new Error("no debería ejecutar comandos con un --dir que es un enlace roto");
              },
            }
          ),
        /no es un directorio válido|enlace simbólico/i
      );
      assert.deepEqual(llamadas, [], "no debe clonar dentro de un enlace roto");
      assert.equal(existsSync(join(base, "no-existe")), false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  })();
});

// ---------- Defecto 11 · --dir de otro repositorio ----------

test("cr83 #11: urlOrigenEsRepo compara la URL de origin con owner/repo (SSH y HTTPS, con y sin .git, sin mayúsculas)", async () => {
  const { urlOrigenEsRepo } = await modulo();
  assert.equal(typeof urlOrigenEsRepo, "function", "debe exportarse urlOrigenEsRepo(url, repo)");

  for (const url of [
    "git@github.com:vanttec/proyecto.git",
    "git@github.com:vanttec/proyecto",
    "git@github.com:Vanttec/Proyecto.git",
    "ssh://git@github.com/vanttec/proyecto.git",
    "https://github.com/vanttec/proyecto.git",
    "https://github.com/vanttec/proyecto",
    "https://github.com/VANTTEC/proyecto.git",
    "https://github.com/vanttec/proyecto/",
    "  https://github.com/vanttec/proyecto.git\n",
  ]) {
    assert.equal(urlOrigenEsRepo(url, REPO), true, `debe aceptar ${JSON.stringify(url)}`);
  }

  for (const url of [
    "",
    "git@github.com:vanttec/otro.git",
    "git@github.com:otra-org/proyecto.git",
    "https://github.com/vanttec/proyecto-fork.git",
    "https://github.com/vanttec/proyecto.git.bak",
    "https://github.com/vanttec/proyecto/extra",
    "https://gitlab.com/vanttec/proyecto.git",
    "git@gitlab.com:vanttec/proyecto.git",
    "https://github.com.evil.example/vanttec/proyecto.git",
    "/tmp/remoto.git",
    "file:///tmp/vanttec/proyecto.git",
  ]) {
    assert.equal(urlOrigenEsRepo(url, REPO), false, `debe rechazar ${JSON.stringify(url)}`);
  }
});

test("cr83 #11: --dir con un clon cuyo origin es otro repositorio se rechaza antes de tocar el clon", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    for (const origen of [
      "git@github.com:vanttec/otro.git",
      "https://github.com/otra-org/proyecto.git",
      "https://gitlab.com/vanttec/proyecto.git",
    ]) {
      const { ejecutar, estado } = crearEjecutor({ origen });
      await assert.rejects(
        () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
        (err) => {
          assert.match(err.message, /origin/i);
          assert.match(err.message, /vanttec\/proyecto/);
          assert.match(err.message, /--dir/);
          return true;
        },
        `debe rechazar origin ${origen}`
      );
      assert.equal(estado.pushes, 0);
      assert.equal(estado.creates, 0);
      assert.ok(
        !estado.llamadas.some((c) => c.includes("checkout") || c.includes("add") || c.includes("commit")),
        "no debe cambiar de rama ni preparar nada en el clon"
      );
    }

    // Clon sin remoto origin: también se rechaza, sin tocar nada.
    gitLocal(["-C", repo.semilla, "remote", "remove", "origin"]);
    const { ejecutar, estado } = crearEjecutor({ origen: null });
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      /origin/i
    );
    assert.equal(estado.pushes, 0);

    assert.equal(gitLocal(["-C", repo.semilla, "symbolic-ref", "--short", "HEAD"]).trim(), "main");
    assert.equal(existeRef(repo.semilla, `refs/heads/${RAMA_KIT}`), false, "no debe crear la rama del kit");
    assert.equal(existsSync(join(repo.semilla, "openwiki", "index.md")), false, "no debe escribir archivos del kit");
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false, "no debe empujar nada");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("cr83 #11 (no regresión): --dir del repo correcto por SSH y por HTTPS instala el kit y abre el PR", async () => {
  const { instalarKitProyecto } = await modulo();
  for (const origen of ["git@github.com:Vanttec/Proyecto.git", "https://github.com/vanttec/proyecto"]) {
    const repo = crearRepo();
    try {
      const { ejecutar, estado } = crearEjecutor({ origen });
      const res = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
      assert.equal(res.prUrl, URL_PR, `origin ${origen}`);
      assert.equal(res.sinCambiosRepo, false);
      assert.equal(estado.pushes, 1);
      assert.equal(estado.creates, 1);
      assert.equal(commitsDelKit(repo.bare), 1);
    } finally {
      rmSync(repo.base, { recursive: true, force: true });
    }
  }
});

// ---------- Defecto 12 · reanudar push y PR tras un fallo ----------

test("cr83 #12: si falla el push tras el commit, el reintento empuja y abre el PR (no dice «sin cambios»)", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ estado: { fallarPush: true } });
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      /fallo simulado de push/
    );
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);

    const res = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(res.sinCambiosRepo, false, "quedaba trabajo por publicar");
    assert.equal(res.reanudado, true);
    assert.equal(res.prUrl, URL_PR);
    assert.equal(estado.pushes, 2, "un push fallido y uno al reanudar");
    assert.equal(estado.creates, 1);
    assert.equal(commitsDelKit(repo.bare), 1, "no debe duplicar el commit del kit");
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("cr83 #12: si falla gh pr create tras el push, el reintento abre el PR sin repetir commit ni push", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ estado: { fallarCreate: true } });
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      /fallo simulado al abrir el PR/
    );
    assert.equal(estado.pushes, 1);

    const res = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(res.sinCambiosRepo, false);
    assert.equal(res.reanudado, true);
    assert.equal(res.prUrl, URL_PR);
    assert.equal(estado.pushes, 1, "la rama ya estaba subida: no hay que volver a empujar");
    assert.equal(estado.creates, 2, "un intento fallido y el bueno");
    assert.ok(estado.lists >= 1, "debe consultar si el PR ya existe antes de crearlo");
    assert.equal(commitsDelKit(repo.bare), 1);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("cr83 #12: si el PR sí quedó abierto aunque gh pr create falló, el reintento devuelve su URL sin crear otro", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor({ estado: { fallarCreate: true, prQuedoCreado: true } });
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      /fallo simulado al abrir el PR/
    );

    const res = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(res.prUrl, URL_PR);
    assert.equal(res.prExistente, true);
    assert.equal(estado.creates, 1, "no debe intentar crear un segundo PR");
    assert.equal(estado.pushes, 1);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

test("cr83 #12 (no regresión): reintento cuando todo quedó bien dice «Sin cambios por publicar» y enseña el PR abierto", async () => {
  const { instalarKitProyecto, main } = await modulo();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = crearEjecutor();
    const r1 = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(r1.prUrl, URL_PR);

    let salida = "";
    let errores = "";
    const codigo = await main(["vanttec/proyecto", "--id", "proyecto", "--dir", repo.semilla], {
      ejecutar,
      stdout: { write: (s) => (salida += s) },
      stderr: { write: (s) => (errores += s) },
    });
    assert.equal(codigo, 0, errores);
    assert.match(salida, /Sin cambios por publicar/);
    assert.ok(salida.includes(URL_PR), "debe enseñar la URL del PR que ya está abierto");
    assert.equal(estado.pushes, 1, "no debe volver a empujar");
    assert.equal(estado.creates, 1, "no debe crear otro PR");

    const r3 = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(r3.sinCambiosRepo, true);
    assert.equal(r3.prUrl, URL_PR);
    assert.equal(r3.prExistente, true);
    assert.equal(commitsDelKit(repo.bare), 1);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ---------- Defecto 13 · el commit del kit no arrastra lo que ya estaba preparado ----------

test("cr83 #13: con cambios ya preparados en el índice del --dir se rechaza antes de tocar el clon", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    writeFileSync(join(repo.semilla, "notas-privadas.txt"), "trabajo a medias\n", "utf8");
    gitLocal(["-C", repo.semilla, "add", "notas-privadas.txt"]);

    const { ejecutar, estado } = crearEjecutor();
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      (err) => {
        assert.match(err.message, /preparad/i);
        assert.match(err.message, /notas-privadas\.txt/);
        assert.match(err.message, /git restore --staged/);
        return true;
      }
    );
    assert.equal(estado.pushes, 0);
    assert.equal(estado.creates, 0);
    assert.equal(gitLocal(["-C", repo.semilla, "symbolic-ref", "--short", "HEAD"]).trim(), "main", "sigue en su rama");
    assert.equal(
      gitLocal(["-C", repo.semilla, "diff", "--cached", "--name-only"]).trim(),
      "notas-privadas.txt",
      "lo preparado sigue preparado y nada más"
    );
    assert.equal(existeRef(repo.semilla, `refs/heads/${RAMA_KIT}`), false);
    assert.equal(existsSync(join(repo.semilla, "openwiki", "index.md")), false);
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// ---------- bajas-servidor · 4. --dir con varias pushurl en origin ----------

/**
 * Ejecutor que contesta `remote get-url --push origin` como git cuando origin tiene varias pushurl:
 * sin `--all` solo la primera; con `--all`, todas (una por línea). Lo demás va al ejecutor de siempre,
 * cuyo push real sale al bare local (la URL de origin del clon sigue siendo la ruta local).
 */
function ejecutorVariasPushurl(pushurls) {
  const base = crearEjecutor({ origen: pushurls[0] });
  const ejecutar = (cmd, args, opts) => {
    if (esGetUrlOrigen(cmd, args)) {
      base.estado.llamadas.push([cmd, ...args]);
      return args.includes("--all") ? `${pushurls.join("\n")}\n` : `${pushurls[0]}\n`;
    }
    return base.ejecutar(cmd, args, opts);
  };
  return { ejecutar, estado: base.estado };
}

test("bs4 · --dir: si alguna pushurl de origin no es del repo pedido (aunque la primera sí) se rechaza antes de tocar el clon", async () => {
  const { instalarKitProyecto } = await modulo();
  for (const pushurls of [
    [`git@github.com:${REPO}.git`, "git@github.com:otra-org/proyecto.git"],
    [`https://github.com/${REPO}.git`, `https://github.com/${REPO}.git`, "https://gitlab.com/vanttec/proyecto.git"],
  ]) {
    const repo = crearRepo();
    try {
      const { ejecutar, estado } = ejecutorVariasPushurl(pushurls);
      await assert.rejects(
        () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
        (err) => {
          assert.match(err.message, /origin/i);
          assert.match(err.message, /vanttec\/proyecto/);
          assert.match(err.message, /--dir/);
          assert.doesNotMatch(err.message, /otra-org|gitlab/, "no repite las URL de origin");
          return true;
        },
        `debe rechazar ${pushurls.join(" + ")}`
      );
      assert.ok(
        estado.llamadas.some((c) => c.includes("get-url") && c.includes("--push") && c.includes("--all")),
        "pide todas las pushurl de origin"
      );
      assert.equal(estado.pushes, 0, "no empuja");
      assert.equal(estado.creates, 0, "no abre PR");
      assert.equal(gitLocal(["-C", repo.semilla, "symbolic-ref", "--short", "HEAD"]).trim(), "main");
      assert.equal(existeRef(repo.semilla, `refs/heads/${RAMA_KIT}`), false, "no crea la rama del kit");
      assert.equal(existsSync(join(repo.semilla, "openwiki", "index.md")), false, "no escribe archivos del kit");
      assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);
    } finally {
      rmSync(repo.base, { recursive: true, force: true });
    }
  }
});

test("bs4 · no regresión: --dir con varias pushurl, todas del repo pedido (SSH y HTTPS), instala el kit y abre el PR", async () => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  try {
    const { ejecutar, estado } = ejecutorVariasPushurl([`git@github.com:${REPO}.git`, "https://github.com/Vanttec/Proyecto"]);
    const res = await instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
    assert.equal(res.prUrl, URL_PR);
    assert.equal(estado.pushes, 1);
    assert.equal(commitsDelKit(repo.bare), 1);
  } finally {
    rmSync(repo.base, { recursive: true, force: true });
  }
});

// Un merge real de la base no incorpora cambios ajenos del kit, pero un
// cambio propio (aunque se revierta) nunca debe llegar a push ni a GH.
for (const caso of ["heredado", "propio-revertido", "solo-merge-revertido", "neto", "merge-lateral-revertido"]) {
  test(`alcance del kit en reintentos con Git local: ${caso}`, async () => {
    const { instalarKitProyecto } = await modulo();
    const repo = crearRepo();
    try {
      const git = (...args) => gitLocal(["-C", repo.semilla, ...args]);
      const commit = (ruta, texto) => {
        writeFileSync(join(repo.semilla, ruta), texto, "utf8");
        git("add", "--", ruta);
        git("commit", "-m", ruta);
      };
      git("checkout", "-b", RAMA_KIT);
      commit("PROMPT-WIKI.md", "Documento ficticio del kit\n");
      git("checkout", "main");
      commit("README.md", "# Actualización de main\n");
      git("push", "origin", "main");
      git("checkout", RAMA_KIT);
      if (caso === "propio-revertido") {
        commit("README.md", "# Trabajo ajeno en la rama kit\n");
        git("revert", "--no-edit", "HEAD");
      }
      if (caso === "merge-lateral-revertido") {
        // El segundo padre no es alcanzable desde main. La ruta tampoco
        // existe en ninguno de los padres.
        git("checkout", "-b", "lateral", "main^");
        commit("PENDIENTES-WIKI.md", "Contenido permitido\n");
        git("checkout", RAMA_KIT);
        git("merge", "--no-ff", "--no-commit", "lateral");
        writeFileSync(join(repo.semilla, "solo-fusion.txt"), "Solo en la fusión lateral\n", "utf8");
        git("add", "--", "solo-fusion.txt");
        git("commit", "-m", "Fusión lateral");
        git("rm", "--", "solo-fusion.txt");
        git("commit", "-m", "Retira la ruta de la fusión lateral");
      }
      git("merge", "--no-ff", "--no-commit", "main");
      if (caso === "solo-merge-revertido" || caso === "neto") {
        // README existe en la base, pero aquí se modifica su contenido;
        // coincidir solo en el nombre no debe eximir la modificación.
        writeFileSync(join(repo.semilla, "README.md"), "# Texto ajeno puesto en el merge\n", "utf8");
        git("add", "--", "README.md");
      }
      git("commit", "-m", "Fusiona main");
      if (caso === "solo-merge-revertido") {
        git("checkout", "main", "--", "README.md");
        git("commit", "-m", "Restaura el README de main");
      }
      const diferencia = git("diff", "--name-only", `main...${RAMA_KIT}`).trim();
      assert.equal(diferencia.includes("README.md"), caso === "neto");
      assert.ok(!diferencia.includes("solo-fusion.txt"));
      const { ejecutar, estado } = crearEjecutor();
      const reanudar = () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar });
      if (caso === "heredado") {
        const resultado = await reanudar();
        assert.equal(resultado.prUrl, URL_PR);
        assert.equal(estado.pushes, 1);
        assert.equal(estado.creates, 1);
      } else {
        await assert.rejects(reanudar, (err) => {
          assert.match(err.message, /no son del kit/);
          assert.match(err.message, caso === "merge-lateral-revertido" ? /solo-fusion\.txt/ : /README\.md/);
          return true;
        });
        assert.equal(estado.pushes, 0);
        assert.equal(estado.lists, 0);
        assert.equal(estado.creates, 0);
      }
    } finally {
      rmSync(repo.base, { recursive: true, force: true });
    }
  });
}

// Si se omite el examen de fusiones, ni el historial lineal ni el diff
// final encontrarían esta ruta. La entrada y la salida son ambos merges.
for (const origen of ["main", "lateral"]) {
  test(`alcance del kit detecta una ruta introducida y retirada solo en fusiones de ${origen}`, async () => {
    const { instalarKitProyecto } = await modulo();
    const repo = crearRepo();
    try {
      const git = (...args) => gitLocal(["-C", repo.semilla, ...args]).trim();
      const guardar = (ruta, contenido) => {
        const destino = join(repo.semilla, ruta);
        mkdirSync(dirname(destino), { recursive: true });
        writeFileSync(destino, contenido, "utf8");
        git("add", "--", ruta);
      };
      const rutaAjena = "fuera-del-kit.txt";
      git("checkout", "-b", RAMA_KIT);
      guardar("PROMPT-WIKI.md", "Instrucciones ficticias\n");
      git("commit", "-m", "Añade el prompt del kit");
      if (origen === "lateral") {
        git("checkout", "-b", origen, "main");
      } else {
        git("checkout", origen);
      }
      guardar("openwiki/index.md", "# Primera revisión de Wiki\n");
      git("commit", "-m", "Añade el índice");
      git("checkout", RAMA_KIT);
      git("merge", "--no-ff", "--no-commit", origen);
      guardar(rutaAjena, "Dato sintético exclusivo de la fusión\n");
      git("commit", "-m", "Primera fusión: introduce la ruta");
      const primera = git("rev-parse", "HEAD");

      git("checkout", origen);
      guardar("openwiki/index.md", "# Segunda revisión de Wiki\n");
      git("commit", "-m", "Actualiza el índice");
      if (origen === "main") git("push", "origin", "main");
      git("checkout", RAMA_KIT);
      git("merge", "--no-ff", "--no-commit", origen);
      git("rm", "--", rutaAjena);
      git("commit", "-m", "Segunda fusión: retira la ruta");
      const segunda = git("rev-parse", "HEAD");

      const neto = git("diff", "--name-only", `main...${RAMA_KIT}`, "--").split(/\r?\n/);
      assert.deepEqual(neto, origen === "main" ? ["PROMPT-WIKI.md"] : ["PROMPT-WIKI.md", "openwiki/index.md"]);
      const rango = `main..${RAMA_KIT}`;
      assert.equal(git("log", "--full-history", "--no-merges", "--format=%H", rango, "--", rutaAjena), "");
      assert.deepEqual(
        new Set(git("log", "--full-history", "--merges", "--diff-merges=separate", "--name-only", "--format=%H", rango, "--", rutaAjena).split(/\s+/).filter((parte) => parte !== rutaAjena)),
        new Set([primera, segunda]),
      );

      const { ejecutar, estado } = crearEjecutor();
      await assert.rejects(
        () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
        /no son del kit: fuera-del-kit\.txt/,
      );
      assert.equal(estado.pushes, 0);
      assert.equal(estado.lists, 0);
      assert.equal(estado.creates, 0);
    } finally {
      rmSync(repo.base, { recursive: true, force: true });
    }
  });
}

// A9: la actualización de main llega por una rama puente, no por un padre de
// base inmediato. El ensayo nunca envía el kit: interceptamos su primer push.
for (const caso of ["hereda-base", "commit-independiente", "descarta-y-restaura"]) {
  test(`alcance del kit con una base integrada indirectamente: ${caso}`, async (t) => {
    const { instalarKitProyecto } = await modulo();
    const repo = crearRepo();
    t.after(() => rmSync(repo.base, { recursive: true, force: true }));
    const git = (...args) => gitLocal(["-C", repo.semilla, ...args]).trim();
    const guardar = (ruta, contenido) => {
      mkdirSync(dirname(join(repo.semilla, ruta)), { recursive: true });
      writeFileSync(join(repo.semilla, ruta), contenido, "utf8");
      git("add", "--", ruta);
    };
    git("branch", RAMA_KIT);
    guardar("README.md", "Versión nueva de la base\n");
    git("commit", "-m", "Actualiza el proyecto original");
    git("push", "origin", "main"); // solo el bare temporal de la prueba
    git("checkout", "-b", "puente");
    guardar("PROMPT-WIKI.md", "Contenido del kit en el puente\n");
    git("commit", "-m", "Prepara el puente");

    git("checkout", RAMA_KIT);
    guardar("openwiki/index.md", "Contenido del kit en la rama\n");
    git("commit", "-m", "Prepara el kit");
    if (caso === "commit-independiente") {
      // El mismo blob que en main, pero el commit se hizo en el kit.
      guardar("README.md", "Versión nueva de la base\n");
      git("commit", "-m", "Cambio independiente del kit");
    }
    git("merge", "--no-ff", "--no-commit", "puente");
    if (caso === "descarta-y-restaura") {
      // Una fusión descarta el README de main al elegir su primer padre.
      git("checkout", "HEAD", "--", "README.md");
    }
    git("commit", "-m", "Integra el puente");
    if (caso === "hereda-base") {
      const arbol = git("rev-parse", "HEAD^{tree}");
      git("checkout", "puente");
      git("commit", "--allow-empty", "-m", "Solo avanza la topología");
      git("checkout", RAMA_KIT);
      git("merge", "--no-ff", "-m", "Integra sin cambiar el árbol", "puente");
      assert.equal(git("rev-parse", "HEAD^{tree}"), arbol);
    }
    if (caso === "descarta-y-restaura") {
      git("checkout", "puente");
      guardar("PROMPT-WIKI.md", "Otra revisión del puente\n");
      git("commit", "-m", "Avanza el puente");
      git("checkout", RAMA_KIT);
      git("merge", "--no-ff", "--no-commit", "puente");
      git("checkout", "puente", "--", "README.md");
      git("commit", "-m", "Restaura la base sin un commit ordinario en README");
    }
    assert.ok(!git("diff", "--name-only", `main...${RAMA_KIT}`).includes("README.md"));
    const { ejecutar, estado } = crearEjecutor({ estado: { fallarPush: true } });
    await assert.rejects(
      () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
      caso === "hereda-base" ? /fallo simulado de push/ : /no son del kit: README\.md/,
    );
    assert.equal(estado.pushes, caso === "hereda-base" ? 1 : 0);
    assert.equal(estado.lists + estado.creates, 0);
    assert.equal(existeRef(repo.bare, `refs/heads/${RAMA_KIT}`), false);
  });
}

test("alcance del kit no asume qué README se heredó entre bases comunes incompatibles", async (t) => {
  const { instalarKitProyecto } = await modulo();
  const repo = crearRepo();
  t.after(() => rmSync(repo.base, { recursive: true, force: true }));
  const git = (...args) => gitLocal(["-C", repo.semilla, ...args]).trim();
  git("branch", "lado");
  for (const rama of ["main", "lado"]) {
    git("checkout", rama);
    writeFileSync(join(repo.semilla, "README.md"), `Versión en ${rama}\n`, "utf8");
    git("commit", "-am", `Actualiza ${rama}`);
  }
  const bases = new Set(["main", "lado"].map((rama) => git("rev-parse", rama)));
  git("checkout", "-b", RAMA_KIT, "main");
  git("merge", "--no-ff", "-s", "ours", "-m", "Fusión del kit", "lado");
  git("checkout", "main");
  git("merge", "--no-ff", "-s", "ours", "-m", "Fusión distinta de la base", "lado");
  git("push", "origin", "main"); // referencia en el bare temporal
  assert.deepEqual(new Set(git("merge-base", "--all", "main", RAMA_KIT).split(/\s+/)), bases);
  assert.equal(git("diff", "--name-only", "main", RAMA_KIT), "");
  const { ejecutar, estado } = crearEjecutor({ estado: { fallarPush: true } });
  await assert.rejects(
    () => instalarKitProyecto({ repo: REPO, id: "proyecto", dir: repo.semilla }, { ejecutar }),
    /no son del kit: README\.md/,
  );
  assert.equal(estado.pushes + estado.lists + estado.creates, 0);
});
