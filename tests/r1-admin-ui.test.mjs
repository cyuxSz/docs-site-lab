// Lote R1 · Panel de administración de editores (/admin/): pruebas unitarias de lógica pura, estáticas de plantilla/script/CSS y DOM.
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

const LIB_PATH = "src/lib/admin-roles.ts";
const SCRIPT_PATH = "src/scripts/admin-roles.ts";
const PAGE_PATH = "src/pages/admin/index.astro";
const CSS_PATH = "src/styles/global.css";

const lib = await modulo("../src/lib/admin-roles.ts");

// ---------- 1. Lógica pura: validación de login y limpieza ----------
test("RE_LOGIN y loginValido: aceptan logins válidos de GitHub y rechazan los inválidos", () => {
  assert.ok(lib.RE_LOGIN instanceof RegExp, "falta RE_LOGIN");
  const validar = fn(lib, "loginValido", LIB_PATH);
  const limpiar = fn(lib, "limpiarLogin", LIB_PATH);

  for (const ok of ["a", "cyuxSz", "user-123", "A".repeat(39), "vanttec-bot"]) {
    assert.equal(validar(ok), true, `debe aceptar ${ok}`);
  }
  for (const mal of ["", "-inicio", "con espacio", "user@mail.com", "@cyuxSz", "a".repeat(40), "a_b", "a/b", null, undefined, 123]) {
    assert.equal(validar(mal), false, `debe rechazar ${String(mal)}`);
  }

  assert.equal(limpiar("  @cyuxSz  "), "cyuxSz");
  assert.equal(limpiar("ana"), "ana");
  assert.equal(limpiar("@@doble"), "@doble");
  assert.equal(limpiar(null), "");
});

// ---------- 2. Construcción de URLs y avatares seguros bajo CSP ----------
test("urlRoles, urlBuscarUsuario y urlAvatarUsuario: construyen rutas proxy same-origin", () => {
  const urlRoles = fn(lib, "urlRoles", LIB_PATH);
  const urlBuscar = fn(lib, "urlBuscarUsuario", LIB_PATH);
  const urlAvatar = fn(lib, "urlAvatarUsuario", LIB_PATH);

  assert.equal(urlRoles(), "/api/admin/roles");
  assert.equal(urlBuscar(" @cyuxSz "), "/api/admin/roles?buscar=cyuxSz");
  assert.equal(urlBuscar("a/b"), "/api/admin/roles?buscar=a%2Fb");
  assert.equal(urlAvatar(" @ana "), "/api/admin/roles?avatar=ana");
  assert.equal(urlAvatar("a?b=1"), "/api/admin/roles?avatar=a%3Fb%3D1");
});

test("resolverAvatarUrl e inicialesUsuario: solo URLs locales seguras y fallback con iniciales", () => {
  const resolver = fn(lib, "resolverAvatarUrl", LIB_PATH);
  const iniciales = fn(lib, "inicialesUsuario", LIB_PATH);

  assert.equal(resolver("/api/admin/roles?avatar=cyuxSz", "cyuxSz"), "/api/admin/roles?avatar=cyuxSz");
  assert.equal(resolver("https://avatars.githubusercontent.com/u/1?v=4", "cyuxSz"), "/api/admin/roles?avatar=cyuxSz", "bloquea URL externa por CSP");
  assert.equal(resolver("//evil.example/a.png", "ana"), "/api/admin/roles?avatar=ana");
  assert.equal(resolver("javascript:alert(1)", "ana"), "/api/admin/roles?avatar=ana");
  assert.equal(resolver(null, "ana"), "/api/admin/roles?avatar=ana");
  assert.equal(resolver(null, "login malo"), null);

  assert.equal(iniciales("Luis Mendoza", "cyuxSz"), "LM");
  assert.equal(iniciales("Ana", "ana"), "A");
  assert.equal(iniciales("", "cyuxSz"), "CY");
  assert.equal(iniciales(null, ""), "?");
});

// ---------- 3. Opciones de proyecto/disciplina y etiqueta de alcance ----------
const PROYECTOS = [
  { id: "uuv", name: "UUV · uuv_software", disciplinas: { mecanica: {}, electronica: {} } },
  { id: "usv", nombre: "USV · usv_nav", disciplinas: [{ id: "electronica", etiqueta: "Electrónica" }, "telemetria"] },
  { id: "vtol", name: "VTOL", disciplinas: [] },
];

