// Lote F1b · Topes del transporte propio de imágenes del importador de Notion (tools/importar-notion.mjs).
// Tres defectos que dejó F1 en `pedirImagenFijada`:
//  1. el cuerpo se leía entero en memoria y el tope de 10 MB se comprobaba después;
//  2. se encadenaba un descompresor por cada entrada de `Content-Encoding`, sin tope;
//  3. el `lookup` fijado ignoraba la familia (4 o 6) que pedía quien conecta.
// Ninguna prueba sale a la red: los servidores escuchan solo en 127.0.0.1 y el DNS real queda bloqueado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { Transform } from "node:stream";
import zlib, { brotliCompressSync, constants as zlibConstantes, deflateSync, gzipSync } from "node:zlib";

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

const MB = 1024 * 1024;
const TOPE = 10 * MB; // LIMITES.imagen
// Lo que el servidor de prueba llega a mandar como mucho. Sin el arreglo, el cliente lo lee entero.
const ENVIO_MAXIMO = 64 * MB;
// Holgura para lo que queda en vuelo al cortar: búferes del socket de loopback y de los flujos.
const HOLGURA_RED = 8 * MB;
const HOLGURA_DESCOMPRESION = 1 * MB;

const TOKEN_PRUEBA = "secret_TestTokenNoDebeFiltrarseNunca123456";
const ID_PAGINA = "88888888-8888-8888-8888-888888888888";
const TITULO = "Con Imagen";
const PNG_MINIMO = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const SVG_MINIMO = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const LOOPBACK = [{ address: "127.0.0.1", family: 4 }];
const PUBLICA = [{ address: "93.184.216.34", family: 4 }];

const AVISO_GRANDE = `Se omitió una imagen mayor a 10 MB en «${TITULO}».`;
const AVISO_FALLO = `No se pudo descargar una imagen en «${TITULO}».`;

/** Bloquea el DNS real durante `cuerpo` y comprueba al final que nadie lo usó (igual que en F1). */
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

/**
 * Cuenta los descompresores que crea la herramienta (`createGunzip`, `createInflate`, `createBrotliDecompress` de
 * node:zlib) y los bytes ya descomprimidos que producen. `espia.restaurar()` deshace solo estos dobles.
 */
function espiarDescompresores(t) {
  const espia = { creados: [], producidos: 0 };
  const dobles = [];
  espia.restaurar = () => {
    for (const d of dobles) d.mock.restore();
    syncBuiltinESMExports();
  };
  for (const nombre of ["createGunzip", "createInflate", "createBrotliDecompress"]) {
    const original = zlib[nombre];
    dobles.push(t.mock.method(zlib, nombre, (...args) => {
      const flujo = original(...args);
      espia.creados.push(nombre);
      flujo.push = (trozo, codificacion) => {
        if (trozo) espia.producidos += trozo.length;
        return Transform.prototype.push.call(flujo, trozo, codificacion);
      };
      return flujo;
    }));
  }
  syncBuiltinESMExports();
  return espia;
}

/**
 * Servidor de imágenes en 127.0.0.1. `rutas[ruta](req, res, registro)` contesta; `registro` guarda por ruta los
 * bytes que se llegaron a escribir y si la respuesta se cortó antes de terminar.
 */
async function conServidor(rutas, cuerpo) {
  const registros = {};
  const servidor = http.createServer((req, res) => {
    const registro = { escritos: 0, terminada: false, cortada: false };
    registros[req.url] = registro;
    res.on("finish", () => (registro.terminada = true));
    res.on("close", () => (registro.cortada = !registro.terminada));
    const atender = rutas[req.url];
    if (atender) atender(req, res, registro);
    else res.writeHead(404).end();
  });
  await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
  try {
    await cuerpo({ base: `http://imagenes.invalid:${servidor.address().port}`, registros });
  } finally {
    servidor.closeAllConnections();
    await new Promise((cerrado) => servidor.close(cerrado));
  }
}

/** Escribe `total` bytes en trozos de 64 KB respetando la contrapresión, y para si el cliente corta. */
function escribirFlujo(res, registro, total, trozo = Buffer.alloc(64 * 1024, 0x41)) {
  const escribir = () => {
    while (registro.escritos < total) {
      if (res.destroyed) return;
      const parte = trozo.subarray(0, Math.min(trozo.length, total - registro.escritos));
      registro.escritos += parte.length;
      if (!res.write(parte)) {
        res.once("drain", escribir);
        return;
      }
    }
    res.end();
  };
  escribir();
}

