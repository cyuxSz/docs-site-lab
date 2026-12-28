const repoProyecto = () => "https://github.com/" + JSON.parse(leer("projects.json")).find((p) => p.id === "uuv").repo;
// Lote U3b · Sección /<p>/software/ en tablero (spec: .factory/spec.md).
// 1. gruposTablero: un grupo por sección de la wiki, 3 visibles + resto («+N»), peso 2 si >5 páginas.
// 2. objetivoLectura / tramosGrupo: lectura según la ruta activa (intersección con la sección) o sobre todas.
// 3. rutaParaMarcar: qué ruta se marca como leída al abrir una página (wiki y hardware ?p=).
// 4. software.astro: cabecera con h1 «Software» y anillo de lectura; tablero de grupos con «+N»; contenido actual debajo.
// 5. Scripts: seccion.ts (anillo, tramos, +N con aria-expanded/«Menos») y marcar-leida.ts (enganchado en Base.astro).
// 6. tablero.css: rejilla de 3 con peso 2, una columna a 375, foco 2 px en «+N», 150 ms y reduced-motion.
// 7. No-pérdida en /uuv/software/: 0 faltantes; chips en uso/legado/sin uso/roto con el mismo texto y cuenta.
// 8. dist/uuv/software/: grupos reales y «+N» del grupo Paquetes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { textoCitas } from "../src/lib/frases.ts";

const raiz = new URL("../", import.meta.url);
const existe = (rel) => existsSync(new URL(rel, raiz));
const leer = (rel) => readFileSync(new URL(rel, raiz), "utf8").replace(/\r\n/g, "\n");
const leerSi = (rel) => (existe(rel) ? leer(rel) : "");
const sinComentariosCss = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const SECCION = () => leer("src/pages/[project]/software.astro");
const TAB = () => sinComentariosCss(leerSi("src/styles/tablero.css"));

function bloqueMedia(css, condicion) {
  const partes = [];
  let i = css.indexOf(`@media ${condicion}`);
  while (i >= 0) {
    const abre = css.indexOf("{", i);
    let prof = 0;
    let j = abre;
    for (; j < css.length; j++) {
      if (css[j] === "{") prof++;
      else if (css[j] === "}" && --prof === 0) break;
    }
    partes.push(css.slice(abre + 1, j));
    i = css.indexOf(`@media ${condicion}`, j);
  }
  return partes.join("\n");
}
const reglas = (css) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (css, re) => reglas(css).filter((r) => r.sel.split(",").some((s) => re.test(s.trim()))).map((r) => r.cuerpo).join(";");

const pg = (route, title = route) => ({ route, title, type: "guide" });
const GRUPOS = [
  { id: "raiz", label: "Empezar", pages: [pg("/uuv/quickstart/"), pg("/uuv/onboarding/")] },
  { id: "packages", label: "Paquetes", pages: ["a", "b", "c", "d", "e", "f"].map((x) => pg(`/uuv/packages/${x}/`)) },
];

// ---------- 1. gruposTablero ----------
test("1 · gruposTablero: 3 visibles, el resto tras «+N», peso 2 si hay más de 5 páginas", async () => {
  const { gruposTablero, textoMasN } = await import("../src/lib/seccion-tablero.ts");
  const g = gruposTablero(GRUPOS);
  assert.deepEqual(g.map((x) => x.id), ["raiz", "packages"]);
  assert.deepEqual(g.map((x) => x.nombre), ["Empezar", "Paquetes"]);
  assert.deepEqual(g.map((x) => x.peso), [1, 2]);
  assert.deepEqual(g[0].visibles.map((x) => x.route), ["/uuv/quickstart/", "/uuv/onboarding/"]);
  assert.deepEqual(g[0].resto, []);
  assert.deepEqual(g[1].visibles.map((x) => x.route), ["/uuv/packages/a/", "/uuv/packages/b/", "/uuv/packages/c/"]);
  assert.deepEqual(g[1].resto.map((x) => x.route), ["/uuv/packages/d/", "/uuv/packages/e/", "/uuv/packages/f/"]);
  assert.deepEqual(g[1].rutas, GRUPOS[1].pages.map((x) => x.route), "rutas del grupo, en orden, para tramos");
  // Exactamente 5 páginas: peso 1.
  assert.equal(gruposTablero([{ id: "x", label: "X", pages: ["1", "2", "3", "4", "5"].map((n) => pg(`/uuv/${n}/`)) }])[0].peso, 1);
  // Entradas raras: nunca lanza; grupos vacíos fuera.
  assert.deepEqual(gruposTablero(undefined), []);
  assert.deepEqual(gruposTablero([null, { id: "v", label: "V", pages: [] }]), []);
  assert.equal(textoMasN(false, 3), "+3");
  assert.equal(textoMasN(true, 3), "Menos");
});

