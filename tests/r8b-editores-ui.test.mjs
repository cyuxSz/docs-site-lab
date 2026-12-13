// Lote R8b · Interfaz del borrado de proyectos para editores (no entran a /admin*): página estática /borrado/
// (src/pages/borrado.astro + src/scripts/borrado.ts) y el aviso de una línea en /<id>/auditoria/.
// jsdom sobre el marcado real de la página y un servidor de mentira con el contrato de /api/borrado.
// Lo que solo se ve en un navegador o con login real va en «Verificación» de la spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const existe = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const read = (p) => {
  assert.ok(existe(p), `falta ${p}`);
  return readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
};
const PAGE_PATH = "src/pages/borrado.astro";
const SCRIPT_PATH = "src/scripts/borrado.ts";
const ADMIN_PAGE = "src/pages/admin/proyectos.astro";
const AUD_PAGE = "src/pages/[project]/auditoria.astro";
const AUD_SCRIPT = "src/scripts/auditoria.ts";
const CSS_PATH = "src/styles/global.css";
const SIN_HTML = /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/;
const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const DIA = 864e5;
const AVISO_DESPLIEGUE = "El proyecto estaba publicado: sale de la web en el próximo despliegue";

const solicitudDe = (extra = {}) => ({
  id: 4,
  proyecto: "usv",
  solicitadoPor: "ana",
  creado: T0 - DIA,
  caduca: T0 + 6 * DIA,
  necesarias: 3,
  validas: 1,
  yaAprobe: false,
  aprobaciones: [{ login: "ana", creado: T0 - DIA, vigente: true }],
  ...extra,
});

// Marcado del <dialog id="…"> de una página .astro, o "" si no está.
const dialogoDe = (src, id) => src.match(new RegExp(`<dialog\\b[^>]*id="${id}"[\\s\\S]*?</dialog>`))?.[0] ?? "";
const datosDe = (html) => [...new Set([...html.matchAll(/\bdata-borrado-[a-z-]+/g)].map((m) => m[0]))].sort();