/** Pide la imagen con el transporte real y lee el cuerpo; devuelve los bytes o el error. */
async function pedirYLeer(url, direcciones = LOOPBACK) {
  const pedirImagenFijada = fn("pedirImagenFijada");
  try {
    const resp = await pedirImagenFijada(url, { direcciones });
    return { resp, bytes: new Uint8Array(await resp.arrayBuffer()) };
  } catch (error) {
    return { error };
  }
}

// Cuerpos comprimidos de 64 MB de ceros: unos pocos KB por la red y 64 MB al descomprimirlos.
const CEROS = Buffer.alloc(ENVIO_MAXIMO);
const BOMBAS = {
  gzip: gzipSync(CEROS, { level: 1 }),
  br: brotliCompressSync(CEROS, { params: { [zlibConstantes.BROTLI_PARAM_QUALITY]: 1 } }),
  deflate: deflateSync(CEROS, { level: 1 }),
};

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
const bloqueImagen = (url, id) => ({ id, type: "image", image: { type: "external", external: { url }, caption: [rt("Foto")] } });

/**
 * Opciones de `exportarNotion`/`main` para una página con `urlsImagen`. Las imágenes van por el transporte real
 * (`pedirImagenFijada`) contra el servidor de prueba en loopback: el host `imagenes.invalid` «resuelve» a una IP
 * pública para pasar la validación de F1, y el `pedirImagenFn` inyectado reconecta esa petición a 127.0.0.1.
 */
function montarConTransporteReal(urlsImagen) {
  const pedirImagenFijada = fn("pedirImagenFijada");
  const bloques = [
    { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Texto antes de las imágenes.")] } },
    ...urlsImagen.map((u, i) => bloqueImagen(u, `i${i + 1}`)),
    { id: "p2", type: "paragraph", paragraph: { rich_text: [rt("Texto después.")] } },
  ];
  const fugas = [];
  return {
    fugas,
    opciones: {
      paginas: [ID_PAGINA],
      token: TOKEN_PRUEBA,
      fetchFn: async (url) => {
        const u = String(url);
        if (u === `https://api.notion.com/v1/pages/${ID_PAGINA}`) {
          return json({ object: "page", id: ID_PAGINA, properties: { title: { id: "title", type: "title", title: [rt(TITULO)] } } });
        }
        if (u === `https://api.notion.com/v1/blocks/${ID_PAGINA}/children?page_size=100`) {
          return json({ object: "list", results: bloques, next_cursor: null, has_more: false });
        }
        if (u.startsWith("https://api.notion.com/")) return json({ object: "error", message: `No mockeado: ${u}` }, 404);
        fugas.push(u);
        return new Response("no", { status: 500 });
      },
      resolverFn: async () => PUBLICA,
      pedirImagenFn: (url, opciones) => pedirImagenFijada(url, { ...opciones, direcciones: LOOPBACK }),
    },
  };
}

// ---------- Criterio 1 · La lectura del cuerpo se corta en cuanto pasa del tope ----------

test("F1b c1: un cuerpo sin comprimir que pasa de 10 MB se deja de leer en cuanto cruza el tope y la respuesta se destruye", { timeout: 60_000 }, async (t) => {
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        // Sin Content-Length (chunked): solo se sabe que es grande leyéndolo.
        "/sin-fin.png": (_req, res, registro) => {
          res.writeHead(200, { "content-type": "image/png" });
          escribirFlujo(res, registro, ENVIO_MAXIMO);
        },
      },
      async ({ base, registros }) => {
        const { error, bytes } = await pedirYLeer(`${base}/sin-fin.png`);
        // Dejar que el servidor vea el cierre.
        await new Promise((listo) => setTimeout(listo, 200));
        const r = registros["/sin-fin.png"];
        assert.ok(error, `arrayBuffer() debe rechazar al pasar de 10 MB; entregó ${bytes?.length} bytes`);
        assert.ok(
          r.escritos <= TOPE + HOLGURA_RED,
          `la lectura no se cortó: el servidor llegó a mandar ${(r.escritos / MB).toFixed(1)} MB (tope 10 MB + ${HOLGURA_RED / MB} MB de holgura)`,
        );
        assert.equal(r.cortada, true, "el cliente debe destruir la respuesta, no esperar a que termine");
      },
    );
  });
});

