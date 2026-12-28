// Datos derivados de las páginas vivas. Subir FORMATO si cambia cómo se prepara cualquiera de los campos.
import { extracto, MAX_RESULTADOS, plegar, textoDePagina } from "./buscar-hardware.mjs";
import { enlacesDePagina } from "./enlaces-hardware.mjs";
import { MAX_CODIGOS } from "../src/lib/busqueda-codigos.ts";
import { seccionesDeHardware } from "../src/lib/codigos-hardware.ts";
import { piezasDe } from "../src/lib/bloques-md.ts";
import { titulosParecidos } from "../src/lib/parecidos.ts";

const FORMATO = 4;
const LOTE = 12;
const MAX_BYTES = 200 * 1024;
const COLUMNAS = "k, proyecto, disciplina, slug, version, formato, titulo, titulo_plegado, texto, plegado, codigos, candidatos, enlaces, piezas";

function preparar({ k, proyecto, disciplina, slug, version, titulo, md }) {
  const base = [k, proyecto, disciplina, slug, String(version)];
  try {
    const texto = textoDePagina(md);
    const codigos = seccionesDeHardware(titulo, md);
    // Filtro rápido antes de abrir la lista de secciones.
    const candidatos = codigos.flatMap((s) => s.codigos).join("\n").toLowerCase();
    const fila = [...base, FORMATO, titulo, plegar(titulo), texto, plegar(`${titulo} ${texto}`),
      JSON.stringify(codigos), candidatos, JSON.stringify(enlacesDePagina(md, proyecto, disciplina)), JSON.stringify(piezasDe(md))];
    if (fila.reduce((n, v) => n + Buffer.byteLength(String(v)), 0) < 1_900_000) return fila;
  } catch {}
  // No bloquear el guardado ni la siguiente tanda si un documento no se puede procesar.
  return [...base, -FORMATO, titulo, "", "", "", "[]", "", "[]", "[]"];
}

function insertar(db, filas, guardia) {
  const valores = filas.map((fila) => `(${fila.map(() => "?").join(",")})`).join(",");
  return db.prepare(`INSERT OR REPLACE INTO indice_hardware (${COLUMNAS}) SELECT * FROM (VALUES ${valores}) WHERE ${guardia.sql}`)
    .bind(...filas.flat(), ...guardia.params);
}

// Todos los cambios de contenido pasan por el HSET del EVAL. DEL se propaga por la clave foránea.
export function escriturasIndice(db, guardia, comandos) {
  const filas = [];
  for (const [op, k, ...args] of comandos) {
    if (op !== "HSET" || !k.startsWith("hw:pag:")) continue;
    const [, , proyecto, disciplina, slug] = k.split(":");
    const campos = {};
    for (let i = 0; i < args.length; i += 2) campos[args[i]] = args[i + 1];
    filas.push(preparar({ k, proyecto, disciplina, slug, ...campos }));
  }
  const sentencias = [];
  // 5 × 14 parámetros y hasta 20 de los candados.
  for (let i = 0; i < filas.length; i += 5) sentencias.push(insertar(db, filas.slice(i, i + 5), guardia));
  return sentencias;
}

