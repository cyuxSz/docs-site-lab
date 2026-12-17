// Tema claro/oscuro: se aplica en <head>, antes de pintar, para que no parpadee. Sin preferencia guardada se queda el
// oscuro (el de vanttec.com). Va en línea; astro.config.mjs agrega su hash a la CSP. El botón de Base.astro lo cambia.
(function () {
  // JS disponible: el CSS oculta el panel del menú de página y muestra su botón solo con este atributo.
  try {
    document.documentElement.setAttribute("data-js", "");
  } catch (e) {}
  try {
    var d = document.documentElement.dataset;
    if (localStorage.getItem("tema") === "light") {
      d.theme = "light";
      try {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", "#f6f8fa");
      } catch (e) {}
    }
    // Letra y ancho de lectura (lote 4b-1), con lista blanca; el valor por defecto no pone atributo.
    var letra = localStorage.getItem("lectura:letra");
    if (letra === "s" || letra === "l") d.letra = letra;
    var ancho = localStorage.getItem("lectura:ancho");
    if (ancho === "estrecho" || ancho === "ancho") d.ancho = ancho;
    // Barras plegadas de la wiki (lote 8a) y modo enfoque (lote U4b): lista blanca.
    if (localStorage.getItem("wiki:barra-izq") === "plegada") d.barraIzq = "plegada";
    if (localStorage.getItem("wiki:barra-der") === "plegada") d.barraDer = "plegada";
    if (d.enfoqueWiki === "1" && localStorage.getItem("wiki:enfoque") === "1") d.enfoque = "1";
    // Filtro visual (lote U1a), con lista blanca; apagado por defecto.
    var fx = localStorage.getItem("vt:fx");
    if (fx === "duotono" || fx === "lidar" || fx === "crt" || fx === "trama" || fx === "pixel" || fx === "aberracion") d.fx = fx;
    // Opciones de prueba (lote U1b), con lista blanca; apagadas por defecto (nunca data-barra).
    var uiBarra = localStorage.getItem("vt:ui-barra");
    if (uiBarra === "isla" || uiBarra === "avatar") d.uiBarra = uiBarra;
    var uiVista = localStorage.getItem("vt:ui-vista");
    if (uiVista === "tablero" || uiVista === "lamina") d.uiVista = uiVista;
  } catch (e) {}
})();
