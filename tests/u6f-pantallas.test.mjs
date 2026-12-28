import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("U6 secondary pages load scoped styles instead of a second layout", () => {
  assert.match(read("src/layouts/Base.astro"), /u6-pantallas\.css/);
  const css = read("src/styles/u6-pantallas.css");
  for (const scope of [".rutas-pasos", ".novedades", ".auditoria-lista", "[data-admin-roles]", "[data-admin-proyectos]"]) {
    assert.ok(css.includes(scope), scope);
  }
  assert.match(css, /@media screen and \(max-width: 600px\)/);
  assert.doesNotMatch(css, /visibility:\s*hidden|display:\s*none/);
});

test("U6 secondary polish preserves the editor permissions boundary and live project controls", () => {
  const novedades = read("src/pages/[project]/novedades.astro");
  const auditoria = read("src/pages/[project]/auditoria.astro");
  const rutas = read("src/components/RutasRol.astro");
  const admin = read("src/pages/admin/index.astro");
  assert.match(novedades, /<time datetime=\{x.updated\}/);
  assert.match(auditoria, /data-auditoria-publicar hidden/);
  assert.match(rutas, /data-reiniciar-ok/);
  assert.match(admin, /data-pagefind-ignore="all" data-admin-roles/);
  assert.match(admin, /data-admin-contenido hidden/);
});

test("Novedades conserva el historial con un solo regreso al proyecto y sin navegación duplicada", () => {
  const fuente = read("src/pages/[project]/novedades.astro");
  assert.match(fuente, /<Base[^>\n]*tableroSoftware>/);
  assert.doesNotMatch(fuente, /SideNav|class="doc"|class="ptabs"/);
  assert.equal((fuente.match(/class="volver-proyecto"/g) ?? []).length, 1);
  assert.match(fuente, /volver-proyecto[^>\n]*>← Volver al proyecto/);
  assert.match(fuente, /novedades\(p\.pageList, p\.repoUrl \?\? "", 20\)/);
  assert.match(fuente, /<ol class="novedades">/);
  assert.match(fuente, /href=\{x\.route\}/);
  assert.match(fuente, /datetime=\{x\.updated\} data-hace/);
  assert.match(fuente, /x\.author/);
  assert.match(fuente, /href=\{x\.commitUrl\}/);
  assert.match(fuente, /min-block-size:\s*44px/);
});
