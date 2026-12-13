// Lote diag-flujo-animado: bloque ```flujo en las páginas de hardware. Una conexión por línea (`A -> B: sync`, `B -> C, D, E`)
// y el portal dibuja un SVG con cajas, cables y chispas que recorren los cables por turnos, en el orden de las líneas.
// Contrato que fijan estos tests:
//   - `src/lib/flujo.ts` (puro, sin DOM global) exporta
//       parsearFlujo(texto) -> { nodos: string[], lineas: { de: string, a: string[], etiqueta?: string }[] } | null
//       construirFlujo(doc, datos) -> SVGSVGElement
//     El SVG: role="img", <title> «Diagrama de flujo» y <desc> en español enlazados con aria-labelledby (ids únicos por instancia
//     que no salen del texto), viewBox "0 0 W H" con width/height = W/H, un `g.flujo-caja` (rect + text) por nodo en el orden de
//     `nodos`, un `path.flujo-cable` con marker-end por cable (orden: líneas y, dentro, destinos), un `path.chispa` hermano
//     inmediato de cada cable (mismo `d`, pathLength="100", aria-hidden, variables --chispa-*) y un `text.flujo-etiqueta` por
//     cable de una línea con etiqueta. Un turno por LÍNEA: n = líneas, ciclo = máx(4,8 s; 0,6 s × n), retardo = turno × ciclo / n.
//   - `flujo` es un tipo de bloque: `crearRenderizador` emite <figure class="hw-flujo"> con el código de respaldo dentro y
//     `montarVisores` lo cambia por el SVG (lectura y vista previa, idempotente). Si no parsea, se queda como código.
//   - `vistaBloque(html, "flujo", contenido, { editable, doc })` devuelve un <figure class="hw-flujo"> ya construido (o null).
//   - Estilos en `src/styles/flujo.css`, importado en Base.astro. El saneador no admite SVG.
// El editor visual montado (Crepe) y el menú «/» se prueban en diag-flujo-editor.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const F = () => import("../src/lib/flujo.ts");
const H = () => import("../src/lib/hardware-md.ts");
const B = () => import("../src/lib/bloques-md.ts");
const V = () => import("../src/lib/editor-visual.ts");
const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => readFileSync(ruta(rel), "utf8");
const sinComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const NS = "http://www.w3.org/2000/svg";
function ventana() {
  const win = new JSDOM('<!doctype html><html><head></head><body><article class="prose hw-lectura"></article><div class="prose hw-previa"></div></body></html>', {
    url: "https://docs.example/uuv/electronica/",
  }).window;
  win.lectura = win.document.querySelector(".hw-lectura");
  win.previa = win.document.querySelector(".hw-previa");
  return win;
}
const plano = (d) => d && { nodos: [...d.nodos], lineas: d.lineas.map((l) => ({ de: l.de, a: [...l.a], etiqueta: l.etiqueta ?? null })) };
async function svgDe(texto, doc = ventana().document) {
  const { parsearFlujo, construirFlujo } = await F();
  const datos = parsearFlujo(texto);
  assert.ok(datos, `debe parsear: ${JSON.stringify(texto)}`);
  return construirFlujo(doc, datos);
}
const num = (el, a) => {
  const v = Number(el.getAttribute(a));
  assert.ok(Number.isFinite(v), `${a} de <${el.localName}> debe ser un número: ${el.getAttribute(a)}`);
  return v;
};
const cajas = (svg) => [...svg.querySelectorAll("g.flujo-caja")].map((g) => {
  const r = g.querySelector("rect");
  const t = g.querySelector("text");
  assert.ok(r && t, "cada caja lleva un rect y un text");
  return { nombre: t.textContent, x: num(r, "x"), y: num(r, "y"), w: num(r, "width"), h: num(r, "height") };
});
const cajaDe = (svg, nombre) => {
  const c = cajas(svg).find((k) => k.nombre === nombre);
  assert.ok(c, `falta la caja de ${nombre}`);
  return c;
};
const cables = (svg) => [...svg.querySelectorAll("path.flujo-cable")];
const chispas = (svg) => [...svg.querySelectorAll("path.chispa")];
const extremos = (path) => {
  const n = (path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  assert.ok(n.length >= 4, `el cable necesita un trazado: ${path.getAttribute("d")}`);
  return { inicio: [n[0], n[1]], fin: [n[n.length - 2], n[n.length - 1]] };
};
const toca = ([x, y], c, margen = 12) => x >= c.x - margen && x <= c.x + c.w + margen && y >= c.y - margen && y <= c.y + c.h + margen;
const seSolapan = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const segundos = (chispa, nombre) => {
  const v = chispa.style.getPropertyValue(nombre).trim();
  assert.match(v, /^\d+(\.\d+)?s$/, `${nombre} va en segundos con unidad: «${v}»`);
  return parseFloat(v);
};
const cerca = (a, b, mensaje) => assert.ok(Math.abs(a - b) < 1e-3, `${mensaje}: ${a} ≠ ${b}`);

// 16 nodos, 3 líneas con abanico de 5: el caso más ancho y alto que admite el tope de nodos.
const MAXIMO = ["N0 -> N1, N2, N3, N4, N5", "N1 -> N6, N7, N8, N9, N10", "N2 -> N11, N12, N13, N14, N15"].join("\n");

// ---------- 1. parser ----------

test("parsearFlujo: una conexión por línea, etiqueta opcional tras «:» y abanico con comas", async () => {
  const { parsearFlujo } = await F();
  assert.deepEqual(plano(parsearFlujo("A -> B: sync\nB -> C, D, E")), {
    nodos: ["A", "B", "C", "D", "E"],
    lineas: [
      { de: "A", a: ["B"], etiqueta: "sync" },
      { de: "B", a: ["C", "D", "E"], etiqueta: null },
    ],
  });
  assert.deepEqual(plano(parsearFlujo("Sensor -> Jetson: datos\nJetson -> Motores, Luces")).nodos, ["Sensor", "Jetson", "Motores", "Luces"]);
});

test("parsearFlujo: ignora líneas en blanco, recorta espacios, admite CRLF y la flecha sin espacios", async () => {
  const { parsearFlujo } = await F();
  assert.deepEqual(plano(parsearFlujo("\r\n  A->B  \r\n\r\n\t\r\nJetson Nano ->  C ,D  :  i2c  \r\n")), {
    nodos: ["A", "B", "Jetson Nano", "C", "D"],
    lineas: [
      { de: "A", a: ["B"], etiqueta: null },
      { de: "Jetson Nano", a: ["C", "D"], etiqueta: "i2c" },
    ],
  });
  // Los nodos se identifican por su texto exacto: el mismo nombre no se repite en `nodos`.
  assert.deepEqual(plano(parsearFlujo("A -> B\nB -> A\nA -> B")).nodos, ["A", "B"]);
});

test("parsearFlujo: la etiqueta es texto libre (puede llevar «:», «,» y «->») y, vacía, es como no ponerla", async () => {
  const { parsearFlujo } = await F();
  assert.deepEqual(plano(parsearFlujo("A -> B: x: y, z -> w")).lineas, [{ de: "A", a: ["B"], etiqueta: "x: y, z -> w" }]);
  assert.deepEqual(plano(parsearFlujo("A -> B:")).lineas, [{ de: "A", a: ["B"], etiqueta: null }]);
  assert.deepEqual(plano(parsearFlujo("A -> B:   ")).lineas, [{ de: "A", a: ["B"], etiqueta: null }]);
});

test("parsearFlujo: los caracteres raros son texto (<, >, &, comillas, emoji), sin escapar ni recortar", async () => {
  const { parsearFlujo } = await F();
  assert.deepEqual(plano(parsearFlujo(`<Sensor & "IMU"> -> 'Jetson' 🚀: a<b & "c"`)), {
    nodos: ['<Sensor & "IMU">', "'Jetson' 🚀"],
    lineas: [{ de: '<Sensor & "IMU">', a: ["'Jetson' 🚀"], etiqueta: 'a<b & "c"' }],
  });
  const hostil = parsearFlujo("<img src=x onerror=alert(1)> -> </text><script>x</script>");
  assert.deepEqual(plano(hostil).nodos, ["<img src=x onerror=alert(1)>", "</text><script>x</script>"]);
});

test("parsearFlujo: null si una línea no cumple la sintaxis o no hay ninguna conexión", async () => {
  const { parsearFlujo } = await F();
  const malos = [
    "", "   \n\n", "hola", "A", "A -> ", "-> B", "A ->", "A -> B,", "A -> , B", "A -> B,, C",
    "A -> A", "A -> B, A", "A -> B, B", "A -> B -> C", "A: x -> B", "A, B -> C", "A <- B", "A => B", "A - > B",
    "A -> B\nbasura", "A -> B\n# comentario",
  ];
  for (const texto of malos) assert.equal(parsearFlujo(texto), null, `debe ser null: ${JSON.stringify(texto)}`);
  for (const valor of [null, undefined, 7, {}]) assert.equal(parsearFlujo(valor), null, `no es texto: ${String(valor)}`);
});

test("parsearFlujo: topes de 16 líneas, 16 nodos, 6 destinos, 28 caracteres por nodo y 20 por etiqueta", async () => {
  const { parsearFlujo } = await F();
  const idaVuelta = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? "B -> A" : "A -> B")).join("\n");
  assert.equal(parsearFlujo(idaVuelta(16)).lineas.length, 16, "16 líneas caben");
  assert.equal(parsearFlujo(idaVuelta(17)), null, "17 líneas no");
  assert.equal(parsearFlujo(`\n\n${idaVuelta(16)}\n\n\n`).lineas.length, 16, "las líneas en blanco no cuentan");

  assert.equal(parsearFlujo(MAXIMO).nodos.length, 16, "16 nodos caben");
  assert.equal(parsearFlujo(`${MAXIMO}\nN3 -> N16`), null, "17 nodos no");

  assert.equal(parsearFlujo("A -> B, C, D, E, F, G").lineas[0].a.length, 6, "6 destinos caben");
  assert.equal(parsearFlujo("A -> B, C, D, E, F, G, H"), null, "7 destinos no");

  assert.ok(parsearFlujo(`${"x".repeat(28)} -> B`), "28 caracteres de nombre caben");
  assert.equal(parsearFlujo(`${"x".repeat(29)} -> B`), null, "29 en el origen no");
  assert.equal(parsearFlujo(`A -> ${"x".repeat(29)}`), null, "29 en un destino no");
  assert.ok(parsearFlujo(`A -> B: ${"e".repeat(20)}`), "20 caracteres de etiqueta caben");
  assert.equal(parsearFlujo(`A -> B: ${"e".repeat(21)}`), null, "21 no");

  // Los topes cuentan caracteres (puntos de código), no unidades UTF-16: un emoji es uno.
  assert.ok(parsearFlujo(`${"🚀".repeat(28)} -> B: ${"🔋".repeat(20)}`), "28 y 20 emoji caben");
  assert.equal(parsearFlujo(`${"🚀".repeat(29)} -> B`), null);
  assert.equal(parsearFlujo(`A -> B: ${"🔋".repeat(21)}`), null);
});

