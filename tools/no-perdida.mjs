#!/usr/bin/env node
// Herramienta de no-pérdida (U0a): extrae textos, enlaces, controles y atajos de páginas HTML en dist/,
// guarda una línea base determinista (`snapshot`) y compara builds (`comparar`) informando qué falta.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const FORMATO_LINEA = new Set([
  "b", "strong", "i", "em", "code", "kbd", "sup", "sub", "small", "mark",
  "abbr", "s", "u", "q", "cite", "dfn", "time", "var", "samp", "wbr",
]);
// Envuelven texto sin separarlo del que tienen al lado: «Hola <span>mundo</span>.» se lee «Hola mundo.».
const ENVOLTURA = new Set(["span", "a", "label", "ins", "del"]);
const ATRIBUTOS_TEXTO = ["aria-label", "title", "alt", "placeholder"];
const CARPETAS_OMITIDAS = new Set(["pagefind"]);
const ORIGEN_INTERNO = "https://sitio.local";

export function normalizar(s) {
  return String(s ?? "")
    .normalize("NFC")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

export function rutaDe(rel) {
  const norm = String(rel ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm || norm === "index.html") return "/";
  if (norm.endsWith("/index.html")) return "/" + norm.slice(0, -"index.html".length);
  return "/" + norm;
}

function recogerSegmentos(raiz, excluirEl = null) {
  const segmentos = [];
  const atributos = [];
  let buffer = "";
  let corrido = ""; // todo el texto como se lee, sin partirlo en las envolturas
  const flush = () => {
    const t = normalizar(buffer);
    if (t) segmentos.push(t);
    buffer = "";
  };

  function visitarHijos(nodos) {
    for (const nodo of nodos) visitar(nodo);
  }

  function visitar(nodo) {
    if (!nodo || nodo === excluirEl) return;
    if (nodo.nodeType === 3) {
      buffer += nodo.nodeValue ?? "";
      corrido += nodo.nodeValue ?? "";
      return;
    }
    if (nodo.nodeType !== 1) return;
    const tag = nodo.tagName.toLowerCase();
    if (tag === "script" || tag === "style") return;

    for (const attr of ATRIBUTOS_TEXTO) {
      const v = normalizar(nodo.getAttribute(attr));
      if (v) atributos.push(v);
    }

    if (tag === "br") {
      buffer += " ";
      corrido += " ";
      return;
    }

    if (FORMATO_LINEA.has(tag)) {
      visitarHijos(nodo.childNodes);
      return;
    }

    flush();
    const borde = ENVOLTURA.has(tag) ? "" : " ";
    corrido += borde;
    if (tag === "template" && nodo.content) {
      visitarHijos(nodo.content.childNodes);
    } else {
      visitarHijos(nodo.childNodes);
    }
    corrido += borde;
    flush();
  }

  visitarHijos(raiz.childNodes);
  flush();
  return { segmentos, atributos, corrido: normalizar(corrido) };
}

function textoNodo(nodo, excluirEl = null) {
  const { segmentos } = recogerSegmentos(nodo, excluirEl);
  return normalizar(segmentos.join(" "));
}

function buscarPorId(raiz, id) {
  if (!id) return null;
  if (typeof raiz.getElementById === "function") return raiz.getElementById(id);
  for (const el of raiz.querySelectorAll("[id]")) {
    if (el.getAttribute("id") === id) return el;
  }
  return null;
}

function resolverEnlace(hrefRaw, ruta) {
  const href = (hrefRaw ?? "").trim();
  if (!href || href === "#" || /^javascript:/i.test(href)) return null;
  const baseRuta = ruta && ruta.startsWith("/") ? ruta : `/${ruta ?? ""}`;
  let url;
  try {
    url = new URL(href, ORIGEN_INTERNO + baseRuta);
  } catch {
    return null;
  }
  if (url.origin !== ORIGEN_INTERNO) return url.href;
  const path = url.pathname.replace(/\/index\.html$/, "/");
  return path + url.search + url.hash;
}

function tipoControl(el) {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute("role") ?? "").trim().toLowerCase();
  if (tag === "input") {
    const tipo = (el.getAttribute("type") ?? "text").trim().toLowerCase();
    if (tipo === "hidden") return null;
    if (tipo === "button" || tipo === "submit" || tipo === "reset") return "boton";
    return "campo";
  }
  if (tag === "select" || tag === "textarea") return "campo";
  if (tag === "button" || tag === "summary" || role === "button") return "boton";
  if (tag === "dialog" || role === "dialog") return "dialogo";
  return null;
}

