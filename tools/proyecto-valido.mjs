#!/usr/bin/env node
// Valida proyecto, sha y remitente antes de construir en deploy-cloudflare.yml. Sin dependencias.
// CLI: node tools/proyecto-valido.mjs <proyecto> <sha> <remitente>  (sha puede ser ""). Sale con 0 si es válido, con 1 si no.
//      node tools/proyecto-valido.mjs --tapar <evento.json>  tapa en el registro el proyecto pedido si no está en projects.json.
// Del entorno lee PORTAL_SERVICE_LOGIN (cuenta de servicio del portal), ORIGEN y SOLICITANTE (solo se registra).
// Los mensajes de error nunca repiten la entrada (evita inyectar comandos de workflow en el log).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cargarProyectos, RE_ID_PROYECTO } from "./registro-proyectos.mjs";

export function esProyectoValido(id, proyectos) {
  return typeof id === "string" && RE_ID_PROYECTO.test(id) && Array.isArray(proyectos) && proyectos.some((p) => p && p.id === id);
}

export function esShaValido(sha) {
  return typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha);
}

export function puedeDisparar(login, id, proyectos) {
  if (typeof login !== "string" || !login || !esProyectoValido(id, proyectos)) return false;
  const p = proyectos.find((x) => x.id === id);
  if (!Array.isArray(p.editoresDocs)) return false;
  const l = login.toLowerCase();
  return p.editoresDocs.some((e) => typeof e === "string" && e.toLowerCase() === l);
}

const RE_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const RE_LOGIN_SERVICIO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

// La cuenta de servicio del portal solo queda exenta de editoresDocs si la variable es un login válido,
// el remitente coincide con ella y el disparo viene del portal. Sin variable no exime a nadie.
// github-actions[bot] (o github-actions) no vale: es el actor de cualquier workflow, así que nadie queda exento.
const SERVICIOS_PROHIBIDOS = new Set(["github-actions[bot]", "github-actions"]);

export function esServicioPortal(remitente, origen, servicio) {
  if (typeof servicio !== "string" || !RE_LOGIN_SERVICIO.test(servicio)) return false;
  if (SERVICIOS_PROHIBIDOS.has(servicio.toLowerCase())) return false;
  if (typeof remitente !== "string" || remitente.toLowerCase() !== servicio.toLowerCase()) return false;
  return origen === "portal";
}

export function validarDisparo({ proyecto, sha, remitente, origen, servicio } = {}, proyectos) {
  if (!esProyectoValido(proyecto, proyectos)) return { ok: false, error: "El proyecto no es válido o no existe en projects.json." };
  if (sha !== undefined && sha !== null && sha !== "" && !esShaValido(sha)) return { ok: false, error: "El sha no es válido (40 hex en minúsculas)." };
  if (!puedeDisparar(remitente, proyecto, proyectos) && !esServicioPortal(remitente, origen, servicio)) {
    return { ok: false, error: "El remitente no está autorizado para disparar este proyecto (editoresDocs o cuenta de servicio del portal)." };
  }
  return { ok: true };
}

// Línea de log con quién pidió el despliegue desde el portal. No autoriza ni bloquea, y nunca repite una entrada inválida.
export function lineaSolicitante(solicitante) {
  if (solicitante === undefined || solicitante === null || solicitante === "") return "";
  if (typeof solicitante !== "string" || !RE_LOGIN.test(solicitante)) return "Solicitado desde el portal por un usuario no válido";
  return `Solicitado desde el portal por @${solicitante}`;
}

// Orden de Actions que tapa el proyecto pedido en el registro público, o "" si ya es público (projects.json) o no es un id.
export function ordenTapar(evento, estaticos) {
  const id = evento?.inputs?.proyecto ?? evento?.client_payload?.proyecto;
  if (typeof id !== "string" || !RE_ID_PROYECTO.test(id) || esProyectoValido(id, estaticos)) return "";
  return `::add-mask::${id}`;
}

function cli() {
  const args = process.argv.slice(2);
  if (args[0] === "--tapar") {
    const leer = (ruta) => JSON.parse(readFileSync(ruta, "utf8"));
    const orden = ordenTapar(leer(args[1]), leer(join(dirname(fileURLToPath(import.meta.url)), "..", "projects.json")));
    if (orden) console.log(orden);
    return 0;
  }
  if (args.length < 3) {
    console.error("Uso: node tools/proyecto-valido.mjs <proyecto> <sha> <remitente> (el sha puede ser \"\").");
    return 1;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  let estaticos;
  try {
    estaticos = JSON.parse(readFileSync(join(root, "projects.json"), "utf8"));
  } catch {
    console.error("No se pudo leer projects.json.");
    return 1;
  }
  const proyectos = cargarProyectos(root, estaticos);
  const r = validarDisparo(
    {
      proyecto: args[0],
      sha: args[1],
      remitente: args[2],
      origen: process.env.ORIGEN ?? "",
      servicio: process.env.PORTAL_SERVICE_LOGIN ?? "",
    },
    proyectos,
  );
  if (!r.ok) {
    console.error(r.error);
    return 1;
  }
  const linea = lineaSolicitante(process.env.SOLICITANTE ?? "");
  if (linea) console.log(linea);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(cli());
