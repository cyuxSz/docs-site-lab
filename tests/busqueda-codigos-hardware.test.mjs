// «Coincidencias exactas» en Electrónica y Mecánica: qué sección nombra el código, con sus permisos, con y sin conexión.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { JSDOM } from "jsdom";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { MAX_PAGINAS, textoPlano } from "../lib/buscar-hardware.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { MAX_CODIGOS, unirCoincidencias } from "../src/lib/busqueda-codigos.ts";
import { estadoDescarga, filasCodigoHardware, textoEstado } from "../src/lib/busqueda-hardware.ts";
import { buscarEnDescarga, hayIndiceDescargado } from "../src/lib/codigos-descargados.ts";
import { anclasDe, codigoDeConsulta, hallarCodigo, seccionesDeHardware } from "../src/lib/codigos-hardware.ts";
import { anclarEncabezados, crearRenderizador } from "../src/lib/hardware-md.ts";
import { crearD1 } from "./fixtures/d1-sqlite.mjs";

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const MD = `Lee **\`/pose\`**\`/joy\` y uuv\\_control.

## Conexiones

| Señal | Registro |
|---|---|
| Estado | 0x1F |

> ### Nota
> - usa [nav2_bringup](https://x.y/otro_paquete) y ![foto_oculta](u)

\`\`\`bom
referencia,descripcion,cantidad,costo_unitario
U1,Sensor INA219 de corriente,1,5
\`\`\`

## Conexiones

\`\`\`c
int id = 0x2A;
\`\`\`

\`\`\`kicad
archivo: ${UUID}
titulo: placa_potencia
\`\`\`
`;

test("secciones: tablas, citas, materiales, código y visores; sin imágenes, direcciones ni identificadores de archivos", () => {
  const s = seccionesDeHardware("Placa STM32F4", MD);
  assert.deepEqual(s, [
    { ancla: "", seccion: "", codigos: ["STM32F4", "/pose", "/joy", "uuv_control"] },
    { ancla: "s-conexiones", seccion: "Conexiones", codigos: ["0x1F"] },
    { ancla: "s-nota", seccion: "Nota", codigos: ["nav2_bringup", "INA219"] },
    { ancla: "s-conexiones-2", seccion: "Conexiones", codigos: ["0x2A", "placa_potencia"] },
  ]);
  assert.ok(!JSON.stringify(s).includes("foto_oculta") && !JSON.stringify(s).includes("0f8fad5b"));
});

test("un código: lo igual gana a lo que empieza así, y se encuentra aunque el editor lo escriba con barra", () => {
  assert.deepEqual(hallarCodigo("P", "/pose_x\n\n## Dos\n\n/pose", "/pose"), { ancla: "s-dos", seccion: "Dos", codigo: "/pose", igual: true });
  assert.equal(hallarCodigo("P", "/pose_x", "/pose").igual, false);
  assert.equal(hallarCodigo("P", "uuv\\_control", "uuv_control").codigo, "uuv_control");
  assert.deepEqual(hallarCodigo("P", "STM**32**F4", "stm32f4"), hallarCodigo("P", "STM32F4", "stm32f4"));
  assert.equal(hallarCodigo("P", "/_cmd_", "/cmd")?.codigo, "/cmd");
  assert.equal(hallarCodigo("P", "nada", "/pose"), null);
  assert.equal(textoPlano("usa nav2\\_bringup y \\# esto"), "usa nav2_bringup y esto");
  for (const t of ["", "motor", "ab", "INA219 corriente", "/pose y"]) assert.equal(codigoDeConsulta(t), null, t);
  for (const t of ["/pose", "0x1F", "INA219", " uuv_control "]) assert.equal(codigoDeConsulta(t), t.trim().toLowerCase(), t);
});

test("las anclas de la página son las del buscador, con encabezados repetidos, en citas y sin letras", () => {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const md = `${MD}\n# ¿?\n\nTítulo **con** \`marca_x\`\n---\n`;
  const frag = crearRenderizador(window, { proyecto: "uuv" }).fragmento(md);
  anclarEncabezados(frag, md);
  const ids = [...frag.querySelectorAll("h1, h2, h3")].map((h) => h.id);
  assert.deepEqual(ids, anclasDe(md));
  assert.deepEqual(ids, ["s-conexiones", "s-nota", "s-conexiones-2", "s-seccion", "s-titulo-con-marca-x"]);
  const enlazadas = seccionesDeHardware("P", md).map((s) => s.ancla).filter(Boolean);
  assert.ok(enlazadas.every((a) => ids.includes(a)));
  window.close();
});

