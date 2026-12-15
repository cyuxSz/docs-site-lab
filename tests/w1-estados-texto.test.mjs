// Lote W1 (portal): la wiki cambió los emojis de estado por la palabra en negrita al inicio de la celda o de la
// leyenda (**En uso**, **Legado**, **Sin uso**, **Falta**). statusBadges (tools/neutralizar.mjs) la convierte en el
// mismo ícono .st que los emojis, con la palabra como aria-label/title y sin que se vea dos veces. Los emojis viejos
// siguen funcionando. Formato real: uuv-docs-lab openwiki/packages/uuv_control.md (tabla «Ejecutables» y leyenda).
import { test } from "node:test";
import assert from "node:assert/strict";

const mod = await import("../tools/neutralizar.mjs").catch(() => ({}));
const statusBadges = (...a) => {
  assert.equal(typeof mod.statusBadges, "function", "falta tools/neutralizar.mjs → statusBadges");
  return mod.statusBadges(...a);
};

const icono = (clase, palabra) => `<span class="st st-${clase}" role="img" aria-label="${palabra}" title="${palabra}"></span>`;
// Texto que se ve: sin etiquetas HTML (aria-label y title no se ven).
const visible = (html) => html.replace(/<[^>]*>/g, "");

const ESTADOS = [
  ["En uso", "en_uso"],
  ["Legado", "legado"],
  ["Sin uso", "sin_uso"],
  ["Falta", "roto"],
];

// ---------- 1. Celda de tabla ----------
test("celda: **Palabra** al inicio de la celda se vuelve el ícono con la palabra como aria-label/title", () => {
  for (const [palabra, clase] of ESTADOS) {
    const out = statusBadges(`| \`x\` | **${palabra}** ningún launch lo usa |`);
    assert.equal(out, `| \`x\` | ${icono(clase, palabra)} ningún launch lo usa |`, palabra);
  }
});

test("celda: la palabra no se ve duplicada (solo queda en aria-label/title)", () => {
  const out = statusBadges("| a | **Sin uso** ningún launch lo usa |");
  assert.ok(!visible(out).includes("Sin uso"), out);
  assert.ok(!out.includes("**Sin uso**"), out);
});

test("celda: solo con la palabra, sin espacios alrededor del | y como primera celda", () => {
  assert.equal(statusBadges("| a | **Falta** |"), `| a | ${icono("roto", "Falta")} |`);
  assert.equal(statusBadges("|a|**Legado**|"), `|a|${icono("legado", "Legado")}|`);
  assert.equal(statusBadges("| **En uso** | b |"), `| ${icono("en_uso", "En uso")} | b |`);
});

test("celda real de la wiki: icono al inicio, el resto (enlaces, código y otra negrita) intacto", () => {
  const fila =
    "| `asmc` | [`asmc.cpp`](../../src/uuv_control/src/asmc.cpp) | [`CMakeLists.txt:102`](../../src/uuv_control/CMakeLists.txt#L102) | **En uso** sim · competencia ([`auto_launch.py:142`](../../src/uuv_master/sim_launch/auto_launch.py#L142)) |";
  assert.equal(statusBadges(fila), fila.replace("**En uso**", icono("en_uso", "En uso")));
  const otra = "| `control_by_size` | x | y | **Sin uso** **En main (rama de desarrollo):** ningún launch lo usa (no existe en `jetsonRobosub`) |";
  assert.equal(statusBadges(otra), otra.replace("**Sin uso**", icono("sin_uso", "Sin uso")));
});

test("celda: la negrita que no está al inicio de la celda no cambia (ni tras un code span ni dentro de un enlace)", () => {
  for (const md of [
    "| a | se marca como **En uso** si hay launch |",
    "| a | `x` **Legado** |",
    "| a | [**Falta**](falta.md) |",
    "| a | ver **Sin uso** |",
  ]) {
    assert.equal(statusBadges(md), md, md);
  }
});

test("celda: solo las cuatro palabras exactas; otra negrita o una variante no cambia", () => {
  for (const md of ["| a | **En usos** x |", "| a | **en uso** x |", "| a | **Faltan** x |", "| a | **Roto** x |", "| a | **En main:** x |"]) {
    assert.equal(statusBadges(md), md, md);
  }
});

test("celda: negrita escapada o dentro de código no cambia", () => {
  for (const md of ["| a | \\*\\*En uso\\*\\* x |", "| a | `**En uso**` x |", "```\n| a | **En uso** x |\n```"]) {
    assert.equal(statusBadges(md), md, md);
  }
});

