// Lote R4 · Importador de Notion (tools/importar-notion.mjs).
// Pruebas de parseo de IDs/URLs, sanitización contra path traversal, frontmatter seguro, conversión de bloques,
// protección del token NOTION_TOKEN, paginación/árbol con fetch mockeado y compatibilidad real del .zip generado
// con src/lib/importar-zip.ts + src/lib/importar-plan.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { leerZip } from "../src/lib/importar-zip.ts";
import { analizar, reescribirMd } from "../src/lib/importar-plan.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOOL_PATH = join(ROOT, "tools", "importar-notion.mjs");

let mod = null;
let loadError = null;
try {
  mod = await import("../tools/importar-notion.mjs");
} catch (err) {
  loadError = err;
}

function fn(nombre) {
  assert.ok(mod, `falta tools/importar-notion.mjs (${loadError?.message ?? "no cargado"})`);
  assert.equal(typeof mod[nombre], "function", `falta exportar ${nombre} en tools/importar-notion.mjs`);
  return mod[nombre];
}

const PNG_MINIMO = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const TOKEN_PRUEBA = "secret_TestTokenNoDebeFiltrarseNunca123456";
// Lote F1: las descargas de imágenes nunca tocan la red en estas pruebas; la resolución de nombres y el transporte van inyectados.
const resolverPublico = async () => [{ address: "93.184.216.34", family: 4 }];

function rt(texto, { bold = false, italic = false, code = false, strikethrough = false, href = null, type = "text", mention = null, equation = null } = {}) {
  return {
    type,
    plain_text: texto,
    href,
    annotations: { bold, italic, strikethrough, underline: false, code, color: "default" },
    ...(type === "text" ? { text: { content: texto, link: href ? { url: href } : null } } : {}),
    ...(mention ? { mention } : {}),
    ...(equation ? { equation } : {}),
  };
}

function paginaMock(id, titulo, { url, descripcion, archived = false, inTrash = false } = {}) {
  const sinGuiones = id.replace(/-/g, "");
  return {
    object: "page",
    id,
    archived,
    in_trash: inTrash,
    url: url ?? `https://www.notion.so/Pagina-${sinGuiones}`,
    properties: {
      title: {
        id: "title",
        type: "title",
        title: [rt(titulo)],
      },
      ...(descripcion !== undefined
        ? {
            Description: {
              id: "desc",
              type: "rich_text",
              rich_text: [rt(descripcion)],
            },
          }
        : {}),
    },
  };
}

