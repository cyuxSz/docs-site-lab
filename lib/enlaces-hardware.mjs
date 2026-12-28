// ¿Un Markdown de hardware enlaza a otra página de hardware del mismo proyecto? Lo usa «Mencionada en»
// (GET /api/hardware?menciona=<slug>, y src/lib/menciones-software.ts con la wiki). Los enlaces escritos dentro de código no cuentan.
import { bloquesDeCodigo, ocultarCodigoEnLinea } from "./texto-md.mjs";

const ORIGEN = "https://portal.invalid";

function sinCodigo(md) {
  const lineas = md.split(/\r?\n/);
  const bloques = bloquesDeCodigo(lineas);
  return ocultarCodigoEnLinea(lineas.map((l, i) => bloques[i] ? "" : l)).join("\n");
}

// `desde`: disciplina de la página que contiene el enlace, para resolver los relativos («?p=placa»).
export function enlazaA(md, { proyecto, desde, disciplina, slug, portal }) {
  if (!md.includes(slug) && !md.includes("%")) return false; // el slug también puede venir codificado (%70laca)
  for (const s of slugsEnlazados(md, { base: `/${proyecto}/${desde}/`, proyecto, disciplina, portal })) if (s === slug) return true;
  return false;
}

// Slugs de una disciplina a los que enlaza un Markdown, con repetidos. `portal`: origen público del portal, para contar también
// los enlaces escritos con la dirección completa.
export function* slugsEnlazados(md, { base, proyecto, disciplina, portal = ORIGEN }) {
  for (const enlace of destinos(md, base, portal)) if (enlace.ruta === `/${proyecto}/${disciplina}/`) yield enlace.slug;
}

// Para el índice: «electronica:placa», o «https://portal electronica:placa» si lleva la dirección completa. Al guardar no se
// sabe cuál es la del portal: eso lo decide quien consulta.
export function enlacesDePagina(md, proyecto, desde) {
  const vistos = new Set();
  for (const { ruta, slug, origen } of destinos(md, `/${proyecto}/${desde}/`)) {
    const [, id, disciplina, fin] = ruta.split("/");
    if (id === proyecto && fin === "" && ruta === `/${id}/${disciplina}/` && /^[a-z0-9-]{1,30}$/.test(disciplina) && /^[a-z0-9-]{1,60}$/.test(slug)) {
      vistos.add(`${origen === ORIGEN ? "" : `${origen} `}${disciplina}:${slug}`);
    }
  }
  return [...vistos];
}

// Sin `portal`, los de cualquier origen.
function* destinos(md, base, portal) {
  for (const [, enLinea, definicion] of sinCodigo(md).matchAll(/\]\(\s*<?([^()\s<>]{1,500})|^ {0,3}\[[^\]\n]{1,200}\]:\s*<?([^\s<>]{1,500})/gm)) {
    try {
      const u = new URL(enLinea ?? definicion, (portal ?? ORIGEN) + base);
      // Solo direcciones del portal: un enlace a otro sitio con la misma ruta no cuenta.
      if (portal && u.origin !== portal) continue;
      const slug = u.searchParams.get("p");
      if (slug) yield { ruta: decodeURIComponent(u.pathname).replace(/\/?$/, "/"), slug, origen: u.origin };
    } catch {}
  }
}
