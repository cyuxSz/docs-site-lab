// Lote R7 · Alta más fluida: panel /admin/proyectos/ con jsdom sobre el marcado real de admin/proyectos.astro.
// Autocompletar desde el repositorio, comandos exactos, pasos marcables con avance en localStorage,
// enlace «Ver en la guía» por paso y pintado seguro. Más unas comprobaciones estáticas de la página y del script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SCRIPT_PATH = "src/scripts/admin-proyectos.ts";
const PAGE_PATH = "src/pages/admin/proyectos.astro";
const CSS_PATH = "src/styles/global.css";
const K = (id) => `cuenta:ana:admin-proyectos:pasos:${id}`;
const espera = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const USV = {
  id: "usv",
  nombre: "USV · usv_software",
  resumen: "Barco",
  repo: "vanttec/usv_software",
  rama: "develop",
  soloHardware: false,
  kind: "superficie",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["electronica"],
  editores: ["ana"],
  estado: "borrador",
};
const DRON = {
  id: "dron-hw",
  nombre: "Dron · mecánica",
  resumen: "Chasis",
  repo: "",
  soloHardware: true,
  kind: "aereo",
  theme: { accent: "#49C1D2", deep: "#0491AD", warm: "#F0900D" },
  disciplinas: ["mecanica"],
  editores: [],
  estado: "borrador",
};

// Monta el marcado real de la página y un fetch de mentira con el registro dado.
function montar({ registro = [], almacen = {}, prepararVentana } = {}) {
  const astro = read(PAGE_PATH).replace(/^---[^]*?---/, "");
  const marcado = astro.match(/<main[\s\S]*<\/dialog>/);
  assert.ok(marcado, "debe extraer el marcado principal de admin/proyectos.astro");
  const errores = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errores.push(e));
  const dom = new JSDOM(`<!doctype html><html lang="es"><body>${marcado[0]}</body></html>`, {
    url: "https://docs.example/admin/proyectos/",
    virtualConsole,
  });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.document.documentElement.dataset.cuentaLectura = "ana";
  for (const [k, v] of Object.entries(almacen)) w.localStorage.setItem(k, v);
  const copiados = [];
  w.navigator.clipboard = {
    async writeText(txt) {
      copiados.push(txt);
    },
  };
  prepararVentana?.(w);

  let datos = registro.map((p) => ({ ...p }));
  // Papelera del servidor de mentira: quien mira es propietario, así que su solicitud manda el proyecto directo.
  let papelera = [];
  const llamadas = [];
  const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
  const fetchFn = async (url, init = {}) => {
    const method = init.method || "GET";
    llamadas.push({ url: String(url), method, init });
    if (String(url) === "/api/borrado") {
      if (method === "GET") return json({ yo: "cyuxSz", esPropietario: true, necesarias: 3, papelera, solicitudes: [] });
      if (method !== "POST") return json({ error: "Método no permitido" }, 405);
      const c = JSON.parse(init.body);
      const p = datos.find((x) => x.id === c.proyecto);
      if (!p) return json({ error: "Proyecto no encontrado" }, 404);
      if (c.accion !== "solicitar" || c.confirmacion !== c.proyecto) return json({ error: "Escribe el identificador exacto del proyecto para confirmar" }, 400);
      papelera = [...papelera, { proyecto: p.id, nombre: p.nombre, estadoPrevio: p.estado, enviadoPor: "cyuxSz", enviado: Date.now(), via: "propietario" }];
      return json({ papelera: true, estadoPrevio: p.estado, saleEnProximoDespliegue: false });
    }
    if (String(url) !== "/api/admin/proyectos") return json({ error: "No encontrado" }, 404);
    if (method === "GET") {
      return json({ yo: "cyuxSz", proyectosRegistro: datos.map((p) => (papelera.some((x) => x.proyecto === p.id) ? { ...p, estado: "papelera" } : p)), proyectosJson: [] });
    }
    const b = JSON.parse(init.body);
    if (method === "POST") {
      const creado = { ...b, creadoPor: "cyuxSz", creado: "2026-12-01T12:00:00Z" };
      datos.push(creado);
      return json({ proyecto: creado }, 201);
    }
    if (method === "PATCH") {
      datos = datos.map((p) => (p.id === b.id ? { ...p, estado: b.estado } : p));
      return json({ proyecto: datos.find((p) => p.id === b.id) });
    }
    return json({ error: "No encontrado" }, 404);
  };

  const doc = w.document;
  const root = doc.querySelector("[data-admin-proyectos]");
  assert.ok(root, "falta [data-admin-proyectos]");
  const $ = (sel) => doc.querySelector(sel);
  const escribir = (sel, valor) => {
    const el = $(sel);
    el.value = valor;
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  const verChecklist = (id) => {
    const btn = $(`[data-admin-proy-id="${id}"] [data-admin-checklist-btn]`);
    assert.ok(btn, `falta «Ver checklist» del proyecto ${id}`);
    btn.click();
    const zona = $("[data-admin-checklist-zona]");
    assert.equal(zona.hidden, false);
    return zona;
  };
  return { w, doc, root, $, escribir, verChecklist, fetchFn, llamadas, copiados, errores };
}

