// Lote 1b: interfaz de hardware (estático sobre fuentes). Ruta /<proyecto>/<disciplina>/ (shell que carga por la API con
// ?p=<slug>), script empaquetado (CSP por hash, sin inline), DOM seguro, editor, subida directa al Worker (R2),
// comentarios por página y estilos con tokens. La prueba en navegador se hace con `wrangler dev` (ver README).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const exists = (p) => existsSync(new URL(`../${p}`, import.meta.url));
const leer = (p) => {
  assert.ok(exists(p), `falta ${p}`);
  return readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
};
const PAGINA = "src/pages/[project]/[disciplina].astro";
const SCRIPT = "src/scripts/hardware-editor.ts";
const SUBIDAS = "src/scripts/hardware-subidas.ts";

// ---------- ruta ----------
test("[disciplina].astro: getStaticPaths solo para proyectos construidos con disciplinas configuradas", () => {
  const src = leer(PAGINA);
  assert.match(src, /export (async )?function getStaticPaths/);
  assert.match(src, /builtProjects\(\)/);
  assert.match(src, /disciplinas/);
  assert.match(src, /params:\s*\{\s*project:[^}]*disciplina:/);
  assert.doesNotMatch(src, /editores/, "la página no toca la lista de editores");
  assert.doesNotMatch(src, /is:inline|set:html|style=/, "sin inline ni HTML crudo ni estilos en línea");
});

