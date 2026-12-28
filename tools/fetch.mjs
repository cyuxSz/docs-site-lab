#!/usr/bin/env node
// Paso 1 del build: trae de cada repo de projects.json solo openwiki/ y docs/arch/ y los deja en .content/
// listos para Astro:
//   .content/docs/<id>/<ruta>.md   páginas con enlaces reescritos y metadatos de git en el frontmatter
//   .content/data/<id>.json        resumen del proyecto, grafo ROS (si hay) y grafo de enlaces entre páginas
//   .content/arch/<id>/*.html      diagramas de Archify (tools/postbuild.mjs los copia a dist/<id>/arch/)
//   .content/img/<id>/<nombre>     imágenes de la wiki (tools/postbuild.mjs las copia a dist/<id>/img/)
//   .content/projects.json         portada: proyectos, estado y avisos
// No llama a ningún LLM. Para repos privados necesita DOCS_GITHUB_TOKEN con permiso de lectura de contenido.
// DOCS_STRICT=1 (CI) termina con error si algún proyecto falla, salvo repos privados cuando no hay token.
// DOCS_DESPLIEGA=1 (deploy-cloudflare.yml) no admite esa excepción: lo construido se va a publicar.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { walk, leerBytesDentro, leerDentro } from "./archivos.mjs";
import { leerEstado } from "./auditoria.mjs";
import { bloquesSinIdea } from "./bloques-md.mjs";
import { idsAPodar, mismosDatosPublicos, quitarEntrada } from "./cache-contenido.mjs";
import { citasDe, extraerLineas } from "./citas.mjs";
import { codigoSalida } from "./salida.mjs";
import { clasificarError, limpiarControl } from "./estado.mjs";
import { splitFrontmatter } from "./frontmatter.mjs";
import { marcarGlosario, parseGlosario } from "./glosario.mjs";
import { historial } from "./historial.mjs";
import { NOMBRE_PUBLICO, TOPE_IMAGEN, contenidoValido, nombrePublico, resolverImagen } from "./imagenes-sitio.mjs";
import { neutralizeHtml, statusBadges } from "./neutralizar.mjs";
import { esProyectoValido } from "./proyecto-valido.mjs";
import { normalizarRamasCodigo } from "./ramas-codigo.mjs";
import { cargarProyectos } from "./registro-proyectos.mjs";
import { leerRegistro, lineasDeBytes, revisarPagina } from "./revision-citas.mjs";
import { pageRoute, parseRutas, parseTutorial } from "./rutas.mjs";
import { corregirH1, tituloPagina } from "./titulos.mjs";

const LEIDO_DESDE = new Date().toISOString(); // antes de leer ningún repo: lo publicado puede ser así de antiguo
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, ".content");
const WORK = join(ROOT, ".build");
const TOKEN = process.env.DOCS_GITHUB_TOKEN || "";
const STRICT = process.env.DOCS_STRICT === "1";
const DESPLIEGA = process.env.DOCS_DESPLIEGA === "1";
const SOLO = process.env.DOCS_SOLO_PROYECTO || "";
const LOCAL = Object.fromEntries((process.env.DOCS_LOCAL_REPOS || "").split(",").filter(Boolean).map((p) => p.split("=")));

// Los registros de GitHub Actions de este repo los lee cualquiera. Ahí no sale nada que venga de los repos (rutas de páginas,
// textos, errores de git o de JSON) ni la id de un proyecto que no esté en projects.json: esos avisos solo se cuentan.
// Con DOCS_LOCAL_REPOS es un build a mano o una prueba y se ve todo.
const REGISTRO_PUBLICO = process.env.GITHUB_ACTIONS === "true" && !process.env.DOCS_LOCAL_REPOS;
const nombreDe = ({ id }) => (!REGISTRO_PUBLICO || estaticos.some((p) => p?.id === id) ? id : `proyecto ${projects.findIndex((p) => p.id === id) + 1} de D1`);
let sinDetallar = 0;
function detalle(escribir) {
  if (REGISTRO_PUBLICO) sinDetallar++;
  else escribir();
}

const toPosix = (p) => p.split(sep).join(posix.sep);
const hideToken = (s) => (TOKEN ? s.split(TOKEN).join("***") : s);

// git con stderr capturado y sin pedir usuario/contraseña; el error nunca incluye el token.
function git(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
  } catch (err) {
    throw new Error(hideToken(String(err.stderr || "").trim() || err.message));
  }
}