async function iniciar(ctx) {
  const mod = await import("../src/scripts/admin-proyectos.ts");
  assert.equal(typeof mod.iniciarAdminProyectos, "function", `falta ${SCRIPT_PATH} → iniciarAdminProyectos`);
  await mod.iniciarAdminProyectos(ctx.root, { fetchFn: ctx.fetchFn });
  assert.equal(ctx.$("[data-admin-contenido]").hidden, false);
  return ctx;
}

const pasosDe = (zona) => [...zona.querySelectorAll("[data-admin-checklist-pasos] > li")];
const casillaDe = (zona, clave) => {
  const cb = zona.querySelector(`[data-admin-checklist-pasos] input[type="checkbox"][data-admin-paso="${clave}"]`);
  assert.ok(cb, `falta la casilla del paso «${clave}»`);
  return cb;
};
const resumenDe = (ctx) => ctx.$("[data-admin-checklist-resumen]").textContent;
// Nombre accesible aproximado: aria-label, aria-labelledby o el <label> que la envuelve.
function nombreAccesible(doc, el) {
  const al = el.getAttribute("aria-label");
  if (al) return al;
  const ids = el.getAttribute("aria-labelledby");
  if (ids) return ids.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? "").join(" ");
  return el.closest("label")?.textContent ?? "";
}

// ---------- 1. Autocompletar desde el repositorio ----------

test("c3 · al escribir el repositorio se rellenan «Identificador» y «Nombre», y siguen al repositorio mientras no se toquen", async () => {
  const ctx = await iniciar(montar());
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  assert.equal(ctx.$("#proy-id").value, "usv-software");
  assert.equal(ctx.$("#proy-nombre").value, "Usv Software");

  ctx.escribir("#proy-repo", "vanttec/asv_control");
  assert.equal(ctx.$("#proy-id").value, "asv-control", "la sugerencia sigue al repositorio");
  assert.equal(ctx.$("#proy-nombre").value, "Asv Control");

  // Reservado: no propone id y no deja la sugerencia vieja; el nombre sí.
  ctx.escribir("#proy-repo", "vanttec/admin");
  assert.equal(ctx.$("#proy-id").value, "");
  assert.equal(ctx.$("#proy-nombre").value, "Admin");

  // Repositorio a medias o borrado: se retira lo que el formulario había propuesto.
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  ctx.escribir("#proy-repo", "vanttec");
  assert.equal(ctx.$("#proy-id").value, "");
  assert.equal(ctx.$("#proy-nombre").value, "");
  assert.deepEqual(ctx.errores, []);
});

