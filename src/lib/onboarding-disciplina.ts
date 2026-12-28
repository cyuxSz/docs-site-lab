import type { ProjectData } from "./data.ts";

export type Disciplina = "software" | "electronica" | "mecanica";

export interface PasoOnboarding {
  id: string;
  titulo: string;
  /** Página publicada del proyecto; ausente si no hay ninguna para este paso. */
  rutaWiki?: string;
  nodoGrafo?: string;
  estimadoMin: number;
}

export type ProyectoOnboarding = Pick<
  ProjectData,
  "id" | "repo" | "disciplinas" | "pageList"
>;

type PasoBase = Omit<PasoOnboarding, "rutaWiki"> & { slug: string };

const RUTAS_ONBOARDING: Readonly<Record<Disciplina, readonly PasoBase[]>> =
  Object.freeze({
    software: Object.freeze([
      {
        id: "software-arquitectura",
        titulo: "Arquitectura de control UUV/USV",
        slug: "software/arquitectura-control",
        nodoGrafo: "software.control",
        estimadoMin: 20,
      },
      {
        id: "software-ros2",
        titulo: "Nodos, tópicos y paquetes ROS 2",
        slug: "software/ros2-nodos-topicos",
        nodoGrafo: "software.ros2",
        estimadoMin: 30,
      },
      {
        id: "software-navegacion",
        titulo: "Navegación, estimación y planificación",
        slug: "software/navegacion-estimacion",
        nodoGrafo: "software.navegacion",
        estimadoMin: 35,
      },
      {
        id: "software-pruebas",
        titulo: "Simulación, telemetría y pruebas de misión",
        slug: "software/pruebas-mision",
        nodoGrafo: "software.pruebas",
        estimadoMin: 25,
      },
    ]),
    electronica: Object.freeze([
      {
        id: "electronica-alimentacion",
        titulo: "Alimentación, protecciones y distribución",
        slug: "electronica/alimentacion-protecciones",
        nodoGrafo: "electronica.potencia",
        estimadoMin: 25,
      },
      {
        id: "electronica-sensores",
        titulo: "Sensores de profundidad, IMU y navegación",
        slug: "electronica/sensores-uuv-usv",
        nodoGrafo: "electronica.sensores",
        estimadoMin: 30,
      },
      {
        id: "electronica-comunicaciones",
        titulo: "Buses, enlaces y telemetría",
        slug: "electronica/buses-telemetria",
        nodoGrafo: "electronica.comunicaciones",
        estimadoMin: 30,
      },
      {
        id: "electronica-integracion",
        titulo: "Integración del controlador y validación eléctrica",
        slug: "electronica/integracion-controlador",
        nodoGrafo: "electronica.integracion",
        estimadoMin: 35,
      },
    ]),
    mecanica: Object.freeze([
      {
        id: "mecanica-casco",
        titulo: "Casco, flotabilidad y compartimentos",
        slug: "mecanica/casco-flotabilidad",
        nodoGrafo: "mecanica.casco",
        estimadoMin: 30,
      },
      {
        id: "mecanica-propulsion",
        titulo: "Propulsión, actuadores y dirección",
        slug: "mecanica/propulsion-actuadores",
        nodoGrafo: "mecanica.propulsion",
        estimadoMin: 30,
      },
      {
        id: "mecanica-estanqueidad",
        titulo: "Estanqueidad, presión y gestión térmica",
        slug: "mecanica/estanqueidad-presion",
        nodoGrafo: "mecanica.estanqueidad",
        estimadoMin: 25,
      },
      {
        id: "mecanica-pruebas",
        titulo: "Montaje, equilibrado y pruebas en agua",
        slug: "mecanica/montaje-pruebas-agua",
        nodoGrafo: "mecanica.pruebas",
        estimadoMin: 35,
      },
    ]),
  });

function validarDisciplina(disciplina: Disciplina): void {
  if (!RUTAS_ONBOARDING[disciplina]) {
    throw new RangeError(`Disciplina no soportada: ${String(disciplina)}`);
  }
}

// La página del paso si está publicada; si no, la portada de la disciplina cuando el proyecto la genera.
function resolverRuta(
  disciplina: Disciplina,
  slug: string,
  proyecto: ProyectoOnboarding,
): string | undefined {
  const ruta = `/${proyecto.id}/${slug}/`;
  if (proyecto.pageList.some((pagina) => pagina.route === ruta)) return ruta;
  const conPortada =
    disciplina === "software"
      ? Boolean(proyecto.repo)
      : Object.hasOwn(proyecto.disciplinas ?? {}, disciplina);
  return conPortada ? `/${proyecto.id}/${disciplina}/` : undefined;
}

export function obtenerRutaOnboarding(
  disciplina: Disciplina,
  proyecto?: ProyectoOnboarding,
): readonly PasoOnboarding[] {
  validarDisciplina(disciplina);
  return RUTAS_ONBOARDING[disciplina].map(({ slug, ...paso }) => {
    const rutaWiki = proyecto && resolverRuta(disciplina, slug, proyecto);
    return rutaWiki ? { ...paso, rutaWiki } : paso;
  });
}

export function calcularProgresoOnboarding(
  disciplina: Disciplina,
  completados: readonly string[],
  proyecto?: ProyectoOnboarding,
): {
  total: number;
  completados: number;
  porcentaje: number;
  siguientePaso?: PasoOnboarding;
} {
  const pasos = obtenerRutaOnboarding(disciplina, proyecto);
  const idsValidos = new Set(pasos.map((paso) => paso.id));
  const idsCompletados = new Set(
    completados.filter((id) => idsValidos.has(id)),
  );
  const siguientePaso = pasos.find(
    (paso) => !idsCompletados.has(paso.id),
  );

  return {
    total: pasos.length,
    completados: idsCompletados.size,
    porcentaje: Math.round((idsCompletados.size / pasos.length) * 100),
    ...(siguientePaso ? { siguientePaso } : {}),
  };
}
