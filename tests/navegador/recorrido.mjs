// Recorrido del portal en un Chrome de verdad, en escritorio y a 390 px, solo con el teclado: `npm run test:navegador`.
// Todo es inventado y local (sitio.mjs). Sin Chrome instalado se salta, salvo en CI.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { abrirChrome, buscarChrome } from "./chrome.mjs";
import { ARCHIVOS, levantar } from "./sitio.mjs";
import { crearZip } from "../fixtures/zip-falso.mjs";

const skip = !buscarChrome() && !process.env.CI ? "no hay Chrome instalado" : false;
let sitio, chrome;
before(async () => {
  if (skip) return;
  sitio = await levantar();
  chrome = await abrirChrome();
});
after(async () => {
  await chrome?.cerrar();
  await sitio?.cerrar();
});

// Cada persona entra desde su propio navegador.
async function otraPersona(pantalla) {
  const cookie = await sitio.entrar();
  const p = await chrome.pagina({ pantalla, cookie, origen: sitio.origen });
  p.login = JSON.parse(Buffer.from(cookie.value.split(".")[0], "base64url")).login;
  return p;
}
function prueba(nombre, pantallas, fn) {
  for (const pantalla of pantallas) {
    test(`${nombre} (${pantalla})`, { skip }, async () => {
      const p = await otraPersona(pantalla);
      try {
        await fn(p, pantalla);
      } finally {
        await p.cerrar();
      }
    });
  }
}
const AMBAS = ["escritorio", "telefono"];
const PLACA = "/uuv/electronica/?p=placa#s-conexiones";
// ¿Está ese enlace entre las «Coincidencias exactas»?
const sale = (href) => [...document.querySelectorAll("[data-busqueda-codigos-lista] a")].some((a) => a.getAttribute("href") === href);
const pintada = (p) => p.hasta(() => document.querySelector("[data-hw-mencionada]")?.hidden === false);

prueba("nada se sale de la pantalla, cada parada del Tab se ve y no hay errores", AMBAS, async (p) => {
  for (const ruta of ["/", "/uuv/", "/uuv/software/", "/uuv/control/", "/uuv/electronica/", "/uuv/electronica/?p=placa", "/uuv/grafo/", "/leer-sin-conexion/"]) {
    await p.ir(ruta);
    await p.quieta(700);
    assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] }, ruta);
    let paradas = 0;
    for (; paradas < 80; paradas++) {
      await p.tecla("Tab");
      const f = await p.foco();
      if (!f) break;
      assert.ok(!f.fuera && !f.tapado && (f.contorno || f.sombra), `${ruta}: ${JSON.stringify(f)}`);
    }
    assert.ok(paradas > 5, `${ruta}: solo ${paradas} paradas`);
  }
  assert.deepEqual(p.errores, []);
});

prueba("buscar un tópico, abrir la sección de una página de hardware y seguir desde ahí", AMBAS, async (p) => {
  await p.ir("/uuv/");
  await p.tecla("/");
  await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input"));
  await p.escribir("/pose");
  await p.hasta(sale, PLACA);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.tabHasta(/^Placa de potencia$/);
  const antes = p.cargas;
  await p.tecla("Enter");
  await p.cargada(antes);
  await pintada(p);
  await p.quieta();
  const s = await p.evaluar(() => {
    const h = document.getElementById("s-conexiones");
    const r = h.getBoundingClientRect();
    return { url: location.pathname + location.search + location.hash, alto: innerHeight, top: r.top, tapada: !h.contains(document.elementFromPoint(r.x + 10, r.y + r.height / 2)) };
  });
  assert.equal(s.url, PLACA);
  assert.ok(!s.tapada && s.top > 0 && s.top < s.alto / 2, JSON.stringify(s));
  // El siguiente Tab sale de la sección, no del principio de la página.
  await p.tecla("Tab");
  assert.ok(await p.evaluar(() => Boolean(document.getElementById("s-conexiones").compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING)), JSON.stringify(await p.foco()));
});

prueba("sin red, la descarga encuentra códigos y palabras, y abre el resultado", AMBAS, async (p) => {
  await p.ir("/leer-sin-conexion/");
  await p.hasta(() => navigator.serviceWorker.ready.then(() => Boolean(document.querySelector("[data-lsc-descargar]").offsetParent)));
  await p.enfocar("[data-lsc-descargar]");
  await p.tecla("Enter");
  await p.hasta(() => document.querySelector("[data-lsc-insignia]").textContent === "Lista");
  await sitio.cortar();
  try {
    await p.ir("/uuv/");
    await p.tecla("/");
    await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input"));
    const buscar = async (texto) => {
      await p.evaluar(() => document.querySelector("input.pagefind-ui__search-input").select());
      await p.escribir(texto);
    };
    for (const [codigo, enlace] of [["0x1F", PLACA], ["SKF6204", "/uuv/mecanica/?p=montaje#s-piezas"], ["/pose", "/uuv/control/#control-inventado"]]) {
      await buscar(codigo);
      await p.hasta(sale, enlace);
    }
    // Una palabra cualquiera la busca Pagefind, con el índice descargado.
    await buscar("alberca");
    await p.hasta(() => [...document.querySelectorAll(".pagefind-ui__result-link")].some((a) => a.getAttribute("href").startsWith("/uuv/control/")));
    await buscar("/pose");
    await p.hasta(sale, PLACA);
    await p.tabHasta(/^Placa de potencia$/);
    const antes = p.cargas;
    await p.tecla("Enter");
    await p.cargada(antes);
    await p.hasta(() => {
      const t = document.getElementById("s-conexiones")?.getBoundingClientRect().top;
      return t > 0 && t < innerHeight / 2;
    });
  } finally {
    await sitio.volver();
  }
});