test("c3 · con las sugerencias basta para guardar: el POST lleva el id y el nombre propuestos", async () => {
  const ctx = await iniciar(montar());
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  ctx.escribir("#proy-resumen", "Vehículo de superficie");
  ctx.$("[data-admin-proy-form]").dispatchEvent(new ctx.w.Event("submit", { cancelable: true }));
  await espera();
  const post = ctx.llamadas.find((c) => c.method === "POST");
  assert.ok(post, `envía el POST (error local: «${ctx.$("[data-admin-proy-error]").textContent}»)`);
  const body = JSON.parse(post.init.body);
  assert.equal(body.id, "usv-software");
  assert.equal(body.nombre, "Usv Software");
  assert.equal(body.repo, "vanttec/usv_software");
});

test("c4 · lo que la persona escribió nunca se pisa, ni antes ni después de escribir el repositorio", async () => {
  const ctx = await iniciar(montar());
  // Escribe el nombre antes que el repositorio.
  ctx.escribir("#proy-nombre", "USV · barco");
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  assert.equal(ctx.$("#proy-nombre").value, "USV · barco");
  assert.equal(ctx.$("#proy-id").value, "usv-software", "el otro campo sí se propone");

  // Corrige el id propuesto y luego cambia el repositorio.
  ctx.escribir("#proy-id", "usv");
  ctx.escribir("#proy-repo", "vanttec/uuv_software");
  assert.equal(ctx.$("#proy-id").value, "usv");
  assert.equal(ctx.$("#proy-nombre").value, "USV · barco");

  // Aunque teclee justo lo mismo que la sugerencia, ya es suyo.
  ctx.escribir("#proy-id", "uuv-software");
  ctx.escribir("#proy-repo", "vanttec/asv_control");
  assert.equal(ctx.$("#proy-id").value, "uuv-software");

  // Si lo vacía a mano, vuelve a proponerse.
  ctx.escribir("#proy-id", "");
  ctx.escribir("#proy-repo", "vanttec/asv_control2");
  assert.equal(ctx.$("#proy-id").value, "asv-control2");
});

test("c4 · tampoco se pisa un valor que no puso el autocompletado, aunque llegara sin evento de teclado", async () => {
  const ctx = await iniciar(montar());
  // Autorrelleno del navegador o restauración del formulario: valor sin evento input.
  ctx.$("#proy-id").value = "dron-hw";
  ctx.$("#proy-nombre").value = "Dron · mecánica";
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  assert.equal(ctx.$("#proy-id").value, "dron-hw");
  assert.equal(ctx.$("#proy-nombre").value, "Dron · mecánica");
});

test("c4 · «Limpiar» reinicia el seguimiento: después vuelve a proponer id y nombre", async () => {
  const ctx = await iniciar(montar());
  ctx.escribir("#proy-repo", "vanttec/usv_software");
  ctx.escribir("#proy-id", "usv");
  ctx.escribir("#proy-nombre", "USV · barco");
  ctx.$("[data-admin-proy-limpiar]").click();
  assert.equal(ctx.$("#proy-id").value, "");
  assert.equal(ctx.$("#proy-nombre").value, "");
  assert.equal(ctx.$("#proy-repo").value, "");

  ctx.escribir("#proy-repo", "vanttec/asv_control");
  assert.equal(ctx.$("#proy-id").value, "asv-control");
  assert.equal(ctx.$("#proy-nombre").value, "Asv Control");
});