// Los tokens fine-grained traen su fecha de caducidad en un header; avisa si faltan 14 días o menos.
async function tokenAlert() {
  if (!TOKEN) return null;
  try {
    const res = await fetch("https://api.github.com/rate_limit", { headers: { Authorization: `Bearer ${TOKEN}`, "User-Agent": "docs-site-lab" } });
    if (res.status === 401) return { level: "error", text: "DOCS_GITHUB_TOKEN ya no es válido (caducó o se revocó). Genera otro y actualiza el secret en GitHub." };
    const raw = res.headers.get("github-authentication-token-expiration");
    if (!raw) return null;
    const expires = new Date(raw.replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, "$1T$2$3:$4"));
    const days = Math.floor((expires - Date.now()) / 864e5);
    if (Number.isNaN(days) || days > 14) return null;
    const when = expires.toLocaleDateString("es-MX", { dateStyle: "medium" });
    return { level: days < 0 ? "error" : "warn", text: days < 0 ? `DOCS_GITHUB_TOKEN caducó el ${when}.` : `DOCS_GITHUB_TOKEN caduca el ${when} (en ${days} día(s)). Renuévalo y actualiza el secret en GitHub.` };
  } catch {
    return null;
  }
}

// URL de clon (con token si hay) o la ruta local de DOCS_LOCAL_REPOS; la usan el clon y la consulta del HEAD remoto.
const urlDe = (project) => LOCAL[project.id] || `https://${TOKEN ? `x-access-token:${TOKEN}@` : ""}github.com/${project.repo}.git`;

// HEAD remoto de la rama del proyecto (sha) o null si ls-remote falla o no encuentra la rama. Sin imprimir el token.
function headRemoto(project) {
  try {
    const linea = git(["ls-remote", urlDe(project), `refs/heads/${project.branch}`]).split(/\r?\n/)[0] || "";
    const sha = linea.split(/\s+/)[0];
    return /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
  } catch (err) {
    const motivo = REGISTRO_PUBLICO ? "" : ` (${hideToken(err instanceof Error ? err.message : String(err)).split(/\r?\n/)[0].slice(0, 160)})`;
    console.warn(`⚠ ${nombreDe(project)}: ls-remote falló${motivo}; se reconstruye`);
    return null;
  }
}

// Trae solo openwiki/ y docs/arch/ con el historial de commits (sin blobs viejos) para fechar cada página.
function fetchRepo(project) {
  if (LOCAL[project.id]) return LOCAL[project.id];
  const dest = join(WORK, project.id);
  git(["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--branch", project.branch, urlDe(project), dest]);
  git(["-C", dest, "sparse-checkout", "set", "--no-cone", "/openwiki/", "/docs/arch/"]);
  git(["-C", dest, "checkout", "--quiet", project.branch]);
  return dest;
}

function lastChange(dir, path) {
  try {
    const out = git(["-C", dir, "log", "-1", "--format=%cI|%H|%an", "--", path]);
    if (!out) return {};
    const [date, commit, ...author] = out.split("|");
    return { date, commit, author: author.join("|") };
  } catch {
    return {};
  }
}