// ---------- 2. constructor: estructura, accesibilidad y disposición ----------

test("construirFlujo: <svg> con role, viewBox y tamaño natural, <title> y <desc> en español enlazados con aria-labelledby", async () => {
  const doc = ventana().document;
  const svg = await svgDe("A -> B: sync\nB -> C, D, E", doc);
  assert.equal(svg.namespaceURI, NS);
  assert.equal(svg.localName, "svg");
  assert.equal(svg.ownerDocument, doc, "se crea con el documento recibido");
  assert.equal(svg.getAttribute("role"), "img");
  const vb = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  assert.equal(vb.length, 4);
  assert.deepEqual(vb.slice(0, 2), [0, 0]);
  assert.ok(vb[2] > 0 && vb[3] > 0, "viewBox con área");
  assert.equal(num(svg, "width"), vb[2], "ancho natural = ancho del viewBox");
  assert.equal(num(svg, "height"), vb[3]);

  const [titulo, desc] = svg.children;
  assert.equal(titulo.localName, "title", "el <title> es el primer hijo");
  assert.equal(desc.localName, "desc", "y el <desc>, el segundo");
  assert.equal(titulo.textContent, "Diagrama de flujo");
  assert.equal(desc.textContent, "A envía a B (sync). B envía a C, D y E.");
  assert.ok(titulo.id && desc.id);
  assert.equal(svg.getAttribute("aria-labelledby"), `${titulo.id} ${desc.id}`);

  const dos = await svgDe("X -> Y, Z\nZ -> X", doc);
  assert.equal(dos.querySelector("desc").textContent, "X envía a Y y Z. Z envía a X.");
});

