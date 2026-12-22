// Plantillas al crear una página de hardware (POST accion "crear", campo `plantilla`). Solo tablas y preguntas por llenar:
// ningún dato técnico inventado. Módulo puro: lo usan la API y las pruebas; las etiquetas del diálogo están en la página.
const CUERPOS = Object.freeze({
  blanco: "",
  pinout: `
## ¿Qué placa o conector es?

- Nombre de la placa o del conector:
- Revisión:
- ¿Dónde está montado en el vehículo?

## Tabla de pines

| Pin | Señal | Entrada o salida | Voltaje | Se conecta a | Notas |
| --- | ----- | ---------------- | ------- | ------------ | ----- |
|     |       |                  |         |              |       |
|     |       |                  |         |              |       |
|     |       |                  |         |              |       |

## Antes de conectar

- ¿Cómo se identifica el pin 1?
- ¿Qué pines no se deben conectar o se pueden dañar?
- ¿Con qué documento o medición se comprobó esta tabla?
`,
  pruebas: `
## ¿Qué se prueba?

- Pieza o sistema:
- ¿Qué resultado se espera?
- ¿Qué equipo hace falta?

## Pasos de la prueba

1. ¿Cómo se prepara?
2. ¿Qué se mide o se observa?
3. ¿Cuándo se da por buena?

## Registro de pruebas

| Fecha | Revisión | Resultado | Evidencia | Quién la hizo |
| ----- | -------- | --------- | --------- | ------------- |
|       |          |           |           |               |
|       |          |           |           |               |
|       |          |           |           |               |

En «Evidencia» pega una foto o el enlace al archivo de la medición.

## Si algo falló

- ¿Qué pasó y en qué condiciones?
- ¿Qué se cambió antes de repetir la prueba?
`,
  montaje: `
## Antes de empezar

- ¿Qué se va a montar?
- Revisión de las piezas:
- ¿Qué hay que apagar, vaciar o desconectar?

## Herramientas y piezas

| Pieza o herramienta | Cantidad | Medida o tipo | Dónde está |
| ------------------- | -------- | ------------- | ---------- |
|                     |          |               |            |
|                     |          |               |            |

## Pasos

1. ¿Qué va primero? Pega una foto.
2. ¿Qué sigue? Pega una foto.
3. ¿Cómo queda al terminar? Pega una foto.

## Revisión final

- [ ] ¿Todo quedó sujeto?
- [ ] ¿Los cables y sellos quedaron en su lugar?
- [ ] ¿Otra persona lo revisó?
`,
});

export const PLANTILLAS_PAGINA = Object.freeze(Object.keys(CUERPOS));
export const esPlantillaPagina = (v) => typeof v === "string" && Object.hasOwn(CUERPOS, v);
export const mdDePlantilla = (titulo, plantilla) => `# ${titulo}\n${CUERPOS[plantilla]}`;