// Vista previa de citas: lee cada archivo citado una sola vez con `git show <sha>:<ruta>` (en el clon parcial baja el
// blob bajo demanda) y guarda solo las líneas citadas. Un archivo que no se puede leer deja su cita sin vista previa.
const MAX_BYTES = 512 * 1024;
const MAX_CITAS = 500;
function leerCitas(dir, sha, citas) {
  const porArchivo = new Map();
  const unicas = [...new Map(citas.map((c) => [c.key, c])).values()];
  for (const c of unicas.slice(0, MAX_CITAS)) porArchivo.set(c.file, [...(porArchivo.get(c.file) ?? []), c]);
  const out = {};
  for (const [file, lista] of porArchivo) {
    try {
      const texto = execFileSync("git", ["-C", dir, "show", `${sha}:${file}`], {
        encoding: "utf8",
        maxBuffer: MAX_BYTES,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
      for (const c of lista) {
        const r = extraerLineas(texto, c.start, c.end);
        if (r) out[c.key] = r;
      }
    } catch {
      // Archivo ausente, binario o más grande que el tope: la cita queda como enlace normal.
    }
  }
  return out;
}

// Lector de los archivos citados para tools/revision-citas.mjs: líneas, null si el archivo ya no está en el commit o
// undefined si no se pudo leer (enlace simbólico, binario, muy grande o git falló). Cada archivo se lee una vez.
const MAX_BYTES_CITADO = 4 * 1024 * 1024;
function lectorCitado(dir, sha) {
  const bruto = (args, maxBuffer) => execFileSync("git", ["-C", dir, ...args], { maxBuffer, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  let modos = null;
  try {
    const arbol = bruto(["ls-tree", "-r", "-z", "--full-tree", sha], 256 * 1024 * 1024).toString("utf8");
    modos = new Map(arbol.split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, 6)]));
  } catch {
    // Sin la lista de archivos no se sabe cuáles existen: ninguna cita se puede comprobar.
  }
  const leidos = new Map();
  return (ruta) => {
    if (!modos) return undefined;
    if (!modos.has(ruta)) return null;
    if (!leidos.has(ruta)) {
      let lineas;
      try {
        if (modos.get(ruta).startsWith("100")) lineas = lineasDeBytes(bruto(["cat-file", "blob", `${sha}:${ruta}`], MAX_BYTES_CITADO)) ?? undefined;
      } catch {}
      leidos.set(ruta, lineas);
    }
    return leidos.get(ruta);
  };
}

// Texto literal en markdown: escapa la puntuación ASCII que marked podría interpretar (énfasis, código, HTML, enlaces).
const escaparMarkdown = (s) => s.replace(/[\\`*_{}\[\]()#+\-.!|~<>&"']/g, "\\$&");

// Enlaces de la wiki: .md -> ruta del portal; código -> GitHub en el commit construido. Las imágenes relativas
// (`![alt](ruta)`) las resuelve `imagen`: devuelve la URL pública o null, y entonces queda el marcador
// `*[imagen: alt]*` con el alt escapado (o nada si no hay alt). Un enlace a una página de hardware del proyecto
// (/<id>/electronica/?p=placa) ya es una ruta del portal y se queda igual.
function rewriteLinks(body, id, rel, repoUrl, sha, links, imagen, disciplinas) {
  return body.replace(/(!\[([^\]]*))?\]\((?!https?:|mailto:|#)([^)\s]+?)(#[^)\s]*)?\)/g, (all, img, alt, target, anchor = "") => {
    if (img !== undefined) {
      const url = imagen(target, alt);
      if (url) return `![${alt}](${url})`;
      const texto = alt.trim();
      return texto ? `*\\[imagen: ${escaparMarkdown(texto)}\\]*` : "";
    }
    if (disciplinas.some((d) => target.startsWith(`/${id}/${d}/?`) || target === `/${id}/${d}/`)) return all;
    const abs = posix.normalize(posix.join(posix.dirname(`openwiki/${rel}`), target));
    if (abs.startsWith("..")) return all;
    if (abs.startsWith("openwiki/") && (abs.endsWith(".md") || abs.endsWith("/"))) {
      const to = abs.slice("openwiki/".length).replace(/\/$/, "/index.md");
      links.add(to);
      return `](${pageRoute(id, to)}${anchor})`;
    }
    return `](${repoUrl}/blob/${sha}/${abs}${anchor})`;
  });
}

// editoresDocs es solo para CI (quién puede disparar): no llega a .content ni al sitio.
// ramasCodigo inválido se descarta para que no llegue a .content ni rompa la comparación de caché.
const publico = ({ editoresDocs, ...resto }) => {
  if (resto.ramasCodigo === undefined) return resto;
  const { ramas } = normalizarRamasCodigo(resto.ramasCodigo);
  if (ramas) return { ...resto, ramasCodigo: ramas };
  const { ramasCodigo: _ign, ...sinRamas } = resto;
  return sinRamas;
};

// Solo alternativas: un layout por filtro y dos vistas generales, con recorridos
// recursivos y enlaces derivados productor × consumidor por canal.
const ROS_ALTERNATIVO = Object.freeze({
  bytes: 256 * 1024, // del grafo serializado, que es lo que se publica y lo que queda en la caché
  bytesArchivo: 1024 * 1024, // tope de lectura: el archivo del repo puede venir con sangría
  nodos: 256,
  aristas: 768,
  configuraciones: 12,
  trabajoLayouts: 500_000,
  paresPorCanal: 512,
  paresTotales: 2_048,
  profundidad: 16,
});

// Misma medida al bajar el grafo y al leerlo de la caché. Llamar después de presupuestoRosAlternativo, que acota la profundidad.
const cabeRosAlternativo = (g) => Buffer.byteLength(JSON.stringify(g)) <= ROS_ALTERNATIVO.bytes;

function presupuestoRosAlternativo(g) {
  const limite = ROS_ALTERNATIVO;
  if (g.nodes.length > limite.nodos || g.edges.length > limite.aristas ||
    g.configs.length > limite.configuraciones ||
    (g.configs.length + 2) * g.nodes.length ** 2 > limite.trabajoLayouts) return false;

  const duenos = new Set();
  const canales = new Map();
  for (const n of g.nodes) {
    if (n.category === "ros2_node" || n.category === "hardware") duenos.add(n.id);
    else canales.set(n.id, [0, 0]);
  }
  for (const { source, target } of g.edges) {
    // Se cuentan también aristas paralelas y plan: ambas se expanden en el build.
    if (duenos.has(source) && canales.has(target)) canales.get(target)[0]++;
    if (canales.has(source) && duenos.has(target)) canales.get(source)[1]++;
  }
  let total = 0;
  for (const [entradas, salidas] of canales.values()) {
    const pares = entradas * salidas;
    total += pares;
    if (pares > limite.paresPorCanal || total > limite.paresTotales) return false;
  }

  // JSON.parse admite extras anidados que después se copian al serializar.
  const profundidadValida = (v, restante) =>
    v === null || typeof v !== "object" ||
    (restante > 0 && Object.values(v).every((hijo) => profundidadValida(hijo, restante - 1)));
  return profundidadValida(g, limite.profundidad);
}

// Contrato estructural de las tablas y del grafo interactivo; no impone referencias entre artefactos.
function grafoRosValido(g) {
  const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const texto = (v) => typeof v === "string";
  const booleano = (v) => typeof v === "boolean";
  const clave = (v) => texto(v) && v.trim() !== "";
  const lista = (v, valida) => Array.isArray(v) && v.every(valida);
  const textos = (v) => lista(v, texto);
  const opcional = (v, valida) => v === undefined || valida(v);
  const nullable = (v, valida) => v === null || valida(v);
  const categorias = new Set(["ros2_node", "ros2_topic", "ros2_service", "ros2_action", "hardware"]);
  const nodo = (n) => objeto(n) && clave(n.id) && texto(n.label) && categorias.has(n.category) &&
    textos(n.configs) && opcional(n.plan, booleano) && opcional(n.launches, textos) && opcional(n.types, textos) &&
    [n.package, n.layer, n.status, n.file, n.ros_name].every((v) => opcional(v, texto)) &&
    opcional(n.line, (v) => nullable(v, Number.isFinite));
  const arista = (e) => objeto(e) && clave(e.source) && clave(e.target) && clave(e.kind) &&
    opcional(e.label, (v) => nullable(v, texto)) && opcional(e.file, texto) &&
    opcional(e.line, (v) => nullable(v, Number.isFinite));
  // Las vistas agregadas y los espacios de posiciones del layout no son ids de configuración.
  const idConfig = (id) => clave(id) && id !== "all" && id !== "old" &&
    !/^(?:capas|plan|seccion):/.test(id) && !Object.hasOwn(Object.prototype, id);
  const config = (c) => objeto(c) && idConfig(c.id) && texto(c.label) && clave(c.launch) &&
    opcional(c.legado, booleano);
  const idsUnicos = (items) => new Set(items.map((item) => item.id)).size === items.length;
  const launch = (l) => objeto(l) && clave(l.path) && nullable(l.config, clave) && textos(l.nodes) &&
    lista(l.broken, (b) => objeto(b) && clave(b.node) && Number.isFinite(b.line));
  // Graphology exige claves de nodo únicas incluso en un multigrafo.
  return objeto(g) && lista(g.nodes, nodo) && idsUnicos(g.nodes) &&
    lista(g.edges, arista) &&
    lista(g.configs, config) && idsUnicos(g.configs) && lista(g.launches, launch);
}

function leerGrafosPorRama(dir, wikiRoot, project) {
  const rosPorRama = {};
  if (!project.ramasCodigo) return rosPorRama;
  for (const rama of project.ramasCodigo) {
    if (rama.principal) continue;
    const bytes = leerBytesDentro(dir, join(wikiRoot, ".graph", rama.archivo), ROS_ALTERNATIVO.bytesArchivo);
    if (bytes === null) {
      detalle(() => console.warn(`⚠ ${project.id}: falta openwiki/.graph/${rama.archivo} para la rama ${rama.id} o no es un archivo legible de hasta ${ROS_ALTERNATIVO.bytesArchivo / 1024} KiB`));
      continue;
    }
    let g = null;
    try {
      g = JSON.parse(bytes.toString("utf8"));
    } catch {
      g = null;
    }
    if (!grafoRosValido(g)) {
      detalle(() => console.warn(`⚠ ${project.id}: openwiki/.graph/${rama.archivo} inválido (no es un grafo ROS válido)`));
      continue;
    }
    if (!presupuestoRosAlternativo(g)) {
      detalle(() => console.warn(`⚠ ${project.id}: openwiki/.graph/${rama.archivo} excede el presupuesto de un grafo ROS alternativo`));
      continue;
    }
    if (!cabeRosAlternativo(g)) {
      detalle(() => console.warn(`⚠ ${project.id}: openwiki/.graph/${rama.archivo} pasa de ${ROS_ALTERNATIVO.bytes / 1024} KiB una vez serializado`));
      continue;
    }
    rosPorRama[rama.id] = g;
  }
  return rosPorRama;
}

function buildProject(project) {
  if (project.ramasCodigo !== undefined) {
    const { avisos } = normalizarRamasCodigo(project.ramasCodigo);
    for (const a of avisos) detalle(() => console.warn(`⚠ ${project.id}: ${limpiarControl(a)}`));
  }
  project = publico(project);
  if (!project.repo) {
    const summary = {
      ...project,
      repoUrl: "",
      sha: "",
      soloHardware: true,
      pages: 0,
      claims: 0,
      diagrams: 0,
      rosNodes: 0,
      updated: null,
    };
    mkdirSync(join(OUT, "data"), { recursive: true });
    writeFileSync(
      join(OUT, "data", `${project.id}.json`),
      JSON.stringify({ ...summary, lastUpdate: null, pageList: [], diagramList: [], imagenes: [], links: [], ros: null, citas: {} }, null, 1),
    );
    return summary;
  }
  const dir = fetchRepo(project);
  const sha = git(["-C", dir, "rev-parse", "HEAD"]);
  const repoUrl = `https://github.com/${project.repo}`;
  const wikiRoot = join(dir, "openwiki");

  // Toda lectura del checkout pasa por leerDentro(dir, ...): ignora symlinks y rutas que se salgan del clon.
  const claimsTxt = leerDentro(dir, join(wikiRoot, ".claims", "claims.json"));
  const registro = leerRegistro(claimsTxt);
  const claims = registro ?? [];
  if (!registro) console.warn(`⚠ ${nombreDe(project)}: ${claimsTxt === null ? "falta openwiki/.claims/claims.json" : "openwiki/.claims/claims.json no es válido"}: no se puede comprobar si cambió el código citado`);
  const leerCitado = lectorCitado(dir, sha);
  const claimsByPage = {};
  for (const c of claims) claimsByPage[c.page] = (claimsByPage[c.page] || 0) + 1;

  const glosarioTxt = leerDentro(dir, join(wikiRoot, "glosario.md"));
  const glosario = glosarioTxt !== null ? parseGlosario(splitFrontmatter(glosarioTxt).body) : [];
  const pages = [];
  const edges = [];
  // Imágenes publicadas: ruta en el repo -> nombre público (una copia por archivo de origen).
  const imagenes = new Map();
  const imgDir = join(OUT, "img", project.id);
  const imagenDe = (rel) => (target, alt) => {
    const omitir = (motivo) => {
      detalle(() => console.warn(`⚠ ${project.id}: openwiki/${limpiarControl(rel)}: imagen omitida (${motivo}): ${limpiarControl(target).slice(0, 160)}`));
      return null;
    };
    const r = resolverImagen(rel, target);
    if (!r.ruta) return omitir(r.motivo);
    if (!imagenes.has(r.ruta)) {
      const bytes = leerBytesDentro(dir, join(dir, ...r.ruta.split("/")), TOPE_IMAGEN);
      if (bytes === null) return omitir("no existe, es un enlace o pasa de 10 MB");
      if (!contenidoValido(r.ext, bytes)) return omitir("el contenido no corresponde a la extensión");
      const nombre = nombrePublico(r.ruta);
      mkdirSync(imgDir, { recursive: true });
      writeFileSync(join(imgDir, nombre), bytes);
      imagenes.set(r.ruta, { nombre, kb: Math.round(bytes.length / 1024) });
    }
    if (!alt.trim()) detalle(() => console.warn(`⚠ ${project.id}: openwiki/${limpiarControl(rel)}: imagen sin texto alternativo: ${limpiarControl(target)}`));
    return `/${project.id}/img/${imagenes.get(r.ruta).nombre}`;
  };
  const citas = [];
  for (const file of walk(wikiRoot, dir)) {
    const rel = toPosix(relative(wikiRoot, file));
    if (rel.startsWith(".") || !rel.endsWith(".md")) continue;
    const contenido = leerDentro(dir, file);
    if (contenido === null) continue;
    const { fields, body } = splitFrontmatter(contenido);
    // Estado de auditoría: solo pasa un valor válido; uno inválido se avisa y la página se publica sin insignia.
    const auditoria = leerEstado(fields.estado);
    delete fields.estado;
    if (auditoria.estado) fields.estado = auditoria.estado;
    if (auditoria.aviso) detalle(() => console.warn(`⚠ ${project.id}: openwiki/${limpiarControl(rel)}: ${auditoria.aviso}`));
    // Las rutas y los tutoriales no se dividen en bloques; index.md y las páginas meta no se leen por bloques.
    const sinIdea = /^(index|INSTRUCTIONS|rutas)\.md$|^rutas\//.test(rel) ? 0 : bloquesSinIdea(body).length;
    if (sinIdea) detalle(() => console.warn(`⚠ ${project.id}: openwiki/${limpiarControl(rel)}: ${sinIdea} ${sinIdea === 1 ? "bloque" : "bloques"} sin idea (solo se verá el título)`));
    const links = new Set();
    const title = tituloPagina(fields, body, rel);
    const linked = rewriteLinks(statusBadges(neutralizeHtml(corregirH1(body, title, rel))), project.id, rel, repoUrl, sha, links, imagenDe(rel), Object.keys(project.disciplinas ?? {}));
    citas.push(...citasDe(linked, repoUrl, sha));
    // Tooltips del glosario (después de neutralizeHtml: el <abbr> lo genera el portal). El glosario no se marca a sí mismo.
    const text = rel === "glosario.md" ? linked : marcarGlosario(linked, glosario);
    const revision = revisarPagina({ md: contenido, pagina: `openwiki/${rel}`, registro, leer: leerCitado });
    if (revision.cambiadas.length) detalle(() => console.warn(`⚠ ${project.id}: openwiki/${limpiarControl(rel)}: ${revision.cambiadas.length} ${revision.cambiadas.length === 1 ? "cita cambió" : "citas cambiaron"}`));
    const { date, commit, author } = lastChange(dir, `openwiki/${rel}`);
    const page = {
      path: rel,
      route: pageRoute(project.id, rel),
      title,
      description: fields.description || "",
      type: fields.type || (rel === "INSTRUCTIONS.md" ? "meta" : rel.endsWith("index.md") ? "index" : "page"),
      owner: fields.owner || "",
      claims: claimsByPage[`openwiki/${rel}`] || 0,
      updated: date || null,
      author: author || null,
      commit: commit || null,
      historial: historial(dir, `openwiki/${rel}`, { repoUrl }),
      ...(auditoria.estado ? { estado: auditoria.estado } : {}),
      revision,
    };
    pages.push(page);
    for (const to of links) if (to !== rel) edges.push({ source: rel, target: to });
    // El frontmatter se vuelve a escribir con cada valor en JSON (YAML válido aunque el original traiga ": " sin comillas)
    // y se le agregan los datos del portal.
    const extra = { project: project.id, path: rel, title, type: page.type, claims: page.claims, updated: page.updated, author: page.author, source: `${repoUrl}/blob/${sha}/openwiki/${rel}` };
    const fm = Object.entries({ ...fields, ...extra }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
    const dest = join(OUT, "docs", project.id, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, `---\n${fm}\n---\n${text}`);
  }

  const diagrams = [];
  const archDir = join(dir, "docs", "arch");
  for (const file of walk(archDir, dir)) {
    const name = relative(archDir, file);
    if (name.includes(sep) || !name.endsWith(".html")) continue;
    const html = leerDentro(dir, file);
    if (html === null) continue;
    const title = ((html.match(/<title>([^<]*)<\/title>/) || [])[1] || name).replace(/\s*·\s*Diagrama$/, "");
    mkdirSync(join(OUT, "arch", project.id), { recursive: true });
    writeFileSync(join(OUT, "arch", project.id, name), html);
    diagrams.push({ file: `/${project.id}/arch/${name}`, title, kb: Math.round(html.length / 1024) });
  }

  if (!pages.length && !diagrams.length) {
    // Repo sin documentación en esta rama: lo dice en la portada y sugiere ramas docs/* sin mergear.
    let pending = [];
    try {
      pending = git(["-C", dir, "ls-remote", "--heads", "origin", "docs/*"]).split("\n").filter(Boolean).map((l) => l.split("refs/heads/")[1]);
    } catch {}
    return { ...project, empty: true, causa: "vacio", ramas: pending };
  }

  const rosTxt = leerDentro(dir, join(wikiRoot, ".graph", "ros.json"));
  const ros = rosTxt !== null ? JSON.parse(rosTxt) : null;
  const rosPorRama = leerGrafosPorRama(dir, wikiRoot, project);
  const lastTxt = leerDentro(dir, join(wikiRoot, ".last-update.json"));
  const lastUpdate = lastTxt !== null ? JSON.parse(lastTxt) : null;
  const known = new Set(pages.map((p) => p.path));
  // Rutas por rol: solo si la wiki trae rutas.md con pasos válidos; los pasos inválidos avisan y se ignoran.
  const rutasTxt = leerDentro(dir, join(wikiRoot, "rutas.md"));
  const { rutas, avisos } = rutasTxt !== null
    ? parseRutas(splitFrontmatter(rutasTxt).body, { project: project.id, pages: pages.map((p) => p.path) })
    : { rutas: [], avisos: [] };
  for (const a of avisos) detalle(() => console.warn(`⚠ ${project.id}: ${limpiarControl(a)}`));
  // Mini tutoriales: openwiki/rutas/<slug>.md (solo el primer nivel; leerDentro no sigue symlinks).
  const tutoriales = [];
  const rutasDir = join(wikiRoot, "rutas");
  const paths = pages.map((p) => p.path);
  for (const file of walk(rutasDir, dir)) {
    const rel = toPosix(relative(wikiRoot, file));
    if (!/^rutas\/[^/]+\.md$/.test(rel)) continue;
    const txt = leerDentro(dir, file);
    if (txt === null) continue;
    const { fields, body } = splitFrontmatter(txt);
    const r = parseTutorial(body, { project: project.id, pages: paths, from: rel, meta: fields, disciplinas: Object.keys(project.disciplinas ?? {}), roles: rutas.map((x) => x.id) });
    for (const a of r.avisos) detalle(() => console.warn(`⚠ ${project.id}: ${limpiarControl(a)}`));
    if (r.tutorial) tutoriales.push(r.tutorial);
  }
  tutoriales.sort((a, b) => a.id.localeCompare(b.id));
  const summary = {
    ...project,
    repoUrl,
    sha,
    pages: pages.length,
    claims: claims.length,
    citasRegistradas: registro !== null,
    diagrams: diagrams.length,
    rosNodes: ros ? ros.nodes.length : 0,
    updated: pages.map((p) => p.updated).filter(Boolean).sort().pop() || null,
  };
  mkdirSync(join(OUT, "data"), { recursive: true });
  writeFileSync(
    join(OUT, "data", `${project.id}.json`),
    JSON.stringify({ ...summary, lastUpdate, pageList: pages, diagramList: diagrams, imagenes: [...imagenes.values()].map((i) => ({ file: `/${project.id}/img/${i.nombre}`, kb: i.kb })), links: edges.filter((e) => known.has(e.target)), ros, ...(Object.keys(rosPorRama).length ? { rosPorRama } : {}), citas: leerCitas(dir, sha, citas), ...(rutas.length ? { rutas } : {}), ...(tutoriales.length ? { tutoriales } : {}) }, null, 1),
  );
  return summary;
}

const estaticos = JSON.parse(readFileSync(join(ROOT, "projects.json"), "utf8"));
let projects;
try {
  projects = cargarProyectos(ROOT, estaticos, { avisar: (m) => console.warn(m), estricto: STRICT });
} catch (err) {
  console.error(`✗ ${err instanceof Error ? err.message : String(err)} Sin el registro de D1 se podarían sus proyectos: no se sigue.`);
  process.exit(1);
}
if (SOLO && !esProyectoValido(SOLO, projects)) {
  console.error("DOCS_SOLO_PROYECTO no es un proyecto válido de projects.json.");
  process.exit(1);
}

// Con DOCS_SOLO_PROYECTO se parte del .content/ previo (el de la caché); sin él o sin previo, descarga completa.
let previo = null;
if (SOLO) {
  try {
    const txt = leerDentro(OUT, join(OUT, "projects.json"));
    const prev = txt !== null ? JSON.parse(txt) : null;
    if (Array.isArray(prev?.projects)) previo = prev.projects;
  } catch {}
}
if (!previo) rmSync(OUT, { recursive: true, force: true });
rmSync(WORK, { recursive: true, force: true });
mkdirSync(join(OUT, "docs"), { recursive: true });

// Conserva un proyecto de la caché solo si está íntegro (data, páginas, diagramas e imágenes en disco), sus datos públicos
// del registro son los mismos con los que se construyó y su sha sigue siendo el HEAD remoto de su rama; si no, devuelve
// null y se reconstruye (así .content/projects.json y data/<id>.json salen con los datos actuales).
const conservable = (p) => {
  if (!p.repo) return null;
  const e = previo?.find((x) => x && x.id === p.id);
  if (!e || e.error || !e.sha) return null;
  if (!mismosDatosPublicos(publico(p), e)) return null;
  try {
    const dataTxt = leerDentro(OUT, join(OUT, "data", `${p.id}.json`));
    if (dataTxt === null) return null;
    const data = JSON.parse(dataTxt);
    // Una caché de un despliegue anterior puede contener alternativas que el build ya no acepta.
    const alternativos = data.rosPorRama;
    if (alternativos !== undefined && (!alternativos || typeof alternativos !== "object" || Array.isArray(alternativos) ||
      !Object.values(alternativos).every((g) => grafoRosValido(g) && presupuestoRosAlternativo(g) && cabeRosAlternativo(g)))) return null;
    // No conservar manifiestos antiguos que lleven líneas adyacentes a la cita.
    if (Object.values(data.citas ?? {}).some((c) => c && ("contexto" in c || "desde" in c))) return null;
    // Ni las anteriores a la revisión de citas: la auditoría diría que el repositorio no tiene registro.
    if (typeof data.citasRegistradas !== "boolean") return null;
    if (!Array.isArray(data.pageList) || !Array.isArray(data.diagramList) || !Array.isArray(data.imagenes)) return null;
    for (const pg of data.pageList) if (typeof pg?.path !== "string" || !existsSync(join(OUT, "docs", p.id, pg.path))) return null;
    for (const d of data.diagramList) {
      const name = typeof d?.file === "string" ? d.file.split("/").pop() : "";
      if (!name || !existsSync(join(OUT, "arch", p.id, name))) return null;
    }
    for (const i of data.imagenes) {
      const name = typeof i?.file === "string" ? i.file.split("/").pop() : "";
      if (!NOMBRE_PUBLICO.test(name) || !existsSync(join(OUT, "img", p.id, name))) return null;
    }
  } catch {
    return null;
  }
  return headRemoto(p) === e.sha ? e : null;
};
const alerts = [await tokenAlert()].filter(Boolean);
const summary = [];
for (const p of projects) {
  const cache = SOLO && p.id !== SOLO ? conservable(p) : null;
  if (cache) {
    summary.push(cache);
    console.log(`↺ ${nombreDe(p)}: desde caché`);
    continue;
  }
  if (previo) {
    rmSync(join(OUT, "docs", p.id), { recursive: true, force: true });
    rmSync(join(OUT, "arch", p.id), { recursive: true, force: true });
    rmSync(join(OUT, "img", p.id), { recursive: true, force: true });
    rmSync(join(OUT, "data", `${p.id}.json`), { force: true });
  }
  try {
    const result = buildProject(p);
    summary.push(result);
    console.log(
      result.empty
        ? `○ ${nombreDe(p)}: sin openwiki/ ni docs/arch/ en ${REGISTRO_PUBLICO ? "su rama" : p.branch}`
        : result.soloHardware
          ? `✓ ${nombreDe(p)}: solo hardware`
          : `✓ ${nombreDe(p)}: ${result.pages} páginas, ${result.rosNodes} nodos ROS`,
    );
  } catch (err) {
    const causa = clasificarError(err, { token: Boolean(TOKEN) });
    const linea = hideToken(err instanceof Error ? err.message : String(err)).split(/\r?\n/).find((l) => l.trim()) ?? "";
    console.error(`✗ ${nombreDe(p)} (${causa})${REGISTRO_PUBLICO ? "" : `: ${limpiarControl(linea).slice(0, 240) || "error desconocido"}`}`);
    summary.push({ ...publico(p), error: true, auth: causa === "sin-token" || causa === "sin-acceso", causa });
  }
  if (sinDetallar) console.warn(`⚠ ${nombreDe(p)}: ${sinDetallar} ${sinDetallar === 1 ? "aviso" : "avisos"} sin detallar, porque este registro es público. Para verlos, construye en local.`);
  sinDetallar = 0;
}
// Poda: con caché previa, lo que haya en .content de un id que ya no está en el registro (papelera, baja o restos) no se
// publica. Solo docs/, arch/, img/ y data/; borra la entrada del directorio y nunca atraviesa un enlace.
function podar(vigentes) {
  for (const [sub, sufijo] of [["docs", ""], ["arch", ""], ["img", ""], ["data", ".json"]]) {
    const dir = join(OUT, sub);
    let nombres;
    try {
      const st = lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      nombres = readdirSync(dir);
    } catch {
      continue;
    }
    for (const nombre of idsAPodar(nombres, vigentes, sufijo)) {
      try {
        quitarEntrada(join(dir, nombre), { lstatSync, rmSync, unlinkSync, rmdirSync });
        console.log(`− ${REGISTRO_PUBLICO ? "un proyecto" : limpiarControl(nombre).slice(0, 80)}: fuera del registro, se quita de .content/${sub}/`);
      } catch (err) {
        // Sin podar se publicaría algo que ya no está en el registro: mejor fallar que desplegarlo.
        const cual = REGISTRO_PUBLICO ? "" : `${limpiarControl(nombre).slice(0, 80)}: ${limpiarControl(err instanceof Error ? err.message : String(err)).slice(0, 160)}`;
        console.error(`✗ no se pudo podar .content/${sub}/${cual}`);
        process.exit(1);
      }
    }
  }
}
if (previo) podar(projects.map((p) => p.id));
writeFileSync(join(OUT, "projects.json"), JSON.stringify({ builtAt: new Date().toISOString(), leidoDesde: LEIDO_DESDE, alerts, projects: summary }, null, 2));
rmSync(WORK, { recursive: true, force: true });

// Sin token, los repos privados fallan por autenticación: eso solo avisa (ver tools/salida.mjs).
const salida = codigoSalida(summary, { token: TOKEN, strict: STRICT, despliega: DESPLIEGA });
if (salida) {
  const blocking = summary.filter((p) => p.error && !(p.auth && !TOKEN));
  if (DESPLIEGA && !TOKEN && !blocking.length) console.error("Falta DOCS_GITHUB_TOKEN: publicar ahora quitaría las wikis privadas.");
  else console.error(blocking.length && STRICT ? `Modo estricto: ${blocking.length} proyecto(s) con error.` : "Todos los proyectos fallaron.");
  process.exit(salida);
}