test("construirFlujo: los ids son únicos por instancia y no salen del texto del usuario", async () => {
  const doc = ventana().document;
  const texto = "zznodo -> zzotro: zzetiqueta";
  const a = await svgDe(texto, doc);
  const b = await svgDe(texto, doc);
  const ids = (svg) => [svg, ...svg.querySelectorAll("*")].map((e) => e.getAttribute("id")).filter((v) => v !== null);
  const [ia, ib] = [ids(a), ids(b)];
  assert.ok(ia.length >= 3, "título, descripción y punta de flecha llevan id");
  assert.equal(new Set(ia).size, ia.length, "sin ids repetidos dentro del SVG");
  assert.deepEqual(ia.filter((i) => ib.includes(i)), [], "dos diagramas iguales no comparten ningún id");
  for (const id of [...ia, ...ib]) {
    assert.match(id, /^[A-Za-z][A-Za-z0-9_-]*$/, `id sencillo: ${id}`);
    assert.doesNotMatch(id, /zz/i, "el id no deriva del texto");
  }
  // Cada cable apunta a la punta de flecha de SU svg.
  for (const svg of [a, b]) {
    const marca = svg.querySelector("marker");
    assert.ok(marca?.id, "hay un <marker> con id");
    for (const c of cables(svg)) assert.equal(c.getAttribute("marker-end"), `url(#${marca.id})`);
  }
});

test("construirFlujo: una caja por nodo (en orden de aparición), un cable con flecha por conexión y una etiqueta por cable etiquetado", async () => {
  const svg = await svgDe("A -> B: sync\nB -> C, D, E\nE -> A: pwm");
  assert.deepEqual(cajas(svg).map((c) => c.nombre), ["A", "B", "C", "D", "E"]);
  assert.equal(cables(svg).length, 5, "1 + 3 + 1 cables");
  for (const c of cables(svg)) assert.match(c.getAttribute("class"), /^flujo-cable$/);
  assert.deepEqual([...svg.querySelectorAll("text.flujo-etiqueta")].map((t) => t.textContent), ["sync", "pwm"]);
  const abanico = await svgDe("B -> C, D: i2c");
  assert.deepEqual([...abanico.querySelectorAll("text.flujo-etiqueta")].map((t) => t.textContent), ["i2c", "i2c"], "una etiqueta por cable del abanico");
  // Cada cable sale de la caja de origen y llega a la de destino, en el orden líneas → destinos.
  const pares = [["A", "B"], ["B", "C"], ["B", "D"], ["B", "E"], ["E", "A"]];
  cables(svg).forEach((c, i) => {
    const { inicio, fin } = extremos(c);
    assert.ok(toca(inicio, cajaDe(svg, pares[i][0])), `el cable ${i} sale de ${pares[i][0]}: ${c.getAttribute("d")}`);
    assert.ok(toca(fin, cajaDe(svg, pares[i][1])), `el cable ${i} llega a ${pares[i][1]}: ${c.getAttribute("d")}`);
  });
});

