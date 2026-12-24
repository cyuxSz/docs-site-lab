// Lote R2 · Panel /admin/proyectos/ y soporte de proyectos solo-hardware:
// pruebas unitarias de lógica pura, soporte en data.ts y páginas de proyecto, pruebas estáticas y DOM con jsdom.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const exists = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const modulo = (p) => import(p).catch(() => ({}));
const fn = (mod, name, archivo) => (...args) => {
  assert.equal(typeof mod[name], "function", `falta ${archivo} → ${name}`);
  return mod[name](...args);
};

const LIB_PATH = "src/lib/admin-proyectos.ts";
const SCRIPT_PATH = "src/scripts/admin-proyectos.ts";
const PAGE_PATH = "src/pages/admin/proyectos.astro";
const DATA_PATH = "src/lib/data.ts";
const CSS_PATH = "src/styles/global.css";

const lib = await modulo("../src/lib/admin-proyectos.ts");
const dataMod = await modulo("../src/lib/data.ts");

// ---------- 1. Lógica pura: validadores de id, repo, rama, hex y editores ----------
test("RE_PROYECTO_ID e idProyectoValido: validan slugs minúsculos de 1..64 caracteres", () => {
  assert.ok(lib.RE_PROYECTO_ID instanceof RegExp, "falta RE_PROYECTO_ID");
  const validar = fn(lib, "idProyectoValido", LIB_PATH);

  for (const ok of ["a", "uuv", "dron-mecanica", "rover-2026", "0", "a".repeat(64)]) {
    assert.equal(validar(ok), true, `debe aceptar ${ok}`);
  }
  for (const mal of ["", "-uuv", "UUV", "usv_sw", "con espacio", "a/b", "a.b", "a".repeat(65), null, undefined, 42]) {
    assert.equal(validar(mal), false, `debe rechazar ${String(mal)}`);
  }
});

test("repoValido y ramaValida: validan formato owner/nombre y rama segura", () => {
  const repoOk = fn(lib, "repoValido", LIB_PATH);
  const ramaOk = fn(lib, "ramaValida", LIB_PATH);

  for (const ok of ["vanttec/uuv_software", "cyuxSz/docs-site-lab", "org-1/repo.v2"]) {
    assert.equal(repoOk(ok), true, `repo válido: ${ok}`);
  }
  for (const mal of ["", "solo-repo", "a/b/c", "-owner/repo", "owner/.", "owner/..", "owner/../x", "https://github.com/o/r", "o/r espacio", null]) {
    assert.equal(repoOk(mal), false, `repo inválido: ${String(mal)}`);
  }

  for (const ok of ["main", "develop", "feat/docs-v2", "release_1.0"]) {
    assert.equal(ramaOk(ok), true, `rama válida: ${ok}`);
  }
  for (const mal of ["", "/main", "main/", "a..b", "a//b", "rama.lock", "rama espacio", null]) {
    assert.equal(ramaOk(mal), false, `rama inválida: ${String(mal)}`);
  }
});

test("hexValido, normalizarHex y hexParaColorInput: validan y sincronizan #RRGGBB", () => {
  const hexOk = fn(lib, "hexValido", LIB_PATH);
  const norm = fn(lib, "normalizarHex", LIB_PATH);
  const colorIn = fn(lib, "hexParaColorInput", LIB_PATH);

  assert.equal(hexOk("#49C1D2"), true);
  assert.equal(hexOk("#0491ad"), true);
  assert.equal(hexOk("#123"), false);
  assert.equal(hexOk("49C1D2"), false);
  assert.equal(hexOk("#GGGGGG"), false);

  assert.equal(norm("#49c1d2"), "#49C1D2");
  assert.equal(norm(" 0491ad "), "#0491AD");
  assert.equal(norm("#123"), null);

  assert.equal(colorIn("#49C1D2", "#000000"), "#49c1d2");
  assert.equal(colorIn("invalido", "#49C1D2"), "#49c1d2");
});

test("parsearEditores: acepta lista vacía o logins separados por coma y rechaza inválidos", () => {
  const parsear = fn(lib, "parsearEditores", LIB_PATH);

  assert.deepEqual(parsear(""), { ok: true, editores: [] });
  assert.deepEqual(parsear("   "), { ok: true, editores: [] });
  assert.deepEqual(parsear("ana, beto"), { ok: true, editores: ["ana", "beto"] });
  assert.deepEqual(parsear("@ana, beto, Ana, "), { ok: true, editores: ["ana", "beto"] });

  const malo = parsear("ana, -invalido, con espacio");
  assert.equal(malo.ok, false);
  assert.deepEqual(malo.invalidos, ["-invalido", "con espacio"]);
  assert.match(malo.error, /-invalido/);
});

