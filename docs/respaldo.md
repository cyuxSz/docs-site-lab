# Respaldo y restauración de D1

`.github/workflows/respaldo-d1.yml` copia la base `docs-site` cada domingo a las 09:17 UTC en un bucket R2 privado, `docs-respaldos`. La base tiene los comentarios, las páginas de hardware con sus revisiones y papelera, los roles y el registro de proyectos.

**Los archivos de R2 (`docs-hardware`: PDF, imágenes, KiCad, modelos 3D) aún no se respaldan.** Una base restaurada conserva los enlaces a esos archivos, no los archivos.

El repositorio es público. No subas una copia al repo, a un artefacto de Actions ni a un issue: contiene nombres de usuario y contenido privado.

## Preparar Cloudflare (una sola vez)

1. Crea el bucket: `npx wrangler r2 bucket create docs-respaldos`.
2. Déjalo privado: en el panel, *R2 → docs-respaldos → Settings*, sin dominio propio y con la URL pública `r2.dev` desactivada.
3. Comprueba que el secret `CLOUDFLARE_API_TOKEN` de GitHub Actions tenga permiso de edición en D1 y en R2, y que exista `CLOUDFLARE_ACCOUNT_ID`. Son los mismos del despliegue.
4. Lanza el primero a mano: `gh workflow run respaldo-d1.yml --ref main`. Tiene que terminar en verde y decir «Respaldo guardado y verificado».

Si falta un secret o el bucket, el workflow termina en rojo y dice cuál. GitHub desactiva los workflows programados de un repositorio público tras 60 días sin actividad: si pasa, vuelve a activarlo en la pestaña *Actions*.

## Qué guarda y qué borra

- Cada copia son dos objetos: `respaldo-d1-AAAA-MM-DDTHHMMSSZ.sql.gz` y el mismo nombre con `.sha256`. La suma se sube al final, cuando la copia ya se releyó y coincide: una copia sin `.sha256` no está verificada.
- Se conserva la última copia verificada de cada una de las 8 semanas más recientes y de cada uno de los 6 meses más recientes. Si lanzas varias en una semana, queda la última.
- Una copia sin verificar no cuenta para esas 8 y 6: la borra la limpieza del siguiente respaldo correcto.
- La limpieza solo borra objetos con ese formato de nombre, y nunca la copia más reciente.

La base puede no atender consultas mientras se exporta. Por eso corre de madrugada.

## Comprobar un respaldo

Necesitas Node 26, `npm ci` y haber entrado con `npx wrangler login`. Descarga siempre fuera del repositorio. Los nombres de las copias se ven en el panel, en *R2 → docs-respaldos*. En Windows, usa Git Bash.

```sh
COPIA=respaldo-d1-2026-01-04T091700Z.sql.gz   # la que quieras comprobar
DESTINO=../respaldo && mkdir -p "$DESTINO"
npx wrangler r2 object get "docs-respaldos/$COPIA" --remote --file "$DESTINO/$COPIA"
npx wrangler r2 object get "docs-respaldos/$COPIA.sha256" --remote --file "$DESTINO/$COPIA.sha256"
(cd "$DESTINO" && sha256sum -c "$COPIA.sha256")
node tools/respaldo-d1.mjs preparar "$DESTINO/$COPIA" "$DESTINO/restaurar.sql"
```

`sha256sum` tiene que decir `OK`. `preparar` carga la copia en una base en memoria, comprueba que esté completa y escribe `restaurar.sql`. Importa ese archivo, no el `.sql` original: D1 rechaza sentencias de más de 100 KB y una página larga las supera, así que `preparar` las parte.

## Restaurar en una base de prueba

Hazlo siempre antes de tocar producción, y también de vez en cuando para saber que los respaldos sirven.

```sh
npx wrangler d1 create docs-site-prueba    # si ofrece añadirla a wrangler.jsonc, di que no
npx wrangler d1 execute docs-site-prueba --remote --file "$DESTINO/restaurar.sql"
npx wrangler d1 execute docs-site-prueba --remote --command "SELECT tipo, COUNT(*) FROM claves GROUP BY tipo"
npx wrangler d1 execute docs-site-prueba --remote --command "SELECT id, estado FROM proyectos_registro"
```

La base tiene que estar vacía. Si la importación falla a medias, bórrala y empieza con otra. Comprueba que los proyectos y las cantidades sean los esperados y bórrala al terminar: `npx wrangler d1 delete docs-site-prueba`.

## Restaurar en producción

Si el daño es reciente, mira antes Time Travel de D1, que vuelve a un minuto concreto (7 días atrás en el plan gratuito, 30 en el de pago): `npx wrangler d1 time-travel info docs-site`. También deshace todo lo escrito después de ese minuto.

Para volver a una copia de R2, restaura en una base nueva y cambia el Worker a ella. La base dañada queda intacta por si hay que volver atrás.

1. Avisa al equipo: se pierde lo escrito después de la copia.
2. Haz la prueba de la sección anterior con la misma copia.
3. Crea otra base, por ejemplo `docs-site-restaurada`, e importa el mismo `restaurar.sql`.
4. En `wrangler.jsonc`, cambia solo `database_id` por el de la base nueva. Deja `database_name` en `docs-site`: es el nombre que usan los workflows.
5. Lleva ese cambio a `main` con un PR. El despliegue aplica las migraciones que falten.
6. Entra al portal y revisa una página de hardware, los comentarios y `/admin/`. Lanza un respaldo a mano.
7. Conserva la base vieja hasta estar seguro.

Los roles y los tokens de subida vuelven al estado de la copia. Revisa los roles en `/admin/` y revoca en `/auth/dispositivos` los tokens que ya no debían valer.