test("construirFlujo: capas de izquierda a derecha, filas en orden de aparición, sin solapes y dentro del viewBox", async () => {
  const cadena = await svgDe("A -> B\nB -> C\nC -> D");
  const xs = ["A", "B", "C", "D"].map((n) => cajaDe(cadena, n).x);
  assert.deepEqual([...xs].sort((a, b) => a - b), xs, "cada conexión avanza una capa a la derecha");
  assert.equal(new Set(xs).size, 4);

  const abanico = await svgDe("B -> C, D, E");
  const [c, d, e] = ["C", "D", "E"].map((n) => cajaDe(abanico, n));
  assert.ok(cajaDe(abanico, "B").x < c.x, "el origen queda a la izquierda");
  assert.ok(c.x === d.x && d.x === e.x, "los destinos comparten capa");
  assert.ok(c.y < d.y && d.y < e.y, "y se apilan en el orden en que se escribieron");

  for (const texto of [MAXIMO, "A -> C\nB -> C\nA -> B", "A -> B\nB -> A", "A -> B\nB -> C\nC -> A\nA -> D, E, F", `${"W".repeat(28)} -> ${"M".repeat(28)}, i`]) {
    const svg = await svgDe(texto);
    const [, , ancho, alto] = svg.getAttribute("viewBox").split(/[\s,]+/).map(Number);
    const todas = cajas(svg);
    for (const k of todas) {
      assert.ok(k.w > 0 && k.h > 0);
      assert.ok(k.x >= 0 && k.y >= 0 && k.x + k.w <= ancho && k.y + k.h <= alto, `la caja ${k.nombre} cabe en el viewBox (${texto.slice(0, 20)}…)`);
    }
    for (let i = 0; i < todas.length; i++) for (let j = i + 1; j < todas.length; j++) assert.ok(!seSolapan(todas[i], todas[j]), `${todas[i].nombre} y ${todas[j].nombre} no se solapan (${texto.slice(0, 20)}…)`);
  }
});

test("construirFlujo: el ancho de la caja sale del número de caracteres, con mínimo, y la disposición es determinista", async () => {
  const svg = await svgDe(`a -> bb\nbb -> ${"x".repeat(10)}\nbb -> ${"x".repeat(28)}`);
  const ancho = (n) => cajaDe(svg, n).w;
  assert.equal(ancho("a"), ancho("bb"), "los nombres cortos comparten el ancho mínimo");
  assert.ok(ancho("x".repeat(10)) > ancho("a"));
  assert.ok(ancho("x".repeat(28)) > ancho("x".repeat(10)));
  assert.ok(ancho("x".repeat(28)) >= 28 * 7, "el nombre más largo cabe en su caja (≥ 7 px por carácter)");
  assert.ok(ancho("x".repeat(28)) <= 320, "y la caja tiene tope de ancho");
  const geometria = (s) => JSON.stringify([s.getAttribute("viewBox"), cajas(s), cables(s).map((c) => c.getAttribute("d"))]);
  const texto = "A -> B: sync\nB -> C, D, E\nE -> A";
  assert.equal(geometria(await svgDe(texto)), geometria(await svgDe(texto)));
});

test("construirFlujo: un ciclo no cuelga ni lanza; la arista hacia atrás se dibuja igual", async () => {
  const svg = await svgDe("A -> B\nB -> A");
  assert.equal(cajas(svg).length, 2);
  const [ida, vuelta] = cables(svg);
  assert.ok(ida && vuelta, "dos cables");
  assert.ok(toca(extremos(vuelta).inicio, cajaDe(svg, "B")) && toca(extremos(vuelta).fin, cajaDe(svg, "A")), "la vuelta va de B a A");
  assert.notEqual(ida.getAttribute("d"), vuelta.getAttribute("d"));
  const largo = await svgDe("A -> B\nB -> C\nC -> D\nD -> B\nD -> A");
  assert.equal(cables(largo).length, 5);
});

// ---------- 3. chispas y turnos ----------

test("chispas: cada cable lleva detrás su path.chispa (mismo trazado, pathLength=100, aria-hidden y las tres variables)", async () => {
  const svg = await svgDe("A -> B: sync\nB -> C, D, E");
  assert.equal(chispas(svg).length, 4);
  for (const cable of cables(svg)) {
    const ch = cable.nextElementSibling;
    assert.equal(ch?.localName, "path", "la chispa es el hermano siguiente del cable");
    assert.equal(ch.getAttribute("class"), "chispa", "la clase que anima mermaid-chispa.css, sin otras");
    assert.equal(ch.getAttribute("d"), cable.getAttribute("d"));
    assert.equal(ch.getAttribute("pathLength"), "100");
    assert.equal(ch.getAttribute("aria-hidden"), "true");
    assert.equal(ch.hasAttribute("marker-end"), false, "la chispa no lleva punta de flecha");
    for (const v of ["--chispa-aristas", "--chispa-ciclo", "--chispa-retardo"]) assert.notEqual(ch.style.getPropertyValue(v), "", `falta ${v}`);
  }
  assert.equal(svg.querySelector("animate, animateMotion, animateTransform, set, style, script"), null, "sin SMIL ni <style>: la animación es solo CSS externo");
});

test("chispas: un turno por línea del texto; los cables de un abanico salen a la vez", async () => {
  const svg = await svgDe("A -> B\nB -> C, D, E\nE -> F");
  const ch = chispas(svg);
  assert.equal(ch.length, 5);
  assert.deepEqual(ch.map((c) => c.style.getPropertyValue("--chispa-aristas").trim()), ["3", "3", "3", "3", "3"], "n = número de líneas, no de cables");
  for (const c of ch) cerca(segundos(c, "--chispa-ciclo"), 4.8, "con pocas líneas el ciclo es el mínimo");
  const retardos = ch.map((c) => segundos(c, "--chispa-retardo"));
  [0, 1.6, 1.6, 1.6, 3.2].forEach((r, i) => cerca(retardos[i], r, `retardo de la chispa ${i}`));

  const una = await svgDe("A -> B");
  cerca(segundos(chispas(una)[0], "--chispa-retardo"), 0, "la primera línea sale sin espera");
  assert.equal(chispas(una)[0].style.getPropertyValue("--chispa-aristas").trim(), "1");
});