// ---------- 2. Lectura según la ruta ----------
test("2 · objetivoLectura y tramosGrupo: ruta activa ∩ sección; sin ruta (o sin cruce) sobre todas", async () => {
  const { objetivoLectura, tramosGrupo, textoAmbito } = await import("../src/lib/seccion-tablero.ts");
  const todas = ["/uuv/quickstart/", "/uuv/onboarding/", "/uuv/architecture/overview/"];
  const vision = { id: "vision", nombre: "Visión", pasos: [
    { route: "/uuv/architecture/overview/#vision", page: "architecture/overview.md", title: "O", nota: "" },
    { route: "/uuv/quickstart/", page: "quickstart.md", title: "Q", nota: "" },
    { route: "/uuv/electronica/?p=bom", page: "", title: "BOM", nota: "" },
  ] };
  assert.deepEqual(objetivoLectura(todas, vision), { rutas: ["/uuv/quickstart/", "/uuv/architecture/overview/"], ruta: "Visión" },
    "solo las páginas de la ruta que caen en la sección, sin hash, en el orden de la sección");
  assert.deepEqual(objetivoLectura(todas, null), { rutas: todas, ruta: null });
  const electronica = { id: "electronica", nombre: "Electrónica", pasos: [vision.pasos[2]] };
  assert.deepEqual(objetivoLectura(todas, electronica), { rutas: todas, ruta: null }, "ruta sin páginas en la sección: todas");
  assert.deepEqual(objetivoLectura(undefined, { id: 1 }), { rutas: [], ruta: null });
  // Tramos: un tramo por página del grupo que entra en el objetivo; lleno si se leyó.
  assert.deepEqual(tramosGrupo(todas, ["/uuv/quickstart/", "/uuv/architecture/overview/"], ["/uuv/quickstart/"]), [true, false]);
  assert.deepEqual(tramosGrupo(todas, todas, []), [false, false, false]);
  assert.deepEqual(tramosGrupo(["/uuv/packages/a/"], ["/uuv/quickstart/"], []), [], "grupo fuera de la ruta: sin tramos");
  assert.deepEqual(tramosGrupo(null, null, null), []);
  assert.equal(textoAmbito("Visión"), "Según la ruta Visión");
  assert.equal(textoAmbito(null), "Todas las páginas de la sección");
});

// ---------- 3. Marcar leída al abrir ----------
test("3 · rutaParaMarcar: wiki sin query ni hash; hardware solo con ?p=; nada fuera de un proyecto", async () => {
  const { rutaParaMarcar } = await import("../src/lib/progreso-lectura.ts");
  assert.deepEqual(rutaParaMarcar("/uuv/architecture/overview/", "?config=x"), { proyecto: "uuv", ruta: "/uuv/architecture/overview/" });
  assert.deepEqual(rutaParaMarcar("/uuv/electronica/", "?p=bom&x=1"), { proyecto: "uuv", ruta: "/uuv/electronica/?p=bom" });
  assert.deepEqual(rutaParaMarcar("/uuv/mecanica/", "?p=casco%20v2"), { proyecto: "uuv", ruta: "/uuv/mecanica/?p=casco%20v2" },
    "mismo formato que urlPagina (encodeURIComponent) para que cuente contarConPrefijo");
  assert.equal(rutaParaMarcar("/uuv/electronica/", ""), null, "hardware sin ?p= no se marca");
  assert.equal(rutaParaMarcar("/uuv/", ""), null, "la portada no es una página");
  assert.equal(rutaParaMarcar("/uuv/software/", ""), null, "la sección no es una página");
  assert.equal(rutaParaMarcar("/", ""), null);
  assert.equal(rutaParaMarcar("/admin/", ""), null);
  assert.equal(rutaParaMarcar("/u v/x/", ""), null);
  assert.equal(rutaParaMarcar(undefined, undefined), null);
});

