# docs-site-lab · portal de documentación

Sitio que junta la documentación de varios repos en un solo portal con login de GitHub. Producción: **https://docs.vanttec.workers.dev** (Worker de Cloudflare), desplegado desde la rama `main`. **No tiene contenido propio**: en cada build trae `openwiki/` y `docs/arch/` de cada repo listado en [`projects.json`](projects.json) o dado de alta en el registro de proyectos de D1 (`/admin/proyectos/`).

```
projects.json                qué repos se publican (el registro de D1 suma los dados de alta en /admin/proyectos/)
access.config.js             proyectos restringidos (RESTRICTED, isRestricted, canAccess)
worker/index.mjs             Worker de Cloudflare: login, cabeceras, redirecciones y /api/* delante de dist/
wrangler.jsonc               Worker `docs`: assets de dist/, D1 `DB`, R2 `ARCHIVOS`
lib/                         login-core.mjs (login con GitHub), almacen-d1.mjs y almacen-r2.mjs (D1 y R2),
                             roles-core.mjs (roles y administradores), proyectos-core.mjs (registro de proyectos)
                             y el núcleo de las APIs de comentarios, hardware y archivos
migrations/                  esquema de D1: 0001 almacén (comentarios, hardware, archivos), 0002 tokens,
                             0003 roles, 0004 proyectos (registro), 0005 auditoría de páginas, 0006 papelera de proyectos
                             0007 (borra las filas de tokens de alcance completo, que ya no se admiten),
                             0008 (índice de editores globales) y 0009 (búsqueda de hardware)
plantillas/                  plantillas de Electrónica y Mecánica
plantillas/kit/              kit que se copia al repo de un proyecto: PROMPT-WIKI.md y skills de Claude Code
tools/fetch.mjs              paso 1: clona solo openwiki/ y docs/arch/ de cada repo y deja todo en .content/
tools/registro-proyectos.mjs une los proyectos activos de D1 a projects.json
tools/kit-proyecto.mjs       instala el kit en un repo mediante un PR
tools/vanttec-wiki.mjs       comando para crear, actualizar, revisar y ver la wiki de un repo (lógica en tools/wiki/)
tools/importar-notion.mjs    exporta páginas de Notion a Markdown o a un .zip de hardware
src/                         paso 2: sitio Astro estático (páginas ya renderizadas, sin fetch en el navegador)
  pages/index.astro          portada multi-proyecto
  pages/[project]/           resumen, páginas de la wiki, auditoría, grafo y sus JSON (ros.json, paginas.json)
  pages/admin/               panel de administración: roles y registro de proyectos
  pages/guia/                guía «Agregar un proyecto»
  components/RoboticsGraph   grafo con Sigma.js + React (client:visible): filtros, vecindario y panel lateral
  lib/graph.ts               layout ForceAtlas2 calculado en el build, uno por configuración
tools/postbuild.mjs          paso 3: copia los diagramas de Archify a dist/<id>/arch/
                             paso 4: pagefind indexa dist/ para la búsqueda
.github/workflows/           build.yml (CI), deploy-cloudflare.yml (despliegue) y la copia semanal de D1
docs/                        notify-docs-site.cloudflare.yml.example (aviso desde el repo de código),
                             la guía para copiar y restaurar D1 y la de la GitHub App de la wiki
```

## Cómo se actualiza
1. Un repo de código cambia `openwiki/` o `docs/arch/` en su rama.
2. Su workflow `notify-docs-site` llama a `POST repos/cyuxSz/docs-site-lab/actions/workflows/deploy-cloudflare.yml/dispatches` (`workflow_dispatch`) con `ref=main`, `inputs[proyecto]` e `inputs[sha]`; `proyecto` es el id de `projects.json`. Esa vía usa el token `DOCS_SITE_DISPATCH_TOKEN` con permiso Actions: Read and write. `deploy-cloudflare.yml` también acepta un `repository_dispatch` (`docs-actualizados`, con `{ proyecto, sha }`) como vía alternativa; esa requiere Contents: write.
3. `deploy-cloudflare.yml` vuelve a traer y construir solo ese proyecto y despliega el Worker. No hay que tocar este repo.

Un push a `main` (p. ej. al mergear un PR) construye todo y despliega.

Además, cada día a las 09:17 UTC se reconstruye todo y se despliega, para que «Revisar» salga aunque nadie toque la wiki. Sin los secrets de Cloudflare o sin `DOCS_GITHUB_TOKEN`, esa construcción diaria no despliega nada.

Para agregar un proyecto, un administrador lo da de alta en `/admin/proyectos/` (los pasos completos están en `/guia/agregar-proyecto/`), o se suma una entrada a `projects.json`. En los dos casos hay que dar acceso de lectura al token `DOCS_GITHUB_TOKEN`.

