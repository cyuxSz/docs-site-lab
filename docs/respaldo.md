# Respaldo y restauración de D1

`.github/workflows/respaldo-d1.yml` copia la base `docs-site` cada domingo a las 09:17 UTC en un bucket R2 privado, `docs-respaldos`. La base tiene los comentarios, las páginas de hardware con sus revisiones y papelera, los roles y el registro de proyectos.

**Los archivos de R2 (`docs-hardware`: PDF, imágenes, KiCad, modelos 3D) aún no se respaldan.** Una base restaurada conserva los enlaces a esos archivos, no los archivos.

El repositorio es público. No subas una copia al repo, a un artefacto de Actions ni a un issue: contiene nombres de usuario y contenido privado.

## Preparar Cloudflare (una sola vez)

1. Crea el bucket: `npx wrangler r2 bucket create docs-respaldos`.
2. Déjalo privado: en el panel, *R2 → docs-respaldos → Settings*, sin dominio propio y con la URL pública `r2.dev` desactivada. El workflow lo comprueba y, si no puede confirmarlo, falla sin subir nada.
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

`sha256sum` tiene que decir `OK`. `preparar` carga la copia en una base en memoria, comprueba que sus tablas e índices sean iguales a los de sus migraciones (columnas y restricciones incluidas), la restaura de prueba en otra y escribe `restaurar.sql`. Usa un `main` al día: rechaza una copia con migraciones que el repositorio no conoce. Importa ese archivo, no el `.sql` original: D1 rechaza sentencias de más de 100 KB y una página larga las supera, así que `preparar` las parte.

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

Si el daño es reciente, mira antes Time Travel de D1, que vuelve a un minuto concreto (7 días atrás en el plan gratuito, 30 en el de pago): `npx wrangler d1 time-travel info docs-site`. También deshace todo lo escrito después de ese minuto, incluidos los roles retirados y los tokens revocados. Como actúa sobre la propia `docs-site`, corta el acceso antes de restaurar:

1. Avisa al equipo. En el panel, *Workers → docs → Settings → Domains & Routes*, desactiva `workers.dev`, las URL de vista previa y cualquier dominio o ruta. No lances despliegues hasta el final: podrían volver a activarlos.
2. Abre el portal en una ventana privada y confirma que ninguna de sus direcciones responde. Si alguna responde, no sigas. Espera un par de minutos a que terminen los cambios en curso.
3. Con el portal ya cerrado, guarda la lista de permisos actual con las dos consultas de «Quitar los accesos», sobre `docs-site`. Si la guardas antes, un permiso retirado entre medias volvería.
4. Restaura con `npx wrangler d1 time-travel restore docs-site --timestamp <fecha>`.
5. Haz en `docs-site` todo lo de «Quitar los accesos» y compara con la lista guardada.
6. Solo entonces vuelve a activar lo que desactivaste.

Para volver a una copia de R2, restaura en una base nueva y cambia el Worker a ella. La base dañada queda intacta por si hay que volver atrás.

1. Avisa al equipo: se pierde lo escrito después de la copia.
2. Haz la prueba de la sección anterior con la misma copia.
3. Crea otra base, por ejemplo `docs-site-restaurada`, e importa el mismo `restaurar.sql`.
4. Prepara un PR a `main` que en `wrangler.jsonc` cambie solo `database_id` por el de la base nueva. Deja `database_name` en `docs-site`: es el nombre que usan los workflows. No lo fusiones todavía.
5. Cierra el portal con los pasos 1 y 2 de Time Travel y déjalo cerrado hasta el paso 7. Si sigue abierto, alguien puede retirar un permiso en la base actual después de que compares, y volvería con la nueva. Tampoco lances ningún otro despliegue: podría reabrirlo con la base anterior.
6. Con el portal cerrado, quita de la base nueva los accesos que ya no valen, como se explica en la sección siguiente. Si te lo saltas, vuelven a funcionar los tokens revocados y los permisos retirados después de la copia.
7. Fusiona el PR. El despliegue conecta la base nueva y aplica las migraciones que falten. Vuelve a activar lo que desactivaste solo cuando termine bien.
8. Entra al portal y revisa una página de hardware, los comentarios y `/admin/`. Lanza un respaldo a mano.
9. Conserva la base vieja hasta estar seguro.

### Quitar los accesos que ya no valen

Borra todos los tokens. Cada persona crea después uno nuevo en `/auth/dispositivos`:

```sh
npx wrangler d1 execute docs-site-restaurada --remote --command "DELETE FROM tokens; DELETE FROM codigos_app"
```

Los permisos están en tres sitios: la tabla `roles` y, en cada proyecto, la columna `editores_docs` y los `editores` de cada disciplina dentro de `disciplinas`. Lista los de la copia, repite las dos consultas en `docs-site` (la base actual) y compara:

```sh
npx wrangler d1 execute docs-site-restaurada --remote --command "SELECT id, login, rol, proyecto, disciplina FROM roles ORDER BY login"
npx wrangler d1 execute docs-site-restaurada --remote --command "SELECT id, editores_docs, disciplinas FROM proyectos_registro"
```

Quita de la copia lo que ya no esté en la base actual, con el `id` de cada fila y la lista vigente de cada proyecto y de cada disciplina:

```sh
npx wrangler d1 execute docs-site-restaurada --remote --command "DELETE FROM roles WHERE id IN (3, 7)"
npx wrangler d1 execute docs-site-restaurada --remote --command "UPDATE proyectos_registro SET editores_docs = '[\"login\"]' WHERE id = 'proyecto'"
npx wrangler d1 execute docs-site-restaurada --remote --command "UPDATE proyectos_registro SET disciplinas = json_set(disciplinas, '$.electronica.editores', json('[\"login\"]')) WHERE id = 'proyecto'"
```

Si la base actual no responde o no te fías de ella, quítalos todos. Quien esté en el secret `ADMIN_USERS` sigue entrando a `/admin/` y los vuelve a dar; confirma antes que el secret exista (`npx wrangler secret list`):

```sh
npx wrangler d1 execute docs-site-restaurada --remote --command "DELETE FROM roles; UPDATE proyectos_registro SET editores_docs = '[]', disciplinas = (SELECT json_group_object(key, json_set(value, '$.editores', json('[]'))) FROM json_each(disciplinas))"
```

Repite las consultas y fusiona el PR (paso 7) solo cuando la lista sea la correcta.
