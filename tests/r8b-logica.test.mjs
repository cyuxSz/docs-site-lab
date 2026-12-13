// Lote R8b · Interfaz del borrado de proyectos: lógica pura de src/lib/borrado.ts (sin DOM), lo que cambia en
// src/lib/admin-proyectos.ts y el id reservado «borrado» en las cuatro listas.
// El contrato de /api/borrado que se usa aquí es el de lib/borrado-core.mjs (R8a).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const existe = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const leer = (p) => {
  assert.ok(existe(p), `falta ${p}`);
  return readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
};
const LIB = "src/lib/borrado.ts";
const LIB_ADMIN = "src/lib/admin-proyectos.ts";
const B = await import("../src/lib/borrado.ts").catch(() => ({}));
const A = await import("../src/lib/admin-proyectos.ts").catch(() => ({}));
const de = (mod, archivo) => (nombre) => (...args) => {
  assert.equal(typeof mod[nombre], "function", `falta ${archivo} → ${nombre}`);
  return mod[nombre](...args);
};
const b = de(B, LIB);
const a = de(A, LIB_ADMIN);

const T0 = Date.parse("2026-12-04T12:00:00Z");
const DIA = 864e5;
const solicitud = (extra = {}) => ({
  id: 7,
  proyecto: "usv",
  solicitadoPor: "ana",
  creado: T0 - DIA,
  caduca: T0 + 6 * DIA,
  necesarias: 3,
  validas: 2,
  yaAprobe: false,
  aprobaciones: [
    { login: "ana", creado: T0 - DIA, vigente: true },
    { login: "beto", creado: T0 - 3600e3, vigente: true },
  ],
  ...extra,
});

// ---------- 1. Rutas y cuerpos ----------

