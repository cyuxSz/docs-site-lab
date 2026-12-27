// Copia de los archivos de Electrónica y Mecánica (docs/respaldo.md). La usa .github/workflows/respaldo-d1.yml:
//   node tools/respaldo-archivos.mjs guardar <exportacion.sql>   copia a docs-respaldos lo que falte
//   node tools/respaldo-archivos.mjs restaurar                   devuelve a docs-hardware lo que falte (a mano)
// Cada subida al portal tiene una clave nueva y nunca se reescribe: basta con copiar las claves que no están.
// Los logs son públicos: ningún mensaje lleva nombres de archivos ni de proyectos.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { abrirCopia, crearR2, Fallo } from "./respaldo-d1.mjs";

const ORIGEN = "docs-hardware";
export const CARPETA = "archivos/"; // dentro del bucket de respaldos, aparte de las copias de la base
export const BAJAS = `${CARPETA}bajas.json`;
export const VERIFICADOS = `${CARPETA}verificados.json`; // tamaño y suma de cada copia ya comprobada
export const DIAS_BAJA = 90; // lo borrado en el portal se guarda este tiempo más
const A_LA_VEZ = 4;
const DIA = 86_400_000;

const igual = (a, b) => a !== undefined && b !== undefined && a.size === b.size && (!a.etag || !b.etag || a.etag === b.etag);

async function repartir(lista, fn) {
  const cola = [...lista];
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    for (let x; (x = cola.shift()) !== undefined; ) await fn(x);
  }));
}

// Copia las claves y vuelve a listar el destino: solo cuenta lo que llegó con el mismo tamaño y la misma suma. Con `limpiar` se
// borra lo que llegó mal, para que en el destino solo queden copias comprobadas.
async function copiar({ de, a, claves, aClave, prefijo, objetos, limpiar = false }) {
  await repartir(claves, async (k) => {
    const { cuerpo, tipo } = await de.bajarConTipo(objetos.get(k).clave);
    await a.subir(aClave(k), cuerpo, tipo);
  });
  if (!claves.length) return;
  const ahora = new Map((await a.listarObjetos(prefijo)).map((o) => [o.key, o]));
  const mal = claves.filter((k) => !igual(objetos.get(k), ahora.get(aClave(k))));
  if (limpiar) await repartir(mal.filter((k) => ahora.has(aClave(k))), (k) => a.borrar(aClave(k)));
  if (mal.length) throw new Fallo(`${mal.length} de ${claves.length} archivos no llegaron bien. Vuelve a lanzarlo: solo repite los que falten.`);
}

async function leerTodo({ archivos, respaldos }) {
  await respaldos.comprobar();
  const originales = new Map((await archivos.listarObjetos("hw/")).map((o) => [o.key, { ...o, clave: o.key }]));
  const copias = new Map((await respaldos.listarObjetos(`${CARPETA}hw/`)).map((o) => [o.key.slice(CARPETA.length), { ...o, clave: o.key }]));
  const leerLista = async (nombre, danada) => {
    if (!(await respaldos.listarObjetos(nombre)).some((o) => o.key === nombre)) return {};
    try {
      return JSON.parse((await respaldos.bajar(nombre)).toString("utf8"));
    } catch (e) {
      if (e instanceof Fallo) throw e;
      throw new Fallo(danada);
    }
  };
  const bajas = await leerLista(BAJAS, "La lista de bajas de la copia está dañada: bórrala del bucket y se vuelve a empezar la cuenta.");
  const verificados = await leerLista(VERIFICADOS, "La lista de copias comprobadas está dañada: bórrala del bucket y la próxima copia la rehace con las que coincidan con su original.");
  // Si una copia y su original difieren, solo se sabe cuál está bien cuando la copia ya se comprobó y sigue igual que entonces.
  const fiable = (k) => igual(verificados[k], copias.get(k));
  return { originales, copias, bajas, fiable };
}

// Qué dice la base: las claves de los archivos en uso y, por «proyecto/id», los que alguien borró en el portal. En uso va la clave
// entera: un mismo id puede tener en el bucket otro intento de subida que se descartó.
export function archivosEnBase(sql) {
  const db = abrirCopia(sql);
  try {
    const leer = (sql) => new Set(db.prepare(sql).all().map((f) => f.x));
    return {
      borrados: leer("SELECT substr(k, 18) || '/' || m AS x FROM conjunto WHERE substr(k, 1, 17) = 'hw:arch:borrados:'"),
      vivos: leer("SELECT json_extract(v, '$.blobUrl') AS x FROM hash WHERE substr(k, 1, 8) = 'hw:arch:' AND json_valid(v)"),
    };
  } finally {
    db.close();
  }
}

// «hw/<proyecto>/<disciplina>/<id>-…» → «<proyecto>/<id>»
const enBase = (clave) => clave.replace(/^hw\/([^/]+)\/[^/]+\/([0-9a-f-]{36})-.*$/is, "$1/$2");

