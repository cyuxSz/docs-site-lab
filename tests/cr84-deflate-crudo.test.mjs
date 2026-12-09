// Lote CR84 · `Content-Encoding: deflate` sin envoltura zlib en el transporte de imágenes del importador de Notion.
// Hilo de revisión del PR 84: con DEFLATE crudo, `createInflate` falla y la imagen acaba como aviso genérico,
// cuando el fetch que se sustituyó la descargaba. Se exige detectar la cabecera zlib (2 primeros bytes) y usar
// `createInflateRaw` si no está, sin perder el tope de 10 MB ya descomprimidos ni el tope de 5 capas.
// Ninguna prueba sale a la red: el servidor escucha solo en 127.0.0.1 y el DNS real queda bloqueado.
import { test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { Transform } from "node:stream";
import zlib, { deflateRawSync, deflateSync, gzipSync } from "node:zlib";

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
const HOLGURA_DESCOMPRESION = 1 * MB;
const TOKEN_PRUEBA = "secret_TestTokenNoDebeFiltrarseNunca123456";
const ID_PAGINA = "84848484-8484-8484-8484-848484848484";
const TITULO = "Con Imagen";
const PNG_MINIMO = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const SVG_MINIMO = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const LOOPBACK = [{ address: "127.0.0.1", family: 4 }];
const PUBLICA = [{ address: "93.184.216.34", family: 4 }];
const AVISO_FALLO = `No se pudo descargar una imagen en «${TITULO}».`;

/** ¿Los dos primeros bytes forman una cabecera zlib válida (RFC 1950)? Solo para comprobar las muestras. */
const pareceZlib = (b) => b.length >= 2 && (b[0] & 0x0f) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;

/** Bloquea el DNS real durante `cuerpo` y comprueba al final que nadie lo usó (igual que en F1 y F1b). */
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
 * Cuenta los descompresores de node:zlib que crea la herramienta (incluido `createInflateRaw`) y los bytes ya
 * descomprimidos que producen. `espia.restaurar()` deshace solo estos dobles.
 */
function espiarDescompresores(t) {
  const espia = { creados: [], producidos: 0 };
  const dobles = [];
  espia.restaurar = () => {
    for (const d of dobles) d.mock.restore();
    syncBuiltinESMExports();
  };
  for (const nombre of ["createGunzip", "createInflate", "createInflateRaw", "createUnzip", "createBrotliDecompress"]) {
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

/** Servidor de imágenes en 127.0.0.1; `rutas[ruta](req, res)` contesta. */
async function conServidor(rutas, cuerpo) {
  const servidor = http.createServer((req, res) => {
    const atender = rutas[req.url];
    if (atender) atender(req, res);
    else res.writeHead(404).end();
  });
  await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
  try {
    await cuerpo({ base: `http://imagenes.invalid:${servidor.address().port}` });
  } finally {
    servidor.closeAllConnections();
    await new Promise((cerrado) => servidor.close(cerrado));
  }
}

/** Contesta con `cuerpo` y la codificación dada en una sola escritura. */
const responder = (tipo, codificacion, cuerpo) => (_req, res) =>
  res.writeHead(200, { "content-type": tipo, "content-encoding": codificacion }).end(cuerpo);

/** Contesta mandando primero un solo byte y, tras una pausa, el resto: la cabecera zlib llega partida. */
const responderPartido = (tipo, codificacion, cuerpo) => (_req, res) => {
  res.writeHead(200, { "content-type": tipo, "content-encoding": codificacion });
  res.flushHeaders();
  res.write(cuerpo.subarray(0, 1));
  setTimeout(() => res.end(cuerpo.subarray(1)), 80);
};

/** Pide la imagen con el transporte real y lee el cuerpo; devuelve los bytes o el error. */
async function pedirYLeer(url) {
  const pedirImagenFijada = fn("pedirImagenFijada");
  try {
    const resp = await pedirImagenFijada(url, { direcciones: LOOPBACK });
    return { resp, bytes: Buffer.from(await resp.arrayBuffer()) };
  } catch (error) {
    return { error };
  }
}

/** Como `pedirYLeer`, pero falla si no termina (ni bien ni mal) en `ms`: nada se queda esperando bytes. */
async function pedirYLeerConPlazo(url, ms = 5_000) {
  let reloj;
  const plazo = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new Error(`no terminó en ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([pedirYLeer(url), plazo]);
  } finally {
    clearTimeout(reloj);
  }
}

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

/** Opciones de `exportarNotion` con las imágenes por el transporte real contra el servidor de loopback. */
function montarConTransporteReal(urlsImagen) {
  const pedirImagenFijada = fn("pedirImagenFijada");
  const bloques = [
    { id: "p1", type: "paragraph", paragraph: { rich_text: [rt("Texto antes de las imágenes.")] } },
    ...urlsImagen.map((u, i) => bloqueImagen(u, `i${i + 1}`)),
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

// Muestras: DEFLATE crudo (sin envoltura) y con envoltura zlib.
const SVG_CRUDO = deflateRawSync(Buffer.from(SVG_MINIMO));
const PNG_CRUDO = deflateRawSync(PNG_MINIMO);
const SVG_ZLIB = deflateSync(Buffer.from(SVG_MINIMO));

test("CR84 muestras: el DEFLATE crudo de las pruebas no lleva cabecera zlib y el envuelto sí", () => {
  assert.equal(pareceZlib(SVG_CRUDO), false);
  assert.equal(pareceZlib(PNG_CRUDO), false);
  assert.equal(pareceZlib(SVG_ZLIB), true);
});

// ---------- Criterio 1 · DEFLATE crudo se decodifica ----------

test("CR84 c1: Content-Encoding: deflate con DEFLATE crudo (sin envoltura zlib) se decodifica", { timeout: 30_000 }, async (t) => {
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/crudo.svg": responder("image/svg+xml", "deflate", SVG_CRUDO),
        "/crudo.png": responder("image/png", "deflate", PNG_CRUDO),
        "/crudo-mayus.svg": responder("image/svg+xml", "DEFLATE", SVG_CRUDO),
      },
      async ({ base }) => {
        for (const [ruta, esperado] of [
          ["/crudo.svg", Buffer.from(SVG_MINIMO)],
          ["/crudo.png", PNG_MINIMO],
          ["/crudo-mayus.svg", Buffer.from(SVG_MINIMO)],
        ]) {
          const { error, bytes } = await pedirYLeer(`${base}${ruta}`);
          assert.ifError(error);
          assert.ok(bytes.equals(esperado), `${ruta}: debe entregar los bytes originales; entregó ${bytes.length} bytes`);
        }
      },
    );
  });
});

test("CR84 c1: DEFLATE crudo también se decodifica dentro de varias capas (interior y exterior)", { timeout: 30_000 }, async (t) => {
  const svg = Buffer.from(SVG_MINIMO);
  // La cabecera lista las codificaciones en el orden en que se aplicaron: la última es la exterior.
  const crudoDentro = gzipSync(deflateRawSync(svg)); // "deflate, gzip"
  const crudoFuera = deflateRawSync(gzipSync(svg)); // "gzip, deflate"
  const mezcla = deflateRawSync(deflateSync(svg)); // "deflate, deflate": zlib dentro, crudo fuera
  assert.equal(pareceZlib(crudoFuera), false);
  assert.equal(pareceZlib(mezcla), false);
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/dentro.svg": responder("image/svg+xml", "deflate, gzip", crudoDentro),
        "/fuera.svg": responder("image/svg+xml", "gzip, deflate", crudoFuera),
        "/mezcla.svg": responder("image/svg+xml", "deflate, deflate", mezcla),
      },
      async ({ base }) => {
        for (const ruta of ["/dentro.svg", "/fuera.svg", "/mezcla.svg"]) {
          const { error, bytes } = await pedirYLeer(`${base}${ruta}`);
          assert.ifError(error);
          assert.equal(bytes.toString("utf8"), SVG_MINIMO, ruta);
        }
      },
    );
  });
});

// ---------- Criterio 2 · La cabecera puede llegar partida ----------

test("CR84 c2: la detección funciona aunque el primer trozo del cuerpo traiga un solo byte (crudo y zlib)", { timeout: 30_000 }, async (t) => {
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/partido-crudo.svg": responderPartido("image/svg+xml", "deflate", SVG_CRUDO),
        "/partido-zlib.svg": responderPartido("image/svg+xml", "deflate", SVG_ZLIB),
      },
      async ({ base }) => {
        for (const ruta of ["/partido-crudo.svg", "/partido-zlib.svg"]) {
          const { error, bytes } = await pedirYLeerConPlazo(`${base}${ruta}`);
          assert.ifError(error);
          assert.equal(bytes.toString("utf8"), SVG_MINIMO, ruta);
        }
      },
    );
  });
});

// ---------- Criterio 3 · El tope de 10 MB descomprimidos sigue valiendo con DEFLATE crudo ----------

test("CR84 c3: una bomba de DEFLATE crudo se corta al pasar de 10 MB ya descomprimidos", { timeout: 60_000 }, async (t) => {
  const bomba = deflateRawSync(Buffer.alloc(64 * MB), { level: 1 });
  assert.equal(pareceZlib(bomba), false);
  await sinDnsReal(t, async () => {
    await conServidor({ "/bomba-cruda.png": responder("image/png", "deflate", bomba) }, async ({ base }) => {
      const espia = espiarDescompresores(t);
      let resultado;
      try {
        resultado = await pedirYLeer(`${base}/bomba-cruda.png`);
      } finally {
        espia.restaurar();
      }
      assert.ok(resultado.error, `arrayBuffer() debe rechazar; entregó ${resultado.bytes?.length} bytes`);
      assert.equal(resultado.error.code, "IMAGEN_GRANDE", `debe rechazar por tamaño, no por formato: ${resultado.error.message}`);
      assert.ok(espia.creados.includes("createInflateRaw"), `el DEFLATE crudo se descomprime en flujo con createInflateRaw (${espia.creados})`);
      assert.ok(
        espia.producidos <= TOPE + HOLGURA_DESCOMPRESION,
        `se descomprimieron ${(espia.producidos / MB).toFixed(1)} MB; debe parar al pasar de 10 MB`,
      );
    });
  });
});

// ---------- Criterio 4 · El tope de capas sigue contando el deflate crudo ----------

test("CR84 c4: 6 capas deflate (crudo) se rechazan sin crear ningún descompresor, tampoco createInflateRaw", { timeout: 30_000 }, async (t) => {
  const capas = Array(6).fill("deflate");
  const cuerpo = capas.reduce((acc) => deflateRawSync(acc), Buffer.from(SVG_MINIMO));
  await sinDnsReal(t, async () => {
    await conServidor({ "/seis.svg": responder("image/svg+xml", capas.join(", "), cuerpo) }, async ({ base }) => {
      const espia = espiarDescompresores(t);
      let resultado;
      try {
        resultado = await pedirYLeer(`${base}/seis.svg`);
      } finally {
        espia.restaurar();
      }
      assert.ok(resultado.error, "debe rechazarse, no entregar el cuerpo");
      assert.deepEqual(espia.creados, [], "no debe instanciar ningún descompresor");
    });
  });
});

// ---------- Criterio 5 · Cuerpos raros: ni se cuelgan ni se aceptan como imagen ----------

test("CR84 c5: deflate con cuerpo vacío o de un byte termina (bien o mal) sin quedarse esperando", { timeout: 30_000 }, async (t) => {
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/vacio.svg": responder("image/svg+xml", "deflate", Buffer.alloc(0)),
        "/un-byte.svg": responder("image/svg+xml", "deflate", Buffer.from([0x78])),
      },
      async ({ base }) => {
        for (const ruta of ["/vacio.svg", "/un-byte.svg"]) {
          const resultado = await pedirYLeerConPlazo(`${base}${ruta}`);
          if (!resultado.error) assert.equal(resultado.bytes.length, 0, `${ruta}: si no falla, no hay bytes que entregar`);
        }
      },
    );
  });
});

test("CR84 c5: deflate con bytes que no son ni zlib ni DEFLATE válido se rechaza", { timeout: 30_000 }, async (t) => {
  // 0xFF: no es cabecera zlib y, leído como DEFLATE crudo, declara un tipo de bloque reservado.
  const basura = Buffer.alloc(32, 0xff);
  await sinDnsReal(t, async () => {
    await conServidor({ "/basura.svg": responder("image/svg+xml", "deflate", basura) }, async ({ base }) => {
      const resultado = await pedirYLeerConPlazo(`${base}/basura.svg`);
      assert.ok(resultado.error, `debe rechazarse; entregó ${resultado.bytes?.length} bytes`);
    });
  });
});

// ---------- Criterio 6 · Lo que ve la persona: la imagen se importa sin aviso ----------

test("CR84 c6: exportarNotion importa una imagen servida con DEFLATE crudo sin aviso; la basura sigue dando el aviso genérico", { timeout: 30_000 }, async (t) => {
  const exportarNotion = fn("exportarNotion");
  await sinDnsReal(t, async () => {
    await conServidor(
      {
        "/cruda.png": responder("image/png", "deflate", PNG_CRUDO),
        "/zlib.png": responder("image/png", "deflate", deflateSync(PNG_MINIMO)),
        "/basura.png": responder("image/png", "deflate", Buffer.alloc(32, 0xff)),
      },
      async ({ base }) => {
        const montaje = montarConTransporteReal([`${base}/cruda.png`, `${base}/zlib.png`, `${base}/basura.png`]);
        const res = await exportarNotion(montaje.opciones);
        assert.deepEqual(montaje.fugas, [], "las imágenes no pasan por fetchFn");
        assert.deepEqual(res.imagenes.map((i) => i.ruta).sort(), ["imagenes/cruda.png", "imagenes/zlib.png"], res.avisos.join("; "));
        for (const img of res.imagenes) assert.ok(Buffer.from(img.bytes).equals(PNG_MINIMO), img.ruta);
        assert.deepEqual(res.avisos, [AVISO_FALLO]);
        const md = res.paginas[0].md;
        assert.ok(md.includes("![Foto](imagenes/cruda.png)"), md);
      },
    );
  });
});