prueba("sin red y sin la descarga, buscar palabras avisa en vez de quedarse en «Buscando…»", AMBAS, async (p) => {
  const buscar = async (texto) => {
    await p.tecla("/");
    await p.hasta(() => document.activeElement?.matches("[data-busqueda-provisional], input.pagefind-ui__search-input"));
    await p.escribir(texto);
  };
  const aviso = (inicio) => p.hasta((t) => {
    const a = document.querySelector("[data-busqueda-aviso]");
    const m = document.querySelector(".pagefind-ui__message");
    return Boolean(a?.offsetParent) && a.textContent.startsWith(t) && !m?.offsetParent;
  }, inicio);
  await p.ir("/uuv/");
  await p.hasta(() => navigator.serviceWorker.ready.then(() => true));
  // La segunda visita ya pasa por el service worker y queda guardada. Sin usar el buscador, sus archivos no.
  await p.ir("/uuv/");
  await p.quieta();
  await sitio.cortar();
  try {
    await p.ir("/uuv/");
    await buscar("alberca");
    await aviso("Sin conexión no se pueden buscar palabras");
    assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  } finally {
    await sitio.volver();
  }
  // Con el buscador ya usado, Pagefind carga a medias desde lo visitado.
  await p.ir("/uuv/");
  await buscar("alberca");
  await p.hasta(() => Boolean(document.querySelector(".pagefind-ui__result-link")));
  assert.equal(await p.evaluar(() => document.querySelector("[data-busqueda-aviso]").textContent), "");
  await sitio.cortar();
  try {
    await p.ir("/uuv/");
    await buscar("tornillo");
    await aviso("Sin conexión no se pueden buscar palabras");
  } finally {
    await sitio.volver();
  }
});

prueba("«Mencionada en» lista Software y las otras áreas, y se recorre con teclado", AMBAS, async (p) => {
  await p.ir("/uuv/electronica/?p=placa");
  await pintada(p);
  assert.deepEqual(await p.evaluar(() => [...document.querySelectorAll("[data-hw-mencionada] a")].map((a) => a.getAttribute("href"))), ["/uuv/electronica/?p=cableado", "/uuv/mecanica/?p=montaje", "/uuv/control/"]);
  await p.enfocar("[data-hw-mencionada] a[href='/uuv/control/']");
  const antes = p.cargas;
  await p.tecla("Enter");
  await p.cargada(antes);
  assert.equal(await p.evaluar(() => location.pathname), "/uuv/control/");
});

prueba("archivos sin usar: qué sale, el aviso antes de borrar y la negativa", ["telefono", "escritorio"], async (p, pantalla) => {
  await p.ir("/uuv/electronica/");
  await p.hasta(() => document.querySelector("[data-hw-panel]")?.hidden === false);
  if (pantalla === "telefono") {
    await p.enfocar("[data-barra=izq]");
    await p.tecla("Enter");
  }
  await p.enfocar("[data-hw-abrir-sin-usar]");
  await p.tecla("Enter");
  const nombres = () => p.evaluar(() => [...document.querySelectorAll("[data-hw-sin-usar-lista] a")].map((a) => a.textContent).sort());
  await p.hasta(() => document.querySelectorAll("[data-hw-sin-usar-lista] li").length > 0);
  // Ni el de la página, ni el que solo enlaza Software, ni el recién subido.
  assert.deepEqual(await nombres(), [ARCHIVOS.libre.nombre, ARCHIVOS.historial.nombre].sort());
  const estado = (texto) => p.hasta((t) => document.querySelector("[data-hw-sin-usar-estado]").textContent.includes(t), texto);
  await p.tabHasta(/solo-en-una-version-vieja/);
  await p.tabHasta(/^Borrar «solo-en-una-version-vieja/);
  const f = await p.foco();
  assert.equal(f.recortado, null, "el borde del foco se ve entero");
  await p.tecla("Enter");
  await estado("no se podrá recuperar");
  await p.tecla("Enter");
  await estado("aparece en una versión anterior o en la papelera");
  assert.match((await p.foco()).nombre, /^Borrar «solo-en-una-version-vieja.pdf» para siempre/);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.tecla("Escape");
  assert.equal((await p.foco()).nombre, "Archivos sin usar");
  assert.equal((await nombres()).length, 2, "sin la última confirmación no se borra nada");
});

prueba("el cajón de datos de una página de hardware recibe el foco y lo devuelve", ["telefono"], async (p) => {
  await p.ir("/uuv/electronica/?p=placa");
  await pintada(p);
  await p.enfocar("[data-barra=der]");
  await p.tecla("Enter");
  const f = await p.foco();
  assert.ok(await p.evaluar(() => document.getElementById("barra-der").contains(document.activeElement)), JSON.stringify(f));
  assert.ok(!f.tapado && !f.fuera, JSON.stringify(f));
  await p.tecla("Escape");
  assert.equal((await p.foco()).nombre, "Mostrar datos de la página");
});

prueba("activar y soltar el grafo táctil no pierde el foco", ["telefono"], async (p) => {
  await p.ir("/uuv/grafo/");
  await p.hasta(() => Boolean(document.querySelector(".rg-shield")));
  await p.enfocar(".rg-shield");
  await p.tecla("Enter");
  assert.match((await p.foco())?.nombre ?? "", /^Soltar el grafo/);
  await p.tecla("Enter");
  assert.equal((await p.foco())?.nombre, "Tocar para explorar el grafo");
});