// ---------- 2. Validación completa del formulario y construcción de payloads ----------
const BASE_FORM = {
  id: "usv",
  nombre: "USV · usv_software",
  resumen: "Vehículo de superficie autónomo.",
  repo: "vanttec/usv_software",
  rama: "main",
  soloHardware: false,
  kind: "superficie",
  tagline: "Vehículo de superficie",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["electronica"],
  editores: "ana, beto",
  estado: "borrador",
};

test("validarFormularioProyecto y cuerpoCrearProyecto: validan repo, solo-hardware sin disciplinas y arman payload", () => {
  const validar = fn(lib, "validarFormularioProyecto", LIB_PATH);
  const crear = fn(lib, "cuerpoCrearProyecto", LIB_PATH);

  const okRepo = validar({ ...BASE_FORM, disciplinas: [] });
  assert.equal(okRepo.ok, true, "con repo se permiten 0 disciplinas (solo software)");
  assert.deepEqual(okRepo.cuerpo, {
    id: "usv",
    nombre: "USV · usv_software",
    resumen: "Vehículo de superficie autónomo.",
    repo: "vanttec/usv_software",
    rama: "main",
    soloHardware: false,
    kind: "superficie",
    tagline: "Vehículo de superficie",
    theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
    disciplinas: [],
    editores: ["ana", "beto"],
    estado: "borrador",
  });

  const sinDisc = validar({ ...BASE_FORM, repo: "", soloHardware: true, disciplinas: [] });
  assert.equal(sinDisc.ok, false, "solo-hardware sin disciplinas debe fallar");
  assert.equal(sinDisc.campo, "disciplinas");

  const sinDiscRepoVacio = validar({ ...BASE_FORM, repo: "   ", soloHardware: false, disciplinas: [] });
  assert.equal(sinDiscRepoVacio.ok, false, "repo vacío implica solo-hardware y exige disciplina");

  const okHw = validar({
    ...BASE_FORM,
    id: "dron-hw",
    nombre: "Dron · mecánica",
    repo: "",
    rama: "develop",
    soloHardware: false,
    kind: "aereo",
    disciplinas: ["mecanica"],
  });
  assert.equal(okHw.ok, true);
  assert.equal(okHw.cuerpo.soloHardware, true);
  assert.equal(okHw.cuerpo.repo, "");
  assert.equal(okHw.cuerpo.rama, "");
  assert.deepEqual(okHw.cuerpo.disciplinas, ["mecanica"]);

  assert.equal(validar({ ...BASE_FORM, id: "MAL_ID" }).ok, false);
  assert.equal(validar({ ...BASE_FORM, id: "admin" }).ok, false, "id reservado rechazado");
  assert.equal(validar({ ...BASE_FORM, nombre: "" }).ok, false);
  assert.equal(validar({ ...BASE_FORM, resumen: "" }).ok, false);
  assert.equal(validar({ ...BASE_FORM, repo: "sin-owner" }).ok, false);
  assert.equal(validar({ ...BASE_FORM, rama: "a..b" }).ok, false);
  assert.equal(validar({ ...BASE_FORM, theme: { ...BASE_FORM.theme, accent: "#123" } }).ok, false);
  assert.equal(validar({ ...BASE_FORM, editores: "ana, malo login" }).ok, false);

  const payload = crear({ ...BASE_FORM, editores: ["ana", "beto"] });
  assert.equal(payload.id, "usv");
  assert.equal(payload.kind, "superficie");
  assert.deepEqual(payload.editores, ["ana", "beto"]);
});

test("helpers de escritura y mensajes de error: cubren POST, PATCH, publicar, 409, 429, 503 y red", () => {
  const opts = fn(lib, "opcionesEscrituraProyecto", LIB_PATH);
  const estado = fn(lib, "cuerpoEstadoProyecto", LIB_PATH);
  assert.equal(lib.cuerpoEliminarProyecto, undefined, "el panel ya no arma un DELETE: no existe cuerpoEliminarProyecto");
  const publicar = fn(lib, "cuerpoPublicarProyecto", LIB_PATH);
  const err = fn(lib, "mensajeErrorProyectos", LIB_PATH);

  const init = opts("PATCH", { id: "usv", estado: "activo" });
  assert.equal(init.method, "PATCH");
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.cache, "no-store");
  const initPost = opts("POST", { proyecto: "usv" });
  assert.equal(initPost.method, "POST");
  assert.equal(initPost.credentials, "same-origin");
  assert.equal(initPost.cache, "no-store");
  assert.deepEqual(JSON.parse(initPost.body), { proyecto: "usv" });

  assert.deepEqual(estado("usv", "activo"), { id: "usv", estado: "activo" });
  assert.deepEqual(publicar("usv"), { proyecto: "usv" });

  assert.match(err(401), /sesión/i);
  assert.match(err(403), /administr/i);
  assert.match(err(404, { contexto: "publicar" }), /existe|eliminado/i);
  assert.match(err(409), /existe/i);
  assert.match(err(429, { retryAfter: "12" }), /12 s/);
  assert.match(err(503), /configurada/i);
  assert.match(err("red"), /conectar/i);
  assert.equal(err(400, { servidor: "Id ya usado" }), "Id ya usado");
});

