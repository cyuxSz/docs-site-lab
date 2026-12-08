// Lote F1 · Descarga de imágenes del importador de Notion (tools/importar-notion.mjs).
// La descarga solo puede ir a direcciones públicas por http/https: se valida el destino inicial y cada redirección,
// el socket queda fijado a la dirección ya validada (sin volver a resolver el nombre) y una imagen rechazada no
// tumba la importación. Ninguna prueba sale a la red: la resolución de nombres y el transporte van inyectados, y
// los servidores de prueba escuchan solo en 127.0.0.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";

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

const TOKEN_PRUEBA = "secret_TestTokenNoDebeFiltrarseNunca123456";
const ID_PAGINA = "77777777-7777-7777-7777-777777777777";
const TITULO = "Con Imagen";
const PNG_MINIMO = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPEG_MINIMO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const WEBP_MINIMO = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const SVG_MINIMO = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const IP_PUBLICA = "93.184.216.34";
const PUBLICA = [{ address: IP_PUBLICA, family: 4 }];
const LOOPBACK = [{ address: "127.0.0.1", family: 4 }];

const AVISO_NO_PERMITIDA = `Se omitió una imagen que apunta a una dirección interna o no permitida en «${TITULO}».`;
const AVISO_REDIRECCIONES = `Se omitió una imagen con más de 20 redirecciones en «${TITULO}».`;

const respuestaPng = () => new Response(PNG_MINIMO, { status: 200, headers: { "content-type": "image/png" } });
const redirigir = (location, status = 302) => new Response(null, { status, headers: { location } });
const resolverPublico = async () => PUBLICA;

