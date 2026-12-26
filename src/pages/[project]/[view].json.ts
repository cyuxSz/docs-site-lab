// /<proyecto>/ros.json, /<proyecto>/ros-<rama>.json y /<proyecto>/paginas.json: datos (con layout ya calculado) para el grafo.
import type { APIRoute } from "astro";
import { builtProjects, project } from "../../lib/data";
import { grafoDeVista } from "../../lib/graph";
import { vistasGrafo } from "../../lib/ramas";

export function getStaticPaths() {
  return builtProjects().flatMap((p) =>
    vistasGrafo(project(p.id)).map((v) => ({ params: { project: p.id, view: v.view } })),
  );
}

export const GET: APIRoute = ({ params }) => {
  const data = grafoDeVista(project(params.project!), params.view!);
  return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
};
