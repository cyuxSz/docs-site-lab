// Lote R8b · Interfaz del borrado de proyectos en /admin/proyectos/: «Mandar a la papelera» con un diálogo de tres
// pasos, estado de la solicitud en la tarjeta, sección «Papelera» y «Restaurar». jsdom sobre el marcado real de
// src/pages/admin/proyectos.astro y un servidor de mentira con el contrato de /api/borrado (lib/borrado-core.mjs).
// Lo que solo se ve en un navegador (temas, 375 px, lector de pantalla) va en «Verificación» de la spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const existe = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const read = (p) => {
  assert.ok(existe(p), `falta ${p}`);
  return readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
};
const SCRIPT_PATH = "src/scripts/admin-proyectos.ts";
const DIALOGO_PATH = "src/scripts/borrado-dialogo.ts";
const PAGE_PATH = "src/pages/admin/proyectos.astro";
const CSS_PATH = "src/styles/global.css";
const K = (id) => `cuenta:ana:admin-proyectos:pasos:${id}`;
const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const DIA = 864e5;
const AVISO_DESPLIEGUE = "El proyecto estaba publicado: sale de la web en el próximo despliegue";

const proyecto = (id, extra = {}) => ({
  id,
  nombre: `${id.toUpperCase()} · demo`,
  resumen: "Proyecto de prueba",
  repo: `vanttec/${id}_software`,
  rama: "main",
  soloHardware: false,
  kind: "superficie",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["electronica"],
  editores: ["ana"],
  estado: "borrador",
  ...extra,
});
const USV = proyecto("usv");
const ASV = proyecto("asv", { estado: "activo" });
const BASE_JSON = [{ id: "uuv", name: "UUV · uuv_software", summary: "Submarino", repo: "cyuxSz/uuv-docs-lab", branch: "main", disciplinas: ["electronica"] }];

const solicitudDe = (id, extra = {}) => ({
  id: 1,
  proyecto: id,
  solicitadoPor: "ana",
  creado: T0 - DIA,
  caduca: T0 + 6 * DIA,
  necesarias: 3,
  validas: 1,
  yaAprobe: false,
  aprobaciones: [{ login: "ana", creado: T0 - DIA, vigente: true }],
  ...extra,
});