test("opcionesProyecto y opcionesDisciplina: incluyen 'Todo el proyecto (software y hardware)' y ordenan disciplinas", () => {
  const opProy = fn(lib, "opcionesProyecto", LIB_PATH);
  const opDisc = fn(lib, "opcionesDisciplina", LIB_PATH);

  assert.deepEqual(opProy(PROYECTOS), [
    { value: "uuv", label: "UUV · uuv_software" },
    { value: "usv", label: "USV · usv_nav" },
    { value: "vtol", label: "VTOL" },
  ]);

  assert.deepEqual(opDisc("uuv", PROYECTOS), [
    { value: "", label: "Todo el proyecto (software y hardware)" },
    { value: "electronica", label: "Electrónica" },
    { value: "mecanica", label: "Mecánica" },
  ]);

  assert.deepEqual(opDisc("usv", PROYECTOS), [
    { value: "", label: "Todo el proyecto (software y hardware)" },
    { value: "electronica", label: "Electrónica" },
    { value: "telemetria", label: "Telemetria" },
  ]);

  assert.deepEqual(opDisc("vtol", PROYECTOS), [{ value: "", label: "Todo el proyecto (software y hardware)" }]);
});

test("etiquetaAlcance: describe admin general, proyecto completo o disciplina concreta", () => {
  const alcance = fn(lib, "etiquetaAlcance", LIB_PATH);
  assert.equal(alcance({ rol: "admin" }, PROYECTOS), "Administrador general");
  assert.equal(alcance({ rol: "editor", proyecto: "uuv", disciplina: null }, PROYECTOS), "Todo el proyecto (software y hardware)");
  assert.equal(alcance({ rol: "editor", proyecto: "uuv", disciplina: "" }, PROYECTOS), "Todo el proyecto (software y hardware)");
  assert.equal(alcance({ rol: "editor", proyecto: "uuv", disciplina: "electronica" }, PROYECTOS), "Electrónica");
  assert.equal(alcance({ rol: "editor", proyecto: "uuv", disciplina: "mecanica" }, PROYECTOS), "Mecánica");
});

// ---------- 4. Formateo de fecha, origen/respaldo y agrupación por proyecto ----------
test("formatearFechaRol y fechaIsoRol: soportan ISO, SQLite UTC, ms y segundos", () => {
  const fmt = fn(lib, "formatearFechaRol", LIB_PATH);
  const iso = fn(lib, "fechaIsoRol", LIB_PATH);
  const ahora = Date.UTC(2026, 11, 1, 12, 0, 0);

  assert.equal(fmt(ahora - 20_000, ahora), "hace un momento");
  assert.equal(fmt(ahora - 5 * 60_000, ahora), "hace 5 minutos");
  assert.equal(fmt(ahora - 2 * 3_600_000, ahora), "hace 2 horas");
  assert.equal(fmt(ahora - 30 * 3_600_000, ahora), "ayer");
  assert.equal(fmt(ahora - 5 * 864e5, ahora), "hace 5 días");
  assert.equal(fmt("2026-01-15T12:00:00Z", ahora), "15 de enero de 2026");
  assert.equal(fmt("2026-12-01 11:55:00", ahora), "hace 5 minutos");
  assert.equal(fmt(Math.floor((ahora - 120_000) / 1000), ahora), "hace 2 minutos");
  assert.equal(fmt(null, ahora), "");
  assert.equal(iso("2026-12-01 11:55:00"), "2026-12-01T11:55:00.000Z");
  assert.equal(iso("no-fecha"), "");
});

test("esRolRespaldo y etiquetaOrigenRol: distinguen roles D1 de respaldo (ADMIN_USERS / projects.json)", () => {
  const esRespaldo = fn(lib, "esRolRespaldo", LIB_PATH);
  const origen = fn(lib, "etiquetaOrigenRol", LIB_PATH);

  assert.equal(esRespaldo({ origen: "d1", rol: "admin" }), false);
  assert.equal(esRespaldo({ origen: "env", rol: "admin" }), true);
  assert.equal(esRespaldo({ origen: "projects.json", rol: "editor" }), true);
  assert.equal(esRespaldo({ fijo: true, rol: "editor" }), true);
  assert.equal(esRespaldo({ borrable: false, rol: "admin" }), true);

  assert.match(origen({ origen: "env", rol: "admin" }), /ADMIN_USERS/);
  assert.match(origen({ origen: "projects.json", rol: "editor" }), /projects\.json/);
  assert.equal(origen({ origen: "d1", rol: "editor" }), "Panel (D1)");
});