test("c3 · la ayuda del campo «Repositorio» avisa de que propone el identificador y el nombre", () => {
  const src = read(PAGE_PATH);
  const ayuda = src.match(/<p\b[^>]*id="proy-repo-ayuda"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? "";
  assert.match(ayuda, /identificador/i);
  assert.match(ayuda, /nombre/i);
  assert.match(ayuda, /cambi|correg|edit/i, "dice que se pueden cambiar");
  assert.match(src, /<input\b[^>]*id="proy-repo"[^>]*aria-describedby="proy-repo-ayuda"/, "la ayuda sigue asociada al campo");
});

// ---------- 2. Checklist: comandos exactos, casillas y enlace a la guía ----------

test("c5 c6 · la checklist muestra y copia los comandos exactos: kit con --rama y Notion con sus argumentos", async () => {
  const ctx = await iniciar(montar({ registro: [USV, DRON] }));
  const zona = ctx.verChecklist("usv");
  const kit = "node tools/kit-proyecto.mjs vanttec/usv_software --id usv --rama develop";
  const notion = "node tools/importar-notion.mjs --pagina <url> --salida openwiki/importado";
  const codigos = [...zona.querySelectorAll("code")].map((c) => c.textContent);
  assert.ok(codigos.includes(kit), `comando del kit: ${JSON.stringify(codigos)}`);
  assert.ok(codigos.includes(notion), `comando de Notion: ${JSON.stringify(codigos)}`);

  for (const btn of zona.querySelectorAll("[data-admin-copiar]")) btn.click();
  await espera(10);
  assert.ok(ctx.copiados.includes(kit), "se copia el comando del kit tal cual");
  assert.ok(ctx.copiados.includes(notion), "se copia el comando de Notion tal cual");

  const zonaHw = ctx.verChecklist("dron-hw");
  const codigosHw = [...zonaHw.querySelectorAll("code")].map((c) => c.textContent);
  assert.deepEqual(codigosHw, ["node tools/importar-notion.mjs --db <url> --zip dron-hw.zip"]);
});

test("c8 · cada paso tiene una casilla nativa «Hecho» con su clave, dentro de la misma <ol> y con las clases que ya existen", async () => {
  const ctx = await iniciar(montar({ registro: [USV, DRON] }));
  const zona = ctx.verChecklist("usv");
  const pasos = pasosDe(zona);
  assert.equal(pasos.length, 5);
  assert.equal(ctx.$("[data-admin-checklist-pasos]").tagName, "OL");

  const claves = [];
  for (const li of pasos) {
    const casillas = li.querySelectorAll('input[type="checkbox"]');
    assert.equal(casillas.length, 1, "una casilla por paso");
    const cb = casillas[0];
    claves.push(cb.dataset.adminPaso);
    assert.equal(cb.checked, false);
    const label = cb.closest("label");
    assert.ok(label, "la casilla va dentro de un <label> (área de toque completa)");
    assert.ok(label.classList.contains("admin-check"), "reusa .admin-check");
    assert.equal(label.textContent.trim(), "Hecho");
    const titulo = li.querySelector("h4").textContent;
    const nombre = nombreAccesible(ctx.doc, cb);
    assert.ok(nombre.includes("Hecho") && nombre.includes(titulo), `el nombre accesible dice de qué paso es: «${nombre}»`);
  }
  assert.deepEqual(claves, ["kit", "wiki", "notion", "publicar", "auditoria"]);

  const zonaHw = ctx.verChecklist("dron-hw");
  assert.deepEqual(pasosDe(zonaHw).map((li) => li.querySelector('input[type="checkbox"]')?.dataset.adminPaso), ["editores", "paginas", "publicar", "auditoria"]);
});

test("c12 · cada paso lleva un único enlace «Ver en la guía» a su sección", async () => {
  const ctx = await iniciar(montar({ registro: [USV, DRON] }));
  const G = "/guia/agregar-proyecto/";
  const enlacesDe = (zona) =>
    pasosDe(zona).map((li) => {
      const as = [...li.querySelectorAll("a")].filter((a) => (a.getAttribute("href") ?? "").startsWith(G));
      assert.equal(as.length, 1, `un enlace a la guía en «${li.querySelector("h4").textContent}»`);
      assert.equal(as[0].textContent.trim(), "Ver en la guía");
      assert.ok(as[0].classList.contains("btn"), "reusa .btn");
      assert.equal(as[0].hasAttribute("target"), false, "se abre en la misma pestaña, como los demás enlaces del panel");
      const nombre = nombreAccesible(ctx.doc, as[0]) || as[0].textContent;
      assert.ok(nombre.startsWith("Ver en la guía"), `el nombre accesible empieza por el texto visible: «${nombre}»`);
      assert.ok(nombre.includes(li.querySelector("h4").textContent), `y dice de qué paso es: «${nombre}»`);
      return as[0].getAttribute("href");
    });
  assert.deepEqual(enlacesDe(ctx.verChecklist("usv")), [`${G}#kit`, `${G}#wiki`, `${G}#notion`, `${G}#publicar`, `${G}#auditar`]);
  assert.deepEqual(enlacesDe(ctx.verChecklist("dron-hw")), [`${G}#editores`, `${G}#notion`, `${G}#publicar`, `${G}#auditar`]);
});

// ---------- 3. Avance: marcar, guardar, recuperar y conservar al mandar a la papelera ----------

test("c9 · marcar y desmarcar un paso guarda el avance del proyecto, actualiza «N de M pasos hechos» y lo anuncia", async () => {
  const ctx = await iniciar(montar({ registro: [USV, DRON] }));
  const zona = ctx.verChecklist("usv");
  assert.match(resumenDe(ctx), /0 de 5 pasos hechos/);
  assert.match(resumenDe(ctx), /vanttec\/usv_software/, "el resumen conserva lo que ya decía");
  assert.equal(ctx.w.localStorage.getItem(K("usv")), null, "ver la checklist no escribe nada");

  casillaDe(zona, "kit").click();
  assert.equal(casillaDe(zona, "kit").checked, true);
  assert.deepEqual(JSON.parse(ctx.w.localStorage.getItem(K("usv"))), ["kit"]);
  assert.match(resumenDe(ctx), /1 de 5 pasos hechos/);
  assert.match(ctx.$("[data-admin-copiar-estado]").textContent, /1 de 5 pasos hechos/, "la región viva que ya existe lo anuncia");

  casillaDe(zona, "notion").click();
  assert.deepEqual(JSON.parse(ctx.w.localStorage.getItem(K("usv"))), ["kit", "notion"]);
  assert.match(resumenDe(ctx), /2 de 5 pasos hechos/);

  casillaDe(zona, "kit").click();
  assert.deepEqual(JSON.parse(ctx.w.localStorage.getItem(K("usv"))), ["notion"]);
  casillaDe(zona, "notion").click();
  assert.equal(ctx.w.localStorage.getItem(K("usv")), null, "sin pasos hechos no queda nada guardado");
  assert.match(resumenDe(ctx), /0 de 5 pasos hechos/);
  assert.equal(ctx.w.localStorage.getItem(K("dron-hw")), null, "no toca el avance de otro proyecto");
  assert.deepEqual(ctx.errores, []);
});

test("c9 c10 · al abrir la checklist se recupera el avance de ese proyecto y se ignora la basura guardada", async () => {
  const ctx = await iniciar(
    montar({
      registro: [USV, DRON],
      almacen: { [K("usv")]: '["wiki","zzz",3,"auditoria"]', [K("dron-hw")]: "{{{" },
    }),
  );
  let zona = ctx.verChecklist("usv");
  assert.deepEqual(pasosDe(zona).map((li) => li.querySelector('input[type="checkbox"]')?.checked ?? null), [false, true, false, false, true]);
  assert.match(resumenDe(ctx), /2 de 5 pasos hechos/);

  // Cada proyecto tiene el suyo; JSON inválido cuenta como «nada hecho» y no rompe.
  zona = ctx.verChecklist("dron-hw");
  assert.deepEqual(pasosDe(zona).map((li) => li.querySelector('input[type="checkbox"]')?.checked ?? null), [false, false, false, false]);
  assert.match(resumenDe(ctx), /0 de 4 pasos hechos/);
  casillaDe(zona, "paginas").click();
  assert.deepEqual(JSON.parse(ctx.w.localStorage.getItem(K("dron-hw"))), ["paginas"]);

  // Ocultar y volver a abrir conserva las marcas.
  ctx.$("[data-admin-checklist-cerrar]").click();
  zona = ctx.verChecklist("usv");
  assert.equal(casillaDe(zona, "wiki").checked, true);
  assert.match(resumenDe(ctx), /2 de 5 pasos hechos/);
  assert.deepEqual(ctx.errores, []);
});

test("c9 · activar el proyecto vuelve a pintar la checklist sin perder las marcas", async () => {
  const ctx = await iniciar(montar({ registro: [USV] }));
  let zona = ctx.verChecklist("usv");
  casillaDe(zona, "kit").click();
  ctx.$('[data-admin-proy-id="usv"] [data-admin-estado-btn]').click();
  await espera();
  assert.ok(ctx.llamadas.some((c) => c.method === "PATCH"));
  zona = ctx.$("[data-admin-checklist-zona]");
  assert.equal(zona.hidden, false);
  assert.equal(casillaDe(zona, "kit").checked, true);
  assert.match(resumenDe(ctx), /1 de 5 pasos hechos/);
});

test("c10 · si localStorage no está disponible, la checklist sigue funcionando en memoria y no lanza", async () => {
  const ctx = await iniciar(
    montar({
      registro: [USV],
      prepararVentana: (w) => {
        Object.defineProperty(w, "localStorage", {
          configurable: true,
          get() {
            throw new Error("bloqueado");
          },
        });
      },
    }),
  );
  const zona = ctx.verChecklist("usv");
  assert.equal(pasosDe(zona).length, 5);
  assert.match(resumenDe(ctx), /0 de 5 pasos hechos/);
  casillaDe(zona, "wiki").click();
  assert.equal(casillaDe(zona, "wiki").checked, true, "la casilla se queda marcada");
  assert.match(resumenDe(ctx), /1 de 5 pasos hechos/);
  assert.deepEqual(ctx.errores, [], "ningún error sin capturar");
});

// Recorre los tres pasos del diálogo tecleando el identificador y pulsa el botón final.
function tresPasos(ctx, id) {
  const dlg = ctx.$("#borrado-dialogo");
  assert.equal(dlg.open, true, "se abre el diálogo de tres pasos");
  assert.equal(dlg.dataset.paso, "1");
  ctx.$("[data-borrado-seguir]").click();
  assert.equal(dlg.dataset.paso, "2");
  assert.equal(ctx.$("[data-borrado-seguir]").disabled, true, "sin identificador no se continúa");
  const campo = ctx.$("[data-borrado-input]");
  campo.value = id;
  campo.dispatchEvent(new ctx.w.Event("input", { bubbles: true }));
  ctx.$("[data-borrado-seguir]").click();
  assert.equal(dlg.dataset.paso, "3");
  ctx.$("[data-borrado-final]").click();
}
const escriturasBorrado = (ctx) => ctx.llamadas.filter((c) => c.url === "/api/borrado" && c.method !== "GET");

test("c11 · al mandar un borrador a la papelera se conserva su avance", async () => {
  const ctx = await iniciar(
    montar({
      registro: [USV, DRON],
      almacen: { [K("usv")]: '["kit","wiki"]', [K("dron-hw")]: '["editores"]', tema: "dark" },
    }),
  );
  ctx.$('[data-admin-proy-id="usv"] [data-admin-papelera-btn]').click();
  assert.equal(ctx.$("#borrado-dialogo").open, true);
  assert.equal(ctx.w.localStorage.getItem(K("usv")), '["kit","wiki"]', "abrir el diálogo no cambia nada");
  assert.deepEqual(escriturasBorrado(ctx), [], "ni envía nada");
  tresPasos(ctx, "usv");
  await espera();
  const posts = escriturasBorrado(ctx);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].method, "POST");
  assert.deepEqual(JSON.parse(posts[0].init.body), { proyecto: "usv", accion: "solicitar", confirmacion: "usv" });
  assert.equal(ctx.llamadas.some((c) => c.method === "DELETE"), false, "ningún DELETE");
  assert.equal(ctx.$("#borrado-dialogo").open, false);
  assert.equal(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="usv"]'), null, "el proyecto sale de los registrados");
  assert.equal(ctx.w.localStorage.getItem(K("usv")), '["kit","wiki"]', "en la papelera se puede restaurar: el avance se conserva");
  assert.equal(ctx.w.localStorage.getItem(K("dron-hw")), '["editores"]');
  assert.equal(ctx.w.localStorage.getItem("tema"), "dark");
});