// ---------- 3. Checklist exacta: con repo vs solo-hardware ----------
test("checklistProyecto: con repo incluye kit-proyecto.mjs, /generar-wiki, PROMPT-WIKI.md, importar-notion.mjs, Publicar y enlaces", () => {
  const checklist = fn(lib, "checklistProyecto", LIB_PATH);

  const conRepo = checklist({
    id: "usv",
    nombre: "USV · usv_software",
    repo: "vanttec/usv_software",
    rama: "main",
    disciplinas: ["electronica"],
    estado: "borrador",
  });
  assert.equal(conRepo.soloHardware, false);
  const txtRepo = JSON.stringify(conRepo);
  assert.ok(txtRepo.includes("node tools/kit-proyecto.mjs vanttec/usv_software --id usv"), "comando exacto de kit-proyecto");
  assert.ok(txtRepo.includes("/generar-wiki"), "incluye /generar-wiki");
  assert.ok(txtRepo.includes("PROMPT-WIKI.md"), "incluye PROMPT-WIKI.md");
  assert.ok(txtRepo.includes("tools/importar-notion.mjs"), "incluye tools/importar-notion.mjs");
  assert.match(txtRepo, /Publicar/);
  assert.ok(txtRepo.includes("/usv/auditoria/"), "incluye /usv/auditoria/");
  assert.ok(txtRepo.includes("/admin/"), "incluye /admin/");

  const soloHw = checklist({
    id: "dron-hw",
    nombre: "Dron · mecánica",
    repo: "",
    soloHardware: true,
    disciplinas: ["mecanica"],
    estado: "borrador",
  });
  assert.equal(soloHw.soloHardware, true);
  const txtHw = JSON.stringify(soloHw);
  assert.ok(!txtHw.includes("kit-proyecto.mjs"), "solo-hardware no usa kit-proyecto.mjs");
  assert.ok(!txtHw.includes("/generar-wiki"), "solo-hardware no genera wiki de código");
  assert.ok(!txtHw.includes("PROMPT-WIKI.md"), "solo-hardware no usa PROMPT-WIKI.md");
  assert.ok(txtHw.includes("/admin/"), "incluye /admin/");
  assert.ok(txtHw.includes("/dron-hw/mecanica/"), "incluye ruta de disciplina");
  assert.ok(txtHw.includes("tools/importar-notion.mjs"), "incluye importar-notion.mjs");
  assert.ok(txtHw.includes("/dron-hw/auditoria/"), "incluye /dron-hw/auditoria/");
});

test("normalizarRespuestaProyectos: normaliza proyectosRegistro y separa projects.json sin duplicar", () => {
  const norm = fn(lib, "normalizarRespuestaProyectos", LIB_PATH);
  const res = norm(
    {
      yo: "cyuxSz",
      proyectosRegistro: [
        {
          id: "dron-hw",
          nombre: "Dron · mecánica",
          resumen: "Chasis y brazos",
          repo: "",
          soloHardware: true,
          kind: "aereo",
          theme: { accent: "#49c1d2", deep: "#0491ad", warm: "#f0900d" },
          disciplinas: { mecanica: { plantilla: "mecanica", editores: ["ana"] } },
          estado: "borrador",
        },
      ],
      proyectosEstaticos: [{ id: "uuv", nombre: "UUV · uuv_software", repo: "cyuxSz/uuv-docs-lab", rama: "main", disciplinas: ["electronica", "mecanica"] }],
    },
    [{ id: "uuv", name: "UUV · uuv_software", repo: "cyuxSz/uuv-docs-lab", branch: "main", disciplinas: ["electronica", "mecanica"] }],
  );

  assert.equal(res.registro.length, 1);
  assert.equal(res.registro[0].soloHardware, true);
  assert.deepEqual(res.registro[0].disciplinas, ["mecanica"]);
  assert.equal(res.registro[0].theme.accent, "#49C1D2");
  assert.equal(res.base.length, 1);
  assert.equal(res.base[0].id, "uuv");
});

