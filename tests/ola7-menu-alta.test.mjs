// Ola 7: «Auditoría y publicar» en el menú solo para quien puede editar, y el alta de proyectos en español.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { alta, crearEnv, darRol, pedir } from "./fixtures/r8-borrado.mjs";
import { ID_DEMO } from "./fixtures/acceso-demo.mjs";

const ruta = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const leer = (rel) => readFileSync(ruta(rel), "utf8").replace(/\r\n/g, "\n");
const RUTA = "/api/proyectos/publicar";
const turnos = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

// ---------- menú ----------

test("ola7 menú · el servidor dice quién puede editar: también quien edita una sola disciplina; nunca un lector ni sin acceso", async () => {
  const env = crearEnv();
  await alta(env);
  darRol(env, "gina");
  darRol(env, "elena", { proyecto: "p-uno", disciplina: "electronica" });
  const ver = async (login, proyecto) => {
    const r = await pedir(env, `${RUTA}?proyecto=${proyecto}&editar=1`, { login });
    assert.equal(r.status, 200, `${login} → ${proyecto}`);
    return r.json();
  };
  for (const [login, proyecto] of [["ana", "p-uno"], ["gina", "p-uno"], ["jefe", "p-uno"], ["elena", "p-uno"], ["cyuxSz", "uuv"]]) {
    assert.deepEqual(await ver(login, proyecto), { puedeEditar: true }, `${login} → ${proyecto}`);
  }
  for (const [login, proyecto] of [["nadie", "p-uno"], ["nadie", "no-existe"], ["elena", "uuv"], ["ana", "uuv"], ["gina", ID_DEMO]]) {
    assert.deepEqual(await ver(login, proyecto), { puedeEditar: false }, `${login} → ${proyecto}`);
  }
  assert.equal((await pedir(env, `${RUTA}?proyecto=p-uno&editar=1`)).status, 401);
  for (const q of ["proyecto=p-uno&editar=0", "proyecto=p-uno&editar=1&editar=1", "editar=1", "proyecto=p-uno&editar=1&x=1"]) {
    assert.equal((await pedir(env, `${RUTA}?${q}`, { login: "ana" })).status, 400, q);
  }
  // Editar una disciplina no da permiso para publicar.
  assert.deepEqual(await (await pedir(env, `${RUTA}?proyecto=p-uno`, { login: "elena" })).json(), { puedePublicar: false });
  assert.equal((await pedir(env, RUTA, { login: "elena", method: "POST", body: { proyecto: "p-uno" } })).status, 403);
});

const GUION = "src/scripts/nav-auditoria.ts";
let guion;
async function menu(responder, { sinAlmacen = false } = {}) {
  assert.ok(existsSync(ruta(GUION)), `falta ${GUION}`);
  guion ??= buildSync({ entryPoints: [ruta(GUION)], bundle: true, write: false, format: "iife" }).outputFiles[0].text;
  const li = /<li[^>]*data-nav-auditoria[^]*?<\/li>/.exec(leer("src/components/SideNav.astro"))?.[0];
  assert.ok(li, "falta <li data-nav-auditoria> en SideNav.astro");
  const html = li.replace("{`/${projectId}/auditoria/`}", '"/usv/auditoria/"');
  const w = new JSDOM(`<nav class="sidenav" data-proyecto="usv"><ul class="extra">${html}</ul></nav>`, { url: "https://docs.example/usv/", runScripts: "outside-only" }).window;
  if (sinAlmacen) for (const n of ["localStorage", "sessionStorage"]) Object.defineProperty(w, n, { get() { throw new Error("bloqueado"); } });
  const urls = [];
  w.fetch = async (u) => (urls.push(String(u)), responder());
  const inicial = w.document.querySelector("[data-nav-auditoria]").hidden;
  w.eval(guion);
  await turnos();
  return { li: w.document.querySelector("[data-nav-auditoria]"), urls, inicial };
}
const json = (status, cuerpo) => ({ ok: status < 400, status, json: async () => cuerpo });