test("F1b c1: una bomba de descompresión (gzip, br, deflate) se corta al pasar de 10 MB ya descomprimidos", { timeout: 60_000 }, async (t) => {
  await sinDnsReal(t, async () => {
    await conServidor(
      Object.fromEntries(
        Object.entries(BOMBAS).map(([codificacion, cuerpo]) => [
          `/bomba-${codificacion}.png`,
          (_req, res) => res.writeHead(200, { "content-type": "image/png", "content-encoding": codificacion }).end(cuerpo),
        ]),
      ),
      async ({ base }) => {
        for (const codificacion of Object.keys(BOMBAS)) {
          const espia = espiarDescompresores(t);
          let resultado;
          try {
            resultado = await pedirYLeer(`${base}/bomba-${codificacion}.png`);
          } finally {
            espia.restaurar();
          }
          assert.ok(resultado.error, `${codificacion}: arrayBuffer() debe rechazar; entregó ${resultado.bytes?.length} bytes`);
          assert.ok(espia.creados.length >= 1, `${codificacion}: el cuerpo se descomprime con node:zlib (${espia.creados})`);
          assert.ok(
            espia.producidos <= TOPE + HOLGURA_DESCOMPRESION,
            `${codificacion}: se descomprimieron ${(espia.producidos / MB).toFixed(1)} MB; debe parar al pasar de 10 MB`,
          );
        }
      },
    );
  });
});

// ---------- Criterio 2 · Tope de capas de Content-Encoding ----------

/** Aplica las codificaciones en el orden de la cabecera (la última es la exterior, como en HTTP). */
function codificarEnCapas(datos, codificaciones) {
  const f = { gzip: (b) => gzipSync(b), br: (b) => brotliCompressSync(b), deflate: (b) => deflateSync(b) };
  return codificaciones.reduce((acc, c) => f[c](acc), Buffer.from(datos));
}

test("F1b c2: con más de 5 capas de Content-Encoding la imagen se rechaza sin crear ningún descompresor", { timeout: 60_000 }, async (t) => {
  const casos = [
    ["6 capas gzip", Array(6).fill("gzip")],
    ["6 capas mezcladas", ["gzip", "br", "deflate", "gzip", "br", "deflate"]],
    ["1000 capas gzip", Array(1000).fill("gzip")],
  ];
  await sinDnsReal(t, async () => {
    const rutas = {};
    for (const [, capas] of casos) {
      // El cuerpo es válido: sin el tope, se decodificaría capa a capa y la imagen se aceptaría.
      const cuerpo = codificarEnCapas(SVG_MINIMO, capas.length > 6 ? capas.slice(0, 2) : capas);
      rutas[`/capas-${capas.length}-${capas[1]}.svg`] = (_req, res) =>
        res.writeHead(200, { "content-type": "image/svg+xml", "content-encoding": capas.join(", ") }).end(cuerpo);
    }
    await conServidor(rutas, async ({ base }) => {
      for (const [caso, capas] of casos) {
        const espia = espiarDescompresores(t);
        let resultado;
        try {
          resultado = await pedirYLeer(`${base}/capas-${capas.length}-${capas[1]}.svg`);
        } finally {
          espia.restaurar();
        }
        assert.ok(resultado.error, `${caso}: debe rechazarse (pedirImagenFijada o arrayBuffer), no entregar el cuerpo`);
        assert.deepEqual(espia.creados, [], `${caso}: no debe instanciar ningún descompresor`);
      }
    });
  });
});

// ---------- Criterio 3 · Lo que ve la persona: la importación sigue y avisa ----------

