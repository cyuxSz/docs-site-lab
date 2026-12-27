# Respaldo y restauración

`.github/workflows/respaldo-d1.yml` copia la base `docs-site` cada domingo a las 09:17 UTC en un bucket R2 privado, `docs-respaldos`. La base tiene los comentarios, las páginas de hardware con sus revisiones y papelera, los roles y el registro de proyectos.

Después copia los archivos de R2 (`docs-hardware`: PDF, imágenes, KiCad, modelos 3D) en la carpeta `archivos/` de ese mismo bucket. Son dos copias separadas: una base restaurada conserva los enlaces, y los archivos se devuelven aparte ([Restaurar los archivos](#restaurar-los-archivos)).

El repositorio es público. No subas una copia al repo, a un artefacto de Actions ni a un issue: contiene nombres de usuario y contenido privado.

## Preparar Cloudflare (una sola vez)

1. Crea el bucket: `npx wrangler r2 bucket create docs-respaldos`.
2. Déjalo privado: en el panel, *R2 → docs-respaldos → Settings*, sin dominio propio y con la URL pública `r2.dev` desactivada. El workflow lo comprueba y, si no puede confirmarlo, falla sin subir nada.
3. Comprueba que el secret `CLOUDFLARE_API_TOKEN` de GitHub Actions tenga permiso de edición en D1 y en R2, y que exista `CLOUDFLARE_ACCOUNT_ID`. Son los mismos del despliegue.
4. Lanza el primero a mano: `gh workflow run respaldo-d1.yml --ref main`. Tiene que terminar en verde y decir «Respaldo guardado y verificado» y cuántos archivos copió. La primera vez los copia todos y tarda más.

Si falta un secret o el bucket, el workflow termina en rojo y dice cuál. GitHub desactiva los workflows programados de un repositorio público tras 60 días sin actividad: si pasa, vuelve a activarlo en la pestaña *Actions*.

## Qué guarda y qué borra

- Cada copia son dos objetos: `respaldo-d1-AAAA-MM-DDTHHMMSSZ.sql.gz` y el mismo nombre con `.sha256`. La suma se sube al final, cuando la copia ya se releyó y coincide: una copia sin `.sha256` no está verificada.
- Se conserva la última copia verificada de cada una de las 8 semanas más recientes y de cada uno de los 6 meses más recientes. Si lanzas varias en una semana, queda la última.
- Una copia sin verificar no cuenta para esas 8 y 6: la borra la limpieza del siguiente respaldo correcto.
- La limpieza solo borra objetos con ese formato de nombre, y nunca la copia más reciente.

De los archivos solo se copian los nuevos: cada subida al portal tiene su propio nombre y no se reescribe. Lo que alguien borra en el portal se queda 90 días más en la copia; la cuenta va en `archivos/bajas.json`. Solo cuenta como borrado lo que la base tiene apuntado como baja; una baja ya contada sigue su plazo aunque se recupere una base que no la recuerde. `archivos/verificados.json` guarda el tamaño y la suma de cada copia ya comprobada. Si falta un archivo que la base sigue usando, o uno ya no es como su copia, el workflow termina en rojo y dice cuántos: las copias no se tocan y se devuelven como dice [Restaurar los archivos](#restaurar-los-archivos). Si alguien borra un archivo justo mientras se copia, puede salir como perdido; en la copia siguiente ya no. Si `docs-hardware` aparece vacío, el workflow falla y no borra ninguna copia. El bucket de respaldos ocupa, por tanto, algo más que el de archivos: cuenta con ello para el plan de R2.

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

Desde la migración 0009 se copia y verifica también `indice_hardware`. Su texto procede de las páginas de la misma base. Al consultar, el Worker descarta filas de otra versión o formato y rellena lo que falta por tandas. Para una copia anterior, aplica las migraciones pendientes en la base restaurada.

## Restaurar en una base de prueba

Hazlo siempre antes de tocar producción, y también de vez en cuando para saber que los respaldos sirven.

```sh
npx wrangler d1 create docs-site-prueba    # si ofrece añadirla a wrangler.jsonc, di que no
npx wrangler d1 execute docs-site-prueba --remote --file "$DESTINO/restaurar.sql"
npx wrangler d1 execute docs-site-prueba --remote --command "SELECT tipo, COUNT(*) FROM claves GROUP BY tipo"
npx wrangler d1 execute docs-site-prueba --remote --command "SELECT id, estado FROM proyectos_registro"
```

La base tiene que estar vacía. Si la importación falla a medias, bórrala y empieza con otra. Comprueba que los proyectos y las cantidades sean los esperados y bórrala al terminar: `npx wrangler d1 delete docs-site-prueba`.

### Ensayar en tu equipo, sin cuenta de Cloudflare

Sirve para practicar los pasos con datos inventados. No toca nada publicado: todo lleva `--local`. Primero prepara el sitio con `npm run build` y un `.dev.vars` de prueba. Aplica las migraciones con `npx wrangler d1 migrations apply docs-site --local` antes de iniciar `npx wrangler dev`. Crea alguna página y detén el servidor. Ejecuta estos pasos en la misma carpeta.

```sh
DESTINO=../respaldo && mkdir -p "$DESTINO"
npx wrangler d1 execute docs-site --local --file tests/fixtures/base-completa.sql   # una fila en cada tabla
npx wrangler d1 export docs-site --local --output "$DESTINO/docs-site.sql"
node tools/respaldo-d1.mjs preparar "$DESTINO/docs-site.sql" "$DESTINO/restaurar.sql"
npx wrangler d1 execute docs-site --local --persist-to "$DESTINO/estado" --file "$DESTINO/restaurar.sql"
npx wrangler dev --persist-to "$DESTINO/estado"
```

El último comando abre el sitio sobre la base restaurada: las páginas, sus versiones, los comentarios y los permisos deben estar como antes. Los adjuntos dan 404, porque los archivos de R2 van en otra copia. Carga `base-completa.sql` una sola vez por base de origen. Borrar `$DESTINO` deja intacta la base local de origen. Para repetir el ensayo, usa una carpeta de destino nueva y omite la carga de `base-completa.sql` si ya la hiciste.

## Restaurar los archivos

Devuelve a `docs-hardware` los que falten o estén dañados. No pisa los que están bien ni devuelve los que alguien borró en el portal. Hazlo después de restaurar la base, con un token de Cloudflare que pueda editar R2, solo en las variables de esa terminal:

```sh
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID=<id de la cuenta> BUCKET_RESPALDOS=docs-respaldos
node tools/respaldo-archivos.mjs restaurar
unset CLOUDFLARE_API_TOKEN
```

Se puede repetir si se corta: solo copia lo que falte.

Solo restaura copias comprobadas, las de `archivos/verificados.json` que siguen igual. Si dice que alguna no se llegó a comprobar, no se sabe si el malo es el original o la copia: descarga los dos desde el panel de R2 y ábrelos. Si el bueno es el original, borra la copia y la próxima vez se repite. Si es la copia, súbela a mano a `docs-hardware` con la misma clave. Si el original ya no está, no hay con qué compararla: ábrela y contrástala con otra fuente, como el archivo de quien lo subió. Si nada confirma que está completa, no la subas: consigue el archivo por otro lado y súbelo a `docs-hardware` con la clave del original. Si lo subes por el portal tendrá otra clave, y los enlaces de las páginas seguirán apuntando al que falta.

## Restaurar en producción

Si el daño es reciente, mira antes Time Travel de D1, que vuelve a un minuto concreto (7 días atrás en el plan gratuito, 30 en el de pago): `npx wrangler d1 time-travel info docs-site`. También deshace todo lo escrito después de ese minuto, incluidos los roles retirados y los tokens revocados. Como actúa sobre la propia `docs-site`, corta el acceso antes de restaurar:

1. Avisa al equipo. En el panel, *Workers → docs → Settings → Domains & Routes*, desactiva `workers.dev`, las URL de vista previa y cualquier dominio o ruta. No lances despliegues hasta el final: podrían volver a activarlos. El diario y el de cada push a `main` salen solos, así que detenlos con `gh workflow disable deploy-cloudflare.yml` y espera a que acabe el que esté en curso. Confírmalo con «Comprobar que no hay despliegues».
2. Abre el portal en una ventana privada y confirma que ninguna de sus direcciones responde. Si alguna responde, no sigas. Espera un par de minutos a que terminen los cambios en curso.
3. Con el portal ya cerrado, guarda la lista de permisos actual con las dos consultas de «Quitar los accesos», sobre `docs-site`. Si la guardas antes, un permiso retirado entre medias volvería. Guarda también las bajas de adjuntos con los dos comandos del primer bloque de «Quitar los adjuntos dados de baja»: el segundo escribe `bajas.sql`, que se aplica en el paso 5.
4. Restaura con `npx wrangler d1 time-travel restore docs-site --timestamp <fecha>`.
5. Haz en `docs-site` todo lo de «Quitar los accesos» y compara con la lista guardada. Aplica después las bajas de adjuntos guardadas, también sobre `docs-site`.
6. Solo entonces vuelve a activar lo que desactivaste, incluido `gh workflow enable deploy-cloudflare.yml`.

Para volver a una copia de R2, restaura en una base nueva y cambia el Worker a ella. La base dañada queda intacta por si hay que volver atrás.

1. Avisa al equipo: se pierde lo escrito después de la copia.
2. Haz la prueba de la sección anterior con la misma copia.
3. Crea otra base, por ejemplo `docs-site-restaurada`, e importa el mismo `restaurar.sql`.
4. Prepara un PR a `main` que en `wrangler.jsonc` cambie solo `database_id` por el de la base nueva. Deja `database_name` en `docs-site`: es el nombre que usan los workflows. No lo fusiones todavía.
5. Cierra el portal con los pasos 1 y 2 de Time Travel y déjalo cerrado hasta el paso 7. Así se detienen las escrituras en la base saliente (`docs-site`): tampoco la cambies a mano con Wrangler o desde el panel hasta terminar. Congélala como dice «Congelar la base saliente», para que rechace cualquier escritura. No compares permisos ni bajas antes de este punto; si algo llegó a escribir después, repite el paso 6 entero. Si sigue abierto, alguien puede retirar un permiso en la base actual después de que compares, y volvería con la nueva. Tampoco lances ningún otro despliegue: podría reabrirlo con la base anterior.
6. Con el portal cerrado, quita de la base nueva los accesos que ya no valen, como se explica en la sección siguiente. Si te lo saltas, vuelven a funcionar los tokens revocados y los permisos retirados después de la copia. Quita también los adjuntos dados de baja desde entonces, con «Quitar los adjuntos dados de baja».
7. Fusiona el PR justo después de `gh workflow enable deploy-cloudflare.yml`. El despliegue conecta la base nueva y aplica las migraciones que falten. Vuelve a activar lo que desactivaste solo cuando termine bien.
8. Entra al portal y revisa una página de hardware, los comentarios y `/admin/`. Lanza un respaldo a mano.
9. Conserva la base vieja hasta estar seguro. Si tienes que volver a ella, descongélala antes.

### Comprobar que no hay despliegues

`DESTINO` es la carpeta de «Comprobar un respaldo», fuera del repositorio:

```sh
gh workflow list --all --json path,state > "$DESTINO/flujos.json"
gh run list --all --limit 1000 --workflow deploy-cloudflare.yml --json status > "$DESTINO/corridas.json"
node -e 'const [f, c] = process.argv.slice(1).map((a) => JSON.parse(require("node:fs").readFileSync(a, "utf8"))); const w = f.find((x) => x.path.endsWith("/deploy-cloudflare.yml")); const n = c.filter((x) => x.status !== "completed").length; if (!w || !w.state.startsWith("disabled_") || n) { console.error("NO SIGAS: workflow " + (w ? w.state : "no encontrado") + ", sin terminar: " + n); process.exit(1); } console.log("Despliegues detenidos");' "$DESTINO/flujos.json" "$DESTINO/corridas.json"
```

Sigue solo si dice «Despliegues detenidos». Con «NO SIGAS» o cualquier otro error, espera o corrígelo y repite los tres comandos.

### Congelar la base saliente

Hazlo desde `main`, sin el cambio del PR: Wrangler toma de `wrangler.jsonc` a qué base apunta `docs-site`. Añade a cada tabla de la base saliente unos triggers que rechazan altas, cambios y borrados; las consultas siguen funcionando:

```sh
npx wrangler d1 execute docs-site --remote --json --command "SELECT 'CREATE TRIGGER IF NOT EXISTS congelada_' || t.name || '_' || o.value || ' BEFORE ' || o.value || ' ON ' || t.name || ' BEGIN SELECT RAISE(ABORT, ''base congelada''); END;' AS s FROM sqlite_master t, json_each(json_array('INSERT', 'UPDATE', 'DELETE')) o WHERE t.type = 'table' AND substr(t.name, 1, 1) <> '_' AND substr(t.name, 1, 7) <> 'sqlite_'" > "$DESTINO/congelar.json"
node -e 'const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"))[0].results; if (!r.length) throw new Error("sin tablas"); console.log(r.map((f) => f.s).join("\n"))' < "$DESTINO/congelar.json" > "$DESTINO/congelar.sql"
npx wrangler d1 execute docs-site --remote --file "$DESTINO/congelar.sql"
npx wrangler d1 execute docs-site --remote --command "INSERT INTO claves (k, tipo, v, exp) VALUES ('respaldo:prueba', 'string', '1', 1)"
```

El último comando es la prueba: tiene que fallar con «base congelada». Si termina bien o falla por otra cosa, la base no está congelada: no sigas. Si la base no responde, no se puede congelar ni comparar: mantén el portal cerrado y quita todos los permisos, como se explica abajo.

Para volver a usarla, descongélala antes de abrir el portal, también con `docs-site` apuntando a ella:

```sh
npx wrangler d1 execute docs-site --remote --json --command "SELECT 'DROP TRIGGER ' || name || ';' AS s FROM sqlite_master WHERE type = 'trigger' AND substr(name, 1, 10) = 'congelada_'" > "$DESTINO/descongelar.json"
node -e 'const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"))[0].results; if (!r.length) throw new Error("no estaba congelada"); console.log(r.map((f) => f.s).join("\n"))' < "$DESTINO/descongelar.json" > "$DESTINO/descongelar.sql"
npx wrangler d1 execute docs-site --remote --file "$DESTINO/descongelar.sql"
```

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

### Quitar los adjuntos dados de baja

Dar de baja un adjunto lo apunta en la base y después borra el archivo de `docs-hardware`. Si ese borrado falló, el archivo sigue en R2, y una copia anterior a la baja volvería a servirlo. Con el portal cerrado, saca las bajas de la base actual (`DESTINO` es la carpeta de «Comprobar un respaldo», fuera del repositorio):

```sh
npx wrangler d1 execute docs-site --remote --json --command "SELECT 'INSERT OR IGNORE INTO claves (k, tipo) VALUES (' || quote(k) || ', ''set''); INSERT OR IGNORE INTO conjunto (k, m) VALUES (' || quote(k) || ', ' || quote(m) || '); DELETE FROM hash WHERE k = ' || quote(replace(k, 'hw:arch:borrados:', 'hw:arch:')) || ' AND campo = ' || quote(m) || ';' AS s FROM conjunto WHERE k LIKE 'hw:arch:borrados:%'" > "$DESTINO/bajas.json"
node -e 'const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"))[0].results; console.log(["-- bajas: " + r.length, ...r.map((f) => f.s)].join("\n"))' < "$DESTINO/bajas.json" > "$DESTINO/bajas.sql"
```

La primera línea de `bajas.sql` dice cuántas hay. Si el archivo está vacío, la consulta falló: no sigas. Si dice 0, no hay nada que aplicar. Si hay alguna, aplícalas en la base nueva (con Time Travel, en `docs-site` ya restaurada):

```sh
npx wrangler d1 execute docs-site-restaurada --remote --file "$DESTINO/bajas.sql"
```

Cada adjunto deja de servirse y su id no se puede volver a usar. El archivo que quedara en R2 no se publica; bórralo después desde el panel si hace falta.

Si la base actual no responde o no te fías de ella, no hay lista de bajas. No reabras el portal hasta que los editores revisen los adjuntos de la base nueva (filas de `hash` con `k` igual a `hw:arch:<proyecto>`) y quites los que ya no valen.