test("agruparRolesPorProyecto: separa admins generales y agrupa editores por proyecto incluyendo huérfanos", () => {
  const agrupar = fn(lib, "agruparRolesPorProyecto", LIB_PATH);
  const roles = [
    { id: 1, login: "cyuxSz", rol: "admin", origen: "env" },
    { id: 2, login: "ana", rol: "editor", proyecto: "uuv", disciplina: "electronica", origen: "d1" },
    { id: 3, login: "beto", rol: "editor", proyecto: "uuv", disciplina: null, origen: "projects.json" },
    { id: 4, login: "carla", rol: "editor", proyecto: "rover", disciplina: "mecanica", origen: "d1" },
  ];
  const res = agrupar(roles, PROYECTOS);
  assert.deepEqual(res.admins.map((r) => r.login), ["cyuxSz"]);
  assert.equal(res.proyectos.length, 4);
  assert.equal(res.proyectos[0].id, "uuv");
  assert.deepEqual(res.proyectos[0].editores.map((e) => e.login), ["ana", "beto"]);
  assert.equal(res.proyectos[1].id, "usv");
  assert.deepEqual(res.proyectos[1].editores, []);
  assert.equal(res.proyectos[2].id, "vtol");
  assert.deepEqual(res.proyectos[3].id, "rover");
  assert.deepEqual(res.proyectos[3].editores.map((e) => e.login), ["carla"]);
});

test("normalizarRespuestaRoles y extraerUsuarioPreview: normalizan formatos y rechazan logins inválidos", () => {
  const norm = fn(lib, "normalizarRespuestaRoles", LIB_PATH);
  const preview = fn(lib, "extraerUsuarioPreview", LIB_PATH);

  const r1 = norm({
    yo: "cyuxSz",
    adminsEnv: ["cyuxsz"],
    roles: [{ id: 1, login: "ana", rol: "editor", proyecto: "uuv", disciplina: "", otorgadoPor: "cyuxSz", creado: 1730000000000 }],
    respaldo: [{ login: "beto", proyecto: "uuv", disciplina: "electronica" }],
    proyectos: [{ id: "uuv", nombre: "UUV", disciplinas: ["electronica"] }],
  });
  assert.equal(r1.yo, "cyuxSz");
  assert.equal(r1.roles.length, 3);
  assert.equal(r1.roles[0].borrable, undefined, "fila D1 sin origen sigue siendo borrable");
  assert.equal(r1.roles[1].rol, "admin");
  assert.equal(r1.roles[1].origen, "env");
  assert.equal(r1.roles[1].borrable, false);
  assert.equal(r1.roles[2].rol, "editor");
  assert.equal(r1.roles[2].origen, "projects.json");
  assert.equal(r1.roles[2].borrable, false);

  const u1 = preview({ usuario: { login: "ana", nombre: "Ana", avatarLocal: "/api/admin/roles?avatar=ana" } });
  assert.equal(u1.login, "ana");
  assert.equal(u1.nombre, "Ana");
  assert.equal(preview({ usuario: { login: "invalido space" } }), null);
});

// ---------- 5. Mensajes HTTP y payloads de escritura ----------
test("mensajeErrorAdmin y helpers de escritura: cubren códigos HTTP y opciones same-origin/no-store", () => {
  const err = fn(lib, "mensajeErrorAdmin", LIB_PATH);
  const opts = fn(lib, "opcionesEscrituraAdmin", LIB_PATH);
  const crear = fn(lib, "cuerpoCrearRol", LIB_PATH);
  const quitar = fn(lib, "cuerpoEliminarRol", LIB_PATH);

  assert.match(err(401), /sesión/i);
  assert.match(err(403), /administr/i);
  assert.match(err(404, { contexto: "buscar" }), /GitHub/i);
  assert.match(err(409), /permiso/i);
  assert.match(err(429, { retryAfter: "15" }), /15 s/);
  assert.match(err(429, {}), /60 s/);
  assert.match(err(502), /GitHub/i);
  assert.match(err(503), /configurado/i);
  assert.match(err("red"), /conectar/i);
  assert.equal(err(400, { servidor: "Login inválido" }), "Login inválido");

  const init = opts("POST", { a: 1 });
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.cache, "no-store");

  assert.deepEqual(crear({ login: "@ana", rol: "admin", proyecto: "uuv", disciplina: "electronica" }), { login: "ana", rol: "admin" });
  assert.deepEqual(crear({ login: "@ana", rol: "editor", proyecto: "uuv", disciplina: "" }), { login: "ana", rol: "editor", proyecto: "uuv", disciplina: null });
  assert.deepEqual(quitar({ id: 9, login: "ana", rol: "editor", proyecto: "uuv", disciplina: "electronica" }), {
    id: 9,
    login: "ana",
    rol: "editor",
    proyecto: "uuv",
    disciplina: "electronica",
  });
});