// ---------- 4. software.astro ----------
test("4 · software.astro: cabecera con anillo de lectura, tablero de grupos con «+N» y fichas consolidadas", () => {
  const src = SECCION();
  assert.match(src, /import "\.\.\/\.\.\/styles\/tablero\.css"/);
  assert.match(src, /import\s*\{[^}]*gruposTablero[^}]*\}\s*from\s*"\.\.\/\.\.\/lib\/seccion-tablero/);
  assert.match(src, /<h1[^>]*>Software<\/h1>/, "h1 con el nombre de la sección");
  assert.match(src, /class="[^"]*tb-sec-cab/, "cabecera de sección");
  assert.match(src, /data-seccion-tablero=\{p\.id\}/, "el script de sección sabe de qué proyecto es");
  assert.match(src, /data-seccion-rutas=/, "rutas de la sección para el anillo");
  assert.match(src, /data-rutas-proyecto=/, "rutas por rol del proyecto para la ruta activa");
  assert.match(src, /etiquetaLectura/, "aria-label inicial «Has leído 0 de M páginas»");
  assert.match(src, /class:list=\{\["tb-grupos", esUuv && "tb-grupos-compactos"\]\}/);
  assert.match(src, /class="tb-p tb-grupo"/);
  assert.match(src, /data-peso=/);
  assert.match(src, /class="tb-seg"/, "barra de tramos por grupo");
  assert.match(src, /data-mas\b/);
  assert.match(src, /aria-expanded="false"/);
  assert.match(src, /aria-controls=/);
  assert.match(src, /páginas más de/, "aria-label del «+N»");
  assert.doesNotMatch(src, /auditad|escritas|Por escribir/i, "nada de auditadas/escritas en la sección");
  // No-pérdida: lo que había sigue (ids de ancla y piezas).
  for (const id of ["favoritos", "configuraciones", "diagramas", "novedades"]) {
    assert.ok(src.includes('id="' + id + '"'), "falta #" + id);
  }
  for (const s of ["tb-software-contexto", "data-continuar-visita", "STATUS_LABEL", "badge badge-", "statusOf", "Construido desde", "p.note", "data-pagefind-body", "isRestricted"]) {
    assert.ok(src.includes(s), `se perdió ${s}`);
  }
  assert.match(src, /!esUuv && \(\s*<>\s*<section class="tb-sec-resumen">[^]*?<VehicleArt\b/, "el dibujo solo permanece en otros proyectos");
  assert.match(src, /<VistaPreviaGrafo ros=/);
  assert.match(leer("src/components/VistaPreviaGrafo.astro"), /id="configuraciones"/, "el enlace anterior llega a la tarjeta de Grafo");
  assert.match(src, /data-grupo=\{g\.id\} id=\{esUuv \? anclaGrupo\(g\.id\)/, "las anclas viven en los grupos reales");
  assert.match(src, /<section class="tb-p tb-grupo tb-software-ficha" id="novedades"/);
  assert.match(src, /<section class="tb-p tb-grupo tb-software-ficha tb-software-datos"/);
  assert.match(src, /import "\.\.\/\.\.\/scripts\/seccion"/);
});

