---
title: Guía de componentes
type: meta
description: "Qué puede mostrar el portal en una página de wiki, cuándo usarlo y un ejemplo mínimo de cada cosa."
estado: sin-auditar
---

# Guía de componentes

Todo lo de esta guía se escribe en Markdown normal o sale de archivos de datos del repositorio. Elige el componente que ayude a entender; un párrafo claro también vale.

## Secciones e idea
> **Idea:** Cada sección se pliega en una tarjeta con su título y empieza con una frase que la resume.

Úsalo en todas las páginas. El portal convierte cada `##` en una tarjeta que se abre. La línea de idea va justo debajo del título, en 160 caracteres como máximo.

```md
## Control de motores
> **Idea:** El nodo de control convierte la velocidad pedida en señales para seis motores.

Texto de la sección.
```

## Citas al código
> **Idea:** Un enlace con número de línea demuestra la afirmación y enseña el código sin salir de la página.

Úsalo en cada afirmación técnica. La vista previa muestra las líneas del último commit; si el archivo aún no tiene commit, queda solo el enlace a GitHub.

```md
El programa arranca en [`main.py:12-28`](../src/main.py#L12-L28).
```

## Enlaces entre páginas
> **Idea:** Los enlaces relativos a otras páginas .md se convierten en rutas del portal.

Úsalo para no repetir una explicación. Escribe la ruta desde la página actual y respeta las mayúsculas.

```md
Consulta la [arquitectura](architecture/overview.md).
```

## Tablas e iconos de estado
> **Idea:** Una tabla compara elementos con los mismos datos y cuatro emojis se dibujan como iconos de estado.

Úsalo para parámetros, interfaces o el estado de cada módulo. Los iconos son ✅ en uso, 🟡 legado, ⚪ sin uso y ❌ roto.

```md
| Módulo | Estado |
| --- | --- |
| control | ✅ En uso |
| simulador | 🟡 Legado |
```

## Listas de tareas
> **Idea:** Una lista con casillas muestra qué está hecho y qué falta, pero no se puede marcar desde el portal.

Úsalo para requisitos o pendientes que se actualizan en el repositorio.

```md
- [x] Compila en la Jetson
- [ ] Probado en agua
```

## Bloques de código
> **Idea:** Un bloque con su lenguaje sale con colores y un botón para copiar.

Úsalo para comandos y fragmentos cortos. Para mostrar código del repositorio, prefiere una cita.

~~~md
```bash
colcon build
```
~~~

## Diagramas Mermaid
> **Idea:** Un bloque mermaid se dibuja como diagrama y se puede ampliar.

Úsalo para flujos, secuencias o conexiones entre módulos. Hazlo pequeño: varios diagramas simples se leen mejor que uno grande.

~~~md
```mermaid
flowchart LR
  camara[Cámara] --> vision[Visión]
  vision --> control[Control]
```
~~~

## Imágenes
> **Idea:** Las imágenes se guardan dentro de openwiki/ y siempre llevan un texto que las describe.

Úsalo para fotos, capturas y esquemas. Admite PNG, JPG, GIF, WEBP y SVG de hasta 10 MB.

```md
![Vista superior del vehículo](img/vehiculo.png)
```

## Glosario
> **Idea:** La página glosario.md hace que cada término muestre su definición en el resto de la wiki.

Úsalo si hay siglas o palabras del equipo. Crea `openwiki/glosario.md` con esta tabla; el término va en negritas. El portal marca la primera aparición en cada página.

```md
| Término | Definición |
| --- | --- |
| **ESC** | Controlador electrónico de velocidad de un motor. |
```

## Rutas de lectura
> **Idea:** La página rutas.md se convierte en listas para marcar, una por cada rol del equipo.

Úsalo para decirle a alguien nuevo qué leer primero. Crea `openwiki/rutas.md` con un `##` por rol y pasos numerados que enlacen páginas de la wiki.

```md
## Software
> **Idea:** Por dónde empezar si vas a programar.

1. [Primeros pasos](quickstart.md): instala y ejecuta el proyecto.
2. [Arquitectura](architecture/overview.md): cómo se conectan los módulos.
```

## Tutoriales paso a paso
> **Idea:** Un archivo dentro de rutas/ se convierte en un tutorial con pasos que se pueden marcar.

Úsalo para una tarea con principio y fin. Crea `openwiki/rutas/<nombre>.md`. El campo `disciplina` es obligatorio (`software`, `electronica` o `mecanica`) y cada paso necesita sus tres líneas.

```md
---
title: "Encender el vehículo"
type: page
description: "Del interruptor al primer mensaje."
estado: sin-auditar
disciplina: software
---

## Paso: Prepara el equipo
> **Idea:** Sin las dependencias instaladas, nada arranca.

Objetivo: tener el proyecto instalado.
Enlace: [Primeros pasos](../quickstart.md)
Hecho cuando: el programa arranca sin errores.
```

## Diagramas HTML
> **Idea:** Cada archivo .html de docs/arch/ aparece en la lista de diagramas del proyecto y se abre aparte.

Úsalo para un diagrama interactivo que ya tengas como un solo archivo HTML. Va directamente en `docs/arch/`, sin subcarpetas; su `<title>` es el nombre que se muestra.

```text
docs/arch/sistema.html
```

## Grafo ROS
> **Idea:** Los datos de ros.json dibujan el grafo del proyecto y el flujo de entradas y salidas de cada paquete.

Úsalo solo en proyectos ROS que tengan `tools/ros_graph.py`. El comando escribe `openwiki/.graph/ros.json`; no lo edites a mano. El flujo aparece en `openwiki/packages/<paquete>.md` cuando el archivo se llama igual que el paquete.

```bash
python3 tools/ros_graph.py
```

## Lo que solo funciona en hardware
> **Idea:** Los visores de archivos y listas de materiales son de Electrónica y Mecánica, no de la wiki.

Los bloques `diagrama`, `flujo`, `pdf`, `kicad`, `modelo` y `bom` solo se dibujan en las páginas de Electrónica y Mecánica, que se editan desde el portal. En la wiki salen como código. Usa Mermaid, una imagen o una tabla.

## Lo que no se dibuja
> **Idea:** El HTML, las fórmulas y los avisos especiales de GitHub salen como texto.

No uses etiquetas HTML, fórmulas entre signos de pesos ni avisos como `[!NOTE]`. Escribe una cita normal, una tabla o una imagen.
