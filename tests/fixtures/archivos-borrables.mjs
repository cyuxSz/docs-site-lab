// Deja un archivo subido en condiciones de borrarse: con fecha antigua (los recientes no se borran) y con la lista de la wiki
// de Software desplegada y vacía (sin ella no se puede saber si está en uso).
import { RUTA_LISTA } from "../../lib/archivos-software.mjs";

export const WIKI_SIN_ARCHIVOS = { v: 1, desde: "2020-01-01T00:00:00.000Z", completa: true, archivos: [] };

export async function envejecer(DB, proyecto, id) {
  const { results } = await DB.prepare("UPDATE hash SET v = json_set(v, '$.fecha', '2020-01-01T00:00:00.000Z') WHERE k = ? AND campo = ? RETURNING campo")
    .bind(`hw:arch:${proyecto}`, id)
    .all();
  if (results.length !== 1) throw new Error(`No existe el archivo ${id}`);
}

/** Lo mismo para las pruebas que pasan por el Worker, con su `env`. */
export async function dejarBorrable(env, proyecto, id) {
  await envejecer(env.DB, proyecto, id);
  const { fetch } = env.ASSETS;
  env.ASSETS.fetch = async (req, ...resto) =>
    new URL(req.url ?? req).pathname === RUTA_LISTA ? Response.json(WIKI_SIN_ARCHIVOS) : fetch.call(env.ASSETS, req, ...resto);
}