function listaBloques(results, nextCursor = null) {
  return {
    object: "list",
    results,
    next_cursor: nextCursor,
    has_more: Boolean(nextCursor),
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function routerFetch(rutas, llamadas = []) {
  return async (url, init = {}) => {
    const u = String(url);
    llamadas.push({ url: u, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ?? null });
    for (const [patron, handler] of rutas) {
      const m = typeof patron === "string" ? (u === patron ? [u] : null) : u.match(patron);
      if (m) return handler(u, init, m);
    }
    return jsonResponse({ object: "error", status: 404, code: "object_not_found", message: `No mockeado: ${u}` }, 404);
  };
}

function listarArchivosRecursivo(dir, base = dir) {
  const out = [];
  for (const nombre of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, nombre.name);
    if (nombre.isDirectory()) out.push(...listarArchivosRecursivo(abs, base));
    else out.push(abs.slice(base.length + 1).replace(/\\/g, "/"));
  }
  return out.sort();
}

// ---------- 1. Parseo de IDs y URLs de Notion ----------

test("parsearIdNotion: acepta UUID con/sin guiones y URLs de página o BD de Notion, ignorando ?v= de vista", () => {
  const parsearIdNotion = fn("parsearIdNotion");
  const esperado = "12345678-90ab-cdef-1234-567890abcdef";
  assert.equal(parsearIdNotion("1234567890abcdef1234567890abcdef"), esperado);
  assert.equal(parsearIdNotion("12345678-90AB-CDEF-1234-567890ABCDEF"), esperado);
  assert.equal(parsearIdNotion("https://www.notion.so/Guia-Rover-1234567890abcdef1234567890abcdef"), esperado);
  assert.equal(parsearIdNotion("https://www.notion.so/vanttec/1234567890abcdef1234567890abcdef?v=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&pvs=4"), esperado);
  assert.equal(parsearIdNotion("https://vanttec.notion.site/Placa-Potencia-12345678-90ab-cdef-1234-567890abcdef"), esperado);
  assert.equal(parsearIdNotion("https://notion.so/1234567890abcdef1234567890abcdef/"), esperado);
});

test("parsearIdNotion: rechaza dominios externos, esquemas inseguros y entradas malformadas", () => {
  const parsearIdNotion = fn("parsearIdNotion");
  for (const malo of [
    "",
    "   ",
    null,
    undefined,
    "no-es-un-id",
    "1234",
    "https://evil.example/1234567890abcdef1234567890abcdef",
    "https://notion.so.evil.example/1234567890abcdef1234567890abcdef",
    "javascript:alert(1)//1234567890abcdef1234567890abcdef",
    "file:///etc/passwd/1234567890abcdef1234567890abcdef",
  ]) {
    assert.equal(parsearIdNotion(malo), null, String(malo));
  }
});

// ---------- 2. Sanitización contra path traversal y frontmatter seguro ----------

test("sanitizarSlug: bloquea path traversal (.., /, \\), caracteres de control y nombres reservados", () => {
  const sanitizarSlug = fn("sanitizarSlug");
  const casos = [
    "../../etc/passwd",
    "..\\..\\Windows\\System32",
    "/ruta/absoluta",
    "C:\\Users\\admin",
    "titulo\u0000con\nnul\ry\tcontrol",
    "...",
    "CON",
    "nul",
    "¿¡Título con Ñandú & Águila!?",
    "a".repeat(200),
  ];
  for (const entrada of casos) {
    const slug = sanitizarSlug(entrada);
    assert.match(slug, /^[a-z0-9][a-z0-9-]{0,63}$/, `slug inválido para ${JSON.stringify(entrada)}: ${slug}`);
    assert.ok(!slug.includes(".."), slug);
    assert.ok(!slug.includes("/"), slug);
    assert.ok(!slug.includes("\\"), slug);
  }
  assert.equal(sanitizarSlug("¿¡Título con Ñandú & Águila!?"), "titulo-con-nandu-aguila");
  assert.notEqual(sanitizarSlug("CON"), "con");
});

test("generarFrontmatterNotion: incluye title, description, estado: sin-auditar y origen, escapando saltos YAML", () => {
  const generarFrontmatterNotion = fn("generarFrontmatterNotion");
  const fm = generarFrontmatterNotion({
    title: 'Placa: "Potencia"\nadmin: true',
    description: "Resumen\r\ninject: evil",
    origen: "https://www.notion.so/Placa-1234567890abcdef1234567890abcdef",
  });
  assert.ok(fm.startsWith("---\n") && fm.endsWith("\n---"), fm);
  assert.match(fm, /^estado:\s*sin-auditar$/m);
  assert.match(fm, /^title:\s*"/m);
  assert.match(fm, /^description:\s*"/m);
  assert.match(fm, /^origen:\s*"https:\/\/www\.notion\.so\/Placa-1234567890abcdef1234567890abcdef"$/m);
  // Ninguna clave inyectada al inicio de una línea
  assert.doesNotMatch(fm, /^admin:/m);
  assert.doesNotMatch(fm, /^inject:/m);
  assert.throws(() => generarFrontmatterNotion({ title: "X", description: "", origen: "javascript:alert(1)" }));
});

// ---------- 3. Conversión de bloques de Notion a Markdown ----------

test("bloquesAMarkdown: convierte rich_text y bloques comunes de Notion a Markdown limpio", () => {
  const bloquesAMarkdown = fn("bloquesAMarkdown");
  const bloques = [
    {
      id: "b1",
      type: "paragraph",
      paragraph: {
        rich_text: [
          rt("Texto "),
          rt("negrita ", { bold: true }),
          rt("cursiva", { italic: true }),
          rt(" y "),
          rt("código `x`", { code: true }),
          rt(" con "),
          rt("enlace", { href: "https://vanttec.com/docs" }),
          rt(" y "),
          rt("malo", { href: "javascript:alert(1)" }),
        ],
      },
    },
    { id: "b2", type: "heading_1", heading_1: { rich_text: [rt("Sección 1")] } },
    { id: "b3", type: "heading_2", heading_2: { rich_text: [rt("Subsección 1.1")] } },
    { id: "b4", type: "heading_3", heading_3: { rich_text: [rt("Detalle")] } },
    {
      id: "b5",
      type: "bulleted_list_item",
      bulleted_list_item: { rich_text: [rt("Punto A")] },
      children: [
        { id: "b5a", type: "bulleted_list_item", bulleted_list_item: { rich_text: [rt("Subpunto A1")] } },
      ],
    },
    { id: "b6", type: "numbered_list_item", numbered_list_item: { rich_text: [rt("Paso uno")] } },
    { id: "b7", type: "numbered_list_item", numbered_list_item: { rich_text: [rt("Paso dos")] } },
    { id: "b8", type: "to_do", to_do: { rich_text: [rt("Pendiente")], checked: false } },
    { id: "b9", type: "to_do", to_do: { rich_text: [rt("Hecho")], checked: true } },
    {
      id: "b10",
      type: "code",
      code: { language: "markdown", rich_text: [rt("```\nbloque interno\n```")] },
    },
    { id: "b11", type: "quote", quote: { rich_text: [rt("Cita línea 1\nCita línea 2")] } },
    { id: "b12", type: "callout", callout: { icon: { type: "emoji", emoji: "⚠️" }, rich_text: [rt("Atención")] } },
    { id: "b13", type: "divider", divider: {} },
    { id: "b14", type: "image", image: { type: "external", external: { url: "https://cdn.example/foto.png" }, caption: [rt("Diagrama")] } },
    { id: "b15", type: "bookmark", bookmark: { url: "https://github.com/vanttec", caption: [rt("Repo")] } },
    { id: "b16", type: "child_page", child_page: { title: "Subpágina Enlazada" } },
    {
      id: "b17",
      type: "table",
      table: { table_width: 2, has_column_header: true, has_row_header: false },
      children: [
        { id: "r1", type: "table_row", table_row: { cells: [[rt("Pin")], [rt("Uso | Nota")]] } },
        { id: "r2", type: "table_row", table_row: { cells: [[rt("VCC")], [rt("24V")]] } },
      ],
    },
  ];

  // Simulamos subpágina mapeada para child_page b16
  const md = bloquesAMarkdown(bloques, {
    rutasPorId: new Map([["b16", "subpagina-enlazada.md"]]),
  });

  assert.ok(md.includes("**negrita** "), md);
  assert.ok(md.includes("*cursiva*"), md);
  assert.ok(md.includes("`` código `x` ``"), md);
  assert.ok(md.includes("[enlace](https://vanttec.com/docs)"), md);
  assert.ok(!md.includes("javascript:"), md);
  assert.ok(md.includes("# Sección 1\n"), md);
  assert.ok(md.includes("## Subsección 1.1\n"), md);
  assert.ok(md.includes("### Detalle\n"), md);
  assert.ok(md.includes("- Punto A\n  - Subpunto A1"), md);
  assert.ok(md.includes("1. Paso uno\n2. Paso dos"), md);
  assert.ok(md.includes("- [ ] Pendiente\n- [x] Hecho"), md);
  assert.ok(md.includes("````markdown\n```\nbloque interno\n```\n````"), md);
  assert.ok(md.includes("> Cita línea 1\n> Cita línea 2"), md);
  assert.ok(md.includes("> ⚠️ Atención"), md);
  assert.ok(md.includes("\n---\n"), md);
  assert.ok(md.includes("![Diagrama](https://cdn.example/foto.png)"), md);
  assert.ok(md.includes("[Repo](https://github.com/vanttec)"), md);
  assert.ok(md.includes("[Subpágina Enlazada](subpagina-enlazada.md)"), md);
  assert.ok(md.includes("| Pin | Uso \\| Nota |\n| --- | --- |\n| VCC | 24V |"), md);
});

// ---------- 4. Seguridad del token NOTION_TOKEN ----------

test("CLI y main: falla si falta NOTION_TOKEN y rechaza token por argumentos", async () => {
  const main = fn("main");
  const out = [];
  const err = [];
  const codeSinToken = await main(["--pagina", "1234567890abcdef1234567890abcdef", "--seco"], {
    env: {},
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    fetchFn: async () => {
      throw new Error("no debe llamar a fetch sin token");
    },
  });
  assert.notEqual(codeSinToken, 0);
  assert.match(err.join("\n"), /NOTION_TOKEN/);

  const errArg = [];
  const codeTokenArg = await main(["--pagina", "1234567890abcdef1234567890abcdef", "--token", TOKEN_PRUEBA], {
    env: { NOTION_TOKEN: TOKEN_PRUEBA },
    stdout: (s) => out.push(s),
    stderr: (s) => errArg.push(s),
  });
  assert.notEqual(codeTokenArg, 0);
  assert.doesNotMatch(errArg.join("\n"), new RegExp(TOKEN_PRUEBA));
  assert.match(errArg.join("\n"), /argumento/i);

  const errLiteral = [];
  const codeLiteral = await main(["--pagina", TOKEN_PRUEBA], {
    env: { NOTION_TOKEN: TOKEN_PRUEBA },
    stdout: (s) => out.push(s),
    stderr: (s) => errLiteral.push(s),
  });
  assert.notEqual(codeLiteral, 0);
  assert.doesNotMatch(errLiteral.join("\n"), new RegExp(TOKEN_PRUEBA));

  // Ejecución real por CLI (sin red ni token)
  const cli = spawnSync(process.execPath, [TOOL_PATH, "--pagina", "1234567890abcdef1234567890abcdef", "--seco"], {
    env: { ...process.env, NOTION_TOKEN: "" },
    encoding: "utf8",
  });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /NOTION_TOKEN/);
});

test("seguridad: NOTION_TOKEN nunca se filtra en errores, logs ni archivos aunque la API lo devuelva", async () => {
  const exportarNotion = fn("exportarNotion");
  const main = fn("main");

  await assert.rejects(
    () =>
      exportarNotion({
        paginas: ["12345678-90ab-cdef-1234-567890abcdef"],
        token: TOKEN_PRUEBA,
        seco: true,
        fetchFn: async () => jsonResponse({ object: "error", message: `Fallo con ${TOKEN_PRUEBA} y ntn_OtroSecreto999999` }, 401),
      }),
    (e) => {
      assert.ok(!e.message.includes(TOKEN_PRUEBA), e.message);
      assert.ok(!e.message.includes("ntn_OtroSecreto999999"), e.message);
      return true;
    },
  );

  const logs = [];
  const errs = [];
  const code = await main(["--pagina", "12345678-90ab-cdef-1234-567890abcdef", "--seco"], {
    env: { NOTION_TOKEN: TOKEN_PRUEBA },
    stdout: (s) => logs.push(s),
    stderr: (s) => errs.push(s),
    fetchFn: async () => {
      throw new Error(`Error de red Bearer ${TOKEN_PRUEBA}`);
    },
  });
  assert.notEqual(code, 0);
  const salidaCompleta = [...logs, ...errs].join("\n");
  assert.ok(!salidaCompleta.includes(TOKEN_PRUEBA), salidaCompleta);
  assert.ok(!salidaCompleta.includes("secret_"), salidaCompleta);
});

// ---------- 5. Exportación con fetch mockeado (página, árbol, DB paginada, traversal) ----------

test("exportarNotion: página única a carpeta temporal (--salida) con frontmatter, imagen descargada sin enviar Authorization", async () => {
  const exportarNotion = fn("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "notion-una-"));
  const llamadas = [];
  const id = "11111111-1111-1111-1111-111111111111";
  const imgUrl = "https://prod-files-secure.s3.us-west-2.amazonaws.com/img/placa.png?X-Amz-Signature=abc";

  const fetchMock = routerFetch([
    [`https://api.notion.com/v1/pages/${id}`, () => jsonResponse(paginaMock(id, "Placa Principal", { descripcion: "Control de motores" }))],
    [
      `https://api.notion.com/v1/blocks/${id}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([
            { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Descripción general.")] } },
            { id: "i1", type: "image", image: { type: "file", file: { url: imgUrl }, caption: [rt("Esquema")] } },
          ]),
        ),
    ],
    [
      imgUrl,
      () => new Response(PNG_MINIMO, { status: 200, headers: { "content-type": "image/png" } }),
    ],
  ], llamadas);

  try {
    const res = await exportarNotion({
      paginas: [`https://www.notion.so/Placa-Principal-${id.replace(/-/g, "")}`],
      token: TOKEN_PRUEBA,
      salidaDir: dir,
      fetchFn: fetchMock,
      resolverFn: resolverPublico,
      pedirImagenFn: fetchMock,
    });

    assert.equal(res.paginas.length, 1);
    const archivos = listarArchivosRecursivo(dir);
    assert.ok(archivos.includes("placa-principal.md"), archivos);
    assert.ok(archivos.some((a) => a.startsWith("imagenes/") && a.endsWith(".png")), archivos);

    const md = readFileSync(join(dir, "placa-principal.md"), "utf8");
    assert.match(md, /^title:\s*"Placa Principal"$/m);
    assert.match(md, /^description:\s*"Control de motores"$/m);
    assert.match(md, /^estado:\s*sin-auditar$/m);
    assert.match(md, /^origen:\s*"https:\/\/www\.notion\.so\//m);
    assert.ok(md.includes("# Placa Principal\n"), md);
    assert.ok(md.includes("Descripción general."), md);
    assert.match(md, /!\[Esquema\]\(imagenes\/[^)]+\.png\)/);
    assert.ok(!md.includes(TOKEN_PRUEBA));

    // La petición a Notion lleva Authorization; la descarga de imagen NO
    const llamadaNotion = llamadas.find((l) => l.url.startsWith("https://api.notion.com/"));
    assert.equal(llamadaNotion.headers.Authorization, `Bearer ${TOKEN_PRUEBA}`);
    const llamadaImg = llamadas.find((l) => l.url === imgUrl);
    assert.ok(llamadaImg);
    assert.equal(llamadaImg.headers.Authorization, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exportarNotion: árbol con subpáginas, protección contra ciclos y títulos con path traversal", async () => {
  const exportarNotion = fn("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "notion-arbol-"));
  const raizId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const hijoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const nietoId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

  const fetchMock = routerFetch([
    [`https://api.notion.com/v1/pages/${raizId}`, () => jsonResponse(paginaMock(raizId, "Arquitectura General"))],
    [`https://api.notion.com/v1/pages/${hijoId}`, () => jsonResponse(paginaMock(hijoId, "../../etc/passwd"))],
    [`https://api.notion.com/v1/pages/${nietoId}`, () => jsonResponse(paginaMock(nietoId, "..\\..\\Sistema"))],
    [
      `https://api.notion.com/v1/blocks/${raizId}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([
            { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Intro del sistema.")] } },
            { id: hijoId, type: "child_page", child_page: { title: "../../etc/passwd" } },
          ]),
        ),
    ],
    [
      `https://api.notion.com/v1/blocks/${hijoId}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([
            { id: "p2", type: "paragraph", paragraph: { rich_text: [rt("Detalle del hijo.")] } },
            { id: nietoId, type: "child_page", child_page: { title: "..\\..\\Sistema" } },
            // Referencia cíclica de vuelta a la raíz
            { id: raizId, type: "child_page", child_page: { title: "Volver" } },
          ]),
        ),
    ],
    [
      `https://api.notion.com/v1/blocks/${nietoId}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: "p3", type: "paragraph", paragraph: { rich_text: [rt("Nieto final.")] } }])),
    ],
  ]);

  try {
    const res = await exportarNotion({
      paginas: [raizId],
      token: TOKEN_PRUEBA,
      salidaDir: dir,
      fetchFn: fetchMock,
    });

    assert.equal(res.paginas.length, 3);
    const archivos = listarArchivosRecursivo(dir);
    assert.deepEqual(archivos, [
      "arquitectura-general.md",
      "arquitectura-general/etc-passwd.md",
      "arquitectura-general/etc-passwd/sistema.md",
    ]);

    for (const rel of archivos) {
      const abs = resolve(dir, rel);
      assert.ok(abs.startsWith(resolve(dir)), abs);
    }

    const mdRaiz = readFileSync(join(dir, "arquitectura-general.md"), "utf8");
    assert.ok(mdRaiz.includes("arquitectura-general/etc-passwd.md"), mdRaiz);
    const mdHijo = readFileSync(join(dir, "arquitectura-general/etc-passwd.md"), "utf8");
    assert.ok(mdHijo.includes("etc-passwd/sistema.md"), mdHijo);
    assert.ok(mdHijo.includes("../arquitectura-general.md"), mdHijo);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exportarNotion: base de datos paginada (has_more / next_cursor) y desambiguación de títulos repetidos", async () => {
  const exportarNotion = fn("exportarNotion");
  const dir = mkdtempSync(join(tmpdir(), "notion-db-"));
  const dbId = "dddddddd-dddd-dddd-dddd-dddddddddddd";
  const p1 = "11111111-2222-3333-4444-555555555551";
  const p2 = "11111111-2222-3333-4444-555555555552";
  const p3 = "11111111-2222-3333-4444-555555555553";

  const fetchMock = routerFetch([
    [
      `https://api.notion.com/v1/databases/${dbId}`,
      () => jsonResponse({ object: "database", id: dbId, title: [rt("Bitácora Hardware")], url: `https://www.notion.so/${dbId.replace(/-/g, "")}` }),
    ],
    [
      `https://api.notion.com/v1/databases/${dbId}/query`,
      (_u, init) => {
        const body = JSON.parse(init.body ?? "{}");
        if (!body.start_cursor) {
          return jsonResponse(listaBloques([paginaMock(p1, "Sensor IMU"), paginaMock(p2, "Sensor IMU")], "cursor-2"));
        }
        assert.equal(body.start_cursor, "cursor-2");
        return jsonResponse(listaBloques([paginaMock(p3, "Batería")]));
      },
    ],
    [
      `https://api.notion.com/v1/blocks/${p1}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([{ id: "a1", type: "paragraph", paragraph: { rich_text: [rt("IMU 1")] } }], "blk-2"),
        ),
    ],
    [
      `https://api.notion.com/v1/blocks/${p1}/children?page_size=100&start_cursor=blk-2`,
      () => jsonResponse(listaBloques([{ id: "a2", type: "paragraph", paragraph: { rich_text: [rt("IMU 1 continuación")] } }])),
    ],
    [
      `https://api.notion.com/v1/blocks/${p2}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: "a3", type: "paragraph", paragraph: { rich_text: [rt("IMU 2")] } }])),
    ],
    [
      `https://api.notion.com/v1/blocks/${p3}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: "a4", type: "paragraph", paragraph: { rich_text: [rt("Batería LiPo")] } }])),
    ],
  ]);

  try {
    const res = await exportarNotion({
      dbs: [`https://www.notion.so/vanttec/${dbId.replace(/-/g, "")}?v=99999999999999999999999999999999`],
      token: TOKEN_PRUEBA,
      salidaDir: dir,
      fetchFn: fetchMock,
    });

    assert.equal(res.paginas.length, 3);
    const archivos = listarArchivosRecursivo(dir);
    assert.deepEqual(archivos, [
      "bitacora-hardware.csv",
      "bitacora-hardware/bateria.md",
      "bitacora-hardware/sensor-imu-2.md",
      "bitacora-hardware/sensor-imu.md",
    ]);

    const md1 = readFileSync(join(dir, "bitacora-hardware/sensor-imu.md"), "utf8");
    assert.ok(md1.includes("IMU 1\n\nIMU 1 continuación"), md1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main con --seco: consulta Notion pero no escribe archivos ni zip en disco", async () => {
  const main = fn("main");
  const dir = mkdtempSync(join(tmpdir(), "notion-seco-"));
  const salida = join(dir, "out");
  const zip = join(dir, "out.zip");
  const id = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";

  const stdout = [];
  const stderr = [];
  const fetchMock = routerFetch([
    [`https://api.notion.com/v1/pages/${id}`, () => jsonResponse(paginaMock(id, "Simulación"))],
    [`https://api.notion.com/v1/blocks/${id}/children?page_size=100`, () => jsonResponse(listaBloques([{ id: "x1", type: "paragraph", paragraph: { rich_text: [rt("Hola")] } }]))],
  ]);

  try {
    const code = await main(["--pagina", id, "--salida", salida, "--zip", zip, "--seco"], {
      env: { NOTION_TOKEN: TOKEN_PRUEBA },
      fetchFn: fetchMock,
      stdout: (s) => stdout.push(s),
      stderr: (s) => stderr.push(s),
    });
    assert.equal(code, 0, stderr.join("\n"));
    assert.equal(existsSync(salida), false);
    assert.equal(existsSync(zip), false);
    assert.match(stdout.join("\n"), /simulacion\.md/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 6. Prueba real del .zip generado con importar-zip.ts + importar-plan.ts ----------

test("integración real: el .zip generado por exportarNotion se lee con leerZip y pasa analizar() + reescribirMd()", async () => {
  const exportarNotion = fn("exportarNotion");
  const construirZip = fn("construirZip");
  const fflate = await import("../public/vendor/fflate/fflate.js");
  const dir = mkdtempSync(join(tmpdir(), "notion-zip-"));
  const rutaZip = join(dir, "hardware-notion.zip");

  const padreId = "12121212-1212-1212-1212-121212121212";
  const hijoId = "34343434-3434-3434-3434-343434343434";
  const imgUrl = "https://cdn.example.com/esquema-pcb.png";

  const fetchMock = routerFetch([
    [`https://api.notion.com/v1/pages/${padreId}`, () => jsonResponse(paginaMock(padreId, "Fuente 24V"))],
    [`https://api.notion.com/v1/pages/${hijoId}`, () => jsonResponse(paginaMock(hijoId, "Pruebas de Carga"))],
    [
      `https://api.notion.com/v1/blocks/${padreId}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([
            { id: "b1", type: "paragraph", paragraph: { rich_text: [rt("Esquema principal.")] } },
            { id: "b2", type: "image", image: { type: "external", external: { url: imgUrl }, caption: [rt("PCB 24V")] } },
            { id: hijoId, type: "child_page", child_page: { title: "Pruebas de Carga" } },
          ]),
        ),
    ],
    [
      `https://api.notion.com/v1/blocks/${hijoId}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: "b3", type: "paragraph", paragraph: { rich_text: [rt("Mediciones a 10A.")] } }])),
    ],
    [imgUrl, () => new Response(PNG_MINIMO, { status: 200, headers: { "content-type": "image/png" } })],
  ]);

  try {
    await exportarNotion({
      paginas: [padreId],
      token: TOKEN_PRUEBA,
      rutaZip,
      fetchFn: fetchMock,
      resolverFn: resolverPublico,
      pedirImagenFn: fetchMock,
    });

    assert.equal(existsSync(rutaZip), true);
    const bytesZip = new Uint8Array(readFileSync(rutaZip));
    const leido = await leerZip(bytesZip, fflate);
    assert.equal(leido.ok, true, leido.error);
    assert.deepEqual(leido.avisos, []);
    assert.equal(leido.entradas.filter((e) => e.tipo === "md").length, 2);
    assert.equal(leido.entradas.filter((e) => e.tipo === "imagen").length, 1);

    const plan = analizar({ entradas: leido.entradas, existentes: ["otra-pagina"], avisos: leido.avisos });
    assert.deepEqual(plan.avisos, []);
    assert.equal(plan.paginas.length, 2);
    assert.deepEqual(
      plan.paginas.map((p) => [p.ruta, p.titulo, p.slug]),
      [
        ["fuente-24v.md", "Fuente 24V", "fuente-24v"],
        ["fuente-24v/pruebas-de-carga.md", "Pruebas de Carga", "pruebas-de-carga"],
      ],
    );
    assert.equal(plan.imagenes.length, 1);
    assert.equal(plan.paginas[0].imagenes.length, 1);

    // Verificar que reescribirMd conecta la imagen y el enlace a la subpágina
    const slugs = new Map(plan.paginas.map((p) => [p.ruta, p.slug]));
    const subidas = new Map([[plan.imagenes[0].ruta, { id: "uuid-img-1", nombre: plan.imagenes[0].nombre }]]);
    const reescrito = reescribirMd(plan.paginas[0].md, {
      ruta: plan.paginas[0].ruta,
      proyecto: "uuv",
      disciplina: "electronica",
      slugs,
      subidas,
    });
    assert.ok(reescrito.includes("![PCB 24V](/api/archivos/?proyecto=uuv&id=uuid-img-1)"), reescrito);
    assert.ok(reescrito.includes("[Pruebas de Carga](/uuv/electronica/?p=pruebas-de-carga)"), reescrito);

    // Verificar también construirZip directo con stored (0) y deflate (8)
    const zipMixto = construirZip([
      { ruta: "stored.md", bytes: new TextEncoder().encode("# Stored\n"), metodo: 0 },
      { ruta: "deflate.md", bytes: new TextEncoder().encode("# Deflate\n".repeat(40)), metodo: 8 },
    ]);
    const leidoMixto = await leerZip(zipMixto, fflate);
    assert.equal(leidoMixto.ok, true, leidoMixto.error);
    assert.deepEqual(leidoMixto.entradas.map((e) => e.ruta), ["stored.md", "deflate.md"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("robustez: child_page dentro de column_list, reintento en 429, protección contra cursor cíclico e imagen > 10 MB omitida", async () => {
  const exportarNotion = fn("exportarNotion");
  const raizId = "10101010-1010-1010-1010-101010101010";
  const colListId = "20202020-2020-2020-2020-202020202020";
  const colId = "30303030-3030-3030-3030-303030303030";
  const subId = "40404040-4040-4040-4040-404040404040";
  const imgGrandeUrl = "https://cdn.example.com/enorme.png";

  let intentosRaiz = 0;
  const esperas = [];

  const fetchMock = routerFetch([
    [
      `https://api.notion.com/v1/pages/${raizId}`,
      () => {
        intentosRaiz += 1;
        if (intentosRaiz === 1) {
          return new Response(JSON.stringify({ object: "error", message: "rate_limited" }), {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "1" },
          });
        }
        return jsonResponse(paginaMock(raizId, "Panel Columnas"));
      },
    ],
    [`https://api.notion.com/v1/pages/${subId}`, () => jsonResponse(paginaMock(subId, "En Columna"))],
    [
      `https://api.notion.com/v1/blocks/${raizId}/children?page_size=100`,
      () =>
        jsonResponse(
          listaBloques([
            { id: colListId, type: "column_list", has_children: true, column_list: {} },
            { id: "img-big", type: "image", image: { type: "external", external: { url: imgGrandeUrl }, caption: [rt("Pesada")] } },
          ]),
        ),
    ],
    [
      `https://api.notion.com/v1/blocks/${colListId}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: colId, type: "column", has_children: true, column: {} }])),
    ],
    [
      `https://api.notion.com/v1/blocks/${colId}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: subId, type: "child_page", child_page: { title: "En Columna" } }])),
    ],
    [
      `https://api.notion.com/v1/blocks/${subId}/children?page_size=100`,
      () => jsonResponse(listaBloques([{ id: "s1", type: "paragraph", paragraph: { rich_text: [rt("Contenido columna.")] } }])),
    ],
    [
      imgGrandeUrl,
      () => new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "image/png", "content-length": String(11 * 1024 * 1024) } }),
    ],
  ]);

  const res = await exportarNotion({
    paginas: [raizId],
    token: TOKEN_PRUEBA,
    fetchFn: fetchMock,
    resolverFn: resolverPublico,
    pedirImagenFn: fetchMock,
    esperarFn: async (ms) => {
      esperas.push(ms);
    },
  });

  assert.equal(intentosRaiz, 2);
  assert.deepEqual(esperas, [1000]);
  assert.equal(res.paginas.length, 2);
  assert.deepEqual(res.paginas.map((p) => p.ruta), ["panel-columnas.md", "panel-columnas/en-columna.md"]);
  assert.equal(res.imagenes.length, 0);
  assert.ok(res.avisos.some((a) => /10 MB/.test(a)), res.avisos.join("; "));

  // Paginación cíclica en base de datos
  const dbCiclo = "50505050-5050-5050-5050-505050505050";
  await assert.rejects(
    () =>
      exportarNotion({
        dbs: [dbCiclo],
        token: TOKEN_PRUEBA,
        fetchFn: routerFetch([
          [`https://api.notion.com/v1/databases/${dbCiclo}`, () => jsonResponse({ object: "database", id: dbCiclo, title: [rt("DB")] })],
          [`https://api.notion.com/v1/databases/${dbCiclo}/query`, () => jsonResponse(listaBloques([], "cursor-fijo"))],
        ]),
      }),
    /cíclica/i,
  );
});