// ---------- API ----------
const SECRETO = "s".repeat(40);
const galleta = (login) => {
  const cuerpo = Buffer.from(JSON.stringify({ login, exp: Date.now() + 864e5 })).toString("base64url");
  return `docs_session=${encodeURIComponent(`${cuerpo}.${createHmac("sha256", SECRETO).update(cuerpo).digest("base64url")}`)}`;
};
async function montar(areas) {
  const env = { SESSION_SECRET: SECRETO, DB: crearD1() };
  const almacen = clienteD1(env.DB);
  for (const [area, lista] of Object.entries(areas)) {
    const [proyecto, disciplina] = area.split("/");
    await almacen.exec([
      ["SET", `hw:${proyecto}:${disciplina}:indice`, JSON.stringify(lista.map(([slug, titulo]) => ({ slug, titulo })))],
      ...lista.map(([slug, titulo, md]) => ["HSET", `hw:pag:${proyecto}:${disciplina}:${slug}`, "titulo", titulo, "md", md]),
    ]);
  }
  const pedidos = [];
  const handler = crearHandler({
    env,
    redis: { ...almacen, exec: (cmds, anexar) => (pedidos.push(...cmds), almacen.exec(cmds, anexar)) },
    proyectos: [
      { id: "abierto", name: "Abierto · sw", disciplinas: { electronica: {}, mecanica: {} } },
      { id: "secreto", name: "Secreto", disciplinas: { electronica: {} } },
    ],
    restringidos: { secreto: ["Jefa"] },
  });
  const buscar = async (texto, login = "ana") => {
    const r = await handler(new Request(`https://docs.ejemplo/api/hardware/?${new URLSearchParams({ buscar: texto })}`, { headers: login ? { cookie: galleta(login) } : {} }));
    return { status: r.status, json: await r.json() };
  };
  return { buscar, pedidos, db: env.DB };
}

test("API: dice página y sección, primero lo igual aunque esté en la última; una búsqueda corriente no trae códigos", async () => {
  const muchas = Array.from({ length: 30 }, (_, i) => [`p${i}`, `Hoja ${i}`, `/pose_${i}`]);
  const { buscar } = await montar({ "abierto/electronica": muchas, "abierto/mecanica": [["placa", "Placa", MD]] });
  let r;
  for (let i = 0; i < 5; i++) {
    r = (await buscar("/POSE")).json;
    if (!r.parcial) break;
  }
  assert.equal(r.parcial, false);
  const { codigos } = r;
  assert.equal(codigos.total, 31);
  assert.equal(codigos.paginas.length, MAX_CODIGOS);
  assert.deepEqual(codigos.paginas[0], { proyecto: "abierto", nombre: "Abierto · sw", disciplina: "mecanica", slug: "placa", titulo: "Placa", ancla: "", seccion: "", codigo: "/pose", igual: true });
  assert.deepEqual(filasCodigoHardware((await buscar("0x2a")).json.codigos).filas, [
    { titulo: "Placa", href: "/abierto/mecanica/?p=placa#s-conexiones-2", origen: "0x2A", extracto: "Abierto · Mecánica · Conexiones", igual: true },
  ]);
  assert.equal((await buscar("INA219")).json.codigos.total, 1, "solo está en la lista de materiales");
  assert.equal("codigos" in (await buscar("hoja")).json, false);
});

test("API: un proyecto restringido no se nota ni se lee, y sin sesión no hay nada", async () => {
  const con = await montar({ "abierto/electronica": [["a", "A", "/pose"]], "secreto/electronica": [["s", "S", "/pose y 0x99"]] });
  const sin = await montar({ "abierto/electronica": [["a", "A", "/pose"]] });
  for (const t of ["/pose", "0x99"]) assert.deepEqual(await con.buscar(t), await sin.buscar(t), t);
  assert.ok(con.pedidos.every((c) => !JSON.stringify(c).includes("secreto")));
  assert.equal((await con.buscar("0x99", "jefa")).json.codigos.total, 1);
  assert.equal((await con.buscar("/pose", null)).status, 401);
});

test("API: sin migrar el tope también vale para los códigos", async () => {
  const { buscar, pedidos, db } = await montar({ "abierto/electronica": Array.from({ length: MAX_PAGINAS + 5 }, (_, i) => [`p${i}`, `H ${i}`, i > MAX_PAGINAS ? "/aguja" : "paja"]) });
  db.sqlite.exec("DROP TABLE indice_hardware");
  const { codigos, parcial } = (await buscar("/aguja")).json;
  assert.deepEqual([codigos.total, parcial], [0, true]);
  assert.equal(pedidos.filter((c) => c[0] === "HGET").length, MAX_PAGINAS);
});

