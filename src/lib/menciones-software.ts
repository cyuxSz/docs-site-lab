// «Mencionada en» desde la wiki de Software. Esas páginas no están en D1: se calculan en el build y viajan en la propia página de
// la disciplina, así que las ve quien puede ver el proyecto y también sin conexión. Lo cubre tests/mencionada-software.test.mjs.
import { slugsEnlazados } from "../../lib/enlaces-hardware.mjs";
import { PORTAL_POR_DEFECTO } from "../../tools/dibujo/config.mjs";
import type { MencionSoftware } from "./hw-enlaces.ts";
import type { Tutorial } from "./tutoriales.ts";

const SLUG = /^[a-z0-9-]{1,60}$/;

/** Por slug de la disciplina, las páginas de la wiki del proyecto que la enlazan, en el orden recibido. */
export function mencionesDeSoftware(
  proyecto: string,
  disciplina: string,
  paginas: { titulo: string; href: string; md: string; tutorial?: Pick<Tutorial, "pasos"> }[],
): Record<string, MencionSoftware[]> {
  const res = new Map<string, MencionSoftware[]>();
  for (const { titulo, href, md, tutorial } of paginas) {
    // De un tutorial se ven sus pasos, no el texto.
    const texto = tutorial ? tutorial.pasos.map((p) => `[x](${p.enlace.href})`).join("\n") : md;
    for (const slug of new Set(slugsEnlazados(texto, { base: href, proyecto, disciplina, portal: PORTAL_POR_DEFECTO }))) {
      if (SLUG.test(slug)) res.set(slug, [...(res.get(slug) ?? []), { titulo, href }]);
    }
  }
  return Object.fromEntries(res);
}
