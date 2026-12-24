---
name: actualizar-docs
description: Valida y actualiza la wiki openwiki/ del repositorio {{REPO}} contra el código actual. Úsala cuando pidan "actualizar la documentación", "validar la wiki", "revisar si los docs siguen siendo ciertos" o después de cambios relevantes en el código.
argument-hint: "[validar | actualizar | desde <commit>]"
---

# Actualizar la wiki (`openwiki/`) de {{PROYECTO_NOMBRE}}

La wiki de `{{PROYECTO_NOMBRE}}` (`{{PROYECTO_ID}}`, repo `{{REPO}}`, rama `{{RAMA}}`) sigue el formato de OpenWiki. Antes de editar, lee `openwiki/INSTRUCTIONS.md`: ahí están las prioridades, la estructura, el frontmatter y las reglas de citas verificables.

Argumento:
- `validar`: solo reporta resultados sin editar archivos.
- `actualizar` (por defecto): valida, corrige las páginas afectadas y actualiza `openwiki/.claims/claims.json`.
- `desde <commit>`: toma ese commit como referencia en lugar de `openwiki/.last-update.json`.

## 1. Punto de partida
- Lee `openwiki/.last-update.json` → campo `commit`. Si no existe, usa el primer commit que tocó `openwiki/` o el árbol completo.
- Lista lo que cambió desde ese commit: `git diff --stat <commit>..HEAD` y `git log --oneline <commit>..HEAD`.

## 2. Validación mecánica
```bash
python3 tools/wiki_claims.py check
```
Cada reporte corresponde a una cita que debes revisar:
- `MOVIDA`: el bloque citado es idéntico pero cambió de líneas. Ejecuta `python3 tools/wiki_claims.py check --fix-moved` para actualizar las anclas automáticamente.
- `CAMBIADA`: las líneas citadas cambiaron. Abre el archivo fuente y verifica si la afirmación sigue siendo cierta.
- `FALTA` / `FUERA`: el archivo o el rango de líneas ya no existen. Busca la nueva ubicación con `git log --follow` o búsqueda en el código.
- `NUEVA`: cita aún no registrada en `openwiki/.claims/claims.json`, o en una línea cuyo texto se editó. Solo avisa: compruébala y regístrala con `stamp`.
- `ENCABEZADO` / `ENLACE`: el encabezado YAML está mal escrito, o un enlace apunta a una página que no existe. El mensaje dice cómo arreglarlo.
- `SIN_REGISTRO`: hay citas, pero falta `openwiki/.claims/claims.json`. Revísalas y corre `stamp`.

## 3. Validación semántica y clasificación de auditoría
Además de lo que detecta `wiki_claims.py`, inspecciona el diff y clasifica cada afirmación o sección revisada usando estas categorías:
- **Confirmada**: la afirmación coincide exactamente con el código actual y su cita apunta a las líneas correctas.
- **Parcial**: el flujo o componente sigue existiendo, pero faltan parámetros, condiciones, archivos o ramas recientes.
- **Falsa**: el código actual hace algo distinto a lo documentado (por ejemplo, valores por defecto, tópicos, rutas o comandos cambiados).
- **No verificable**: depende de hardware físico, credenciales externas o ramas que no están en `{{RAMA}}` (pasa a **Pregunta abierta**).
- **No documentado**: archivos, módulos, comandos, nodos, tópicos, servicios o workflows nuevos del diff que ninguna página de `openwiki/` menciona todavía.

Revisa específicamente:
- **Afirmaciones negativas:** frases como "nadie usa X", "no se compila" o "solo corre en Y" pueden volverse falsas sin cambiar sus líneas citadas. Compruébalas buscando en todo el repositorio.
- **Arquitectura y diagramas:** confirma que las tablas de interfaces/tópicos y los diagramas Mermaid de `openwiki/architecture/` coinciden con el código actual.

- **Líneas de idea:** cada título `##` lleva justo debajo `> **Idea:** una frase`, de 160 caracteres como máximo y fiel a su bloque. Señala las que falten o ya no digan lo mismo que la sección.

En modo `validar`, detente aquí y entrega el reporte agrupado por página usando las categorías (`Confirmada`, `Parcial`, `Falsa`, `No verificable`, `No documentado`).

## 4. Corregir y actualizar estado de auditoría
- Edita únicamente las páginas afectadas. Toda afirmación nueva sobre código debe llevar cita `[`archivo:línea`](ruta/relativa#Lx-Ly)`.
- Si cambias una sección o le falta su idea, propón la línea `> **Idea:** una frase` justo debajo del `##`: una sola frase fiel al bloque, de 160 caracteres como máximo. Una persona la confirma al auditar. No la agregues en `openwiki/importado/`.
- Para diagramas, tablas de estado, glosario o rutas de lectura, sigue `openwiki/COMPONENTES.md`.
- Lo que no pueda comprobarse en el código va como **Pregunta abierta**, nunca como hecho.
- Si una página tenía cambios de contenido o fue creada/corregida en esta pasada, actualiza su frontmatter con:
  - `estado: en-revision` si modificaste o agregaste información técnica en una página existente (o en una página nueva generada para revisión).
  - `estado: sin-auditar` si se trata de material importado o borrador inicial sin revisión previa.
  - Nunca marques `estado: auditada` automáticamente; ese cambio solo lo realiza un editor humano del equipo tras revisar la página en `/{{PROYECTO_ID}}/auditoria/`.
  - Si únicamente ejecutaste `--fix-moved` (sin alterar el texto de las afirmaciones y confirmando que las citas movidas siguen siendo idénticas), puedes conservar el `estado` actual.
- Asegura que el frontmatter incluya `title`, `type`, `description`, `estado` y, en `packages/`, `owner` (usuario de GitHub responsable, coherente con `.github/CODEOWNERS` si existe).

## 5. Registrar y validar
```bash
python3 tools/wiki_claims.py check       # solo deben quedar las NUEVA recién revisadas (o ninguna tras stamp)
python3 tools/wiki_claims.py stamp       # falla si quedan CAMBIADA, FALTA o FUERA
```
Si existe `tools/ros_graph.py` en el repositorio, regenera el grafo ROS y verifícalo:
```bash
python3 tools/ros_graph.py
python3 tools/ros_graph.py --check
```
Si una cita `CAMBIADA` sigue siendo cierta sin cambiar el texto de la wiki (por ejemplo, cambio menor de formato en el código), confirma leyendo el código citado antes de usar `python3 tools/wiki_claims.py stamp --revisado`. Nunca uses `--revisado` sin leer primero el código.

Actualiza `openwiki/.last-update.json`:
```json
{
  "commit": "<git rev-parse HEAD>",
  "date": "<YYYY-MM-DD>",
  "by": "/actualizar-docs"
}
```

## Portal web (`docs-site-lab`)
El portal importa `openwiki/` y `docs/arch/*.html` desde la rama `{{RAMA}}` en cada build. Al hacer merge a `{{RAMA}}`, el workflow `.github/workflows/notify-docs-site.yml` avisa automáticamente al portal para reconstruir el proyecto `{{PROYECTO_ID}}`.

## 6. Entregar
- Propón los cambios en una rama `docs/wiki-<fecha>` para abrir PR hacia `{{RAMA}}`. No hagas push ni abras PR sin que el usuario lo pida.
- Lista las líneas `> **Idea:**` nuevas o cambiadas para que una persona las confirme.
- Resume en pocas líneas: cuántas afirmaciones se revisaron, cuántas resultaron Confirmada / Parcial / Falsa / No verificable / No documentado, qué páginas cambiaron a `estado: en-revision` y el resultado de `wiki_claims.py`.
