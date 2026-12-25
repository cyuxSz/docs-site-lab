// Un valor entre comillas y lo que va detrás, que solo puede ser comentarios. null si no se cierra o si sigue otra cosa.
export function valorEntreComillas(texto) {
  const m = /^(?:"(?:[^"\\]|\\[^])*"|'(?:[^']|'')*')/.exec(texto);
  return m && texto.slice(m[0].length).split("\n").every((l) => /^\s*(?:#|$)/.test(l)) ? m[0] : null;
}

// Frontmatter de una página de la wiki: lo usan el build (tools/fetch.mjs) y vanttec-wiki.
// Devuelve los campos simples «clave: valor» y el cuerpo sin el encabezado.
export function splitFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fields: {}, body: text };
  const fields = {};
  const lineas = m[1].split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const kv = lineas[i].match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    const partes = [kv[2].trimEnd()];
    // Un valor entre comillas sin cerrar sigue en las líneas con sangría: se une con espacios, como en YAML.
    if (/^(?:"(?:[^"\\]|\\.)*|'(?:[^']|'')*)$/.test(partes[0])) {
      while (i + 1 < lineas.length && (/^[ \t]/.test(lineas[i + 1]) || !lineas[i + 1].trim())) partes.push(lineas[++i].trim());
    }
    const valor = partes.filter(Boolean).join("\n");
    fields[kv[1]] = (valorEntreComillas(valor) ?? valor).replace(/\n/g, " ").replace(/^["']|["']$/g, "");
  }
  return { fields, body: text.slice(m[0].length) };
}