test("c11 · si el servidor rechaza el envío a la papelera, el avance se conserva", async () => {
  const ctx = montar({ registro: [USV], almacen: { [K("usv")]: '["kit"]' } });
  const original = ctx.fetchFn;
  ctx.fetchFn = async (url, init = {}) =>
    String(url) === "/api/borrado" && init.method === "POST" ? new Response(JSON.stringify({ error: "No se pudo" }), { status: 500 }) : original(url, init);
  await iniciar(ctx);
  ctx.$('[data-admin-proy-id="usv"] [data-admin-papelera-btn]').click();
  tresPasos(ctx, "usv");
  await espera();
  assert.equal(ctx.w.localStorage.getItem(K("usv")), '["kit"]');
  assert.equal(ctx.$("#borrado-dialogo").open, true, "el diálogo sigue abierto");
  assert.equal(ctx.$("[data-borrado-error]").hidden, false, "con el error a la vista");
  assert.ok(ctx.$('[data-admin-lista-registro] [data-admin-proy-id="usv"]'), "y el proyecto sigue en la lista");
});

// ---------- 4. Pintado seguro y sin ruido ----------

test("c7 c14 · datos hostiles del registro se pintan como texto, no entran en los comandos y no se usan como clave del almacén", async () => {
  const xss = '<img src=x onerror="alert(1)">';
  const hostil = { ...USV, id: "MAL ID", nombre: xss, resumen: xss, repo: "vanttec/usv; rm -rf ~", rama: "$(id)" };
  const ctx = await iniciar(montar({ registro: [hostil] }));
  ctx.$("[data-admin-checklist-btn]").click();
  const zona = ctx.$("[data-admin-checklist-zona]");
  assert.equal(zona.hidden, false);
  assert.equal(zona.querySelector("img"), null, "nada de HTML a partir de datos");
  assert.ok(ctx.$("[data-admin-checklist-titulo]").textContent.includes(xss), "el nombre se ve como texto");

  const codigos = [...zona.querySelectorAll("code")].map((c) => c.textContent);
  assert.ok(codigos.includes("node tools/kit-proyecto.mjs <owner/repo> --id <id> --rama <rama>"), JSON.stringify(codigos));
  for (const c of codigos) assert.match(c, /^[A-Za-z0-9 ._\/<>-]+$/, `comando con caracteres no permitidos: ${c}`);
  for (const btn of zona.querySelectorAll("[data-admin-copiar]")) {
    assert.doesNotMatch(btn.getAttribute("aria-label") ?? "", /alert|rm -rf|\$\(/, "el nombre accesible de «Copiar» tampoco lleva datos libres");
  }

  // Con un id que no valida, la casilla funciona pero no se guarda nada.
  const cb = zona.querySelector('input[type="checkbox"][data-admin-paso="kit"]');
  assert.ok(cb, "falta la casilla del paso «kit»");
  cb.click();
  assert.equal(cb.checked, true);
  assert.equal(ctx.w.localStorage.length, 0);
  assert.match(resumenDe(ctx), /1 de 5 pasos hechos/);
  assert.deepEqual(ctx.errores, []);
});

test("c14 · sin bloques ni estilos nuevos: la página conserva una sola <ol> de pasos y el script solo usa clases que ya existen", () => {
  const page = read(PAGE_PATH);
  assert.equal((page.match(/<ol\b/g) ?? []).length, 1, "una sola <ol> en la página");
  assert.match(page, /<ol\b[^>]*class="admin-checklist-pasos"[^>]*data-admin-checklist-pasos/);
  assert.equal(page.split('href="/guia/agregar-proyecto/').length - 1, 1, "la página no añade enlaces fijos a la guía: los pone la checklist");
  assert.doesNotMatch(page, /is:inline|set:html|\bstyle=|<style\b/);

  const script = read(SCRIPT_PATH);
  const css = read(CSS_PATH);
  const clases = new Set(
    [...script.matchAll(/(?:className\s*=\s*|classList\.add\()\s*"([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)),
  );
  assert.ok(clases.has("admin-check"), "las casillas de los pasos reusan .admin-check");
  for (const c of clases) assert.ok(css.includes(`.${c}`), `.${c} ya existe en global.css`);
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/);
  assert.doesNotMatch(script, /\.style\.|setAttribute\(\s*"style"/, "sin estilos en línea desde el script");
});

test("c15 · textos nuevos en español llano: «Hecho», «Ver en la guía» y «pasos hechos», sin jerga", () => {
  const fuentes = `${read(SCRIPT_PATH)}\n${read("src/lib/admin-proyectos.ts")}`;
  for (const t of ["Hecho", "Ver en la guía", "pasos hechos"]) assert.ok(fuentes.includes(t), `falta el texto «${t}»`);
  const visibles = [...fuentes.matchAll(/(?:textContent\s*=|titulo:|descripcion:|texto:)\s*[`"]([^`"]+)[`"]/g)].map((m) => m[1]).join("\n");
  assert.doesNotMatch(visibles, /\b(checkbox|toggle|localStorage|storage|persist|tracking|slug|autocompletad[oa]|progreso sincronizado)\b/i);
  assert.doesNotMatch(visibles, /[—–]/, "sin rayas largas");
});

test("avance de la checklist: es de cada cuenta y lo marcado antes de saber cuál es se suma a lo guardado", async () => {
  const { alCargarUsuario } = await import("../src/lib/pwa.ts");
  const entrar = (ctx, login) => alCargarUsuario({ login }, { doc: ctx.doc, caches: undefined, almacen: ctx.w.localStorage });
  const abrir = (almacen) => iniciar(montar({ registro: [USV], almacen, prepararVentana: (w) => delete w.document.documentElement.dataset.cuentaLectura }));
  const guardado = { [K("usv")]: '["kit"]', "admin-proyectos:pasos:usv": '["kit"]' };

  const beto = await abrir(guardado);
  const zonaBeto = beto.verChecklist("usv");
  await entrar(beto, "beto");
  assert.equal(casillaDe(zonaBeto, "kit").checked, false);
  assert.equal(beto.w.localStorage.getItem("cuenta:beto:admin-proyectos:pasos:usv"), null);

  const ana = await abrir(guardado);
  const zona = ana.verChecklist("usv");
  assert.equal(casillaDe(zona, "kit").checked, false, "hasta saber la cuenta no se enseña nada");
  casillaDe(zona, "notion").click();
  await entrar(ana, "ana");
  assert.deepEqual([casillaDe(zona, "kit").checked, casillaDe(zona, "notion").checked], [true, true]);
  assert.deepEqual(JSON.parse(ana.w.localStorage.getItem(K("usv"))), ["kit", "notion"]);
  assert.equal(ana.w.localStorage.getItem("admin-proyectos:pasos:usv"), '["kit"]', "lo anterior sin cuenta sigue igual");

  // Marcar y desmarcar antes de saber la cuenta: manda lo último.
  const otra = await abrir({ [K("usv")]: '["kit","notion"]' });
  const zonaOtra = otra.verChecklist("usv");
  casillaDe(zonaOtra, "kit").click();
  casillaDe(zonaOtra, "kit").click();
  await entrar(otra, "ana");
  assert.deepEqual([casillaDe(zonaOtra, "kit").checked, casillaDe(zonaOtra, "notion").checked], [false, true]);
  assert.deepEqual(JSON.parse(otra.w.localStorage.getItem(K("usv"))), ["notion"]);

  // La sesión del navegador pasa a otra persona: lo que se marque ya no va al avance de la anterior.
  const { invalidarCuenta } = await import("../src/lib/cuenta-lectura.ts");
  assert.equal(invalidarCuenta(otra.doc, "beto"), true);
  casillaDe(zonaOtra, "kit").click();
  assert.deepEqual(JSON.parse(otra.w.localStorage.getItem(K("usv"))), ["notion"]);
});