test("[disciplina].astro: Base con projectNav y current=disciplina; datos para el script; reutiliza las barras", () => {
  const src = leer(PAGINA);
  assert.match(src, /<Base\b[^>]*project=\{projectNav\(p\)\}[^>]*current=\{disciplina\}|<Base\b[^>]*current=\{disciplina\}[^>]*project=\{projectNav\(p\)\}/);
  assert.match(src, /data-hw-proyecto=\{p\.id\}/);
  assert.match(src, /data-hw-disciplina=\{disciplina\}/);
  assert.match(src, /class="doc doc-wiki"/);
  assert.match(src, /data-barra="izq"/);
  assert.match(src, /<nav[^>]*class="sidenav"[^>]*id="barra-izq"|<nav[^>]*id="barra-izq"[^>]*class="sidenav"/);
  assert.match(src, /<main id="contenido" tabindex="-1">/);
  assert.match(src, /<script>[^]*import\s+["']\.\.\/\.\.\/scripts\/hardware-editor(\.ts)?["'][^]*<\/script>/);
  assert.match(src, /import\s+["']\.\.\/\.\.\/scripts\/barras(\.ts)?["']/);
});

test("[disciplina].astro: estados con aria-live, vacío con Inicializar, metadatos y controles con nombre accesible", () => {
  const src = leer(PAGINA);
  assert.match(src, /aria-live="polite"/);
  assert.match(src, /Inicializar desde plantilla/);
  for (const t of ["Editar", "Guardar", "Cancelar", "Adjuntar", "Nueva página", "Historial", "Vista previa"]) assert.match(src, new RegExp(t), t);
  assert.match(src, /<textarea[^>]*id="hw-md"/);
  assert.match(src, /<label[^>]*for="hw-md"/);
  assert.match(src, /<input[^>]*type="file"[^>]*id="hw-archivo"|<input[^>]*id="hw-archivo"[^>]*type="file"/);
  // Lote a-editor-qol: el input ya no tiene <label>; lo abre la acción «Adjuntar archivos» del menú «Insertar».
  assert.match(src, /<button[^>]*data-hw-adjuntar[^>]*>\s*Adjuntar archivos\s*<\/button>/);
  assert.match(leer(SCRIPT), /\[data-hw-adjuntar\]/, "el script conecta la acción con #hw-archivo");
  assert.match(src, /<progress\b/);
  assert.match(src, /data-hw-autor/);
  assert.match(src, /data-hw-actualizado/);
  assert.match(src, /data-hw-version/);
  assert.match(src, /<dialog[^>]*id="hw-borrar"/, "confirmación de borrado en <dialog>");
  assert.match(src, /<dialog[^>]*id="hw-nueva"/, "crear página: diálogo con título");
  assert.match(src, /role="alert"/, "errores anunciados");
});

test("[disciplina].astro: comentarios con clave por página que el script fija antes de cargarlos", () => {
  const src = leer(PAGINA);
  assert.match(src, /import Comentarios from "\.\.\/\.\.\/components\/Comentarios\.astro"/);
  assert.match(src, /<Comentarios\b[^>]*pagina=/);
  const js = leer("src/scripts/hardware-lectura.ts");
  assert.match(js, /clavePagina\(/);
  assert.match(js, /dataset\.pagina\s*=/);
  assert.match(js, /await import\(\s*["']\.\/comentarios(\.ts)?["']\s*\)/, "comentarios se importan después de fijar data-pagina");
  assert.doesNotMatch(leer(PAGINA), /scripts\/comentarios/, "no se importan de forma estática en la página");
});

// ---------- script ----------
test("hardware-editor.ts: lógica en src/lib/hardware-editor.ts; fetch same-origin sin caché a /api/hardware/", () => {
  const js = leer(SCRIPT) + leer("src/scripts/hardware-nueva.ts") + leer("src/scripts/hardware-historial.ts") + leer(SUBIDAS) + leer("src/scripts/hardware-indice.ts");
  assert.match(js, /from\s+["']\.\.\/lib\/hardware-editor(\.ts)?["']/);
  assert.match(js, /\/api\/hardware\//);
  assert.match(js, /credentials:\s*["']same-origin["']/);
  assert.match(js, /cache:\s*["']no-store["']/);
  assert.match(js, /\.editable\b/, "usa `editable` del índice");
  assert.equal((js.match(/editores/g) ?? []).length, 1, "los editores solo se usan para decir a quién pedir permiso");
  assert.match(js, /pPermiso\.textContent = [^;]*textoPermiso\(r\.json\.editores\)/, "entran como texto");
  for (const a of ["inicializar", "crear", "reordenar", "restaurar"]) assert.match(js, new RegExp(`accion:\\s*["']${a}["']`), a);
  assert.match(js, /"PUT"/);
  assert.match(js, /"DELETE"/);
  assert.match(js, /revisiones=1|revisiones:\s*["']1["']/);
  assert.match(js, /version/);
});

test("hardware-editor.ts: DOM seguro; el HTML (renderizado y saneado en el navegador, M2b) entra en un único punto", () => {
  const js = [
    SCRIPT,
    "src/scripts/hardware-pintar.ts",
    "src/scripts/hardware-insertar.ts",
    "src/scripts/hardware-indice.ts",
    "src/scripts/hardware-historial.ts",
    SUBIDAS,
    "src/scripts/hardware-diagramas.ts",
    "src/scripts/hardware-conflicto.ts",
    "src/scripts/hardware-lectura.ts",
    "src/scripts/hardware-referencias.ts",
    "src/scripts/hardware-vista-lector.ts",
  ].map(leer).join("\n");
  assert.doesNotMatch(js, /\.innerHTML\s*=|outerHTML|insertAdjacentHTML|document\.write|new DOMParser/);
  assert.equal((js.match(/\.fragmento\(/g) ?? []).length, 1, "un único punto de entrada de HTML");
  assert.match(js, /textContent/);
});

test("hardware-editor.ts: el error de guardado sale de resultadoGuardado (409 conserva el texto; ver fase1b-cubic.test.mjs)", () => {
  // C2a: la firma pasa el cuerpo y el fallo (409 candado / versión, timeout); ver c2a-api-cliente.test.mjs.
  assert.match(leer(SCRIPT), /resultadoGuardado\(r\.status,\s*r\)\.mensaje/);
});

test("hardware-editor.ts: subida directa al Worker (XHR a urlSubidaDirecta, octet-stream, progreso), sin @vercel/blob ni rutaBlob", () => {
  const js = leer(SCRIPT) + leer(SUBIDAS) + leer("src/scripts/hardware-insertar.ts");
  assert.doesNotMatch(js, /@vercel\/blob/, "sin el SDK de Vercel Blob");
  assert.doesNotMatch(js, /\bupload\(|handleUploadUrl|clientPayload|rutaBlob/, "sin la subida de Vercel Blob");
  assert.match(js, /urlSubidaDirecta\(/);
  assert.match(js, /["']Content-Type["'],\s*["']application\/octet-stream["']/);
  assert.match(js, /upload\.onprogress/);
  assert.match(js, /crypto\.randomUUID\(\)/);
  assert.match(js, /validarArchivo\(/);
  assert.match(js, /enlaceArchivo\(/);
  assert.match(js, /["']paste["']/);
  assert.match(js, /["']drop["']/);
  assert.match(js, /["']dragover["']/);
});

// ---------- comentarios abiertos ----------
test("panel de comentarios: enlaza los hilos de hardware a /<p>/<disc>/?p=<slug> (data-disciplinas)", () => {
  assert.match(leer("src/pages/[project]/comentarios.astro"), /data-disciplinas=/);
  const panel = leer("src/scripts/panel-comentarios.ts");
  assert.match(panel, /dataset\.disciplinas/);
  assert.match(panel, /enlaceHilo\([^)]*,[^)]*,[^)]*\)/);
});

// ---------- estilos ----------
test("global.css: reglas .hw-* con tokens (sin colores fijos), foco visible y ajuste a 375 px", () => {
  const css = leer("src/styles/global.css");
  const reglas = css.split("\n").filter((l) => /\.hw-/.test(l));
  assert.ok(reglas.length > 0, "faltan reglas .hw-* en global.css");
  for (const l of reglas) assert.doesNotMatch(l, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `usa tokens: ${l.trim()}`);
  assert.match(css, /\.hw-[a-z-]+[^{]*:focus-visible/);
  assert.match(css, /@media \(max-width: (4[0-9]{2}|[5-8][0-9]{2})px\)\s*\{[^]*?\.hw-/);
});

// ---------- correcciones de la verificación en navegador ----------
test("script: inicialización idempotente, listeners con señal de aborto y preguntar() siempre se resuelve", () => {
  const src = leer(SCRIPT);
  assert.match(src, /__hwCtl\?\.abort\(\)/, "la instancia anterior se limpia");
  assert.match(src, /astro:before-swap/);
  const fuera = src.split(/\r?\n/).filter((l) => !/const escuchar|astro:before-swap/.test(l)).join("\n");
  assert.doesNotMatch(fuera, /\.addEventListener\(/, "fuera de preguntar() todo listener pasa por escuchar()");
  const preg = leer("src/scripts/hardware-preguntar.ts");
  assert.match(preg, /fin\(true\)/);
  assert.match(preg, /senal\.aborted/);
  assert.match(preg, /catch\s*\{\s*fin\(false\)/, "showModal que falla no deja la promesa colgada");
});

test("script: los cortes de subida usan alAbortar (escuchar con { signal } no dispara al abortar la propia señal)", () => {
  const src = leer(SCRIPT) + leer(SUBIDAS);
  // Tras quitar Vercel Blob (criterio 8) quedan dos cortes: la señal de la página corta la subida
  // y el corte de la subida aborta el XHR directo al Worker.
  assert.equal((src.match(/alAbortar\((senal|corte|corte\.signal),/g) ?? []).length, 2, "dos puntos con alAbortar");
  for (const ancla of ["alAbortar(corte, () => xhr.abort())", "alAbortar(senal, () => corte.abort())"]) {
    assert.ok(src.includes(ancla), ancla);
  }
  assert.doesNotMatch(src, /escuchar\(senal,\s*"abort"/);
  assert.doesNotMatch(src, /escuchar\(corte[^)]*"abort"/);
});

test("script: cada acción limpia el estado aria-live al empezar", () => {
  const src = leer(SCRIPT) + leer(SUBIDAS) + leer("src/scripts/hardware-indice.ts");
  for (const ancla of ['escuchar(form, "submit"', "escuchar(btnBorrar", 'accion: "reordenar"', "async function subir"]) {
    const i = src.indexOf(ancla);
    assert.ok(i > 0, ancla);
    assert.match(src.slice(Math.max(0, i - 200), i + 400), /mostrarEstado\(""\)/, `${ancla} limpia el estado`);
  }
});

test("script: la subida nunca falla en silencio (todo en try/catch, aborta sin avance, limpia progreso)", () => {
  const src = leer(SCRIPT) + leer(SUBIDAS);
  const sub = /async function subir\(archivo[^]*?\r?\n  \}\r?\n/.exec(src)?.[0] ?? "";
  assert.match(sub, /try \{[^]*validarArchivo[^]*subirDirecto\([^]*catch \(err\)[^]*errorEditor\([^]*finally/);
  // Cancelar aborta la subida en curso: la señal de la página corta el controlador y su signal llega a subirDirecto().
  assert.match(sub, /const corte = new AbortController\(\)/);
  assert.match(sub, /alAbortar\(senal, \(\) => corte\.abort\(\)\)[^]*subirDirecto\(archivo, id, corte\.signal,/);
  assert.match(sub, /setTimeout\([^]*corte\.abort\(\)[^]*SIN_AVANCE_MS/, "sin avance se aborta");
  const directo = /function subirDirecto\([^]*?\r?\n  \}\r?\n/.exec(src)?.[0] ?? "";
  assert.match(directo, /alAbortar\(corte, \(\) => xhr\.abort\(\)\)[^]*if \(corte\.aborted\)[^]*xhr\.send\(/, "el XHR se aborta con el corte y no se envía si ya estaba abortado");
  assert.match(sub, /progreso\.value = 0;\s*progreso\.hidden = true/);
});

// Menos ruido 2: «¿Cómo se actualiza?» salió del pie y vive en /acerca/ (con las dos variantes: repo y disciplinas).
test("Acerca de: la explicación de disciplinas no dice que todo vive en openwiki/; las pestañas llevan la activa a la vista", () => {
  const base = leer("src/layouts/Base.astro");
  assert.match(base, /esDisciplina/);
  assert.match(leer("src/pages/acerca.astro"), /se edita en la propia web/);
  assert.match(base, /\.ptabs a\[aria-current\]"\)[^]*scrollLeft[^]*prefers-reduced-motion/);
});

test("hardware-editor.ts: el DELETE envía { pagina, version } y decide con resultadoBorrado", () => {
  const js = leer(SCRIPT);
  assert.match(js, /api\("DELETE",\s*\{\s*cuerpo:\s*\{\s*pagina:\s*slug,\s*version:\s*pagina\.version\s*\}\s*\}\)/);
  assert.match(js, /resultadoBorrado\(r\.status\)/);
});

// ---------- subida: capacidades y cancelación ----------
test("hardware-editor: sube siempre directo (sin consultar capacidades ni modo 'blob'); subir() cancelable; abort previo a send", () => {
  const src = leer(SCRIPT) + leer(SUBIDAS);
  assert.doesNotMatch(src, /modoDeSubida|modoSubida|capacidades=1/, "un solo modo de subida: ya no se pregunta al servidor");
  assert.doesNotMatch(src, /["']blob["']/, "sin el modo 'blob'");
  assert.match(src, /SIN_AVANCE_MS/, "la subida conserva el límite de inactividad");
  assert.match(src, /subirDirecto\(archivo, id, corte\.signal/, "subir() pasa su señal de corte a la subida directa");
  assert.match(src, /if \(corte\.aborted\) return reject\(new TypeError\("abortado"\)\)/, "abort previo a send rechaza");
  assert.doesNotMatch(src, /if \(corte\.aborted\) return xhr\.abort\(\)/);
});

test("alAbortar: dispara al abortar la señal; con { signal: senal } sobre la propia senal no dispararía", async () => {
  const { alAbortar } = await import("../src/lib/hardware-editor.ts");
  const a = new AbortController();
  let n = 0;
  alAbortar(a.signal, () => n++);
  a.abort();
  assert.equal(n, 1);
  const ya = AbortSignal.abort();
  alAbortar(ya, () => n++);
  assert.equal(n, 2, "señal ya abortada: se ejecuta de inmediato");
  const b = new AbortController();
  let roto = 0;
  b.signal.addEventListener("abort", () => roto++, { signal: b.signal });
  b.abort();
  assert.equal(roto, 0, "el patrón anterior nunca se ejecutaba");
});
