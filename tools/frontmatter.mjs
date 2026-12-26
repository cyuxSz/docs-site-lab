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
    fields[kv[1]] = partes.filter(Boolean).join(" ").replace(/^["']|["']$/g, "");
  }
  return { fields, body: text.slice(m[0].length) };
}
