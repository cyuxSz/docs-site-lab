// Ola 4 · Estado por pieza (KiCad y modelo 3D) y lista de materiales flexible. Casos trampa: lo que no se entiende se
// queda a la vista (código o columna adicional) y nada se suma como cero en silencio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as v from "../src/lib/visores.ts";
import { crearRenderizador, montarVisores } from "../src/lib/hardware-md.ts";

const A = "3f2b8c1e-9a4d-4e7f-8b21-0c5d6e7f8a90";
const B = "2f4b20ae-ad0a-48f2-9047-98aa57be8f55";
const win = new JSDOM("<!doctype html><body></body>", { url: "https://docs.example/uuv/electronica/" }).window;
const pintar = (md) => {
  win.document.body.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(md));
  return win.document.body;
};

// ---------- estado por pieza ----------
test("pieza: los bloques sin revisión ni estado dan los mismos datos, el mismo bloque y el mismo HTML de siempre", () => {
  assert.deepEqual(v.parsearKicad(`archivo: ${A}\nrespaldo: ${B}\ntitulo: PDB`), { archivo: A, respaldo: B, titulo: "PDB" });
  assert.deepEqual(v.parsearModelo(`archivo: ${A}`), { archivo: A, titulo: "" });
  assert.equal(v.bloqueKicad({ archivo: A, titulo: "PDB" }), `\`\`\`kicad\narchivo: ${A}\ntitulo: PDB\n\`\`\`\n`);
  assert.equal(v.bloqueModelo({ archivo: A }), `\`\`\`modelo\narchivo: ${A}\n\`\`\`\n`);
  assert.equal(pintar(v.bloqueModelo({ archivo: A, titulo: "Carcasa" })).innerHTML.trim(), `<figure class="hw-modelo"><a href="/api/archivos/?proyecto=uuv&amp;id=${A}">Descargar modelo 3D</a><figcaption>Carcasa</figcaption></figure>`);
});

test("pieza: revisión y estado se leen, se ven como texto y sobreviven al ir y volver", () => {
  for (const [parsear, bloque] of [[v.parsearKicad, v.bloqueKicad], [v.parsearModelo, v.bloqueModelo]]) {
    for (const estado of v.ESTADOS_PIEZA) {
      const b = bloque({ archivo: A, titulo: "T", revision: "B2", estado });
      const d = parsear(b.split("\n").slice(1, -2).join("\n"));
      assert.equal(d.estado, estado);
      assert.equal(d.revision, "B2");
      const p = pintar(b).querySelector("figure > p");
      assert.equal(p.textContent, `Estado: ${v.ETIQUETAS_PIEZA[estado]} · Revisión: B2`);
    }
  }
  assert.equal(v.parsearKicad(`archivo: ${A}\nestado: En_Uso`).estado, "en uso", "mayúsculas y guion bajo valen");
});

test("pieza: vacíos, desconocidos, repetidos, largos y HTML", () => {
  assert.deepEqual(v.parsearModelo(`archivo: ${A}\nrevision:\nestado:`), { archivo: A, titulo: "" }, "vacío es como no ponerlo");
  for (const malo of ["estado: quemada", "estado: rota\nestado: rota", `revision: ${"x".repeat(41)}`, "color: rojo"]) {
    assert.equal(v.parsearKicad(`archivo: ${A}\n${malo}`), null, malo);
    const cuerpo = pintar(`\`\`\`kicad\narchivo: ${A}\n${malo}\n\`\`\`\n`);
    assert.ok(cuerpo.querySelector("pre code").textContent.includes(malo.split("\n")[0]), "se queda a la vista como código");
  }
  assert.ok(v.parsearKicad(`archivo: ${A}\nrevision: ${"x".repeat(40)}`), "40 justo vale");
  assert.equal(v.parsearPdf(`archivo: ${A}\nestado: rota`), null, "el PDF no lleva estado");
  assert.throws(() => v.bloqueKicad({ archivo: A, estado: "quemada" }));
  const html = pintar(`\`\`\`kicad\narchivo: ${A}\nrevision: <img src=x onerror=alert(1)>\n\`\`\`\n`);
  assert.equal(html.querySelector("img"), null);
  assert.match(html.querySelector("figure > p").textContent, /<img src=x/);
});

test("cambiarPieza: solo toca sus dos líneas; vaciarlas las quita", () => {
  const cuerpo = `titulo: Placa: v2\narchivo: ${A.toUpperCase()}`;
  const con = v.cambiarPieza(cuerpo, { revision: "C", estado: "rota" });
  assert.equal(con, `${cuerpo}\nrevision: C\nestado: rota`);
  assert.equal(v.cambiarPieza(con, { revision: "", estado: "repuesto" }), `${cuerpo}\nestado: repuesto`);
  assert.equal(v.cambiarPieza(con, { revision: "", estado: "" }), cuerpo);
  assert.equal(v.cambiarPieza(cuerpo, { revision: "a\n```\nx", estado: "" }).includes("```"), false, "no puede cerrar el bloque");
});