// ---------- 5. Scripts ----------
test("5 · seccion.ts y marcar-leida.ts: lectura por ruta activa, +N accesible, marcar al abrir", () => {
  const js = leerSi("src/scripts/seccion.ts");
  assert.ok(js, "falta src/scripts/seccion.ts");
  for (const s of ["leidas", "objetivoLectura", "tramosGrupo", "actualizarAnillo", "rutaActiva", "rolGuardado", "textoMasN", "aria-expanded", "aria-label"]) {
    assert.ok(js.includes(s), `seccion.ts no usa ${s}`);
  }
  assert.match(leer("src/lib/anillo.ts"), /etiquetaLectura\(hechas, total\)/, "el anillo compartido se anuncia como lectura");
  assert.match(js, /ancla\?\.querySelector[^\n]*details\[data-configuraciones-software\]/, "#configuraciones abre el listado de la propia tarjeta");
  assert.doesNotMatch(js, /innerHTML/, "sin innerHTML: textos con textContent");
  const marca = leerSi("src/scripts/marcar-leida.ts");
  assert.ok(marca, "falta src/scripts/marcar-leida.ts");
  for (const s of ["rutaParaMarcar", "marcarLeida", "almacenSeguro", "location.pathname", "location.search"]) {
    assert.ok(marca.includes(s), `marcar-leida.ts no usa ${s}`);
  }
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /import "\.\.\/scripts\/marcar-leida"/, "punto de contacto único: Base.astro marca la página abierta");
});

// ---------- 6. CSS ----------
test("6 · tablero.css: rejilla de 3 con peso 2, una columna a 375, foco 2 px, 150 ms y reduced-motion", () => {
  const css = TAB();
  const grupos = cuerpoDe(css, /^\.tb-grupos$/);
  assert.match(grupos, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/, "rejilla de 3");
  assert.match(grupos, /gap:\s*14px/);
  assert.match(cuerpoDe(css, /^\.tb-grupo\[data-peso="2"\]$/), /grid-column:\s*span 2/, "peso 2 ocupa dos columnas");
  assert.match(cuerpoDe(css, /^\.tb-masn:focus-visible$/), /outline:\s*2px/);
  assert.match(cuerpoDe(css, /^\.tb-masn$/), /min-height:\s*44px/, "objetivo táctil de 44 px");
  assert.match(cuerpoDe(css, /^\.tb-mas-lista$/), /150ms/);
  assert.match(cuerpoDe(css, /^\.tb-sec-cab$/), /display:\s*(flex|grid)/);
  const movil = bloqueMedia(css, "(max-width: 760px)");
  assert.match(cuerpoDe(movil, /^\.tb-grupos$/), /grid-template-columns:\s*minmax\(0,\s*1fr\)/, "una columna a 375");
  assert.match(cuerpoDe(movil, /^\.tb-grupo\[data-peso="2"\]$/), /grid-column:\s*auto/);
  const quieto = bloqueMedia(css, "(prefers-reduced-motion: reduce)");
  assert.match(quieto, /\.tb-mas-lista/, "sin transición del «+N» con reduced-motion");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "solo tokens, sin hex");
});

