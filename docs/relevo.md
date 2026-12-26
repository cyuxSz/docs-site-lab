# Relevo del portal

Qué revisar cuando cambia el equipo, para que el portal no dependa de alguien que ya se fue. `/admin/` → «Estado del portal» dice si la publicación diaria o la copia de la base dejaron de correr.

No escribas aquí contraseñas, tokens ni correos: el repositorio es público. Guárdalos en el gestor de contraseñas del equipo.

## Quién tiene que tener acceso

Al menos dos personas que sigan el próximo ciclo, en cada una:

| Cuenta | Para qué | Dónde se da el acceso |
|---|---|---|
| Este repositorio | Código, secretos de Actions y activar los workflows | GitHub → *Settings → Collaborators* |
| OAuth App de GitHub | Entrar al portal | GitHub → *Settings → Developer settings → OAuth Apps*, en la cuenta u organización dueña |
| Cloudflare | Worker, base D1, archivos y copias en R2 | Cloudflare → *Manage account → Members* |
| Administración del portal | Dar y quitar permisos | `/admin/`, o el secret `ADMIN_USERS` |

Mejor si las cuentas dueñas son del equipo y no de una persona.

## Qué vence

| Secreto | Dónde está | Si vence |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Secrets de GitHub Actions | No se publica ni se hacen copias |
| `DOCS_GITHUB_TOKEN` | Secrets de GitHub Actions | La publicación diaria se detiene. El portal avisa 14 días antes |
| `DEPLOY_DISPATCH_TOKEN` | Secrets del Worker | El botón «Publicar» falla |
| `DOCS_SITE_DISPATCH_TOKEN` | Secrets de cada repo de código | Un cambio en la wiki espera a la publicación diaria |

Un token creado por una persona deja de servir cuando pierde el acceso: vuelve a crearlos desde la cuenta de quien se queda. Para qué sirve cada uno y qué permisos necesita está en el README.

## Al cambiar de equipo

1. Da acceso a quienes siguen, como en la primera tabla, y comprueba que entran.
2. Renueva los tokens que creó quien se va.
3. Transfiere la OAuth App si es de quien se va. Si no se puede, crea otra y cambia `GITHUB_CLIENT_ID` y `GITHUB_CLIENT_SECRET`.
4. En `/admin/`, quita los permisos de quien se va y cierra sus sesiones. Quita también su login de `ADMIN_USERS`, `ALLOWED_USERS` y `projects.json`.
5. Haz un cambio pequeño en la línea `cron` de `deploy-cloudflare.yml` y de `respaldo-d1.yml` desde la cuenta de quien se queda: GitHub avisa por correo de los fallos a quien la editó por última vez.
6. Lanza los dos workflows a mano desde *Actions* y mira en `/admin/` que las fechas se actualizan.
7. Prueba a restaurar una copia en una base de prueba ([`respaldo.md`](respaldo.md)).

## Si una tarea se detuvo

1. En *Actions*, abre el workflow. Si dice que está desactivado, pulsa *Enable workflow*: GitHub apaga los programados tras 60 días sin cambios en el repositorio.
2. Si está en rojo, abre la última ejecución: el paso que falla dice qué secreto o permiso falta.
3. Vuelve a lanzarlo con *Run workflow*. La fecha en `/admin/` cambia al terminar.