test("c17 · src/lib/borrado.ts existe, no toca el DOM y no trae logins ni HTML", () => {
  const src = leer(LIB);
  assert.doesNotMatch(src, /\bdocument\.|\bwindow\.|HTMLElement|innerHTML|from\s+["']node:/);
  assert.doesNotMatch(src, /from\s+["'][^"']*scripts\//, "la lógica no depende de los controladores");
  assert.doesNotMatch(src, /cyuxSz|PROPIETARIO_PORTAL|ADMIN_USERS/, "ningún login ni nombre de variable del servidor");
  assert.doesNotMatch(src, /diseno|vercel|upstash/i);
});

test("c17 · urlBorrado, enlaceBorrado y proyectoDeConsulta: rutas del mismo origen y solo con ids válidos", () => {
  const url = b("urlBorrado");
  const enlace = b("enlaceBorrado");
  const consulta = b("proyectoDeConsulta");

  assert.equal(url(), "/api/borrado");
  assert.equal(url("usv"), "/api/borrado?proyecto=usv");
  assert.equal(url("dron-hw"), "/api/borrado?proyecto=dron-hw");

  assert.equal(enlace("usv"), "/borrado/?proyecto=usv");
  for (const mal of ["", "MAL ID", "a/b", "../x", "admin", "borrado", null, undefined, 3, "a&b=c"]) {
    assert.equal(enlace(mal), null, `enlaceBorrado(${JSON.stringify(mal)})`);
  }

  assert.equal(consulta("?proyecto=usv"), "usv");
  assert.equal(consulta("?otro=1&proyecto=dron-hw"), "dron-hw");
  for (const mal of ["", "?", "?proyecto=", "?proyecto=MAL", "?proyecto=a%2Fb", "?proyecto=admin", "?proyecto=borrado", "?proyecto=%3Cimg%3E", null, undefined]) {
    assert.equal(consulta(mal), null, `proyectoDeConsulta(${JSON.stringify(mal)})`);
  }
});

test("c3 c17 · los cuerpos de solicitar y aprobar llevan el identificador tecleado tal cual; cancelar y restaurar no lo llevan", () => {
  assert.deepEqual(b("cuerpoSolicitarBorrado")("usv", "usv"), { proyecto: "usv", accion: "solicitar", confirmacion: "usv" });
  assert.deepEqual(b("cuerpoAprobarBorrado")("usv", "usv"), { proyecto: "usv", accion: "aprobar", confirmacion: "usv" });
  // Lo tecleado no se recorta ni se pasa a minúsculas: lo compara el servidor.
  assert.deepEqual(b("cuerpoSolicitarBorrado")("usv", " USV "), { proyecto: "usv", accion: "solicitar", confirmacion: " USV " });
  assert.deepEqual(b("cuerpoCancelarBorrado")("usv"), { proyecto: "usv", accion: "cancelar" });
  assert.deepEqual(b("cuerpoRestaurarProyecto")("usv"), { proyecto: "usv", accion: "restaurar" });

  const init = b("opcionesEscrituraBorrado")({ proyecto: "usv", accion: "cancelar" });
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.cache, "no-store");
  assert.equal(new Headers(init.headers).get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(init.body), { proyecto: "usv", accion: "cancelar" });
});

test("c3 · confirmacionCoincide: solo el identificador exacto, sin recortar y distinguiendo mayúsculas", () => {
  const ok = b("confirmacionCoincide");
  assert.equal(ok("usv", "usv"), true);
  assert.equal(ok("dron-hw", "dron-hw"), true);
  for (const [id, tecleado] of [["usv", "USV"], ["usv", " usv"], ["usv", "usv "], ["usv", "us"], ["usv", ""], ["usv", null], ["usv", undefined], ["", ""], [null, null], ["usv", ["usv"]]]) {
    assert.equal(ok(id, tecleado), false, `${JSON.stringify(id)} / ${JSON.stringify(tecleado)}`);
  }
});

// ---------- 2. Normalizar las respuestas de /api/borrado ----------

test("c17 · normalizarSolicitud: deja la forma del contrato y tolera basura", () => {
  const norm = b("normalizarSolicitud");
  const s = norm(solicitud());
  assert.equal(s.proyecto, "usv");
  assert.equal(s.solicitadoPor, "ana");
  assert.equal(s.caduca, T0 + 6 * DIA);
  assert.equal(s.validas, 2);
  assert.equal(s.necesarias, 3);
  assert.equal(s.yaAprobe, false);
  assert.deepEqual(s.aprobaciones.map((x) => [x.login, x.vigente]), [["ana", true], ["beto", true]]);

  for (const mal of [null, undefined, "x", 3, [], {}, { proyecto: "MAL ID" }, { proyecto: 5 }]) {
    assert.equal(norm(mal), null, JSON.stringify(mal));
  }
  const raro = norm({ proyecto: "usv", solicitadoPor: "ana", creado: "x", caduca: String(T0 + DIA), validas: "2", aprobaciones: "no", yaAprobe: 1 });
  assert.equal(raro.proyecto, "usv");
  assert.equal(raro.caduca, T0 + DIA);
  assert.equal(raro.validas, 2);
  assert.equal(raro.necesarias, 3, "sin dato, hacen falta 3");
  assert.deepEqual(raro.aprobaciones, []);
  assert.equal(raro.yaAprobe, false, "solo `true` cuenta como ya aprobado");
});

test("c17 · normalizarListadoBorrado y normalizarEstadoBorrado: listas vacías por defecto y nada que no venga en la respuesta", () => {
  const listado = b("normalizarListadoBorrado");
  const estado = b("normalizarEstadoBorrado");

  const l = listado({
    yo: "cyuxSz",
    esPropietario: false,
    necesarias: 3,
    papelera: [
      { proyecto: "viejo", nombre: "Viejo", estadoPrevio: "activo", enviadoPor: "ana", enviado: T0 - DIA, via: "aprobaciones" },
      { proyecto: "MAL ID", nombre: "x" },
      null,
    ],
    solicitudes: [solicitud(), { proyecto: 3 }, "x"],
  });
  assert.equal(l.yo, "cyuxSz");
  assert.equal(l.esPropietario, false);
  assert.deepEqual(l.papelera.map((p) => p.proyecto), ["viejo"]);
  assert.equal(l.papelera[0].nombre, "Viejo");
  assert.equal(l.papelera[0].enviadoPor, "ana");
  assert.equal(l.papelera[0].enviado, T0 - DIA);
  assert.deepEqual(l.solicitudes.map((s) => s.proyecto), ["usv"]);

  assert.deepEqual(
    (({ papelera, solicitudes, esPropietario }) => ({ papelera, solicitudes, esPropietario }))(listado({})),
    { papelera: [], solicitudes: [], esPropietario: false },
  );
  assert.equal(listado({ esPropietario: "si" }).esPropietario, false, "solo `true` es propietario");
  for (const mal of [null, undefined, "x", []]) assert.equal(listado(mal), null, JSON.stringify(mal));

  const e = estado({ yo: "beto", proyecto: { id: "usv", nombre: "USV" }, enPapelera: false, puedeSolicitar: false, esPropietario: false, necesarias: 3, solicitud: solicitud() });
  assert.deepEqual(e.proyecto, { id: "usv", nombre: "USV" });
  assert.equal(e.enPapelera, false);
  assert.equal(e.puedeSolicitar, false);
  assert.equal(e.solicitud.validas, 2);
  assert.equal(estado({ yo: "beto", proyecto: { id: "usv", nombre: "USV" }, solicitud: null }).solicitud, null);
  assert.equal(estado({ yo: "beto", proyecto: { id: "usv" }, solicitud: null }).proyecto.nombre, "usv", "sin nombre se usa el id");
  for (const mal of [null, "x", {}, { proyecto: { id: "MAL ID" } }]) assert.equal(estado(mal), null, JSON.stringify(mal));
});

// ---------- 3. Qué botones se ven ----------

test("c2 c5 c6 c7 · accionesBorrado: qué se ofrece según quién mira, el estado del proyecto y la solicitud", () => {
  const acciones = b("accionesBorrado");
  const base = { yo: "cyuxSz", esAdmin: true, esPropietario: false, origen: "registro", estado: "borrador", solicitud: null, ahora: T0 };
  const N = { mandar: false, aprobar: false, cancelar: false, restaurar: false };

  // Sin solicitud: un admin puede mandar borradores y activos del registro; los de projects.json, no.
  assert.deepEqual(acciones(base), { ...N, mandar: true });
  assert.deepEqual(acciones({ ...base, estado: "activo" }), { ...N, mandar: true });
  assert.deepEqual(acciones({ ...base, origen: "base" }), N);
  assert.deepEqual(acciones({ ...base, esAdmin: false }), N, "un editor no abre solicitudes");

  // Con solicitud abierta de otra persona: aprobar y, por ser admin, cancelar. Ya no se ofrece «Mandar».
  assert.deepEqual(acciones({ ...base, solicitud: solicitud() }), { ...N, aprobar: true, cancelar: true });
  // Quien la abrió ya aprobó: solo puede cancelarla, aunque el login venga con otra capitalización.
  assert.deepEqual(acciones({ ...base, yo: "ANA", esAdmin: false, solicitud: solicitud({ yaAprobe: true }) }), { ...N, cancelar: true });
  // Un editor que no la abrió: aprueba, no cancela.
  assert.deepEqual(acciones({ ...base, yo: "edu", esAdmin: false, solicitud: solicitud() }), { ...N, aprobar: true });
  assert.deepEqual(acciones({ ...base, yo: "edu", esAdmin: false, solicitud: solicitud({ yaAprobe: true }) }), N);
  // El propietario puede aprobar aunque ya figure entre las aprobaciones: su aprobación la ejecuta.
  assert.equal(acciones({ ...base, esPropietario: true, solicitud: solicitud({ yaAprobe: true }) }).aprobar, true);
  // Caducada: es como si no hubiera.
  assert.deepEqual(acciones({ ...base, solicitud: solicitud({ caduca: T0 - 1 }) }), { ...N, mandar: true });

  // En la papelera: solo restaurar, y solo un admin.
  assert.deepEqual(acciones({ ...base, estado: "papelera" }), { ...N, restaurar: true });
  assert.deepEqual(acciones({ ...base, estado: "papelera", esAdmin: false }), N);
  assert.deepEqual(acciones({ ...base, estado: "papelera", solicitud: solicitud() }), { ...N, restaurar: true });
});

// ---------- 4. Textos ----------

test("c5 · textoAprobaciones: «Solicitud de borrado: N de 3 aprobaciones» con las aprobaciones que cuentan", () => {
  const texto = b("textoAprobaciones");
  assert.equal(texto(solicitud()), "Solicitud de borrado: 2 de 3 aprobaciones");
  assert.equal(texto(solicitud({ validas: 1 })), "Solicitud de borrado: 1 de 3 aprobaciones");
  assert.equal(texto(solicitud({ validas: 0 })), "Solicitud de borrado: 0 de 3 aprobaciones");
  // Cuenta `validas`, no el largo de la lista: una aprobación de quien perdió el rol no suma.
  assert.equal(texto(solicitud({ validas: 1, aprobaciones: [{ login: "ana", creado: 1, vigente: true }, { login: "ex", creado: 2, vigente: false }] })), "Solicitud de borrado: 1 de 3 aprobaciones");
  for (const raro of [-1, 2.5, "x", null, NaN]) assert.equal(texto(solicitud({ validas: raro })), "Solicitud de borrado: 0 de 3 aprobaciones", String(raro));
});

test("c2 c4 · pasosDialogoBorrado: el primer paso dice qué se manda y cuántas aprobaciones faltan; el propietario no necesita ninguna", () => {
  const pasos = b("pasosDialogoBorrado");
  const base = { modo: "solicitar", id: "usv", nombre: "USV · usv_software", estado: "borrador", esPropietario: false, solicitud: null };

  const admin = pasos(base);
  for (const k of ["titulo", "aviso", "pideId", "etiquetaId", "ultimo", "botonFinal"]) {
    assert.equal(typeof admin[k], "string", `falta el texto «${k}»`);
    assert.ok(admin[k].trim().length > 0, `«${k}» vacío`);
    assert.doesNotMatch(admin[k], /[—–]/, `«${k}» sin rayas largas`);
  }
  assert.ok(admin.aviso.includes("USV · usv_software") && admin.aviso.includes("usv"), "dice qué proyecto");
  assert.match(admin.aviso, /papelera/i);
  assert.match(admin.aviso, /3 (aprobaciones|personas)/, "dice que hacen falta 3");
  assert.match(admin.aviso, /restaur/i, "dice que se puede restaurar");
  assert.doesNotMatch(admin.aviso, /borra(r|do)? definitiv|elimina/i, "no promete un borrado que no existe");
  assert.match(admin.pideId, /identificador/i);
  assert.ok(admin.pideId.includes("usv"), "el paso 2 enseña el identificador que hay que escribir");
  assert.match(admin.etiquetaId, /identificador/i);
  assert.match(admin.botonFinal, /solicitud/i, "quien no es propietario abre una solicitud, no manda a la papelera");

  const activo = pasos({ ...base, estado: "activo" });
  assert.match(activo.aviso, /publicad|despliegue/i, "avisa de que un proyecto publicado sale de la web");
  assert.doesNotMatch(admin.aviso, /despliegue/i, "un borrador no está publicado");

  const dueno = pasos({ ...base, esPropietario: true });
  assert.match(dueno.aviso, /propietario/i);
  assert.doesNotMatch(dueno.aviso, /\b3\b/, "al propietario no se le piden 3 aprobaciones");
  assert.match(dueno.pideId, /identificador/i, "el propietario también escribe el identificador");
  assert.match(dueno.botonFinal, /papelera/i);

  const aprobar = pasos({ ...base, modo: "aprobar", solicitud: solicitud() });
  assert.match(aprobar.aviso, /2 de 3/, "al aprobar se ve cómo va la cuenta");
  assert.ok(aprobar.aviso.includes("ana"), "y quién abrió la solicitud");
  assert.match(aprobar.botonFinal, /^Aprobar/);
  assert.notEqual(aprobar.titulo, admin.titulo, "aprobar y solicitar no se titulan igual");

  const duenoAprueba = pasos({ ...base, modo: "aprobar", esPropietario: true, solicitud: solicitud() });
  assert.match(duenoAprueba.aviso, /propietario/i);
  assert.match(duenoAprueba.botonFinal, /papelera/i);
});

test("c4 c5 c9 · mensajeResultadoBorrado: solicitud abierta, aprobación sumada o proyecto en la papelera con el aviso del servidor", () => {
  const msg = b("mensajeResultadoBorrado");
  const ctx = { nombre: "USV" };

  const abierta = msg({ papelera: false, solicitud: solicitud({ validas: 1, yaAprobe: true }) }, ctx);
  assert.equal(abierta.tipo, "exito");
  assert.match(abierta.texto, /1 de 3/);

  const enPapelera = msg({ papelera: true, estadoPrevio: "borrador", saleEnProximoDespliegue: false }, ctx);
  assert.equal(enPapelera.tipo, "exito");
  assert.match(enPapelera.texto, /papelera/i);
  assert.ok(enPapelera.texto.includes("USV"));

  const AVISO = "El proyecto estaba publicado: sale de la web en el próximo despliegue";
  const activo = msg({ papelera: true, estadoPrevio: "activo", saleEnProximoDespliegue: true, mensaje: AVISO }, ctx);
  assert.equal(activo.tipo, "aviso");
  assert.ok(activo.texto.includes(AVISO), "se muestra el aviso que devuelve el servidor");
  assert.match(activo.texto, /papelera/i, "y sigue diciendo que el proyecto está en la papelera");

  // Sin mensaje del servidor, o con uno que no es texto corto, el aviso no se pierde.
  for (const mensaje of [undefined, "", 3, "x".repeat(500)]) {
    const r = msg({ papelera: true, estadoPrevio: "activo", saleEnProximoDespliegue: true, mensaje }, ctx);
    assert.equal(r.tipo, "aviso", JSON.stringify(mensaje)?.slice(0, 20));
    assert.match(r.texto, /pr[oó]ximo despliegue/i);
    assert.ok(r.texto.length < 400);
  }
});

test("c14 · avisoAuditoriaBorrado: una línea con la cuenta y el enlace a /borrado/, solo si hay solicitud abierta", () => {
  const aviso = b("avisoAuditoriaBorrado");
  const estado = { yo: "beto", proyecto: { id: "usv", nombre: "USV" }, enPapelera: false, puedeSolicitar: false, esPropietario: false, necesarias: 3, solicitud: solicitud() };

  const r = aviso(estado, T0);
  assert.match(r.texto, /2 de 3 aprobaciones/);
  assert.match(r.texto, /papelera/i);
  assert.doesNotMatch(r.texto, /\n/, "una sola línea");
  assert.equal(r.href, "/borrado/?proyecto=usv");
  assert.ok(typeof r.enlace === "string" && r.enlace.trim().length > 0, "texto del enlace");

  assert.equal(aviso({ ...estado, solicitud: null }, T0), null);
  assert.equal(aviso({ ...estado, enPapelera: true }, T0), null);
  assert.equal(aviso({ ...estado, solicitud: solicitud({ caduca: T0 - 1 }) }, T0), null, "caducada");
  for (const mal of [null, undefined, {}, "x"]) assert.equal(aviso(mal, T0), null, JSON.stringify(mal));
});

test("c10 · mensajeErrorBorrado: textos claros por código, con el mensaje del servidor cuando aporta", () => {
  const err = b("mensajeErrorBorrado");
  assert.match(err(401), /sesi[oó]n/i);
  assert.match(err(403), /permiso/i);
  assert.match(err(404), /existe/i);
  assert.equal(err(409, { servidor: "Ya aprobaste esta solicitud" }), "Ya aprobaste esta solicitud");
  assert.equal(err(400, { servidor: "Escribe el identificador exacto del proyecto para confirmar" }), "Escribe el identificador exacto del proyecto para confirmar");
  assert.match(err(400), /identificador/i);
  assert.match(err(429, { retryAfter: "12" }), /12 s/);
  assert.match(err(503), /disponible|configurad/i);
  assert.match(err("red"), /conectar/i);
  // Un mensaje del servidor desmesurado o que no es texto no se pinta.
  assert.ok(err(409, { servidor: "x".repeat(500) }).length < 300);
  assert.equal(typeof err(409, { servidor: { a: 1 } }), "string");
  for (const c of [401, 403, 404, 409, 400, 429, 500, 503, "red"]) assert.doesNotMatch(err(c), /[—–]|undefined|\[object/, String(c));
});

// ---------- 5. src/lib/admin-proyectos.ts ----------

test("c7 · normalizarRespuestaProyectos separa los proyectos en la papelera de los registrados", () => {
  const norm = a("normalizarRespuestaProyectos");
  const p = (id, estado) => ({ id, nombre: id.toUpperCase(), resumen: "x", repo: "", soloHardware: true, kind: "generico", disciplinas: ["mecanica"], estado });
  const res = norm({ yo: "cyuxSz", proyectosRegistro: [p("usv", "borrador"), p("viejo", "papelera"), p("asv", "activo")], proyectosJson: [] });
  assert.deepEqual(res.registro.map((x) => x.id), ["usv", "asv"], "los de la papelera no salen entre los registrados");
  assert.ok(Array.isArray(res.papelera), "falta `papelera` en la respuesta normalizada");
  assert.deepEqual(res.papelera.map((x) => x.id), ["viejo"]);
  assert.equal(res.papelera[0].nombre, "VIEJO");
  assert.deepEqual(res.registro.map((x) => x.estado), ["borrador", "activo"]);
  assert.deepEqual(norm({ yo: "cyuxSz", proyectosRegistro: [p("usv", "borrador")] }).papelera, []);
});

test("c1 c16 · el formulario ya no arma un DELETE ni ofrece borrar: desaparecen cuerpoEliminarProyecto y el método DELETE", () => {
  const src = leer(LIB_ADMIN);
  assert.doesNotMatch(src, /cuerpoEliminarProyecto/);
  assert.doesNotMatch(src, /"DELETE"/);
  assert.equal(a("opcionesEscrituraProyecto")("PATCH", { id: "usv" }).method, "PATCH", "PATCH y POST siguen igual");
  assert.equal(a("etiquetaEstadoProyecto")("papelera"), "En la papelera");
  assert.equal(a("etiquetaEstadoProyecto")("activo"), "Activo");
  assert.equal(a("etiquetaEstadoProyecto")("borrador"), "Borrador");
});

// ---------- 6. «borrado» es un id reservado ----------

test("c15 · «borrado» está reservado en las cuatro listas de ids (Worker, kit, registro del build y formulario)", async () => {
  const core = await import("../lib/proyectos-core.mjs");
  assert.ok([...core.IDS_RESERVADOS].includes("borrado"), "lib/proyectos-core.mjs");
  const kit = await import("../tools/kit-proyecto.mjs");
  assert.ok([...kit.IDS_RESERVADOS].includes("borrado"), "tools/kit-proyecto.mjs");
  for (const f of ["tools/registro-proyectos.mjs", LIB_ADMIN]) {
    const lista = leer(f).match(/IDS_RESERVADOS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? "";
    assert.match(lista, /"borrado"/, f);
  }
});

test("c15 · el formulario rechaza el id «borrado» y no lo propone desde el repositorio", () => {
  const validar = a("validarFormularioProyecto");
  const r = validar({ id: "borrado", nombre: "X", resumen: "Y", repo: "", soloHardware: true, kind: "generico", disciplinas: ["mecanica"], editores: "" });
  assert.equal(r.ok, false);
  assert.equal(r.campo, "id");
  assert.match(r.error, /reservado/i);
  assert.deepEqual(a("sugerirDesdeRepo")("vanttec/borrado"), { id: "", nombre: "Borrado" });
});
