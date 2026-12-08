// Lote quitar-app-rust (a): se retira la app de escritorio. No quedan su carpeta, su workflow ni sus tests propios, y
// ningún archivo versionado lleva identificadores suyos. Ver .factory/spec.md, criterios 1 a 4.
//
// Contrato sobre el texto del árbol versionado (`git ls-files`): no mira `.content/` ni nada que traiga tools/fetch.mjs
// (no está versionado), ni `public/vendor/**` (código de terceros). Busca identificadores de la app, no palabras
// sueltas: «frustum», «thrust» o «@lezer/rust» no cuentan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const raiz = fileURLToPath(new URL("../", import.meta.url));
const existe = (rel) => existsSync(join(raiz, rel));
const ESTE = "tests/quitar-app-rust.test.mjs";

// Identificadores de la app en todo el árbol. `tauri` cubre también `src-tauri` y `tauri.conf.json`.
const IDENTIFICADORES = [
  ["tauri", /tauri/i],
  ["Cargo.toml", /cargo\.toml/i],
];
// Excepciones justificadas, por identificador.
const EXCEPCIONES = new Map([
  // El kit se copia a los repos que documenta el portal y les pide revisar sus manifiestos: un proyecto en Rust tiene Cargo.toml.
  ["Cargo.toml", [/^plantillas\/kit\//]],
]);
const FUERA = [/^public\/vendor\//, /\.(png|jpe?g|webp|ico|gif|woff2?|ttf|otf|glb|pdf|zip)$/i];

// «Rust» como palabra completa, solo en la documentación y en los textos de la interfaz (no en el código en general).
const DOCUMENTACION = [/^README\.md$/, /^docs\//, /^src\/pages\//, /^src\/components\//, /^lib\/[^/]*paginas\.mjs$/];
// Los nombres de paquete con ámbito (`@codemirror/lang-rust`, `@lezer/rust`) son resaltado de sintaxis legítimo.
const PAQUETE = /@[\w.-]+\/[\w.-]+/g;
const PALABRA_RUST = /\brust\b/i;

// Función pura: qué rastros de la app hay en `texto`, que es el contenido de la ruta versionada `ruta`.
export function rastros(ruta, texto) {
  if (ruta === ESTE || FUERA.some((re) => re.test(ruta))) return [];
  const hallados = [];
  for (const [nombre, re] of IDENTIFICADORES) {
    if ((EXCEPCIONES.get(nombre) ?? []).some((ex) => ex.test(ruta))) continue;
    if (re.test(texto)) hallados.push(nombre);
  }
  if (DOCUMENTACION.some((re) => re.test(ruta)) && PALABRA_RUST.test(texto.replace(PAQUETE, ""))) hallados.push("Rust");
  return hallados;
}

function versionados() {
  return execFileSync("git", ["ls-files", "-z"], { cwd: raiz, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split("\0")
    .filter(Boolean);
}

test("la búsqueda distingue: identificadores de la app sí, palabras parecidas y paquetes de terceros no", () => {
  // Positivos.
  assert.deepEqual(rastros("README.md", "Compila con `npm run tauri build`."), ["tauri"]);
  assert.deepEqual(rastros("tools/x.mjs", 'const conf = "app/src-tauri/tauri.conf.json";'), ["tauri"]);
  assert.deepEqual(rastros(".github/workflows/x.yml", "cargo test --manifest-path app/nucleo/Cargo.toml"), ["Cargo.toml"]);
  assert.deepEqual(rastros("docs/guia.md", "La app está escrita en Rust."), ["Rust"]);
  assert.deepEqual(rastros("src/pages/guia/index.astro", "<p>RUST</p>"), ["Rust"]);
  // Negativos.
  assert.deepEqual(rastros("src/lib/panorama.ts", "const frustum = camara.frustum; // thrust, trust"), []);
  assert.deepEqual(rastros("README.md", "Resaltado con `@codemirror/lang-rust` y `@lezer/rust`."), []);
  assert.deepEqual(rastros("src/lib/importar.ts", "// el parser de rust de lezer"), [], "Rust fuera de la documentación no cuenta");
  assert.deepEqual(rastros("package-lock.json", '"node_modules/@lezer/rust": {}'), []);
  assert.deepEqual(rastros("public/vendor/three/three-visor.js", "tauri"), [], "código de terceros fuera");
  assert.deepEqual(rastros("plantillas/kit/PROMPT-WIKI.md", "Revisa `Cargo.toml`."), [], "el kit lista manifiestos de otros proyectos");
  assert.deepEqual(rastros(ESTE, "tauri Cargo.toml"), [], "el propio test");
});

test("c1 · no queda la carpeta app/ (ni versionada ni en disco)", () => {
  const deApp = versionados().filter((p) => p.startsWith("app/"));
  assert.deepEqual(deApp, [], "app/ no debe tener archivos versionados");
  assert.ok(!existe("app"), "la carpeta app/ no debe existir (tampoco salidas de build sin versionar como target/ o node_modules/)");
});

test("c2 · no queda el workflow de la app", () => {
  assert.ok(!existe(".github/workflows/app.yml"), ".github/workflows/app.yml debe borrarse");
});

test("c3 · no quedan los tests que solo cubrían la app de escritorio", () => {
  for (const p of ["tests/app-config.test.mjs", "tests/app-login.test.mjs", "tests/app-sesion.test.mjs"]) {
    assert.ok(!existe(p), `${p} debe borrarse junto con app/`);
  }
});

test("c4 · ningún archivo versionado lleva rastros de la app (tauri, Cargo.toml; Rust en la documentación)", () => {
  const hallazgos = [];
  for (const ruta of versionados()) {
    if (!existe(ruta)) continue; // borrado en el árbol de trabajo y aún sin preparar
    const encontrados = rastros(ruta, readFileSync(join(raiz, ruta), "utf8"));
    if (encontrados.length) hallazgos.push(`${ruta}: ${encontrados.join(", ")}`);
  }
  assert.deepEqual(hallazgos, [], `rastros de la app:\n${hallazgos.join("\n")}`);
});