// ---------- 6. Pruebas estáticas: Astro, script, CSS y reglas del repo ----------
test("src/pages/admin/index.astro: usa Base.astro, main#contenido con data-pagefind-ignore, enlaces, diálogo y sin inline", () => {
  assert.ok(exists(PAGE_PATH), `falta ${PAGE_PATH}`);
  const src = read(PAGE_PATH);

  assert.match(src, /import Base from ["']\.\.\/\.\.\/layouts\/Base\.astro["']/);
  assert.match(src, /<Base\b/);
  assert.match(src, /<main\b[^>]*id="contenido"[^>]*>/);
  assert.match(src, /<main\b[^>]*tabindex="-1"[^>]*>/);
  assert.match(src, /<main\b[^>]*data-pagefind-ignore="all"[^>]*>/);

  assert.match(src, /href="\/admin\/proyectos\/"[^>]*>[^<]*Agregar o gestionar proyectos/);
  assert.match(src, /href="\/guia\/agregar-proyecto\/"[^>]*>[^<]*Tutorial: agregar proyecto/);

  assert.match(src, /data-admin-buscar-form/);
  assert.match(src, /data-admin-preview-zona/);
  assert.match(src, /data-admin-asignar-form/);
  assert.match(src, /<option value="editor"/);
  assert.match(src, /<option value="admin"/);
  assert.match(src, /Todo el proyecto \(software y hardware\)/);
  assert.match(src, /class="btn btn-primary"[^>]*data-admin-confirmar|data-admin-confirmar[^>]*class="btn btn-primary"/);
  assert.match(src, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b[^"]*"[^>]*id="admin-confirmar-quitar"/);
  assert.match(src, /import\s+["']\.\.\/\.\.\/scripts\/admin-roles["']/);

  assert.doesNotMatch(src, /is:inline|set:html|\bstyle=/);
  assert.doesNotMatch(src, /diseno|vercel|upstash/i);
});

test("src/scripts/admin-roles.ts: DOM seguro (sin innerHTML), proxy avatarLocal, same-origin y no-store", () => {
  assert.ok(exists(SCRIPT_PATH), `falta ${SCRIPT_PATH}`);
  const src = read(SCRIPT_PATH);

  assert.match(src, /from\s+["']\.\.\/lib\/admin-roles(\.ts)?["']/);
  assert.match(src, /credentials:\s*["']same-origin["']|opcionesEscrituraAdmin/);
  assert.match(src, /cache:\s*["']no-store["']|opcionesEscrituraAdmin/);
  assert.match(src, /textContent/);
  assert.match(src, /createElement/);
  assert.match(src, /showModal\(/);

  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/);
  assert.doesNotMatch(src, /github\.com\/[^\s"']*\.png|avatars\.githubusercontent\.com/);
  assert.doesNotMatch(src, /diseno|vercel|upstash/i);
});

test("src/lib/admin-roles.ts: sin DOM, sin strings prohibidos", () => {
  assert.ok(exists(LIB_PATH), `falta ${LIB_PATH}`);
  const src = read(LIB_PATH);
  assert.doesNotMatch(src, /document\.|window\.|HTMLElement|innerHTML/);
  assert.doesNotMatch(src, /diseno|vercel|upstash/i);
});

test("src/styles/global.css: reglas .admin-* al final usan exclusivamente tokens var(--...), con soporte 375px y >=44px", () => {
  const css = read(CSS_PATH);
  const idx = css.indexOf("/* R1 · Panel de administración");
  assert.ok(idx > 0, "falta el bloque de estilos .admin-* al final de global.css");
  const bloque = css.slice(idx);
  assert.match(bloque, /\.admin-/);
  assert.doesNotMatch(bloque, /#[0-9a-fA-F]{3,8}\b/, "sin colores hex en .admin-*");
  assert.doesNotMatch(bloque, /\brgba?\(/i, "sin rgba()/rgb() en .admin-*");
  assert.match(bloque, /var\(--/);
  assert.match(bloque, /min-height:\s*44px/);
  assert.match(bloque, /@media\s*\(max-width:\s*600px\)/);
  assert.doesNotMatch(bloque, /diseno|vercel|upstash/i);
});

// ---------- 7. Integración DOM real con jsdom sobre la plantilla de admin/index.astro ----------
function montarAdminDom() {
  const astro = read(PAGE_PATH).replace(/^---[^]*?---/, "");
  const matchMain = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(matchMain, "debe extraer el marcado principal de admin/index.astro");
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${matchMain[0]}</body></html>`, {
    url: "https://docs.example/admin/",
  });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const root = w.document.querySelector("[data-admin-roles]");
  assert.ok(root, "falta [data-admin-roles]");
  root.dataset.proyectos = JSON.stringify(PROYECTOS);
  return { w, doc: w.document, root };
}

test("DOM admin-roles.ts: con 403 muestra error y mantiene el contenido oculto", async () => {
  const mod = await import("../src/scripts/admin-roles.ts");
  const iniciar = fn(mod, "iniciarAdminRoles", SCRIPT_PATH);
  const { doc, root } = montarAdminDom();

  await iniciar(root, {
    fetchFn: async () => new Response(JSON.stringify({ error: "Solo admins" }), { status: 403, headers: { "content-type": "application/json" } }),
  });

  const contenido = doc.querySelector("[data-admin-contenido]");
  const err = doc.querySelector("[data-admin-error]");
  assert.equal(contenido.hidden, true);
  assert.equal(err.hidden, false);
  assert.match(err.textContent, /administr/i);
});

test("DOM admin-roles.ts: renderiza admins/editores agrupados, avatares proxy + fallback, respaldo sin botón Quitar, vista previa y eliminar", async () => {
  const mod = await import("../src/scripts/admin-roles.ts");
  const iniciar = fn(mod, "iniciarAdminRoles", SCRIPT_PATH);
  const { w, doc, root } = montarAdminDom();

  const llamadas = [];
  let rolesDb = [
    { id: null, login: "cyuxSz", nombre: "Luis", rol: "admin", origen: "env", avatarLocal: "/api/admin/roles?avatar=cyuxSz" },
    { id: 10, login: "ana", nombre: "Ana Pérez", rol: "admin", origen: "d1", otorgadoPor: "cyuxSz", creado: "2026-11-30T12:00:00Z", avatarLocal: "/api/admin/roles?avatar=ana" },
    { id: null, login: "beto", rol: "editor", proyecto: "uuv", disciplina: null, origen: "projects.json" },
    { id: 11, login: "carla", nombre: "Carla", rol: "editor", proyecto: "uuv", disciplina: "electronica", otorgadoPor: "cyuxSz", creado: "2026-11-29T10:00:00Z", avatarLocal: "/api/admin/roles?avatar=carla" },
  ];

  const fetchMock = async (url, init = {}) => {
    llamadas.push({ url: String(url), method: init.method || "GET", init });
    if (String(url) === "/api/admin/roles" && (!init.method || init.method === "GET")) {
      return new Response(JSON.stringify({ yo: "cyuxSz", roles: rolesDb, proyectos: PROYECTOS }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (String(url) === "/api/admin/roles?buscar=diego") {
      return new Response(JSON.stringify({ usuario: { login: "diego", nombre: "Diego Ruiz", avatarLocal: "/api/admin/roles?avatar=diego" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (String(url) === "/api/admin/roles" && init.method === "POST") {
      const body = JSON.parse(init.body);
      rolesDb.push({
        id: 12,
        login: body.login,
        nombre: "Diego Ruiz",
        rol: body.rol,
        proyecto: body.proyecto ?? null,
        disciplina: body.disciplina ?? null,
        otorgadoPor: "cyuxSz",
        creado: "2026-12-01T12:00:00Z",
        origen: "d1",
        avatarLocal: `/api/admin/roles?avatar=${body.login}`,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { "content-type": "application/json" } });
    }
    if (String(url) === "/api/admin/roles" && init.method === "DELETE") {
      const body = JSON.parse(init.body);
      rolesDb = rolesDb.filter((r) => r.id !== body.id);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "No encontrado" }), { status: 404 });
  };

  await iniciar(root, { fetchFn: fetchMock });

  // Contenido visible y carga inicial con same-origin + no-store
  assert.equal(doc.querySelector("[data-admin-contenido]").hidden, false);
  assert.equal(llamadas[0].init.credentials, "same-origin");
  assert.equal(llamadas[0].init.cache, "no-store");

  // Admins: cyuxSz (respaldo, sin Quitar) y ana (D1, con Quitar)
  const itemsAdmin = [...doc.querySelectorAll("[data-admin-lista-admins] > li")];
  assert.equal(itemsAdmin.length, 2);
  assert.equal(itemsAdmin[0].querySelector("[data-admin-quitar-btn]"), null, "respaldo env no tiene botón Quitar");
  assert.match(itemsAdmin[0].textContent, /ADMIN_USERS/);
  assert.ok(itemsAdmin[1].querySelector("[data-admin-quitar-btn]"), "admin D1 tiene botón Quitar");
  assert.match(itemsAdmin[1].textContent, /@ana/);

  // Avatar usa URL local same-origin y fallback en error
  const imgAna = itemsAdmin[1].querySelector("img.admin-avatar-img");
  const iniAna = itemsAdmin[1].querySelector(".admin-avatar-iniciales");
  assert.ok(imgAna, "avatar renderiza <img>");
  assert.equal(new URL(imgAna.src, "https://docs.example").pathname + new URL(imgAna.src, "https://docs.example").search, "/api/admin/roles?avatar=ana");
  assert.equal(iniAna.hidden, true);
  imgAna.dispatchEvent(new w.Event("error"));
  assert.equal(imgAna.hidden, true);
  assert.equal(iniAna.hidden, false);
  assert.equal(iniAna.textContent, "AP");

  // Editores agrupados por proyecto y alcance legible
  const grupos = [...doc.querySelectorAll("[data-admin-lista-proyectos] > section")];
  assert.equal(grupos.length, 3);
  assert.match(grupos[0].textContent, /UUV · uuv_software/);
  assert.match(grupos[0].textContent, /Todo el proyecto \(software y hardware\)/);
  assert.match(grupos[0].textContent, /projects\.json/);
  assert.match(grupos[0].textContent, /Electrónica/);

  // Flujo añadir: primero buscar, mostrar tarjeta de vista previa antes de confirmar
  const previewZona = doc.querySelector("[data-admin-preview-zona]");
  assert.equal(previewZona.hidden, true);
  const inputLogin = doc.querySelector("#admin-login");
  inputLogin.value = "@diego";
  doc.querySelector("[data-admin-buscar-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(previewZona.hidden, false, "muestra vista previa tras buscar");
  assert.match(doc.querySelector("[data-admin-preview-nombre]").textContent, /Diego Ruiz/);
  assert.match(doc.querySelector("[data-admin-preview-login]").textContent, /@diego/);

  // Cambiar rol a admin oculta proyecto/disciplina; volver a editor los muestra
  const selectRol = doc.querySelector("#admin-rol");
  const grupoAlcance = doc.querySelector("[data-admin-alcance-grupo]");
  selectRol.value = "admin";
  selectRol.dispatchEvent(new w.Event("change"));
  assert.equal(grupoAlcance.hidden, true);
  selectRol.value = "editor";
  selectRol.dispatchEvent(new w.Event("change"));
  assert.equal(grupoAlcance.hidden, false);

  doc.querySelector("#admin-proyecto").value = "uuv";
  doc.querySelector("#admin-proyecto").dispatchEvent(new w.Event("change"));
  doc.querySelector("#admin-disciplina").value = "mecanica";
  doc.querySelector("[data-admin-asignar-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await new Promise((r) => setTimeout(r, 30));

  const post = llamadas.find((c) => c.method === "POST");
  assert.ok(post, "envía POST /api/admin/roles");
  assert.deepEqual(JSON.parse(post.init.body), { login: "diego", rol: "editor", proyecto: "uuv", disciplina: "mecanica" });
  assert.equal(previewZona.hidden, true, "oculta vista previa tras guardar");
  assert.match(doc.querySelector("[data-admin-lista-proyectos]").textContent, /@diego/);

  // Flujo Quitar con <dialog> de confirmación
  const btnQuitar = doc.querySelector("[data-admin-lista-admins] [data-admin-quitar-btn]");
  btnQuitar.click();
  const dlg = doc.querySelector("#admin-confirmar-quitar");
  assert.equal(dlg.open, true, "abre diálogo de confirmación");
  assert.match(doc.querySelector("[data-admin-quitar-texto]").textContent, /@ana/);

  doc.querySelector("[data-admin-quitar-ok]").click();
  await new Promise((r) => setTimeout(r, 30));

  const del = llamadas.find((c) => c.method === "DELETE");
  assert.ok(del, "envía DELETE /api/admin/roles");
  assert.equal(JSON.parse(del.init.body).id, 10);
  assert.equal(dlg.open, false, "cierra diálogo tras eliminar");
  assert.equal(doc.querySelectorAll("[data-admin-lista-admins] > li").length, 1);
});

test("DOM admin-roles.ts: valida login sin fetch, oculta vista previa si cambia input, cancela diálogo y muestra error en DELETE", async () => {
  const mod = await import("../src/scripts/admin-roles.ts");
  const iniciar = fn(mod, "iniciarAdminRoles", SCRIPT_PATH);
  const { w, doc, root } = montarAdminDom();

  const llamadas = [];
  let deleteFalla = true;
  const fetchMock = async (url, init = {}) => {
    llamadas.push({ url: String(url), method: init.method || "GET", init });
    if (String(url) === "/api/admin/roles" && (!init.method || init.method === "GET")) {
      return new Response(
        JSON.stringify({
          yo: "cyuxSz",
          adminsEnv: ["cyuxSz"],
          roles: [{ id: 20, login: "ana", rol: "editor", proyecto: "uuv", disciplina: "", nombre: "Ana", avatarLocal: "/api/admin/roles?avatar=ana", otorgadoPor: "cyuxSz", creado: 1730000000000 }],
          respaldo: [],
          proyectos: [{ id: "uuv", nombre: "UUV · uuv_software", disciplinas: ["electronica", "mecanica"] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(url) === "/api/admin/roles?buscar=elena") {
      return new Response(JSON.stringify({ usuario: { login: "elena", nombre: "Elena", avatarLocal: "/api/admin/roles?avatar=elena" } }), { status: 200 });
    }
    if (String(url) === "/api/admin/roles" && init.method === "DELETE" && deleteFalla) {
      return new Response(JSON.stringify({ error: "No permitido" }), { status: 400 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  await iniciar(root, { fetchFn: fetchMock });

  // Login inválido no llama fetch
  const inputLogin = doc.querySelector("#admin-login");
  inputLogin.value = "-invalido";
  doc.querySelector("[data-admin-buscar-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  assert.equal(llamadas.length, 1, "no llama fetch con login inválido");
  assert.equal(doc.querySelector("[data-admin-buscar-error]").hidden, false);

  // Buscar válido abre vista previa y editar el campo la oculta
  inputLogin.value = "elena";
  doc.querySelector("[data-admin-buscar-form]").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));
  const previewZona = doc.querySelector("[data-admin-preview-zona]");
  assert.equal(previewZona.hidden, false);
  inputLogin.value = "elena2";
  inputLogin.dispatchEvent(new w.Event("input"));
  assert.equal(previewZona.hidden, true, "editar el login oculta la vista previa obsoleta");

  // Cancelar diálogo de Quitar no envía DELETE
  const btnQuitar = doc.querySelector("[data-admin-lista-proyectos] [data-admin-quitar-btn]");
  btnQuitar.click();
  const dlg = doc.querySelector("#admin-confirmar-quitar");
  assert.equal(dlg.open, true);
  doc.querySelector("[data-admin-quitar-cancelar]").click();
  assert.equal(dlg.open, false);
  assert.equal(llamadas.filter((c) => c.method === "DELETE").length, 0);

  // Error en DELETE mantiene diálogo abierto y muestra mensaje
  btnQuitar.click();
  doc.querySelector("[data-admin-quitar-ok]").click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dlg.open, true, "mantiene diálogo abierto cuando DELETE falla");
  assert.match(doc.querySelector("[data-admin-quitar-error]").textContent, /No permitido/);
});
