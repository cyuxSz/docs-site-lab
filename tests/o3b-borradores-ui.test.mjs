// Lote O3b (interfaz de borradores del editor de hardware): lógica de la interfaz en src/lib/borradores-ui.ts, sin DOM
// real. Contador de pendientes y conflictos, avisos de la cola y del guardado, qué borrador se ofrece al reabrir el
// editor, el aviso antes de «Descartar» y el pintado de las dos versiones del conflicto (solo textContent).
import { test } from "node:test";
import assert from "node:assert/strict";

const ui = () => import("../src/lib/borradores-ui.ts");
const borr = () => import("../src/lib/borradores.ts");
// Control de rastro de la app anterior armado por partes, para que este archivo no lleve el literal (lo vigila c4 de
// quitar-app-rust). Límites de palabra: «electronica» es una disciplina real y no debe dar falso positivo.
const RASTRO_APP_O_ESCRITORIO = new RegExp(
  ["\\b" + ["ta", "uri"].join(""), "\\b" + ["ru", "st"].join("") + "\\b", "\\bescritorio", "\\b" + ["elec", "tron"].join("") + "\\b"].join("|"),
  "i",
);
const T0 = Date.parse("2026-12-08T12:00:00Z");
const XSS = `<img src=x onerror="alert(document.cookie)"><script>alert(1)</script>`;

const b = (extra = {}) => ({
  id: "b1",
  usuario: "edi",
  proyecto: "uuv",
  disciplina: "electronica",
  pagina: "pcb",
  md: "# PCB\nmío",
  versionOrigen: 3,
  creado: T0 - 60_000,
  actualizado: T0 - 30_000,
  estado: "local",
  intentos: 0,
  proximoIntento: 0,
  ...extra,
});

// Doble de elemento: registra cualquier vía de HTML o de nodos.
function elementoFalso() {
  const registro = { html: [], nodos: [] };
  let texto = "";
  const el = {
    hidden: false,
    get textContent() {
      return texto;
    },
    set textContent(v) {
      texto = String(v);
    },
    set innerHTML(v) {
      registro.html.push(["innerHTML", v]);
    },
    get innerHTML() {
      return "";
    },
    set outerHTML(v) {
      registro.html.push(["outerHTML", v]);
    },
    insertAdjacentHTML: (p, h) => registro.html.push(["insertAdjacentHTML", h]),
    setHTMLUnsafe: (h) => registro.html.push(["setHTMLUnsafe", h]),
    append: (...n) => registro.nodos.push(["append", ...n]),
    appendChild: (n) => registro.nodos.push(["appendChild", n]),
    prepend: (...n) => registro.nodos.push(["prepend", ...n]),
    replaceChildren: (...n) => registro.nodos.push(["replaceChildren", ...n]),
  };
  return { el, registro };
}

const PAGINA = { usuario: "Edi", proyecto: "uuv", disciplina: "electronica" };

// ---------- 1. contador ----------

test("o3b · resumenBorradores cuenta solo los del usuario en esta disciplina, por estado; nunca lanza", async () => {
  const { resumenBorradores } = await ui();
  assert.equal(typeof resumenBorradores, "function", "src/lib/borradores-ui.ts exporta resumenBorradores(lista, filtro)");
  const lista = [
    b({ id: "1", estado: "pendiente" }),
    b({ id: "2", estado: "pendiente", usuario: "EDI" }),
    b({ id: "3", estado: "conflicto" }),
    b({ id: "4", estado: "no-enviable", motivo: "permiso" }),
    b({ id: "5", estado: "local" }),
    b({ id: "6", estado: "pendiente", usuario: "luis" }),
    b({ id: "7", estado: "pendiente", disciplina: "mecanica" }),
    b({ id: "8", estado: "conflicto", proyecto: "usv" }),
    null,
    "basura",
  ];
  assert.deepEqual(resumenBorradores(lista, PAGINA), { pendientes: 2, conflictos: 1, noEnviables: 1 });
  for (const raro of [null, undefined, 7, {}, "x"]) assert.deepEqual(resumenBorradores(raro, PAGINA), { pendientes: 0, conflictos: 0, noEnviables: 0 });
  assert.deepEqual(resumenBorradores(lista, { ...PAGINA, usuario: "" }), { pendientes: 0, conflictos: 0, noEnviables: 0 }, "sin usuario, ninguno");
});

