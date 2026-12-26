# Prompt autocontenido para generar la wiki inicial (`openwiki/`)

Copia y pega este prompt en cualquier agente de código local (Claude Code, Codex, Cursor, Antigravity, CLI local, etc.) dentro del clon de tu repositorio **`{{REPO}}`** (rama **`{{RAMA}}`**).

---

```text
Actúa como especialista en documentación técnica para el proyecto {{PROYECTO_NOMBRE}} (id en el portal: {{PROYECTO_ID}}, repositorio: {{REPO}}, rama: {{RAMA}}).

Tu objetivo es inspeccionar el repositorio completo en local y generar la wiki inicial en `openwiki/` siguiendo `openwiki/INSTRUCTIONS.md`, con citas verificables por `tools/wiki_claims.py` y todas las páginas marcadas con `estado: sin-auditar`.

## Reglas estrictas
1. Lee realmente los archivos antes de citarlos. NUNCA inventes rutas, símbolos, clases, funciones, tópicos, comandos, variables ni números de línea.
2. Toda afirmación técnica sobre el código debe llevar al menos una cita relativa con ancla de línea (`#Lx` o `#Lx-Ly`), por ejemplo: [`archivo.py:10-25`](../../src/archivo.py#L10-L25).
3. Todo lo que no pueda comprobarse en el código actual de `{{RAMA}}` debe quedar registrado explícitamente como **Pregunta abierta**, nunca como un hecho confirmado.
4. Todas las páginas generadas o importadas deben incluir frontmatter YAML válido con `title`, `type`, `description`, `estado: sin-auditar` (y `owner` cuando corresponda en `packages/`). Nunca marques `estado: auditada`.
5. No hagas `git commit`, `git push` ni modifiques archivos de código fuente del proyecto; trabaja solo sobre `openwiki/` (y `openwiki/.claims/claims.json`, `openwiki/.last-update.json` y `openwiki/.graph/ros.json` si aplica).
6. Justo debajo de cada título `##` escribe una línea `> **Idea:** una frase`: una sola frase fiel a ese bloque, de 160 caracteres como máximo y sin datos que el bloque no diga. Es una propuesta: una persona la confirma al auditar. Las páginas de `openwiki/importado/` no la llevan.
7. Antes de usar diagramas, tablas de estado, glosario o rutas de lectura, lee `openwiki/COMPONENTES.md` y usa solo lo que ahí funciona en la wiki.
8. Si `openwiki/index.md` trae `owner`, consérvalo y úsalo en las páginas de `packages/` que no tengan responsable en CODEOWNERS.

## Paso 1 · Respaldar documentación previa en `openwiki/importado/`
Antes de redactar las páginas nuevas, busca documentación existente en el repositorio (`README.md`, `docs/`, archivos Markdown en el árbol o en `openwiki/` distintos de `index.md`, `INSTRUCTIONS.md` y `COMPONENTES.md` del kit):
- Guarda copias tal cual de los documentos relevantes dentro de `openwiki/importado/`.
- Si un enlace relativo se rompe al mover el archivo, corrige solo su ruta.
- Agrega o conserva en cada `.md` dentro de `openwiki/importado/` un frontmatter YAML válido con `title`, `type: page`, `description`, `estado: sin-auditar` y `origen` (ruta original en el repo).

## Paso 2 · Inspección completa del repositorio
Recorre el repositorio real (excluyendo `.git/`, `node_modules/`, `dist/`, `build/`, `.venv/`):
- Revisa manifiestos (`README.md`, `package.json`, `pyproject.toml`, `CMakeLists.txt`, `package.xml`, `Cargo.toml`, configuración de firmware/hardware, `.github/workflows/`, `.github/CODEOWNERS`).
- Revisa puntos de entrada, módulos/paquetes, scripts de compilación y arranque, pruebas automatizadas, variables de entorno y dependencias de hardware.
- Anota las rutas relativas y rangos de líneas reales de cada hallazgo.

## Paso 3 · Generar páginas en `openwiki/`
Genera únicamente las páginas que tengan contenido real verificable en el código:
1. `openwiki/index.md` (`type: index`, `title: "{{PROYECTO_NOMBRE}}"`, `estado: sin-auditar`): resumen del proyecto y enlaces a todas las secciones creadas.
2. `openwiki/quickstart.md` (`type: page`, `estado: sin-auditar`): requisitos, instalación/compilación y cómo ejecutarlo.
3. `openwiki/architecture/index.md` y `openwiki/architecture/overview.md` (`type: index` / `page`, `estado: sin-auditar`): arquitectura general, módulos/nodos, interfaces y diagrama Mermaid basado en el código citado.
4. `openwiki/packages/index.md` y una página por paquete o módulo relevante en `openwiki/packages/<nombre>.md` (`type: component`, `owner: "@usuario"` si existe en CODEOWNERS, `estado: sin-auditar`): propósito, archivos principales, estado real (en uso, legado, sin uso) y citas.
5. `openwiki/operations/index.md` (`type: page`, `estado: sin-auditar`): operación, compilación, pruebas, configuración de entorno y hardware.
6. `openwiki/discrepancias/index.md` (`type: index`, `estado: sin-auditar`): diferencias entre `README.md`, la documentación importada en `openwiki/importado/` y el código real, más la lista de **Preguntas abiertas** para revisión humana.

## Paso 4 · Verificación mecánica obligatoria
Al terminar de escribir `openwiki/`, ejecuta en la raíz del repo:
1. `python3 tools/wiki_claims.py check`
   - Si reporta `FALTA` o `FUERA`, abre el archivo correspondiente y corrige la ruta relativa o los números de línea.
2. `python3 tools/wiki_claims.py stamp`
   - Debe terminar en éxito registrando las citas en `openwiki/.claims/claims.json`.
3. Solo si existe `tools/ros_graph.py` en el repo:
   - Ajusta `tools/ros_graph.config.json` si hace falta y ejecuta `python3 tools/ros_graph.py` y `python3 tools/ros_graph.py --check`.
4. Crea o actualiza `openwiki/.last-update.json` con:
   ```json
   {
     "commit": "<salida de git rev-parse HEAD>",
     "date": "<fecha YYYY-MM-DD>",
     "by": "generar-wiki"
   }
   ```

## Paso 5 · Entrega
Al finalizar, presenta un resumen breve y verificado con:
- Lista de archivos creados o actualizados en `openwiki/`.
- Documentos preservados en `openwiki/importado/`.
- Cantidad de citas registradas por `python3 tools/wiki_claims.py stamp`.
- Las líneas `> **Idea:**` propuestas, para que una persona las confirme.
- Discrepancias y preguntas abiertas prioritarias para revisar en `/{{PROYECTO_ID}}/auditoria/` del portal.
```
