// Ola 5 · Importar el .zip que exporta Notion: adjuntos, propiedades como tabla, encabezado YAML, fórmulas y zips partidos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crearZip } from "./fixtures/zip-falso.mjs";
import { analizar, reescribirMd, textoResumen } from "../src/lib/importar-plan.ts";
import { leerZip } from "../src/lib/importar-zip.ts";
import { crearImportacion } from "../src/lib/importar-cola.ts";

const fflate = await import("../public/vendor/fflate/fflate.js");
const ID = (n) => String(n).repeat(32);
const enc = (t) => new TextEncoder().encode(t);
const zip = (o) => crearZip(Object.entries(o).map(([nombre, datos]) => ({ nombre, datos })));
const plan = async (o, limites) => {
  const r = await leerZip(o instanceof Uint8Array ? o : zip(o), fflate, limites);
  assert.ok(r.ok, r.error);
  return analizar({ entradas: r.entradas, existentes: [], avisos: r.avisos });
};
const aviso = (p, ruta, re) => p.avisos.some((a) => a.ruta === ruta && re.test(a.motivo));
const suelto = (md, ruta = "nota.md") => analizar({ entradas: [{ ruta, bytes: enc(md) }], existentes: [] });

test("exportación de Notion completa: base con propiedades, PDF, imagen, CSV y lo que falta", async () => {
  const base = `Piezas ${ID("a")}`;
  const p = await plan({
    [`Taller ${ID("1")}.md`]: `# Taller\n\n[Piezas](Piezas%20${ID("a")}.csv)\n\n[Plano](Taller/plano%20v2.pdf) y [video](Taller/video.mp4) y [otro](Taller/perdido.step)\n`,
    "Taller/plano v2.pdf": "%PDF-1.4",
    "Taller/video.mp4": "x",
    "Taller/suelto.pdf": "%PDF-1.4",
    [`${base}.csv`]: '\ufeff"Nombre","Estado","Costo: total","Nota"\nMotor,Listo,3,x\n',
    [`${base}_all.csv`]: "Nombre\nMotor\n",
    [`Piezas/Motor ${ID("b")}.md`]: "# Motor\n\nEstado: Listo | casi\nCosto: total: 3\nNota: primera\nsegunda línea\n\n![foto](foto.png)\n\nAviso: esto es texto.\n",
    "Piezas/foto.png": "png",
  });
  const motor = p.paginas.find((x) => x.titulo === "Motor");
  assert.equal(motor.md, "# Motor\n\n| Propiedad | Valor |\n| --- | --- |\n| Estado | Listo \\| casi |\n| Costo: total | 3 |\n| Nota | primera segunda línea |\n\n![foto](foto.png)\n\nAviso: esto es texto.\n");
  assert.equal(motor.slug, "motor", "el identificador de Notion no llega al título ni a la dirección");
  assert.deepEqual(p.imagenes.map((i) => i.nombre).sort(), [`Piezas-${ID("a")}.csv`, "foto.png", "plano-v2.pdf"].sort());
  assert.ok(aviso(p, "Taller/video.mp4", /tipo de archivo no admitido/));
  assert.ok(aviso(p, "Taller/suelto.pdf", /ninguna lo enlaza/));
  assert.ok(aviso(p, `Taller ${ID("1")}.md`, /perdido\.step.*no venía/));
  assert.ok(!p.avisos.some((a) => /video\.mp4.*no venía/.test(a.motivo)), "lo omitido no sale dos veces");
  assert.equal(textoResumen(p), "Se crearán 2 páginas y se subirán 1 imagen y 2 archivos.");
});

test("los adjuntos se suben y sus enlaces apuntan al portal con el mismo texto", async () => {
  const p = await plan({ "a.md": "# A\n\n[Ver *plano*](d/plano.pdf#page=2) `[x](d/plano.pdf)`\n", "d/plano.pdf": "%PDF-1.4" });
  const subidas = [];
  const md = [];
  const fetch = async (url, init) => {
    if (url.startsWith("/api/archivos/")) return subidas.push(url), Response.json({}, { status: 201 });
    const c = JSON.parse(init.body);
    if (init.method === "PUT") md.push(c.md);
    return Response.json({ pagina: { version: 1 } }, { status: init.method === "POST" ? 201 : 200 });
  };
  const eventos = [];
  await crearImportacion({ plan: p, proyecto: "sub", disciplina: "mecanica", fetch, esperar: async () => {}, uuid: () => "id-1", alProgreso: (e) => eventos.push(e) }).ejecutar();
  assert.equal(subidas.length, 1);
  assert.equal(md[0], "# A\n\n[Ver *plano*](/api/archivos/?proyecto=sub&id=id-1#page=2) `[x](d/plano.pdf)`\n");
  assert.equal(eventos[0].archivo, true);
  // Sin subir, el enlace queda como estaba.
  assert.equal(reescribirMd(p.paginas[0].md, { ruta: "a.md", proyecto: "sub", disciplina: "mecanica", slugs: new Map(), subidas: new Map() }), p.paginas[0].md);
});

