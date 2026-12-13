// G5 · portal falso para `lista`, `abrir` y `subir` con manifiesto, sobre el arnés de tests/fixtures/g4b-portal.mjs.
// Simula GET /api/hardware (índice y página), GET /api/archivos?proyecto&id (binario, con Content-Disposition como
// lib/archivos-core.mjs), POST /api/archivos y la acción `diagrama` de POST /api/hardware (que cambia el md de verdad,
// para poder encadenar abrir → subir → subir).
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { responder } from "./g4b-portal.mjs";

export const SLUG = "placa-control";
export const F0 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const S0 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const F1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const S1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const F2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
export const S2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
export const OPC = ["--proyecto", "uuv", "--disciplina", "electronica"];
export const DRAWIO = '<mxfile host="test"><diagram id="a" name="P">x</diagram></mxfile>\n';
export const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>\n';
export const CLAVES_MANIFIESTO = ["disciplina", "fuente", "pagina", "portal", "proyecto", "version"];

export const bloque = (fuente, svg, titulo = "Placa", editor = "drawio") =>
  "```diagrama\neditor: " + editor + "\nfuente: " + fuente + "\nsvg: " + svg + "\n" + (titulo ? `titulo: ${titulo}\n` : "") + "```\n";
export const MD0 = `# Placa\n\nTexto antes.\n\n${bloque(F0, S0)}\nTexto después.\n`;

export const disposicion = (nombre) => `attachment; filename="${nombre}"; filename*=UTF-8''${encodeURIComponent(nombre)}`;

// Estado mutable del portal: e.md, e.version, e.paginas, e.archivos (id → { nombre, datos, disposicion? }).
// Ganchos: alIndice(req), alPagina(req), alArchivo(req, res) y alPost(e, cuerpo, n) devuelven [status, cuerpo, cabeceras]
// para forzar una respuesta; alArchivo puede además responder a mano y devolver true.
export function montar(ctx, { md = MD0, version = 7, paginas, archivos, alIndice, alPagina, alArchivo, alPost } = {}) {
  const e = {
    md,
    version,
    paginas: paginas ?? [{ slug: SLUG, titulo: "Placa de control" }, { slug: "fuente-5v", titulo: "Fuente de 5 V" }],
    archivos: archivos ?? { [F0]: { nombre: "placa.drawio", datos: Buffer.from(DRAWIO) } },
  };
  let nPost = 0;
  const pagina = () => ({ slug: SLUG, titulo: "Placa", md: e.md, autor: "ana", actualizado: "2026-11-27T10:00:00.000Z", version: e.version });
  ctx.atender = (req, res) => {
    if (req.method === "GET" && req.path === "/api/hardware") {
      if (!req.query.has("pagina")) {
        const forzada = alIndice?.(req);
        if (forzada) return responder(res, ...forzada);
        return responder(res, 200, { yo: "ana", proyecto: req.query.get("proyecto"), disciplina: req.query.get("disciplina"), editable: true, paginas: e.paginas, actualizado: {} });
      }
      const forzada = alPagina?.(req);
      if (forzada) return responder(res, ...forzada);
      if (req.query.get("pagina") !== SLUG) return responder(res, 404, { error: "Página no encontrada" });
      return responder(res, 200, { yo: "ana", editable: true, pagina: pagina() });
    }
    if (req.method === "GET" && req.path === "/api/archivos") {
      const forzada = alArchivo?.(req, res);
      if (forzada === true) return;
      if (forzada) return responder(res, ...forzada);
      const a = e.archivos[req.query.get("id")];
      if (!a) return responder(res, 404, { error: "Archivo no encontrado" });
      const cabeceras = { "content-type": "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "no-store", "content-length": String(a.datos.length) };
      const cd = a.disposicion === undefined ? disposicion(a.nombre) : a.disposicion;
      if (cd !== null) cabeceras["content-disposition"] = cd;
      res.on("error", () => {}); // la CLI puede cortar la descarga (tope de tamaño)
      res.writeHead(200, cabeceras);
      return res.end(a.datos);
    }
    if (req.method === "POST" && req.path === "/api/archivos") {
      const nombre = req.query.get("nombre");
      e.archivos[req.query.get("id")] = { nombre, datos: req.body };
      return responder(res, 201, { id: req.query.get("id"), nombre, tipo: nombre.slice(nombre.lastIndexOf(".") + 1) });
    }
    if (req.method === "POST" && req.path === "/api/hardware") {
      nPost++;
      const forzada = alPost?.(e, req.json, nPost);
      if (forzada) return responder(res, ...forzada);
      const c = req.json ?? {};
      if (c.version !== e.version) return responder(res, 409, { error: "La página cambió", codigo: "version", version: e.version });
      if (c.fuenteAnterior) {
        const re = new RegExp("fuente: " + c.fuenteAnterior + "\\nsvg: [0-9a-f-]{36}");
        if (!re.test(e.md)) return responder(res, 409, { error: "El bloque no está", codigo: "bloque" });
        e.md = e.md.replace(re, `fuente: ${c.fuente}\nsvg: ${c.svg}`);
      } else {
        e.md += "\n" + bloque(c.fuente, c.svg, "");
      }
      e.version++;
      return responder(res, 200, { pagina: pagina() });
    }
    responder(res, 404, { error: "No encontrado" });
  };
  return e;
}

export const de = (ctx, metodo, ruta) => ctx.peticiones.filter((p) => p.method === metodo && p.path === ruta);

// Rutas relativas (con /) de todos los archivos bajo dir, sin contar la carpeta del token ni la de los programas falsos.
export function archivosEn(dir, { ignorar = ["vanttec-dibujo", "falsos", "Library"] } = {}) {
  const salida = [];
  const andar = (d, pref) => {
    if (!existsSync(d)) return;
    for (const x of readdirSync(d, { withFileTypes: true })) {
      if (!pref && ignorar.includes(x.name)) continue;
      const rel = pref ? `${pref}/${x.name}` : x.name;
      if (x.isDirectory()) andar(join(d, x.name), rel);
      else salida.push(rel);
    }
  };
  andar(dir, "");
  return salida.sort();
}
