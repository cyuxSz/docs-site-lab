// Lote R5 · Interfaz del estado de auditoría y de las revisiones. Dos partes:
//  - lógica pura (src/lib/auditoria.ts y lo nuevo de src/lib/comentarios.ts), importada directamente;
//  - comprobaciones estáticas sobre las fuentes (.astro, scripts y CSS), como el resto de tests de interfaz del repo.
// Lo que solo se ve en un navegador (temas, 375 px, teclado) va en la sección «Verificación» de la spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const existe = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const leer = (p) => {
  assert.ok(existe(p), `falta ${p}`);
  return readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
};
const AUD = await import("../src/lib/auditoria.ts").catch(() => ({}));
const COM = await import("../src/lib/comentarios.ts").catch(() => ({}));
const de = (mod, archivo) => (nombre) => (...args) => {
  assert.equal(typeof mod[nombre], "function", `falta ${archivo} → ${nombre}`);
  return mod[nombre](...args);
};
const aud = de(AUD, "src/lib/auditoria.ts");
const com = de(COM, "src/lib/comentarios.ts");

const SLUG = "src/pages/[project]/[...slug].astro";
const DISC = "src/pages/[project]/[disciplina].astro";
const PAGINA = "src/pages/[project]/auditoria.astro";
const SCRIPT = "src/scripts/auditoria.ts";
const CSS = "src/styles/global.css";
const SIN_HTML = /innerHTML|insertAdjacentHTML|outerHTML\s*=|document\.write|\beval\(|new Function/;

// ---------- 1. src/lib/auditoria.ts ----------

test("auditoria.ts: sin DOM ni node: (lo usan el build y el navegador) y con la lista de tools/auditoria.mjs", () => {
  const src = leer("src/lib/auditoria.ts");
  assert.doesNotMatch(src, /from\s+["']node:|from\s+["']\.\/data(\.ts)?["'];?\s*$/m, "no arrastra node:fs al navegador (data.ts solo como `import type`)");
  assert.doesNotMatch(src, /\bdocument\.|\bwindow\./);
  assert.match(src, /tools\/auditoria\.mjs/);
});

test("etiquetaEstado y claseEstado: texto visible y clase de la insignia; un valor desconocido no pinta nada", () => {
  const etiqueta = aud("etiquetaEstado");
  const clase = aud("claseEstado");
  assert.equal(etiqueta("sin-auditar"), "Sin auditar");
  assert.equal(etiqueta("en-revision"), "En revisión");
  assert.equal(etiqueta("auditada"), "Auditada");
  assert.equal(clase("sin-auditar"), "badge badge-sin-auditar");
  assert.equal(clase("en-revision"), "badge badge-en-revision");
  assert.equal(clase("auditada"), "badge badge-auditada");
  for (const v of [undefined, null, "", "otra", "constructor", "__proto__", 'x" onclick="y', 3]) {
    assert.equal(etiqueta(v), null, JSON.stringify(v));
    assert.equal(clase(v), null, JSON.stringify(v));
  }
});

test("pendientesSoftware: separa sin-auditar y en-revision, ordena por título y deja fuera lo auditado y lo que no trae estado", () => {
  const pendientes = aud("pendientesSoftware");
  const lista = [
    { path: "b.md", route: "/uuv/b/", title: "Zeta", estado: "sin-auditar" },
    { path: "importado/a.md", route: "/uuv/importado/a/", title: "Árbol de topics", estado: "sin-auditar" },
    { path: "c.md", route: "/uuv/c/", title: "Control", estado: "en-revision" },
    { path: "d.md", route: "/uuv/d/", title: "Lista", estado: "auditada" },
    { path: "e.md", route: "/uuv/e/", title: "De siempre" },
    { path: "f.md", route: "/uuv/f/", title: "Rara", estado: "aprobada" },
  ];
  const copia = JSON.stringify(lista);
  assert.deepEqual(pendientes(lista), {
    sinAuditar: [
      { titulo: "Árbol de topics", href: "/uuv/importado/a/", origen: "Software" },
      { titulo: "Zeta", href: "/uuv/b/", origen: "Software" },
    ],
    enRevision: [{ titulo: "Control", href: "/uuv/c/", origen: "Software" }],
  });
  assert.equal(JSON.stringify(lista), copia, "no muta la entrada");
  for (const v of [undefined, null, [], "x", {}]) assert.deepEqual(pendientes(v), { sinAuditar: [], enRevision: [] }, JSON.stringify(v));
});

test("pendientesHardware: lee el índice de /api/hardware y su mapa `auditoria`; sin dato, la página cuenta como sin-auditar", () => {
  const pendientes = aud("pendientesHardware");
  const ctx = { proyecto: "uuv", disciplina: "electronica", etiqueta: "Electrónica" };
  const resp = {
    paginas: [
      { slug: "pcb", titulo: "PCB" },
      { slug: "arquitectura", titulo: "Arquitectura" },
      { slug: "potencia", titulo: "Potencia" },
      { slug: "constructor", titulo: "Constructor" },
      { slug: "sin-titulo" },
    ],
    auditoria: { pcb: "auditada", arquitectura: "en-revision", potencia: "sin-auditar" },
  };
  assert.deepEqual(pendientes(resp, ctx), {
    sinAuditar: [
      { titulo: "Constructor", href: "/uuv/electronica/?p=constructor", origen: "Electrónica" },
      { titulo: "Potencia", href: "/uuv/electronica/?p=potencia", origen: "Electrónica" },
      { titulo: "sin-titulo", href: "/uuv/electronica/?p=sin-titulo", origen: "Electrónica" },
    ],
    enRevision: [{ titulo: "Arquitectura", href: "/uuv/electronica/?p=arquitectura", origen: "Electrónica" }],
  });
  assert.deepEqual(pendientes({ paginas: [{ slug: "pcb", titulo: "PCB" }] }, ctx).sinAuditar.map((x) => x.href), ["/uuv/electronica/?p=pcb"], "sin mapa `auditoria`");
});

test("pendientesHardware: una respuesta mal formada o con slugs raros no rompe ni genera enlaces fuera de la disciplina", () => {
  const pendientes = aud("pendientesHardware");
  const ctx = { proyecto: "uuv", disciplina: "electronica", etiqueta: "Electrónica" };
  for (const v of [undefined, null, "x", 3, {}, { paginas: "x" }, { paginas: [null, 3, "x", {}] }]) assert.deepEqual(pendientes(v, ctx), { sinAuditar: [], enRevision: [] }, JSON.stringify(v));
  const raros = { paginas: [{ slug: "../../admin", titulo: "x" }, { slug: "a b", titulo: "x" }, { slug: "//evil.example", titulo: "x" }, { slug: "A", titulo: "x" }, { slug: "ok", titulo: "<img src=x onerror=1>" }] };
  assert.deepEqual(pendientes(raros, ctx), { sinAuditar: [{ titulo: "<img src=x onerror=1>", href: "/uuv/electronica/?p=ok", origen: "Electrónica" }], enRevision: [] }, "el título viaja como texto; lo escapa quien pinta");
});

test("revisionesAbiertas: solo hilos «revision» del listado del proyecto, con el enlace al comentario (hardware en ?p=)", () => {
  const abiertas = aud("revisionesAbiertas");
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const resp = {
    yo: "ana",
    proyecto: "uuv",
    truncado: false,
    paginas: [
      { pagina: "/uuv/arquitectura/", abiertos: 2, hilos: [
        { id: id(1), tipo: "duda", autor: "ana", creado: "2026-12-01T10:00:00.000Z", extracto: "una duda", menciones: [] },
        { id: id(2), tipo: "revision", autor: "docuser", creado: "2026-12-02T10:00:00.000Z", extracto: "Revisar citas", menciones: [] },
      ] },
      { pagina: "/uuv/electronica/pcb/", abiertos: 1, hilos: [{ id: id(3), tipo: "revision", autor: null, creado: "2026-12-03T10:00:00.000Z", extracto: "Revisar PCB", menciones: [] }] },
    ],
  };
  assert.deepEqual(abiertas(resp, ["electronica", "mecanica"]), [
    { pagina: "/uuv/arquitectura/", href: `/uuv/arquitectura/#comentario-${id(2)}`, autor: "docuser", extracto: "Revisar citas", creado: "2026-12-02T10:00:00.000Z" },
    { pagina: "/uuv/electronica/pcb/", href: `/uuv/electronica/?p=pcb#comentario-${id(3)}`, autor: null, extracto: "Revisar PCB", creado: "2026-12-03T10:00:00.000Z" },
  ]);
  for (const v of [undefined, null, {}, { paginas: "x" }, { paginas: [null, { pagina: "/uuv/a/", hilos: "x" }] }]) assert.deepEqual(abiertas(v, []), [], JSON.stringify(v));
});

test("revisionesAbiertas: descarta páginas o ids que no tengan la forma esperada (nunca un href externo o javascript:)", () => {
  const abiertas = aud("revisionesAbiertas");
  const hilo = { id: "00000000-0000-4000-8000-000000000009", tipo: "revision", autor: "x", creado: "2026-12-02T10:00:00.000Z", extracto: "x", menciones: [] };
  const malas = ["//evil.example/x/", "javascript:alert(1)", "https://evil.example/uuv/a/", "/uuv/a/../b/", "uuv/a/", "/uuv/a", 7, null];
  assert.deepEqual(abiertas({ paginas: malas.map((pagina) => ({ pagina, abiertos: 1, hilos: [hilo] })) }, []), []);
  assert.deepEqual(abiertas({ paginas: [{ pagina: "/uuv/a/", abiertos: 1, hilos: [{ ...hilo, id: 'x"><script>' }, { ...hilo, id: 5 }] }] }, []), []);
});

test("cuerpoAuditoria: el cuerpo exacto del POST accion=auditoria", () => {
  assert.deepEqual(aud("cuerpoAuditoria")("uuv", "electronica", "pcb", "auditada", 3), { proyecto: "uuv", disciplina: "electronica", accion: "auditoria", pagina: "pcb", estado: "auditada", version: 3 });
});

// ---------- 2. src/lib/comentarios.ts ----------

test("comentarios.ts: los cuatro tipos de siempre no cambian y «Revisión» va aparte, solo para editores", () => {
  assert.deepEqual((COM.TIPOS_COMENTARIO ?? []).map((t) => t.id), ["duda", "aclaracion", "sugerencia", "bug"]);
  assert.deepEqual({ ...(COM.TIPO_REVISION ?? {}) }, { id: "revision", etiqueta: "Revisión" });
  const tipos = com("tiposDisponibles");
  assert.deepEqual(tipos(false).map((t) => t.id), ["duda", "aclaracion", "sugerencia", "bug"]);
  assert.deepEqual(tipos(true).map((t) => [t.id, t.etiqueta]), [["duda", "Duda"], ["aclaracion", "Aclaración"], ["sugerencia", "Sugerencia"], ["bug", "Bug"], ["revision", "Revisión"]]);
  for (const v of [undefined, null, "true", 1, {}]) assert.equal(tipos(v).length, 4, `solo el booleano true da el tipo de editor (${JSON.stringify(v)})`);
});

test("tipoInfo: «revision» tiene su chip; lo desconocido sigue siendo «Comentario»", () => {
  const tipoInfo = com("tipoInfo");
  assert.deepEqual(tipoInfo("revision"), { etiqueta: "Revisión", clase: "chip-revision" });
  assert.deepEqual(tipoInfo("bug"), { etiqueta: "Bug", clase: "chip-bug" });
  assert.deepEqual(tipoInfo("otro"), { etiqueta: "Comentario", clase: "chip-otro" });
});

test("acciones: en un hilo «revision» solo un editor ve «Marcar resuelto» o «Reabrir»; responder sigue abierto a todos", () => {
  const acciones = com("acciones");
  const hilo = (extra = {}) => ({ id: "a", padre: null, autor: "docuser", tipo: "revision", texto: "x", creado: "2026-12-01T00:00:00Z", editado: null, resuelto: false, resueltoPor: null, borrado: false, ...extra });
  assert.deepEqual(acciones(hilo(), "ana"), { responder: true, editar: false, borrar: false, resolver: null });
  assert.deepEqual(acciones(hilo(), "ana", { editor: false }), { responder: true, editar: false, borrar: false, resolver: null });
  assert.deepEqual(acciones(hilo(), "ana", { editor: true }), { responder: true, editar: false, borrar: false, resolver: "Marcar resuelto" });
  assert.deepEqual(acciones(hilo({ resuelto: true }), "ana", { editor: true }), { responder: true, editar: false, borrar: false, resolver: "Reabrir" });
  assert.deepEqual(acciones(hilo(), "docuser"), { responder: true, editar: true, borrar: true, resolver: null }, "el autor sin permiso de editor edita y borra, pero no resuelve");
  // Los demás tipos no dependen de ser editor.
  assert.equal(acciones(hilo({ tipo: "duda" }), "ana").resolver, "Marcar resuelto");
  assert.equal(acciones(hilo({ tipo: "duda" }), "ana", { editor: false }).resolver, "Marcar resuelto");
});

test("filtrarPanel admite el tipo «revision» y urlPermisos apunta a ?permisos=", () => {
  const paginas = [{ pagina: "/uuv/a/", abiertos: 2, hilos: [
    { id: "1", tipo: "revision", autor: "docuser", creado: "x", extracto: "r", menciones: [] },
    { id: "2", tipo: "duda", autor: "ana", creado: "x", extracto: "d", menciones: [] },
  ] }];
  assert.deepEqual(com("filtrarPanel")(paginas, { tipo: "revision", quien: "todos" }, "ana").flatMap((p) => p.hilos.map((h) => h.id)), ["1"]);
  assert.equal(com("urlPermisos")("uuv"), "/api/comentarios/?permisos=uuv");
  assert.equal(com("urlPermisos")("a b&c"), "/api/comentarios/?permisos=a%20b%26c");
});

// ---------- 3. Página de la wiki ----------

test("[...slug].astro: una insignia con texto solo si la página trae estado, en la línea de metadatos y enlazada a la lista", () => {
  const src = leer(SLUG);
  assert.match(src, /entry\.data\.estado/);
  assert.match(src, /claseEstado\(|etiquetaEstado\(/, "clase y texto salen de src/lib/auditoria.ts");
  const meta = src.slice(src.indexOf("data-pagina-meta"), src.indexOf('class="lectura-meta"'));
  assert.match(meta, /entry\.data\.estado\s*&&|estado\s*&&|estado\s*\?/, "condicional: sin estado no hay insignia");
  assert.match(meta, /\/auditoria\/`/, "la insignia lleva a /<id>/auditoria/");
  assert.equal((src.match(/etiquetaEstado\(/g) ?? []).length <= 2, true, "una sola insignia por página");
  assert.doesNotMatch(src, /set:html[^>]*estado/);
});

// ---------- 4. Página de hardware ----------

test("[disciplina].astro: insignia visible para todos (fuera de la barra de editor), oculta hasta que carga la página", () => {
  const src = leer(DISC);
  const etiqueta = src.match(/<[a-z]+[^>]*data-hw-auditoria-insignia[^>]*>/)?.[0] ?? "";
  assert.ok(etiqueta, "falta el elemento [data-hw-auditoria-insignia]");
  assert.match(etiqueta, /class="[^"]*\bbadge\b/);
  assert.match(etiqueta, /\bhidden\b/);
  assert.doesNotMatch(etiqueta, /data-hw-solo-editor/);
  const barra = /<div class="hw-barra" data-hw-solo-editor hidden>([\s\S]*?)<\/div>/.exec(src)?.[1] ?? "";
  assert.doesNotMatch(barra, /data-hw-auditoria-insignia/, "la insignia no vive en la barra de editor");
  assert.ok(src.indexOf("data-hw-auditoria-insignia") > src.indexOf("data-hw-pagina"), "dentro de la sección de la página");
});

test("[disciplina].astro: en la barra de editor, un <select> con <label> visible «Estado de auditoría» y los tres estados", () => {
  const src = leer(DISC);
  const barra = /<div class="hw-barra" data-hw-solo-editor hidden>([\s\S]*?)<\/div>/.exec(src)?.[1] ?? "";
  assert.match(barra, /data-hw-ver-lector/, "la barra conserva sus botones");
  assert.match(barra, /<label[^>]*for="hw-auditoria"[^>]*>Estado de auditoría<\/label>/);
  assert.doesNotMatch(barra.match(/<label[^>]*for="hw-auditoria"[^>]*>/)?.[0] ?? "", /sr-only|hidden/, "label visible");
  assert.match(barra, /<select[^>]*id="hw-auditoria"[^>]*data-hw-auditoria|<select[^>]*data-hw-auditoria[^>]*id="hw-auditoria"/);
  for (const [v, t] of [["sin-auditar", "Sin auditar"], ["en-revision", "En revisión"], ["auditada", "Auditada"]]) {
    assert.match(barra, new RegExp(`<option value="${v}"[^>]*>${t}</option>`), v);
  }
  assert.doesNotMatch(src, /<dialog[^>]*auditoria/, "sin diálogos nuevos");
});

test("hardware-editor: pinta la insignia con texto (sin HTML) y guarda el cambio con accion=auditoria", () => {
  const script = leer("src/scripts/hardware-auditoria.ts");
  const logica = leer("src/lib/hardware-editor.ts");
  assert.match(script, /data-hw-auditoria-insignia|hwAuditoriaInsignia/);
  assert.match(script, /data-hw-auditoria\]|hwAuditoria\b/);
  assert.match(script + logica, /cuerpoAuditoria\(|accion:\s*["']auditoria["']/);
  assert.match(script + logica, /etiquetaEstado\(|claseEstado\(/);
});

// ---------- 5. /<id>/auditoria/ ----------

test("auditoria.astro: una página por proyecto construido (también los de solo hardware), con Base y fuera de Pagefind", () => {
  const src = leer(PAGINA);
  assert.match(src, /import Base from "\.\.\/\.\.\/layouts\/Base\.astro"/);
  const paths = src.slice(src.indexOf("getStaticPaths"), src.indexOf("---", 4));
  assert.match(paths, /builtProjects\(\)/);
  assert.doesNotMatch(paths, /\.filter\(/, "no filtra por repo ni por grafo: existe para todos los proyectos");
  assert.doesNotMatch(src, /data-pagefind-body/);
  assert.doesNotMatch(src, /is:inline|set:html/);
  assert.match(src, /<h1[^>]*>Auditoría<\/h1>/);
  assert.match(src, /<script>[^]*import\s+["']\.\.\/\.\.\/scripts\/auditoria(\.ts)?["'][^]*<\/script>/);
});

test("auditoria.astro: tres secciones con h2, datos del proyecto para el script, estados de carga, vacío y error", () => {
  const src = leer(PAGINA);
  for (const h2 of ["Sin auditar", "En revisión", "Revisiones abiertas"]) assert.match(src, new RegExp(`<h2[^>]*>${h2}</h2>`), h2);
  assert.match(src, /data-auditoria[^>]*data-proyecto=\{p\.id\}|data-proyecto=\{p\.id\}[^>]*data-auditoria/);
  assert.match(src, /data-disciplinas=/, "las disciplinas del proyecto viajan en un data-* (el script pide su índice)");
  assert.match(src, /pendientesSoftware\(/, "el software sale del build");
  assert.match(src, /No hay páginas pendientes de auditar\./);
  assert.match(src, /No hay páginas en revisión\./);
  assert.match(src, /No hay revisiones abiertas\./);
  assert.match(src, /role="alert"/);
  assert.match(src, /aria-live="polite"/);
  assert.doesNotMatch(src, /class="[^"]*\bcard\b/, "sin tarjetas");
  assert.doesNotMatch(src, /[A-ZÁÉÍÓÚÑ]{4,} [A-ZÁÉÍÓÚÑ]{4,}/, "sin frases en mayúsculas sostenidas");
  assert.doesNotMatch(src.replace(/^---[^]*?---/, ""), /—/, "sin rayas largas en los textos");
});

test("scripts/auditoria.ts: pide hardware y revisiones al mismo origen, sin caché, y pinta con DOM seguro", () => {
  const src = leer(SCRIPT);
  assert.match(src, /from\s+["']\.\.\/lib\/auditoria(\.ts)?["']/);
  for (const f of ["pendientesHardware", "revisionesAbiertas"]) assert.match(src, new RegExp(`\\b${f}\\b`), f);
  assert.match(src, /urlProyecto\(/, "las revisiones salen de /api/comentarios/?proyecto=");
  assert.match(src, /\/api\/hardware\//);
  assert.match(src, /cache:\s*["']no-store["']/);
  assert.match(src, /credentials:\s*["']same-origin["']/);
  assert.doesNotMatch(src, /fetch\(\s*["'`]https?:/, "solo same-origin");
  assert.doesNotMatch(src, SIN_HTML);
  assert.match(src, /textContent/);
  assert.match(src, /createElement\(\s*["']a["']\s*\)/);
  assert.match(src, /truncado/, "si el listado de comentarios viene truncado, se avisa");
});

// ---------- 6. Comentarios ----------

test("Comentarios.astro: el tipo «Revisión» no está en el marcado (lo añade el script solo a editores)", () => {
  const src = leer("src/components/Comentarios.astro");
  assert.doesNotMatch(src, /value="revision"/);
  for (const v of ["duda", "aclaracion", "sugerencia", "bug"]) assert.match(src, new RegExp(`<option value="${v}"`), v);
});

test("scripts/comentarios.ts: pregunta los permisos, ofrece el tipo con tiposDisponibles y pasa `editor` a acciones; sin HTML", () => {
  const src = leer("src/scripts/comentarios.ts");
  assert.match(src, /urlPermisos\(/);
  assert.match(src, /tiposDisponibles\(/);
  assert.match(src, /acciones\([^)]*\{\s*editor\b/);
  assert.match(src, /createElement\(\s*["']option["']\s*\)/);
  assert.doesNotMatch(src, SIN_HTML);
});

test("comentarios.astro (panel del proyecto): el filtro de tipo ofrece «Revisión»", () => {
  assert.match(leer("src/pages/[project]/comentarios.astro"), /<option value="revision"[^>]*>Revisión<\/option>/);
});

// ---------- 7. Estilos ----------

test("global.css: tres modificadores de .badge con tokens y borde del color del texto", () => {
  const css = leer(CSS);
  const regla = (sel) => css.match(new RegExp(`(^|[},\\s])${sel.replace(/[.-]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "m"))?.[2] ?? "";
  for (const [sel, token] of [[".badge-sin-auditar", "--warn"], [".badge-en-revision", "--plan"], [".badge-auditada", "--ok"]]) {
    const r = regla(sel);
    assert.ok(r, `falta la regla ${sel}`);
    assert.match(r, new RegExp(`color:\\s*var\\(${token}\\)`), `${sel} usa ${token}`);
    assert.match(r, /border-color:\s*currentColor/, `${sel}: borde del color del texto`);
    assert.doesNotMatch(r, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `${sel}: sin colores fijos`);
  }
});

test("global.css: .chip-revision como los demás chips (misma base, fondo con --warn al 20 %)", () => {
  const css = leer(CSS);
  assert.match(css, /\.chip-duda,[^{]*\.chip-revision[^{]*\{[^}]*border-radius/, "comparte la regla base de los chips");
  assert.match(css, /\.chip-revision\s*\{\s*background:\s*color-mix\(in srgb, var\(--warn\) 20%, transparent\);?\s*\}/);
});

test("global.css: lo nuevo de auditoría no usa colores fijos", () => {
  const lineas = leer(CSS).split("\n").filter((l) => /auditoria|\.badge-(sin-auditar|en-revision|auditada)|\.chip-revision/.test(l));
  assert.ok(lineas.length >= 4, "faltan reglas de R5 en global.css");
  for (const l of lineas) assert.doesNotMatch(l, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, l.trim());
});