// El único parámetro de áreas contiene exclusivamente las ya autorizadas. El orden y la sección
// siguen en la lista de la disciplina: reorganizarla no requiere reescribir páginas.
const VISIBLES = `WITH areas AS MATERIALIZED (
  SELECT a.key AS area, json_extract(a.value,'$.proyecto') AS proyecto, json_extract(a.value,'$.disciplina') AS disciplina,
    CASE WHEN l.k IS NULL THEN '[]' WHEN json_valid(l.v) THEN CASE WHEN json_type(l.v)='array' THEN l.v END END AS lista
  FROM json_each(?) a LEFT JOIN claves l ON l.k='hw:' || json_extract(a.value,'$.proyecto') || ':' || json_extract(a.value,'$.disciplina') || ':indice'
), paginas AS (
  SELECT a.area, a.proyecto, a.disciplina, p.key AS posicion, json_extract(p.value,'$.slug') AS slug,
    COALESCE(json_extract(p.value,'$.titulo'),'') AS titulo,
    CASE WHEN json_type(p.value,'$.seccion')='text' THEN json_extract(p.value,'$.seccion') END AS seccion,
    'hw:pag:' || a.proyecto || ':' || a.disciplina || ':' || json_extract(p.value,'$.slug') AS k
  FROM areas a CROSS JOIN json_each(a.lista) p
  WHERE CASE WHEN p.type='object' THEN json_type(p.value,'$.slug')='text' END
), vivas AS (
  SELECT p.*, COALESCE(v.v,'') AS version, i.formato
  FROM paginas p CROSS JOIN hash m ON m.k=p.k AND m.campo='md'
  LEFT JOIN hash v ON v.k=p.k AND v.campo='version'
  LEFT JOIN indice_hardware i ON i.k=p.k AND i.version=COALESCE(v.v,'') AND i.titulo=p.titulo
) `;
const VIGENTES = `FROM vivas p CROSS JOIN indice_hardware i ON i.k=p.k AND p.formato=${FORMATO}`;
const FALTAN = `formato IS NOT ${FORMATO}`;
const ESTADO = `SELECT EXISTS (SELECT 1 FROM areas WHERE lista IS NULL) OR EXISTS (SELECT 1 FROM vivas WHERE ${FALTAN}) AS parcial`;

async function rellenar(db, consulta) {
  // Limitar antes de leer cuerpos grandes. Los fallos anteriores se reintentan al final.
  const { results } = await consulta(`, pendientes AS MATERIALIZED (
    SELECT * FROM vivas WHERE ${FALTAN} ORDER BY formato IS -${FORMATO}, area, posicion LIMIT ${LOTE}
  ) SELECT p.*, m.v AS md FROM pendientes p CROSS JOIN hash m ON m.k=p.k AND m.campo='md'`).all();
  let bytes = 0;
  const lote = [];
  for (const p of results) {
    bytes += Buffer.byteLength(p.md);
    if (lote.length && bytes > MAX_BYTES) break;
    // Una edición o un borrado entre lectura y relleno no puede pisar el índice nuevo.
    lote.push(insertar(db, [preparar(p)], {
      sql: `EXISTS (SELECT 1 FROM hash WHERE k=? AND campo='md' AND v=?)
        AND COALESCE((SELECT v FROM hash WHERE k=? AND campo='version'),'')=?`,
      params: [p.k, p.md, p.k, p.version],
    }));
  }
  if (lote.length) await db.batch(lote);
}

function consultasTexto(consulta, { buscados, codigo }) {
  const contiene = (col) => buscados.map(() => `instr(i.${col}, ?) > 0`).join(" AND ");
  const primero = `${contiene("titulo_plegado")} AS en_titulo`;
  const sentencias = [consulta(`SELECT p.area, p.slug, p.titulo, p.seccion, i.texto, ${primero}
    ${VIGENTES} WHERE ${contiene("plegado")}
    ORDER BY en_titulo DESC, p.area, p.posicion LIMIT ${MAX_RESULTADOS + 1}`, ...buscados, ...buscados)];
  if (codigo) {
    // Los códigos técnicos son ASCII. Una sola fila por página: el primer igual o el primer prefijo.
    sentencias.push(consulta(`, coincidencias AS (
      SELECT p.area, p.posicion, p.slug, p.titulo, ${primero}, c.value AS codigo,
        json_extract(s.value,'$.ancla') AS ancla, json_extract(s.value,'$.seccion') AS seccion,
        lower(c.value)=? AS igual, row_number() OVER (
          PARTITION BY p.area, p.posicion ORDER BY lower(c.value)=? DESC, s.key, c.key
        ) AS n
      ${VIGENTES} CROSS JOIN json_each(i.codigos) s CROSS JOIN json_each(s.value,'$.codigos') c
      WHERE instr(i.candidatos, ?) > 0 AND instr(lower(c.value), ?)=1
    ) SELECT *, count(*) OVER () AS total FROM coincidencias WHERE n=1
      ORDER BY igual DESC, en_titulo DESC, area, posicion LIMIT ${MAX_CODIGOS}`, ...buscados, codigo, codigo, codigo, codigo));
  }
  return sentencias;
}

