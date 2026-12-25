// ¿Un Markdown de hardware enlaza a otra página de hardware del mismo proyecto? Lo usa «Mencionada en»
// (GET /api/hardware?menciona=<slug>). Los enlaces escritos dentro de código no cuentan.
const ORIGEN = "https://portal.invalid";

// Sin bloques de código (cercos ``` o ~~~) ni código en línea.
function sinCodigo(md) {
  let cerco = "";
  const lineas = md.split(/\r?\n/).filter((linea) => {
    const [, marca = "", resto = ""] = linea.match(/^ {0,3}(`{3,}|~{3,})([^]*)$/) ?? [];
    const dentro = cerco || marca;
    if (cerco ? marca.startsWith(cerco) && !resto.trim() : marca) cerco = cerco ? "" : marca;
    return !dentro;
  });
  return lineas.join("\n").replace(/`[^`\n]*`/g, "");
}

// `desde`: disciplina de la página que contiene el enlace, para resolver los relativos («?p=placa»).
export function enlazaA(md, { proyecto, desde, disciplina, slug }) {
  if (!md.includes(slug)) return false;
  const base = `${ORIGEN}/${proyecto}/${desde}/`;
  for (const [, enLinea, definicion] of sinCodigo(md).matchAll(/\]\(\s*<?([^()\s<>]{1,500})|^ {0,3}\[[^\]\n]{1,200}\]:\s*<?([^\s<>]{1,500})/gm)) {
    try {
      const u = new URL(enLinea ?? definicion, base);
      // Solo direcciones del portal: un enlace a otro sitio con la misma ruta no cuenta.
      if (u.origin === ORIGEN && u.pathname.replace(/\/?$/, "/") === `/${proyecto}/${disciplina}/` && u.searchParams.get("p") === slug) return true;
    } catch {}
  }
  return false;
}
