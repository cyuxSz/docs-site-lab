# Comprobaciones de no pérdida de la interfaz

La suite pública usa HTML y repositorios de prueba sintéticos. No distribuye HTML autenticado, inventarios de documentos, sesiones, baselines, artefactos de compilación ni fotos que requieran permiso de redistribución.

## Comparación local adicional

Trabaja con dos compilaciones del mismo contenido autorizado. Mantén ambas y cualquier captura autenticada fuera del repositorio, o en `tools/no-perdida/local/` (ignorado). No publiques `dist/`, `.content/`, informes de diferencias ni datos de la sesión.

```sh
node tools/no-perdida.mjs snapshot --dist RUTA_ANTES --base tools/no-perdida/local/base.json
node tools/no-perdida.mjs comparar --dist RUTA_DESPUES --base tools/no-perdida/local/base.json
```

Las capturas renderizadas se pueden añadir con `--vivas RUTA` en ambos comandos (capturas de la versión correspondiente). El archivo `rutas.json` relaciona nombres de HTML y rutas; mantenlo privado. Las excepciones que dependen de contenido no público también son locales: `--ignorar RUTA`. Si se ejecuta el capturador, `--pw` apunta a un helper de sesión autorizado por el operador y configurado para el mismo origen de captura. El capturador no traslada cookies ni inicializa páginas de hardware vacías. Su limpieza de estados volátiles **no** vuelve público el HTML.

La comprobación local de la suite puede activarse con `DOCS_UI_BASE`, `DOCS_UI_DIST`, `DOCS_UI_VIVAS` y `DOCS_UI_IGNORAR`. Solo `DOCS_UI_BASE` es obligatorio para activarla. Si no se proporciona, el detector de pérdidas sigue probado con datos sintéticos.