function nombreControl(el, raiz, tipo) {
  const ariaLabel = normalizar(el.getAttribute("aria-label"));
  if (ariaLabel) return ariaLabel;

  const labelledby = (el.getAttribute("aria-labelledby") ?? "").trim().split(/\s+/).filter(Boolean);
  if (labelledby.length > 0) {
    const partes = labelledby
      .map((id) => {
        const ref = buscarPorId(raiz, id);
        return ref ? textoNodo(ref) : "";
      })
      .filter(Boolean);
    const unido = normalizar(partes.join(" "));
    if (unido) return unido;
  }

  const id = el.getAttribute("id");
  if (id) {
    const partes = [];
    for (const lbl of raiz.querySelectorAll("label[for]")) {
      if (lbl.getAttribute("for") === id) {
        const t = textoNodo(lbl, el);
        if (t) partes.push(t);
      }
    }
    const unido = normalizar(partes.join(" "));
    if (unido) return unido;
  }

  const labelPadre = el.closest?.("label");
  if (labelPadre) {
    const t = textoNodo(labelPadre, el);
    if (t) return t;
  }

  if (tipo === "boton" && el.tagName.toLowerCase() !== "input") {
    const t = textoNodo(el);
    if (t) return t;
  }

  const title = normalizar(el.getAttribute("title"));
  if (title) return title;

  const placeholder = normalizar(el.getAttribute("placeholder"));
  if (placeholder) return placeholder;

  const value = normalizar(el.getAttribute("value"));
  if (value) return value;

  const idNorm = normalizar(id);
  if (idNorm) return idNorm;

  return "";
}

function extraerAtajosEnContenedor(contenedor, atajos) {
  let grupo = [];
  const cerrarGrupo = () => {
    if (grupo.length > 0) {
      atajos.add(grupo.join(" "));
      grupo = [];
    }
  };

  for (const hijo of contenedor.childNodes) {
    if (hijo.nodeType === 8) continue;
    if (hijo.nodeType === 3) {
      if (!/^[\s+\u00a0]*$/.test(hijo.nodeValue ?? "")) cerrarGrupo();
      continue;
    }
    if (hijo.nodeType === 1) {
      const tag = hijo.tagName.toLowerCase();
      if (tag === "script" || tag === "style") {
        cerrarGrupo();
        continue;
      }
      if (tag === "kbd" && !hijo.querySelector("kbd")) {
        const t = normalizar(hijo.textContent);
        if (t) grupo.push(t);
        else cerrarGrupo();
      } else {
        cerrarGrupo();
      }
    }
  }
  cerrarGrupo();
}