// ---------- 4. Soporte solo-hardware en src/lib/data.ts y src/pages/[project]/* ----------
test("data.ts tarjetasCaratula: proyecto solo-hardware omite software y conserva orden de disciplinas; con repo conserva software", () => {
  const tarjetas = fn(dataMod, "tarjetasCaratula", DATA_PATH);

  const hwUno = tarjetas({ id: "dron", repo: "", soloHardware: true, disciplinas: { mecanica: { plantilla: "mecanica", editores: [] } } });
  assert.deepEqual(
    hwUno.map((t) => t.id),
    ["mecanica"],
  );

  const hwDosPorRepoVacio = tarjetas({
    id: "arm",
    repo: "",
    disciplinas: { mecanica: { plantilla: "mecanica", editores: [] }, electronica: { plantilla: "electronica", editores: [] } },
  });
  assert.deepEqual(
    hwDosPorRepoVacio.map((t) => t.id),
    ["electronica", "mecanica"],
  );

  const conRepo = tarjetas({ id: "uuv", repo: "vanttec/uuv_software", disciplinas: { mecanica: { plantilla: "mecanica", editores: [] } } });
  assert.deepEqual(
    conRepo.map((t) => t.id),
    ["software", "mecanica"],
  );

  const sinRepoExplicitado = tarjetas({ id: "uuv", disciplinas: { mecanica: { plantilla: "mecanica", editores: [] } } });
  assert.deepEqual(
    sinRepoExplicitado.map((t) => t.id),
    ["software", "mecanica"],
  );
});

test("src/lib/data.ts y src/pages/[project]/*: tipo opcional y filtrado solo-hardware en rutas de software", () => {
  const dataSrc = read(DATA_PATH);
  assert.match(dataSrc, /repo\?:\s*string;/);
  assert.match(dataSrc, /branch\?:\s*string;/);
  assert.match(dataSrc, /soloHardware\?:\s*boolean;/);

  const idxSrc = read("src/pages/[project]/index.astro");
  assert.doesNotMatch(idxSrc, /conSoloSoftware|data-caratula-redirige/);

  for (const pag of ["src/pages/[project]/software.astro", "src/pages/[project]/grafo.astro", "src/pages/[project]/novedades.astro"]) {
    const s = read(pag);
    const paths = s.slice(s.indexOf("getStaticPaths"), s.indexOf("}", s.indexOf("getStaticPaths")) + 1);
    assert.match(paths, /builtProjects\(\)\.filter\(\(p\)\s*=>\s*Boolean\(p\.repo\)\)/, `${pag} debe filtrar por Boolean(p.repo)`);
  }

  const swSrc = read("src/pages/[project]/software.astro");
  assert.match(swSrc, /p\.repoUrl\s*&&\s*p\.sha/);
});

