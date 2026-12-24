// Sitio estático: el login lo hace el Worker (worker/index.mjs), no Astro.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, logHandlers } from "astro/config";
import react from "@astrojs/react";

// Astro no calcula el hash de los is:inline, así que va a mano: script en línea del tema claro/oscuro (antes de pintar) y orden inicial del tablero.
const temaHash = `sha256-${createHash("sha256").update(readFileSync(new URL("./src/scripts/tema-inline.js", import.meta.url), "utf8")).digest("base64")}`;
const tableroHash = `sha256-${createHash("sha256").update(readFileSync(new URL("./src/scripts/tablero-inline.js", import.meta.url), "utf8")).digest("base64")}`;

export default defineConfig({
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [react()],
  // Los registros de GitHub Actions de este repo son públicos y Astro escribe la ruta de cada página: ahí, solo errores
  // (el aviso de dos páginas con la misma dirección también lleva la ruta).
  logger: process.env.GITHUB_ACTIONS === "true" ? logHandlers.node({ level: "error" }) : undefined,
  // Prefetch solo al pasar el cursor por enlaces marcados con data-astro-prefetch (nunca /auth/*: /auth/logout cierra la sesión).
  // Sin ClientRouter: el cambio de página entre documentos lo suaviza CSS (@view-transition en global.css).
  prefetch: { prefetchAll: false, defaultStrategy: "hover" },
  markdown: {
    // Mermaid no pasa por Shiki: lo dibuja src/scripts/mermaid.ts solo en las páginas que lo usan.
    syntaxHighlight: { type: "shiki", excludeLangs: ["mermaid"] },
    shikiConfig: { themes: { light: "github-light", dark: "github-dark" } },
  },
  security: {
    // CSP en <meta> por página: solo corren los scripts que Astro emite (por hash) y los de este origen,
    // así que un <script> o un onclick metido en el Markdown de una wiki no se ejecuta.
    // Estilos con 'unsafe-inline' porque Mermaid y Shiki los escriben en línea.
    // connect-src se queda en 'self': los archivos de hardware se suben directo al Worker.
    // frame-src añade 'self' (visor de PDF de /api/archivos en iframe, D1a: solo el PDF responde con frame-ancestors 'self')
    // y https://embed.diagrams.net (editor de diagramas en iframe, C1). Excalidraw no necesita nada más:
    // sus fuentes salen de este origen ('self', ver tools/postbuild.mjs), el SVG se exporta sin incrustar fuentes (así no corre el
    // subsetting WASM/embind, que usa new Function y pediría 'unsafe-eval') y 'wasm-unsafe-eval' ya estaba.
    // Este <meta> está en dist/, así que vale tal cual en el Worker: las cabeceras CSP globales no definen directivas
    // de carga (se intersecarían con el <meta>).
    // frame-ancestors no funciona en <meta>: lo pone la cabecera del Worker.
    csp: {
      scriptDirective: { resources: ["'self'", "'wasm-unsafe-eval'"], hashes: [temaHash, tableroHash] },
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
      directives: [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "frame-src 'self' https://embed.diagrams.net",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
    },
  },
});
