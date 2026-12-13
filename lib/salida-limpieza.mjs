// Script en línea de /auth/signed-out: hace la misma limpieza que limpiarAlSalir (src/lib/pwa.ts) cuando se cierra la
// sesión por una vía que no pasa por la página (menú contextual, pestaña nueva, arrastrar el enlace). La CSP de la página
// lo autoriza solo por su hash, así que tiene que ser autónomo (no puede importar) y el texto servido es exactamente el
// que se hashea. Los nombres deben coincidir con src/lib/pwa.ts, src/lib/borradores.ts y public/sw.js.
// Nunca lanza: lo que no existe (sin Cache API, sin IndexedDB, sin service worker) cuenta como borrado.
import { createHash } from "node:crypto";

export const PREFIJO_CACHE = "vtdocs-";
export const CLAVE_USUARIO = "vtdocs-usuario";
export const BD_BORRADORES = "vtdocs-borradores";
export const TOPE_MS = 3000;

export const TEXTO_BORRANDO = "Borrando lo guardado del portal en este dispositivo…";
export const TEXTO_OK = "Se borró lo guardado del portal en este dispositivo.";
export const TEXTO_FALLO = "No se pudo borrar todo lo guardado en este dispositivo. Cierra las otras pestañas del portal y recarga esta página.";

const js = (s) => JSON.stringify(s).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export const SCRIPT_LIMPIEZA = `(function () {
  var estado = null;
  function decir(t) {
    try {
      if (estado) estado.textContent = t;
    } catch (e) {}
  }
  function esperar(p, ms, porDefecto) {
    return new Promise(function (resolver) {
      var t = setTimeout(function () { resolver(porDefecto); }, ms);
      Promise.resolve(p).then(function (v) { clearTimeout(t); resolver(v); }, function () { clearTimeout(t); resolver(porDefecto); });
    });
  }
  try {
    estado = document.querySelector("[data-limpieza]");
  } catch (e) {}
  decir(${js(TEXTO_BORRANDO)});
  try {
    window.localStorage.removeItem(${js(CLAVE_USUARIO)});
  } catch (e) {}
  var sw = null;
  try {
    sw = window.navigator.serviceWorker || null;
  } catch (e) {}
  try {
    if (sw && sw.controller) sw.controller.postMessage({ tipo: "salir" });
  } catch (e) {}
  var bajas = Promise.resolve()
    .then(function () {
      return sw && typeof sw.getRegistrations === "function" ? sw.getRegistrations() : [];
    })
    .then(function (regs) {
      return Promise.all(Array.prototype.map.call(regs || [], function (r) {
        return Promise.resolve().then(function () { return r.unregister(); }).catch(function () {});
      }));
    })
    .catch(function () {});
  var cachesOk = Promise.resolve()
    .then(function () {
      var c;
      try {
        c = window.caches;
      } catch (e) {
        return true;
      }
      if (!c || typeof c.keys !== "function") return true;
      return Promise.resolve(c.keys()).then(function (nombres) {
        var propias = Array.prototype.filter.call(nombres || [], function (n) {
          return typeof n === "string" && n.indexOf(${js(PREFIJO_CACHE)}) === 0;
        });
        return Promise.all(propias.map(function (n) {
          return Promise.resolve().then(function () { return c.delete(n); }).then(function () { return true; }, function () { return false; });
        }));
      }).then(function (r) {
        return r.every(Boolean);
      });
    })
    .catch(function () { return false; });
  var baseOk = new Promise(function (resolver) {
    var f;
    try {
      f = window.indexedDB;
    } catch (e) {
      return resolver(true);
    }
    if (!f || typeof f.deleteDatabase !== "function") return resolver(true);
    var req;
    try {
      req = f.deleteDatabase(${js(BD_BORRADORES)});
    } catch (e) {
      return resolver(false);
    }
    if (!req || typeof req.addEventListener !== "function") return resolver(false);
    req.addEventListener("success", function () { resolver(true); });
    req.addEventListener("error", function () { resolver(false); });
  });
  Promise.all([esperar(cachesOk, ${TOPE_MS}, false), esperar(baseOk, ${TOPE_MS}, false), esperar(bajas, ${TOPE_MS}, undefined)])
    .then(function (r) {
      decir(r[0] && r[1] ? ${js(TEXTO_OK)} : ${js(TEXTO_FALLO)});
    })
    .catch(function () {
      decir(${js(TEXTO_FALLO)});
    });
})();`;

export const HASH_LIMPIEZA = createHash("sha256").update(SCRIPT_LIMPIEZA, "utf8").digest("base64");