// ---------- 5. Pruebas estáticas: Astro, script, lib y CSS ----------
test("src/pages/admin/proyectos.astro: estructura Base, main#contenido, enlaces, formulario, diálogo y sin inline", () => {
  assert.ok(exists(PAGE_PATH), `falta ${PAGE_PATH}`);
  const src = read(PAGE_PATH);

  assert.match(src, /import Base from ["']\.\.\/\.\.\/layouts\/Base\.astro["']/);
  assert.match(src, /<Base\b/);
  assert.match(src, /<main\b[^>]*id="contenido"[^>]*>/);
  assert.match(src, /<main\b[^>]*tabindex="-1"[^>]*>/);
  assert.match(src, /<main\b[^>]*class="[^"]*\bcontainer\b[^"]*\bnarrow\b[^"]*\badmin-pagina\b[^"]*"[^>]*>/);
  assert.match(src, /<main\b[^>]*data-pagefind-ignore="all"[^>]*>/);

  assert.match(src, /href="\/admin\/"[^>]*>[^<]*Panel de editores/);
  assert.match(src, /href="\/guia\/agregar-proyecto\/"[^>]*>[^<]*Tutorial: agregar proyecto/);

  for (const val of ["submarino", "superficie", "aereo", "rover", "generico"]) {
    assert.match(src, new RegExp(`<option value="${val}"`));
  }
  assert.match(src, /<option value="borrador"/);
  assert.match(src, /<option value="activo"/);
  assert.match(src, /class="btn btn-primary"/);
  assert.match(src, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b[^"]*"[^>]*id="borrado-dialogo"/);
  assert.match(src, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b[^"]*"[^>]*id="borrado-confirmar"/);
  assert.match(src, /import\s+["']\.\.\/\.\.\/scripts\/admin-proyectos["']/);

  assert.doesNotMatch(src, /is:inline|set:html|\bstyle=/);
  assert.doesNotMatch(src, /diseno|vercel|upstash/i);
});

test("src/scripts/admin-proyectos.ts y src/lib/admin-proyectos.ts: DOM seguro y sin palabras prohibidas", () => {
  assert.ok(exists(SCRIPT_PATH), `falta ${SCRIPT_PATH}`);
  assert.ok(exists(LIB_PATH), `falta ${LIB_PATH}`);

  const scriptSrc = read(SCRIPT_PATH);
  assert.match(scriptSrc, /from\s+["']\.\.\/lib\/admin-proyectos(\.ts)?["']/);
  assert.match(scriptSrc, /credentials:\s*["']same-origin["']|opcionesEscrituraProyecto/);
  assert.match(scriptSrc, /cache:\s*["']no-store["']|opcionesEscrituraProyecto/);
  assert.match(scriptSrc, /textContent/);
  assert.match(scriptSrc, /createElement/);
  assert.match(scriptSrc, /showModal\(/);
  assert.doesNotMatch(scriptSrc, /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/);
  assert.doesNotMatch(scriptSrc, /diseno|vercel|upstash/i);

  const libSrc = read(LIB_PATH);
  assert.doesNotMatch(libSrc, /document\.|window\.|HTMLElement|innerHTML/);
  assert.doesNotMatch(libSrc, /diseno|vercel|upstash/i);
});

test("src/styles/global.css: reglas R2 (.admin-proy-*, .admin-checklist*, .admin-swatches*) usan solo tokens var(--...)", () => {
  const css = read(CSS_PATH);
  const idx = css.indexOf("/* R2 · Proyectos");
  assert.ok(idx > 0, "falta el bloque R2 al final de global.css");
  const bloque = css.slice(idx);

  assert.match(bloque, /\.admin-proy-/);
  assert.match(bloque, /\.admin-checklist/);
  assert.match(bloque, /\.admin-swatches/);
  assert.doesNotMatch(bloque, /#[0-9a-fA-F]{3,8}\b/, "sin colores hex en bloque R2");
  assert.doesNotMatch(bloque, /\brgba?\(/i, "sin rgba()/rgb() en bloque R2");
  assert.match(bloque, /var\(--/);
  assert.match(bloque, /min-height:\s*44px/);
  assert.match(bloque, /@media\s*\(max-width:\s*600px\)/);
  assert.doesNotMatch(bloque, /diseno|vercel|upstash/i);
});

// ---------- 6. Integración DOM real con jsdom sobre la plantilla de admin/proyectos.astro ----------
const PROYECTOS_BASE_DEMO = [
  { id: "uuv", name: "UUV · uuv_software", summary: "Submarino", repo: "cyuxSz/uuv-docs-lab", branch: "main", disciplinas: ["electronica", "mecanica"] },
];

function montarProyectosDom() {
  const astro = read(PAGE_PATH).replace(/^---[^]*?---/, "");
  const matchMain = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(matchMain, "debe extraer el marcado principal de admin/proyectos.astro");
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${matchMain[0]}</body></html>`, {
    url: "https://docs.example/admin/proyectos/",
  });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const root = w.document.querySelector("[data-admin-proyectos]");
  assert.ok(root, "falta [data-admin-proyectos]");
  root.dataset.proyectosBase = JSON.stringify(PROYECTOS_BASE_DEMO);
  return { w, doc: w.document, root };
}

test("DOM admin-proyectos.ts: con 403 muestra error y mantiene contenido oculto", async () => {
  const mod = await import("../src/scripts/admin-proyectos.ts");
  const iniciar = fn(mod, "iniciarAdminProyectos", SCRIPT_PATH);
  const { doc, root } = montarProyectosDom();

  await iniciar(root, {
    fetchFn: async () => new Response(JSON.stringify({ error: "Solo admins" }), { status: 403, headers: { "content-type": "application/json" } }),
  });

  assert.equal(doc.querySelector("[data-admin-contenido]").hidden, true);
  assert.equal(doc.querySelector("[data-admin-error]").hidden, false);
  assert.match(doc.querySelector("[data-admin-error]").textContent, /administr/i);
});

test("DOM admin-proyectos.ts: crear con repo muestra checklist con kit-proyecto y Copiar; solo-hw sin disciplinas da error local", async () => {
  const mod = await import("../src/scripts/admin-proyectos.ts");
  const iniciar = fn(mod, "iniciarAdminProyectos", SCRIPT_PATH);
  const { w, doc, root } = montarProyectosDom();

  const llamadas = [];
  const registro = [];
  const copiados = [];
  w.navigator.clipboard = {
    async writeText(txt) {
      copiados.push(txt);
    },
  };

  const fetchMock = async (url, init = {}) => {
    llamadas.push({ url: String(url), method: init.method || "GET", init });
    if (String(url) === "/api/admin/proyectos" && (!init.method || init.method === "GET")) {
      return new Response(JSON.stringify({ yo: "cyuxSz", proyectosRegistro: registro, proyectosJson: PROYECTOS_BASE_DEMO }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (String(url) === "/api/admin/proyectos" && init.method === "POST") {
      const body = JSON.parse(init.body);
      const creado = { ...body, creadoPor: "cyuxSz", creado: "2026-12-01T12:00:00Z" };
      registro.push(creado);
      return new Response(JSON.stringify({ proyecto: creado }), { status: 201, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "No encontrado" }), { status: 404 });
  };

  await iniciar(root, { fetchFn: fetchMock });

  assert.equal(doc.querySelector("[data-admin-contenido]").hidden, false);
  assert.equal(llamadas[0].init.credentials, "same-origin");
  assert.equal(llamadas[0].init.cache, "no-store");

  // Lista solo lectura de projects.json
  const baseItems = [...doc.querySelectorAll("[data-admin-lista-base] > li")];
  assert.equal(baseItems.length, 1);
  assert.match(baseItems[0].textContent, /UUV · uuv_software/);
  assert.equal(baseItems[0].querySelector("[data-admin-papelera-btn]"), null);
  assert.equal(baseItems[0].querySelector("[data-admin-estado-btn]"), null);

  // Estado inicial: rama deshabilitada cuando repo está vacío; al escribir repo se habilita; solo-hw la deshabilita
  const inputRepo = doc.querySelector("#proy-repo");
  const inputRama = doc.querySelector("#proy-rama");
  const chkSoloHw = doc.querySelector("#proy-solo-hardware");
  assert.equal(inputRama.disabled, true);
  assert.equal(inputRama.value, "main");

  // Sincronización de color + hex
  const hexAccent = doc.querySelector("#proy-hex-accent");
  const colAccent = doc.querySelector("#proy-color-accent");
  hexAccent.value = "#112233";
  hexAccent.dispatchEvent(new w.Event("input"));
  assert.equal(colAccent.value, "#112233");
  colAccent.value = "#445566";
  colAccent.dispatchEvent(new w.Event("input"));
  assert.equal(hexAccent.value, "#445566");

  // Paleta: rellena los tres colores, y tocar uno la deja como personalizada
  const paleta = doc.querySelector("#proy-paleta");
  assert.equal(paleta.value, "", "un color propio es una paleta personalizada");
  const verde = [...paleta.options].find((o) => o.textContent === "Verde").value;
  paleta.value = verde;
  paleta.dispatchEvent(new w.Event("change"));
  assert.equal(["accent", "deep", "warm"].map((c) => doc.querySelector(`#proy-hex-${c}`).value).join(" "), verde);
  assert.equal(colAccent.value, verde.slice(0, 7).toLowerCase());
  colAccent.value = "#445566";
  colAccent.dispatchEvent(new w.Event("input"));
  assert.equal(paleta.value, "");

  // Solo-hardware sin disciplinas → error local sin fetch
  doc.querySelector("#proy-id").value = "dron-hw";
  doc.querySelector("#proy-nombre").value = "Dron · mecánica";
  doc.querySelector("#proy-resumen").value = "Dron solo hardware";
  chkSoloHw.checked = true;
  chkSoloHw.dispatchEvent(new w.Event("change"));
  assert.equal(inputRepo.disabled, true);
  assert.equal(inputRama.disabled, true);
  doc.querySelector("[data-admin-proy-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(llamadas.filter((c) => c.method === "POST").length, 0, "no envía POST sin disciplinas en solo-hardware");
  assert.equal(doc.querySelector("[data-admin-proy-error]").hidden, false);
  assert.match(doc.querySelector("[data-admin-proy-error]").textContent, /disciplina/i);

  // Desmarcar solo-hardware y crear proyecto con repo
  chkSoloHw.checked = false;
  chkSoloHw.dispatchEvent(new w.Event("change"));
  inputRepo.value = "vanttec/usv_software";
  inputRepo.dispatchEvent(new w.Event("input"));
  assert.equal(inputRama.disabled, false);

  doc.querySelector("#proy-id").value = "usv";
  doc.querySelector("#proy-nombre").value = "USV · usv_software";
  doc.querySelector("#proy-resumen").value = "Vehículo de superficie";
  doc.querySelector("#proy-tipo").value = "superficie";
  doc.querySelector("#proy-disc-electronica").checked = true;
  doc.querySelector("#proy-editores").value = "ana, beto";
  doc.querySelector("[data-admin-proy-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await new Promise((r) => setTimeout(r, 25));

  const post = llamadas.find((c) => c.method === "POST");
  assert.ok(post, "envía POST /api/admin/proyectos");
  const body = JSON.parse(post.init.body);
  assert.equal(body.id, "usv");
  assert.equal(body.repo, "vanttec/usv_software");
  assert.equal(body.rama, "main");
  assert.equal(body.soloHardware, false);
  assert.deepEqual(body.editores, ["ana", "beto"]);

  // Checklist visible con comandos exactos y botón Copiar
  const checklistZona = doc.querySelector("[data-admin-checklist-zona]");
  assert.equal(checklistZona.hidden, false);
  assert.match(checklistZona.textContent, /node tools\/kit-proyecto\.mjs vanttec\/usv_software --id usv/);
  assert.match(checklistZona.textContent, /\/generar-wiki/);
  assert.match(checklistZona.textContent, /PROMPT-WIKI\.md/);
  assert.match(checklistZona.textContent, /tools\/importar-notion\.mjs/);
  assert.match(checklistZona.textContent, /\/usv\/auditoria\//);
  assert.match(checklistZona.textContent, /\/admin\//);

  const btnCopiar = checklistZona.querySelector("[data-admin-copiar]");
  assert.ok(btnCopiar, "tiene botón Copiar");
  btnCopiar.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(copiados[0], "node tools/kit-proyecto.mjs vanttec/usv_software --id usv");
});

test("DOM admin-proyectos.ts: Publicar (sin/con token), PATCH estado, mandar a la papelera con el diálogo de tres pasos y fallback Copiar sin clipboard", async () => {
  const mod = await import("../src/scripts/admin-proyectos.ts");
  const iniciar = fn(mod, "iniciarAdminProyectos", SCRIPT_PATH);
  const { w, doc, root } = montarProyectosDom();

  // Simular ausencia de navigator.clipboard
  Object.defineProperty(w.navigator, "clipboard", { value: undefined, configurable: true });
  let comandoExec = null;
  doc.execCommand = (cmd) => {
    comandoExec = cmd;
    return true;
  };

  const llamadas = [];
  let respuestaPublicar = { publicado: false, mensaje: "Se publicará en el próximo despliegue" };
  let registro = [
    {
      id: "usv",
      nombre: "USV · usv_software",
      resumen: "Barco",
      repo: "vanttec/usv_software",
      rama: "main",
      soloHardware: false,
      kind: "superficie",
      theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
      disciplinas: ["electronica"],
      editores: ["ana"],
      estado: "borrador",
    },
  ];

  // El servidor de mentira trata a quien mira como propietario: su solicitud manda el proyecto directo a la papelera.
  let papelera = [];
  const fetchMock = async (url, init = {}) => {
    llamadas.push({ url: String(url), method: init.method || "GET", init });
    if (String(url) === "/api/admin/proyectos" && (!init.method || init.method === "GET")) {
      const proyectosRegistro = registro.map((p) => (papelera.some((x) => x.proyecto === p.id) ? { ...p, estado: "papelera" } : p));
      return new Response(JSON.stringify({ yo: "cyuxSz", proyectosRegistro, proyectosJson: PROYECTOS_BASE_DEMO }), { status: 200 });
    }
    if (String(url) === "/api/borrado" && (!init.method || init.method === "GET")) {
      return new Response(JSON.stringify({ yo: "cyuxSz", esPropietario: true, necesarias: 3, papelera, solicitudes: [] }), { status: 200 });
    }
    if (String(url) === "/api/borrado" && init.method === "POST") {
      const b = JSON.parse(init.body);
      const p = registro.find((x) => x.id === b.proyecto);
      if (!p) return new Response(JSON.stringify({ error: "Proyecto no encontrado" }), { status: 404 });
      if (b.accion !== "solicitar" || b.confirmacion !== b.proyecto) {
        return new Response(JSON.stringify({ error: "Escribe el identificador exacto del proyecto para confirmar" }), { status: 400 });
      }
      papelera = [...papelera, { proyecto: p.id, nombre: p.nombre, estadoPrevio: p.estado, enviadoPor: "cyuxSz", enviado: Date.now(), via: "propietario" }];
      return new Response(JSON.stringify({ papelera: true, estadoPrevio: p.estado, saleEnProximoDespliegue: false }), { status: 200 });
    }
    if (String(url) === "/api/admin/proyectos" && init.method === "PATCH") {
      const b = JSON.parse(init.body);
      registro = registro.map((p) => (p.id === b.id ? { ...p, estado: b.estado } : p));
      return new Response(JSON.stringify({ proyecto: registro[0] }), { status: 200 });
    }
    if (String(url) === "/api/admin/proyectos/publicar" && init.method === "POST") {
      return new Response(JSON.stringify(respuestaPublicar), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "No encontrado" }), { status: 404 });
  };

  await iniciar(root, { fetchFn: fetchMock });

  // Borrador: no tiene Publicar, sí tiene Activar, Ver checklist y Mandar a la papelera
  assert.equal(doc.querySelector("[data-admin-publicar-btn]"), null, "un borrador no muestra Publicar");
  const btnPapeleraBorrador = doc.querySelector("[data-admin-papelera-btn]");
  assert.ok(btnPapeleraBorrador, "un borrador muestra Mandar a la papelera");
  assert.equal(btnPapeleraBorrador.textContent.trim(), "Mandar a la papelera");
  assert.equal(doc.querySelector("[data-admin-borrar-btn]"), null, "el botón Borrar ya no existe");

  // Ver checklist y probar fallback Copiar sin navigator.clipboard
  doc.querySelector("[data-admin-checklist-btn]").click();
  const checklistZona = doc.querySelector("[data-admin-checklist-zona]");
  assert.equal(checklistZona.hidden, false);
  checklistZona.querySelector("[data-admin-copiar]").click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(comandoExec, "copy");

  // Activar vía PATCH
  doc.querySelector("[data-admin-estado-btn]").click();
  await new Promise((r) => setTimeout(r, 25));
  const patchActivo = llamadas.find((c) => c.method === "PATCH");
  assert.ok(patchActivo);
  assert.deepEqual(JSON.parse(patchActivo.init.body), { id: "usv", estado: "activo" });

  // Activo: ahora muestra Publicar y conserva Mandar a la papelera
  const btnPapeleraActivo = doc.querySelector("[data-admin-papelera-btn]");
  assert.ok(btnPapeleraActivo, "un activo también se puede mandar a la papelera");
  assert.equal(btnPapeleraActivo.textContent.trim(), "Mandar a la papelera");
  assert.equal(doc.querySelector("[data-admin-borrar-btn]"), null);
  const btnPublicar = doc.querySelector("[data-admin-publicar-btn]");
  assert.ok(btnPublicar, "un activo muestra Publicar");

  // Publicar sin token → { publicado: false, mensaje }
  btnPublicar.click();
  await new Promise((r) => setTimeout(r, 25));
  const pubCall = llamadas.find((c) => c.url === "/api/admin/proyectos/publicar");
  assert.ok(pubCall);
  assert.deepEqual(JSON.parse(pubCall.init.body), { proyecto: "usv" });
  assert.match(doc.querySelector("[data-admin-aviso]").textContent, /Se publicará en el próximo despliegue/);

  // Publicar con token → { publicado: true }
  respuestaPublicar = { publicado: true };
  doc.querySelector("[data-admin-publicar-btn]").click();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(doc.querySelector("[data-admin-exito]").hidden, false);
  assert.match(doc.querySelector("[data-admin-exito]").textContent, /publicad|despliegue/i);

  // Pasar de vuelta a borrador y mandar a la papelera con el diálogo de tres pasos
  doc.querySelector("[data-admin-estado-btn]").click();
  await new Promise((r) => setTimeout(r, 25));
  const escriturasBorrado = () => llamadas.filter((c) => c.url === "/api/borrado" && c.method !== "GET");
  doc.querySelector("[data-admin-papelera-btn]").click();
  const dlg = doc.querySelector("#borrado-dialogo");
  assert.equal(dlg.open, true);
  assert.equal(dlg.dataset.paso, "1", "se abre en el paso 1");
  assert.match(doc.querySelector("[data-borrado-texto]").textContent, /usv/);
  assert.deepEqual(escriturasBorrado(), [], "abrir el diálogo no envía nada");

  const seguir = doc.querySelector("[data-borrado-seguir]");
  const final = doc.querySelector("[data-borrado-final]");
  assert.equal(final.hidden, true, "en el paso 1 no hay botón final");
  seguir.click();
  assert.equal(dlg.dataset.paso, "2");
  assert.equal(seguir.disabled, true, "sin el identificador tecleado no se continúa");
  const campo = doc.querySelector("[data-borrado-input]");
  assert.equal(campo.value, "", "el identificador no viene escrito");
  campo.value = "usv";
  campo.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(seguir.disabled, false);
  seguir.click();
  assert.equal(dlg.dataset.paso, "3");
  assert.equal(final.hidden, false);
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(escriturasBorrado(), [], "hasta el botón final no sale ninguna petición");

  final.click();
  await new Promise((r) => setTimeout(r, 25));
  const posts = escriturasBorrado();
  assert.equal(posts.length, 1, "una sola petición");
  assert.equal(posts[0].method, "POST");
  assert.deepEqual(JSON.parse(posts[0].init.body), { proyecto: "usv", accion: "solicitar", confirmacion: "usv" });
  assert.equal(llamadas.some((c) => c.method === "DELETE"), false, "ninguna llamada DELETE");
  assert.equal(dlg.open, false);
  assert.equal(doc.querySelectorAll("[data-admin-lista-registro] > li").length, 0);
  assert.equal(doc.querySelectorAll("[data-admin-lista-papelera] > li").length, 1, "el proyecto pasa a la sección Papelera");
});
