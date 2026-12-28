import assert from "node:assert/strict";
import test from "node:test";
import { analizar, separarFrontmatter } from "../src/lib/importar-plan.ts";

for (const marca of ["|", ">"]) {
  test(`importar: una lista sin sangría bajo ${marca} conserva el Markdown completo`, () => {
    const md = `---\ntitle: Placa\nnota: ${marca}\n- Desconectar la batería\n---\n\nMontaje\n`;
    assert.deepEqual(separarFrontmatter(md), { titulo: "", md });
    const entradas = [{ ruta: "nota.md", bytes: new TextEncoder().encode(md) }];
    assert.equal(analizar({ entradas, existentes: [] }).paginas[0].md, md);

    const sangrado = md.replace("- Desconectar", "  - Desconectar");
    assert.deepEqual(separarFrontmatter(sangrado), { titulo: "Placa", md: "Montaje\n" });
  });
}
