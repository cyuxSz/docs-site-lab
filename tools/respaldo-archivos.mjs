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
  let bajas = {};
  if ((await respaldos.listarObjetos(BAJAS)).some((o) => o.key === BAJAS)) {
    try {
      bajas = JSON.parse((await respaldos.bajar(BAJAS)).toString("utf8"));
    } catch (e) {
      if (e instanceof Fallo) throw e;
      throw new Fallo("La lista de bajas de la copia está dañada: bórrala del bucket y se vuelve a empezar la cuenta.");
    }
  }
  return { originales, copias, bajas };
}

// Qué dice la base de cada archivo, por «proyecto/id»: los que tiene en uso y los que alguien borró en el portal.
export function archivosEnBase(sql) {
  const db = abrirCopia(sql);
  try {
    const leer = (tabla, campo, prefijo) => new Set(db.prepare(`SELECT substr(k, ?1) || '/' || ${campo} AS x FROM ${tabla} WHERE substr(k, 1, ?1 - 1) = ?2`).all(prefijo.length + 1, prefijo).map((f) => f.x));
    const borrados = leer("conjunto", "m", "hw:arch:borrados:");
    const vivos = leer("hash", "campo", "hw:arch:");
    return { borrados, vivos };
  } finally {
    db.close();
  }
}

// «hw/<proyecto>/<disciplina>/<id>-…» → «<proyecto>/<id>»
const enBase = (clave) => clave.replace(/^hw\/([^/]+)\/[^/]+\/([0-9a-f-]{36})-.*$/s, "$1/$2");

export async function guardar({ archivos, respaldos, base, ahora = Date.now(), decir = console.log }) {
  const { originales, copias, bajas } = await leerTodo({ archivos, respaldos });
  // Un bucket vacío con copias hechas es un accidente, no una limpieza: no se apunta ni se borra nada.
  if (!originales.size && copias.size) throw new Fallo(`«${ORIGEN}» está vacío y hay ${copias.size} copias. No se toca nada: mira docs/respaldo.md para restaurarlas.`);
  const faltan = [...originales.keys()].filter((k) => !copias.has(k));
  // Un archivo nunca se reescribe: si ya no es como su copia, el dañado es el original. La copia no se toca.
  const danados = [...originales.keys()].filter((k) => copias.has(k) && !igual(originales.get(k), copias.get(k)));
  await copiar({ de: archivos, a: respaldos, claves: faltan, aClave: (k) => CARPETA + k, prefijo: `${CARPETA}hw/`, objetos: originales, limpiar: true });

  // Lo que alguien borró en el portal se marca hoy y se borra de la copia pasado el plazo. Que falte en el bucket no basta: tiene
  // que decirlo la base. Si la base lo sigue usando, se perdió.
  let perdidos = 0;
  const siguen = {};
  const vencidas = [];
  for (const k of copias.keys()) {
    if (originales.has(k)) continue;
    if (!base.borrados.has(enBase(k))) {
      if (base.vivos.has(enBase(k))) perdidos++;
      continue;
    }
    const desde = Number.isFinite(bajas[k]) ? bajas[k] : ahora;
    if (ahora - desde > DIAS_BAJA * DIA) vencidas.push(k);
    else siguen[k] = desde;
  }
  await repartir(vencidas, (k) => respaldos.borrar(CARPETA + k));
  await respaldos.subir(BAJAS, JSON.stringify(siguen), "application/json");
  decir(`Archivos: ${originales.size}. Copiados ahora: ${faltan.length}. Borrados en el portal que aún se guardan: ${Object.keys(siguen).length}. Quitados de la copia: ${vencidas.length}.`);
  if (danados.length || perdidos) {
    throw new Fallo(`En «${ORIGEN}» hay ${danados.length} archivos que ya no son como su copia y faltan ${perdidos} que nadie borró. Las copias siguen intactas: mira «Restaurar los archivos» en docs/respaldo.md.`);
  }
}

export async function restaurar({ archivos, respaldos, decir = console.log }) {
  const { originales, copias, bajas } = await leerTodo({ archivos, respaldos });
  // Lo que alguien borró en el portal no vuelve.
  const faltan = [...copias.keys()].filter((k) => !igual(copias.get(k), originales.get(k)) && !Object.hasOwn(bajas, k));
  await copiar({ de: respaldos, a: archivos, claves: faltan, aClave: (k) => k, prefijo: "hw/", objetos: copias });
  decir(`Archivos restaurados: ${faltan.length}. Ya estaban: ${copias.size - faltan.length - Object.keys(bajas).filter((k) => copias.has(k) && !originales.has(k)).length}.`);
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