// ---------- 7. No-pérdida ----------
test("7 · dist/uuv/software/: auditoría del tablero y metadatos de paquetes contrastados con el build", async (t) => {
  if (!existe("dist/uuv/software/index.html")) {
    t.skip("sin dist/ (correr npm run build)");
    return;
  }
  const html = leer("dist/uuv/software/index.html");
  assert.match(html, /tb-grupos/, "dist/ es de antes de U3b: reconstruir");
  const { JSDOM } = await import("jsdom");
  const d = new JSDOM(html).window.document;
  // La wiki local puede estar en otra revisión que el snapshot: contrastar sus valores vivos,
  // sin omitir rutas, controles ni textos estáticos del inventario histórico.
  const p = JSON.parse(leer(".content/data/uuv.json"));
  const { conteoNodos } = await import("../src/lib/conteos.ts");
  const conteo = conteoNodos(p.ros.nodes);
  const paquetesHtml = leer("dist/uuv/software/paquetes/index.html");
  const diagramasHtml = leer("dist/uuv/software/diagramas/index.html");
  const paquetesDoc = new JSDOM(paquetesHtml).window.document;
  const diagramasDoc = new JSDOM(diagramasHtml).window.document;
  const discrepanciasDoc = new JSDOM(leer("dist/uuv/discrepancias/index.html")).window.document;
  const grafoDoc = new JSDOM(leer("dist/uuv/grafo/index.html")).window.document;
  const acercaDoc = new JSDOM(leer("dist/uuv/software/acerca/index.html")).window.document;
  const configPrincipal = grafoDoc.querySelector("main details#configuraciones");
  assert.ok(configPrincipal && !configPrincipal.open);
  assert.ok(d.querySelector("#configuraciones .preview-muestra"));

  const estadisticas = d.querySelector(".tb-grupos > .tb-software-datos .stats-proyecto").textContent;
  assert.ok(estadisticas.includes(`/${conteo.total}`));
  assert.ok(estadisticas.includes(`de ${conteo.total} nodos del repo`));
  assert.ok(estadisticas.includes(String(p.rosNodes)));
  assert.ok(d.querySelector(`main a[href="${p.repoUrl}/tree/${p.sha}"]`));
  assert.ok(configPrincipal.textContent.includes(`${conteo.sinUso} sin uso y ${conteo.legado} legado`));
  // El enlace fija la rama que produjo el dato: gana a la rama guardada de quien lo abre.
  const principal = p.ramasCodigo?.find((r) => r.principal)?.id;
  for (const c of p.ros.configs) {
    assert.equal(configPrincipal.querySelector(`a[href="/uuv/grafo/?config=${c.id}${principal ? `&rama=${principal}` : ""}"]`)?.textContent, c.label);
  }
  for (const pag of p.pageList.filter((x) => x.path.startsWith("packages/") && x.type !== "index")) {
    const links = [...paquetesDoc.querySelectorAll(`main a[href="${pag.route}"]`)];
    assert.equal(d.querySelectorAll(`main a[href="${pag.route}"]:not(#novedades a)`).length, 0, pag.route);
    assert.equal(links.length, 1, pag.route);
    const tarjeta = links[0].closest("li");
    if (pag.description) assert.ok(tarjeta.textContent.includes(pag.description));
    if (pag.owner) assert.ok(tarjeta.textContent.includes(pag.owner));
    if (pag.claims) assert.ok(tarjeta.textContent.includes(textoCitas(pag.claims)));
    const pkg = pag.path.replace(/^packages\/|\.md$/g, "");
    const propios = p.ros.nodes.filter((n) => n.category === "ros2_node" && n.package === pkg);
    const etiquetas = { en_uso: "en uso", legado: "legado", sin_uso: "sin uso", roto: "roto", externo: "externo" };
    for (const [estado, etiqueta] of Object.entries(etiquetas)) {
      const cantidad = propios.filter((n) => n.status === estado).length;
      if (cantidad) assert.ok([...tarjeta.querySelectorAll(".badge")].some((b) => b.textContent === `${cantidad} ${etiqueta}`), pag.route + ": " + estado);
    }
  }
  for (const diagrama of p.diagramList) {
    const link = diagramasDoc.querySelector(`main a[href="${diagrama.file}"]`);
    assert.equal(link?.querySelector("strong")?.textContent, diagrama.title);
    assert.ok(link?.textContent.includes(`${diagrama.kb} KB`));
    assert.equal(link?.target, "_blank");
    assert.equal(d.querySelector(`main a[href="${diagrama.file}"]`), null);
  }
  assert.equal(d.querySelector('#recursos #discrepancias')?.getAttribute('href'), '/uuv/discrepancias/');
  assert.match(discrepanciasDoc.querySelector('main h1')?.textContent ?? '', /Discrepancias/i);
  assert.ok(acercaDoc.querySelector("main"));
  const chips = [...paquetesDoc.querySelectorAll("main .badge")].map((b) => b.textContent.trim());
  assert.ok(chips.length > 0);
  for (const c of chips) assert.match(c, /^\d+ (en uso|legado|sin uso|roto|externo)$/, `chip «${c}»`);
});