El registro de proyectos vive en la tabla `proyectos_registro` de D1 (`migrations/0004_proyectos.sql`):
- Cada proyecto tiene un estado: `borrador` (no se publica) o `activo`. El botón «Publicar» de `/admin/proyectos/` llama a `POST /api/admin/proyectos/publicar`.
- El despliegue exporta los proyectos `activo` a `.registro-d1.json` y `tools/registro-proyectos.mjs` los une a `projects.json`. Una fila con un id reservado se descarta.
- Un proyecto solo de hardware no tiene repositorio en GitHub: solo usa las disciplinas de Electrónica y Mecánica.
- Solo publica un admin, un editor global, un editor de todo el proyecto, alguien de `editoresDocs` de `projects.json` o alguien de `editores_docs` de un proyecto activo del registro (el Worker lo comprueba con `puedePublicar`; un editor de una sola disciplina no publica y los `editores_docs` de un borrador o de un proyecto en la papelera no cuentan). Con D1 caído falla cerrado.
- Los editores que no son admin publican desde `/<id>/auditoria/`: el bloque «Publicar» solo aparece si `GET /api/proyectos/publicar?proyecto=<id>` responde `{ puedePublicar: true }`, y el botón llama a `POST /api/proyectos/publicar` con `{ proyecto }`. Las dos rutas solo admiten la cookie de sesión (un token `vts_` recibe 403), las escrituras exigen JSON y el mismo origen, y quien no puede publicar recibe siempre el mismo 403 («Solo los editores del proyecto pueden publicarlo») exista o no el proyecto, antes de mirar su estado. La consulta GET no mira si el proyecto existe. `POST /api/admin/proyectos/publicar` sigue siendo solo de admins; las dos rutas comparten el despacho y el límite de 10 por minuto y login.
- Sin `DEPLOY_DISPATCH_TOKEN`, «Publicar» responde «Se publicará en el próximo despliegue». Con él, despacha `deploy-cloudflare.yml` con `inputs: { proyecto, origen: "portal", solicitante: <login> }` (`DEPLOY_REPO` y `DEPLOY_REF` son opcionales; por defecto `cyuxSz/docs-site-lab` y `main`). Si GitHub acepta el despacho responde `{ publicado: false, despachado: true, mensaje: "Despliegue solicitado: GitHub Actions lo valida y lo publica en unos minutos" }`: el workflow solo queda en cola. La respuesta trae además `desde` (hora del servidor justo antes de despachar) y `ejecuciones` (la página del workflow en GitHub). Si GitHub falla, 502.
- Cómo terminó: `GET /api/proyectos/publicar?proyecto=<id>&desde=<ISO>` responde `{ estado, hora, ejecuciones }` con `estado` `en-curso`, `termino`, `fallo` o `sin-comprobar` (sin token, sin permiso para leer o con GitHub caído). Pide los mismos permisos que publicar, admite un `desde` de hasta 24 h y tiene su propio límite de 30 por minuto y login. Toma la primera ejecución creada desde el clic, así que dos personas que publiquen en el mismo segundo ven la misma. «Terminó» es que el workflow acabó en verde: sin los secretos de Cloudflare también acaba en verde, pero no despliega.
- Quién ve «Auditoría y publicar» en el menú: `GET /api/proyectos/publicar?proyecto=<id>&editar=1` responde `{ puedeEditar }`, que es `true` para quien puede publicar o edita alguna disciplina de ese proyecto. Editar una disciplina sigue sin permitir publicar.

**Papelera de proyectos.** Desde la web ningún proyecto se borra de verdad: `DELETE /api/admin/proyectos` responde 405. Un proyecto del registro, borrador o activo, se manda a una papelera de la que se puede restaurar (`/api/borrado`, `lib/borrado-core.mjs`, `migrations/0006_borrado.sql`). Los proyectos de `projects.json` no pasan por ella.
- Un administrador abre la solicitud y cuenta como la primera aprobación. Hacen falta 3 aprobaciones de personas distintas, entre administradores y editores de todo el proyecto (un editor de una sola disciplina no cuenta). La solicitud caduca a los 7 días y solo hay una abierta por proyecto.
- Quien abre o aprueba teclea el identificador exacto del proyecto y el servidor lo comprueba. Si alguien pierde su rol, su aprobación deja de contar.
- El propietario (`PROPIETARIO_PORTAL`) no necesita a nadie más, pero también teclea el identificador.
- En la papelera el proyecto queda como `borrador`: no se publica, no se edita ni se activa (`PATCH` responde 409) y `/api/hardware` responde 404. Conserva sus editores, su auditoría y su contenido de hardware, y su id sigue ocupado. Si estaba activo, sus páginas salen de la web en el próximo despliegue.
- Cualquier administrador lo restaura; vuelve como `borrador`.
- En `/admin/proyectos/` cada proyecto del registro tiene «Mandar a la papelera» (tres pasos: aviso, identificador tecleado y botón final), la tarjeta muestra cómo va la solicitud y la sección «Papelera» tiene «Restaurar». Los editores no entran a `/admin`: aprueban en `/borrado/?proyecto=<id>`, y `/<id>/auditoria/` les avisa con un enlace cuando hay una solicitud abierta. Para un borrador, el enlace está en la línea de la solicitud de su tarjeta.
- `/api/borrado` solo acepta la cookie de sesión: con un token (`Authorization: Bearer`) responde 403.

Para dejar listo el repo de un proyecto de software:
- `node tools/kit-proyecto.mjs <owner/repo> --id <id>` copia `plantillas/kit/` al repo (`PROMPT-WIKI.md` y las skills `generar-wiki` y `actualizar-docs`) y abre un PR desde la rama `docs/kit-portal`. Necesita `gh` autenticado en tu equipo (`gh auth status`); no acepta tokens. Opciones: `--nombre`, `--rama`, `--ros`, `--seco`, `--forzar` y `--dir`.
- `node tools/importar-notion.mjs --pagina <id|url> --salida openwiki/importado` exporta Notion a Markdown. Con `--db <id|url> --zip <archivo>.zip` genera un paquete para el importador de hardware. De una base salen las propiedades de cada página en una tabla y la base en un `.csv`, con sus primeras 500 filas como máximo (avisa si tiene más). También descarga los PDF y demás archivos que admite el portal, y al final lista los que falten (`--sin-archivos` los deja en Notion). El token va en `NOTION_TOKEN`, solo en el entorno: nunca como argumento.
- Sin terminal: en Electrónica o Mecánica, «Importar» acepta el `.zip` que exporta Notion («Markdown y CSV»). Enseña qué páginas entran y qué se omite antes de guardar, sube los adjuntos que enlazan las páginas y pone las propiedades en una tabla. Las fórmulas no se dibujan: se avisa.

**Estado de auditoría.** Una página de la wiki puede llevar `estado` en su frontmatter: `sin-auditar`, `en-revision` (sin tilde) o `auditada`. Ejemplo: `estado: sin-auditar`. Un valor inválido da un aviso en el build y la página sale sin insignia. Ningún agente pone `auditada`: la marca un editor. `/<id>/auditoria/` lista las páginas con su estado.

**Proponer cambios a la wiki.** En el menú «⋯» de una página, «Proponer cambio» abre su Markdown original en el editor visual. Al enviar, el Worker crea una rama `portal/wiki-…`, un commit con ese único archivo y un PR; una persona lo revisa y lo fusiona (`/api/wiki`, `lib/wiki-core.mjs`).
- Necesita una GitHub App (`docs/github-app-wiki.md`). Sin ella no sale el botón y `/admin/` dice qué falta. El token de la App se pide en cada petición para un solo repo y no se guarda.
- Proponen los editores de la documentación: `editoresDocs`, editor de todo el proyecto, editor global y administradores. El repo y la rama salen del registro de proyectos.
- Solo cambia archivos `.md` que ya existen en `openwiki/`: no crea, renombra ni borra páginas. Máximo 200 KB por página, 5 envíos por minuto y 20 propuestas al día por persona.
- Lo que no se toca queda byte por byte (`src/lib/conservar-md.ts`). Si el editor visual no sabe representar una página, se edita como texto.
- Antes de enviar se revisan el encabezado, los enlaces entre páginas y las citas (`tools/validar-wiki.mjs`, con las mismas reglas que `wiki_claims.py`). Lo que ya estaba mal en la página solo avisa, aunque la revisión del repositorio (`wiki_claims.py check`) sigue fallando hasta que se corrija.
- Si la página cambió en GitHub, responde 409 y se comparan las dos versiones. Repetir el mismo envío no crea otro PR.