test("chispas: con muchas líneas el ciclo crece a 0,6 s por línea y los turnos se reparten por igual", async () => {
  const lineas = Array.from({ length: 16 }, (_, i) => (i % 2 ? "B -> A" : "A -> B"));
  const svg = await svgDe(lineas.join("\n"));
  const ch = chispas(svg);
  assert.equal(ch.length, 16);
  ch.forEach((c, i) => {
    assert.equal(c.style.getPropertyValue("--chispa-aristas").trim(), "16");
    cerca(segundos(c, "--chispa-ciclo"), 9.6, "ciclo = 0,6 s × 16");
    cerca(segundos(c, "--chispa-retardo"), i * 0.6, `turno ${i}`);
  });
  const diez = await svgDe(lineas.slice(0, 10).join("\n"));
  cerca(segundos(chispas(diez)[0], "--chispa-ciclo"), 6, "ciclo = 0,6 s × 10");
});

// ---------- 4. seguridad: el texto del usuario solo llega como nodo de texto ----------

const HOSTILES = [
  "<img src=x onerror=alert(1)> -> </text><script>x</script>: </desc><script>y",
  `"><svg onload=alert(1)> -> ' onmouseover='alert(2): javascript:alert(3)`,
  "</title><iframe src=x> -> &lt;script&gt;, <a href=x>: <style>*{}",
].join("\n");
const VETADOS = "script, style, img, image, iframe, object, embed, foreignObject, a, use, animate, animateMotion, animateTransform, set, link, meta";

test("entradas hostiles: no crean elementos ni atributos; el texto se ve tal cual", async () => {
  const win = ventana();
  const doc = win.document;
  const { parsearFlujo } = await F();
  const datos = parsearFlujo(HOSTILES);
  assert.ok(datos, "las tres líneas hostiles parsean como texto");
  const svg = await svgDe(HOSTILES, doc);
  const comprobar = (raiz, donde) => {
    assert.equal(raiz.querySelector(VETADOS), null, `${donde}: sin elementos activos`);
    const usuario = [...datos.nodos, ...datos.lineas.map((l) => l.etiqueta).filter(Boolean)];
    for (const el of raiz.querySelectorAll("*")) {
      for (const a of el.attributes) {
        assert.doesNotMatch(a.name, /^on/i, `${donde}: atributo ${a.name} en <${el.localName}>`);
        assert.doesNotMatch(a.value, /javascript:/i, `${donde}: ${a.name}`);
        for (const t of usuario) assert.ok(!a.value.includes(t), `${donde}: el atributo ${a.name} de <${el.localName}> lleva texto del usuario`);
      }
    }
    assert.deepEqual([...raiz.querySelectorAll("g.flujo-caja text")].map((t) => t.textContent), datos.nodos, `${donde}: los nombres se leen tal cual`);
    assert.equal(raiz.querySelectorAll("g.flujo-caja").length, datos.nodos.length);
    assert.equal(raiz.querySelectorAll("path.flujo-cable").length, 4);
  };
  const caja = doc.createElement("div");
  caja.append(svg);
  comprobar(caja, "DOM construido");
  assert.match(svg.querySelector("desc").textContent, /<img src=x onerror=alert\(1\)> envía a <\/text><script>x<\/script> \(<\/desc><script>y\)\./, "la descripción lleva el texto, no marcado");
  // Ida y vuelta por el serializador (lo que hace Milkdown con la vista previa): sigue sin crear nada.
  const otra = doc.createElement("div");
  otra.innerHTML = caja.innerHTML;
  comprobar(otra, "tras serializar y volver a leer");
});

