export type TipoEntrada = "wiki" | "grafo" | "hardware";

export interface EntradaBusquedaExacta {
  id: string;
  titulo: string;
  ruta: string;
  tipo: TipoEntrada;
  codigos: string[];
  texto: string;
}

export interface OpcionesBusquedaExacta {
  habilitada: boolean;
}

export type MotivoBusqueda = "codigo-exacto" | "topico" | "texto";

export type ResultadoBusquedaExacta = EntradaBusquedaExacta & {
  motivo: MotivoBusqueda;
};

// Un tópico empieza de cero: no continúa una ruta relativa, una unidad de Windows, una fecha ni una etiqueta HTML, y no
// acaba en extensión. Con un solo segmento tampoco lleva barra final (eso es una carpeta o una página).
const PATRON_TOPICO =
  /(?<![\p{L}\p{N}_.\/~<\\})\]-])(?<!(?<![\p{L}\p{N}_])[A-Za-z]:)\/(?!(?:bin|boot|dev|etc|home|media|mnt|opt|proc|root|sbin|srv|sys|tmp|usr|var|Users)(?![\p{L}\p{N}_-]))[A-Za-z][A-Za-z0-9_-]*(?:(?:\/[A-Za-z0-9_-]+)+(?!\/[\p{L}\p{N}_.-])|(?!\/))(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}_])/gu;