function analizar(html, ruta = "/") {
  const dom = new JSDOM(String(html ?? ""));
  const doc = dom.window.document;

  const segmentos = [];
  const atributos = [];
  let corrido = "";

  const titleEl = doc.querySelector("head > title") ?? doc.querySelector("title");
  if (titleEl && (!doc.body || !doc.body.contains(titleEl))) {
    const t = normalizar(titleEl.textContent);
    if (t) segmentos.push(t);
  }

  if (doc.body) {
    const res = recogerSegmentos(doc.body);
    segmentos.push(...res.segmentos);
    atributos.push(...res.atributos);
    corrido = res.corrido;
  }

  const enlaces = new Set();
  const controles = new Set();
  const atajos = new Set();

  function procesarRaiz(raiz) {
    if (!raiz) return;
    extraerAtajosEnContenedor(raiz, atajos);
    for (const el of raiz.querySelectorAll("*")) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style") continue;

      if (tag === "a" && el.hasAttribute("href")) {
        const res = resolverEnlace(el.getAttribute("href"), ruta);
        if (res) enlaces.add(res);
      }

      const tipo = tipoControl(el);
      if (tipo) {
        const nombre = nombreControl(el, raiz, tipo);
        if (nombre) controles.add(`${tipo}:${nombre}`);
      }

      if (el.hasAttribute("aria-keyshortcuts")) {
        const ks = normalizar(el.getAttribute("aria-keyshortcuts"));
        if (ks) atajos.add(ks);
      }

      extraerAtajosEnContenedor(el, atajos);

      if (tag === "template" && el.content) {
        procesarRaiz(el.content);
      }
    }
  }

  procesarRaiz(doc.body ?? doc);

  return {
    textos: [...new Set([...segmentos, ...atributos])].sort(),
    enlaces: [...enlaces].sort(),
    controles: [...controles].sort(),
    atajos: [...atajos].sort(),
    plano: segmentos.join(" "),
    corrido,
    atributos,
  };
}

export function extraer(html, ruta = "/") {
  const { textos, enlaces, controles, atajos } = analizar(html, ruta);
  return { textos, enlaces, controles, atajos };
}

function compilarPatrones(lista) {
  return (lista ?? []).map((p) =>
    p instanceof RegExp ? new RegExp(p.source, p.flags.replace(/[gy]/g, "")) : new RegExp(p),
  );
}

function coincideAlguno(valor, patrones) {
  return patrones.some((re) => re.test(valor));
}

export function faltantes(base, html, ruta = "/", ignorar = {}, documentosTrasladados = []) {
  const nueva = analizar(html, ruta);
  // Las secciones movidas cuentan solo si su nuevo destino se genera y conserva esos datos.
  for (const doc of documentosTrasladados) {
    const parte = analizar(doc.html, doc.ruta);
    for (const clave of ["enlaces", "controles", "atajos", "atributos"]) nueva[clave].push(...parte[clave]);
    nueva.plano += "\n" + parte.plano;
    nueva.corrido += "\n" + parte.corrido;
  }
  const enlacesSet = new Set(nueva.enlaces);
  const controlesSet = new Set(nueva.controles);
  const atajosSet = new Set(nueva.atajos);
  const igTextos = compilarPatrones(ignorar?.textos);
  const igEnlaces = compilarPatrones(ignorar?.enlaces);
  // Un retiro acordado solo aplica al tipo, valor literal y URL registrados.
  const retiros = Array.isArray(ignorar?.retiros) ? ignorar.retiros : [];
  const retirado = (tipo, valor) => retiros.some((r) =>
    r?.ruta === ruta && r.tipo === tipo && r.valor === valor && typeof r.motivo === "string" && r.motivo.trim());

  const textos = [];
  for (const t of base?.textos ?? []) {
    if (retirado("texto", t) || coincideAlguno(t, igTextos)) continue;
    if (nueva.plano.includes(t) || nueva.corrido.includes(t)) continue;
    if (nueva.atributos.some((a) => a.includes(t))) continue;
    if (nueva.atajos.includes(t)) continue;
    textos.push(t);
  }

  const enlaces = [];
  for (const e of base?.enlaces ?? []) {
    if (retirado("enlace", e) || coincideAlguno(e, igEnlaces)) continue;
    if (!enlacesSet.has(e)) enlaces.push(e);
  }

  const controles = [];
  for (const c of base?.controles ?? []) {
    if (!retirado("control", c) && !controlesSet.has(c)) controles.push(c);
  }

  const atajos = [];
  for (const a of base?.atajos ?? []) {
    if (!atajosSet.has(a)) atajos.push(a);
  }

  return { textos, enlaces, controles, atajos };
}