test("aunque sobren resultados de texto puede faltar el código exacto", async () => {
  const paginas = Array.from({ length: MAX_PAGINAS + 1 }, (_, i) => [`p${i}`, "Hoja", i === MAX_PAGINAS ? "/pose" : "/pose_0"]);
  const { buscar, db } = await montar({ "abierto/electronica": paginas });
  db.sqlite.exec("DROP TABLE indice_hardware"); // sin migrar: con el índice se miran todas
  const { hayMas, parcial, codigos } = (await buscar("/pose")).json;
  assert.deepEqual([hayMas, parcial, codigos.total], [true, true, MAX_PAGINAS]);
});

test("el aviso de búsqueda parcial se conserva con solo códigos y sin conexión", () => {
  assert.match(textoEstado(0, false, true, 1), /Solo en las coincidencias exactas.*No se pudo revisar todo/);
  assert.equal(textoEstado(0, false, false, 1), "Solo en las coincidencias exactas.");
  assert.match(estadoDescarga(true), /Sin conexión.*No se pudo revisar todo/);
  assert.doesNotMatch(estadoDescarga(false), /No se pudo revisar todo/);
});

test("D1: paridad con la lectura directa en orden, extractos, códigos exactos y prefijos", async () => {
  const areas = {
    "abierto/electronica": [
      ["caja", "Caja", "Árbol ".repeat(3400) + "batería y regulador. \n\n/pose_x\n\n## Dos\n\n/pose"],
      ["placa", "Placa STM32F4", MD],
      ["oculto", "Otro", "```c\n0x2A\n```\n\n[letras](https://x.y/otro_paquete)"],
      ["largo", "Muy largo", "ñ".repeat(70) + " %_ "],
    ],
    "abierto/mecanica": [["pose", "Lista /pose", "Sellada."], ["negrita", "Micro", "STM**32**F4"], ["bateria", "Batería", "Regulador. /pose_extra"]],
  };
  const actual = await montar(areas);
  const anterior = await montar(areas);
  anterior.db.sqlite.exec("DROP TABLE indice_hardware");
  for (const texto of ["bateria", "BATERÍA regulador", "0x2A", "/pose", "/pos", "uuv_control", "otro_paquete", "INA219", "STM32", "STM32F4", "placa_potencia", "ñ".repeat(70), "%_", "no aparece"]) {
    const esperado = await anterior.buscar(texto);
    assert.equal(esperado.status, 200);
    assert.deepEqual(await actual.buscar(texto), esperado, texto);
  }
  assert.equal(actual.db.sqlite.prepare("SELECT count(*) AS n FROM indice_hardware").get().n, 7);
});

// ---------- Navegador ----------
test("filas: lo mal formado se descarta y un ancla ajena no entra en el enlace", () => {
  assert.deepEqual(filasCodigoHardware(undefined), { filas: [], total: 0 });
  const base = { proyecto: "uuv", disciplina: "electronica", slug: "a", titulo: "A", codigo: "/x", seccion: "A" };
  const { filas } = filasCodigoHardware({ paginas: [null, { ...base, proyecto: "//malo" }, { ...base, codigo: 1 }, { ...base, ancla: '"><img>' }], total: "9" });
  assert.deepEqual(filas, [{ titulo: "A", href: "/uuv/electronica/?p=a", origen: "/x", extracto: "uuv · Electrónica", igual: false }]);
});

test("juntas: primero lo igual, y con muchas páginas de la wiki el hardware conserva su sitio", () => {
  const f = (titulo, igual) => ({ titulo, igual, href: "/", origen: "", extracto: "" });
  const lista = (...filas) => ({ filas, total: filas.length });
  const titulos = (a, b) => unirCoincidencias(a, b).filas.map((x) => x.titulo).join("");
  assert.equal(titulos(lista(f("a", true), f("b", false)), lista(f("H", true), f("I", false))), "aHbI");
  const seis = lista(...[..."abcdef"].map((t) => f(t, true)));
  assert.equal(titulos(seis, lista(f("H", true))), "abcdeH");
  assert.equal(titulos(seis, lista(f("H", false))), "abcdef");
  assert.equal(unirCoincidencias(seis, lista(f("H", true))).total, 7);
});

