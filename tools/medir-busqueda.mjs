// node tools/medir-busqueda.mjs [iteraciones]. CPU de Node con SQLite local, incluida la del adaptador de prueba.
import { deepStrictEqual } from "node:assert";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { buscarHardware, terminosDeConsulta } from "../lib/buscar-hardware.mjs";
import { consultarIndice } from "../lib/indice-hardware.mjs";
import { crearD1 } from "../tests/fixtures/d1-sqlite.mjs";

const vueltas = Math.max(1, Number.parseInt(process.argv[2], 10) || 10);
const db = crearD1();
const almacen = clienteD1(db);
const paginas = Array.from({ length: 180 }, (_, i) => ({ slug: `p${i}`, titulo: `Placa ${i}` }));
const clave = (p) => `hw:pag:demo:electronica:${p.slug}`;
const lista = "hw:demo:electronica:indice";
const md = "## Conexiones\n\nLa **batería** y el regulador de la placa.\n\n".repeat(30);
await almacen.exec([["SET", lista, JSON.stringify(paginas)], ...paginas.map((p, i) =>
  ["HSET", clave(p), "titulo", p.titulo, "version", 1, "md", md + (i === paginas.length - 1 ? "/sensor" : "")])]);

const buscar = (consulta, indice) => buscarHardware({
  consulta, terminos: terminosDeConsulta(consulta), login: "lector", restringidos: {},
  proyectos: [{ id: "demo", disciplinas: { electronica: {} } }],
  consultar: indice ? (areas, opciones) => consultarIndice(db, areas, opciones) : undefined,
  leerIndices: async () => [JSON.parse((await almacen.exec([["GET", lista]]))[0])],
  leerPaginas: async (lote) => {
    const [crudo, ...textos] = await almacen.exec([["GET", lista], ...lote.map((p) => ["HGET", clave(p), "md"])]);
    const titulos = new Map(JSON.parse(crudo).map((p) => [p.slug, p.titulo]));
    return lote.map((p, i) => ({ titulo: titulos.get(p.slug), md: textos[i] }));
  },
});

async function medir(q, indice) {
  const inicio = process.cpuUsage();
  for (let i = 0; i < vueltas; i++) await buscar(q, indice);
  const { user, system } = process.cpuUsage(inicio);
  return ((user + system) / 1000 / vueltas).toFixed(2);
}

for (let i = 0; i < paginas.length && (await buscar("ausente", true)).parcial; i++) {}
for (const q of ["ausente", "bateria", "/sensor"]) {
  deepStrictEqual(await buscar(q, true), await buscar(q, false));
  console.log(`${q}: anterior ${await medir(q, false)} ms, con índice ${await medir(q, true)} ms por consulta`);
}
db.cerrar();