test("o3b · textoContador: vacío sin pendientes ni conflictos; texto corto en singular y plural", async () => {
  const { textoContador } = await ui();
  assert.equal(textoContador({ pendientes: 0, conflictos: 0, noEnviables: 3 }), "", "solo aparece si hay pendientes o conflictos");
  assert.equal(textoContador({ pendientes: 1, conflictos: 0 }), "1 cambio en cola");
  assert.equal(textoContador({ pendientes: 3, conflictos: 0 }), "3 cambios en cola");
  assert.equal(textoContador({ pendientes: 0, conflictos: 1 }), "1 en conflicto");
  assert.equal(textoContador({ pendientes: 0, conflictos: 2 }), "2 en conflicto");
  assert.equal(textoContador({ pendientes: 3, conflictos: 1 }), "3 en cola · 1 en conflicto");
  for (const raro of [null, undefined, {}, { pendientes: -1, conflictos: NaN }, { pendientes: "2", conflictos: 1.5 }]) {
    assert.equal(textoContador(raro), "", "lo que no es un entero positivo cuenta como cero");
  }
});

test("o3b · pintarContador pinta con textContent y oculta la insignia cuando no hay nada", async () => {
  const { pintarContador } = await ui();
  const { el, registro } = elementoFalso();
  pintarContador(el, { pendientes: 2, conflictos: 1 });
  assert.equal(el.textContent, "2 en cola · 1 en conflicto");
  assert.equal(el.hidden, false);
  pintarContador(el, { pendientes: 0, conflictos: 0 });
  assert.equal(el.textContent, "");
  assert.equal(el.hidden, true, "sin pendientes ni conflictos, no se ve");
  assert.deepEqual(registro, { html: [], nodos: [] });
  assert.doesNotThrow(() => pintarContador(null, { pendientes: 1 }));
});

// ---------- 2. avisos ----------

test("o3b · mensajes: sesión vencida con el texto acordado; todos llanos, cortos y sin nombrar otra app", async () => {
  const m = await ui();
  const { MENSAJE_SESION, MENSAJE_EN_COLA } = await borr();
  assert.match(MENSAJE_SESION, /Entra de nuevo; tus borradores siguen guardados/);
  assert.match(m.MENSAJE_OTRA_CUENTA, /otra cuenta/i);
  assert.match(m.MENSAJE_OTRA_CUENTA, /este dispositivo/);
  assert.match(m.MENSAJE_CONFLICTO, /elige|elegir/i);
  assert.match(m.MENSAJE_NO_ENVIABLE, /no se pudo enviar/i);
  assert.match(m.MENSAJE_NO_ENVIABLE, /este dispositivo/);
  assert.equal(typeof m.MENSAJE_ENVIADOS, "string");
  assert.match(m.MENSAJE_ALMACEN_CERRADO, /recarga/i);
  for (const t of [MENSAJE_SESION, MENSAJE_EN_COLA, m.MENSAJE_OTRA_CUENTA, m.MENSAJE_CONFLICTO, m.MENSAJE_NO_ENVIABLE, m.MENSAJE_ENVIADOS, m.MENSAJE_ALMACEN_CERRADO]) {
    assert.ok(typeof t === "string" && t.length > 0 && t.length <= 160, `corto: ${t}`);
    assert.doesNotMatch(t, /[<>]/, "texto llano");
    assert.doesNotMatch(t, RASTRO_APP_O_ESCRITORIO, "no nombra la app anterior ni su tecnología");
  }
});

test("o3b · avisoCola: sesión vencida manda; luego conflicto, no enviable y enviados; nada que decir da vacío", async () => {
  const { avisoCola, MENSAJE_CONFLICTO, MENSAJE_NO_ENVIABLE, MENSAJE_ENVIADOS } = await ui();
  const { MENSAJE_SESION } = await borr();
  const r = (x = {}) => ({ enviados: 0, conflictos: 0, bloqueados: 0, sesion: false, pendientes: 0, ...x });
  assert.equal(avisoCola(r({ sesion: true, conflictos: 1, enviados: 2 })), MENSAJE_SESION);
  assert.equal(avisoCola(r({ conflictos: 1, bloqueados: 1, enviados: 1 })), MENSAJE_CONFLICTO);
  assert.equal(avisoCola(r({ bloqueados: 2, enviados: 1 })), MENSAJE_NO_ENVIABLE);
  assert.equal(avisoCola(r({ enviados: 1 })), MENSAJE_ENVIADOS);
  assert.equal(avisoCola(r({ pendientes: 4 })), "", "lo que sigue en cola lo dice el contador, no un aviso");
  for (const raro of [null, undefined, 7, "x", {}]) assert.equal(avisoCola(raro), "");
});

test("o3b · textoMotivo: un texto llano por motivo de no enviable, y uno genérico para lo desconocido", async () => {
  const { textoMotivo } = await ui();
  assert.match(textoMotivo("permiso"), /permiso/);
  assert.match(textoMotivo("no-existe"), /ya no existe/);
  assert.match(textoMotivo("invalido"), /no es válido/);
  assert.match(textoMotivo("reintentos"), /varias veces/);
  const generico = textoMotivo("otro");
  assert.ok(generico.length > 0);
  for (const raro of [undefined, null, 7, XSS]) {
    assert.equal(textoMotivo(raro), generico, "lo desconocido nunca se repite tal cual");
  }
});