// ---------- lista de materiales ----------
const ok = (csv) => {
  const r = v.parsearBom(csv);
  assert.equal(r.ok, true, r.error);
  return r.bom;
};
const cuerpoDe = (bom) => v.bloqueBom(bom).replace(/^```bom\n/, "").replace(/\n```\n$/, "");

test("bom: exportación de KiCad (con y sin comillas) sin costo, con todas sus columnas", () => {
  const b = ok('"Reference","Qty","Value","DNP","Footprint","Datasheet"\n"C1,C2","2","10uF","","Capacitor_SMD:C_0805","~"\n');
  assert.deepEqual([b.filas[0].referencia, b.filas[0].cantidad, b.filas[0].descripcion], ["C1,C2", 2, "10uF"]);
  assert.deepEqual(b.extras, ["DNP", "Footprint", "Datasheet"]);
  assert.deepEqual(b.filas[0].extras, ["", "Capacitor_SMD:C_0805", "~"]);
  assert.equal(ok('"Id";"Designator";"Footprint";"Quantity";"Designation"\n1;"R1";"R_0603";1;"10k"\n').filas[0].descripcion, "10k");
  assert.equal(ok("Refs,Value,Footprint,Qty,DNP\nR1,10k,x,1,\n").filas[0].referencia, "R1");
});

test("bom: con «Description» y «Value» gana la descripción y el valor no se pierde", () => {
  const b = ok("Reference,Value,Description,Quantity,Manufacturer,MPN\nU1,LM317,Regulador,1,TI,LM317T\n");
  assert.equal(b.filas[0].descripcion, "Regulador");
  assert.deepEqual(b.extras, ["Value", "Manufacturer", "MPN"]);
  assert.deepEqual(b.filas[0].extras, ["LM317", "TI", "LM317T"]);
});

test("bom: falta algún costo → se suma lo conocido y el total dice que está incompleto; un cero escrito sí es costo", () => {
  const b = ok("referencia,descripcion,cantidad,costo_unitario\nR1,a,2,1.5\nR2,b,3,\nR3,c,1,0\n");
  assert.deepEqual(b.totales, { cantidad: 6, costo: 3 });
  assert.equal(b.sinCosto, 1);
  assert.deepEqual([b.filas[1].costoUnitario, b.filas[1].subtotal, b.filas[2].costoUnitario], [null, null, 0]);
  const fig = pintar(v.bloqueBom(b)).querySelector("figure.hw-bom");
  assert.match(fig.querySelector("tfoot").textContent, /Total incompleto: falta 1 costo/);
  assert.match(fig.querySelectorAll("tbody tr")[1].textContent, /Sin costo/);
  const completo = pintar("```bom\nreferencia,descripcion,cantidad,costo_unitario\nR1,a,2,1.5\n```\n");
  assert.equal(completo.querySelector("tfoot th").textContent, "Total");
  assert.match(pintar("```bom\nReference,Value,Qty\nR1,a,2\nR2,b,1\n```\n").querySelector("tfoot").textContent, /faltan 2 costos/);
});

test("bom: un «Price» sin decir si es por unidad se muestra, no se suma; un costo mal escrito sigue siendo error", () => {
  const b = ok("Reference,Value,Qty,Price\nR1,10k,2,5.00\n");
  assert.equal(b.sinCosto, 1);
  assert.deepEqual(b.filas[0].extras, ["5.00"]);
  assert.equal(ok("Reference,Value,Qty,Unit Price\nR1,10k,2,5.00\n").totales.costo, 10);
  assert.match(v.parsearBom("Reference,Value,Qty,Unit Price\nR1,10k,2,barato\n").error, /Fila 2: costo/);
});

test("bom: «Precio» es el costo por unidad si todo son importes; si no, se queda como columna", () => {
  const b = ok("Referencia;Descripción;Cantidad;Precio\nR1;10k;2;1,50\nR2;1k;1;\n");
  assert.deepEqual([b.totales.costo, b.filas[0].costoUnitario, b.sinCosto, b.extras], [3, 1.5, 1, []]);
  assert.deepEqual(ok("Referencia,Descripción,Cantidad,Precio\nR1,10k,2,por cotizar\n").extras, ["Precio"]);
  const dos = ok("referencia,descripcion,cantidad,costo_unitario,precio\nR1,a,2,3,8\n");
  assert.deepEqual([dos.totales.costo, dos.extras], [6, ["precio"]], "el nombre propio del portal gana");
});

