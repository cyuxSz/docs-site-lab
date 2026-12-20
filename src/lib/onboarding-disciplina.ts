export type Disciplina = "software" | "electronica" | "mecanica";

export interface PasoOnboarding {
  id: string;
  titulo: string;
  rutaWiki: string;
  nodoGrafo?: string;
  estimadoMin: number;
}

const RUTAS_ONBOARDING: Readonly<Record<Disciplina, readonly PasoOnboarding[]>> =
  Object.freeze({
    software: Object.freeze([
      {
        id: "software-arquitectura",
        titulo: "Arquitectura de control UUV/USV",
        rutaWiki: "/wiki/software/arquitectura-control",
        nodoGrafo: "software.control",
        estimadoMin: 20,
      },
      {
        id: "software-ros2",
        titulo: "Nodos, tópicos y paquetes ROS 2",
        rutaWiki: "/wiki/software/ros2-nodos-topicos",
        nodoGrafo: "software.ros2",
        estimadoMin: 30,
      },
      {
        id: "software-navegacion",
        titulo: "Navegación, estimación y planificación",
        rutaWiki: "/wiki/software/navegacion-estimacion",
        nodoGrafo: "software.navegacion",
        estimadoMin: 35,
      },
      {
        id: "software-pruebas",
        titulo: "Simulación, telemetría y pruebas de misión",
        rutaWiki: "/wiki/software/pruebas-mision",
        nodoGrafo: "software.pruebas",
        estimadoMin: 25,
      },
    ]),
    electronica: Object.freeze([
      {
        id: "electronica-alimentacion",
        titulo: "Alimentación, protecciones y distribución",
        rutaWiki: "/wiki/electronica/alimentacion-protecciones",
        nodoGrafo: "electronica.potencia",
        estimadoMin: 25,
      },
      {
        id: "electronica-sensores",
        titulo: "Sensores de profundidad, IMU y navegación",
        rutaWiki: "/wiki/electronica/sensores-uuv-usv",
        nodoGrafo: "electronica.sensores",
        estimadoMin: 30,
      },
      {
        id: "electronica-comunicaciones",
        titulo: "Buses, enlaces y telemetría",
        rutaWiki: "/wiki/electronica/buses-telemetria",
        nodoGrafo: "electronica.comunicaciones",
        estimadoMin: 30,
      },
      {
        id: "electronica-integracion",
        titulo: "Integración del controlador y validación eléctrica",
        rutaWiki: "/wiki/electronica/integracion-controlador",
        nodoGrafo: "electronica.integracion",
        estimadoMin: 35,
      },
    ]),
    mecanica: Object.freeze([
      {
        id: "mecanica-casco",
        titulo: "Casco, flotabilidad y compartimentos",
        rutaWiki: "/wiki/mecanica/casco-flotabilidad",
        nodoGrafo: "mecanica.casco",
        estimadoMin: 30,
      },
      {
        id: "mecanica-propulsion",
        titulo: "Propulsión, actuadores y dirección",
        rutaWiki: "/wiki/mecanica/propulsion-actuadores",
        nodoGrafo: "mecanica.propulsion",
        estimadoMin: 30,
      },
      {
        id: "mecanica-estanqueidad",
        titulo: "Estanqueidad, presión y gestión térmica",
        rutaWiki: "/wiki/mecanica/estanqueidad-presion",
        nodoGrafo: "mecanica.estanqueidad",
        estimadoMin: 25,
      },
      {
        id: "mecanica-pruebas",
        titulo: "Montaje, equilibrado y pruebas en agua",
        rutaWiki: "/wiki/mecanica/montaje-pruebas-agua",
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

export function obtenerRutaOnboarding(
  disciplina: Disciplina,
): readonly PasoOnboarding[] {
  validarDisciplina(disciplina);
  return RUTAS_ONBOARDING[disciplina];
}

export function calcularProgresoOnboarding(
  disciplina: Disciplina,
  completados: readonly string[],
): {
  total: number;
  completados: number;
  porcentaje: number;
  siguientePaso?: PasoOnboarding;
} {
  const pasos = obtenerRutaOnboarding(disciplina);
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