test("flujo.ts: solo createElementNS/textContent/setAttribute; ni innerHTML ni DOM global ni marcado en cadenas", () => {
  assert.ok(existsSync(ruta("src/lib/flujo.ts")), "falta src/lib/flujo.ts");
  const fuente = sinComentarios(leer("src/lib/flujo.ts"));
  assert.match(fuente, /createElementNS\(/);
  assert.doesNotMatch(fuente, /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment|document\.write|\.write\(|createElement\(/, "sin API que interprete marcado");
  assert.doesNotMatch(fuente, /\b(document|window|globalThis|self)\b/, "sin DOM global: el documento llega por parámetro");
  assert.doesNotMatch(fuente, /<\/?(svg|g|path|rect|text|title|desc|marker|defs|figure)\b/i, "sin plantillas de cadena con marcado");
  assert.doesNotMatch(fuente, /^\s*import\b(?!\s+type\b)/m, "módulo puro: sin dependencias en tiempo de ejecución");
});

test("saneador: no admite SVG; un <svg> o un <figure class=hw-flujo> escritos a mano en el Markdown no pasan", async () => {
  const win = ventana();
  const { crearRenderizador } = await H();
  const { fragmento, html } = crearRenderizador(win, { proyecto: "uuv" });
  const md = [
    "Texto.",
    "",
    '<svg onload="alert(1)" role="img"><title>x</title><path class="chispa" d="M0,0L9,9" pathLength="100" style="--chispa-ciclo:1s"/></svg>',
    "",
    '<figure class="hw-flujo"><svg><script>alert(1)</script></svg></figure>',
    "",
    'Y en línea: <svg><path class="chispa" d="M0,0"/></svg> <b class="hw-flujo">x</b>',
    "",
  ].join("\n");
  const f = fragmento(md);
  assert.equal(f.querySelector("svg, path, figure, script, title, [class], [style], [onload]"), null);
  assert.doesNotMatch(html(md), /<(svg|path|figure|script)\b/i);
  const fuente = leer("src/lib/hardware-md.ts");
  assert.ok(
    fuente.includes('const TAGS = ["a","p","br","hr","h1","h2","h3","h4","h5","h6","strong","em","del","s","code","pre","blockquote","ul","ol","li","table","thead","tbody","tfoot","tr","th","td","img","input","figure","figcaption"];'),
    "la lista de etiquetas admitidas no cambia",
  );
  assert.ok(fuente.includes('const ATTR = ["href","src","alt","title","align","start","type","checked","disabled","class"];'), "la lista de atributos admitidos no cambia");
});

// ---------- 5. lectura y vista previa ----------

const BOM = ["```bom", "referencia,descripcion,cantidad,costo_unitario", "R1,resistencia,1,0.5", "```"].join("\n");
const bloque = (texto) => ["```flujo", texto, "```"].join("\n");
const OPC = (vistaPrevia) => ({ proyecto: "uuv", slug: "electronica", vistaPrevia, descargar() {} });

test("bloques-md: ```flujo válido y de primer nivel es un bloque de tipo «flujo» con los datos del parser", async () => {
  const { localizarBloques } = await B();
  const { parsearFlujo } = await F();
  const { diagramasDe } = await H();
  const md = ["Intro.", "", bloque("A -> B: sync\nB -> C, D"), "", bloque("esto no es un flujo"), "", "> ```flujo", "> X -> Y", "> ```", "", "- ```flujo", "  X -> Y", "  ```", ""].join("\n");
  const hallados = localizarBloques(md);
  assert.deepEqual(hallados.map((h) => h.tipo), ["flujo"], "solo el válido de primer nivel");
  assert.deepEqual(plano(hallados[0].datos), plano(parsearFlujo("A -> B: sync\nB -> C, D")));
  assert.equal(md.slice(hallados[0].inicio, hallados[0].fin), bloque("A -> B: sync\nB -> C, D"));
  assert.deepEqual(diagramasDe(md), [], "no es un diagrama de archivo");
});

test("crearRenderizador: el bloque sale como <figure class=hw-flujo> con el código de respaldo escapado, sin SVG", async () => {
  const win = ventana();
  const { crearRenderizador } = await H();
  const { html, fragmento } = crearRenderizador(win, { proyecto: "uuv" });
  const texto = "<img src=x onerror=alert(1)> -> B & C: sync";
  const salida = html(`${bloque(texto)}\n`);
  assert.ok(salida.startsWith('<figure class="hw-flujo">'), salida.slice(0, 80));
  const f = fragmento(`Antes.\n\n${bloque(texto)}\n\nDespués.\n`);
  const figuras = f.querySelectorAll("figure.hw-flujo");
  assert.equal(figuras.length, 1);
  const codigo = figuras[0].querySelector(":scope > pre > code.language-flujo");
  assert.ok(codigo, "el respaldo es el código fuente dentro de la figura");
  assert.equal(codigo.textContent.trim(), texto, "escapado: se lee tal cual");
  assert.equal(f.querySelector("svg, img, script"), null);
});

test("crearRenderizador: si no parsea, va anidado o no hay proyecto, se queda como código normal", async () => {
  const win = ventana();
  const { crearRenderizador } = await H();
  const { fragmento } = crearRenderizador(win, { proyecto: "uuv" });
  for (const md of [`${bloque("hola")}\n`, `${bloque("A -> A")}\n`, "> ```flujo\n> A -> B\n> ```\n", "- ```flujo\n  A -> B\n  ```\n"]) {
    const f = fragmento(md);
    assert.equal(f.querySelector("figure"), null, md);
    assert.ok(f.querySelector("pre > code.language-flujo"), md);
  }
  const sinProyecto = crearRenderizador(win).fragmento(`${bloque("A -> B")}\n`);
  assert.equal(sinProyecto.querySelector("figure"), null);
  assert.ok(sinProyecto.querySelector("pre > code.language-flujo"));
});

test("montarVisores: cambia el respaldo por el SVG en la lectura y en la vista previa, a partir del bloque y de forma idempotente", async () => {
  const { crearRenderizador, montarVisores } = await H();
  for (const vistaPrevia of [false, true]) {
    const win = ventana();
    const destino = vistaPrevia ? win.previa : win.lectura;
    const md = `# Título\n\n${bloque("A -> B: sync\nB -> C, D")}\n\nTexto.\n`;
    destino.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(md));
    // El SVG sale de los datos del bloque, no de lo que haya en el DOM.
    destino.querySelector("figure.hw-flujo code").textContent = "X -> Y";
    await montarVisores(destino, md, OPC(vistaPrevia));
    const fig = destino.querySelector("figure.hw-flujo");
    assert.equal(fig.children.length, 1, `la figura queda solo con el SVG (vistaPrevia=${vistaPrevia})`);
    const svg = fig.firstElementChild;
    assert.equal(svg.localName, "svg");
    assert.equal(svg.namespaceURI, NS);
    assert.deepEqual(cajas(svg).map((c) => c.nombre), ["A", "B", "C", "D"]);
    assert.equal(chispas(svg).length, 3);
    assert.equal(destino.querySelector("pre"), null, "el código de respaldo desaparece");
    await montarVisores(destino, md, OPC(vistaPrevia));
    await montarVisores(destino, md, OPC(vistaPrevia));
    assert.equal(destino.querySelectorAll("figure.hw-flujo").length, 1);
    assert.equal(destino.querySelectorAll("figure.hw-flujo > svg").length, 1, "sin duplicar al repetir");
    assert.equal(destino.querySelectorAll("path.chispa").length, 3);
    assert.equal(destino.querySelector("figure.hw-flujo").children.length, 1);
  }
});

test("montarVisores: convive con los demás visores y con bloques flujo que no parsean", async () => {
  const win = ventana();
  const { crearRenderizador, montarVisores } = await H();
  const md = [bloque("A -> B"), "", BOM, "", bloque("no parsea"), "", bloque("C -> D, E: pwm"), ""].join("\n");
  win.lectura.replaceChildren(crearRenderizador(win, { proyecto: "uuv" }).fragmento(md));
  await montarVisores(win.lectura, md, OPC(false));
  const figuras = [...win.lectura.querySelectorAll("figure")];
  assert.deepEqual(figuras.map((f) => f.className), ["hw-flujo", "hw-bom", "hw-flujo"]);
  assert.deepEqual(cajas(figuras[0].querySelector("svg")).map((c) => c.nombre), ["A", "B"]);
  assert.deepEqual(cajas(figuras[2].querySelector("svg")).map((c) => c.nombre), ["C", "D", "E"]);
  assert.ok(figuras[1].querySelector("button.hw-bom-exportar"), "el BOM sigue recibiendo su botón");
  assert.equal(win.lectura.querySelectorAll("pre > code.language-flujo").length, 1, "el que no parsea sigue como código");
  const ids = [...win.lectura.querySelectorAll("svg [id]")].map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, "dos diagramas en la misma página no repiten ids");
});

// ---------- 6. vistaBloque (parte pura del editor visual) ----------

test("vistaBloque: «flujo» devuelve un <figure class=hw-flujo> con el SVG, creado con el documento que recibe", async () => {
  const win = ventana();
  const { vistaBloque } = await V();
  const { crearRenderizador } = await H();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  for (const editable of [true, false]) {
    const fig = vistaBloque(html, "flujo", "A -> B: sync\nB -> C, D, E", { editable, doc: win.document });
    assert.ok(fig && typeof fig === "object", "devuelve un elemento, no una cadena");
    assert.equal(fig.ownerDocument, win.document);
    assert.equal(fig.localName, "figure");
    assert.equal(fig.className, "hw-flujo");
    assert.equal(fig.children.length, 1);
    const svg = fig.firstElementChild;
    assert.equal(svg.namespaceURI, NS);
    assert.equal(svg.getAttribute("role"), "img");
    assert.equal(cables(svg).length, 4);
    assert.equal(chispas(svg).length, 4);
    assert.equal(fig.querySelector("button"), null, "sin controles");
  }
  const hostil = vistaBloque(html, "flujo", "titulo: -> <b>: </text><script>x", { editable: true, doc: win.document });
  assert.equal(hostil, null, "«titulo:» lleva «:» en el origen: no parsea");
  const raro = vistaBloque(html, "flujo", "<img src=x onerror=alert(1)> -> <b>: </text><script>x", { editable: true, doc: win.document });
  assert.equal(raro.querySelector(VETADOS), null);
  assert.deepEqual(cajas(raro.firstElementChild).map((c) => c.nombre), ["<img src=x onerror=alert(1)>", "<b>"]);
});

test("vistaBloque: flujo inválido o sin documento da null; los demás lenguajes no cambian", async () => {
  const win = ventana();
  const { vistaBloque } = await V();
  const { crearRenderizador } = await H();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  assert.ok(vistaBloque(html, "flujo", "A -> B", { editable: true, doc: win.document }), "el válido sí se pinta");
  for (const malo of ["", "hola", "A -> A", "A -> B\nbasura"]) assert.equal(vistaBloque(html, "flujo", malo, { editable: true, doc: win.document }), null, JSON.stringify(malo));
  // Este archivo no define `document` global: sin documento no hay con qué construir y no debe lanzar.
  assert.equal(typeof globalThis.document, "undefined");
  assert.equal(vistaBloque(html, "flujo", "A -> B", { editable: true }), null);
  const bom = vistaBloque(html, "bom", "referencia,descripcion,cantidad,costo_unitario\nR1,resistencia,1,0.5", { editable: true });
  assert.equal(typeof bom, "string");
  assert.ok(bom.startsWith('<figure class="hw-bom">'));
  assert.equal(vistaBloque(html, "python", "print(1)", { editable: true, doc: win.document }), null);
  // Desde el lote diag-disenador-reabrir «mermaid» también tiene vista previa: su figura marcador (antes era null).
  assert.equal(vistaBloque(html, "mermaid", "flowchart LR\nA-->B", { editable: true, doc: win.document })?.className, "hw-mermaid-previa");
});

// ---------- 8. estilos y archivos vetados ----------

const RUTA_CSS = "src/styles/flujo.css";
const leerCss = () => {
  assert.ok(existsSync(ruta(RUTA_CSS)), `falta ${RUTA_CSS}`);
  return leer(RUTA_CSS).replace(/\/\*[\s\S]*?\*\//g, "");
};
const reglas = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), cuerpo: m[2] })).filter((r) => !r.selector.startsWith("@"));

