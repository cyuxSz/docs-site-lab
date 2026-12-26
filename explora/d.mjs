// Con mucho contenido: 250 páginas de wiki, 230 de Electrónica, 1500 archivos registrados y 300 comentarios en una página.
process.env.GRANDE = "250";
const { axe, clic, di, foto, montar, paso, texto } = await import("./util.mjs");
const m = await montar();
const { sitio } = m;
const n = 230;
const md = (i) => `La placa ${i} usa \`CHIP${i}A\`.\n\n## Conexiones\n\n${"Texto inventado de relleno para una página normal. ".repeat(120)}\n\n[otra](/uuv/electronica/?p=placa)\n`;
const sql = [];
const paginas = ["placa", "red", "cableado"].map((s) => ({ slug: s, titulo: s }));
for (let i = 0; i < n; i++) {
  paginas.push({ slug: `pag-${i}`, titulo: `Placa inventada número ${i}` });
  sql.push(`INSERT INTO claves (k, tipo) VALUES ('hw:pag:uuv:electronica:pag-${i}','hash')`);
  for (const [c, v] of Object.entries({ titulo: `Placa inventada número ${i}`, md: md(i), autor: "persona-1", actualizado: "2026-12-01T00:00:00.000Z", version: "1" })) sql.push(`INSERT INTO hash (k, campo, v) VALUES ('hw:pag:uuv:electronica:pag-${i}','${c}','${v}')`);
}
sql.push(`UPDATE claves SET v = '${JSON.stringify(paginas)}' WHERE k = 'hw:uuv:electronica:indice'`);
import { writeFileSync } from "node:fs";
writeFileSync("/tmp/grande.sql", sql.join(";\n") + ";\n");
await paso("sembrar", () => sitio.archivoSql("/tmp/grande.sql"));
const t = async (nombre, ruta) => paso(nombre, async () => { const v = []; let r; for (let i = 0; i < 4; i++) { const a = performance.now(); r = await sitio.api("GET", ruta); v.push(Math.round(performance.now() - a)); } return { ms: v, kb: Math.round(JSON.stringify(r).length / 1024), algo: JSON.stringify(r).slice(0, 160) }; });
await t("índice", "/api/hardware/?proyecto=uuv&disciplina=electronica");
await t("menciona", "/api/hardware/?proyecto=uuv&disciplina=electronica&menciona=placa");
await t("piezas", "/api/hardware/?proyecto=uuv&disciplina=electronica&piezas=1");
await t("buscar palabra", "/api/hardware/?buscar=presion");
await t("buscar código al final", "/api/hardware/?buscar=CHIP229A");
await t("buscar código en medio", "/api/hardware/?buscar=CHIP100A");
await t("sin usar", "/api/archivos/?proyecto=uuv&lista=1&disciplina=electronica&sinusar=1");
for (const pantalla of ["escritorio", "telefono"]) {
  const p = await m.abrir("miembro", pantalla);
  if (pantalla === "telefono") { await p.cdp("Emulation.setCPUThrottlingRate", { rate: 4 }); await p.cdp("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 90000 }); }
  for (const r of ["/", "/uuv/", "/uuv/software/", "/uuv/tema-5/", "/uuv/electronica/", "/uuv/electronica/?p=pag-9", "/uuv/grafo/", "/uuv/auditoria/", "/uuv/comentarios/"]) {
    await paso(`${pantalla} ${r}`, async () => {
      await p.ir(r); await p.quieta(1500); await foto(p, r);
      return p.evaluar(() => { const t = performance.getEntriesByType("navigation")[0]; const rs = performance.getEntriesByType("resource"); const f = performance.getEntriesByName("first-contentful-paint")[0]; return { fcp: Math.round(f?.startTime), dcl: Math.round(t.domContentLoadedEventEnd), carga: Math.round(t.loadEventEnd), html: Math.round(t.decodedBodySize / 1024), totalKb: Math.round([t, ...rs].reduce((s, x) => s + (x.transferSize || 0), 0) / 1024), nodos: document.querySelectorAll("*").length, pedidos: rs.length, js: rs.filter((x) => /\.js/.test(x.name)).map((x) => [x.name.split("/").pop(), Math.round(x.encodedBodySize / 1024)]).filter((x) => x[1] > 60) }; });
    });
  }
  await paso("buscar en el portal", async () => { await p.ir("/uuv/"); await p.tecla("/"); await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input")); await p.escribir("CHIP229A"); await p.quieta(3000); await foto(p, "busca"); return (await texto(p)).slice(0, 700); });
  await p.cerrar();
}
await m.cerrar();
process.exit(0);