// ---------- 8. Render real ----------
test("8 · dist/uuv/software/: grilla compacta, cifras al inicio y progreso de lectura", async (t) => {
  if (!existe("dist/uuv/software/index.html")) {
    t.skip("sin dist/ (correr npm run build)");
    return;
  }
  const { JSDOM } = await import("jsdom");
  const d = new JSDOM(leer("dist/uuv/software/index.html")).window.document;
  assert.equal(d.querySelector("h1")?.textContent?.trim(), "Software");
  assert.ok(d.body.textContent.includes("UUV"), "el nombre del proyecto sigue en la cabecera");
  assert.equal(d.querySelector(".tb-grupos-compactos > section")?.id, "datos-software");
  const grupos = [...d.querySelectorAll(".tb-grupos > .tb-grupo[data-grupo]")];
  assert.deepEqual(grupos.map((g) => g.querySelector("h2")?.textContent?.trim()), ["Empezar", "Arquitectura", "Operación"]);
  assert.equal(d.querySelector('[data-grupo="packages"], [data-grupo="discrepancias"]'), null);
  const anillo = d.querySelector(".tb-sec-cab [aria-label^='Has leído']");
  assert.match(anillo?.getAttribute("aria-label") ?? "", /^Has leído 0 de \d+ páginas$/);
  assert.equal(/auditad|escritas/i.test(d.querySelector(".tb-sec-cab")?.textContent ?? ""), false);
});