// Monta el marcado real y un servidor de mentira con el registro, la papelera y las solicitudes dados.
function montar({ registro = [USV, ASV], papelera = [], solicitudes = [], yo = "cyuxSz", esPropietario = false, almacen = {}, fallaListado = 0, respuestaPost } = {}) {
  const astro = read(PAGE_PATH).replace(/^---[^]*?---/, "");
  const marcado = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(marcado, "debe extraer el marcado principal de admin/proyectos.astro");
  const errores = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errores.push(e));
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${marcado[0]}</body></html>`, { url: "https://docs.example/admin/proyectos/", virtualConsole });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.document.documentElement.dataset.cuentaLectura = "ana";
  for (const [k, v] of Object.entries(almacen)) w.localStorage.setItem(k, v);

  const est = {
    proyectos: registro.map((p) => ({ ...p })),
    papelera: papelera.map((p) => ({ ...p })),
    solicitudes: solicitudes.map((s) => ({ ...s })),
  };
  const llamadas = [];
  const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
  const enPapelera = (id) => est.papelera.some((p) => p.proyecto === id);
  const aPapelera = (id, via, extra = {}) => {
    const p = est.proyectos.find((x) => x.id === id);
    const previo = p.estado;
    p.estado = "borrador";
    est.papelera.push({ proyecto: id, nombre: p.nombre, estadoPrevio: previo, enviadoPor: yo, enviado: Date.now(), via });
    est.solicitudes = est.solicitudes.filter((s) => s.proyecto !== id);
    const sale = previo === "activo";
    return json({ papelera: true, estadoPrevio: previo, saleEnProximoDespliegue: sale, ...(sale ? { mensaje: AVISO_DESPLIEGUE } : {}), ...extra });
  };

  const fetchFn = async (url, init = {}) => {
    const method = init.method || "GET";
    const u = String(url);
    llamadas.push({ url: u, method, init, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (u === "/api/admin/proyectos") {
      if (method === "GET") {
        return json({ yo, proyectosRegistro: est.proyectos.map((p) => (enPapelera(p.id) ? { ...p, estado: "papelera" } : p)), proyectosJson: BASE_JSON });
      }
      const b = JSON.parse(init.body);
      if (method === "PATCH") {
        est.proyectos = est.proyectos.map((p) => (p.id === b.id ? { ...p, estado: b.estado } : p));
        return json({ proyecto: est.proyectos.find((p) => p.id === b.id) });
      }
      return json({ error: "Método no permitido" }, 405);
    }
    if (u === "/api/borrado" && method === "GET") {
      if (fallaListado) return json({ error: "Papelera de proyectos no disponible" }, fallaListado);
      return json({ yo, esPropietario, necesarias: 3, papelera: est.papelera, solicitudes: est.solicitudes });
    }
    if (u === "/api/borrado" && method === "POST") {
      const b = JSON.parse(init.body);
      if (respuestaPost) {
        const forzada = respuestaPost(b);
        if (forzada) return json(forzada.cuerpo, forzada.status);
      }
      const p = est.proyectos.find((x) => x.id === b.proyecto);
      if (!p) return json({ error: "Proyecto no encontrado" }, 404);
      if ((b.accion === "solicitar" || b.accion === "aprobar") && b.confirmacion !== b.proyecto) {
        return json({ error: "Escribe el identificador exacto del proyecto para confirmar" }, 400);
      }
      const abierta = est.solicitudes.find((s) => s.proyecto === b.proyecto);
      if (b.accion === "solicitar") {
        if (esPropietario) return aPapelera(b.proyecto, "propietario");
        const nueva = solicitudDe(b.proyecto, { id: 9, solicitadoPor: yo, creado: Date.now(), caduca: Date.now() + 7 * DIA, validas: 1, yaAprobe: true, aprobaciones: [{ login: yo, creado: Date.now(), vigente: true }] });
        est.solicitudes.push(nueva);
        return json({ papelera: false, solicitud: nueva }, 201);
      }
      if (b.accion === "aprobar") {
        if (esPropietario) return aPapelera(b.proyecto, "propietario");
        if (!abierta) return json({ error: "No hay una solicitud abierta para este proyecto" }, 409);
        abierta.validas += 1;
        abierta.yaAprobe = true;
        abierta.aprobaciones = [...abierta.aprobaciones, { login: yo, creado: Date.now(), vigente: true }];
        if (abierta.validas >= 3) return aPapelera(b.proyecto, "aprobaciones", { solicitud: { ...abierta } });
        return json({ papelera: false, solicitud: { ...abierta } });
      }
      if (b.accion === "cancelar") {
        if (!abierta) return json({ error: "No hay una solicitud abierta para este proyecto" }, 409);
        est.solicitudes = est.solicitudes.filter((s) => s.proyecto !== b.proyecto);
        return json({ ok: true });
      }
      if (b.accion === "restaurar") {
        if (!enPapelera(b.proyecto)) return json({ error: "El proyecto no está en la papelera" }, 409);
        est.papelera = est.papelera.filter((x) => x.proyecto !== b.proyecto);
        return json({ ok: true, proyecto: { id: b.proyecto, estado: "borrador" } });
      }
      return json({ error: "Acción desconocida" }, 400);
    }
    return json({ error: "No encontrado" }, 404);
  };

  const doc = w.document;
  const root = doc.querySelector("[data-admin-proyectos]");
  assert.ok(root, "falta [data-admin-proyectos]");
  const $ = (sel) => doc.querySelector(sel);
  // Como $, pero falla con un mensaje claro si el elemento no existe.
  const q = (sel, donde = doc) => {
    const el = donde.querySelector(sel);
    assert.ok(el, `falta ${sel}`);
    return el;
  };
  const tarjeta = (id) => q(`[data-admin-lista-registro] [data-admin-proy-id="${id}"]`);
  const escribir = (el, valor) => {
    el.value = valor;
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  const dlg = () => q("#borrado-dialogo");
  const paso = () => dlg().dataset.paso;
  const escrituras = () => llamadas.filter((c) => c.method !== "GET");
  const posts = () => llamadas.filter((c) => c.url === "/api/borrado" && c.method === "POST");
  // Recorre los pasos 1 y 2 tecleando el identificador; deja el diálogo en el paso 3.
  const hastaElFinal = (id) => {
    assert.equal(dlg().open, true, "el diálogo de tres pasos está abierto");
    assert.equal(paso(), "1");
    q("[data-borrado-seguir]").click();
    assert.equal(paso(), "2");
    escribir(q("[data-borrado-input]"), id);
    q("[data-borrado-seguir]").click();
    assert.equal(paso(), "3");
  };
  return { w, doc, root, $, q, tarjeta, escribir, dlg, paso, escrituras, posts, hastaElFinal, fetchFn, llamadas, errores, est };
}

async function iniciar(ctx) {
  const mod = await import("../src/scripts/admin-proyectos.ts");
  assert.equal(typeof mod.iniciarAdminProyectos, "function", `falta ${SCRIPT_PATH} → iniciarAdminProyectos`);
  await mod.iniciarAdminProyectos(ctx.root, { fetchFn: ctx.fetchFn });
  await espera();
  assert.equal(ctx.$("[data-admin-contenido]").hidden, false);
  return ctx;
}

// ---------- 1. Marcado y fuentes ----------

test("c2 c7 c16 · la página trae el diálogo de tres pasos, el de un paso y la sección «Papelera», sin el diálogo viejo ni estilos nuevos", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b[^"]*"[^>]*id="borrado-dialogo"/, "diálogo de tres pasos sobre dialog.atajos-dialog");
  assert.match(src, /<dialog\b[^>]*id="borrado-dialogo"[^>]*aria-labelledby="borrado-dialogo-titulo"/);
  assert.match(src, /<h2\b[^>]*id="borrado-dialogo-titulo"[^>]*tabindex="-1"/, "el título recibe el foco al abrir");
  for (const attr of ["data-borrado-titulo", "data-borrado-progreso", "data-borrado-texto", "data-borrado-campo", "data-borrado-input", "data-borrado-error", "data-borrado-seguir", "data-borrado-final", "data-borrado-cancelar"]) {
    assert.ok(src.includes(attr), `falta ${attr} en el diálogo`);
  }
  assert.match(src, /<[^>]*data-borrado-progreso[^>]*(aria-live="polite"|role="status")/, "cada paso se anuncia en una región viva");
  assert.match(src, /<p\b[^>]*class="[^"]*\badmin-error\b[^"]*"[^>]*data-borrado-error[^>]*role="alert"[^>]*hidden/);
  const input = src.match(/<input\b[^>]*data-borrado-input[^>]*>/)?.[0] ?? "";
  assert.match(input, /id="borrado-confirmacion"/);
  assert.match(input, /autocomplete="off"/);
  assert.match(input, /autocapitalize="none"/);
  assert.match(input, /spellcheck="false"/);
  assert.match(src, /<label\b[^>]*for="borrado-confirmacion"/, "el campo tiene su etiqueta");
  assert.doesNotMatch(input, /\bvalue=|placeholder=/, "el identificador no viene escrito ni de pista dentro del campo");

  assert.match(src, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b[^"]*"[^>]*id="borrado-confirmar"/, "diálogo de un paso para restaurar y cancelar");
  for (const attr of ["data-confirmar-texto", "data-confirmar-error", "data-confirmar-ok", "data-confirmar-cancelar"]) assert.ok(src.includes(attr), `falta ${attr}`);

  assert.match(src, /<h2\b[^>]*id="admin-papelera-titulo"[^>]*>\s*Papelera\s*<\/h2>/);
  assert.match(src, /<ul\b[^>]*class="admin-proy-lista"[^>]*data-admin-lista-papelera/, "la papelera reusa .admin-proy-lista");
  assert.match(src, /<p\b[^>]*class="[^"]*\bhint\b[^"]*"[^>]*data-admin-papelera-vacio/);
  assert.match(src, /<p\b[^>]*class="[^"]*\bhint\b[^"]*"[^>]*data-admin-papelera-error[^>]*hidden/);

  assert.doesNotMatch(src, /admin-confirmar-borrar|data-admin-borrar-|Borrar borrador|borrar borradores/, "no queda nada del borrado de un clic");
  assert.doesNotMatch(src, /[Vv]aciar/, "no hay vaciado definitivo");
  assert.doesNotMatch(src, /is:inline|set:html|\bstyle=|<style\b/);
  assert.equal((src.match(/<dialog\b/g) ?? []).length, 2, "dos diálogos y ninguno más");
});

test("c1 c16 c17 · el controlador ya no manda DELETE ni borra el avance, y el diálogo vive en un solo módulo sin HTML a partir de datos", () => {
  const script = read(SCRIPT_PATH);
  assert.doesNotMatch(script, /"DELETE"|cuerpoEliminarProyecto|borrarAvance|admin-confirmar-borrar|data-admin-borrar|adminBorrar/);
  assert.match(script, /from\s+["']\.\.\/lib\/borrado\.ts["']/, "la lógica sale de src/lib/borrado.ts");
  assert.match(script, /from\s+["']\.\/borrado-dialogo\.ts["']/, "el diálogo de tres pasos es el módulo compartido");

  const dialogo = read(DIALOGO_PATH);
  assert.match(dialogo, /from\s+["']\.\.\/lib\/borrado\.ts["']/);
  assert.match(dialogo, /showModal\(/);
  assert.match(dialogo, /confirmacionCoincide/);
  assert.match(dialogo, /["']cancel["']/, "atiende Escape (evento cancel)");
  const css = read(CSS_PATH);
  for (const fuente of [script, dialogo]) {
    assert.doesNotMatch(fuente, /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/);
    assert.doesNotMatch(fuente, /\.style\.|setAttribute\(\s*"style"/, "sin estilos en línea");
    const clases = [...fuente.matchAll(/(?:className\s*=\s*|classList\.add\()\s*"([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean));
    for (const c of new Set(clases)) assert.ok(css.includes(`.${c}`), `.${c} ya existe en global.css`);
    const visibles = [...fuente.matchAll(/(?:textContent\s*=)\s*[`"]([^`"]+)[`"]/g)].map((m) => m[1]).join("\n");
    assert.doesNotMatch(visibles, /[—–]/, "sin rayas largas");
    assert.doesNotMatch(visibles, /\b(slug|modal|payload|endpoint|request|token)\b/i, "sin jerga");
  }
});

// ---------- 2. Botón «Mandar a la papelera» ----------

test("c1 · «Mandar a la papelera» sale en borradores y en activos del registro, y no en los de projects.json", async () => {
  const ctx = await iniciar(montar());
  for (const id of ["usv", "asv"]) {
    const btn = ctx.q("[data-admin-papelera-btn]", ctx.tarjeta(id));
    assert.equal(btn.textContent.trim(), "Mandar a la papelera");
    assert.equal(btn.tagName, "BUTTON");
    assert.ok(btn.classList.contains("btn"));
    assert.ok((btn.getAttribute("aria-label") ?? "").startsWith("Mandar a la papelera"), "el nombre accesible empieza por el texto visible");
    assert.ok(btn.getAttribute("aria-label").includes(`${id.toUpperCase()} · demo`), "y dice de qué proyecto es");
  }
  assert.ok(ctx.$('[data-admin-proy-id="asv"] [data-admin-publicar-btn]'), "un activo conserva «Publicar»");
  const base = [...ctx.doc.querySelectorAll("[data-admin-lista-base] > li")];
  assert.equal(base.length, 1);
  assert.equal(base[0].querySelector("[data-admin-papelera-btn]"), null);
  assert.equal(ctx.$("[data-admin-borrar-btn]"), null, "ya no existe el botón «Borrar»");
  assert.doesNotMatch(ctx.$("[data-admin-lista-registro]").textContent, /\bBorrar\b/);
  assert.deepEqual(ctx.escrituras(), [], "pintar el panel no escribe nada");
});

// ---------- 3. Diálogo de tres pasos ----------

test("c2 c3 · tres pasos: aviso, identificador exacto con «Continuar» deshabilitado hasta que coincide, y botón final; solo el final envía", async () => {
  const ctx = await iniciar(montar());
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  const dlg = ctx.dlg();
  assert.equal(dlg.open, true);
  const seguir = ctx.q("[data-borrado-seguir]");
  const fin = ctx.q("[data-borrado-final]");
  const campo = ctx.q("[data-borrado-campo]");
  const input = ctx.q("[data-borrado-input]");
  const texto = () => ctx.q("[data-borrado-texto]").textContent;

  // Paso 1: aviso.
  assert.equal(ctx.paso(), "1");
  assert.match(ctx.q("[data-borrado-progreso]").textContent, /Paso 1 de 3/);
  assert.ok(texto().includes("USV · demo") && texto().includes("usv"), `dice qué se manda: «${texto()}»`);
  assert.match(texto(), /papelera/i);
  assert.match(texto(), /3 (aprobaciones|personas)/);
  assert.equal(campo.hidden, true, "el campo no se ve en el paso 1");
  assert.equal(fin.hidden, true, "el botón final no se ve en el paso 1");
  assert.equal(seguir.hidden, false);
  assert.equal(seguir.disabled, false);
  assert.ok(ctx.q("[data-borrado-titulo]").textContent.trim().length > 0);

  // Paso 2: escribir el identificador exacto.
  seguir.click();
  assert.equal(ctx.paso(), "2");
  assert.match(ctx.q("[data-borrado-progreso]").textContent, /Paso 2 de 3/);
  assert.equal(campo.hidden, false);
  assert.equal(input.value, "", "el campo empieza vacío");
  assert.equal(seguir.disabled, true, "sin identificador no se continúa");
  assert.equal(fin.hidden, true);
  for (const mal of ["us", "USV", " usv", "usv ", "usvv", "asv"]) {
    ctx.escribir(input, mal);
    assert.equal(seguir.disabled, true, `«${mal}» no coincide`);
  }
  seguir.click();
  assert.equal(ctx.paso(), "2", "con el botón deshabilitado no se avanza");
  ctx.escribir(input, "usv");
  assert.equal(seguir.disabled, false);

  // Paso 3: botón final.
  seguir.click();
  assert.equal(ctx.paso(), "3");
  assert.match(ctx.q("[data-borrado-progreso]").textContent, /Paso 3 de 3/);
  assert.equal(fin.hidden, false);
  assert.equal(fin.disabled, false);
  assert.equal(seguir.hidden, true, "en el último paso solo queda el botón final");
  assert.equal(campo.hidden, true);
  assert.deepEqual(ctx.escrituras(), [], "hasta aquí no se ha enviado nada");

  fin.click();
  await espera();
  const enviados = ctx.posts();
  assert.equal(enviados.length, 1, "una sola petición");
  assert.deepEqual(enviados[0].body, { proyecto: "usv", accion: "solicitar", confirmacion: "usv" });
  assert.equal(enviados[0].init.credentials, "same-origin");
  assert.equal(enviados[0].init.cache, "no-store");
  assert.equal(new Headers(enviados[0].init.headers).get("content-type"), "application/json");
  assert.equal(ctx.llamadas.some((c) => c.method === "DELETE"), false, "nunca se manda DELETE");
  assert.equal(dlg.open, false);
  assert.deepEqual(ctx.errores, []);
});

test("c3 · la confirmación que viaja es lo que se tecleó, no el id que ya conoce la página", async () => {
  const ctx = await iniciar(montar());
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  // Si el campo cambia después de validar, el envío no puede seguir llevando el identificador correcto.
  ctx.q("[data-borrado-input]").value = "otra-cosa";
  ctx.q("[data-borrado-final]").click();
  await espera();
  for (const p of ctx.posts()) assert.notEqual(p.body.confirmacion, "usv", "no se rellena la confirmación con el id del proyecto");
  assert.equal(ctx.est.solicitudes.length, 0, "y el servidor no abre la solicitud");
  assert.equal(ctx.est.papelera.length, 0);
});

test("c2 · cancelar en cualquier paso, o Escape, cierra el diálogo y no envía nada; al reabrir se empieza de cero", async () => {
  const ctx = await iniciar(montar());
  const abrir = () => ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  const cancelar = () => ctx.q("[data-borrado-cancelar]").click();

  abrir();
  cancelar();
  assert.equal(ctx.dlg().open, false, "paso 1");

  abrir();
  ctx.q("[data-borrado-seguir]").click();
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  cancelar();
  assert.equal(ctx.dlg().open, false, "paso 2");

  abrir();
  assert.equal(ctx.paso(), "1", "al reabrir vuelve al paso 1");
  ctx.q("[data-borrado-seguir]").click();
  assert.equal(ctx.q("[data-borrado-input]").value, "", "y el campo vuelve vacío");
  assert.equal(ctx.q("[data-borrado-seguir]").disabled, true);
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  ctx.q("[data-borrado-seguir]").click();
  assert.equal(ctx.paso(), "3");
  cancelar();
  assert.equal(ctx.dlg().open, false, "paso 3");

  // Escape llega como evento `cancel` del <dialog>.
  abrir();
  ctx.hastaElFinal("usv");
  ctx.dlg().dispatchEvent(new ctx.w.Event("cancel", { cancelable: true }));
  assert.equal(ctx.dlg().open, false, "Escape");

  await espera();
  assert.deepEqual(ctx.escrituras(), [], "nada enviado");
  assert.ok(ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")), "el proyecto sigue igual");
  assert.equal(ctx.$("[data-borrado-solicitud]"), null);
});

test("c12 · foco: al abrir entra al diálogo, en el paso 2 va al campo, en el 3 no cae en el botón final, y al cancelar vuelve al botón que lo abrió", async () => {
  const ctx = await iniciar(montar());
  const btn = ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv"));
  btn.focus();
  btn.click();
  const dlg = ctx.dlg();
  const activo = () => ctx.doc.activeElement;
  assert.ok(dlg.contains(activo()), "al abrir, el foco está dentro del diálogo");
  assert.notEqual(activo(), ctx.q("[data-borrado-final]"));

  ctx.q("[data-borrado-seguir]").click();
  assert.equal(activo(), ctx.q("[data-borrado-input]"), "paso 2: foco en el campo");
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  ctx.q("[data-borrado-seguir]").click();
  assert.ok(dlg.contains(activo()), "paso 3: el foco sigue dentro");
  assert.notEqual(activo(), ctx.q("[data-borrado-final]"), "el foco no cae solo en el botón final: un Enter de más no envía");
  assert.notEqual(activo(), ctx.doc.body);

  ctx.q("[data-borrado-cancelar]").click();
  assert.equal(activo(), btn, "al cerrar vuelve al botón que lo abrió");

  // Tras enviar, la lista se repinta: el foco no se pierde en <body>.
  btn.click();
  ctx.hastaElFinal("usv");
  ctx.q("[data-borrado-final]").click();
  await espera();
  assert.equal(dlg.open, false);
  assert.notEqual(activo(), ctx.doc.body, "tras enviar, el foco queda en la tarjeta del proyecto o en el título de su sección");
  assert.ok(ctx.root.contains(activo()));
  assert.equal(dlg.contains(activo()), false, "y no dentro del diálogo ya cerrado");
});

// ---------- 4. Solicitud abierta ----------

test("c4 c5 · quien no es propietario abre una solicitud: la tarjeta dice «1 de 3 aprobaciones», quién la abrió y cuándo caduca, y ofrece cancelarla", async () => {
  const ctx = await iniciar(montar());
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  assert.match(ctx.q("[data-borrado-final]").textContent, /solicitud/i, "el botón final dice que abre una solicitud");
  ctx.q("[data-borrado-final]").click();
  await espera();

  const t = ctx.tarjeta("usv");
  const linea = ctx.q("[data-borrado-solicitud]", t);
  assert.match(linea.textContent, /Solicitud de borrado: 1 de 3 aprobaciones/);
  assert.match(linea.textContent, /@cyuxSz/, "quién la abrió");
  assert.match(linea.textContent, /caduca/i);
  const time = ctx.q("time", linea);
  assert.equal(Date.parse(time.dateTime), ctx.est.solicitudes[0].caduca, "la fecha de caducidad va en un <time> legible por máquina");
  assert.ok(linea.classList.contains("admin-meta") || linea.classList.contains("hint"), "reusa un estilo de texto que ya existe");

  assert.equal(t.querySelector("[data-admin-papelera-btn]"), null, "con solicitud abierta ya no se ofrece abrir otra");
  assert.equal(t.querySelector("[data-borrado-aprobar-btn]"), null, "quien la abrió ya aprobó");
  assert.equal(ctx.q("[data-borrado-cancelar-btn]", t).textContent.trim(), "Cancelar solicitud");
  assert.equal(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="asv"] [data-borrado-solicitud]'), null, "solo en su proyecto");
  assert.match(ctx.q("[data-admin-exito]").textContent, /1 de 3/);
  assert.equal(ctx.q("[data-admin-exito]").hidden, false);
  assert.equal(ctx.doc.querySelectorAll("[data-admin-lista-papelera] > li").length, 0, "todavía no está en la papelera");
});

test("c5 · otro admin ve «Aprobar»: mismo diálogo de tres pasos, envía accion «aprobar», y la tercera aprobación lo manda a la papelera", async () => {
  const ctx = await iniciar(montar({ solicitudes: [solicitudDe("asv", { validas: 2, aprobaciones: [{ login: "ana", creado: T0 - DIA, vigente: true }, { login: "beto", creado: T0 - 3600e3, vigente: true }] })] }));
  const t = ctx.tarjeta("asv");
  assert.match(ctx.q("[data-borrado-solicitud]", t).textContent, /Solicitud de borrado: 2 de 3 aprobaciones/);
  assert.match(ctx.q("[data-borrado-solicitud]", t).textContent, /@ana/);
  const aprobar = ctx.q("[data-borrado-aprobar-btn]", t);
  assert.equal(aprobar.textContent.trim(), "Aprobar");
  assert.ok(aprobar.getAttribute("aria-label")?.includes("ASV · demo"), "el nombre accesible dice qué se aprueba");
  assert.ok(ctx.q("[data-borrado-cancelar-btn]", t), "un admin también puede cancelarla");

  aprobar.click();
  assert.equal(ctx.dlg().open, true, "aprobar abre el mismo diálogo de tres pasos");
  assert.match(ctx.q("[data-borrado-texto]").textContent, /2 de 3/);
  assert.equal(ctx.q("[data-borrado-final]").hidden, true);
  ctx.hastaElFinal("asv");
  assert.deepEqual(ctx.escrituras(), []);
  assert.match(ctx.q("[data-borrado-final]").textContent, /^\s*Aprobar/);
  ctx.q("[data-borrado-final]").click();
  await espera();

  assert.deepEqual(ctx.posts().map((p) => p.body), [{ proyecto: "asv", accion: "aprobar", confirmacion: "asv" }]);
  assert.equal(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="asv"]'), null, "sale de los registrados");
  const enPapelera = ctx.q('[data-admin-lista-papelera] [data-admin-papelera-id="asv"]');
  assert.match(enPapelera.textContent, /ASV · demo/);
  // Estaba activo: se muestra el aviso que devuelve el servidor.
  assert.equal(ctx.q("[data-admin-aviso]").hidden, false);
  assert.ok(ctx.q("[data-admin-aviso]").textContent.includes(AVISO_DESPLIEGUE));
});

test("c5 · con la segunda aprobación la cuenta sube y «Aprobar» desaparece para quien ya aprobó", async () => {
  const ctx = await iniciar(montar({ solicitudes: [solicitudDe("usv")] }));
  ctx.q("[data-borrado-aprobar-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  ctx.q("[data-borrado-final]").click();
  await espera();
  const t = ctx.tarjeta("usv");
  assert.match(ctx.q("[data-borrado-solicitud]", t).textContent, /2 de 3 aprobaciones/);
  assert.equal(t.querySelector("[data-borrado-aprobar-btn]"), null);
  assert.match(ctx.q("[data-admin-exito]").textContent, /2 de 3/);
  assert.equal(ctx.doc.querySelectorAll("[data-admin-lista-papelera] > li").length, 0);
});

test("c6 · «Cancelar solicitud» pide un paso de confirmación, envía accion «cancelar» y la tarjeta vuelve a ofrecer «Mandar a la papelera»", async () => {
  const ctx = await iniciar(montar({ solicitudes: [solicitudDe("usv")] }));
  ctx.q("[data-borrado-cancelar-btn]", ctx.tarjeta("usv")).click();
  const dlg = ctx.q("#borrado-confirmar");
  assert.equal(dlg.open, true);
  assert.equal(ctx.dlg().open ?? false, false, "no es el diálogo de tres pasos");
  assert.ok(ctx.q("[data-confirmar-texto]").textContent.includes("USV · demo"));
  assert.deepEqual(ctx.escrituras(), [], "abrir la confirmación no envía");

  // «No» no envía.
  ctx.q("[data-confirmar-cancelar]").click();
  assert.equal(dlg.open, false);
  await espera();
  assert.deepEqual(ctx.escrituras(), []);

  ctx.q("[data-borrado-cancelar-btn]", ctx.tarjeta("usv")).click();
  ctx.q("[data-confirmar-ok]").click();
  await espera();
  assert.deepEqual(ctx.posts().map((p) => p.body), [{ proyecto: "usv", accion: "cancelar" }]);
  assert.equal(dlg.open, false);
  const t = ctx.tarjeta("usv");
  assert.equal(t.querySelector("[data-borrado-solicitud]"), null);
  assert.ok(ctx.q("[data-admin-papelera-btn]", t));
});

// ---------- 5. Propietario ----------

test("c4 c9 · el propietario pasa por los mismos tres pasos y, al final, el proyecto va directo a la papelera; si estaba activo se ve el aviso del servidor", async () => {
  const ctx = await iniciar(montar({ esPropietario: true }));
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("asv")).click();
  const texto = ctx.q("[data-borrado-texto]").textContent;
  assert.match(texto, /propietario/i);
  assert.doesNotMatch(texto, /\b3\b/, "al propietario no se le anuncian 3 aprobaciones");
  assert.equal(ctx.q("[data-borrado-final]").hidden, true, "tampoco para el propietario hay atajo");

  ctx.q("[data-borrado-seguir]").click();
  assert.equal(ctx.paso(), "2");
  assert.equal(ctx.q("[data-borrado-seguir]").disabled, true, "el propietario también escribe el identificador");
  ctx.escribir(ctx.q("[data-borrado-input]"), "asv");
  ctx.q("[data-borrado-seguir]").click();
  assert.equal(ctx.paso(), "3");
  assert.match(ctx.q("[data-borrado-final]").textContent, /papelera/i);
  assert.deepEqual(ctx.escrituras(), []);
  ctx.q("[data-borrado-final]").click();
  await espera();

  assert.deepEqual(ctx.posts().map((p) => p.body), [{ proyecto: "asv", accion: "solicitar", confirmacion: "asv" }]);
  assert.equal(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="asv"]'), null);
  assert.ok(ctx.q('[data-admin-lista-papelera] [data-admin-papelera-id="asv"]'));
  assert.equal(ctx.$("[data-borrado-solicitud]"), null, "sin solicitud de por medio");
  const aviso = ctx.q("[data-admin-aviso]");
  assert.equal(aviso.hidden, false);
  assert.ok(aviso.textContent.includes(AVISO_DESPLIEGUE), `aviso del servidor: «${aviso.textContent}»`);
});

test("c9 · un borrador mandado a la papelera no enseña el aviso de despliegue", async () => {
  const ctx = await iniciar(montar({ esPropietario: true }));
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  ctx.q("[data-borrado-final]").click();
  await espera();
  assert.ok(ctx.q('[data-admin-lista-papelera] [data-admin-papelera-id="usv"]'));
  assert.equal(ctx.q("[data-admin-aviso]").hidden, true);
  assert.equal(ctx.q("[data-admin-exito]").hidden, false);
  assert.match(ctx.q("[data-admin-exito]").textContent, /papelera/i);
});

// ---------- 6. Papelera y restaurar ----------

test("c7 c8 · «Papelera» lista quién lo mandó y cuándo, sin vaciar; «Restaurar» pide un paso y devuelve el proyecto como borrador", async () => {
  const viejo = proyecto("viejo");
  const ctx = await iniciar(
    montar({ registro: [USV, viejo], papelera: [{ proyecto: "viejo", nombre: "VIEJO · demo", estadoPrevio: "activo", enviadoPor: "ana", enviado: T0 - 2 * DIA, via: "aprobaciones" }] }),
  );
  assert.equal(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="viejo"]'), null, "lo de la papelera no sale entre los registrados");
  assert.equal(ctx.doc.querySelectorAll("[data-admin-lista-registro] > li").length, 1);
  assert.equal(ctx.q("[data-admin-papelera-vacio]").hidden, true);

  const li = ctx.q('[data-admin-lista-papelera] [data-admin-papelera-id="viejo"]');
  assert.equal(li.tagName, "LI");
  assert.match(li.textContent, /VIEJO · demo/);
  assert.match(li.textContent, /viejo/);
  assert.match(li.textContent, /@ana/, "quién lo mandó");
  assert.equal(Date.parse(ctx.q("time", li).dateTime), T0 - 2 * DIA, "cuándo");
  for (const sel of ["[data-admin-estado-btn]", "[data-admin-publicar-btn]", "[data-admin-papelera-btn]", "[data-admin-checklist-btn]"]) {
    assert.equal(li.querySelector(sel), null, `en la papelera no hay ${sel}`);
  }
  const botones = [...li.querySelectorAll("button")].map((b) => b.textContent.trim());
  assert.deepEqual(botones, ["Restaurar"], "un solo botón: Restaurar");
  assert.doesNotMatch(li.closest("section").textContent, /[Vv]aciar/, "no se ofrece vaciar");

  const btn = ctx.q("[data-papelera-restaurar-btn]", li);
  assert.ok(btn.getAttribute("aria-label")?.includes("VIEJO · demo"));
  btn.click();
  const dlg = ctx.q("#borrado-confirmar");
  assert.equal(dlg.open, true, "un paso de confirmación");
  assert.match(ctx.q("[data-confirmar-texto]").textContent, /borrador/i, "avisa de que vuelve como borrador");
  assert.ok(ctx.q("[data-confirmar-texto]").textContent.includes("VIEJO · demo"));
  assert.deepEqual(ctx.escrituras(), []);
  ctx.q("[data-confirmar-ok]").click();
  await espera();

  assert.deepEqual(ctx.posts().map((p) => p.body), [{ proyecto: "viejo", accion: "restaurar" }]);
  assert.equal(dlg.open, false);
  const t = ctx.tarjeta("viejo");
  assert.match(t.textContent, /Borrador/);
  assert.ok(ctx.q("[data-admin-papelera-btn]", t));
  assert.equal(ctx.doc.querySelectorAll("[data-admin-lista-papelera] > li").length, 0);
  assert.equal(ctx.q("[data-admin-papelera-vacio]").hidden, false, "la papelera vacía lo dice en una línea");
  assert.equal(ctx.q("[data-admin-exito]").hidden, false);
  assert.deepEqual(ctx.errores, []);
});

test("c8 · si restaurar falla, el error se ve en el diálogo de un paso y el proyecto sigue en la papelera", async () => {
  const ctx = await iniciar(
    montar({
      registro: [proyecto("viejo")],
      papelera: [{ proyecto: "viejo", nombre: "VIEJO · demo", estadoPrevio: "borrador", enviadoPor: "ana", enviado: T0 - DIA, via: "propietario" }],
      respuestaPost: (b) => (b.accion === "restaurar" ? { status: 409, cuerpo: { error: "El proyecto no está en la papelera" } } : null),
    }),
  );
  ctx.q('[data-admin-papelera-id="viejo"] [data-papelera-restaurar-btn]').click();
  ctx.q("[data-confirmar-ok]").click();
  await espera();
  assert.equal(ctx.q("#borrado-confirmar").open, true);
  assert.equal(ctx.q("[data-confirmar-error]").hidden, false);
  assert.match(ctx.q("[data-confirmar-error]").textContent, /no está en la papelera/);
});

// ---------- 7. Avance de la checklist, errores y datos hostiles ----------

test("c11 · mandar a la papelera CONSERVA el avance de la checklist de ese proyecto y cierra su checklist", async () => {
  const ctx = await iniciar(montar({ esPropietario: true, almacen: { [K("usv")]: '["kit","wiki"]', [K("asv")]: '["kit"]', tema: "dark" } }));
  ctx.q("[data-admin-checklist-btn]", ctx.tarjeta("usv")).click();
  assert.equal(ctx.q("[data-admin-checklist-zona]").hidden, false);

  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  ctx.q("[data-borrado-final]").click();
  await espera();

  assert.ok(ctx.q('[data-admin-lista-papelera] [data-admin-papelera-id="usv"]'));
  assert.equal(ctx.w.localStorage.getItem(K("usv")), '["kit","wiki"]', "se puede restaurar: el avance no se pierde");
  assert.equal(ctx.w.localStorage.getItem(K("asv")), '["kit"]');
  assert.equal(ctx.w.localStorage.getItem("tema"), "dark");
  assert.equal(ctx.q("[data-admin-checklist-zona]").hidden, true, "la checklist de un proyecto en la papelera no se queda abierta");

  // Restaurado, la checklist recupera lo marcado.
  ctx.q('[data-admin-papelera-id="usv"] [data-papelera-restaurar-btn]').click();
  ctx.q("[data-confirmar-ok]").click();
  await espera();
  ctx.q("[data-admin-checklist-btn]", ctx.tarjeta("usv")).click();
  assert.match(ctx.q("[data-admin-checklist-resumen]").textContent, /2 de 5 pasos hechos/);
});

test("c10 · si el servidor rechaza el envío, el error se ve dentro del diálogo, que sigue abierto, y nada cambia", async () => {
  for (const [status, error, patron] of [
    [400, "Escribe el identificador exacto del proyecto para confirmar", /identificador/i],
    [409, "Ya hay una solicitud abierta para este proyecto", /Ya hay una solicitud abierta/],
    [500, "x", /servidor|intenta/i],
  ]) {
    const ctx = await iniciar(montar({ almacen: { [K("usv")]: '["kit"]' }, respuestaPost: () => ({ status, cuerpo: { error } }) }));
    ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
    ctx.hastaElFinal("usv");
    ctx.q("[data-borrado-final]").click();
    await espera();
    assert.equal(ctx.dlg().open, true, `${status}: el diálogo sigue abierto`);
    const err = ctx.q("[data-borrado-error]");
    assert.equal(err.hidden, false, `${status}: error visible`);
    assert.match(err.textContent, patron, `${status}: «${err.textContent}»`);
    assert.equal(ctx.q("[data-borrado-final]").disabled, false, `${status}: se puede reintentar`);
    assert.equal(ctx.w.localStorage.getItem(K("usv")), '["kit"]');
    ctx.q("[data-borrado-cancelar]").click();
    assert.ok(ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")), `${status}: la tarjeta no cambia`);
    assert.equal(ctx.$("[data-borrado-solicitud]"), null);
    // Al reabrir no queda el error anterior.
    ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
    assert.equal(ctx.q("[data-borrado-error]").hidden, true);
  }
});

test("c10 · mientras se envía, el botón final no admite un segundo clic: una sola petición", async () => {
  const ctx = await iniciar(montar());
  ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")).click();
  ctx.hastaElFinal("usv");
  const fin = ctx.q("[data-borrado-final]");
  fin.click();
  fin.click();
  fin.click();
  await espera();
  assert.equal(ctx.posts().length, 1);
});

test("c19 · si /api/borrado no carga, el panel sigue funcionando y lo dice en una línea dentro de «Papelera»", async () => {
  const ctx = await iniciar(montar({ fallaListado: 503 }));
  assert.equal(ctx.q("[data-admin-error]").hidden, true, "no es un error del panel entero");
  assert.ok(ctx.q("[data-admin-estado-btn]", ctx.tarjeta("usv")), "las tarjetas se pintan");
  assert.ok(ctx.q("[data-admin-papelera-btn]", ctx.tarjeta("usv")), "y se puede intentar mandar a la papelera: el servidor decide");
  const linea = ctx.q("[data-admin-papelera-error]");
  assert.equal(linea.hidden, false);
  assert.ok(linea.textContent.trim().length > 0);
  assert.doesNotMatch(linea.textContent, /\n/);
  assert.equal(ctx.q("[data-admin-papelera-vacio]").hidden, true, "no afirma que la papelera está vacía si no lo sabe");
  assert.deepEqual(ctx.errores, []);
});

test("c16 · datos hostiles (nombre, quién la abrió, quién lo mandó) se pintan como texto", async () => {
  const xss = '<img src=x onerror="alert(1)">';
  const ctx = await iniciar(
    montar({
      registro: [proyecto("usv", { nombre: xss }), proyecto("viejo", { nombre: xss })],
      solicitudes: [solicitudDe("usv", { solicitadoPor: xss })],
      papelera: [{ proyecto: "viejo", nombre: xss, estadoPrevio: "borrador", enviadoPor: xss, enviado: T0, via: "propietario" }],
    }),
  );
  ctx.q("[data-borrado-aprobar-btn]", ctx.tarjeta("usv")).click();
  assert.ok(ctx.q("[data-borrado-texto]").textContent.includes(xss), "el nombre se ve como texto en el diálogo");
  ctx.q("[data-borrado-cancelar]").click();
  ctx.q('[data-admin-papelera-id="viejo"] [data-papelera-restaurar-btn]').click();
  assert.ok(ctx.q("[data-confirmar-texto]").textContent.includes(xss));
  assert.equal(ctx.root.querySelector("img"), null, "nada de HTML a partir de datos");
  assert.deepEqual(ctx.errores, []);
});