**«Revisar» cuando cambia el código.** El build compara cada cita de `openwiki/.claims/claims.json` con las líneas de hoy (`tools/revision-citas.mjs`). La página dice «Revisar: 2 citas cambiaron» y cuáles, y sale en `/<id>/auditoria/`. Sin `claims.json` o sin acceso al repo dice que no se pudo comprobar.

**Bloques de la wiki.** Cada `##` de una página es un bloque cerrado. Bajo el título, el autor escribe su idea en una frase, `> **Idea:** …`, que se lee sin abrirlo (en GitHub se ve como una cita). Si el bloque termina con una lista o un párrafo de solo citas al código, van en «Ver evidencia». El build avisa de los bloques sin idea y no falla. El formato completo está en `plantillas/kit/openwiki/INSTRUCTIONS.md`.

**Buscador.** Pagefind busca en la wiki; `GET /api/hardware?buscar=<texto>` busca en Electrónica y Mecánica (D1), solo en los proyectos que la persona puede leer, con un tope de páginas revisadas, de 8 resultados y de 30 búsquedas por minuto y login (`lib/buscar-hardware.mjs`). Las dos búsquedas se cuentan juntas, y «sin resultados» solo sale si ninguna encontró nada. Si Electrónica y Mecánica no tienen nada, se sugieren hasta tres títulos que se escriben casi igual en cada lado: los suyos los manda la API en `parecidas` y los de la wiki salen de `titulos`, en `/pagefind/codigos.json`. Se admite un error en palabras de 4 a 7 letras y dos en las más largas (`src/lib/parecidos.ts`).

Con un solo código (`/pose`, `0x1F`, `uuv_control`, `INA219`), «Coincidencias exactas» enlaza a la sección que lo nombra. Los de la wiki salen de `dist/pagefind/codigos.json`, que escribe el build; los de Electrónica y Mecánica, de esa misma consulta a la API (`src/lib/codigos-hardware.ts`), así que siguen sus permisos y sus topes. Sin conexión se buscan en la descarga del dispositivo.

Los comentarios de tipo `revision` los crean y los resuelven solo los editores; cualquiera con acceso responde.

## Comando `vanttec-wiki`
Prepara la wiki de un proyecto desde la carpeta de su clon. En el portal, una vez: `npm ci` y `npm link`. Después, dentro del proyecto:

```bash
vanttec-wiki              # menú
vanttec-wiki crear        # copia el kit, abre Claude Code o Codex y revisa el resultado
vanttec-wiki actualizar   # pone la wiki al día con el código
vanttec-wiki revisar      # informe de citas, frontmatter, enlaces e ideas; código 1 si hay errores
vanttec-wiki ver          # muestra la wiki en local, con los cambios sin commit
```

Sin `npm link` también funciona `node <portal>/tools/vanttec-wiki.mjs`. `revisar` necesita Python 3 para comprobar las citas. `crear` y `actualizar` no hacen commit por su cuenta. Si la wiki está escrita y la revisión no tiene errores, ofrecen abrir un PR: si aceptas, crean una rama, hacen commit y la suben. Ese PR solo lleva `openwiki/` y archivos del kit y necesita `gh` con sesión. No lo ofrecen si entrarían cambios ajenos a la wiki, y explican por qué.

## Acceso
Todo pasa por el login del Worker (`lib/login-core.mjs`); los contenidos nunca se sirven sin sesión. Entra quien está en `ALLOWED_USERS` o pertenece a la org `ALLOWED_ORG`.

