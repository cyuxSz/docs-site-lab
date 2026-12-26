// ¿Un Markdown de hardware enlaza a otra página de hardware del mismo proyecto? Lo usa «Mencionada en»
// (GET /api/hardware?menciona=<slug>, y src/lib/menciones-software.ts con la wiki). Los enlaces escritos dentro de código no cuentan.
import { lineasSinBloques } from "./texto-md.mjs";

const ORIGEN = "https://portal.invalid";

const sinCodigo = (md) => lineasSinBloques(md).join("\n").replace(/`[^`\n]*`/g, "");

// `desde`: disciplina de la página que contiene el enlace, para resolver los relativos («?p=placa»).
export function enlazaA(md, { proyecto, desde, disciplina, slug }) {
  if (!md.includes(slug) && !md.includes("%")) return false; // el slug también puede venir codificado (%70laca)
  for (const s of slugsEnlazados(md, { base: `/${proyecto}/${desde}/`, proyecto, disciplina })) if (s === slug) return true;
  return false;
}

// Slugs de una disciplina a los que enlaza un Markdown, con repetidos. `portal`: origen público del portal, para contar también
// los enlaces escritos con la dirección completa.
export function* slugsEnlazados(md, { base, proyecto, disciplina, portal }) {
  for (const [, enLinea, definicion] of sinCodigo(md).matchAll(/\]\(\s*<?([^()\s<>]{1,500})|^ {0,3}\[[^\]\n]{1,200}\]:\s*<?([^\s<>]{1,500})/gm)) {
    try {
      const u = new URL(enLinea ?? definicion, ORIGEN + base);
      // Solo direcciones del portal: un enlace a otro sitio con la misma ruta no cuenta.
      if (u.origin !== ORIGEN && u.origin !== portal) continue;
      const slug = u.searchParams.get("p");
      if (slug && decodeURIComponent(u.pathname).replace(/\/?$/, "/") === `/${proyecto}/${disciplina}/`) yield slug;
    } catch {}
  }
}