prueba("recorrido del grafo: el foco pasa a la tarjeta, vuelve al botón y no se pierde al cambiar de rama", AMBAS, async (p) => {
  await p.ir("/uuv/grafo/");
  await p.hasta(() => [...document.querySelectorAll(".rg-tour-btn")].some((b) => /Recorrido/.test(b.textContent)));
  await p.enfocar(".rg-tour-btn:not([aria-pressed])");
  await p.tecla("Enter");
  assert.equal((await p.foco())?.nombre, "Siguiente");
  await p.tecla("Enter");
  assert.match(await p.evaluar(() => document.querySelector(".rg-tour").textContent), /Paso 2 de 5/);
  await p.enfocar(".rg-tour-actions button");
  await p.tecla("Enter");
  assert.match((await p.foco())?.nombre ?? "", /Recorrido/);
  await p.enfocar("input[name^=rg-rama]:checked");
  await p.tecla("ArrowDown");
  await p.hasta(() => /rama=main/.test(location.search) && /Estás viendo main/.test(document.querySelector(".rama-aviso").textContent));
  assert.equal((await p.foco()).nombre, "Desarrollo");
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  assert.deepEqual(p.errores, []);
});

prueba("el menú de proyectos no tapa el botón que lo abre", AMBAS, async (p, pantalla) => {
  for (const ruta of ["/uuv/control/", "/uuv/electronica/"]) {
    await p.ir(ruta);
    const boton = await p.evaluar(() => [...document.querySelectorAll("[popovertarget=proy-menu]")].map((b, i) => ((b.dataset.n = i), b.getClientRects().length ? i : -1)).filter((i) => i >= 0));
    for (const n of boton) {
      await p.enfocar(`[data-n="${n}"]`);
      await p.tecla("Enter");
      assert.ok(await p.evaluar(() => document.getElementById("proy-menu").matches(":popover-open")));
      const f = await p.foco();
      assert.ok(!f.tapado && !f.fuera, `${ruta} ${JSON.stringify(f)}`);
      assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
      if (f.nombre === "UUV: cambiar de proyecto" && pantalla === "escritorio") assert.ok(Math.abs(f.rect[0] - (await p.evaluar(() => document.getElementById("proy-menu").getBoundingClientRect().x))) < 2, "sale bajo su botón");
      await p.tecla("Escape");
      assert.equal((await p.foco()).nombre, f.nombre);
    }
  }
});

prueba("editar una página de hardware sin tocar el ratón", AMBAS, async (p, pantalla) => {
  await p.ir("/uuv/electronica/?p=cableado");
  await p.hasta(() => Boolean(document.querySelector("[data-hw-editar]")?.offsetParent));
  await p.enfocar("[data-hw-editar]");
  await p.tecla("Enter");
  await p.hasta(() => Boolean(document.activeElement?.closest(".ProseMirror")));
  await p.escribir(`Nota de ${pantalla}. `);
  await p.tecla("s", "ctrl");
  await p.hasta(() => document.querySelector("[data-hw-estado]").textContent === "Guardado");
  assert.ok(await p.evaluar(() => Boolean(document.activeElement?.closest(".ProseMirror"))), "Ctrl+S deja el foco en el texto");
  // Insertar una tabla desde el menú y volver al texto.
  await p.enfocar("[data-hw-menu-insertar]");
  await p.tecla("Enter");
  for (let i = 0; i < 3; i++) await p.tecla("ArrowDown");
  assert.equal((await p.foco()).nombre, "Tabla");
  await p.tecla("Enter");
  await p.hasta(() => Boolean(document.querySelector(".ProseMirror table") && document.activeElement?.closest(".ProseMirror")));
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.tecla("Escape");
  await p.tecla("Tab");
  const f = await p.foco();
  assert.equal(f.nombre, "Guardar");
  assert.ok(!f.tapado && !f.fuera, JSON.stringify(f));
  await p.tecla("Enter");
  await p.hasta(() => !document.documentElement.hasAttribute("data-hw-editando") && document.querySelector("[data-hw-lectura]").textContent.includes("Nota de"));
  assert.equal((await p.foco()).nombre, "Editar");
  assert.deepEqual(p.errores, []);
});