test("bom: la coma decimal no se confunde con los miles ni con el separador de columnas", () => {
  assert.equal(ok('referencia,descripcion,cantidad,costo_unitario\nR1,a,2,"1,50"\nR2,b,1,"$0,5"\n').totales.costo, 3.5);
  for (const miles of ["1,500", "1,234.50", "1,234,567"]) {
    assert.match(v.parsearBom(`referencia;descripcion;cantidad;costo_unitario\nR1;a;2;${miles}\n`).error, /Fila 2: costo.*miles sin coma/, miles);
  }
  for (const csv of ["referencia,descripcion,cantidad,precio\nR1,a,2,1,50\n", "referencia,descripcion,cantidad,costo_unitario,proveedor\nR1,a,2,1,50,Acme\n"]) {
    assert.match(v.parsearBom(csv).error, /Fila 2: el costo parece llevar coma decimal/);
  }
  for (const s of [";", "\t"]) {
    const b = ok(["referencia;descripcion;cantidad;costo_unitario", "R1;a;2;1;50"].join("\n").replaceAll(";", s));
    assert.deepEqual([b.extras, b.filas[0].costoUnitario, b.filas[0].extras], [["Columna 5"], 1, ["50"]], "sin comas no hay coma decimal");
  }
});

test("bom: no se pierde nada: celdas sin cabecera, cabeceras repetidas y textos largos en columnas adicionales", () => {
  const largo = "x".repeat(300);
  const b = ok(`referencia,descripcion,cantidad,notas,,cantidad,\nR1,a,2,${largo},suelta,9,\nR2,b,1,,,,,fuera\n`);
  assert.deepEqual(b.extras, ["notas", "Columna 5", "cantidad", "Columna 8"], "la columna 7, sin nombre ni datos, no se inventa");
  assert.deepEqual(b.filas[0].extras, [largo, "suelta", "9", ""]);
  assert.equal(b.filas[1].extras[3], "fuera");
  assert.equal(b.totales.cantidad, 3, "la cantidad es la primera columna con ese nombre");
});

test("bom: el bloque guardado vuelve a dar la misma lista (con y sin costo, con columnas adicionales)", () => {
  for (const csv of [
    "Reference,Value,Description,Qty,Fabricante; país\nR1,10k,Res,2,\"Yageo, TW\"\n",
    "referencia,descripcion,cantidad,costo_unitario,Nº de parte\nR1,a,2,,=1+1\nR2,b,1,0.0032,~~~\n",
    'referencia,descripcion,cantidad,"```"\nR1,a,2,"di ""hola"""\n',
  ]) {
    const b = ok(csv);
    assert.deepEqual(ok(cuerpoDe(b)), b, csv);
    assert.equal(pintar(`${v.bloqueBom(b)}\nfin`).querySelectorAll("figure.hw-bom").length, 1);
  }
});

test("bom: fórmulas y HTML también quedan neutralizados en las columnas adicionales y sus cabeceras", () => {
  const b = ok('referencia,descripcion,cantidad,=cmd,<b>x</b>\nR1,a,2,@SUM(A1),<img src=x onerror=alert(1)>\n');
  const csv = v.csvBom(b);
  assert.match(csv, /"'=cmd","<b>x<\/b>"\r\n/);
  assert.match(csv, /"2","","'@SUM\(A1\)"/, "sin costo la celda sale vacía, no 0");
  const cuerpo = pintar(v.bloqueBom(b));
  assert.equal(cuerpo.querySelector("img, b"), null);
  assert.equal(cuerpo.querySelectorAll("thead th").length, cuerpo.querySelectorAll("tfoot tr > *").length, "el pie cubre todas las columnas");
  let bajado = "";
  montarVisores(cuerpo, v.bloqueBom(b), { proyecto: "uuv", slug: "x", vistaPrevia: false, descargar: (_n, c) => (bajado = c) });
  cuerpo.querySelector("button").click();
  assert.equal(bajado, csv);
});

test("BOM separado por tabuladores (también pegado de una hoja de cálculo) y con «Ref» y «Qnty»", () => {
  const r = v.parsearBom('Ref\tQnty\tValue\tFootprint\n"R1, R2"\t2\t10k; 1%\tR_0402\n');
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.bom.filas, [{ referencia: "R1, R2", descripcion: "10k; 1%", cantidad: 2, costoUnitario: null, subtotal: null, extras: ["R_0402"] }]);
  assert.deepEqual(r.bom.extras, ["Footprint"]);
  assert.equal(v.detectarSeparador("a\tb,c,d"), ",", "un tabulador suelto no gana a las comas");
});
