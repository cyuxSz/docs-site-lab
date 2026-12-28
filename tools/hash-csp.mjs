// Hash de un <script> en línea para la CSP. El navegador lo calcula sobre el texto ya leído del HTML, con los saltos de línea
// en LF: en Windows, git deja los archivos con CRLF y el hash del archivo tal cual no coincidiría.
import { createHash } from "node:crypto";

export const hashEnLinea = (texto) => `sha256-${createHash("sha256").update(texto.replace(/\r\n?/g, "\n")).digest("base64")}`;
