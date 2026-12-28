---
okf_version: "0.2"
title: "{{PROYECTO_NOMBRE}}"
type: index
description: "Documentación técnica del proyecto {{PROYECTO_NOMBRE}} ({{PROYECTO_ID}}) en el repositorio {{REPO}}."
estado: sin-auditar
---

# {{PROYECTO_NOMBRE}}

Bienvenido a la wiki técnica de **{{PROYECTO_NOMBRE}}** (`{{PROYECTO_ID}}`), vinculada al repositorio [`{{REPO}}`](https://github.com/{{REPO}}) en la rama `{{RAMA}}`.

> Esta portada forma parte del kit inicial del portal. Ejecuta `/generar-wiki` (o usa `PROMPT-WIKI.md`) en local para analizar el repositorio y poblar las secciones con citas verificables, y luego revisa las páginas pendientes en el panel de auditoría del portal.

## Guías iniciales
> **Idea:** Aquí están las reglas para escribir y revisar esta wiki.

- [Instrucciones de la wiki](INSTRUCTIONS.md): estructura de carpetas, frontmatter, estados de auditoría y reglas de citas verificables.
- [Guía de componentes](COMPONENTES.md): qué puede mostrar el portal y cómo escribirlo.

## Secciones de la wiki
> **Idea:** Cada carpeta responde a una pregunta distinta sobre el proyecto; se enlazan aquí al crearlas.

- `architecture/`: visión general del sistema, componentes principales, interfaces y flujo de datos.
- `packages/`: detalle por paquete, librería o módulo del repositorio.
- `operations/`: cómo compilar, configurar, probar y operar el proyecto en entorno local o hardware.
- `discrepancias/`: diferencias entre el código actual y la documentación previa, más preguntas abiertas para el equipo.
- `importado/`: documentación previa o importada desde otras fuentes conservada en estado `sin-auditar` para su revisión.