// Monta /borrado/<consulta> con el estado de servidor dado. `get` puede forzar la respuesta del GET.
function montar({ consulta = "?proyecto=usv", yo = "edu", nombre = "USV · demo", solicitud = solicitudDe(), enPapelera = false, puedeSolicitar = false, esPropietario = false, get, post } = {}) {
  const astro = read(PAGE_PATH).replace(/^---[^]*?---/, "");
  const marcado = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(marcado, "debe extraer el marcado principal de borrado.astro (con el diálogo dentro de <main>)");
  const errores = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errores.push(e));
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${marcado[0]}</body></html>`, { url: `https://docs.example/borrado/${consulta}`, virtualConsole });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };

  const est = { solicitud: solicitud ? { ...solicitud } : null, enPapelera };
  const llamadas = [];
  const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
  const fetchFn = async (url, init = {}) => {
    const method = init.method || "GET";
    const u = String(url);
    llamadas.push({ url: u, method, init, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (method === "GET" && u.startsWith("/api/borrado")) {
      if (get) return json(get.cuerpo, get.status);
      return json({ yo, proyecto: { id: "usv", nombre }, enPapelera: est.enPapelera, puedeSolicitar, esPropietario, necesarias: 3, solicitud: est.enPapelera ? null : est.solicitud });
    }
    if (method === "POST" && u === "/api/borrado") {
      const b = JSON.parse(init.body);
      if (post) return json(post.cuerpo, post.status);
      if (b.accion !== "aprobar") return json({ error: "No tienes permiso para esta acción" }, 403);
      if (b.confirmacion !== b.proyecto) return json({ error: "Escribe el identificador exacto del proyecto para confirmar" }, 400);
      const s = est.solicitud;
      s.validas += 1;
      s.yaAprobe = true;
      s.aprobaciones = [...s.aprobaciones, { login: yo, creado: Date.now(), vigente: true }];
      if (s.validas >= 3) {
        est.enPapelera = true;
        return json({ papelera: true, estadoPrevio: "activo", saleEnProximoDespliegue: true, mensaje: AVISO_DESPLIEGUE, solicitud: { ...s } });
      }
      return json({ papelera: false, solicitud: { ...s } });
    }
    return json({ error: "No encontrado" }, 404);
  };

  const doc = w.document;
  const root = doc.querySelector("[data-borrado-pagina]");
  assert.ok(root, "falta [data-borrado-pagina]");
  const q = (sel, donde = doc) => {
    const el = donde.querySelector(sel);
    assert.ok(el, `falta ${sel}`);
    return el;
  };
  const escribir = (el, valor) => {
    el.value = valor;
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  const posts = () => llamadas.filter((c) => c.method === "POST");
  const estado = () => q("[data-borrado-estado]").textContent.trim();
  const aprobarVisible = () => {
    const btn = doc.querySelector("[data-borrado-aprobar-btn]");
    return Boolean(btn) && !btn.hidden && !btn.closest("[hidden]");
  };
  return { w, doc, root, q, escribir, posts, estado, aprobarVisible, fetchFn, llamadas, errores, est };
}

async function iniciar(ctx) {
  const mod = await import("../src/scripts/borrado.ts").catch(() => ({}));
  assert.equal(typeof mod.iniciarBorrado, "function", `falta ${SCRIPT_PATH} → iniciarBorrado`);
  await mod.iniciarBorrado(ctx.root, { fetchFn: ctx.fetchFn });
  await espera();
  return ctx;
}

// ---------- 1. Página /borrado/ ----------

test("c13 · /borrado/ es una página estática fuera de /admin, con Base, main#contenido, fuera del buscador y sin estilos propios", () => {
  const src = read(PAGE_PATH);
  assert.equal(existe("src/pages/admin/borrado.astro"), false, "no vive bajo /admin: los editores no pasan esa puerta");
  assert.match(src, /import Base from ["']\.\.\/layouts\/Base\.astro["']/);
  assert.match(src, /<Base\b[^>]*title="[^"]+"/);
  assert.match(src, /<main\b[^>]*id="contenido"[^>]*tabindex="-1"/);
  assert.match(src, /<main\b[^>]*data-pagefind-ignore="all"/);
  assert.match(src, /<main\b[^>]*data-borrado-pagina/);
  assert.equal((src.match(/<h1\b/g) ?? []).length, 1, "un solo <h1>");
  assert.match(src, /<p\b[^>]*data-borrado-estado[^>]*aria-live="polite"/, "los mensajes de una línea van en una región viva");
  assert.match(src, /<[a-z0-9]+\b[^>]*data-borrado-detalle[^>]*hidden/, "el detalle empieza oculto");
  for (const attr of ["data-borrado-proyecto", "data-borrado-conteo", "data-borrado-quien", "data-borrado-aprobaron", "data-borrado-aprobar-btn"]) {
    assert.ok(src.includes(attr), `falta ${attr}`);
  }
  assert.match(src, /import\s+["']\.\.\/scripts\/borrado(\.ts)?["']/);
  assert.doesNotMatch(src, /getStaticPaths|projects\.json|readFileSync/, "no depende de qué proyectos hay en el build: sirve también para borradores");
  assert.doesNotMatch(src, /is:inline|set:html|\bstyle=|<style\b/);
  assert.doesNotMatch(src, /class="[^"]*\bcard\b/, "sin tarjetas");
  assert.doesNotMatch(src.replace(/^---[^]*?---/, ""), /[—–]/, "sin rayas largas");
  assert.doesNotMatch(src, /[Vv]aciar|data-papelera-restaurar|data-admin-papelera-btn/, "aquí solo se aprueba");
  const css = read(CSS_PATH);
  for (const m of src.matchAll(/class="([^"{}]+)"/g)) for (const c of m[1].split(/\s+/).filter(Boolean)) assert.ok(css.includes(`.${c}`), `.${c} ya existe en global.css`);
});

test("c13 · /borrado/ usa el mismo diálogo de tres pasos que /admin/proyectos/ y el mismo módulo", () => {
  const propio = dialogoDe(read(PAGE_PATH), "borrado-dialogo");
  const admin = dialogoDe(read(ADMIN_PAGE), "borrado-dialogo");
  assert.ok(propio, `falta <dialog id="borrado-dialogo"> en ${PAGE_PATH}`);
  assert.ok(admin, `falta <dialog id="borrado-dialogo"> en ${ADMIN_PAGE}`);
  assert.match(propio, /<dialog\b[^>]*class="[^"]*\batajos-dialog\b/);
  assert.deepEqual(datosDe(propio), datosDe(admin), "los dos diálogos tienen las mismas piezas");
  assert.ok(datosDe(propio).length >= 9);

  const script = read(SCRIPT_PATH);
  assert.match(script, /from\s+["']\.\/borrado-dialogo\.ts["']/, "un solo controlador del diálogo");
  assert.match(script, /from\s+["']\.\.\/lib\/borrado\.ts["']/);
  assert.doesNotMatch(script, SIN_HTML);
  assert.doesNotMatch(script, /\.style\.|setAttribute\(\s*"style"/);
  assert.doesNotMatch(script, /api\/admin/, "no toca rutas de administración");
  assert.doesNotMatch(script, /"solicitar"|"restaurar"|"cancelar"|cuerpoSolicitarBorrado|cuerpoRestaurarProyecto|cuerpoCancelarBorrado/, "desde aquí solo se aprueba");
  const css = read(CSS_PATH);
  const clases = [...script.matchAll(/(?:className\s*=\s*|classList\.add\()\s*"([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean));
  for (const c of new Set(clases)) assert.ok(css.includes(`.${c}`), `.${c} ya existe en global.css`);
});

test("c13 · con solicitud abierta muestra la cuenta, quién la abrió, cuándo caduca y quién ha aprobado, y pide el estado solo de ese proyecto", async () => {
  const ctx = await iniciar(montar({ solicitud: solicitudDe({ validas: 2, aprobaciones: [{ login: "ana", creado: T0 - DIA, vigente: true }, { login: "beto", creado: T0 - 3600e3, vigente: true }, { login: "ex", creado: T0 - 60e3, vigente: false }] }) }));
  assert.equal(ctx.llamadas.length, 1);
  assert.equal(ctx.llamadas[0].url, "/api/borrado?proyecto=usv");
  assert.equal(ctx.llamadas[0].method, "GET");
  assert.equal(ctx.llamadas[0].init.credentials, "same-origin");
  assert.equal(ctx.llamadas[0].init.cache, "no-store");

  const detalle = ctx.q("[data-borrado-detalle]");
  assert.equal(detalle.hidden, false);
  assert.match(ctx.q("[data-borrado-proyecto]").textContent, /USV · demo/);
  assert.match(ctx.q("[data-borrado-proyecto]").textContent, /usv/);
  assert.equal(ctx.q("[data-borrado-conteo]").textContent.trim(), "Solicitud de borrado: 2 de 3 aprobaciones");
  const quien = ctx.q("[data-borrado-quien]");
  assert.match(quien.textContent, /@ana/);
  assert.match(quien.textContent, /caduca/i);
  assert.equal(Date.parse(ctx.q("time", quien).dateTime), ctx.est.solicitud.caduca);
  const aprobaron = ctx.q("[data-borrado-aprobaron]").textContent;
  assert.match(aprobaron, /@ana/);
  assert.match(aprobaron, /@beto/);
  assert.match(aprobaron, /@ex[^@]*no cuenta/i, "se ve qué aprobación dejó de contar");
  assert.equal(ctx.aprobarVisible(), true);
  assert.equal(ctx.q("[data-borrado-aprobar-btn]").textContent.trim(), "Aprobar");
  assert.equal(ctx.root.querySelector("[data-borrado-cancelar-btn], [data-papelera-restaurar-btn], [data-admin-papelera-btn]"), null, "ni cancelar, ni restaurar, ni abrir solicitudes");
  assert.deepEqual(ctx.errores, []);
});

test("c13 · «Aprobar» pasa por los tres pasos con el identificador tecleado, envía accion «aprobar» y actualiza la cuenta", async () => {
  const ctx = await iniciar(montar());
  const btn = ctx.q("[data-borrado-aprobar-btn]");
  btn.focus();
  btn.click();
  const dlg = ctx.q("#borrado-dialogo");
  assert.equal(dlg.open, true);
  assert.equal(dlg.dataset.paso, "1");
  assert.ok(dlg.contains(ctx.doc.activeElement), "el foco entra al diálogo");
  assert.match(ctx.q("[data-borrado-texto]").textContent, /1 de 3/);
  assert.ok(ctx.q("[data-borrado-texto]").textContent.includes("USV · demo"));
  assert.equal(ctx.q("[data-borrado-final]").hidden, true);

  const seguir = ctx.q("[data-borrado-seguir]");
  seguir.click();
  assert.equal(dlg.dataset.paso, "2");
  assert.equal(seguir.disabled, true);
  for (const mal of ["USV", "usv ", "us"]) {
    ctx.escribir(ctx.q("[data-borrado-input]"), mal);
    assert.equal(seguir.disabled, true, `«${mal}» no coincide`);
  }
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  assert.equal(seguir.disabled, false);
  seguir.click();
  assert.equal(dlg.dataset.paso, "3");
  assert.equal(ctx.posts().length, 0, "hasta el botón final no se envía nada");

  ctx.q("[data-borrado-final]").click();
  await espera();
  assert.deepEqual(ctx.posts().map((p) => [p.url, p.body]), [["/api/borrado", { proyecto: "usv", accion: "aprobar", confirmacion: "usv" }]]);
  assert.equal(ctx.posts()[0].init.credentials, "same-origin");
  assert.equal(dlg.open, false);
  assert.equal(ctx.q("[data-borrado-conteo]").textContent.trim(), "Solicitud de borrado: 2 de 3 aprobaciones");
  assert.match(ctx.q("[data-borrado-aprobaron]").textContent, /@edu/);
  assert.equal(ctx.aprobarVisible(), false, "quien ya aprobó no vuelve a ver «Aprobar»");
  assert.match(ctx.estado(), /2 de 3/, "el resultado se anuncia en la línea de estado");
  assert.notEqual(ctx.doc.activeElement, ctx.doc.body, "el foco no se pierde al cerrar");
  assert.deepEqual(ctx.errores, []);
});

test("c13 · cancelar o Escape en el diálogo no envía nada y devuelve el foco a «Aprobar»", async () => {
  const ctx = await iniciar(montar());
  const btn = ctx.q("[data-borrado-aprobar-btn]");
  btn.click();
  ctx.q("[data-borrado-seguir]").click();
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  ctx.q("[data-borrado-seguir]").click();
  ctx.q("[data-borrado-cancelar]").click();
  assert.equal(ctx.q("#borrado-dialogo").open, false);
  assert.equal(ctx.doc.activeElement, btn);

  btn.click();
  ctx.q("#borrado-dialogo").dispatchEvent(new ctx.w.Event("cancel", { cancelable: true }));
  assert.equal(ctx.q("#borrado-dialogo").open, false);
  await espera();
  assert.equal(ctx.posts().length, 0);
  assert.equal(ctx.q("[data-borrado-conteo]").textContent.trim(), "Solicitud de borrado: 1 de 3 aprobaciones");
});

test("c9 c13 · la tercera aprobación lo manda a la papelera: se dice, con el aviso del servidor, y ya no hay nada que aprobar", async () => {
  const ctx = await iniciar(montar({ solicitud: solicitudDe({ validas: 2 }) }));
  ctx.q("[data-borrado-aprobar-btn]").click();
  ctx.q("[data-borrado-seguir]").click();
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  ctx.q("[data-borrado-seguir]").click();
  ctx.q("[data-borrado-final]").click();
  await espera();
  assert.equal(ctx.posts().length, 1);
  assert.match(ctx.estado(), /papelera/i);
  assert.ok(ctx.estado().includes(AVISO_DESPLIEGUE), `aviso del servidor: «${ctx.estado()}»`);
  assert.equal(ctx.aprobarVisible(), false);
});

test("c13 · si el servidor rechaza la aprobación, el error se ve en el diálogo y la cuenta no cambia", async () => {
  const ctx = await iniciar(montar({ post: { status: 409, cuerpo: { error: "La solicitud caducó; hay que abrir una nueva" } } }));
  ctx.q("[data-borrado-aprobar-btn]").click();
  ctx.q("[data-borrado-seguir]").click();
  ctx.escribir(ctx.q("[data-borrado-input]"), "usv");
  ctx.q("[data-borrado-seguir]").click();
  ctx.q("[data-borrado-final]").click();
  await espera();
  assert.equal(ctx.q("#borrado-dialogo").open, true);
  assert.equal(ctx.q("[data-borrado-error]").hidden, false);
  assert.match(ctx.q("[data-borrado-error]").textContent, /caduc/);
  assert.equal(ctx.q("[data-borrado-conteo]").textContent.trim(), "Solicitud de borrado: 1 de 3 aprobaciones");
});

test("c13 · sin solicitud, sin permiso, en la papelera o sin sesión lo dice en una línea y no ofrece aprobar", async () => {
  const casos = [
    ["sin solicitud", { solicitud: null }, /no hay (ninguna )?solicitud/i],
    ["ya aprobó", { solicitud: solicitudDe({ validas: 2, yaAprobe: true }) }, null],
    ["en la papelera", { enPapelera: true }, /papelera/i],
    ["sin permiso", { get: { status: 403, cuerpo: { error: "No tienes permiso para esta acción" } } }, /permiso/i],
    ["sin sesión", { get: { status: 401, cuerpo: { error: "Sesión requerida" } } }, /sesi[oó]n/i],
    ["no existe (admin)", { get: { status: 404, cuerpo: { error: "Proyecto no encontrado" } } }, /existe/i],
    ["servidor caído", { get: { status: 503, cuerpo: { error: "Papelera de proyectos no disponible" } } }, /disponible|intenta/i],
  ];
  for (const [nombre, opciones, patron] of casos) {
    const ctx = await iniciar(montar(opciones));
    assert.equal(ctx.aprobarVisible(), false, `${nombre}: sin «Aprobar»`);
    assert.equal(ctx.posts().length, 0, nombre);
    if (patron) {
      assert.match(ctx.estado(), patron, `${nombre}: «${ctx.estado()}»`);
      assert.doesNotMatch(ctx.estado(), /\n/, `${nombre}: una línea`);
      assert.equal(ctx.q("[data-borrado-detalle]").hidden, true, `${nombre}: sin detalle`);
    } else {
      // Quien ya aprobó sigue viendo la solicitud, sin el botón.
      assert.equal(ctx.q("[data-borrado-detalle]").hidden, false);
      assert.match(ctx.q("[data-borrado-conteo]").textContent, /2 de 3 aprobaciones/);
      assert.match(ctx.root.textContent, /ya aprobaste/i);
    }
    assert.doesNotMatch(ctx.estado(), /Cargando/, `${nombre}: no se queda cargando`);
    assert.deepEqual(ctx.errores, [], nombre);
  }
});

test("c13 · sin ?proyecto= o con un valor que no es un identificador, lo dice en una línea y no pide nada al servidor", async () => {
  for (const consulta of ["", "?proyecto=", "?proyecto=MAL%20ID", "?proyecto=..%2Fadmin", "?proyecto=admin", "?proyecto=borrado", "?proyecto=%3Cimg%20src%3Dx%3E"]) {
    const ctx = await iniciar(montar({ consulta }));
    assert.equal(ctx.llamadas.length, 0, `«${consulta}»: ninguna petición`);
    assert.match(ctx.estado(), /proyecto/i, `«${consulta}»: «${ctx.estado()}»`);
    assert.doesNotMatch(ctx.estado(), /Cargando/);
    assert.equal(ctx.q("[data-borrado-detalle]").hidden, true);
    assert.equal(ctx.aprobarVisible(), false);
    assert.equal(ctx.root.querySelector("img"), null);
  }
});

test("c13 c16 · datos hostiles del servidor se pintan como texto", async () => {
  const xss = '<img src=x onerror="alert(1)">';
  const ctx = await iniciar(montar({ nombre: xss, solicitud: solicitudDe({ solicitadoPor: xss, aprobaciones: [{ login: xss, creado: T0, vigente: true }] }) }));
  assert.ok(ctx.q("[data-borrado-proyecto]").textContent.includes(xss));
  ctx.q("[data-borrado-aprobar-btn]").click();
  assert.ok(ctx.q("[data-borrado-texto]").textContent.includes(xss));
  assert.equal(ctx.root.querySelector("img"), null, "nada de HTML a partir de datos");
  assert.deepEqual(ctx.errores, []);
});

// ---------- 2. Aviso en /<id>/auditoria/ ----------

test("c14 · /<id>/auditoria/ trae una línea oculta para el aviso de borrado y el script la rellena con la lógica de src/lib/borrado.ts", () => {
  const pagina = read(AUD_PAGE);
  const linea = pagina.match(/<p\b[^>]*data-auditoria-borrado[^>]*>/)?.[0] ?? "";
  assert.ok(linea, `falta <p data-auditoria-borrado> en ${AUD_PAGE}`);
  assert.match(linea, /\bhidden\b/, "empieza oculta: solo la ve quien puede aprobar");
  assert.match(linea, /class="[^"]*\badmin-aviso\b/, "reusa .admin-aviso");
  assert.match(linea, /role="status"/);
  assert.equal((pagina.match(/data-auditoria-borrado/g) ?? []).length, 1, "una sola línea");
  assert.doesNotMatch(pagina, /\/borrado\//, "el enlace lo pone el script, solo cuando hay solicitud");
  assert.ok(pagina.indexOf("data-auditoria-borrado") < pagina.indexOf("<h2>Sin auditar</h2>"), "va arriba, antes de las listas");

  const script = read(AUD_SCRIPT);
  assert.match(script, /from\s+["']\.\.\/lib\/borrado(\.ts)?["']/);
  for (const f of ["urlBorrado", "normalizarEstadoBorrado", "avisoAuditoriaBorrado"]) assert.match(script, new RegExp(`\\b${f}\\(`), f);
  assert.match(script, /data-auditoria-borrado/);
  assert.doesNotMatch(script, /["'`]\/api\/borrado/, "la ruta sale de urlBorrado, no se repite a mano");
  assert.doesNotMatch(script, /["'`]\/borrado\//, "el enlace sale de avisoAuditoriaBorrado");
  assert.doesNotMatch(script, SIN_HTML);
  // Desde la auditoría no se aprueba: solo se enlaza. Lote publicar-editores: el único POST permitido es el de
  // «Publicar» a /api/proyectos/publicar (URL_PUBLICAR); /api/borrado solo se lee (pedirJson hace GET).
  assert.doesNotMatch(script, /borrado-dialogo/, "desde la auditoría no se aprueba: solo se enlaza");
  assert.doesNotMatch(script, /method:\s*["'](DELETE|PUT|PATCH)["']/, "ninguna otra escritura");
  assert.equal((script.match(/method:\s*["']POST["']/g) ?? []).length, 1, "un solo POST");
  assert.match(script, /fetch\(\s*URL_PUBLICAR\s*,\s*\{\s*method:\s*["']POST["']/, "y es el de publicar");
  const usosBorrado = (script.match(/urlBorrado\(/g) ?? []).length;
  assert.equal((script.match(/pedirJson\(\s*urlBorrado\(/g) ?? []).length, usosBorrado, "/api/borrado solo se consulta con GET");
});

// ---------- 3. Documentación ----------

test("c18 · el README lista /borrado/ en la tabla de rutas y cuenta dónde se aprueba", () => {
  const readme = read("README.md");
  const fila = readme.split("\n").find((l) => l.startsWith("| `/borrado/` |"));
  assert.ok(fila, "falta la fila de /borrado/ en la tabla de rutas");
  assert.match(fila, /solicitud|aprob/i);
  assert.match(readme, /\/borrado\/\?proyecto=/, "dice cómo se enlaza la solicitud de un proyecto");
  assert.doesNotMatch(readme, /bot[oó]n «Borrar»|borrar borradores/i);
});