test("o3b · avisoTrasGuardar: en cola, conflicto de versión, sesión vencida y otra cuenta; lo demás sigue con el mensaje de hoy", async () => {
  const { avisoTrasGuardar, MENSAJE_CONFLICTO, MENSAJE_OTRA_CUENTA } = await ui();
  const { MENSAJE_SESION, MENSAJE_EN_COLA } = await borr();
  assert.deepEqual(avisoTrasGuardar({ status: 0, json: null, enCola: true }), { tipo: "cola", mensaje: MENSAJE_EN_COLA });
  assert.deepEqual(avisoTrasGuardar({ status: 409, json: { codigo: "version", version: 5 } }), { tipo: "conflicto", mensaje: MENSAJE_CONFLICTO });
  assert.deepEqual(avisoTrasGuardar({ status: 401, json: { error: "x" } }), { tipo: "sesion", mensaje: MENSAJE_SESION });
  assert.deepEqual(avisoTrasGuardar({ status: 403, json: { codigo: "usuario" } }), { tipo: "otra-cuenta", mensaje: MENSAJE_OTRA_CUENTA });
  for (const r of [
    { status: 403, json: { error: "sin permiso" } },
    { status: 409, json: { codigo: "candado" } },
    { status: 0, json: null, enCola: false },
    { status: 500, json: null },
    null,
  ]) {
    assert.deepEqual(avisoTrasGuardar(r), { tipo: "otro", mensaje: "" }, JSON.stringify(r));
  }
});

// ---------- 3. ofrecer al reabrir ----------

test("o3b · borradorParaOfrecer: de esta página y usuario; conflicto antes que no enviable y que local; el más reciente; salta la sesión abierta", async () => {
  const { borradorParaOfrecer } = await ui();
  const filtro = { ...PAGINA, pagina: "pcb", excluir: ["abierta"], mdActual: "# PCB\n" };
  const lista = [
    b({ id: "l-viejo", estado: "local", actualizado: T0 - 50_000 }),
    b({ id: "l-nuevo", estado: "local", actualizado: T0 - 10_000 }),
    b({ id: "abierta", estado: "conflicto", actualizado: T0 }),
    b({ id: "otra-pag", estado: "conflicto", pagina: "bom" }),
    b({ id: "ajeno", estado: "conflicto", usuario: "luis" }),
    b({ id: "cola", estado: "pendiente", actualizado: T0 }),
  ];
  assert.equal(borradorParaOfrecer(lista, filtro)?.id, "l-nuevo", "el local más reciente; la cola no se ofrece");
  assert.equal(borradorParaOfrecer([...lista, b({ id: "ne", estado: "no-enviable", motivo: "reintentos", actualizado: T0 - 40_000 })], filtro)?.id, "ne");
  assert.equal(
    borradorParaOfrecer([...lista, b({ id: "ne", estado: "no-enviable" }), b({ id: "cf", estado: "conflicto", actualizado: T0 - 59_000 })], filtro)?.id,
    "cf",
    "el conflicto pide una decisión: va primero",
  );
});

test("o3b · borradorParaOfrecer: un local igual a la página no se ofrece; sin nada o con datos raros da null", async () => {
  const { borradorParaOfrecer } = await ui();
  const filtro = { ...PAGINA, pagina: "pcb", excluir: [], mdActual: "# PCB\n" };
  assert.equal(borradorParaOfrecer([b({ md: "# PCB\n" })], filtro), null, "nada que recuperar");
  assert.equal(borradorParaOfrecer([], filtro), null);
  for (const raro of [null, undefined, "x", 7]) assert.equal(borradorParaOfrecer(raro, filtro), null);
  assert.equal(borradorParaOfrecer([b()], { ...filtro, usuario: "" }), null, "sin usuario, nada");
  assert.doesNotThrow(() => borradorParaOfrecer([b()], null));
});