// null: sin índice (falta la migración o falló la consulta). Quien llama lee entonces las páginas directamente.
export async function consultarIndice(db, areas, opciones) {
  if (!db) return null;
  const permitidas = JSON.stringify(areas.map(({ proyecto, disciplina }) => ({ proyecto, disciplina })));
  const consulta = (sql, ...params) => db.prepare(VISIBLES + sql).bind(permitidas, ...params);
  try {
    await rellenar(db, consulta);
  } catch (e) {
    if (/no such table: (?:main\.)?indice_hardware/i.test(e.message)) return null;
    // Si falló el relleno se pueden servir las filas vigentes; ESTADO avisará de las pendientes.
  }
  const { menciona, piezas, codigo, terminos } = opciones;
  let sentencias;
  if (menciona) {
    const { disciplina, slug, portal } = menciona;
    sentencias = [consulta(`SELECT p.disciplina, p.slug, p.titulo ${VIGENTES}
      WHERE (p.disciplina<>? OR p.slug<>?) AND EXISTS (SELECT 1 FROM json_each(i.enlaces) WHERE value IN (?, ?))
      ORDER BY p.area, p.posicion`, disciplina, slug, `${disciplina}:${slug}`, `${portal} ${disciplina}:${slug}`)];
  } else if (piezas) {
    sentencias = [consulta(`SELECT p.slug, p.titulo, i.piezas ${VIGENTES} WHERE i.piezas<>'[]' ORDER BY p.posicion`)];
  } else sentencias = consultasTexto(consulta, opciones);

  // El aviso, los resultados y los totales ven la misma versión incluso si alguien acaba de guardar.
  let leido;
  try {
    leido = await db.batch([consulta(ESTADO), ...sentencias]);
  } catch {
    return null; // el índice es derivado: si falla, quien llama lee las páginas
  }
  const [estado, filas, codigos] = leido;
  const parcial = Boolean(estado.results[0].parcial);
  const aviso = parcial ? { parcial } : {};
  if (menciona) return { mencionada: filas.results, ...aviso };
  if (piezas) return { piezas: filas.results.flatMap((p) => JSON.parse(p.piezas).map((x) => ({ ...x, slug: p.slug, pagina: p.titulo }))), ...aviso };
  const pagina = (p) => ({ ...areas[p.area], slug: p.slug, titulo: p.titulo });
  const resultados = filas.results.slice(0, MAX_RESULTADOS).map((p) => ({
    ...pagina(p), ...(p.seccion !== null && { seccion: p.seccion }), extracto: extracto(p.texto, terminos),
  }));
  const respuesta = { resultados, hayMas: filas.results.length > MAX_RESULTADOS, parcial };
  if (codigo) {
    const paginas = codigos.results.map((p) => ({
      ...pagina(p), ancla: p.ancla, seccion: p.seccion, codigo: p.codigo, igual: Boolean(p.igual),
    }));
    respuesta.codigos = { paginas, total: codigos.results[0]?.total ?? 0 };
  }
  if (!resultados.length && !respuesta.codigos?.total) {
    // Es solo una sugerencia: si falla, la respuesta sigue valiendo.
    const { results } = await consulta("SELECT area, slug, titulo FROM vivas ORDER BY area, posicion").all().catch(() => ({ results: [] }));
    const parecidas = titulosParecidos(results, opciones.buscados).map(pagina);
    if (parecidas.length) respuesta.parecidas = parecidas;
  }
  return respuesta;
}
