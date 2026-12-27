// Recorrido del portal en un Chrome de verdad, en escritorio y a 390 px, solo con el teclado: `npm run test:navegador`.
// Todo es inventado y local (sitio.mjs). Sin Chrome instalado se salta, salvo en CI.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { abrirChrome, buscarChrome } from "./chrome.mjs";
import { ARCHIVOS, levantar } from "./sitio.mjs";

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

function prueba(nombre, pantallas, fn) {
  for (const pantalla of pantallas) {
    test(`${nombre} (${pantalla})`, { skip }, async () => {
      const p = await chrome.pagina({ pantalla, cookie: await sitio.entrar(), origen: sitio.origen });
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
  await visible("[data-hw-borrar]");
  await p.enfocar("[data-hw-borrar]");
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
  // Lo encontrado se ve sin bajar y nadie dice que no hay nada.
  const seVe = (t) => p.hasta((titulo) => {
    const a = [...document.querySelectorAll("[data-busqueda-hw-lista] a")].find((x) => x.textContent === titulo);
    const c = a?.getBoundingClientRect();
    return c && a.contains(document.elementFromPoint(c.x + 5, c.y + c.height / 2)) && document.querySelector(".pagefind-ui__results")
      && ![...document.querySelectorAll(".pagefind-ui__message, .pagefind-ui__filter-panel")].some((e) => e.checkVisibility());
  }, t);
  await buscar(`conector ${pantalla} voltaje`);
  await seVe(`Conector de ${pantalla}`);
  await buscar(`conetcor ${pantalla}`);
  await seVe(`Conector de ${pantalla}`);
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