test("F1b c3: una imagen que pasa del tope al leerla o con demasiadas capas se omite con aviso y la importación sigue", { timeout: 60_000 }, async (t) => {
  const exportarNotion = fn("exportarNotion");
  const main = fn("main");
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/grande.png": (_req, res, registro) => {
          res.writeHead(200, { "content-type": "image/png" });
          escribirFlujo(res, registro, ENVIO_MAXIMO);
        },
        "/bomba.png": (_req, res) => res.writeHead(200, { "content-type": "image/png", "content-encoding": "gzip" }).end(BOMBAS.gzip),
        "/capas.png": (_req, res) =>
          res.writeHead(200, { "content-type": "image/png", "content-encoding": Array(6).fill("gzip").join(", ") }).end(codificarEnCapas(PNG_MINIMO, Array(6).fill("gzip"))),
        "/buena.png": (_req, res) => res.writeHead(200, { "content-type": "image/png" }).end(PNG_MINIMO),
      },
      async ({ base }) => {
        const urls = [`${base}/grande.png`, `${base}/bomba.png`, `${base}/capas.png`, `${base}/buena.png`];
        const avisosEsperados = [AVISO_GRANDE, AVISO_GRANDE, AVISO_FALLO];

        const directo = montarConTransporteReal(urls);
        const res = await exportarNotion(directo.opciones);
        assert.deepEqual(directo.fugas, [], "las imágenes no pasan por fetchFn");
        assert.equal(res.paginas.length, 1);
        assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/buena.png"], res.avisos.join("; "));
        assert.deepEqual(res.imagenes[0].bytes, PNG_MINIMO);
        assert.deepEqual(res.avisos, avisosEsperados);
        const md = res.paginas[0].md;
        assert.ok(md.includes("Texto antes de las imágenes.") && md.includes("Texto después."), md);
        assert.ok(md.includes("![Foto](imagenes/buena.png)"), md);

        // Por la CLI: código 0, cuenta lo exportado y los avisos salen por stderr sin repetir la URL.
        const cli = montarConTransporteReal(urls);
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
        assert.equal(codigo, 0, stderr.join("\n"));
        assert.match(stdout.join("\n"), /Exportadas 1 página\(s\) y 1 imagen\(es\)\./);
        assert.deepEqual(stderr, avisosEsperados.map((a) => `Aviso: ${a}`));
        assert.ok(!/imagenes\.invalid|grande\.png|bomba\.png|capas\.png/.test(stderr.join("\n")), "los avisos no repiten la URL");
      },
    );
  });
});

// ---------- Criterio 4 · El lookup fijado respeta la familia pedida ----------

/**
 * Captura el `lookup` que `pedirImagenFijada` pasa a http.request / https.request, sin abrir ninguna conexión.
 */
async function capturarLookup(t, url, direcciones) {
  const pedirImagenFijada = fn("pedirImagenFijada");
  let lookup = null;
  const falsa = (_destino, opciones) => {
    lookup = opciones?.lookup ?? null;
    const req = new EventEmitter();
    req.end = () => process.nextTick(() => req.emit("error", new Error("petición de prueba")));
    req.destroy = () => {};
    req.setTimeout = () => req;
    return req;
  };
  const dobles = [t.mock.method(http, "request", falsa), t.mock.method(https, "request", falsa)];
  try {
    await pedirImagenFijada(url, { direcciones }).catch(() => {});
  } finally {
    for (const d of dobles) d.mock.restore();
  }
  assert.equal(typeof lookup, "function", "pedirImagenFijada pasa un lookup propio en las opciones de la petición");
  return (opciones) =>
    new Promise((listo) => {
      const retorno = (err, address, family) => listo({ err, address, family });
      if (opciones === undefined) lookup("imagenes.invalid", retorno);
      else lookup("imagenes.invalid", opciones, retorno);
    });
}

test("F1b c4: el lookup fijado entrega solo direcciones validadas de la familia pedida y falla limpio si no hay", async (t) => {
  const V4 = { address: "93.184.216.34", family: 4 };
  const V6 = { address: "2606:4700:4700::1111", family: 6 };
  const V4B = { address: "1.1.1.1", family: 4 };
  const validadas = new Set([V4, V6, V4B].map((d) => d.address));

  for (const esquema of ["http", "https"]) {
    const mixtas = await capturarLookup(t, `${esquema}://imagenes.invalid/a.png`, [V4, V6, V4B]);

    // Una sola dirección: la de la familia pedida.
    for (const [opciones, esperada] of [
      [{ family: 6 }, V6],
      [{ family: 4 }, V4],
      [{ family: 6, hints: 0 }, V6],
      [6, V6],
      [4, V4],
    ]) {
      const r = await mixtas(opciones);
      assert.ifError(r.err);
      assert.deepEqual({ address: r.address, family: r.family }, esperada, `${esquema} ${JSON.stringify(opciones)}`);
    }
    // Sin preferencia: cualquiera de las validadas, con su familia correcta.
    for (const opciones of [{ family: 0 }, {}, 0, undefined]) {
      const r = await mixtas(opciones);
      assert.ifError(r.err);
      assert.ok(validadas.has(r.address), `${esquema} ${JSON.stringify(opciones)}: ${r.address}`);
      assert.equal(r.family, net.isIP(r.address));
    }
    // all: true filtra por familia igual que dns.lookup.
    for (const [opciones, esperadas] of [
      [{ all: true }, [V4, V6, V4B]],
      [{ all: true, family: 0 }, [V4, V6, V4B]],
      [{ all: true, family: 4 }, [V4, V4B]],
      [{ all: true, family: 6 }, [V6]],
    ]) {
      const r = await mixtas(opciones);
      assert.ifError(r.err);
      assert.deepEqual(r.address, esperadas, `${esquema} ${JSON.stringify(opciones)}`);
    }

    // Si no hay ninguna de esa familia: error, nunca una dirección de otra familia ni una no validada.
    const soloV4 = await capturarLookup(t, `${esquema}://imagenes.invalid/a.png`, [V4, V4B]);
    for (const opciones of [{ family: 6 }, 6, { family: 6, all: true }]) {
      const r = await soloV4(opciones);
      assert.ok(r.err instanceof Error, `${esquema} ${JSON.stringify(opciones)}: debe fallar; entregó ${JSON.stringify(r.address)}`);
      assert.ok(!r.address || (Array.isArray(r.address) && r.address.length === 0), `${esquema} ${JSON.stringify(opciones)}: sin dirección`);
    }
    const soloV6 = await capturarLookup(t, `${esquema}://imagenes.invalid/a.png`, [V6]);
    const r = await soloV6({ family: 4 });
    assert.ok(r.err instanceof Error, `${esquema} family 4 sin IPv4 validada: debe fallar; entregó ${JSON.stringify(r.address)}`);
  }
});

