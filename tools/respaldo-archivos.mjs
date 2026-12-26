// Copia de los archivos de Electrónica y Mecánica (docs/respaldo.md). La usa .github/workflows/respaldo-d1.yml:
//   node tools/respaldo-archivos.mjs guardar      copia a docs-respaldos lo que falte
//   node tools/respaldo-archivos.mjs restaurar    devuelve a docs-hardware lo que falte (a mano)
// Cada subida al portal tiene una clave nueva y nunca se reescribe: basta con copiar las claves que no están.
// Los logs son públicos: ningún mensaje lleva nombres de archivos ni de proyectos.
import { pathToFileURL } from "node:url";
import { crearR2, Fallo } from "./respaldo-d1.mjs";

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

// Copia las claves y vuelve a listar el destino: solo cuenta lo que llegó con el mismo tamaño y la misma suma.
async function copiar({ de, a, claves, aClave, prefijo, objetos }) {
  await repartir(claves, async (k) => {
    const { cuerpo, tipo } = await de.bajarConTipo(objetos.get(k).clave);
    await a.subir(aClave(k), cuerpo, tipo);
  });
  if (!claves.length) return;
  const ahora = new Map((await a.listarObjetos(prefijo)).map((o) => [o.key, o]));
  const mal = claves.filter((k) => !igual(objetos.get(k), ahora.get(aClave(k)))).length;
  if (mal) throw new Fallo(`${mal} de ${claves.length} archivos no llegaron bien. Vuelve a lanzarlo: solo repite los que falten.`);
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

export async function guardar({ archivos, respaldos, ahora = Date.now(), decir = console.log }) {
  const { originales, copias, bajas } = await leerTodo({ archivos, respaldos });
  // Un bucket vacío con copias hechas es un accidente, no una limpieza: no se apunta ni se borra nada.
  if (!originales.size && copias.size) throw new Fallo(`«${ORIGEN}» está vacío y hay ${copias.size} copias. No se toca nada: mira docs/respaldo.md para restaurarlas.`);
  const faltan = [...originales.keys()].filter((k) => !igual(originales.get(k), copias.get(k)));
  await copiar({ de: archivos, a: respaldos, claves: faltan, aClave: (k) => CARPETA + k, prefijo: `${CARPETA}hw/`, objetos: originales });

  // Lo que ya no está en el portal se marca hoy y se borra de la copia pasado el plazo.
  const siguen = {};
  const vencidas = [];
  for (const k of copias.keys()) {
    if (originales.has(k)) continue;
    const desde = Number.isFinite(bajas[k]) ? bajas[k] : ahora;
    if (ahora - desde > DIAS_BAJA * DIA) vencidas.push(k);
    else siguen[k] = desde;
  }
  await repartir(vencidas, (k) => respaldos.borrar(CARPETA + k));
  await respaldos.subir(BAJAS, JSON.stringify(siguen), "application/json");
  decir(`Archivos: ${originales.size}. Copiados ahora: ${faltan.length}. Borrados en el portal que aún se guardan: ${Object.keys(siguen).length}. Quitados de la copia: ${vencidas.length}.`);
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
    if (!accion) throw new Fallo("Uso: respaldo-archivos.mjs guardar | restaurar");
    await accion(bucketsDeEntorno(process.env));
  } catch (e) {
    console.error(`::error::${e instanceof Fallo ? e.message : "La copia de los archivos falló por un error inesperado."}`);
    process.exitCode = 1;
  }
}