export async function guardar({ archivos, respaldos, base, ahora = Date.now(), decir = console.log }) {
  const { originales, copias, bajas, fiable } = await leerTodo({ archivos, respaldos });
  // Un bucket vacío con copias hechas es un accidente, no una limpieza: no se apunta ni se borra nada.
  if (!originales.size && copias.size) throw new Fallo(`«${ORIGEN}» está vacío y hay ${copias.size} copias. No se toca nada: mira docs/respaldo.md para restaurarlas.`);
  const faltan = [...originales.keys()].filter((k) => !copias.has(k));
  // Un archivo nunca se reescribe: si ya no es como su copia comprobada, el dañado es el original. La copia no se toca. Si la copia
  // no estaba comprobada (el proceso se cortó antes), no se sabe cuál está bien: no se toca ninguno.
  const distintos = [...originales.keys()].filter((k) => copias.has(k) && !igual(originales.get(k), copias.get(k)));
  const danados = distintos.filter(fiable);
  const dudosos = distintos.length - danados.length;
  await copiar({ de: archivos, a: respaldos, claves: faltan, aClave: (k) => CARPETA + k, prefijo: `${CARPETA}hw/`, objetos: originales, limpiar: true });

  // Lo que alguien borró en el portal se marca hoy y se borra de la copia pasado el plazo. Que falte en el bucket no basta: tiene
  // que decirlo la base. Si la base lo sigue usando, se perdió.
  let perdidos = 0;
  const siguen = {};
  const vencidas = [];
  for (const k of copias.keys()) {
    if (originales.has(k)) continue;
    if (!base.borrados.has(enBase(k))) {
      if (base.vivos.has(k)) {
        perdidos++;
        continue;
      }
      // Una baja ya apuntada sigue su cuenta aunque la base, recuperada de otra fecha, no la recuerde.
      if (!Object.hasOwn(bajas, k)) continue;
    }
    const desde = Number.isFinite(bajas[k]) ? bajas[k] : ahora;
    if (ahora - desde > DIAS_BAJA * DIA) vencidas.push(k);
    else siguen[k] = desde;
  }
  // En uso según la base, pero ni en el portal ni en la copia.
  const sinCopia = [...base.vivos].filter((k) => typeof k === "string" && !originales.has(k) && !copias.has(k)).length;
  await repartir(vencidas, (k) => respaldos.borrar(CARPETA + k));
  await respaldos.subir(BAJAS, JSON.stringify(siguen), "application/json");
  // Comprobadas: las que hoy son iguales a su original, las recién copiadas y las que ya lo estaban.
  const comprobadas = {};
  const apuntar = (k, { size, etag }) => (comprobadas[k] = { size, etag });
  for (const [k, copia] of copias) if (!vencidas.includes(k) && (fiable(k) || igual(originales.get(k), copia))) apuntar(k, copia);
  for (const k of faltan) apuntar(k, originales.get(k));
  await respaldos.subir(VERIFICADOS, JSON.stringify(comprobadas), "application/json");
  decir(`Archivos: ${originales.size}. Copiados ahora: ${faltan.length}. Borrados en el portal que aún se guardan: ${Object.keys(siguen).length}. Quitados de la copia: ${vencidas.length}.`);
  if (danados.length || perdidos || dudosos || sinCopia) {
    const sinSaber = dudosos ? ` Otros ${dudosos} no coinciden con una copia que no se llegó a comprobar: revisa los dos a mano antes de borrar el malo.` : "";
    throw new Fallo(`En «${ORIGEN}» hay ${danados.length} archivos que ya no son como su copia y faltan ${perdidos} que nadie borró.${sinSaber}${sinCopia ? ` Faltan otros ${sinCopia} de los que no hay copia: hay que volver a subirlos en el portal.` : ""} Las copias siguen intactas: mira «Restaurar los archivos» en docs/respaldo.md.`);
  }
}

export async function restaurar({ archivos, respaldos, decir = console.log }) {
  const { originales, copias, bajas, fiable } = await leerTodo({ archivos, respaldos });
  // Lo que alguien borró en el portal no vuelve. Una copia sin comprobar tampoco se usa: podría pisar un original sano.
  const distintas = [...copias.keys()].filter((k) => !igual(copias.get(k), originales.get(k)) && !Object.hasOwn(bajas, k));
  const faltan = distintas.filter(fiable);
  const dudosas = distintas.length - faltan.length;
  await copiar({ de: respaldos, a: archivos, claves: faltan, aClave: (k) => k, prefijo: "hw/", objetos: copias });
  decir(`Archivos restaurados: ${faltan.length}. Ya estaban: ${copias.size - distintas.length - Object.keys(bajas).filter((k) => copias.has(k) && !originales.has(k)).length}.`);
  if (dudosas) throw new Fallo(`${dudosas} copias no se llegaron a comprobar y no se restauraron: revísalas a mano, como dice «Restaurar los archivos» en docs/respaldo.md.`);
}

function bucketsDeEntorno(env) {
  const falta = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "BUCKET_RESPALDOS"].filter((v) => !env[v]);
  if (falta.length) throw new Fallo(`No hay copia de los archivos: falta ${falta.join(", ")}. Ver docs/respaldo.md.`);
  if (env.BUCKET_RESPALDOS === ORIGEN) throw new Fallo("El bucket de respaldos tiene que ser distinto del de archivos.");
  const de = (bucket) => crearR2({ cuenta: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, bucket });
  return { archivos: de(ORIGEN), respaldos: de(env.BUCKET_RESPALDOS) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const accion = { guardar, restaurar }[process.argv[2]];
    const exportacion = process.argv[3];
    if (!accion || (accion === guardar && !exportacion)) throw new Fallo("Uso: respaldo-archivos.mjs guardar <exportacion.sql> | restaurar");
    const buckets = bucketsDeEntorno(process.env);
    await accion({ ...buckets, ...(accion === guardar && { base: archivosEnBase(readFileSync(exportacion, "utf8")) }) });
  } catch (e) {
    console.error(`::error::${e instanceof Fallo ? e.message : "La copia de los archivos falló por un error inesperado."}`);
    process.exitCode = 1;
  }
}