prueba("crear una página, insertar dos listas seguidas, encontrar una pieza y mandarla a la papelera", AMBAS, async (p, pantalla) => {
  const titulo = `Soporte de ${pantalla}`;
  const pieza = pantalla === "telefono" ? "Pasacables" : "Abrazadera";
  const visible = (sel) => p.hasta((s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length), sel);
  await p.ir("/uuv/mecanica/");
  await visible("[data-hw-panel-nueva]");
  await p.enfocar("[data-hw-panel-nueva]");
  await p.tecla("Enter");
  await p.enfocar("#hw-nueva-nombre");
  await p.escribir(titulo);
  await p.evaluar(() => (document.querySelector("#hw-nueva-seccion").value = "piezas"));
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  let antes = p.cargas;
  await p.tecla("Enter");
  await p.cargada(antes);
  await p.hasta(() => Boolean(document.activeElement?.closest(".ProseMirror")));
  await p.escribir("Va bajo el casco.");
  // El cursor pasa al final de cada lista: la segunda no queda dentro de otra cosa.
  for (const [i, descripcion] of [pieza, "Tornillo M4"].entries()) {
    await p.evaluar((texto) => {
      const input = document.querySelector("[data-hw-archivo-bom]");
      const dt = new DataTransfer();
      dt.items.add(new File([texto], "materiales.csv", { type: "text/csv" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, `referencia,descripcion,cantidad,costo_unitario\nR${i},${descripcion},2,3\n`);
    await p.hasta((d) => document.querySelector(".ProseMirror").textContent.includes(d), descripcion);
    await p.quieta(200);
  }
  await p.enfocar("[data-hw-guardar]");
  await p.tecla("Enter");
  await p.hasta(() => !document.documentElement.hasAttribute("data-hw-editando") && document.querySelectorAll("[data-hw-lectura] table").length === 2);
  const slug = await p.evaluar(() => new URLSearchParams(location.search).get("p"));
  const { md } = (await sitio.api("GET", `/api/hardware/?${new URLSearchParams({ proyecto: "uuv", disciplina: "mecanica", pagina: slug })}`)).pagina;
  assert.ok(!/^#.*casco/m.test(md), `lo escrito no va en un título: ${md}`);
  assert.equal(md.match(/^```bom$/gm)?.length, 2, md);

  assert.equal(await p.evaluar(() => document.querySelector("[data-hw-seccion]").value), "piezas");
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });

  // La pieza solo está en la lista de materiales y se encuentra por su nombre.
  await p.tecla("/");
  await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input"));
  await p.escribir(pieza.toLowerCase());
  assert.ok(await p.evaluar(() => document.querySelector("input.pagefind-ui__search-input").getAttribute("aria-label")), "el buscador tiene nombre");
  await p.hasta((href) => [...document.querySelectorAll("dialog[open] a")].some((a) => a.getAttribute("href")?.startsWith(href)), `/uuv/mecanica/?p=${slug}`);
  await p.tecla("Escape");
  await p.tecla("Escape");

  await p.ir(`/uuv/mecanica/?p=${slug}`);
  await visible("[data-hw-editar]");
  await p.enfocar("[data-pagina-menu-btn]");
  await p.tecla("Enter");
  assert.equal((await p.foco()).nombre, "Ver como lector");
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.tabHasta(/^Borrar página$/);
  await p.tecla("Enter");
  await p.enfocar("#hw-borrar [data-hw-ok]");
  await p.tecla("Enter");
  await p.hasta((t) => document.querySelector("[data-hw-estado]").textContent.includes(`«${t}» está en la papelera`), titulo);
  assert.equal(await p.evaluar(() => location.pathname + location.search), "/uuv/mecanica/");
  assert.ok(await p.evaluar(() => document.querySelector("[data-hw-estado]").getClientRects().length > 0), "el aviso se ve");
  assert.equal(await p.evaluar(() => document.activeElement.id), "hw-panel-titulo");
  assert.deepEqual(p.errores, []);
  // Su dirección ya no lleva a nada, y se dice con un encabezado.
  await p.ir(`/uuv/mecanica/?p=${slug}`);
  await p.hasta(() => [...document.querySelectorAll("h1")].some((h) => h.getClientRects().length && h.textContent === "Página no encontrada"));
});

prueba("la plantilla Pinout se edita con las palabras enteras, en la sección que propone, y se busca aunque la wiki no la tenga", AMBAS, async (p, pantalla) => {
  await p.ir("/uuv/electronica/");
  await p.hasta(() => [...document.querySelectorAll("[data-hw-panel-nueva]")].some((e) => e.getClientRects().length));
  assert.equal(await p.evaluar(() => [...document.querySelectorAll("button")].filter((b) => b.textContent === "Organizar páginas" && b.checkVisibility({ visibilityProperty: true })).length), 1);
  await p.enfocar("[data-hw-panel-nueva]");
  await p.tecla("Enter");
  await p.enfocar("#hw-nueva-nombre");
  await p.escribir(`Conector de ${pantalla}`);
  await p.evaluar(() => document.querySelector("#hw-nueva [name=plantilla][value=pinout]").click());
  assert.equal(await p.evaluar(() => document.querySelector("#hw-nueva-seccion").value), "potencia");
  await p.enfocar("#hw-nueva-nombre");
  const antes = p.cargas;
  await p.tecla("Enter");
  await p.cargada(antes);
  await p.hasta(() => Boolean(document.querySelector(".ProseMirror th")));
  await p.quieta();
  // Una palabra partida ocupa más de un renglón.
  const partidas = await p.evaluar(() => {
    const malas = [];
    for (const celda of document.querySelectorAll(".ProseMirror :is(th, td)")) {
      const textos = document.createTreeWalker(celda, NodeFilter.SHOW_TEXT);
      while (textos.nextNode()) {
        for (const m of textos.currentNode.data.matchAll(/[^\s-]+/g)) {
          const r = document.createRange();
          r.setStart(textos.currentNode, m.index);
          r.setEnd(textos.currentNode, m.index + m[0].length);
          if (new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1) malas.push(m[0]);
        }
      }
    }
    return malas;
  });
  assert.deepEqual(partidas, []);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });

  await p.ir("/uuv/");
  await p.tecla("/");
  await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input"));
  const buscar = async (texto) => {
    await p.evaluar(() => document.querySelector("input.pagefind-ui__search-input").select());
    await p.escribir(texto);
  };
  // Lo encontrado se ve sin bajar y nadie dice que no hay nada. La wiki puede traer algo suyo: Pagefind acepta palabras de la misma raíz.
  const seVe = (t) => p.hasta((titulo) => {
    const a = [...document.querySelectorAll("[data-busqueda-hw-lista] a")].find((x) => x.textContent === titulo);
    const c = a?.getBoundingClientRect();
    return c && a.contains(document.elementFromPoint(c.x + 5, c.y + c.height / 2)) && document.querySelector(".pagefind-ui__results")
      && !/No se encontraron/.test(document.querySelector("dialog[open]").innerText);
  }, t);
  await buscar(`conector ${pantalla} voltaje`);
  await seVe(`Conector de ${pantalla}`);
  await buscar(`conetcor ${pantalla}`);
  await seVe(`Conector de ${pantalla}`);
  await buscar("contorl invnetado");
  await seVe("Control inventado");
  await buscar("zzxxqq");
  await p.hasta(() => document.querySelector(".pagefind-ui__message")?.checkVisibility() && /No se encontraron/.test(document.querySelector(".pagefind-ui__message").textContent) && document.querySelector("[data-busqueda-hw]").hidden);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  assert.deepEqual(p.errores, []);
});

prueba("escribir sin red, recuperar un borrador y resolver un conflicto con el editor visual", AMBAS, async (p, pantalla) => {
  const PAGINA = { proyecto: "uuv", disciplina: "electronica", pagina: "red" };
  const leer = async () => (await sitio.api("GET", `/api/hardware/?${new URLSearchParams(PAGINA)}`)).pagina;
  const abrir = async () => {
    await p.ir("/uuv/electronica/?p=red");
    await p.hasta(() => Boolean(document.querySelector("[data-hw-editar]")?.offsetParent));
    await p.quieta(600); // los borradores se preparan al saberse de quién es la sesión
    await p.enfocar("[data-hw-editar]");
    await p.tecla("Enter");
    await p.hasta(() => Boolean(document.activeElement?.closest(".ProseMirror")));
  };
  const texto = (sel, t) => p.hasta((s, x) => document.querySelector(s).textContent.includes(x), sel, t);
  await abrir();

  // Sin red queda en cola; al volver, guardar otra vez lo sube y el contador se va.
  await sitio.cortar();
  try {
    await p.escribir(`Sin red en ${pantalla}. `);
    await p.tecla("s", "ctrl");
    await texto("[data-hw-editor-error]", "se guardó en este dispositivo");
    await texto("[data-hw-borradores-contador]", "1 cambio en cola");
  } finally {
    await sitio.volver();
  }
  await p.tecla("s", "ctrl");
  await texto("[data-hw-estado]", "Guardado");
  assert.match((await leer()).md, new RegExp(`Sin red en ${pantalla}`));
  await p.hasta(() => document.querySelector("[data-hw-borradores-contador]").hidden);

  // Salir sin guardar: al reabrir se ofrece lo escrito.
  const olvidado = `Olvidé guardar en ${pantalla}.`; // las dos pantallas usan la misma página
  await p.escribir(`${olvidado} `);
  await p.ir("/uuv/");
  await abrir();
  await p.hasta(() => !document.querySelector("[data-hw-oferta]").hidden);
  await p.enfocar("[data-hw-oferta-recuperar]");
  await p.tecla("Enter");
  await texto(".ProseMirror", olvidado);
  assert.ok(await p.evaluar(() => Boolean(document.activeElement?.closest(".ProseMirror"))));

  // Otra persona guarda mientras tanto: se comparan las dos versiones y decide quien escribe.
  const { titulo, version, md } = await leer();
  await sitio.api("PUT", "/api/hardware/", { ...PAGINA, titulo, version, md: `Cambio de otra persona.\n\n${md}` });
  await p.tecla("s", "ctrl");
  await p.hasta(() => document.querySelector("#hw-conflicto").open && !document.querySelector("[data-hw-usar-mia]").disabled);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  const f = await p.tabHasta(/^Usar la mía$/);
  assert.ok(!f.fuera && !f.tapado, JSON.stringify(f));
  await p.tecla("Enter");
  await p.hasta(() => !document.querySelector("#hw-conflicto").open && !document.documentElement.hasAttribute("data-hw-editando"));
  const final = (await leer()).md;
  assert.ok(final.includes(olvidado) && !final.includes("otra persona"), final);
  assert.ok(await p.foco(), "el foco no se pierde");
});

prueba("en un teléfono de 375 × 812 el título y el principio del texto se ven sin bajar", ["telefono"], async (p) => {
  await p.cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  for (const ruta of ["/uuv/electronica/?p=placa", "/uuv/mecanica/?p=montaje", "/uuv/control/"]) {
    await p.ir(ruta);
    await p.hasta(() => [...document.querySelectorAll("main .prose h1")].some((h) => h.getClientRects().length));
    if (!ruta.includes("control")) await p.hasta(() => Boolean(document.querySelector("[data-hw-editar]")?.offsetParent));
    await p.quieta(300);
    const y = await p.evaluar(() => {
      const h1 = [...document.querySelectorAll("main .prose h1")].find((h) => h.getClientRects().length);
      const texto = [...h1.closest(".prose").querySelectorAll("p")].find((e) => e.getClientRects().length && e.textContent.trim().length > 20 && h1.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { titulo: h1.getBoundingClientRect().top, texto: texto.getBoundingClientRect().top, bajado: scrollY };
    });
    assert.ok(y.bajado === 0 && y.titulo > 0 && y.titulo < 300 && y.texto < 400, ruta + " " + JSON.stringify(y));
    assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  }
  // Desde una página, la nueva propone su misma sección.
  const base = await crearPagina("con-seccion", "Con sección");
  await sitio.api("POST", "/api/hardware/", { ...base, accion: "seccion", seccion: "circuitos" });
  await p.ir("/uuv/electronica/?p=con-seccion");
  await p.hasta(() => Boolean(document.querySelector("[data-hw-editar]")?.offsetParent));
  await p.evaluar(() => document.querySelector("[data-hw-nueva]").click());
  assert.equal(await p.evaluar(() => document.querySelector("#hw-nueva-seccion").value), "circuitos");
});

const crearPagina = async (pagina, titulo) => {
  const base = { proyecto: "uuv", disciplina: "electronica", pagina };
  const { pagina: creada } = await sitio.api("POST", "/api/hardware/", { ...base, accion: "crear", titulo });
  await sitio.api("PUT", "/api/hardware/", { ...base, titulo, version: creada.version, md: "Texto de partida.\n" });
  return base;
};
const leerPagina = async (base) => (await sitio.api("GET", "/api/hardware/?" + new URLSearchParams(base))).pagina;
async function editar(p, slug) {
  await p.ir("/uuv/electronica/?p=" + slug);
  await p.hasta(() => Boolean(document.querySelector("[data-hw-editar]")?.offsetParent));
  await p.quieta(600);
  await p.enfocar("[data-hw-editar]");
  await p.tecla("Enter");
  await p.hasta(() => Boolean(document.activeElement?.closest(".ProseMirror")));
}
const dice = (p, sel, t) => p.hasta((s, x) => document.querySelector(s).textContent.includes(x), sel, t);

prueba("dos personas editan la misma página: la segunda compara y ningún texto se pierde", AMBAS, async (ana, pantalla) => {
  const base = await crearPagina("a-la-vez-" + pantalla, "A la vez en " + pantalla);
  const beto = await otraPersona(pantalla);
  try {
    await editar(ana, base.pagina);
    await editar(beto, base.pagina);
    await ana.escribir("Escrito por Ana. ");
    await beto.escribir("Escrito por Beto. ");
    await ana.tecla("s", "ctrl");
    await dice(ana, "[data-hw-estado]", "Guardado");
    await beto.tecla("s", "ctrl");
    const abierto = () => beto.hasta(() => document.querySelector("#hw-conflicto").open && !document.querySelector("[data-hw-usar-mia]").disabled);
    await abierto();
    const visto = await beto.evaluar(() => ({ nota: document.querySelector("[data-hw-conflicto-nota]").textContent, dif: document.querySelector("[data-hw-conflicto-dif]").innerText }));
    assert.ok(visto.nota && visto.dif.includes("Ana") && visto.dif.includes("Beto"), JSON.stringify(visto));
    assert.deepEqual(await beto.desbordes(), { ancho: 0, malos: [] });
    assert.ok((await leerPagina(base)).md.includes("Ana"), "nada se publica sin elegir");
    // Decidir después deja lo escrito en el editor.
    await beto.tabHasta(/^Decidir después$/);
    await beto.tecla("Enter");
    await beto.hasta(() => !document.querySelector("#hw-conflicto").open);
    assert.ok(await beto.evaluar(() => document.querySelector(".ProseMirror").textContent.includes("Beto")));
    await beto.enfocar(".ProseMirror");
    await beto.tecla("s", "ctrl");
    await abierto();
    await beto.tabHasta(/^Usar la mía$/);
    await beto.tecla("Enter");
    await beto.hasta(() => !document.querySelector("#hw-conflicto").open && !document.documentElement.hasAttribute("data-hw-editando"));
    const { md } = await leerPagina(base);
    assert.ok(md.includes("Beto") && !md.includes("Ana"), md);
    // Lo de Ana sigue en el historial.
    const { revisiones } = await sitio.api("GET", "/api/hardware/?" + new URLSearchParams({ ...base, revisiones: "1" }));
    const { revision } = await sitio.api("GET", "/api/hardware/?" + new URLSearchParams({ ...base, revision: "0", version: String(revisiones[0].version) }));
    assert.match(revision.md, /Escrito por Ana/);
  } finally {
    await beto.cerrar();
  }
});

// Lo que haría el selector de archivos del sistema. `relleno`: bytes en cero que se añaden al final.
const elegir = (p, sel, ...archivos) => p.evaluar((s, lista) => {
  const input = document.querySelector(s);
  const dt = new DataTransfer();
  for (const { nombre, tipo = "", datos, relleno = 0 } of lista) dt.items.add(new File([Uint8Array.from(atob(datos), (c) => c.charCodeAt(0)), new Uint8Array(relleno)], nombre, { type: tipo }));
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}, sel, archivos.map((a) => ({ ...a, datos: Buffer.from(a.datos).toString("base64") })));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
const STL = "solid cubo\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid cubo\n";
const KICAD = '(kicad_sch (version 20230121) (generator eeschema) (uuid 11111111-2222-4333-8444-555555555555) (paper "A4"))\n';

prueba("subir foto, PDF, KiCad y STL; lo dañado y lo enorme se explica, y un corte de red se reintenta", AMBAS, async (p, pantalla) => {
  const base = await crearPagina("archivos-" + pantalla, "Archivos en " + pantalla);
  await editar(p, base.pagina);
  const subido = (t) => dice(p, "[data-hw-subiendo]", t);
  await elegir(p, "[data-hw-archivo-pdf]", { nombre: "hoja.pdf", tipo: "application/pdf", datos: PDF });
  await subido("hoja.pdf subido");
  await elegir(p, "[data-hw-archivo-kicad]", { nombre: "placa.kicad_sch", datos: KICAD });
  await subido("placa.kicad_sch subido");
  await elegir(p, "[data-hw-archivo-modelo]", { nombre: "soporte.stl", datos: STL });
  await subido("soporte.stl subido");
  await elegir(p, "[data-hw-archivo-imagen]", { nombre: "foto.png", tipo: "image/png", datos: PNG });
  await subido("1 archivo subido");

  const falla = (t) => dice(p, "[data-hw-subida-lista]", t);
  await elegir(p, "#hw-archivo", { nombre: "rota.png", tipo: "image/png", datos: "esto no es una foto" }, { nombre: "roto.pdf", datos: "nada" }, { nombre: "enorme.pdf", datos: PDF, relleno: 50 * 1024 * 1024 });
  await falla("enorme.pdf: El archivo es demasiado grande (máximo 50 MB)");
  for (const nombre of ["rota.png", "roto.pdf"]) await falla(nombre + ": El archivo está dañado");
  assert.ok(await p.evaluar(() => document.querySelector("[data-hw-subida-reintentar]").hidden), "reintentar no lo arreglaría");
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.enfocar("[data-hw-subida-olvidar]");
  await p.tecla("Enter");

  // La red se va a media subida: se dice, se conserva el archivo y al volver se reintenta.
  const red = (uploadThroughput) => p.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput });
  await red(150 * 1024);
  await elegir(p, "#hw-archivo", { nombre: "largo.pdf", tipo: "application/pdf", datos: PDF, relleno: 3 * 1024 * 1024 });
  await p.hasta(() => !document.querySelector("[data-hw-progreso]").hidden);
  await p.quieta(1500);
  await sitio.cortar();
  try {
    await falla("largo.pdf");
  } finally {
    await red(-1);
    await sitio.volver();
  }
  await p.enfocar("[data-hw-subida-reintentar]");
  await p.tecla("Enter");
  await subido("1 archivo subido");
  assert.ok(await p.evaluar(() => document.querySelector("[data-hw-subida-fallos]").hidden));

  await p.enfocar("[data-hw-guardar]");
  await p.tecla("Enter");
  await p.hasta(() => !document.documentElement.hasAttribute("data-hw-editando"));
  const { md } = await leerPagina(base);
  for (const t of ["pdf", "kicad", "modelo"]) assert.equal(md.split("~~~".replaceAll("~", String.fromCharCode(96)) + t + "\n").length, 2, t + "\n" + md);
  assert.ok(md.includes("![foto.png](") && md.split("[largo.pdf](").length === 2 && !/enorme|rota|roto/.test(md), md);
  // La foto y los tres visores salen al leer, y la página no se ensancha mientras cargan.
  await p.cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.masAncho = 0; (function mirar() { const d = document.documentElement; if (d) window.masAncho = Math.max(window.masAncho, d.scrollWidth - d.clientWidth); requestAnimationFrame(mirar); })();" });
  await p.ir("/uuv/electronica/?p=" + base.pagina);
  await p.hasta(() => document.querySelector(".hw-kicad")?.dataset.kicadEstado === "listo");
  assert.equal(await p.evaluar(() => window.masAncho), 0);
  assert.equal(await p.evaluar(() => document.querySelector(".hw-kicad-nota")), null, "el visor de KiCad no se abrió");
  await p.hasta(() => document.querySelector(".hw-pdf iframe")?.src.includes("/api/archivos/"));
  await p.evaluar(() => document.querySelector(".hw-modelo").scrollIntoView());
  await p.hasta(() => document.querySelector(".hw-modelo canvas")?.width > 0 && !document.querySelector(".hw-modelo-cargando"));
  await p.hasta(() => [...document.querySelectorAll("[data-hw-lectura] img")].some((i) => i.naturalWidth > 0));
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
});

prueba("importar un ZIP de Notion trae textos, propiedades e imágenes; uno dañado se explica", AMBAS, async (p, pantalla) => {
  const id = (n) => String(n).repeat(32);
  const [uno, dos] = ["Bomba de " + pantalla, "Filtro de " + pantalla];
  await p.ir("/uuv/mecanica/");
  await p.hasta(() => document.querySelector("[data-hw-panel]")?.hidden === false);
  await elegir(p, "[data-hw-importar-archivos]", { nombre: "notion.zip", datos: "esto no es un zip" });
  await dice(p, "[data-hw-error]", "El zip está dañado");

  const zip = crearZip([
    { nombre: uno + " " + id("a") + ".md", datos: "# " + uno + "\n\nEstado: Lista\nResponsable: Nadie\n\nMueve el agua. Ver [" + dos + "](" + encodeURI(dos + " " + id("b") + ".md") + ").\n\n![foto](" + encodeURI(uno + " " + id("a") + "/foto.png") + ")\n" },
    { nombre: uno + " " + id("a") + "/foto.png", datos: PNG },
    { nombre: dos + " " + id("b") + ".md", datos: "# " + dos + "\n\nLimpia el agua.\n" },
    { nombre: "roto.md", datos: "x".repeat(50), crudo: new Uint8Array([255, 255, 255, 255]) },
  ]);
  await elegir(p, "[data-hw-importar-archivos]", { nombre: "notion.zip", tipo: "application/zip", datos: zip });
  await p.hasta(() => document.querySelector("#hw-importar").open);
  const revision = await p.evaluar(() => document.querySelector("#hw-importar").innerText);
  assert.ok(revision.includes(uno) && revision.includes(dos) && /roto\.md/.test(revision), revision);
  assert.deepEqual(await p.desbordes(), { ancho: 0, malos: [] });
  await p.enfocar("[data-hw-imp-ok]");
  await p.tecla("Enter");
  await p.hasta(() => !document.querySelector("[data-hw-imp=resultado]").hidden);
  const antes = p.cargas;
  await p.enfocar("[data-hw-imp-cerrar]");
  await p.tecla("Enter");
  await p.cargada(antes);
  await p.hasta(() => [...document.querySelectorAll("[data-hw-lectura] img")].some((i) => i.naturalWidth > 0));
  const leido = await p.evaluar(() => ({ texto: document.querySelector("[data-hw-lectura]").innerText, enlaces: [...document.querySelectorAll("[data-hw-lectura] a")].map((a) => a.getAttribute("href")) }));
  assert.ok(leido.texto.includes(uno) && leido.texto.includes("Responsable") && leido.texto.includes("Mueve el agua"), leido.texto);
  assert.ok(leido.enlaces.some((h) => h?.startsWith("/uuv/mecanica/?p=filtro")), leido.enlaces.join());
});

prueba("comentar, mencionar a alguien, que lo vea, responda y se resuelva", AMBAS, async (ana, pantalla) => {
  const beto = await otraPersona(pantalla);
  const abrir = async (p) => {
    await p.evaluar(() => document.querySelector("#comentarios").scrollIntoView());
    if (await p.evaluar(() => document.querySelector("#comentarios-cuerpo").hidden)) {
      await p.enfocar("[data-comentarios-toggle]");
      await p.tecla("Enter");
    }
    await p.hasta(() => !document.querySelector("[data-comentarios-estado]").hasAttribute("data-cargando"));
  };
  const pregunta = "¿Sirve en " + pantalla + "?";
  try {
    await ana.ir("/uuv/vision/");
    await abrir(ana);
    await ana.enfocar("[data-comentarios-agregar]");
    await ana.tecla("Enter");
    await ana.enfocar("#comentario-texto");
    await ana.escribir("@" + beto.login + " " + pregunta);
    await ana.tabHasta(/^Enviar$/);
    await ana.tecla("Enter");
    await dice(ana, "[data-comentarios-lista]", pregunta);
    assert.deepEqual(await ana.desbordes(), { ancho: 0, malos: [] });

    await beto.ir("/uuv/");
    await beto.hasta(() => [...document.querySelectorAll("[data-menciones-num]")].some((n) => !n.hidden && n.textContent === "1"));
    if (pantalla === "telefono") {
      await beto.enfocar(".cabecera-btn[popovertarget=ajustes]");
      await beto.tecla("Enter");
      await beto.hasta(() => document.querySelector("#ajustes [data-menciones-num]").checkVisibility());
      await beto.enfocar("#ajustes [data-menciones-abrir]");
    } else await beto.enfocar(".riel [data-menciones-abrir]");
    await beto.tecla("Enter");
    await dice(beto, "[data-menciones-lista]", pregunta);
    assert.deepEqual(await beto.desbordes(), { ancho: 0, malos: [] });
    const antes = beto.cargas;
    await beto.enfocar("[data-menciones-lista] a");
    await beto.tecla("Enter");
    await beto.cargada(antes);
    assert.equal(await beto.evaluar(() => location.pathname), "/uuv/vision/");
    await dice(beto, "[data-comentarios-lista]", pregunta);
    // Responde en ese comentario.
    await beto.evaluar((t) => [...document.querySelectorAll(".comentario")].find((c) => c.textContent.includes(t)).querySelector("[data-accion=responder]").click(), pregunta);
    await beto.escribir("Sí sirve en " + pantalla + ".");
    await beto.tabHasta(/^Enviar respuesta$/);
    await beto.tecla("Enter");
    await beto.hasta((t) => document.querySelector(".comentarios-respuestas")?.closest("li") && [...document.querySelectorAll(".comentarios-respuestas")].some((r) => r.textContent.includes(t)), "Sí sirve en " + pantalla);
    assert.ok(await beto.evaluar(() => [...document.querySelectorAll("[data-menciones-num]")].every((n) => n.hidden)), "ya leída");

    await ana.ir("/uuv/vision/");
    await abrir(ana);
    await dice(ana, "[data-comentarios-lista]", "Sí sirve en " + pantalla);
    await ana.evaluar((t) => [...document.querySelectorAll(".comentario")].find((c) => c.textContent.includes(t)).querySelector("[data-accion=resolver]").click(), pregunta);
    await dice(ana, "[data-comentarios-lista]", "Resuelto por " + ana.login);
    assert.deepEqual([ana.errores, beto.errores], [[], []]);
  } finally {
    await beto.cerrar();
  }
});

prueba("una página de la wiki ya visitada abre sin red; una de Electrónica pide la descarga, y se dice que no hay conexión", AMBAS, async (p) => {
  await p.ir("/uuv/control/");
  await p.hasta(() => navigator.serviceWorker.ready.then(() => true));
  assert.match(await p.evaluar(() => navigator.serviceWorker.getRegistration().then((r) => r.active.scriptURL)), /\/sw\.js/);
  // La segunda visita ya pasa por el service worker y queda guardada.
  await p.ir("/uuv/control/");
  await p.ir("/uuv/electronica/?p=placa");
  await dice(p, "[data-hw-lectura]", "reparte la batería");
  await p.quieta(500);
  await sitio.cortar();
  try {
    await p.ir("/uuv/control/");
    assert.match(await p.evaluar(() => document.querySelector("main").textContent), /Prueba inventada en la alberca/);
    // Electrónica y Mecánica solo se guardan en el dispositivo si la persona las descarga.
    await p.ir("/uuv/electronica/?p=placa");
    await p.hasta(() => /No hay conexión con el servidor/.test(document.querySelector("main").innerText));
  } finally {
    await sitio.volver();
  }
});
