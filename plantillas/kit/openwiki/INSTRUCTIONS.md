---
title: Instrucciones de la wiki
type: meta
description: "Convenciones de estructura, frontmatter, citas verificables y estado de auditoría para la wiki de {{PROYECTO_NOMBRE}}."
estado: sin-auditar
---

# Instrucciones de la wiki de {{PROYECTO_NOMBRE}}

Esta wiki documenta el repositorio `{{REPO}}` (rama principal `{{RAMA}}`, proyecto `{{PROYECTO_ID}}` en el portal de documentación de VantTEC) siguiendo el formato de OpenWiki.

## Alcance y prioridades
> **Idea:** La wiki explica qué hay, qué funciona de verdad y cómo ejecutarlo.

1. Qué componentes, paquetes o nodos existen, cómo se comunican entre sí y qué configuración se usa en operación real frente a simulación o pruebas.
2. Qué partes están activas, cuáles están obsoletas, rotas o duplicadas, y qué depende de hardware o entorno específico.
3. Cómo compilar, instalar, probar y ejecutar el proyecto paso a paso.

## Estructura de `openwiki/`
> **Idea:** Cada tipo de información tiene su carpeta.

- `openwiki/index.md`: portada principal con resumen del proyecto y enlaces a las secciones.
- `openwiki/architecture/`: flujo general del sistema, módulos/nodos, interfaces, tópicos o servicios y diagramas.
- `openwiki/packages/`: una página por paquete, módulo o componente relevante con su propósito, responsables y estado de uso.
- `openwiki/operations/`: compilación, despliegue, ejecución en hardware o simulación y resolución de problemas operativos.
- `openwiki/discrepancias/`: diferencias entre `README.md`, documentación importada, comentarios y el código actual, más preguntas abiertas para el equipo.
- `openwiki/importado/`: documentación previa o exportada (por ejemplo desde Notion o Markdown existente) conservada tal cual para revisión antes de integrarla.

## Frontmatter obligatorio
> **Idea:** Toda página empieza con título, tipo, descripción y estado de auditoría.

Todas las páginas Markdown dentro de `openwiki/` deben incluir encabezado YAML válido al inicio:

```yaml
---
title: "Nombre de la página"
type: page
description: "Resumen corto de una línea sobre el contenido de la página."
owner: "@usuario"
estado: sin-auditar
---
```

Campos admitidos:
- `title`: título legible de la página (en `index.md`, `{{PROYECTO_NOMBRE}}`).
- `type`: tipo de documento (`index`, `page`, `component` para páginas en `packages/`, o `meta` para instrucciones/metadatos).
- `description`: descripción breve usada en tarjetas y listados del portal.
- `owner`: usuario de GitHub responsable del módulo (por ejemplo `"@usuario"`, recomendado especialmente en `packages/`, alineado con `.github/CODEOWNERS`).
- `claims`: campo gestionado por el portal a partir de `openwiki/.claims/claims.json` con el conteo de citas verificables registradas en la página (no requiere editarse a mano).
- `estado`: estado de auditoría de la página:
  - `sin-auditar`: página generada automáticamente o importada de fuentes externas que todavía no ha sido verificada por una persona del equipo.
  - `en-revision`: página modificada o actualizada (por ejemplo tras cambios en el código o una pasada de revisión asistida) pendiente de validación por un editor.
  - `auditada`: página revisada y confirmada frente al código real por un editor humano.

> Regla de auditoría: ninguna herramienta o agente automático debe marcar `estado: auditada` por su cuenta; el paso a `auditada` lo realiza un editor del equipo tras revisar la página.

## Bloques: idea, detalle y evidencia

> **Idea:** cada título se muestra como un bloque cerrado con una frase que lo resume.

El portal muestra cada `##` de una página como un bloque cerrado. Escribe la idea del bloque en una frase, justo debajo de su título:

```markdown
## Control de profundidad

> **Idea:** el vehículo mantiene la profundidad comparando la medida con el objetivo.

Aquí va el detalle.

### Evidencia
- [`control.py:16`](../src/control.py#L16)
```

- **Idea:** una sola frase, escrita por el autor. Se lee con el bloque cerrado; si falta, sale solo el título. El portal no la genera ni la recorta, y en GitHub se ve como una cita.
- **Evidencia:** si el bloque termina con una lista o un párrafo que solo tiene citas al código, el portal lo guarda en «Ver evidencia». El rótulo (`### Evidencia`) es opcional. Las citas que van dentro de una frase se quedan ahí.
- `python3 tools/wiki_claims.py check` avisa de los bloques sin idea, sin fallar.
- Usa 160 caracteres como máximo y no añadas datos ni promesas que el bloque no diga. La IA propone la idea; una persona la confirma al auditar la página.
- Si cambia la sección, revisa también su idea. Las páginas de `openwiki/importado/` no la necesitan, porque se conservan como estaban.

[COMPONENTES.md](COMPONENTES.md) explica qué más puede mostrar el portal: diagramas, tablas, glosario y rutas de lectura.

## Regla de citas verificables (`wiki_claims.py`)
> **Idea:** Cada afirmación sobre el código enlaza las líneas exactas que la demuestran.

- Cada afirmación técnica sobre el código debe incluir al menos una cita relativa al archivo y línea exacta con ancla `#Lx` o `#Lx-Ly`, por ejemplo: `[`archivo.py:16`](../ruta/archivo.py#L16)` o `[`modulo.cpp:10-24`](../../src/modulo.cpp#L10-L24)`.
- Si un dato no puede comprobarse leyendo el código de `{{RAMA}}`, no debe presentarse como hecho: se registra explícitamente como **Pregunta abierta**.
- `python3 tools/wiki_claims.py check` verifica que cada cita siga apuntando al mismo bloque de código registrado en `openwiki/.claims/claims.json`.
- Una cita nueva, o con la frase editada, no hace fallar a `check`, pero sale como aviso en el PR hasta que se registra con `stamp`. Mientras no se registre, nadie sabrá si su código cambia.
- El workflow `.github/workflows/wiki-claims.yml` falla en CI si el código citado cambió y la wiki no se actualizó ni se volvió a registrar con `python3 tools/wiki_claims.py stamp`.
- También falla si el encabezado YAML está mal escrito o un enlace apunta a una página de `openwiki/` que no existe.
- Editar el texto de una línea con cita solo avisa (`NUEVA`) mientras el código citado siga igual: comprueba que la frase sigue siendo cierta y corre `stamp`.
- La wiki describe la rama `{{RAMA}}`. Los cambios de documentación se proponen mediante PR hacia `{{RAMA}}` junto con `openwiki/.claims/claims.json`.