// ---------- Criterio 5 · No regresión ----------
// Estas pruebas pasan antes y después del arreglo.

test("F1b c5 (no regresión): una imagen de exactamente 10 MB se acepta, sin comprimir y descomprimida", { timeout: 60_000 }, async (t) => {
  const exacta = Buffer.alloc(TOPE, 0x42);
  exacta.set(PNG_MINIMO, 0);
  const exactaGzip = gzipSync(exacta, { level: 1 });
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/exacta.png": (_req, res, registro) => {
          res.writeHead(200, { "content-type": "image/png" });
          escribirFlujo(res, registro, TOPE, exacta);
        },
        "/exacta-gzip.png": (_req, res) => res.writeHead(200, { "content-type": "image/png", "content-encoding": "gzip" }).end(exactaGzip),
        "/exacta-cl.png": (_req, res) => res.writeHead(200, { "content-type": "image/png", "content-length": String(TOPE) }).end(exacta),
      },
      async ({ base }) => {
        for (const ruta of ["/exacta.png", "/exacta-gzip.png", "/exacta-cl.png"]) {
          const { error, bytes } = await pedirYLeer(`${base}${ruta}`);
          assert.ifError(error);
          assert.equal(bytes.length, TOPE, ruta);
          assert.ok(Buffer.from(bytes).equals(exacta), ruta);
        }
        const exportarNotion = fn("exportarNotion");
        const montaje = montarConTransporteReal([`${base}/exacta.png`]);
        const res = await exportarNotion(montaje.opciones);
        assert.deepEqual(res.avisos, []);
        assert.deepEqual(res.imagenes.map((i) => i.ruta), ["imagenes/exacta.png"]);
        assert.equal(res.imagenes[0].bytes.length, TOPE);
      },
    );
  });
});

test("F1b c5 (no regresión): gzip, x-gzip, br y deflate simples, y hasta 5 capas, se siguen decodificando", { timeout: 60_000 }, async (t) => {
  const casos = [
    ["gzip", ["gzip"]],
    ["x-gzip", ["x-gzip"]],
    ["br", ["br"]],
    ["deflate", ["deflate"]],
    ["mayúsculas", ["GZIP"]],
    ["dos capas", ["deflate", "gzip"]],
    ["5 capas", ["gzip", "br", "deflate", "gzip", "br"]],
  ];
  const codificar = { gzip: gzipSync, "x-gzip": gzipSync, GZIP: gzipSync, br: brotliCompressSync, deflate: deflateSync };
  await sinDnsReal(t, async () => {
    const rutas = {};
    casos.forEach(([, capas], i) => {
      const cuerpo = capas.reduce((acc, c) => codificar[c](acc), Buffer.from(SVG_MINIMO));
      rutas[`/c${i}.svg`] = (_req, res) => res.writeHead(200, { "content-type": "image/svg+xml", "content-encoding": capas.join(", ") }).end(cuerpo);
    });
    await conServidor(rutas, async ({ base }) => {
      for (const [i, [caso]] of casos.entries()) {
        const { error, bytes } = await pedirYLeer(`${base}/c${i}.svg`);
        assert.ifError(error);
        assert.equal(Buffer.from(bytes).toString("utf8"), SVG_MINIMO, caso);
      }
    });
  });
});