test("ola7 menú · «Auditoría y publicar» nace oculto y sale solo si el servidor dice que puede editar", async () => {
  assert.match(leer("src/components/SideNav.astro"), /import\s+["']\.\.\/scripts\/nav-auditoria(\.ts)?["']/);
  const f = await menu(() => json(200, { puedeEditar: true }));
  assert.equal(f.inicial, true, "oculto en el HTML");
  assert.equal(f.li.hidden, false);
  assert.equal(f.li.querySelector("a").textContent.trim(), "Auditoría y publicar");
  assert.equal(f.li.querySelector("a").getAttribute("href"), "/usv/auditoria/");
  assert.deepEqual(f.urls, [`${RUTA}?proyecto=usv&editar=1`]);
  assert.equal((await menu(() => json(200, { puedeEditar: true }), { sinAlmacen: true })).li.hidden, false, "con el almacenamiento bloqueado");
});

test("ola7 menú · quien solo lee, sin sesión o sin conexión no lo ve", async () => {
  for (const responder of [
    () => json(200, { puedeEditar: false }),
    () => json(200, { puedeEditar: "true" }),
    () => json(200, null),
    () => json(401, { puedeEditar: true }),
    () => json(503, {}),
    () => { throw new TypeError("sin red"); },
  ]) assert.equal((await menu(responder)).li.hidden, true, String(responder));
});

// ---------- alta en español ----------

const paginaAlta = () => {
  const src = leer("src/pages/admin/proyectos.astro");
  const cuerpo = src.replace(/^---\n[^]*?\n---\n/, "").replace(/<\/?Base\b[^>]*>/g, "").replace(/<script>[^]*?<\/script>/g, "").replace(/=\{[^}]*\}/g, '=""');
  const w = new JSDOM(cuerpo, { url: "https://docs.example/admin/proyectos/" }).window;
  return { w, doc: w.document, root: w.document.querySelector("[data-admin-proyectos]") };
};
const COLORES = ["accent", "deep", "warm"];
const TECNICO = /tagline|accent|\bdeep\b|\bwarm\b/i;

test("ola7 alta · ningún texto visible ni etiqueta dice Tagline, Accent, Deep o Warm; los nombres de los datos no cambian", () => {
  const { doc, root } = paginaAlta();
  assert.doesNotMatch(root.textContent, TECNICO);
  for (const el of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const a of ["aria-label", "title", "placeholder"]) assert.doesNotMatch(el.getAttribute(a) ?? "", TECNICO);
  }
  assert.equal(doc.querySelector("#proy-tagline").name, "tagline");
  const etiquetas = COLORES.map((c) => {
    assert.equal(doc.querySelector(`#proy-hex-${c}`).name, c);
    return doc.querySelector(`label[for="proy-hex-${c}"]`).textContent.trim();
  });
  assert.equal(new Set(etiquetas).size, 3);
  for (const e of [...etiquetas, doc.querySelector('label[for="proy-tagline"]').textContent.trim()]) assert.ok(e.length > 3, e);
});

test("ola7 alta · los errores del formulario tampoco usan esos nombres", async () => {
  const lib = await import("../src/lib/admin-proyectos.ts");
  const validar = Object.values(lib).find((f) => typeof f === "function" && /^validar.*(Proyecto|Formulario|Alta)/.test(f.name));
  assert.ok(validar, "función de validación del formulario");
  const base = { id: "p-uno", nombre: "Uno", resumen: "Un resumen.", repo: "a/b", rama: "main", kind: "rover", tagline: "", theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" }, disciplinas: [], editores: "", estado: "borrador" };
  assert.equal(validar(base).ok, true, JSON.stringify(validar(base)));
  for (const [campo, datos] of [["tagline", { ...base, tagline: "x".repeat(101) }], ...COLORES.map((c) => [c, { ...base, theme: { ...base.theme, [c]: "azul" } }])]) {
    const r = validar(datos);
    assert.equal(r.ok, false, campo);
    assert.equal(r.campo, campo, "el campo guardado se sigue llamando igual");
    assert.doesNotMatch(r.error, TECNICO, campo);
  }
});

test("ola7 alta · cada color tiene una muestra que sigue al selector y al código; un código a medias no la rompe", async () => {
  const { iniciarAdminProyectos } = await import("../src/scripts/admin-proyectos.ts");
  const { w, doc, root } = paginaAlta();
  const item = { id: "p-uno", nombre: "Uno", resumen: "Resumen", repo: "", rama: "", kind: "rover", tagline: "Rover de prueba", theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" }, disciplinas: ["mecanica"], editores: [], estado: "activo" };
  root.dataset.proyectosBase = "[]";
  await iniciarAdminProyectos(root, { fetchFn: async () => Response.json({ yo: "jefe", proyectosRegistro: [item], proyectosJson: [] }) });
  const lista = doc.querySelector("[data-admin-lista-registro]").textContent;
  assert.match(lista, /Rover de prueba/);
  assert.doesNotMatch(lista, TECNICO, "la ficha del proyecto tampoco");
  for (const c of COLORES) {
    const muestra = doc.querySelector(`[data-muestra-color="${c}"]`);
    assert.ok(muestra, `falta la muestra de ${c}`);
    const color = () => muestra.style.getPropertyValue("--muestra").toUpperCase();
    const hex = doc.querySelector(`#proy-hex-${c}`);
    const selector = doc.querySelector(`#proy-color-${c}`);
    assert.equal(color(), hex.value.toUpperCase(), "al abrir");
    hex.value = "#112233";
    hex.dispatchEvent(new w.Event("input"));
    assert.equal(color(), "#112233");
    hex.value = "#11";
    hex.dispatchEvent(new w.Event("input"));
    assert.equal(color(), "#112233", "se queda el último color válido");
    selector.value = "#445566";
    selector.dispatchEvent(new w.Event("input"));
    assert.equal(color(), "#445566");
  }
  doc.querySelector("[data-admin-proy-limpiar]").click();
  assert.equal(doc.querySelector('[data-muestra-color="accent"]').style.getPropertyValue("--muestra").toUpperCase(), "#49C1D2", "«Limpiar» la devuelve al color inicial");
});
