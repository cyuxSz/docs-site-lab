// Lote P1 · /guia/ es una ruta del portal, no un proyecto: «guia» está reservado en todas las listas de ids,
// el login no la trata como proyecto restringido ni como zona de administración, y ningún proyecto se llama así.
// Son guardas: hoy pasan y deben seguir pasando cuando exista src/pages/guia/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";
import { DEMO, ID_DEMO } from "./fixtures/acceso-demo.mjs";

// Con core.autocrlf el árbol de trabajo puede traer CRLF: se normaliza para que los patrones valgan en los dos casos.
const leer = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const SECRET = "p".repeat(40);
const ORIGIN = "https://docs-site-lab.ejemplo.workers.dev";
const GUIA = "/guia/agregar-proyecto/";

function sesion(login) {
  const body = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5, iat: Date.now() })).toString("base64url");
  const mac = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `docs_session=${encodeURIComponent(`${body}.${mac}`)}`;
}

function crearEnv(extra = {}) {
  const llamadas = [];
  return {
    llamadas,
    env: {
      GITHUB_CLIENT_ID: "cid",
      GITHUB_CLIENT_SECRET: "csecret",
      SESSION_SECRET: SECRET,
      ALLOWED_ORG: "vanttec",
      ALLOWED_USERS: "",
      ADMIN_USERS: "jefe",
      DB: crearD1(),
      ASSETS: {
        async fetch(req) {
          llamadas.push(new URL(req.url).pathname);
          return new Response("<h1>asset</h1>", { headers: { "content-type": "text/html; charset=utf-8" } });
        },
      },
      ...extra,
    },
  };
}

async function pedir(path, { env, login, restringidos = DEMO } = {}) {
  const { crearWorker } = await import("../worker/index.mjs");
  const w = crearWorker({ restringidos, proyectos: [{ id: "uuv", name: "UUV" }] });
  const headers = login ? { cookie: sesion(login) } : {};
  return w.fetch(new Request(`${ORIGIN}${path}`, { headers }), env, { waitUntil() {}, passThroughOnException() {} });
}

test("c16 · «guia» está reservado en las cuatro listas de ids (Worker, kit, registro del build y formulario)", async () => {
  const core = await import("../lib/proyectos-core.mjs");
  assert.ok([...core.IDS_RESERVADOS].includes("guia"), "lib/proyectos-core.mjs");
  const kit = await import("../tools/kit-proyecto.mjs");
  assert.ok([...kit.IDS_RESERVADOS].includes("guia"), "tools/kit-proyecto.mjs");
  for (const f of ["tools/registro-proyectos.mjs", "src/lib/admin-proyectos.ts"]) {
    const lista = leer(f).match(/IDS_RESERVADOS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? "";
    assert.match(lista, /"guia"/, f);
  }
});

test("c16 · las cuatro listas de reservados son iguales entre sí (no se desincronizan)", async () => {
  const core = await import("../lib/proyectos-core.mjs");
  const kit = await import("../tools/kit-proyecto.mjs");
  const base = [...core.IDS_RESERVADOS].sort();
  assert.deepEqual([...kit.IDS_RESERVADOS].sort(), base, "tools/kit-proyecto.mjs");
  for (const f of ["tools/registro-proyectos.mjs", "src/lib/admin-proyectos.ts"]) {
    const lista = leer(f).match(/IDS_RESERVADOS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? "";
    assert.deepEqual([...lista.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), base, f);
  }
});

test("c16 · el registro del build descarta un proyecto de D1 con id «guia» y el kit lo rechaza", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { cargarProyectos } = await import("../tools/registro-proyectos.mjs");
  const dir = mkdtempSync(join(tmpdir(), "p1-guia-"));
  try {
    const fila = (id) => ({ id, nombre: id.toUpperCase(), resumen: "Prueba", repo: "", rama: "", kind: "generico", tagline: "", theme_accent: "#49C1D2", theme_deep: "#0491AD", theme_warm: "#F0900D", disciplinas: JSON.stringify({ electronica: { plantilla: "electronica", editores: [] } }), editores_docs: "[]", estado: "activo" });
    writeFileSync(join(dir, ".registro-d1.json"), JSON.stringify([{ results: [fila("guia"), fila("vtol")], success: true }]));
    const ids = cargarProyectos(dir, [{ id: "uuv", name: "UUV" }], { avisar() {} }).map((p) => p.id);
    assert.ok(ids.includes("uuv"));
    assert.ok(ids.includes("vtol"), `el registro de D1 se lee (control): ${JSON.stringify(ids)}`);
    assert.ok(!ids.includes("guia"), "«guia» no entra al build");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("c16 · ningún proyecto de projects.json se llama «guia»", () => {
  const ids = JSON.parse(leer("projects.json")).map((p) => p?.id);
  assert.ok(ids.length > 0);
  assert.ok(!ids.includes("guia"));
});

test("c17 · canAccess: /guia/ no es un proyecto restringido; un proyecto restringido sigue cerrado", async () => {
  const { canAccess, isRestricted, RESTRICTED } = await import("../access.config.js");
  assert.equal(isRestricted("guia"), false);
  assert.ok(!Object.keys(RESTRICTED).some((k) => k.toLowerCase() === "guia"));
  for (const tabla of [RESTRICTED, DEMO]) {
    for (const p of ["/guia", "/guia/", GUIA, "/GUIA/agregar-proyecto/", "/%67uia/agregar-proyecto/"]) {
      assert.equal(canAccess("ana", p, tabla), true, p);
    }
  }
  assert.equal(canAccess("ana", `/${ID_DEMO}/`, DEMO), false, "control: el restringido de prueba sigue cerrado");
  assert.equal(canAccess("ana", `/guia/..%2f${ID_DEMO}/`, DEMO), false, "sin escapar hacia un restringido desde /guia/");
});

test("c17 · Worker: sin sesión /guia/ redirige al login y vuelve a la guía", async () => {
  const { env, llamadas } = crearEnv();
  const res = await pedir(GUIA, { env });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), `/auth/login?next=${encodeURIComponent(GUIA)}`);
  assert.deepEqual(llamadas, [], "no se sirve nada sin sesión");
});

test("c17 · Worker: cualquier sesión (no admin ni editor) lee la guía; /admin/ sigue cerrado para ella", async () => {
  const { env, llamadas } = crearEnv();
  for (const login of ["ana", "jefe"]) {
    const res = await pedir(GUIA, { env, login });
    assert.equal(res.status, 200, login);
    assert.match(await res.text(), /asset/);
  }
  assert.equal(llamadas.filter((p) => p.startsWith("/guia/")).length, 2, "las dos peticiones llegaron a los assets");
  assert.equal((await pedir("/admin/", { env, login: "ana" })).status, 403, "control: /admin/ sigue siendo solo para admin");
  assert.equal((await pedir(`/${ID_DEMO}/`, { env, login: "ana" })).status, 403, "control: el restringido sigue cerrado");
});

test("c17 · Worker: la guía funciona aunque D1 no esté (no consulta roles)", async () => {
  const roto = () => {
    throw new Error("D1_ERROR");
  };
  const { env } = crearEnv({ DB: { prepare: roto, batch: roto, exec: roto } });
  assert.equal((await pedir(GUIA, { env, login: "ana" })).status, 200);
});
