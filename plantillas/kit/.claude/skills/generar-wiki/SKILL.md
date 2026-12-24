---
name: generar-wiki
description: "Inspecciona por completo el repositorio {{REPO}} (rama {{RAMA}}) y genera la wiki inicial en openwiki/ para {{PROYECTO_NOMBRE}} ({{PROYECTO_ID}}) con citas verificables por tools/wiki_claims.py y estado sin-auditar."
argument-hint: "[ruta-o-enfoque opcional]"
---

# Generar wiki inicial (`openwiki/`) de {{PROYECTO_NOMBRE}}

Genera la documentación inicial del proyecto **{{PROYECTO_NOMBRE}}** (`{{PROYECTO_ID}}`, repositorio `{{REPO}}`, rama `{{RAMA}}`) siguiendo las reglas de `openwiki/INSTRUCTIONS.md`.

## Reglas obligatorias antes de empezar
1. **Nada inventado:** lee realmente cada archivo antes de mencionarlo. Nunca inventes rutas, símbolos, clases, funciones, tópicos, pines, comandos ni números de línea.
2. **Solo hechos citables:** toda afirmación sobre el código debe incluir una cita verificable con enlace relativo y ancla de línea (`#Lx` o `#Lx-Ly`), por ejemplo `[`main.py:12-28`](../../src/main.py#L12-L28)`.
3. **Incertidumbre explícita:** cualquier dato que no pueda comprobarse leyendo el repositorio actual se documenta como **Pregunta abierta** (no como afirmación).
4. **Estado inicial obligatorio:** todas las páginas generadas o importadas deben llevar `estado: sin-auditar` en su frontmatter. Nunca marques `estado: auditada`.
5. **Línea de idea:** justo debajo de cada título `##` escribe `> **Idea:** una frase`. Es una sola frase fiel a ese bloque, de 160 caracteres como máximo y sin datos que el bloque no diga. Es una propuesta: una persona la confirma al auditar. Las páginas de `openwiki/importado/` no la llevan.
6. **Componentes:** antes de usar diagramas, tablas de estado, glosario o rutas de lectura, lee `openwiki/COMPONENTES.md` y usa solo lo que ahí funciona en la wiki.
7. **Responsable:** si `openwiki/index.md` trae `owner`, consérvalo y úsalo en las páginas de `packages/` que no tengan responsable en CODEOWNERS.

## Paso 1 · Preservar documentación existente en `openwiki/importado/`
Antes de redactar páginas nuevas, busca si ya existe documentación previa en el repositorio (`README.md`, carpeta `docs/`, archivos Markdown sueltos o páginas previas en `openwiki/` distintas de `index.md`, `INSTRUCTIONS.md` y `COMPONENTES.md` del kit):
- Copia o respalda los archivos existentes relevantes **tal cual** dentro de `openwiki/importado/` (manteniendo un nombre claro, sin borrar ni reescribir su contenido técnico original).
- Asegúrate de que cada archivo `.md` colocado en `openwiki/importado/` tenga frontmatter YAML válido al inicio con:
  - `title`: título del documento
  - `type: page`
  - `description`: breve descripción del documento original
  - `estado: sin-auditar`
  - `origen`: ruta original dentro del repo (si aplica)
- Si un enlace relativo se rompe al mover el archivo, corrige solo su ruta.
- No descartes información útil de esos documentos; si contradice al código actual, regístralo en `openwiki/discrepancias/index.md`.

## Paso 2 · Inspección completa del repositorio (`{{REPO}}`)
Explora el árbol real del repositorio en la rama `{{RAMA}}` (ignorando `.git/`, `node_modules/`, `build/`, `dist/`, `.venv/`):
1. Identifica el stack y manifiestos (`README.md`, `package.json`, `pyproject.toml`, `CMakeLists.txt`, `package.xml`, `Cargo.toml`, archivos de firmware/hardware, `.github/workflows/`, `.github/CODEOWNERS`).
2. Localiza puntos de entrada, configuración, módulos o paquetes principales, scripts de arranque/launch, pruebas automatizadas y dependencias con hardware o servicios externos.
3. Lee las líneas exactas de los archivos clave para anotar rutas relativas y rangos de líneas reales para cada cita.

## Paso 3 · Generar la estructura de `openwiki/`
Crea o actualiza las páginas necesarias con frontmatter válido (`title`, `type`, `description`, `estado: sin-auditar`, y `owner` en `packages/`):

1. `openwiki/index.md` (`type: index`, `title: "{{PROYECTO_NOMBRE}}"`, `estado: sin-auditar`):
   - Resumen real del proyecto basado en el código.
   - Enlaces a `INSTRUCTIONS.md`, guías de arranque y directorios creados.
2. `openwiki/quickstart.md` (`type: page`, `estado: sin-auditar`):
   - Qué hace el proyecto, requisitos reales, cómo instalar/compilar y cómo correrlo con citas a archivos de configuración o scripts.
3. `openwiki/architecture/index.md` y `openwiki/architecture/overview.md` (`type: index` / `page`, `estado: sin-auditar`):
   - Arquitectura del sistema, componentes e interfaces reales y un diagrama Mermaid consistente con el código citado.
4. `openwiki/packages/index.md` y una página por paquete o módulo principal en `openwiki/packages/<nombre>.md` (`type: component`, `owner: "@usuario"` si hay `.github/CODEOWNERS`, `estado: sin-auditar`):
   - Qué hace, archivos/ejecutables principales, entradas/salidas, estado real (en uso, experimental, legado o sin uso) y citas a líneas concretas.
5. `openwiki/operations/index.md` (`type: page`, `estado: sin-auditar`):
   - Compilación, despliegue, variables de entorno o configuración necesaria, pruebas y consideraciones de hardware/entorno real.
6. `openwiki/discrepancias/index.md` (`type: index`, `estado: sin-auditar`):
   - Tabla de diferencias encontradas entre `README.md`, documentos en `openwiki/importado/` y el código real.
   - Lista de **Preguntas abiertas** para que el equipo confirme durante la auditoría.

Si el repositorio tiene documentación mínima o pocos módulos, adapta la cantidad de páginas para no crear archivos vacíos ni repetitivos: documenta solo lo respaldado por el código real.

## Paso 4 · Verificación mecánica obligatoria
Ejecuta y corrige hasta que no haya errores:
```bash
python3 tools/wiki_claims.py check
python3 tools/wiki_claims.py stamp
```
- Si `wiki_claims.py check` reporta `FALTA` o `FUERA`, corrige la ruta relativa o el rango de líneas leyendo el archivo real.
- Si existe `tools/ros_graph.py`, revisa `tools/ros_graph.config.json` y ejecuta:
```bash
python3 tools/ros_graph.py
python3 tools/ros_graph.py --check
```
- Escribe `openwiki/.last-update.json`:
```json
{
  "commit": "<git rev-parse HEAD>",
  "date": "<YYYY-MM-DD>",
  "by": "/generar-wiki"
}
```

## Paso 5 · Resumen final para revisión humana
Al terminar, no hagas push ni cambies páginas a `auditada`. Entrega un resumen claro con:
- Páginas creadas en `openwiki/` y documentos preservados en `openwiki/importado/`.
- Total de citas verificables registradas en `openwiki/.claims/claims.json` (según salida real de `wiki_claims.py stamp`).
- Las líneas `> **Idea:**` propuestas, para que una persona las confirme.
- Principales discrepancias y preguntas abiertas detectadas.
- Siguiente paso: revisar y aprobar las páginas en `/{{PROYECTO_ID}}/auditoria/` del portal de documentación.
