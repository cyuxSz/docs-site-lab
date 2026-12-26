# Crear la GitHub App para «Proponer cambio»

«Proponer cambio» deja corregir la wiki de software desde el portal. El Worker crea una rama y un *pull request* (PR) con una GitHub App; una persona lo revisa y lo fusiona en GitHub. El portal nunca fusiona ni escribe en la rama principal.

Sin esta App todo sigue igual: el botón no sale y queda «Editar en GitHub». El login no cambia y sigue pidiendo solo `read:org`.

## 1. Crear la App
En GitHub, con la cuenta u organización dueña de los repositorios: *Settings → Developer settings → GitHub Apps → New GitHub App*.

| Campo | Valor |
|---|---|
| GitHub App name | Un nombre libre, por ejemplo `portal-docs-wiki` |
| Homepage URL | La dirección del portal |
| Webhook → Active | Desmarcado |
| Repository permissions → Contents | Read and write |
| Repository permissions → Pull requests | Read and write |
| Where can this GitHub App be installed? | Only on this account |

No marques ningún otro permiso (*Metadata: Read-only* se marca solo).

## 2. Instalarla
En la App, *Install App* → elige la cuenta → *Only select repositories* → marca solo los repositorios con `openwiki/` que salen en el portal. Un proyecto cuyo repositorio no esté aquí responde «La GitHub App del portal no está instalada».

## 3. Guardar la credencial
1. Copia el **App ID** (página *General* de la App).
2. En *Private keys*, pulsa *Generate a private key*. Se descarga un archivo `.pem`.
3. Guarda los dos como **Secrets** del Worker:

   ```bash
   npx wrangler secret put GITHUB_APP_ID --name docs
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY --name docs < archivo.pem
   ```

4. Borra el `.pem` de tu equipo. No lo subas a ningún repositorio.

La clave sirve tal como la entrega GitHub (`BEGIN RSA PRIVATE KEY`); no hay que convertirla.

## 4. Comprobar
Un administrador ve en `/admin/`, en «Proponer cambios a la wiki», si está activa o qué falta. Después, abre una página de la wiki, pulsa «⋯» y «Proponer cambio».

## Proteger la rama principal
El permiso *Contents: Read and write* de GitHub vale para todas las ramas. El portal solo crea ramas `portal/wiki-…`, pero conviene que GitHub también lo impida: en cada repositorio, *Settings → Rules → Rulesets*, exige un PR con una aprobación en la rama principal y no añadas la App a la lista de excepciones.

Quien ya puede escribir en el repositorio también puede subir cambios a una rama `portal/wiki-…`, antes o después de abrirse la propuesta. Por eso hay que mirar todos los archivos del PR al aprobarlo. Para impedirlo, añade un ruleset sobre `portal/wiki-*` que restrinja crear y actualizar, con la App como única excepción.

## Lo que puede quedar pendiente
- **Ramas sin propuesta.** El portal nunca borra ramas, porque alguien podría estar usándolas. Si un envío se queda a medias, dice qué rama `portal/wiki-…` quedó; quien administra el repositorio la revisa y la borra si ya no sirve.
- **Citas sin comprobar.** Al validar, el portal solo mira los archivos de código que la wiki publicada ya cita. De los demás dice «No se pudo comprobar», existan o no, para no revelar qué hay en un repositorio privado. `wiki_claims.py check`, en el repositorio, sí las comprueba.

## Cambiar o retirar la clave
Genera otra clave, guárdala con el paso 3 y borra la anterior en *Private keys*. Para apagar la función: `npx wrangler secret delete GITHUB_APP_PRIVATE_KEY --name docs`.