// ---------- 2. Leyenda ----------
const LEYENDA =
  "**En uso**: se usa en una configuración actual · **Legado**: solo en launches viejos · **Sin uso**: ningún launch lo usa · **Falta**: falta el archivo";

test("leyenda: cada «**Palabra**: explicación» se vuelve ícono + explicación", () => {
  assert.equal(
    statusBadges(LEYENDA),
    `${icono("en_uso", "En uso")} se usa en una configuración actual · ${icono("legado", "Legado")} solo en launches viejos · ` +
      `${icono("sin_uso", "Sin uso")} ningún launch lo usa · ${icono("roto", "Falta")} falta el archivo`,
  );
});

test("leyenda: las palabras no se ven duplicadas y las explicaciones se conservan", () => {
  const v = visible(statusBadges(LEYENDA));
  for (const [palabra] of ESTADOS) assert.ok(!v.includes(`${palabra}:`) && !v.includes(`**${palabra}**`), v);
  for (const expl of ["se usa en una configuración actual", "solo en launches viejos", "ningún launch lo usa", "falta el archivo"]) {
    assert.ok(v.includes(expl), expl);
  }
});

test("leyenda en su contexto: tras una tabla y entre párrafos, y como elemento de lista", () => {
  const md = `| a | b |\n|---|---|\n| x | y |\n\n${LEYENDA}\n\n## Siguiente`;
  const out = statusBadges(md);
  assert.equal((out.match(/class="st st-/g) ?? []).length, 4, out);
  assert.ok(out.endsWith("\n\n## Siguiente"), out);
  const lista = statusBadges("- **Legado**: solo en launches viejos");
  assert.equal(lista, `- ${icono("legado", "Legado")} solo en launches viejos`);
});

test("leyenda: un code span en una explicación no impide convertir los elementos siguientes", () => {
  const out = statusBadges("**En uso**: lo lanza `auto_launch.py` · **Legado**: solo en launches viejos");
  assert.equal(out, `${icono("en_uso", "En uso")} lo lanza \`auto_launch.py\` · ${icono("legado", "Legado")} solo en launches viejos`);
});

// ---------- 3. Negrita en el cuerpo: no cambia ----------
test("cuerpo: la negrita de estado dentro de una frase no cambia", () => {
  for (const md of [
    "- Las tablas de cada paquete marcan como **Sin uso** los ejecutables que ningún launch usa.",
    "Este nodo está **En uso** desde 2024.",
    "Texto `x` **Falta**: algo",
    "Ver la leyenda: **Legado**: solo en launches viejos",
  ]) {
    assert.equal(statusBadges(md), md, md);
  }
});

test("cuerpo: negrita de estado al inicio de un párrafo o elemento sin «:» no cambia", () => {
  for (const md of ["**Falta** el driver del DVL.", "- **En uso** en la competencia de 2025", "## **Legado**", "> **Sin uso** por ahora"]) {
    assert.equal(statusBadges(md), md, md);
  }
});

// ---------- 4. Compatibilidad: emojis viejos ----------
test("emojis viejos: ✅ 🟡 ⚪ ❌ siguen dando el mismo ícono y etiqueta que antes", () => {
  assert.equal(statusBadges("| a | ✅ sim |"), `| a | ${icono("en_uso", "En uso")} sim |`);
  assert.equal(statusBadges("| a | 🟡 viejo |"), `| a | ${icono("legado", "Legado")} viejo |`);
  assert.equal(statusBadges("| a | ⚪️ nada |"), `| a | ${icono("sin_uso", "Sin uso")} nada |`);
  assert.equal(statusBadges("| a | ❌ falta |"), `| a | ${icono("roto", "Roto")} falta |`);
  assert.equal(statusBadges("✅ se usa · 🟡 viejo"), `${icono("en_uso", "En uso")} se usa · ${icono("legado", "Legado")} viejo`);
  assert.equal(statusBadges("`✅`"), "`✅`");
});

test("mezcla: una página con emojis y con palabras convierte ambas una sola vez", () => {
  const out = statusBadges("| a | ✅ sim |\n| b | **Legado** viejo |");
  assert.equal(out, `| a | ${icono("en_uso", "En uso")} sim |\n| b | ${icono("legado", "Legado")} viejo |`);
  assert.equal(statusBadges(out), out, "idempotente: el HTML ya generado no se vuelve a tocar");
});