test("encabezado YAML: se usa su título y los demás campos quedan en la tabla; nada se pierde", () => {
  const p = suelto("---\ntitle: Placa\nEstado: Listo\ntags: [a, b]\nequipo:\n  - Ana\n  - Luz\ndescription: Algo propio\n---\n\nTexto.\n").paginas[0];
  assert.equal(p.titulo, "Placa");
  assert.equal(p.md, "| Propiedad | Valor |\n| --- | --- |\n| Estado | Listo |\n| tags | a, b |\n| equipo | Ana, Luz |\n| description | Algo propio |\n\nTexto.\n");
  assert.equal(suelto("---\ntitle: Placa\ndescription: Texto igual\n---\n\n# Placa\n\nTexto igual.\n").paginas[0].md, "# Placa\n\nTexto igual.\n", "una descripción que repite el texto no se duplica");
});

test("casos trampa de las propiedades: texto normal que lo parece no se toca", () => {
  const con = `Guía ${ID("c")}.md`;
  for (const [md, ruta] of [
    ["# Guía\n\nNota: desconecta la batería\n", con], // una sola línea: puede ser texto
    ["# Guía\n\nNota: uno\nAviso: dos\n", "guia.md"], // sin identificador de Notion ni CSV
    ["# Guía\n\nNota: uno\nsigue la frase\n", con],
    ["# Guía\n\n- Uno: 1\n- Dos: 2\n", con],
    ["# Guía\n\n> Uno: 1\n> Dos: 2\n", con],
    ["Sin título: uno\nOtra: dos\n", con],
    ["# Guía\n", con],
    ["", con],
  ]) assert.equal(suelto(md, ruta).paginas[0].md, md, JSON.stringify(md));
  const p = suelto("# Guía\n\nEstado: Listo\nCosto:\n\nTexto\n", con);
  assert.match(p.paginas[0].md, /\| Estado \| Listo \|\n\| Costo \| {2}\|\n\nTexto/);
  assert.ok(aviso(p, con, /tabla de propiedades/), "si se dedujo sin el CSV, se avisa");
});

test("fórmulas: se avisa de las que hay; los precios y el código no cuentan", () => {
  assert.ok(aviso(suelto("# A\n\n$$\nE = mc^2\n$$\n\nCon $x$ y $\\frac{a}{b}$.\n"), "nota.md", /3 fórmulas/));
  assert.equal(suelto("# A\n\nCuesta $5 y $10, o US$3.\n\n`$x$`\n\n```\n$$a$$\n```\n").avisos.length, 0);
});

test("enlaces que no son adjuntos no se listan como faltantes", () => {
  assert.deepEqual(suelto("# A\n\n[a](otra.md) [b](https://x.y/z.pdf) [c](#ancla) [d](carpeta/) [e](ejemplo.com) [f](/uuv/x.pdf)\n").avisos, []);
});

test("exportación grande: un zip con partes .zip dentro se lee entero, un solo nivel y con los mismos límites", async () => {
  const parte = (o) => Buffer.from(zip(o));
  const p = await plan({ "Export-1.zip": parte({ "a.md": "# A\n\n[p](p.pdf)\n", "p.pdf": "x" }), "Export-2.zip": parte({ "b.md": "# B\n", "c.zip": parte({ "d.md": "# D\n" }) }), "rota.zip": "no es un zip" });
  assert.deepEqual(p.paginas.map((x) => x.titulo), ["A", "B"]);
  assert.equal(p.imagenes.length, 1);
  assert.ok(aviso(p, "rota.zip", /dañado/) && aviso(p, "c.zip", /ninguna lo enlaza/));
  // La página y su adjunto pueden venir en partes distintas, en cualquier orden.
  for (const [uno, dos] of [["1.zip", "2.zip"], ["2.zip", "1.zip"]]) {
    const q = await plan({ [uno]: parte({ "a.md": "# A\n\n[p](p.pdf)\n" }), [dos]: parte({ "p.pdf": "x", "q.pdf": "y" }) });
    assert.deepEqual([q.paginas[0].imagenes, q.imagenes.length], [["p.pdf"], 1]);
    assert.ok(aviso(q, "q.pdf", /ninguna lo enlaza/));
  }
  // Partir una bomba en varios zips no da más margen.
  const ceros = "0".repeat(60_000);
  const bomba = zip({ "1.zip": parte({ "a.md": ceros }), "2.zip": parte({ "b.md": ceros }) });
  const r = await leerZip(bomba, fflate, { total: 100_000 });
  assert.equal(r.ok, false);
  assert.match(r.error, /descomprimido pasa/);
  const muchas = await leerZip(zip({ "1.zip": parte({ "a.md": "a", "b.md": "b" }), "2.zip": parte({ "c.md": "c", "d.md": "d" }) }), fflate, { entradas: 5 });
  assert.equal(muchas.ok, false);
  // Con páginas fuera, un .zip es un adjunto más y no se abre.
  const normal = await plan({ "a.md": "# A\n\n[z](x.zip)\n", "x.zip": parte({ "b.md": "# B\n" }) });
  assert.deepEqual([normal.paginas.length, normal.imagenes[0].nombre], [1, "x.zip"]);
});

test("un adjunto que no enlaza nadie ni siquiera se descomprime", async () => {
  let empujado = 0;
  const vigilado = { Inflate: class extends fflate.Inflate { push(t, f) { empujado += t.length; return super.push(t, f); } } };
  const r = await leerZip(crearZip([{ nombre: "a.md", datos: "# A\n", metodo: 0 }, { nombre: "x.pdf", datos: "x".repeat(9000) }]), vigilado);
  assert.ok(r.ok);
  assert.equal(empujado, 0);
});