function rt(texto) {
  return {
    type: "text",
    plain_text: texto,
    href: null,
    annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" },
    text: { content: texto, link: null },
  };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const bloqueImagen = (url, id = "i1") => ({ id, type: "image", image: { type: "external", external: { url }, caption: [rt("Foto")] } });

/**
 * Opciones de exportarNotion para una página con los `bloques` dados, con tres registros:
 *  - `fugas`: URLs que no son de la API de Notion y aun así se pidieron por `fetchFn`. Así se descargan hoy las
 *    imágenes, sin validar el destino; con el arreglo debe quedar vacío.
 *  - `consultas`: nombres pedidos a `resolverFn` (el doble de la resolución de nombres).
 *  - `peticiones`: `{ url, direcciones }` de cada llamada a `pedirImagenFn` (el doble del transporte fijado).
 * `servir(url, n)` contesta la petición número `n` de imagen, llegue por el camino que llegue.
 */
function montar(bloques, { servir = respuestaPng, resolver = resolverPublico, transportePorDefecto = false } = {}) {
  const fugas = [];
  const consultas = [];
  const peticiones = [];
  const opciones = {
    paginas: [ID_PAGINA],
    token: TOKEN_PRUEBA,
    fetchFn: async (url, init = {}) => {
      const u = String(url);
      if (u === `https://api.notion.com/v1/pages/${ID_PAGINA}`) {
        return json({
          object: "page",
          id: ID_PAGINA,
          url: `https://www.notion.so/Pagina-${ID_PAGINA.replace(/-/g, "")}`,
          properties: { title: { id: "title", type: "title", title: [rt(TITULO)] } },
        });
      }
      if (u === `https://api.notion.com/v1/blocks/${ID_PAGINA}/children?page_size=100`) {
        return json({ object: "list", results: bloques, next_cursor: null, has_more: false });
      }
      if (u.startsWith("https://api.notion.com/")) return json({ object: "error", message: `No mockeado: ${u}` }, 404);
      fugas.push(u);
      return servir(u, fugas.length, init);
    },
    resolverFn: async (nombre) => {
      consultas.push(nombre);
      return resolver(nombre, consultas.length);
    },
  };
  if (!transportePorDefecto) {
    opciones.pedirImagenFn = async (url, opcionesPeticion) => {
      peticiones.push({ url: String(url), direcciones: opcionesPeticion?.direcciones });
      return servir(String(url), peticiones.length);
    };
  }
  return { opciones, fugas, consultas, peticiones };
}

async function exportarConImagen(urlImagen, config) {
  const exportarNotion = fn("exportarNotion");
  const montaje = montar([bloqueImagen(urlImagen)], config);
  const res = await exportarNotion(montaje.opciones);
  return { res, ...montaje };
}

/**
 * Ejecuta `cuerpo` con la resolución de nombres real sustituida por dobles que fallan y comprueba al final que nadie
 * la usó. `dns.lookup` de una IP literal no consulta ningún nombre (net lo usa al escuchar en 127.0.0.1): eso pasa.
 */
async function sinDnsReal(t, cuerpo) {
  const indebidas = [];
  for (const nombre of ["lookup", "resolve", "resolve4", "resolve6"]) {
    const original = dns[nombre];
    t.mock.method(dns, nombre, (host, ...resto) => {
      if (nombre === "lookup" && net.isIP(host)) return original(host, ...resto);
      indebidas.push(`dns.${nombre}(${host})`);
      const retorno = resto.at(-1);
      if (typeof retorno === "function") process.nextTick(retorno, new Error("DNS real bloqueado en las pruebas"));
    });
    const originalPromesa = dns.promises[nombre];
    t.mock.method(dns.promises, nombre, async (host, ...resto) => {
      if (nombre === "lookup" && net.isIP(host)) return originalPromesa(host, ...resto);
      indebidas.push(`dns.promises.${nombre}(${host})`);
      throw new Error("DNS real bloqueado en las pruebas");
    });
  }
  syncBuiltinESMExports();
  try {
    await cuerpo();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(indebidas, [], "nadie debe resolver nombres con el DNS real");
}

// ---------- Criterio 1 · Destino directo interno ----------

const IP_INTERNAS = [
  // IPv4: loopback, privadas, enlace local (metadatos de nube), CGNAT, «esta red», multidifusión y difusión.
  "127.0.0.1",
  "127.255.255.254",
  "10.0.0.5",
  "172.16.0.1",
  "172.31.255.254",
  "192.168.1.10",
  "169.254.169.254",
  "100.64.0.1",
  "0.0.0.0",
  "224.0.0.1",
  "255.255.255.255",
  // Formas raras de escribir 127.0.0.1 y 169.254.169.254: decimal, hexadecimal, octal y abreviada.
  "2130706433",
  "0x7f000001",
  "0x7f.0.0.1",
  "0177.0.0.1",
  "127.1",
  "2852039166",
  // IPv6: loopback, sin especificar, local única, enlace local y multidifusión.
  "[::1]",
  "[::]",
  "[fc00::1]",
  "[fd00:ec2::254]",
  "[fe80::1]",
  "[ff02::1]",
  // IPv4 dentro de IPv6: mapeada, NAT64 y 6to4 que llevan una dirección interna.
  "[::ffff:127.0.0.1]",
  "[::ffff:7f00:1]",
  "[::ffff:10.0.0.5]",
  "[::ffff:169.254.169.254]",
  "[64:ff9b::7f00:1]",
  "[64:ff9b::a00:5]",
  "[2002:7f00:1::1]",
];

test("F1 c1: una imagen con IP interna literal (IPv4, IPv6 y formas raras) no se pide por ningún camino", async () => {
  for (const esquema of ["http", "https"]) {
    for (const host of IP_INTERNAS) {
      for (const sufijo of ["/a.png", ":8080/latest/meta-data/a.png"]) {
        const url = `${esquema}://${host}${sufijo}`;
        const { res, fugas, consultas, peticiones } = await exportarConImagen(url);
        assert.deepEqual(fugas, [], `la herramienta pidió una dirección interna sin validar: ${url}`);
        assert.deepEqual(peticiones, [], `no debe conectar: ${url}`);
        assert.deepEqual(consultas, [], `una IP literal no se consulta al DNS: ${url}`);
        assert.equal(res.imagenes.length, 0, url);
        assert.ok(res.avisos.includes(AVISO_NO_PERMITIDA), `${url}: ${res.avisos.join("; ")}`);
      }
    }
  }
});

// ---------- Criterio 2 · Nombre que resuelve a una dirección interna ----------

test("F1 c2: un nombre que resuelve a una dirección interna (o a nada válido) se rechaza sin conectar", async () => {
  const internos = new Map([
    ["localhost", [{ address: "127.0.0.1", family: 4 }]],
    ["interno.invalid", [{ address: "10.0.0.7", family: 4 }]],
    ["metadatos.invalid", [{ address: "169.254.169.254", family: 4 }]],
    ["local6.invalid", [{ address: "::1", family: 6 }]],
    ["ula.invalid", [{ address: "fd12:3456:789a::1", family: 6 }]],
    ["mapeada.invalid", [{ address: "::ffff:127.0.0.1", family: 6 }]],
    ["varias.invalid", [{ address: "192.168.0.2", family: 4 }, { address: "fe80::2", family: 6 }]],
    ["rara.invalid", [{ address: "no-es-una-ip", family: 4 }]],
    ["vacia.invalid", []],
    ["nula.invalid", null],
  ]);
  for (const esquema of ["http", "https"]) {
    for (const nombre of internos.keys()) {
      const url = `${esquema}://${nombre}/a.png`;
      const { res, fugas, consultas, peticiones } = await exportarConImagen(url, { resolver: (n) => internos.get(n) });
      assert.deepEqual(fugas, [], `la herramienta pidió un nombre sin validar a dónde resuelve: ${url}`);
      assert.deepEqual(consultas, [nombre], url);
      assert.deepEqual(peticiones, [], `no debe conectar: ${url}`);
      assert.equal(res.imagenes.length, 0, url);
      assert.ok(res.avisos.includes(AVISO_NO_PERMITIDA), `${url}: ${res.avisos.join("; ")}`);
    }
  }

  // Si el resolvedor falla (el nombre no existe), tampoco se conecta y la importación sigue con el aviso de siempre.
  const caida = await exportarConImagen("https://no-existe.invalid/a.png", {
    resolver: async () => {
      throw new Error("ENOTFOUND no-existe.invalid");
    },
  });
  assert.deepEqual(caida.fugas, []);
  assert.deepEqual(caida.peticiones, []);
  assert.equal(caida.res.imagenes.length, 0);
  assert.ok(caida.res.avisos.includes(`No se pudo descargar una imagen en «${TITULO}».`), caida.res.avisos.join("; "));
});

// ---------- Criterio 3 · Rebinding: una resolución por salto y el transporte recibe solo lo validado ----------

test("F1 c3: el nombre se resuelve una sola vez y al transporte solo le llegan las direcciones públicas validadas", async () => {
  // DNS rebinding: la primera respuesta es pública; cualquier consulta posterior daría una dirección interna.
  const reenlace = await exportarConImagen("https://reenlace.invalid/a.png", {
    resolver: (_nombre, n) => (n === 1 ? PUBLICA : LOOPBACK),
  });
  assert.deepEqual(reenlace.fugas, [], "la descarga no debe salir por fetchFn, que vuelve a resolver el nombre al conectar");
  assert.deepEqual(reenlace.consultas, ["reenlace.invalid"]);
  assert.deepEqual(reenlace.peticiones, [{ url: "https://reenlace.invalid/a.png", direcciones: PUBLICA }]);
  assert.equal(reenlace.res.imagenes.length, 1, reenlace.res.avisos.join("; "));

  // Respuesta mixta: las direcciones internas nunca llegan a quien abre el socket.
  const mixta = await exportarConImagen("http://mixta.invalid/a.png", {
    resolver: () => [
      { address: "10.0.0.7", family: 4 },
      { address: IP_PUBLICA, family: 4 },
      { address: "::1", family: 6 },
      { address: "2606:4700:4700::1111", family: 6 },
    ],
  });
  assert.deepEqual(mixta.fugas, []);
  assert.deepEqual(mixta.peticiones, [
    {
      url: "http://mixta.invalid/a.png",
      direcciones: [
        { address: IP_PUBLICA, family: 4 },
        { address: "2606:4700:4700::1111", family: 6 },
      ],
    },
  ]);
  assert.equal(mixta.res.imagenes.length, 1, mixta.res.avisos.join("; "));

  // Una IP pública literal se pide tal cual, sin consultar el DNS; un nombre, con la dirección que se validó.
  for (const [url, direcciones, nombres] of [
    ["https://93.184.216.34/a.png", PUBLICA, []],
    ["http://93.184.216.34/a.png", PUBLICA, []],
    ["https://[2606:4700:4700::1111]/a.png", [{ address: "2606:4700:4700::1111", family: 6 }], []],
    ["https://imagenes.invalid:8443/a.png", PUBLICA, ["imagenes.invalid"]],
    ["http://imagenes.invalid:8080/a.png", PUBLICA, ["imagenes.invalid"]],
  ]) {
    const { res, fugas, peticiones, consultas } = await exportarConImagen(url);
    assert.deepEqual(fugas, [], url);
    assert.deepEqual(peticiones, [{ url, direcciones }]);
    assert.deepEqual(consultas, nombres, url);
    assert.equal(res.imagenes.length, 1, `${url}: ${res.avisos.join("; ")}`);
  }
});

// ---------- Criterio 4 · Redirecciones validadas salto a salto ----------

test("F1 c4: una redirección hacia una dirección interna o un esquema no permitido no se sigue", async () => {
  const internos = new Map([["interno.invalid", [{ address: "192.168.1.20", family: 4 }]]]);
  const resolver = (nombre) => internos.get(nombre) ?? PUBLICA;

  for (const destino of [
    "http://169.254.169.254/latest/meta-data/a.png",
    "https://169.254.169.254/latest/meta-data/a.png",
    "http://127.0.0.1:8080/a.png",
    "http://2130706433/a.png",
    "https://[::1]/a.png",
    "http://[::ffff:127.0.0.1]/a.png",
    "//10.0.0.5/a.png",
    "https://interno.invalid/a.png",
    "ftp://93.184.216.34/a.png",
    "file:///etc/passwd",
    "data:image/png;base64,iVBORw0KGgo=",
  ]) {
    for (const status of [301, 302, 303, 307, 308]) {
      for (const inicio of ["https://93.184.216.34/inicio.png", "http://cdn.invalid/inicio.png"]) {
        const { res, fugas, peticiones } = await exportarConImagen(inicio, {
          resolver,
          servir: (_url, n) => (n === 1 ? redirigir(destino, status) : respuestaPng()),
        });
        assert.deepEqual(fugas, [], "la descarga no debe salir por fetchFn, que sigue las redirecciones sin validarlas");
        assert.deepEqual(peticiones.map((p) => p.url), [inicio], `no debe seguir ${status} → ${destino}`);
        assert.equal(res.imagenes.length, 0, destino);
        assert.ok(res.avisos.includes(AVISO_NO_PERMITIDA), `${status} → ${destino}: ${res.avisos.join("; ")}`);
      }
    }
  }
});

test("F1 c4: una cadena legítima de redirecciones entre hosts públicos se sigue, validando y fijando cada salto", async () => {
  const otra = [{ address: "1.1.1.1", family: 4 }];
  const { res, fugas, peticiones, consultas } = await exportarConImagen("https://93.184.216.34/inicio.png", {
    resolver: (nombre) => (nombre === "cdn.invalid" ? otra : PUBLICA),
    servir: (_url, n) =>
      n === 1
        ? redirigir("/dos.png", 301)
        : n === 2
          ? redirigir("https://cdn.invalid/tres.png", 307)
          : n === 3
            ? redirigir("http://espejo.invalid:8080/cuatro.png?firma=abc", 302)
            : respuestaPng(),
  });
  assert.deepEqual(fugas, [], "la descarga no debe salir por fetchFn, que sigue las redirecciones sin validarlas");
  assert.deepEqual(peticiones, [
    { url: "https://93.184.216.34/inicio.png", direcciones: PUBLICA },
    { url: "https://93.184.216.34/dos.png", direcciones: PUBLICA },
    { url: "https://cdn.invalid/tres.png", direcciones: otra },
    { url: "http://espejo.invalid:8080/cuatro.png?firma=abc", direcciones: PUBLICA },
  ]);
  assert.deepEqual(consultas, ["cdn.invalid", "espejo.invalid"]);
  // El nombre del archivo sale de la URL original, como antes.
  assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/inicio.png"], res.avisos.join("; "));
  assert.deepEqual(res.imagenes[0].bytes, PNG_MINIMO);
});

test("F1 c5: sigue hasta 20 redirecciones y corta en la 21 con su aviso", async () => {
  // Alterna entre dos hosts públicos; tras `saltos` redirecciones responde con la imagen.
  const cadena = (saltos) => (_url, n) =>
    n <= saltos ? redirigir(`https://${n % 2 ? "1.1.1.1" : IP_PUBLICA}/salto-${n}.png`) : respuestaPng();

  const veinte = await exportarConImagen("https://93.184.216.34/inicio.png", { servir: cadena(20) });
  assert.deepEqual(veinte.fugas, [], "la descarga no debe salir por fetchFn");
  assert.equal(veinte.peticiones.length, 21);
  assert.equal(veinte.peticiones.at(-1).url, "https://93.184.216.34/salto-20.png");
  assert.equal(veinte.res.imagenes.length, 1, veinte.res.avisos.join("; "));

  const veintiuna = await exportarConImagen("https://93.184.216.34/inicio.png", { servir: cadena(21) });
  assert.deepEqual(veintiuna.fugas, []);
  assert.equal(veintiuna.peticiones.length, 21, "la redirección número 21 no se sigue");
  assert.equal(veintiuna.res.imagenes.length, 0);
  assert.ok(veintiuna.res.avisos.includes(AVISO_REDIRECCIONES), veintiuna.res.avisos.join("; "));

  // Un bucle de redirecciones también termina.
  const bucle = await exportarConImagen("https://93.184.216.34/inicio.png", { servir: () => redirigir("/inicio.png") });
  assert.deepEqual(bucle.fugas, []);
  assert.equal(bucle.peticiones.length, 21);
  assert.ok(bucle.res.avisos.includes(AVISO_REDIRECCIONES), bucle.res.avisos.join("; "));
});

// ---------- Criterio 6 · Esquemas ----------

test("F1 c6: una imagen con un esquema que no es http ni https no se pide y deja aviso", async () => {
  for (const url of ["ftp://93.184.216.34/a.png", "file:///etc/passwd", "gopher://93.184.216.34/a.png", "data:image/png;base64,iVBORw0KGgo="]) {
    const { res, fugas, consultas, peticiones } = await exportarConImagen(url);
    assert.deepEqual(fugas, [], url);
    assert.deepEqual(peticiones, [], url);
    assert.deepEqual(consultas, [], url);
    assert.equal(res.imagenes.length, 0, url);
    assert.ok(res.avisos.includes(AVISO_NO_PERMITIDA), `${url}: ${res.avisos.join("; ")}`);
  }
});

// ---------- Criterio 7 · La imagen rechazada no tumba la importación ----------

test("F1 c7: con una imagen rechazada la importación sigue, descarga las demás y avisa con un mensaje claro", async () => {
  const exportarNotion = fn("exportarNotion");
  const main = fn("main");
  const bloques = () => [
    { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Texto antes de las imágenes.")] } },
    bloqueImagen("http://169.254.169.254/latest/meta-data/iam/a.png", "i1"),
    bloqueImagen("https://cdn.invalid/buena.png", "i2"),
    { id: "p2", type: "paragraph", paragraph: { rich_text: [rt("Texto después.")] } },
  ];

  const directo = montar(bloques());
  const res = await exportarNotion(directo.opciones);
  assert.deepEqual(directo.fugas, [], "la imagen interna no debe pedirse");
  assert.deepEqual(directo.peticiones, [{ url: "https://cdn.invalid/buena.png", direcciones: PUBLICA }]);
  assert.equal(res.paginas.length, 1);
  assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/buena.png"]);
  assert.deepEqual(res.avisos, [AVISO_NO_PERMITIDA]);
  const md = res.paginas[0].md;
  assert.ok(md.includes("Texto antes de las imágenes."), md);
  assert.ok(md.includes("Texto después."), md);
  assert.ok(md.includes("![Foto](imagenes/buena.png)"), md);

  // Por la CLI: termina con código 0, cuenta lo exportado y el aviso sale por stderr sin la URL rechazada.
  const cli = montar(bloques());
  const stdout = [];
  const stderr = [];
  const codigo = await main(["--pagina", ID_PAGINA, "--seco"], {
    env: { NOTION_TOKEN: TOKEN_PRUEBA },
    fetchFn: cli.opciones.fetchFn,
    resolverFn: cli.opciones.resolverFn,
    pedirImagenFn: cli.opciones.pedirImagenFn,
    stdout: (s) => stdout.push(s),
    stderr: (s) => stderr.push(s),
  });
  assert.deepEqual(cli.fugas, [], "la imagen interna no debe pedirse");
  assert.equal(codigo, 0, stderr.join("\n"));
  assert.match(stdout.join("\n"), /Exportadas 1 página\(s\) y 1 imagen\(es\)\./);
  assert.deepEqual(stderr, [`Aviso: ${AVISO_NO_PERMITIDA}`]);
  assert.ok(!stderr.join("\n").includes("169.254"), "el aviso no repite la URL rechazada");
});

// ---------- Reproducción del defecto con un servidor real en 127.0.0.1 (sin inyectar el transporte) ----------

test("F1 reproducción: un servicio que escucha en 127.0.0.1 no recibe ninguna petición del importador", { timeout: 30_000 }, async (t) => {
  const exportarNotion = fn("exportarNotion");
  await sinDnsReal(t, async () => {
    const visitas = [];
    const servidor = http.createServer((req, res) => {
      visitas.push(`${req.method} ${req.url}`);
      res.writeHead(200, { "content-type": "image/png" }).end("SECRETO-DEL-SERVICIO-INTERNO");
    });
    await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
    try {
      const puerto = servidor.address().port;
      for (const host of ["127.0.0.1", "2130706433", "0x7f.0.0.1", "127.1"]) {
        // fetchFn atiende a Notion con datos de prueba y deja pasar cualquier otra URL al fetch real, como en producción.
        const montaje = montar([bloqueImagen(`http://${host}:${puerto}/admin/secreto.png`)], {
          transportePorDefecto: true,
          servir: (url, _n, init) => globalThis.fetch(url, init),
        });
        const res = await exportarNotion(montaje.opciones);
        assert.deepEqual(visitas, [], `el importador pidió ${host}:${puerto} al servicio interno`);
        assert.equal(res.imagenes.length, 0, "la respuesta del servicio interno no se guarda como imagen");
        assert.ok(res.avisos.includes(AVISO_NO_PERMITIDA), res.avisos.join("; "));
      }
    } finally {
      servidor.closeAllConnections();
      await new Promise((cerrado) => servidor.close(cerrado));
    }
  });
});

// ---------- Criterio 3 · El transporte por defecto conecta a la dirección fijada ----------

test("F1 c3: pedirImagenFijada (http) conecta a la dirección validada sin resolver el nombre, no sigue redirecciones ni envía credenciales", { timeout: 30_000 }, async (t) => {
  const pedirImagenFijada = fn("pedirImagenFijada");
  await sinDnsReal(t, async () => {
    const vistas = [];
    const servidor = http.createServer((req, res) => {
      vistas.push({ url: req.url, headers: req.headers });
      if (req.url === "/a.png") res.writeHead(200, { "content-type": "image/png" }).end(PNG_MINIMO);
      else if (req.url === "/b.svg") res.writeHead(200, { "content-type": "image/svg+xml", "content-encoding": "gzip" }).end(gzipSync(SVG_MINIMO));
      else if (req.url === "/c.svg") res.writeHead(200, { "content-type": "image/svg+xml", "content-encoding": "br" }).end(brotliCompressSync(SVG_MINIMO));
      else if (req.url === "/salto") res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/a.png" }).end();
      else res.writeHead(404).end();
    });
    await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
    try {
      const puerto = servidor.address().port;
      // `imagenes.invalid` no existe: si el transporte resolviera el nombre, fallaría y el doble de DNS lo delataría.
      const base = `http://imagenes.invalid:${puerto}`;

      const png = await pedirImagenFijada(`${base}/a.png`, { direcciones: LOOPBACK });
      assert.equal(png.status, 200);
      assert.equal(png.ok, true);
      assert.equal(png.headers.get("Content-Type"), "image/png");
      assert.equal(png.headers.get("x-no-existe"), null);
      assert.deepEqual(new Uint8Array(await png.arrayBuffer()), PNG_MINIMO);
      assert.equal(vistas[0].headers.host, `imagenes.invalid:${puerto}`);
      assert.equal(vistas[0].headers.authorization, undefined);
      assert.equal(vistas[0].headers["notion-version"], undefined);
      assert.equal(vistas[0].headers.cookie, undefined);

      // fetch descomprimía por su cuenta; el transporte propio debe seguir entregando el contenido ya decodificado.
      for (const ruta of ["/b.svg", "/c.svg"]) {
        const svg = await pedirImagenFijada(`${base}${ruta}`, { direcciones: LOOPBACK });
        assert.equal(Buffer.from(await svg.arrayBuffer()).toString("utf8"), SVG_MINIMO, ruta);
      }

      // Una redirección se devuelve tal cual: seguirla (o no) lo decide quien valida cada salto.
      const salto = await pedirImagenFijada(`${base}/salto`, { direcciones: LOOPBACK });
      assert.equal(salto.status, 302);
      assert.equal(salto.ok, false);
      assert.equal(salto.headers.get("location"), "http://169.254.169.254/latest/meta-data/a.png");

      // Sin una dirección validada no hay conexión; tampoco a una IP literal que no esté entre las validadas.
      await assert.rejects(async () => pedirImagenFijada(`${base}/a.png`, { direcciones: [] }));
      await assert.rejects(async () => pedirImagenFijada(`${base}/a.png`, {}));
      await assert.rejects(async () => pedirImagenFijada(`${base}/a.png`, { direcciones: [{ address: "imagenes.invalid", family: 4 }] }));
      await assert.rejects(async () => pedirImagenFijada(`http://127.0.0.1:${puerto}/a.png`, { direcciones: PUBLICA }));
      // Y solo habla http o https.
      await assert.rejects(async () => pedirImagenFijada(`ftp://imagenes.invalid:${puerto}/a.png`, { direcciones: LOOPBACK }));

      assert.deepEqual(vistas.map((v) => v.url), ["/a.png", "/b.svg", "/c.svg", "/salto"]);
    } finally {
      servidor.closeAllConnections();
      await new Promise((cerrado) => servidor.close(cerrado));
    }
  });
});

test("F1 c3: pedirImagenFijada (https) abre TLS contra la dirección validada y el nombre viaja solo como SNI", { timeout: 30_000 }, async (t) => {
  const pedirImagenFijada = fn("pedirImagenFijada");
  await sinDnsReal(t, async () => {
    // Servidor TCP en loopback: basta con ver llegar el saludo TLS para saber a qué dirección se conectó.
    const saludos = [];
    const servidor = net.createServer((socket) => {
      let recibido = Buffer.alloc(0);
      socket.on("error", () => {});
      socket.on("data", (datos) => {
        recibido = Buffer.concat([recibido, datos]);
        // Cabecera de registro TLS: tipo (1 byte), versión (2) y longitud (2). Con el registro completo, se corta.
        if (recibido.length >= 5 && recibido.length >= 5 + recibido.readUInt16BE(3)) {
          saludos.push(recibido);
          socket.destroy();
        }
      });
    });
    await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
    try {
      const url = `https://imagenes.invalid:${servidor.address().port}/a.png`;
      await assert.rejects(async () => pedirImagenFijada(url, { direcciones: LOOPBACK }));
      assert.equal(saludos.length, 1, "la conexión llegó a la dirección fijada");
      assert.equal(saludos[0][0], 0x16, "lo que llega es un saludo TLS: el transporte es https");
      assert.ok(saludos[0].includes("imagenes.invalid"), "el nombre viaja solo como SNI");
    } finally {
      await new Promise((cerrado) => servidor.close(cerrado));
    }
  });
});

// ---------- Criterio 8 · No regresión: lo que hoy se descarga se sigue descargando igual ----------
// Estas pruebas pasan antes y después del arreglo: `servir` contesta igual por el camino de hoy y por el nuevo.

test("F1 c8 (no regresión): imágenes http:// y https:// de hosts públicos se descargan", async () => {
  for (const url of [
    "https://93.184.216.34/a.png",
    "http://93.184.216.34/a.png",
    "https://imagenes.invalid/a.png",
    "http://imagenes.invalid/a.png",
    "http://imagenes.invalid:8080/a.png",
    "https://prod-files-secure.s3.us-west-2.amazonaws.com/img/a.png?X-Amz-Signature=abc",
    "https://[2606:4700:4700::1111]/a.png",
    // Vecinas de los rangos reservados que sí son públicas: no hay que bloquear de más.
    "http://9.255.255.255/a.png",
    "http://11.0.0.1/a.png",
    "http://100.63.255.255/a.png",
    "http://100.128.0.1/a.png",
    "http://126.255.255.255/a.png",
    "http://128.0.0.1/a.png",
    "http://169.253.255.255/a.png",
    "http://169.255.0.1/a.png",
    "http://172.15.255.255/a.png",
    "http://172.32.0.1/a.png",
    "http://192.167.255.255/a.png",
    "http://192.169.0.1/a.png",
    "http://223.255.255.254/a.png",
  ]) {
    const { res } = await exportarConImagen(url);
    assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/a.png"], `${url}: ${res.avisos.join("; ")}`);
    assert.deepEqual(res.imagenes[0].bytes, PNG_MINIMO, url);
    assert.equal(res.imagenes[0].origenUrl, url);
    assert.deepEqual(res.avisos, [], url);
    assert.ok(res.paginas[0].md.includes("![Foto](imagenes/a.png)"), res.paginas[0].md);
  }
});

test("F1 c8 (no regresión): cada formato que hoy se acepta se sigue aceptando, con el mismo nombre y los mismos bytes", async () => {
  const texto = (s) => new TextEncoder().encode(s);
  const svg = texto(SVG_MINIMO);
  const svgConProlog = texto(`<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator -->\n${SVG_MINIMO}`);
  // [caso, ruta de la URL, Content-Type (null = sin cabecera), cuerpo, archivo esperado]
  const aceptadas = [
    ["PNG por tipo", "/placa.png", "image/png", PNG_MINIMO, "imagenes/placa.png"],
    ["JPEG por tipo image/jpeg", "/foto.jpg", "image/jpeg", JPEG_MINIMO, "imagenes/foto.jpg"],
    ["JPEG por tipo image/jpg", "/foto.jpg", "image/jpg", JPEG_MINIMO, "imagenes/foto.jpg"],
    ["JPEG con extensión .jpeg y tipo image/jpeg", "/foto.jpeg", "image/jpeg", JPEG_MINIMO, "imagenes/foto.jpg"],
    ["WebP por tipo", "/foto.webp", "image/webp", WEBP_MINIMO, "imagenes/foto.webp"],
    ["SVG por tipo", "/logo.svg", "image/svg+xml", svg, "imagenes/logo.svg"],
    ["SVG con declaración XML y comentario", "/logo.svg", "image/svg+xml", svgConProlog, "imagenes/logo.svg"],
    ["tipo con parámetros", "/logo.svg", "image/svg+xml; charset=utf-8", svg, "imagenes/logo.svg"],
    ["tipo en mayúsculas", "/placa.png", "IMAGE/PNG", PNG_MINIMO, "imagenes/placa.png"],
    ["sin extensión en la URL", "/descarga", "image/png", PNG_MINIMO, "imagenes/descarga.png"],
    ["URL firmada de S3 con tipo genérico: decide la extensión", "/placa.png?X-Amz-Signature=abc", "application/octet-stream", PNG_MINIMO, "imagenes/placa.png"],
    ["extensión .jpg con tipo genérico", "/foto.jpg", "application/octet-stream", JPEG_MINIMO, "imagenes/foto.jpg"],
    ["extensión .jpeg con tipo genérico", "/foto.jpeg", "binary/octet-stream", JPEG_MINIMO, "imagenes/foto.jpeg"],
    ["extensión .webp con tipo genérico", "/foto.webp", "application/octet-stream", WEBP_MINIMO, "imagenes/foto.webp"],
    ["extensión .svg con tipo genérico", "/logo.svg", "text/plain", svg, "imagenes/logo.svg"],
    ["extensión en mayúsculas", "/PLACA.PNG", "application/octet-stream", PNG_MINIMO, "imagenes/PLACA.png"],
    ["sin Content-Type: decide la extensión", "/placa.png", null, PNG_MINIMO, "imagenes/placa.png"],
    ["el tipo declarado manda sobre la extensión", "/foto.webp", "image/jpeg", WEBP_MINIMO, "imagenes/foto.jpg"],
    ["JPEG servido como image/png", "/foto.png", "image/png", JPEG_MINIMO, "imagenes/foto.png"],
  ];
  for (const esquema of ["https", "http"]) {
    for (const [caso, ruta, tipo, cuerpo, esperado] of aceptadas) {
      const { res } = await exportarConImagen(`${esquema}://93.184.216.34${ruta}`, {
        servir: () => {
          const r = new Response(cuerpo, { status: 200 });
          r.headers.delete("content-type");
          if (tipo) r.headers.set("content-type", tipo);
          return r;
        },
      });
      assert.deepEqual(res.imagenes.map((i) => i.ruta), [esperado], `${caso} (${esquema}): ${res.avisos.join("; ")}`);
      assert.deepEqual(res.imagenes[0].bytes, new Uint8Array(cuerpo), caso);
      assert.deepEqual(res.avisos, [], caso);
    }
  }

  // Lo que hoy no se admite sigue sin admitirse, con el aviso de siempre.
  for (const [caso, ruta, tipo] of [
    ["GIF", "/anim.gif", "image/gif"],
    ["sin tipo de imagen ni extensión admitida", "/descarga", "application/octet-stream"],
  ]) {
    const { res } = await exportarConImagen(`https://93.184.216.34${ruta}`, {
      servir: () => new Response(PNG_MINIMO, { status: 200, headers: { "content-type": tipo } }),
    });
    assert.equal(res.imagenes.length, 0, caso);
    assert.deepEqual(res.avisos, [`Se omitió una imagen con formato no admitido en «${TITULO}».`], caso);
  }
});

test("F1 c8 (no regresión): los avisos de error HTTP, tamaño e imagen vacía no cambian", async () => {
  for (const [caso, servir, aviso] of [
    ["404", () => new Response("no", { status: 404 }), `No se pudo descargar la imagen (404) en «${TITULO}».`],
    [
      "Content-Length mayor a 10 MB",
      () => new Response(PNG_MINIMO, { status: 200, headers: { "content-type": "image/png", "content-length": String(11 * 1024 * 1024) } }),
      `Se omitió una imagen mayor a 10 MB en «${TITULO}».`,
    ],
    ["vacía", () => new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "image/png" } }), `Se omitió una imagen vacía o mayor a 10 MB en «${TITULO}».`],
    [
      "fallo de red",
      () => {
        throw new Error("ECONNRESET");
      },
      `No se pudo descargar una imagen en «${TITULO}».`,
    ],
  ]) {
    const { res } = await exportarConImagen("https://93.184.216.34/a.png", { servir });
    assert.equal(res.paginas.length, 1, caso);
    assert.equal(res.imagenes.length, 0, caso);
    assert.deepEqual(res.avisos, [aviso], caso);
  }
});
