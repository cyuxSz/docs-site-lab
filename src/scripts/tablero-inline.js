// Aplica la pieza grande guardada en localStorage antes de pintar el tablero (criterio 7).
(function () {
  try {
    var ul = document.querySelector(".tb-proy");
    if (!ul) return;
    var fijada = localStorage.getItem("vt:tablero-grande");
    if (!fijada) return;
    var items = Array.prototype.slice.call(ul.querySelectorAll("li.tb-pr"));
    var valido = items.some(function (li) {
      return li.getAttribute("data-proy") === fijada;
    });
    if (!valido) return;

    ul.setAttribute("data-grande", fijada);
    items.sort(function (a, b) {
      var idA = a.getAttribute("data-proy");
      var idB = b.getAttribute("data-proy");
      if (idA === fijada) return -1;
      if (idB === fijada) return 1;
      return Number(a.getAttribute("data-orden") || 0) - Number(b.getAttribute("data-orden") || 0);
    });

    for (var i = 0; i < items.length; i++) {
      var li = items[i];
      var esGrande = li.getAttribute("data-proy") === fijada;
      li.classList.toggle("tb-grande", esGrande);
      li.classList.toggle("tb-chica", !esGrande);
      ul.appendChild(li);
    }

    var busca = ul.querySelector("li.tb-busca");
    if (busca) ul.appendChild(busca);

    var botones = ul.querySelectorAll("[data-fijar-proy]");
    for (var j = 0; j < botones.length; j++) {
      var btn = botones[j];
      var idBtn = btn.getAttribute("data-fijar-proy");
      var padre = btn.closest("li.tb-pr");
      var nombreEl = padre ? padre.querySelector(".tb-nombre") : null;
      var nombre = (nombreEl && nombreEl.textContent ? nombreEl.textContent.trim() : "") || idBtn || "";
      var esFijada = idBtn === fijada;
      btn.setAttribute("aria-pressed", esFijada ? "true" : "false");
      btn.setAttribute("aria-label", esFijada ? "Desfijar " + nombre : "Fijar " + nombre + " como grande");
    }
  } catch (e) {}
})();
