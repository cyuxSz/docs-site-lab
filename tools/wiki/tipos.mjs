// De qué tipo es el proyecto, según los archivos que tiene. Puede ser de varios a la vez.
const TIPOS = [
  { id: "ros", nombre: "ROS", patron: /(^|\/)package\.xml$|\.launch(\.py|\.xml)?$/i },
  { id: "firmware", nombre: "Firmware", patron: /(^|\/)(platformio\.ini|sdkconfig(\.defaults)?|west\.yml)$|\.(ino|ioc)$/i },
  { id: "web", nombre: "Web", patron: /(^|\/)(package\.json|index\.html|manage\.py)$/i },
  { id: "electronica", nombre: "Electrónica (KiCad)", patron: /\.kicad_(pro|sch|pcb)$/i },
  { id: "mecanica", nombre: "Mecánica (CAD)", patron: /\.(sldprt|sldasm|ipt|iam|f3d|f3z|fcstd|step|stp)$/i },
];

// La documentación no dice de qué tipo es el proyecto; *.3dshapes son los modelos 3D de los componentes de KiCad.
const IGNORAR = /^(openwiki|docs)\/|\.3dshapes\//i;

// Lista de { id, nombre, archivo }, donde `archivo` es el primero que lo delata.
export function detectarTipos(archivos) {
  const utiles = archivos.filter((ruta) => !IGNORAR.test(ruta));
  return TIPOS.flatMap(({ id, nombre, patron }) => {
    const archivo = utiles.find((ruta) => patron.test(ruta));
    return archivo ? [{ id, nombre, archivo }] : [];
  });
}