test("o3b · textoOferta: «Tienes un borrador sin guardar de <fecha>.» y textos llanos para conflicto y no enviable", async () => {
  const { textoOferta, textoMotivo } = await ui();
  const f = (t) => (t === T0 - 30_000 ? "8 dic 2026, 5:59" : "??");
  assert.equal(textoOferta(b(), f), "Tienes un borrador sin guardar de 8 dic 2026, 5:59.");
  assert.match(textoOferta(b({ estado: "conflicto" }), f), /conflicto/);
  assert.match(textoOferta(b({ estado: "conflicto" }), f), /8 dic 2026, 5:59/);
  const ne = textoOferta(b({ estado: "no-enviable", motivo: "permiso" }), f);
  assert.ok(ne.includes(textoMotivo("permiso")), "dice por qué no se envió");
  assert.equal(textoOferta(b({ actualizado: NaN }), f), "Tienes un borrador sin guardar.", "sin fecha válida, sin fecha");
  assert.equal(
    textoOferta(b(), () => {
      throw new Error("Intl roto");
    }),
    "Tienes un borrador sin guardar.",
  );
  const porDefecto = textoOferta(b());
  assert.match(porDefecto, /^Tienes un borrador sin guardar de .+\.$/, "con el formato de fecha por defecto (es-MX)");
  assert.doesNotMatch(porDefecto, /Invalid|NaN|undefined/);
  assert.doesNotMatch(textoOferta(b({ estado: "no-enviable", motivo: XSS }), f), /[<>]/, "el motivo nunca entra tal cual");
});

test("o3b · textoBotonOferta y accionRecuperar: el conflicto o un borrador de una versión vieja se comparan; nunca se pisan", async () => {
  const { textoBotonOferta, accionRecuperar } = await ui();
  assert.equal(textoBotonOferta(b({ estado: "conflicto" })), "Comparar versiones");
  assert.equal(textoBotonOferta(b()), "Recuperar");
  assert.equal(accionRecuperar(b({ versionOrigen: 3 }), 3), "editar");
  assert.equal(accionRecuperar(b({ estado: "no-enviable", motivo: "reintentos", versionOrigen: 3 }), 3), "editar");
  assert.equal(accionRecuperar(b({ versionOrigen: 2 }), 3), "comparar", "la página cambió desde el borrador: se comparan las dos");
  assert.equal(accionRecuperar(b({ estado: "conflicto", versionOrigen: 3 }), 3), "comparar");
  assert.equal(accionRecuperar(b({ versionOrigen: 3 }), undefined), "comparar", "sin versión actual conocida, se compara");
  assert.equal(accionRecuperar(null, 3), "comparar");
});

// ---------- 5. aviso antes de «Descartar» ----------

test("o3b · avisoDescartar: avisa si la sesión tiene un cambio en cola o en conflicto; si no, vacío", async () => {
  const { avisoDescartar } = await ui();
  assert.equal(avisoDescartar([]), "");
  assert.equal(avisoDescartar([{ id: "a", estado: "local" }]), "");
  const cola = avisoDescartar([{ id: "a", estado: "pendiente" }]);
  assert.match(cola, /en cola/);
  assert.match(cola, /no se enviará/);
  assert.match(cola, /este dispositivo/);
  const conf = avisoDescartar([{ id: "a", estado: "conflicto" }]);
  assert.match(conf, /conflicto/);
  assert.match(conf, /este dispositivo/);
  assert.equal(avisoDescartar([{ id: "a", estado: "conflicto" }, { id: "b", estado: "pendiente" }]), cola, "lo que se iba a enviar manda");
  for (const raro of [null, undefined, "x", [null, 7]]) assert.equal(avisoDescartar(raro), "");
  for (const t of [cola, conf]) assert.doesNotMatch(t, /[<>]/);
});

// ---------- 4. conflicto: las dos versiones como texto ----------

test("o3b · pintarComparacion pinta las dos versiones con textContent, tal cual (sin HTML ni nodos nuevos)", async () => {
  const { pintarComparacion } = await ui();
  const mia = elementoFalso();
  const srv = elementoFalso();
  const docAntes = globalThis.document;
  const creados = [];
  globalThis.document = { createElement: (t) => (creados.push(t), elementoFalso().el) };
  try {
    pintarComparacion({ mia: mia.el, servidor: srv.el }, `# Mía\n${XSS}`, "# Servidor\n<b>x</b>");
  } finally {
    if (docAntes === undefined) delete globalThis.document;
    else globalThis.document = docAntes;
  }
  assert.equal(mia.el.textContent, `# Mía\n${XSS}`);
  assert.equal(srv.el.textContent, "# Servidor\n<b>x</b>");
  for (const r of [mia.registro, srv.registro]) assert.deepEqual(r, { html: [], nodos: [] });
  assert.deepEqual(creados, []);
  pintarComparacion({ mia: mia.el, servidor: srv.el }, { toString: () => XSS }, 7);
  assert.equal(mia.el.textContent, "", "lo que no es una cadena se pinta vacío");
  assert.equal(srv.el.textContent, "");
  assert.doesNotThrow(() => pintarComparacion(null, "a", "b"));
  assert.doesNotThrow(() => pintarComparacion({ mia: null, servidor: undefined }, "a", "b"));
});