1. Crea una OAuth App de GitHub con callback `https://docs.vanttec.workers.dev/auth/callback` (en local, `http://localhost:8787/auth/callback`).
2. Guarda `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `ALLOWED_ORG` y `ALLOWED_USERS` como **Secrets** del Worker (`npx wrangler secret put <NOMBRE> --name docs`), no como Variables: `wrangler deploy` borra las Variables que no están en `wrangler.jsonc`.
3. **Abrir el acceso a la org:** `npx wrangler secret put ALLOWED_ORG --name docs` (valor: la org, p. ej. `vanttec`). Si la org restringe apps de terceros, solo se ven los miembros con membresía pública; el aviso de «Sin acceso» explica cómo cambiarla, o la org aprueba la OAuth App.
4. **Cerrar el acceso a la org:** `npx wrangler secret delete ALLOWED_ORG --name docs`. Quedan solo los logins de `ALLOWED_USERS`.
   Las sesiones ya iniciadas siguen valiendo hasta que caduca su cookie firmada (7 días), porque `comprobarAcceso` solo se comprueba en el login. Para cortarlas ya, rota `SESSION_SECRET` con un valor aleatorio nuevo: `npx wrangler secret put SESSION_SECRET --name docs`. Esto cierra todas las sesiones de navegador (las cookies); los de `ALLOWED_USERS` vuelven a entrar con login. No afecta a los tokens de subida: ver «Tokens de subida».

**Administradores y editores.** Los administradores salen del secret `ADMIN_USERS` (logins separados por coma) o del rol «Administrador general» en la tabla `roles` de D1 (`migrations/0003_roles.sql`). Solo ellos entran a `/admin/`, donde asignan el rol «Editor de proyecto», por proyecto o por disciplina, a un usuario de GitHub. Los `editoresDocs` y los `editores` de `projects.json` siguen valiendo.

**Enlace «Administración».** Con la cookie de sesión, `GET /auth/me` responde `{ login, admin }`: `admin` es `true` solo si el login es administrador (`ADMIN_USERS` o rol de D1, sin distinguir mayúsculas) y `false` en cualquier otro caso, también si no se pueden leer los roles. Con un Bearer `vts_` la respuesta no cambia (`{ login }`, sin `admin` y sin consultar roles). La cabecera del portal usa ese campo para mostrar el enlace «Administración» (a `/admin/`) solo a los admins; en pantallas estrechas se ve solo su icono. Es un atajo visual: `/admin*` y `/api/admin*` siguen exigiendo admin en el Worker. Si la base no responde y no se puede saber si la sesión se cerró, contesta 503: ni confirma la cuenta ni la saca.

**Editor global.** En `/admin/` también se puede dar el rol «Editor global (todo el portal)» (`POST /api/admin/roles` con `{ login, rol: "editor-global" }`, sin proyecto ni disciplina). Se guarda en `roles` como `rol='editor'` con `proyecto=''` y `disciplina=''` (`migrations/0008_editor_global.sql` añade un índice para esas filas). Un editor global vale como editor en cualquier proyecto y disciplina: edita hardware y su estado de auditoría, archivos y comentarios de revisión, abre y aprueba envíos a la papelera (su aprobación deja de contar si pierde el rol) y puede publicar. No es admin: no entra a `/admin*` ni a `/api/admin*`, y no recibe tokens de subida si no es editor de alguna disciplina. La migración 0008 hay que aplicarla en remoto (`npx wrangler d1 migrations apply docs-site --remote`); el despliegue también la aplica.

`ALLOWED_USERS` son logins de GitHub separados por coma (sin distinguir mayúsculas). La org `vanttec` aprobó la OAuth App el 26 de noviembre de 2026, así que ya se puede configurar `ALLOWED_ORG`. Pon en `ALLOWED_ORG` solo una org que tenga la OAuth App aprobada: si la org la restringe, GitHub puede contestar 404 a un miembro con membresía privada, y el callback lo tomaría como «no es miembro» y borraría sus tokens.

## Cloudflare: Worker, secrets y bindings
El Worker `docs` (`worker/index.mjs`, `wrangler.jsonc`) sirve los assets de `dist/` con `run_worker_first`: primero el login, luego los archivos o `/api/*`.

| Binding | Qué es |
|---|---|
| `DB` | D1 `docs-site`: comentarios, páginas de hardware y metadatos de archivos (`migrations/0001_almacen.sql`, adaptador `lib/almacen-d1.mjs`), tokens de subida (`migrations/0002_tokens.sql`, `lib/dispositivos-core.mjs`), roles (`migrations/0003_roles.sql`), registro de proyectos (`migrations/0004_proyectos.sql`) y estado de auditoría de páginas (`migrations/0005_auditoria.sql`) |
| `ARCHIVOS` | R2 `docs-hardware`, privado: archivos de hardware (`lib/almacen-r2.mjs`) |
| `ASSETS` | Static assets de `dist/` |

**Secrets del Worker** (en Cloudflare con `npx wrangler secret put <NOMBRE> --name docs`; en local, en `.dev.vars`, que no se sube a git):

| Secret | Para qué |
|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | OAuth App de GitHub |
| `SESSION_SECRET` | 32+ caracteres aleatorios para firmar la cookie `docs_session` |
| `ALLOWED_ORG` | Org cuyos miembros pueden entrar (opcional; ver «Acceso») |
| `ALLOWED_USERS` | Logins con acceso, separados por coma |
| `ADMIN_USERS` | Administradores del portal, logins separados por coma (opcional; ver «Acceso») |
| `PROPIETARIO_PORTAL` | Opcional. Un solo login: el propietario del portal, que manda un proyecto a la papelera sin esperar aprobaciones. No da permisos de administración (tiene que estar además en `ADMIN_USERS` o tener el rol de administrador). Vacío o con un valor que no sea un único login, nadie es propietario |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | Opcionales. GitHub App de «Proponer cambio» (`docs/github-app-wiki.md`). Sin las dos, la función queda apagada |
| `GITHUB_API_TOKEN` | Opcional. Solo autentica la consulta `GET https://api.github.com/users/<login>` al buscar un usuario en `/admin/` y da más cuota |
| `DEPLOY_DISPATCH_TOKEN` | Opcional. Lo usa «Publicar» para lanzar `deploy-cloudflare.yml`; necesita permiso Actions: Read and write. Sin él, la publicación espera al próximo despliegue |

**Secrets de GitHub Actions** (*Settings → Secrets and variables → Actions*, los usa `deploy-cloudflare.yml`):

| Secret | Para qué |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Permisos Workers Scripts, D1 y R2 de la cuenta; caduca, renovarlo antes de que venza |
| `CLOUDFLARE_ACCOUNT_ID` | Cuenta de Cloudflare |
| `DOCS_GITHUB_TOKEN` | Token *fine-grained* de solo lectura (Contents: Read) sobre los repos privados de `projects.json`; también lo usa `build.yml` en push a `main` |

La base D1 ya existe (se creó con `npx wrangler d1 create docs-site`) y su `database_id` está en `d1_databases` de `wrangler.jsonc` (no es un secreto). El workflow aplica las migraciones (`d1 migrations apply docs-site --remote`) después de un build correcto y justo antes de cada deploy. Para probar en local, `npm run cf:dev` con `.dev.vars` (ver «CI y probar en local»). En local, antes de `wrangler dev`: `npx wrangler d1 migrations apply docs-site --local`.

La migración `0009_indice_hardware.sql` guarda en `indice_hardware` el texto, los códigos, los enlaces y las piezas de cada página de Electrónica y Mecánica. La búsqueda, «Mencionada en» y el tablero revisan todas las páginas visibles. Cada consulta prepara una tanda de las que faltan y devuelve `parcial: true` mientras queden pendientes. Sin la migración se mantiene la lectura anterior de hasta 200 páginas.

**Tokens de subida** (para clientes que no son un navegador, como la CLI de dibujo). La tabla `tokens` (`migrations/0002_tokens.sql`) solo guarda el SHA-256 del token. El token (`vts_…`, `tipo='subida'`, `alcance='subida'`) sirve para subir adjuntos de hardware, leer hardware y guardar diagramas, y para nada más. No hay otra credencial de Bearer: cualquier otro valor responde 401.

- **Crear un token de subida.** En `/auth/dispositivos`, la sección «Tokens de subida» sale a los editores de hardware y también a quien ya no es editor pero conserva tokens de subida vivos (no caducados); quien ya no es editor ve solo la lista con «Revocar», sin el formulario. Quien no ve la sección encuentra un párrafo que dice que los tokens de subida son para los editores de hardware. Los editores escriben un nombre y pulsan «Crear token». El formulario envía `POST /auth/dispositivos/token` (solo con la cookie de sesión, `Origin` propio, cuerpo `application/x-www-form-urlencoded` de 1024 bytes como mucho y un anti-CSRF propio, distinto del de «Revocar»). El token se muestra una sola vez, en la página de respuesta: hay que copiarlo en ese momento, porque en D1 solo queda su SHA-256. Recargar esa página no crea otro (responde 409). Hace falta ser editor de alguna disciplina de un proyecto al que se tiene acceso y haber iniciado sesión hace 10 minutos como mucho: la sesión lleva `iat` (el instante, en ms, en que `/auth/callback` confirmó el acceso) y con una sesión más antigua, o sin `iat`, la página ofrece iniciar sesión de nuevo. Por eso la sesión viva de quien perdió el acceso no sirve para sacar tokens nuevos. El resto del portal no mira `iat`: esa sesión sigue valiendo hasta que caduca (7 días), como se explica en «Acceso». Cada persona puede tener 5 tokens de subida vivos: con 5 hay que revocar uno para crear otro. No hay ruta de API para crearlos ni listarlos.
- El token va en `Authorization: Bearer <token>`, dura 30 días sin renovación y se consulta en D1 en cada petición, así que borrar su fila lo revoca al momento. Con Bearer los errores son JSON (401, nunca una redirección al login), las escrituras no exigen `Origin` (si viene, tiene que ser el propio) y no hay CORS. Un Bearer desconocido, caducado, revocado o mal formado responde 401 (`Token inválido`, con `WWW-Authenticate: Bearer`); sin binding `DB` o con D1 caído, 503 `Tokens no disponibles`.
- Una petición lleva una sola credencial: con la cookie `docs_session` y un Bearer a la vez responde 400.
- Con el token solo se puede pedir esto (las claves de la query tienen que ser exactamente las de un grupo, una vez cada una):

  | Método | Ruta | Claves de la query |
  |---|---|---|
  | GET | `/auth/me` | cualquiera |
  | POST | `/auth/app/revocar` | cualquiera (no se lee) |
  | GET | `/api/archivos` | `capacidades` · `lista, proyecto` · `lista, proyecto, disciplina` · `proyecto, id` |
  | POST | `/api/archivos` | `proyecto, disciplina, id, nombre` |
  | GET | `/api/hardware` | `proyecto, disciplina` · `proyecto, disciplina, pagina` |
  | POST | `/api/hardware` | ninguna; el cuerpo tiene que ser la acción `diagrama` con sus ocho campos exactos |

  Todo lo demás responde 403 con JSON `{ "error": …, "codigo": "alcance" }`: el resto de rutas y métodos, las páginas del portal, los comentarios, `/admin` y `/api/admin` (ningún Bearer entra en la administración, aunque sea de un administrador), las rutas de navegador (`/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/signed-out` y `/auth/dispositivos*`) y una query con claves de más, de menos o repetidas. Una ruta nueva queda cerrada hasta que se añada a la lista (`lib/alcance-subida.mjs`). El `codigo` distingue este 403 del 403 por permisos, que no lo lleva. Dentro de la lista mandan los permisos del login: solo sube quien es editor de la disciplina, y solo lee los proyectos a los que tiene acceso. Si el `tipo` o el `alcance` de la fila no son exactamente `subida`, o no cuadran con el prefijo del token, la respuesta es el 401 de un token inválido.
- `POST /auth/app/revocar` (solo Bearer) borra el token de la propia petición y responde `{ "ok": true }` (también si el token ya estaba revocado), o 503 si no pudo identificar el token de la petición; no lee cuerpo ni query, así que un token no puede revocar otro. Sin Bearer, también con una cookie válida, responde 401 JSON `Token requerido`. `/auth/logout` no revoca un token: es una ruta de navegador.
- `/auth/dispositivos` (solo con la cookie de sesión) es la página donde cada persona ve sus tokens de subida y los revoca. La pinta el Worker, sin JavaScript: cada fila es un formulario que envía `POST /auth/dispositivos/revocar` con el `id` público y un token anti-CSRF ligado a la sesión (HMAC de la cookie con `SESSION_SECRET`); exige `Origin` propio y responde 303 de vuelta a la página.
- Cuando alguien intenta entrar y GitHub confirma que ya no tiene acceso, `/auth/callback` borra todos sus tokens antes de responder el 403. Se borran solo cuando GitHub contesta que no es miembro (membresía 404 o no activa, y miembro público 404). Además hace falta el binding `DB` y que D1 no falle: si falta `DB` o D1 falla, no se borra nada y el callback no avisa (responde el mismo 403). No se borra nada con un 403 de GitHub (una restricción de la OAuth App puede darlo), con un error o límite de tasa, ni cuando falta `ALLOWED_ORG`. Por ejemplo, sin `ALLOWED_ORG`, quien se quita de `ALLOWED_USERS` conserva sus tokens. Con `ALLOWED_ORG`, quien se quita de `ALLOWED_USERS` y GitHub confirma que no es miembro de la org sí los pierde. En todos los casos en que no se borra nada, la revocación es a mano con el comando de abajo. Quien pierde el acceso y no vuelve a intentar entrar conserva su token hasta que caduque; para revocarlo a mano (login en minúsculas):

  ```bash
  npx wrangler d1 execute docs-site --remote --command "DELETE FROM tokens WHERE lower(login) = 'login-en-minusculas'"
  ```

  Ojo: si una restricción de la OAuth App hace que GitHub responda 404 a un miembro con membresía privada, el callback sí borra sus tokens (ver «Acceso»).

- Rotar `SESSION_SECRET` no invalida los tokens de subida: solo cierra las sesiones de navegador.

El Markdown de hardware se renderiza en el navegador con marked + DOMPurify (carga diferida, solo en Electrónica y Mecánica); el servidor devuelve el Markdown tal cual.

## Electrónica y Mecánica (hardware)
Cada proyecto puede documentar disciplinas de hardware con contenido guardado solo en la web (no en el GitHub del proyecto). Se activan con la clave opcional `disciplinas` de `projects.json`: `"disciplinas": { "electronica": { "plantilla": "electronica", "editores": ["login"] } }`. `plantilla` es un archivo de `plantillas/` y `editores` son los únicos logins que pueden escribir; todos los que ven el proyecto leen. No se usa `secciones` (es del grafo).

- **Páginas** (`/api/hardware/`): Markdown con versiones, revisiones y papelera, guardado en D1 (binding `DB`).
- **Sección del tablero**: los editores la eligen en «Nueva página» o en cada página, y se guarda en el índice de la disciplina (acción `seccion`). Las secciones de cada área están en `src/lib/secciones-hardware.ts`; sin elegir, las páginas de plantilla van a la suya y el resto, a «Otras páginas».
- **Auditoría**: la acción `auditoria` de `/api/hardware` (`{ proyecto, disciplina, accion: "auditoria", pagina, estado, version }`) la usan solo los editores de la disciplina. `version` es la que se leyó: si alguien guardó otra después, responde 409 y no cambia el estado. En la web es el selector «Estado de auditoría» del menú «Más» de cada página. El estado se guarda en la tabla `auditoria_paginas` (`migrations/0005_auditoria.sql`).
- **Archivos** (`/api/archivos/`): se suben directo al Worker (`POST /api/archivos/`, binario) y se guardan en el bucket R2 privado `ARCHIVOS` (`docs-hardware`); sus metadatos van en D1. Sin el binding `ARCHIVOS` responde 503. Se sirven siempre por el portal, con sesión; el bucket no tiene acceso público.
- **Archivos sin usar**: antes de listar o borrar se mira D1 y `dist/archivos-software.json`, que el build escribe con los archivos que nombra la wiki. Si falta, está incompleta (algún proyecto no se pudo leer) o es anterior a la última publicación pedida en el portal, no se borra nada.
- **Interfaz**: cada disciplina configurada añade una pestaña (`/<proyecto>/electronica/?p=<pagina>`). Los editores ven Editar, Nueva página, Subir/Bajar, Borrar, Historial y Adjuntar; el resto solo lee.
- **PDF y BOM (D1a)**: ```` ```pdf ```` (`archivo: <uuid>`, `titulo:` opcional) muestra el PDF en un `<iframe>` del mismo origen (solo `/api/archivos` de tipo PDF responde con `frame-ancestors 'self'` y `X-Frame-Options: SAMEORIGIN`) y siempre deja el enlace "Abrir PDF". ```` ```bom ```` lleva un CSV en línea (referencia, descripcion y cantidad; opcionales costo_unitario, proveedor y enlace; las demás columnas se conservan y se muestran, y se aceptan los nombres que exporta KiCad; si falta algún costo el total dice que está incompleto; máximo 500 filas, 100 columnas y 20 000 celdas por lista, y 40 000 celdas dibujadas entre todas las de la página: la que no cabe se queda a la vista como código) y se ve como tabla con totales y "Exportar CSV" (celdas neutralizadas contra inyección de fórmulas). El editor los inserta con "Insertar PDF" e "Insertar BOM". En la lista de materiales, una columna «Precio» cuenta como costo por unidad si todas sus celdas son importes, y la coma decimal vale (`1,50`); `1,500` se rechaza porque también puede ser mil quinientos.
- **Diagramas**: un bloque ```` ```diagrama ```` (`editor: excalidraw|drawio`, `fuente: <uuid>`, `svg: <uuid>`, `titulo:` opcional) muestra un SVG editable; los editores lo crean con "Insertar diagrama" y lo editan desde la lectura (Excalidraw 0.18.0, cargado solo al editar y con sus fuentes en `dist/excalidraw/fonts/`; diagrams.net en un iframe de `embed.diagrams.net`). Cada guardado sube dos archivos nuevos (fuente y SVG). La CSP `<meta>` añade solo `frame-src 'self' https://embed.diagrams.net` (el `'self'` es para el visor de PDF, ver abajo): las cabeceras CSP globales (las del Worker) no deben definir directivas de carga.
- **Editor**: vista previa en vivo (lado a lado en escritorio, por pestañas en móvil), Ctrl/Cmd+S para guardar sin salir, aviso de cambios sin guardar y papelera con interfaz (botón Papelera, solo editores) para restaurar páginas borradas.
- **Probar en un navegador**: `npm run build` y `npm run cf:dev` (ver «CI y probar en local»); D1 y R2 locales viven en `.wrangler/state`.

## Biblioteca de integrados
`tools/integrados.py` genera una biblioteca de diagrams.net y un SVG de vista previa por integrado desde una tabla de pines. Solo usa la biblioteca estándar de Python 3.10 o superior; corre en local o en CI (no en el Worker).

```
python tools/integrados.py --entrada tools/ejemplos/ne555.csv --salida salida/
```

- **Entrada**: un CSV o un `.kicad_sym` de KiCad (la extensión decide el formato). Ejemplos: `tools/ejemplos/ne555.csv` y `tools/ejemplos/ne555.kicad_sym`.
- **CSV**: UTF-8, separado por comas o por «punto y coma» (el que exporta Excel en español; se decide con la cabecera), con cabecera. Columnas obligatorias `integrado`, `pin`, `nombre` y `lado`; opcional `tipo` (entrada, salida, bidireccional, alimentacion, pasivo, sin_conexion). El lado es izquierda, derecha, arriba o abajo. Un archivo puede traer varios integrados.
- **`.kicad_sym`**: un integrado por símbolo; el lado sale del ángulo de cada pin y el dibujo del símbolo se ignora (siempre se pinta una caja).
- **Salida**: `<base>.xml` (la biblioteca) y `<slug>.svg` por integrado. Es determinista; para cambiar un pin se edita la tabla y se regenera sobre la misma carpeta: los archivos que ya existan se reemplazan (si cambia alguno, `aviso:` en stderr). No se versiona.
- **Abrirla**: en diagrams.net, «Archivo › Abrir biblioteca» y elegir el `.xml`. Cada integrado trae un punto de conexión por pin.
- Entrada inválida: sale con código 1 y `error: <archivo>:<línea>: …` sin escribir nada. `--ayuda` lista las opciones.

## Rutas
| Ruta | Qué es |
|---|---|
| `/<id>/` | Resumen del proyecto: estadísticas, configuraciones, paquetes y diagramas |
| `/<id>/<ruta>/` | Una página de la wiki (`openwiki/<ruta>.md`; `index.md` → carpeta) |
| `/<id>/grafo/?config=<id>&node=<id>` | Grafo; los parámetros se pueden compartir |
| `/<id>/arch/<archivo>.html` | Diagrama de Archify |
| `/<id>/auditoria/` | Estado de auditoría de las páginas del proyecto |
| `/admin/` | Administración: roles y editores (solo administradores) |
| `/admin/proyectos/` | Registro de proyectos, botón «Publicar» y papelera (solo administradores) |
| `/borrado/` | Solicitud de borrado de un proyecto: quien puede aprobarla la ve y la aprueba en `/borrado/?proyecto=<id>` |
| `/guia/agregar-proyecto/` | Guía para agregar un proyecto |
| `/guia/instalar-app/` | Guía para instalar el portal como app |

Los enlaces viejos `/<id>/#/p/<ruta>.md` se redirigen en el navegador; `/<id>/wiki/` y `/<id>/content/*` los redirige el Worker.

## Mini tutoriales
Además de las rutas por rol (`openwiki/rutas.md`, cuyo formato no cambia: es retrocompatible), cada archivo `openwiki/rutas/<slug>.md` es un mini tutorial que el portal muestra en `/<id>/rutas/<slug>/` y lista en `/<id>/rutas/`. El progreso se guarda solo en el navegador.

```markdown
---
type: tutorial
title: Probar un motor desde la Jetson
description: Del launch al motor girando, paso a paso.
disciplina: electronica   # obligatoria: software | electronica | mecanica
rol: electronica          # opcional: id de un "## Rol" de rutas.md
---
# Probar un motor desde la Jetson

## Paso: Ubica el banco de pruebas
Objetivo: saber qué Arduino controla cada motor.
Enlace: [Hardware](../operations/hardware.md#probar-motores)
Hecho cuando: identificas el pin de cada uno de los 6 motores.
```

`Enlace:` admite uno por paso: una página de la wiki (ruta relativa a un `.md` de `openwiki/`, con `#ancla` opcional), `grafo:?node=<id>&config=<id>&seccion=<id>` (solo esos parámetros) o `hardware:<disciplina>/<slug>` (disciplina de `projects.json`, slug `[a-z0-9-]`; sin `/<slug>` abre el área). Cualquier otro enlace, y los pasos sin `Objetivo:`, `Enlace:` o `Hecho cuando:`, se ignoran con un aviso en el build. Un tutorial sin pasos válidos o sin disciplina válida no sale en la lista ni como checklist, pero su archivo se sigue publicando como página normal de la wiki. El nombre de archivo no puede ser `index` ni llevar `:`.

El portal añade a los proyectos con Electrónica o Mecánica el tutorial `plantillas/tutoriales/editar-paginas.md` (`/<id>/rutas/editar-paginas/`; si tiene las dos áreas, el de Mecánica va en `/<id>/rutas/editar-paginas-mecanica/`), en el mismo formato; `{area}` y `{pagina}` se rellenan en el build. Si la wiki trae un archivo con ese nombre, gana el de la wiki.

## Proyectos restringidos
`access.config.js` es la única fuente de verdad (`RESTRICTED`, `isRestricted`, `canAccess`); lo importan el login (`lib/login-core.mjs`), las APIs y el build. Hoy no hay proyectos restringidos: `RESTRICTED = {}`. Para restringir uno, se añade `{ "<id>": ["<login>"] }` (id de `projects.json`, logins de GitHub sin distinguir mayúsculas). Los demás miembros reciben un 403 "Este proyecto es privado", su contenido no entra al índice de Pagefind y su tarjeta en la portada solo muestra nombre e insignia. **Ojo:** esto solo protege el portal; si el repo fuente es público o tiene su propio despliegue, hay que protegerlo aparte.

Limitación aceptada: el usuario autorizado pierde la búsqueda dentro de un proyecto restringido (el índice de Pagefind es público para todos los miembros).

## Grafo
Si el repo tiene `openwiki/.graph/ros.json` (lo genera `tools/ros_graph.py` en el repo de código), el grafo muestra nodos, topics, servicios y hardware. Sin él, muestra cómo se enlazan las páginas de la wiki. En los dos casos hay una tabla con los mismos datos para lectores de pantalla y para la búsqueda.

## Avisos en la portada
- **Sin documentación aún:** la rama de `projects.json` no tiene `openwiki/` ni `docs/arch/`; si hay ramas `docs/*` sin mergear, las nombra.
- **No se pudo construir:** muestra el motivo (rama inexistente, repo privado sin token…). El token nunca aparece en el mensaje.
- **Token:** si `DOCS_GITHUB_TOKEN` caduca en 14 días o menos, o ya no es válido, sale un aviso arriba.

## App (PWA offline)
El portal se puede instalar como app desde el navegador. Los pasos para cada sistema están en `/guia/instalar-app/`.
- **Qué es**: el mismo portal como PWA, con manifest, iconos y un service worker en `public/sw.js`.
- **Instalación**: Edge y Chrome en escritorio, Chrome en Android y Safari en iOS. Firefox de escritorio no la instala.
- **Sin conexión hoy**: se ven las páginas que ya abriste con red. Lo demás avisa en `/sin-conexion/`.
- **Descarga completa**: en `/leer-sin-conexion/` se descarga la documentación para leerla sin red. El tamaño depende del contenido del build.
- **Fotos sin conexión**: con la casilla «Incluir fotos» (apagada al abrir) se guardan también las fotos PNG, JPG y WebP que usan las páginas de Electrónica y Mecánica, en la misma caché que el texto. La página dice antes cuánto ocupan y después cuáles faltan. SVG, PDF y modelos 3D siguen necesitando red.
- **Manifest e iconos**: son públicos y los sirve el Worker sin pasar por el login.
- **Chip**: sin red, la página muestra el chip «Sin conexión».
- **Caché**: el service worker versiona sus cachés con `VERSION`. Súbela en `public/sw.js` cuando cambie lo que guarda.
- **Pruebas**: `npm test` revisa las fuentes. Los pasos de instalación se comprueban a mano en un navegador.
- **Desinstalar**: desde la ventana de la app en escritorio, o con el icono en Android e iOS.
- **Reloj**: los plazos de las copias usan el reloj del dispositivo; si va atrasado, siguen disponibles más tiempo del previsto.

## CI y probar en local
Con Node 26, ejecuta `npm run probar` para abrir el portal con datos inventados y cambiar entre Administrador y Solo lectura desde los enlaces de la terminal. El comando instala las dependencias si falta Wrangler y rehace `.content/` y `dist/`. Pulsa Ctrl+C para cerrar el portal y borrar los datos temporales.

`.github/workflows/build.yml` corre `npm test`, la comprobación de sintaxis y el build (`DOCS_STRICT=1`) en cada PR y en push a `main`. `DOCS_GITHUB_TOKEN` se pasa solo en push a `main`; en un PR los repos privados solo avisan.

Los registros de Actions de este repo son públicos: ahí el build no escribe rutas de páginas, errores de git ni proyectos que solo están en D1, y dice cuántos avisos no detalló. El despliegue tampoco: Wrangler solo escribe avisos y errores. Para verlos, construye en local.

```bash
npm ci
cp .dev.vars.example .dev.vars    # rellena los valores; .dev.vars no se sube a git
npm run build                     # o, con repos ya clonados: DOCS_LOCAL_REPOS="uuv=../uuv-lab" npm run build
npx wrangler d1 migrations apply docs-site --local   # crea las tablas de D1 local (una vez; datos en .wrangler/state)
npm run cf:dev                    # o `npx wrangler dev`: http://localhost:8787
npm test
```
`npm run test:navegador` recorre el portal con el teclado en el Chrome instalado (`CHROME_PATH` si no lo encuentra), en escritorio y a 390 px. Usa una wiki inventada y una carpeta temporal: no lee `.dev.vars` ni toca `.wrangler/`, pero rehace `.content/` y `dist/`, así que después vuelve a correr `npm run build`. La CI lo corre en cada PR.

El login sí corre en local (es el del Worker); la OAuth App necesita el callback `http://localhost:8787/auth/callback`. Los builds que hacen `git fetch` pueden usar `DOCS_LOCAL_REPOS="<id>=<ruta>,..."` para tomar repos ya clonados. D1 y R2 son locales en `wrangler dev`.

## Copias de seguridad
Cada domingo, y a mano desde la pestaña *Actions*, un workflow guarda una copia comprimida y verificada de la base en un bucket R2 privado, distinto del de archivos. Hay que crear ese bucket una vez; sin él, o sin los secrets de Cloudflare, el workflow falla. Cómo prepararlo, comprobar una copia y restaurarla está explicado en [`docs/`](docs/). Después copia los archivos de R2 que falten.

**Aviso si algo se detiene.** `/admin/` enseña de cuándo son la última publicación (la fecha del build que se está viendo) y las últimas copias de la base y de los archivos (las apunta el workflow en las claves `mantenimiento:*` de D1; se leen con `GET /api/admin/roles?estado=1`). Si pasan más de 3 días sin publicar o más de 10 sin copia, la portada también lo avisa, solo a los administradores. Qué cuentas y secretos pasar al equipo siguiente está en [`docs/relevo.md`](docs/relevo.md).

## Despliegue en Cloudflare
`.github/workflows/deploy-cloudflare.yml` corre `npm test`, construye el portal, aplica las migraciones de D1 y despliega con Wrangler; si algo falla, no pasa al siguiente paso. El registro se exporta con el esquema previo a las migraciones: si una migración añade una columna a `proyectos_registro`, despliégala antes de usarla en la consulta del workflow. Solo despliega desde `main`. Se dispara con:
- push a `main` (build completo). Con `concurrency`, un deploy pendiente sustituye al anterior (que aparece como cancelado);
- a mano, por proyecto: `gh workflow run deploy-cloudflare.yml --ref main -f proyecto=uuv`;
- `repository_dispatch` tipo `docs-actualizados` (con `client_payload: { proyecto, sha }`; solo corre desde la rama por defecto).

Necesita los secrets `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`. Sin ellos el workflow construye, avisa con `::warning::` y termina en verde sin desplegar. `DOCS_GITHUB_TOKEN` se usa para leer los repos privados: si falta y hay alguno, el build falla y no se despliega, para no quitar su wiki.

Con un disparo por proyecto, el build corre `tools/fetch.mjs` con `DOCS_SOLO_PROYECTO=<id>`: vuelve a traer solo ese proyecto y conserva los demás del `.content/` restaurado de la caché, pero solo si están completos y su `sha` sigue siendo el HEAD remoto de su rama (`git ls-remote`); si avanzó, falta algo o la consulta falla, lo trae de nuevo. La clave de caché es única por ejecución e intento (`run_id` y `run_attempt`) y `restore-keys` toma la más reciente. Sin la variable (push) se descarga todo.

Quién puede disparar un proyecto lo define `editoresDocs` en `projects.json` (logins de GitHub; sin esa lista nadie puede, se actualiza con el build completo). No llega a `.content/` ni al sitio. El workflow valida proyecto, sha y remitente con `tools/proyecto-valido.mjs` antes de construir.

«Publicar» despacha con la cuenta dueña de `DEPLOY_DISPATCH_TOKEN`, que no suele estar en `editoresDocs`. Para eximirla, crea la variable de repositorio `PORTAL_SERVICE_LOGIN` (*Settings → Secrets and variables → Actions → Variables*) con el login de GitHub de esa cuenta (o `nombre[bot]` si es una GitHub App). La validación la deja pasar solo si el remitente es esa cuenta y el input `origen` es `portal`; con la variable vacía o inválida nadie queda exento. `github-actions[bot]` (o `github-actions`) no sirve como `PORTAL_SERVICE_LOGIN`: es el actor de cualquier workflow, así que la validación lo rechaza y nadie queda exento; usa una cuenta propia (`vanttec-docs` o `vanttec-docs[bot]`). El input `solicitante` (quien pulsó «Publicar») solo se escribe en el log («Solicitado desde el portal por @login») y nunca autoriza ni bloquea. `origen` y `solicitante` solo se leen de `workflow_dispatch`, nunca de `client_payload`.

El repo de código avisa con `docs/notify-docs-site.cloudflare.yml.example` (renombrar a `notify-docs-site.yml` en ese repo), que usa el secret `DOCS_SITE_DISPATCH_TOKEN`: un token fine-grained solo sobre `docs-site-lab` con permiso Actions: Read and write.