test("flujo.css: recuadro sobrio como el de Mermaid y desplazamiento dentro de la figura", () => {
  const css = leerCss();
  const figura = reglas(css).filter((r) => r.selector.split(",").every((s) => /(^|\s)(figure)?\.hw-flujo$/.test(s.trim()))).map((r) => r.cuerpo).join(";");
  assert.ok(figura, "hay una regla para la figura .hw-flujo");
  assert.match(figura, /border:\s*1px\s+solid\s+var\(--line\)/);
  assert.match(figura, /border-radius:\s*8px/);
  assert.match(figura, /background(-color)?:\s*var\(--surface\)/);
  assert.match(figura, /padding:\s*12px/);
  assert.match(figura, /overflow-x:\s*auto/, "a 375 px el diagrama se desplaza dentro de su recuadro");
});

test("flujo.css: solo tokens del tema, selectores bajo .hw-flujo y ninguna animación propia", () => {
  const css = leerCss();
  for (const r of reglas(css)) for (const s of r.selector.split(",")) assert.match(s, /\.hw-flujo\b/, `selector fuera de .hw-flujo: ${s.trim()}`);
  for (const token of ["--line", "--surface", "--text", "--muted"]) assert.match(css, new RegExp(`var\\(${token}\\)`), `usa ${token}`);
  assert.match(css, /\.flujo-caja\b/);
  assert.match(css, /\.flujo-cable\b/);
  assert.match(css, /\.flujo-etiqueta\b/);
  assert.match(css, /\.flujo-cable[^{}]*\{[^{}]*stroke:\s*var\(--muted\)/, "cables en --muted");
  assert.match(css, /\.flujo-cable[^{}]*\{[^{}]*fill:\s*none/, "el cable es un trazo, sin relleno");
  assert.match(css, /\.flujo-etiqueta[^{}]*\{[^{}]*fill:\s*var\(--muted\)/, "etiquetas en --muted");
  assert.match(css, /\.flujo-caja\s+rect[^{}]*\{[^{}]*stroke:\s*var\(--line\)/, "borde de caja en --line");
  assert.match(css, /\.flujo-caja\s+rect[^{}]*\{[^{}]*fill:\s*var\(--(surface|bg)\)/, "relleno de caja con el fondo del tema");
  assert.match(css, /\.flujo-caja\s+text[^{}]*\{[^{}]*fill:\s*var\(--text\)/, "texto de caja en --text");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "sin colores fijos (hex)");
  assert.doesNotMatch(css, /\b(rgba?|hsla?|oklch|lab|lch)\(/i, "sin colores fijos");
  assert.doesNotMatch(css, /:\s*(white|black)\b/i, "sin colores con nombre");
  assert.doesNotMatch(css, /@keyframes|animation|transition/, "la chispa es la del lote padre: aquí no se anima nada");
  assert.doesNotMatch(css, /chispa/, "la chispa no se redefine");
  assert.doesNotMatch(css, /gradient|box-shadow|filter:/, "sin fondos decorativos");
  for (const m of css.matchAll(/font-family:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^(inherit|var\(--[\w-]+\))$/, "la fuente es la de la página");
  assert.doesNotMatch(css, /!important/);
});

test("Base.astro importa flujo.css junto a la hoja de la chispa; global.css no sabe del flujo", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /import\s+["']\.\.\/styles\/flujo\.css["'];/);
  assert.match(base, /import\s+["']\.\.\/styles\/mermaid-chispa\.css["'];/, "la hoja de la chispa sigue importada");
  assert.doesNotMatch(sinComentarios(leer("src/styles/global.css")), /flujo/i);
  const chispa = leer("src/styles/mermaid-chispa.css");
  assert.match(chispa, /svg path\.chispa:not\(#_\)/, "el selector de la chispa no depende del contenedor: vale para .hw-flujo");
  assert.match(chispa, /prefers-reduced-motion:\s*reduce/);
});

// Guarda: el lote no toca archivos de otras ramas ni añade dependencias. Compara con el commit base del lote (el padre de los
// tests); si ese commit no está en el historial (squash, clon superficial) la guarda se salta en vez de fallar.
const BASE = "15393327e7c415809ffde59bb19a36c45a96ccf8";
const VETADOS_RUTAS = ["src/styles/global.css", "src/pages/[project]/[disciplina].astro", "src/scripts/hardware-editor.ts", "src/scripts/diagramas.ts", "app", "tools", "worker", "wrangler.jsonc", "wrangler.toml"];
const git = (...args) => execFileSync("git", args, { cwd: fileURLToPath(ruta(".")), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const hayBase = () => {
  try {
    git("cat-file", "-e", `${BASE}^{commit}`);
    git("merge-base", "--is-ancestor", BASE, "HEAD");
    return true;
  } catch {
    return false;
  }
};

test("guarda: los archivos vetados no cambian respecto a la base del lote y no hay dependencias nuevas", (t) => {
  if (!hayBase()) return t.skip("el commit base del lote no está en este historial");
  const tocados = git("diff", "--name-only", BASE, "--", ...VETADOS_RUTAS.map((r) => `:(literal)${r}`)).split("\n").filter(Boolean);
  assert.deepEqual(tocados, [], "archivos vetados modificados");
  const antes = JSON.parse(git("show", `${BASE}:package.json`));
  const ahora = JSON.parse(leer("package.json"));
  assert.deepEqual(ahora.dependencies, antes.dependencies, "sin dependencias nuevas");
  assert.deepEqual(ahora.devDependencies, antes.devDependencies);
});