function resolverDentro(baseDir, relPath) {
  const baseAbs = resolve(baseDir);
  const targetAbs = resolve(baseAbs, relPath);
  const rel = relative(baseAbs, targetAbs);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Ruta fuera de la carpeta permitida: ${relPath}`);
  }
  return targetAbs;
}

function leerHtmlDeDist({ dist, vivas }) {
  if (!dist || !existsSync(dist) || !statSync(dist).isDirectory()) {
    throw new Error(`No existe la carpeta dist: ${dist}`);
  }

  const htmlPorRuta = new Map();

  function recorrer(dir, segs = []) {
    const entradas = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entradas) {
      if (ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
      if (ent.isDirectory()) {
        if (CARPETAS_OMITIDAS.has(ent.name)) continue;
        recorrer(join(dir, ent.name), [...segs, ent.name]);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".html")) {
        const ruta = rutaDe([...segs, ent.name].join("/"));
        htmlPorRuta.set(ruta, readFileSync(join(dir, ent.name), "utf8"));
      }
    }
  }

  recorrer(dist);

  if (vivas) {
    if (!existsSync(vivas) || !statSync(vivas).isDirectory()) {
      throw new Error(`No existe la carpeta de vivas: ${vivas}`);
    }
    const rutaManifiesto = join(vivas, "rutas.json");
    if (!existsSync(rutaManifiesto)) {
      throw new Error(`Falta rutas.json en ${vivas}`);
    }
    const manifiesto = JSON.parse(readFileSync(rutaManifiesto, "utf8"));
    for (const [archivo, ruta] of Object.entries(manifiesto)) {
      const absArchivo = resolverDentro(vivas, archivo);
      htmlPorRuta.set(ruta, readFileSync(absArchivo, "utf8"));
    }
  }

  return htmlPorRuta;
}

export function snapshot({ dist, vivas } = {}) {
  const htmlPorRuta = leerHtmlDeDist({ dist, vivas });
  const rutas = {};
  for (const ruta of [...htmlPorRuta.keys()].sort()) {
    rutas[ruta] = extraer(htmlPorRuta.get(ruta), ruta);
  }
  return { version: 1, rutas };
}

export function comparar({ base, dist, vivas, ignorar } = {}) {
  if (!base || typeof base !== "object" || typeof base.rutas !== "object") {
    throw new Error("Base inválida para comparar");
  }
  const htmlPorRuta = leerHtmlDeDist({ dist, vivas });
  // Las capturas «vivas» documentan controles dinámicos de la ruta base. Los traslados
  // prueban el destino del build actual, no lo que mostraba esa ruta en una captura.
  const htmlDestinos = vivas && ignorar?.traslados ? leerHtmlDeDist({ dist }) : htmlPorRuta;
  const igTextos = compilarPatrones(ignorar?.textos);
  const igEnlaces = compilarPatrones(ignorar?.enlaces);

  const rutas = {};
  let total = 0;

  for (const ruta of Object.keys(base.rutas).sort()) {
    const baseRuta = base.rutas[ruta];
    if (!htmlPorRuta.has(ruta)) {
      const f = {
        rutaFaltante: true,
        textos: (baseRuta?.textos ?? []).filter((t) => !coincideAlguno(t, igTextos)),
        enlaces: (baseRuta?.enlaces ?? []).filter((e) => !coincideAlguno(e, igEnlaces)),
        controles: [...(baseRuta?.controles ?? [])],
        atajos: [...(baseRuta?.atajos ?? [])],
      };
      const n = f.textos.length + f.enlaces.length + f.controles.length + f.atajos.length;
      // Aunque no tuviera nada que extraer, que falte la página ya es una pérdida.
      rutas[ruta] = f;
      total += Math.max(n, 1);
      continue;
    }

    const destinos = ignorar?.traslados?.[ruta];
    const movidos = Array.isArray(destinos) ? destinos.filter((destino) => htmlDestinos.has(destino))
      .map((destino) => ({ ruta: destino, html: htmlDestinos.get(destino) })) : [];
    const f = faltantes(baseRuta, htmlPorRuta.get(ruta), ruta, ignorar, movidos);
    const n = f.textos.length + f.enlaces.length + f.controles.length + f.atajos.length;
    if (n > 0) {
      rutas[ruta] = f;
      total += n;
    }
  }

  return { total, rutas };
}

export function resumen(resultado, archivoDetalle) {
  const total = resultado?.total ?? 0;
  if (total === 0) return "0 faltantes";

  const entradas = Object.entries(resultado?.rutas ?? {});
  const lineas = [`${total} faltantes`];
  const maxRutas = 11;
  const mostradas = entradas.length > maxRutas + 1 ? entradas.slice(0, maxRutas) : entradas;

  for (const [ruta, f] of mostradas) {
    const n =
      (f.textos?.length ?? 0) +
      (f.enlaces?.length ?? 0) +
      (f.controles?.length ?? 0) +
      (f.atajos?.length ?? 0);
    lineas.push(`  ${ruta}: ${f.rutaFaltante ? Math.max(n, 1) : n}${f.rutaFaltante ? " (ruta faltante)" : ""}`);
  }

  if (entradas.length > mostradas.length) {
    lineas.push(`  y ${entradas.length - mostradas.length} rutas más`);
  }

  if (archivoDetalle) {
    lineas.push(`Detalle: ${archivoDetalle}`);
  }

  return lineas.join("\n");
}

function parseArgs(argv) {
  const [orden, ...resto] = argv;
  const opts = {};
  for (let i = 0; i < resto.length; i++) {
    const arg = resto[i];
    if (!arg.startsWith("--")) throw new Error(`Argumento inesperado: ${arg}`);
    const clave = arg.slice(2);
    if (!["dist", "base", "vivas", "ignorar", "detalle"].includes(clave)) {
      throw new Error(`Opción desconocida: ${arg}`);
    }
    if (i + 1 >= resto.length) throw new Error(`Falta valor para ${arg}`);
    opts[clave] = resto[++i];
  }
  return { orden, opts };
}

function ejecutarCli() {
  const defaultBase = join("tools", "no-perdida", "local", "base.json");
  const defaultIgnorar = join("tools", "no-perdida", "ignorar.json");
  const defaultDetalle = join("tools", "no-perdida", "salida", "detalle.json");

  let orden;
  let opts;
  try {
    ({ orden, opts } = parseArgs(process.argv.slice(2)));
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }

  if (orden !== "snapshot" && orden !== "comparar") {
    console.error("Uso: node tools/no-perdida.mjs <snapshot|comparar> [opciones]");
    process.exit(2);
  }

  const dist = opts.dist ?? "dist";
  const basePath = opts.base ?? defaultBase;
  const vivas = opts.vivas;

  if (orden === "snapshot") {
    try {
      const resultado = snapshot({ dist, vivas });
      mkdirSync(dirname(resolve(basePath)), { recursive: true });
      writeFileSync(basePath, JSON.stringify(resultado, null, 2) + "\n", "utf8");
      console.log(`Base guardada en ${basePath} (${Object.keys(resultado.rutas).length} rutas)`);
      process.exit(0);
    } catch (err) {
      console.error(err.message);
      process.exit(2);
    }
  }

  const detalleArg = opts.detalle ?? defaultDetalle;
  const ignorarExplicit = Object.hasOwn(opts, "ignorar");
  const ignorarPath = opts.ignorar ?? defaultIgnorar;

  try {
    if (!existsSync(basePath) || !statSync(basePath).isFile()) {
      throw new Error(`No existe el archivo base: ${basePath}`);
    }
    const base = JSON.parse(readFileSync(basePath, "utf8"));

    let ignorar = { textos: [], enlaces: [] };
    if (existsSync(ignorarPath)) {
      ignorar = JSON.parse(readFileSync(ignorarPath, "utf8"));
    } else if (ignorarExplicit) {
      throw new Error(`No existe el archivo ignorar: ${ignorarPath}`);
    }

    const resultado = comparar({ base, dist, vivas, ignorar });
    mkdirSync(dirname(resolve(detalleArg)), { recursive: true });
    writeFileSync(detalleArg, JSON.stringify(resultado, null, 2) + "\n", "utf8");
    console.log(resumen(resultado, detalleArg));
    process.exit(resultado.total === 0 ? 0 : 1);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
}

const esPrincipal = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (esPrincipal) {
  ejecutarCli();
}