test("sin conexión: busca en la descarga y solo lee por el service worker", async () => {
  const ORIGEN = "https://docs.ejemplo";
  const api = `${ORIGEN}/api/hardware/?proyecto=uuv&disciplina=electronica`;
  const guardado = {
    [api]: { paginas: [{ slug: "placa", titulo: "Placa" }, { slug: "borrada", titulo: "B" }] },
    [`${api}&pagina=placa`]: { pagina: { slug: "placa", titulo: "Placa", md: MD } },
  };
  const caches = (nombre) => ({ keys: async () => [nombre], open: async () => ({ keys: async () => [`${ORIGEN}/uuv/`, ...Object.keys(guardado)].map((url) => ({ url })) }) });
  const pedidas = [];
  const pedir = async (u) => {
    pedidas.push(u);
    const cuerpo = guardado[new URL(u, ORIGEN).href];
    if (!cuerpo) throw new TypeError("sin red");
    return Response.json(cuerpo);
  };
  const deps = { caches: caches("vtdocs-descarga-0123456789abcdef-1"), pedir, origen: ORIGEN };
  const { filas, total } = filasCodigoHardware(await buscarEnDescarga("0x2A", deps));
  assert.equal(total, 1);
  assert.deepEqual([filas[0].href, filas[0].extracto], ["/uuv/electronica/?p=placa#s-conexiones-2", "uuv · Electrónica · Conexiones"]);
  assert.ok(pedidas.every((u) => u.startsWith("/api/hardware/?proyecto=uuv&disciplina=electronica")));
  // «borrada» no se pudo leer: falta por mirar. Con un 404 se sabe que ya no está.
  const conEstado = (status) => buscarEnDescarga("0x2A", { ...deps, pedir: async (u) => (u.includes("pagina=borrada") ? new Response("", { status }) : pedir(u)) });
  assert.deepEqual([(await buscarEnDescarga("0x2A", deps)).parcial, (await conEstado(503)).parcial, (await conEstado(404)).parcial], [true, true, false]);
  const corte = new AbortController();
  assert.equal(await buscarEnDescarga("0x2A", { ...deps, signal: corte.signal, pedir: async (u) => (u.includes("pagina=") && corte.abort(), pedir(u)) }), null, "cancelada en el único lote");
  const corteAntes = new AbortController();
  assert.equal(await buscarEnDescarga("0x2A", { ...deps, signal: corteAntes.signal, pedir: async () => (corteAntes.abort(), Response.json({ paginas: [] })) }), null, "cancelada al leer el índice");
  assert.equal(await buscarEnDescarga("motor", deps), null, "una palabra corriente no se busca");
  assert.equal(await buscarEnDescarga("0x2A", { ...deps, caches: caches("vtdocs-paginas-4") }), null, "sin descarga");
  guardado[api].paginas = Array.from({ length: MAX_PAGINAS + 1 }, (_, i) => ({ slug: i === MAX_PAGINAS ? "placa" : `p${i}` }));
  const parcial = await buscarEnDescarga("0x2A", deps);
  assert.deepEqual([parcial.total, parcial.parcial], [0, true]);
  // Al cambiar la consulta se deja de leer: ni un lote más.
  const control = new AbortController();
  pedidas.length = 0;
  const cortada = await buscarEnDescarga("0x2A", { ...deps, signal: control.signal, pedir: async (u, i) => {
    assert.equal(i.signal, control.signal);
    if (u.includes("pagina=")) control.abort();
    return pedir(u);
  } });
  assert.equal(cortada, null);
  assert.equal(pedidas.filter((u) => u.includes("pagina=")).length, 20);
  // Copia vencida: el service worker no entrega nada.
  assert.equal(await buscarEnDescarga("0x2A", { ...deps, pedir: async () => { throw new TypeError("sin red"); } }), null);
});

test("hayIndiceDescargado: solo con el índice de Pagefind en una descarga vigente", async () => {
  const ORIGEN = "https://docs.example";
  const entrada = `${ORIGEN}/pagefind/pagefind-entry.json`;
  const caches = (nombre, urls, nota = {}) => ({ keys: async () => [nombre], open: async () => ({ keys: async () => urls.map((url) => ({ url })), match: async () => nota && Response.json(nota) }) });
  const pedir = async (u) => (u === entrada ? Response.json({}) : Response.error());
  const deps = { caches: caches("vtdocs-descarga-0123456789abcdef-1", [`${ORIGEN}/uuv/`, entrada]), pedir, origen: ORIGEN };
  assert.equal(await hayIndiceDescargado(deps), true);
  assert.equal(await hayIndiceDescargado({ ...deps, caches: caches("vtdocs-paginas-4", [entrada]) }), false, "lo visitado puede estar a medias");
  assert.equal(await hayIndiceDescargado({ ...deps, caches: caches("vtdocs-descarga-0123456789abcdef-1", [`${ORIGEN}/uuv/`]) }), false);
  assert.equal(await hayIndiceDescargado({ ...deps, pedir: async () => { throw new TypeError("sin red"); } }), false, "descarga vencida");
  for (const nota of [undefined, { sinBusqueda: true }]) assert.equal(await hayIndiceDescargado({ ...deps, caches: caches("vtdocs-descarga-0123456789abcdef-1", [entrada], nota ?? null) }), false, "a medias o con el índice incompleto");
  assert.equal(await hayIndiceDescargado({ ...deps, caches: undefined }), false);
});