test("9 · Software sustituye la navegación duplicada sin afectar la Wiki ni perder sus destinos", async (t) => {
  if (!existe("dist/uuv/software/index.html") || !existe("dist/uuv/quickstart/index.html")) {
    t.skip("sin dist/ (correr npm run build)");
    return;
  }
  const { JSDOM } = await import("jsdom");
  const doc = (ruta) => new JSDOM(leer(`dist/uuv/${ruta}/index.html`)).window.document;
  const software = doc("software");
  const wiki = doc("quickstart");
  assert.ok(software.body.classList.contains("es-tablero-software"));
  assert.equal(software.querySelector(".ptabs, .sidenav"), null);
  assert.ok(wiki.querySelector(".ptabs"));
  assert.ok(wiki.querySelector(".sidenav"));
  assert.ok(!wiki.body.classList.contains("es-tablero-software"));
  for (const href of [
    "/uuv/rutas/", "/uuv/comentarios/", "/uuv/grafo/", "/uuv/novedades/", "/uuv/quickstart/",
    repoProyecto(),
  ]) {
    const links = [...software.querySelectorAll(`main a[href="${href}"]`)];
    assert.ok(links.some((link) => !link.closest("[hidden], [inert]")), `destino visible ${href}`);
  }
  for (const href of ["/uuv/comentarios/", repoProyecto()]) {
    assert.equal(software.querySelectorAll(`main a[href="${href}"]`).length, 1, href + " sin copia en el contexto");
    assert.ok(software.querySelector(`#recursos a[href="${href}"]`));
  }
  assert.equal(software.querySelector("details.tb-diagramas"), null);
  assert.ok(software.querySelector('#recursos #diagramas[href="/uuv/software/diagramas/"]'));
  assert.ok(wiki.querySelector('a[href="/uuv/software/#diagramas"]'), "el enlace de Wiki conserva su ancla a la tarjeta");
  for (const id of ["empieza", "configuraciones", "novedades", "recursos"]) {
    const tarjeta = software.getElementById(id);
    assert.ok(tarjeta?.matches(".tb-grupos > section.tb-grupo") && !tarjeta.closest("details"), `#${id} lleva a la tarjeta visible`);
  }
  assert.equal(software.querySelector(".tb-sec-resumen, .tb-software-detalles, .vehicle-art"), null, "sin dibujo ni segundo tablero");
  assert.ok(software.querySelector('#configuraciones .preview-grafo[href="/uuv/grafo/"]'));
  assert.equal(software.querySelector("#configuraciones details, .tb-software-contexto"), null);
  assert.ok(doc("grafo").querySelector('details#configuraciones:not([open]) a[href*="?config="]'));
  assert.ok(doc("software/acerca").querySelector("main section.prose"));
  assert.ok(software.querySelector('#recursos #paquetes[href="/uuv/software/paquetes/"]'));
  assert.ok(software.querySelector('#recursos #discrepancias[href="/uuv/discrepancias/"]'));
  for (const [ruta, titulo, selector] of [
    ["software/diagramas", "Diagramas", 'a[target="_blank"]'],
    ["software/paquetes", "Paquetes", 'a[href^="/uuv/packages/"]'],
  ]) {
    const destino = doc(ruta);
    assert.equal(destino.querySelector("main h1")?.textContent.trim(), titulo);
    assert.ok(destino.querySelector(`main .recurso-tarjetas ${selector}`));
    assert.ok(destino.querySelector('main a[href="/uuv/software/#recursos"]'));
    assert.equal(destino.querySelector("main #configuraciones, main #novedades, .ptabs"), null);
  }
  const vista = software.querySelector(".tb-grupos");
  for (const href of ["/uuv/quickstart/", "/uuv/onboarding/", "/uuv/architecture/overview/", "/uuv/operations/estado/"]) {
    const link = vista.querySelector(`a[href="${href}"]`);
    assert.ok(link && link.closest("li").querySelector(".tb-pag-info"), `la información está junto al enlace ${href}`);
    assert.equal(software.querySelectorAll(`main a[href="${href}"]:not(#novedades a)`).length, 1, `sin segunda lista: ${href}`);
  }
  assert.equal(software.querySelectorAll('main a[href="/uuv/novedades/"]').length, 1, "sin duplicar Novedades cuando su sección ya existe");
  assert.ok(software.querySelector('#novedades a[href="/uuv/novedades/"]'));
  const p = JSON.parse(leer(".content/data/uuv.json"));
  const { novedades } = await import("../src/lib/novedades.ts");
  const recientes = novedades(p.pageList, p.repoUrl ?? "", 3);
  const entradas = [...software.querySelectorAll("#novedades li")];
  assert.equal(entradas.length, recientes.length);
  for (const [i, n] of recientes.entries()) {
    assert.equal(entradas[i].querySelector("a")?.getAttribute("href"), n.route);
    assert.equal(entradas[i].querySelector("time")?.getAttribute("datetime"), n.updated);
    if (n.author) assert.ok(entradas[i].textContent.includes(n.author));
  }
  assert.equal(software.querySelectorAll('.tb-grupos a[href="/uuv/rutas/"]:not(#novedades a)').length, 1, "Rutas figura solo una vez en el tablero");
  assert.ok(leer("src/pages/[project]/software.astro").includes("No hay revisiones recientes"), "la tarjeta de Novedades mantiene acceso al historial incluso sin entradas");
  assert.ok(software.querySelector(".riel-pie [data-search-open]"));
  assert.ok(software.querySelector('.riel-pie [popovertarget="ajustes"]'));
  assert.ok(software.querySelector('.topbar [popovertarget="ajustes"]'));
});

test("10 · el retiro del selector duplicado aplica solo al tablero y a su etiqueta exacta", async () => {
  const { faltantes } = await import("../tools/no-perdida.mjs");
  const ignorar = JSON.parse(leer("tools/no-perdida/ignorar.json"));
  const etiqueta = "Páginas de UUV · uuv_software";
  const base = { textos: [etiqueta, "Otra función"], enlaces: ["/uuv/software/#diagramas", "/otro/"], controles: [`boton:${etiqueta}`, "boton:Otro botón"] };
  const html = "<main><p>Contenido</p></main>";
  assert.deepEqual(faltantes(base, html, "/uuv/software/", ignorar), {
    textos: ["Otra función"], enlaces: ["/otro/"], controles: ["boton:Otro botón"], atajos: [],
  });
  assert.deepEqual(faltantes(base, html, "/uuv/quickstart/", ignorar), {
    textos: base.textos, enlaces: base.enlaces, controles: base.controles, atajos: [],
  });
});