// El esquema tiene largo máximo: sin él, un texto largo sin espacios (un volcado en base64) se recorría entero desde cada letra.
// Los paréntesis emparejados, hasta dos niveles, son de la URL; un «)» suelto cierra el enlace Markdown que la contiene.
const PATRON_URL = /(?:[a-z][a-z0-9+.-]{0,30}:\/\/|(?<![\p{L}\p{N}_.-])www\.)(?:[^\s<>"'`()]|\((?:[^\s<>"'`()]|\([^\s<>"'`()]*\))*\)|\()+/giu;
// Cualquier ruta de varios segmentos, sea tópico o no: sus partes no son códigos sueltos.
const PATRON_RUTA = /\/[A-Za-z][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_.-]+)+/g;

const PATRONES_CODIGOS = [
  /\bSTM32[A-Z0-9]*\b/gi,
  PATRON_TOPICO,
  /\b0x[0-9A-Fa-f]+\b/g,
  /\b(?:[a-z][a-z0-9]*(?:_[a-z0-9]+)+|rclcpp|rclpy|nav2_[a-z0-9_]+|ros2_[a-z0-9_]+)\b/gi,
] as const;

function normalizar(valor: string): string {
  return valor.trim().toLocaleLowerCase();
}

function esTopico(codigo: string): boolean {
  return codigo.startsWith("/");
}

export function extraerCodigosTecnicos(texto: string): string[] {
  const encontrados: string[] = [];
  const vistos = new Set<string>();
  const tramos = (patron: RegExp) =>
    [...texto.matchAll(patron)].map((t) => ({
      inicio: t.index,
      fin: t.index + t[0].length,
    }));
  // Cada patrón recorre el texto en orden. Cada lista de intervalos avanza una sola vez por patrón.
  const recorrido = (lista: ReturnType<typeof tramos>) => {
    let i = 0;
    return (index: number) => {
      while (i < lista.length && lista[i].fin <= index) i++;
      return i < lista.length && lista[i].inicio <= index;
    };
  };
  const urls = tramos(PATRON_URL);
  const enUrl = recorrido(urls);
  const rutas = tramos(PATRON_RUTA);
  const topicos = tramos(PATRON_TOPICO).filter(({ inicio }) => !enUrl(inicio));

  for (const patron of PATRONES_CODIGOS) {
    patron.lastIndex = 0;
    const dentro = recorrido(patron === PATRON_TOPICO ? urls : rutas);
    const enTopico = recorrido(topicos);

    for (const coincidencia of texto.matchAll(patron)) {
      const codigo = coincidencia[0];
      const { index } = coincidencia;

      // Un segmento de un tópico no es un código por sí solo, ni la ruta de una URL es un tópico.
      if (dentro(index) || (patron !== PATRON_TOPICO && enTopico(index))) {
        continue;
      }

      const clave = normalizar(codigo);

      if (!vistos.has(clave)) {
        vistos.add(clave);
        encontrados.push(codigo);
      }
    }
  }

  return encontrados;
}

function obtenerCandidatosTecnicos(entrada: EntradaBusquedaExacta): string[] {
  return [
    ...entrada.codigos,
    ...extraerCodigosTecnicos(
      `${entrada.titulo} ${entrada.ruta} ${entrada.texto}`,
    ),
  ];
}

function contieneConsultaSimple(
  entrada: EntradaBusquedaExacta,
  consulta: string,
): boolean {
  const consultaNormalizada = normalizar(consulta);

  return [entrada.titulo, entrada.texto].some((campo) =>
    normalizar(campo).includes(consultaNormalizada),
  );
}

export function buscarConPrecision(
  entradas: readonly EntradaBusquedaExacta[],
  consulta: string,
  opciones: OpcionesBusquedaExacta & { habilitada: false },
): EntradaBusquedaExacta[];

export function buscarConPrecision(
  entradas: readonly EntradaBusquedaExacta[],
  consulta: string,
  opciones: OpcionesBusquedaExacta & { habilitada: true },
): ResultadoBusquedaExacta[];

export function buscarConPrecision(
  entradas: readonly EntradaBusquedaExacta[],
  consulta: string,
  opciones: OpcionesBusquedaExacta,
): Array<EntradaBusquedaExacta | ResultadoBusquedaExacta>;

export function buscarConPrecision(
  entradas: readonly EntradaBusquedaExacta[],
  consulta: string,
  opciones: OpcionesBusquedaExacta,
): Array<EntradaBusquedaExacta | ResultadoBusquedaExacta> {
  const consultaNormalizada = normalizar(consulta);

  if (consultaNormalizada.length === 0) {
    return [];
  }

  if (!opciones.habilitada) {
    return entradas.filter((entrada) =>
      contieneConsultaSimple(entrada, consultaNormalizada),
    );
  }

  const codigosConsulta = extraerCodigosTecnicos(consulta);
  const resultados = entradas
    .map((entrada, indice) => {
      const candidatos = obtenerCandidatosTecnicos(entrada);
      let puntuacion = 0;
      let motivo: MotivoBusqueda = "texto";
      // Un código declarado vale aunque en el texto no se reconocería como tal («/sys/status»).
      const declarado = entrada.codigos.some((c) => normalizar(c) === consultaNormalizada);

      for (const codigoConsulta of declarado ? [...codigosConsulta, consulta] : codigosConsulta) {
        const consultaTecnica = normalizar(codigoConsulta);

        for (const candidato of candidatos) {
          const candidatoNormalizado = normalizar(candidato);

          if (candidatoNormalizado === consultaTecnica) {
            puntuacion = Math.max(puntuacion, 1000);
            motivo = esTopico(consultaTecnica)
              ? "topico"
              : "codigo-exacto";
          } else if (candidatoNormalizado.startsWith(consultaTecnica)) {
            puntuacion = Math.max(puntuacion, 800);
            motivo = esTopico(consultaTecnica)
              ? "topico"
              : "codigo-exacto";
          }
        }
      }

      const camposTexto = [
        entrada.titulo,
        entrada.texto,
        entrada.ruta,
        ...entrada.codigos,
      ].map(normalizar);

      if (camposTexto.some((campo) => campo === consultaNormalizada)) {
        puntuacion = Math.max(puntuacion, 600);
      } else if (
        camposTexto.some((campo) => campo.includes(consultaNormalizada))
      ) {
        puntuacion = Math.max(puntuacion, 100);
      }

      return {
        entrada,
        indice,
        puntuacion,
        motivo,
      };
    })
    .filter((resultado) => resultado.puntuacion > 0)
    .sort(
      (a, b) => b.puntuacion - a.puntuacion || a.indice - b.indice,
    );

  return resultados.map(({ entrada, motivo }) => ({
    ...entrada,
    motivo,
  }));
}
