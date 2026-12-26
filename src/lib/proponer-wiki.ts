// «Proponer cambio» en una página de la wiki: abre el Markdown original de GitHub en el editor visual, enseña las
// diferencias y los problemas, y envía la propuesta a /api/wiki/. El marcado está en src/components/ProponerWiki.astro.
// `fetch` y el editor entran como parámetros. Todo texto llega al DOM con textContent.
import { compararVersiones, pintarDiferencias } from "./comparar-versiones.ts";
import { conservar, partir, representable, unir } from "./conservar-md.ts";
import { mensajeError, pedirApi, type RespuestaApi } from "./hardware-editor.ts";
import { URL_WIKI } from "./puede-proponer.ts";

export interface EditorPagina {
  getMarkdown(): string;
  enfocar(): void;
  destruir(): Promise<void>;
}
export interface Dependencias {
  raiz: HTMLElement; // [data-proponer-raiz]
  articulo: HTMLElement; // lo que se oculta mientras se edita
  boton: HTMLButtonElement; // «Proponer cambio», en el menú de la página
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  montar: (caja: HTMLElement, md: string) => Promise<EditorPagina>;
}

type Paso = "editar" | "revisar" | "conflicto" | "enviada" | "fallo";
interface Problema {
  linea: number;
  mensaje: string;
}

const PLAZO_MS = 60_000; // el servidor encadena varias peticiones a GitHub
export const NOTA_TEXTO = "Esta página tiene partes que el editor visual no sabe mostrar. Se edita como texto para no estropearlas.";
export const NOTA_SIN_EDITOR = "No se pudo cargar el editor visual. Puedes editar la página como texto.";
export const NOTA_ENCABEZADO = "Los datos del principio (título, descripción, responsable) se cambian en «Editar como texto».";
export const NOTA_REESCRITO = "El editor visual cambió la forma de escribir partes que no tocaste. Míralo en las diferencias antes de enviar.";

export function mensajeProponer(r: RespuestaApi): string {
  if (r.status === 0) return "No hubo respuesta y no se sabe si llegó. Vuelve a intentarlo: la propuesta no se duplica.";
  if (r.status === 401) return "Tu sesión caducó. Inicia sesión en otra pestaña y vuelve a intentarlo aquí: tu texto sigue en esta página.";
  return typeof r.json?.error === "string" && r.json.error ? r.json.error : mensajeError(r.status);
}

export function mensajeEnviada(json: { propuesta: { numero: number; estado: string }; repetida?: boolean }): string {
  const n = `n.º ${json.propuesta.numero}`;
  // Se encontró la propuesta de este envío, pero alguien del repositorio pudo cambiarla después: no se afirma qué contiene.
  const mira = "Alguien del equipo pudo cambiarla después: compruébala en GitHub.";
  if (json.propuesta.estado === "fusionada") return `Ya habías enviado este cambio y la propuesta ${n} se aceptó. ${mira}`;
  if (json.propuesta.estado === "cerrada") return `Ya habías enviado este cambio y la propuesta ${n} se cerró sin aceptarse. Mira en GitHub por qué.`;
  if (json.repetida) return `Ya habías enviado este cambio en la propuesta ${n}. No se creó otra. ${mira}`;
  return `Propuesta enviada (${n}). La página cambiará cuando alguien del equipo la revise y la acepte.`;
}

export function conectarProponer({ raiz, articulo, boton, fetch, montar }: Dependencias) {
  const doc = raiz.ownerDocument;
  const $ = <T extends HTMLElement>(s: string) => raiz.querySelector<T>(`[data-proponer-${s}]`)!;
  const { proyecto = "", ruta = "" } = raiz.dataset;
  const pasos = [...raiz.querySelectorAll<HTMLElement>("[data-proponer-paso]")];
  const [titulo, estado, error, cajaVisual, cajaTexto] = [$("titulo"), $("estado"), $("error"), $("visual"), $("texto-caja")];
  const texto = $<HTMLTextAreaElement>("texto");
  const nota = $<HTMLTextAreaElement>("nota");
  const btnModo = $<HTMLButtonElement>("modo");
  const btnRevisar = $<HTMLButtonElement>("revisar");
  const btnEnviar = $<HTMLButtonElement>("enviar");
  const notaModo = $("nota-modo");
  const dialogo = raiz.querySelector<HTMLDialogElement>("#proponer-descartar")!;

  let original = ""; // el archivo tal como está en GitHub
  let sha = "";
  let abierto = false;
  let ocupado = false;
  let enviada = false;
  let sesion = 0; // invalida lo que llega después de cerrar
  let editor: EditorPagina | null = null; // null: modo texto
  let cabecera = "";
  let cargado = ""; // cuerpo con el que se abrió el editor visual
  let inicial = ""; // lo que el editor devolvió recién abierto
  let nueva: { md: string; sha: string } | null = null;
  let mio = "";

  const anunciar = (t: string) => void (estado.textContent = t);
  function fallar(t: string) {
    error.textContent = t; // siempre montado: un role="alert" que aparece ya con su texto no siempre se anuncia
  }
  function mostrar(paso: Paso, encabezado: string) {
    for (const p of pasos) p.hidden = p.dataset.proponerPaso !== paso;
    titulo.textContent = encabezado;
    titulo.focus();
  }
  function anotar(...notas: string[]) {
    notaModo.textContent = notas.filter(Boolean).join(" ");
    notaModo.hidden = !notaModo.textContent;
  }

  // Texto completo de ahora, en \n y sin BOM.
  const visualATexto = () => {
    const r = conservar(cargado, inicial, editor!.getMarkdown());
    return { texto: cabecera + r.md, exacto: r.exacto };
  };
  const enLf = () => (editor ? visualATexto().texto : texto.value);
  function propuesta(): string {
    const { bom } = partir(original);
    return unir(original, { bom, cabecera: "", cuerpo: enLf() });
  }
  const hayCambios = () => abierto && !enviada && propuesta() !== original;

  function pintarModo() {
    cajaVisual.hidden = !editor;
    cajaTexto.hidden = !!editor;
    btnModo.setAttribute("aria-pressed", String(!editor));
  }
  async function soltarEditor() {
    const e = editor;
    editor = null;
    await e?.destruir().catch(() => {});
    cajaVisual.replaceChildren();
  }

  // Abre `md` en el editor visual; si no lo sabe representar o no carga, en modo texto.
  async function abrirVisual(md: string) {
    const propia = sesion;
    const partes = partir(md);
    texto.value = partes.cabecera + partes.cuerpo;
    let motivo = "";
    texto.readOnly = true; // lo que se escriba mientras carga el editor no llegaría a él
    try {
      cajaVisual.hidden = false;
      const e = await montar(cajaVisual, partes.cuerpo);
      if (propia !== sesion) return void e.destruir().catch(() => {});
      const salida = e.getMarkdown();
      editor = e;
      if (representable(partes.cuerpo, salida)) {
        [cabecera, cargado, inicial] = [partes.cabecera, partes.cuerpo, salida];
      } else {
        motivo = NOTA_TEXTO;
        await soltarEditor();
      }
    } catch {
      if (propia !== sesion) return;
      motivo = NOTA_SIN_EDITOR;
      await soltarEditor();
    } finally {
      if (propia === sesion) texto.readOnly = false;
    }
    anotar(motivo || (partes.cabecera ? NOTA_ENCABEZADO : ""));
    pintarModo();
  }

  async function ocupar(btn: HTMLButtonElement, aviso: string, fn: () => Promise<void>) {
    if (ocupado) return;
    ocupado = true;
    btn.setAttribute("aria-disabled", "true"); // no `disabled`: perdería el foco
    raiz.setAttribute("aria-busy", "true");
    fallar("");
    anunciar(aviso);
    try {
      await fn();
    } finally {
      ocupado = false;
      btn.removeAttribute("aria-disabled");
      raiz.removeAttribute("aria-busy");
      if (estado.textContent === aviso) anunciar("");
    }
  }

  const pedir = (url: string, init: RequestInit = {}) => pedirApi(fetch, url, { credentials: "same-origin", cache: "no-store", ...init }, { timeoutMs: PLAZO_MS });
  const enviarCuerpo = (extra: Record<string, unknown>) =>
    pedir(URL_WIKI, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proyecto, ruta, md: propuesta(), sha, ...extra }) });

  async function abrir() {
    if (abierto || ocupado) return;
    abierto = true;
    enviada = false;
    const propia = ++sesion;
    articulo.hidden = true;
    raiz.hidden = false;
    nota.value = "";
    for (const p of pasos) p.hidden = true;
    titulo.textContent = "Proponer un cambio";
    titulo.focus();
    await ocupar(boton, "Abriendo la página…", async () => {
      const r = await pedir(`${URL_WIKI}?${new URLSearchParams({ proyecto, ruta })}`);
      if (propia !== sesion) return;
      if (r.status !== 200 || typeof r.json?.md !== "string" || typeof r.json.sha !== "string") {
        mostrar("fallo", "No se pudo abrir la página");
        fallar(r.status === 0 ? mensajeError(r.fallo ?? "red") : mensajeProponer(r));
        return;
      }
      ({ md: original, sha } = r.json);
      mostrar("editar", "Proponer un cambio");
      await abrirVisual(original);
    });
  }

  async function cerrar() {
    sesion++;
    abierto = false;
    raiz.hidden = true;
    articulo.hidden = false;
    fallar("");
    anunciar("");
    await soltarEditor();
    const menu = doc.querySelector<HTMLElement>("[data-pagina-menu-btn]"); // el botón vive en un menú que ya se cerró
    (boton.offsetParent || !menu ? boton : menu).focus();
  }

  async function cambiarModo() {
    if (ocupado) return;
    fallar("");
    if (editor) {
      const r = visualATexto();
      texto.value = r.texto;
      await soltarEditor();
      anotar(r.exacto ? "" : NOTA_REESCRITO);
      pintarModo();
      texto.focus();
      return;
    }
    await ocupar(btnModo, "Cargando el editor…", () => abrirVisual(texto.value));
    if (editor) (editor as EditorPagina).enfocar();
    else texto.focus();
  }

  function pintarProblemas(cual: "errores" | "avisos", lista: unknown) {
    const grupo = raiz.querySelector<HTMLElement>(`[data-proponer-grupo="${cual}"]`)!;
    const filas = (Array.isArray(lista) ? (lista as Problema[]) : []).map((p) => {
      const li = doc.createElement("li");
      li.textContent = `Línea ${p.linea}: ${p.mensaje}`;
      return li;
    });
    grupo.querySelector("ul")!.replaceChildren(...filas);
    grupo.hidden = !filas.length;
    return filas.length;
  }
  function pintarRevision(json: { errores?: unknown; avisos?: unknown } | null) {
    const errores = pintarProblemas("errores", json?.errores);
    pintarProblemas("avisos", json?.avisos);
    btnEnviar.hidden = errores > 0;
    anunciar(errores ? `Hay ${errores} ${errores === 1 ? "problema" : "problemas"} que corregir.` : "");
  }

  function abrirConflicto(actual: { md: string; sha: string }) {
    nueva = actual;
    mio = propuesta();
    pintarDiferencias($("conflicto-dif"), compararVersiones({ md: actual.md }, { md: mio }), { antes: "la versión nueva de GitHub", despues: "tu texto" });
    $("mio").textContent = mio;
    mostrar("conflicto", "La página cambió en GitHub");
  }
  // true si la respuesta ya quedó atendida: conflicto o problemas de validación.
  function atender(r: RespuestaApi): boolean {
    if (r.status === 409 && r.json?.codigo === "conflicto" && typeof r.json.actual?.md === "string") {
      abrirConflicto(r.json.actual);
      if (typeof r.json.aviso === "string") fallar(r.json.aviso); // quedó una rama en GitHub
      return true;
    }
    if (r.status === 422 && r.json?.codigo === "validacion") {
      pintarRevision(r.json);
      mostrar("revisar", "Revisa tu propuesta"); // «Enviar» se acaba de ocultar con el foco puesto: pasa al título
      return true;
    }
    return false;
  }

  const revisar = () =>
    ocupar(btnRevisar, "Comprobando los cambios…", async () => {
      const propia = sesion;
      const md = propuesta();
      if (md === original) return fallar("Todavía no has cambiado nada.");
      const reescrito = editor && !visualATexto().exacto;
      const r = await enviarCuerpo({ soloValidar: true });
      if (propia !== sesion || atender(r)) return;
      if (r.status !== 200) return fallar(r.status === 0 ? mensajeError(r.fallo ?? "red") : mensajeProponer(r));
      // Lo que se revisa tiene que ser lo que se envía.
      if (propuesta() !== md) return fallar("Cambiaste el texto mientras se comprobaba. Pulsa «Revisar cambios» otra vez.");
      pintarDiferencias($("dif"), compararVersiones({ md: original }, { md }), { antes: "la página publicada", despues: "tu propuesta" });
      mostrar("revisar", "Revisa tu propuesta");
      pintarRevision(r.json);
      if (reescrito && !btnEnviar.hidden) anunciar(NOTA_REESCRITO); // con problemas, primero se corrigen
    });

  const enviar = () =>
    ocupar(btnEnviar, "Enviando la propuesta…", async () => {
      const r = await enviarCuerpo({ nota: nota.value });
      const p = r.json?.propuesta;
      if ((r.status === 200 || r.status === 201) && typeof p?.url === "string" && p.url.startsWith("https://github.com/")) {
        enviada = true;
        $<HTMLAnchorElement>("enlace").href = p.url;
        $("resultado").textContent = mensajeEnviada(r.json);
        mostrar("enviada", "Tu propuesta");
        return;
      }
      if (!atender(r)) fallar(mensajeProponer(r));
    });

  async function seguirEditando(md?: string) {
    fallar("");
    mostrar("editar", "Proponer un cambio");
    if (md === undefined) return;
    await soltarEditor();
    await abrirVisual(md);
  }
  // Tras un conflicto, la versión nueva pasa a ser la base: con «mi texto», las diferencias enseñan qué se cambiaría de ella.
  const resolver = (btn: HTMLButtonElement, conservarMio: boolean) =>
    ocupar(btn, "Abriendo el editor…", async () => {
      if (!nueva) return;
      ({ md: original, sha } = nueva);
      nueva = null;
      await seguirEditando(conservarMio ? mio : original);
    });

  boton.addEventListener("click", () => void abrir());
  btnModo.addEventListener("click", () => void cambiarModo());
  btnRevisar.addEventListener("click", () => void revisar());
  btnEnviar.addEventListener("click", () => void enviar());
  $("volver").addEventListener("click", () => void (ocupado || seguirEditando()));
  const [usarMio, usarNueva] = [$<HTMLButtonElement>("usar-mio"), $<HTMLButtonElement>("usar-nueva")];
  usarMio.addEventListener("click", () => void resolver(usarMio, true));
  usarNueva.addEventListener("click", () => void resolver(usarNueva, false));
  for (const b of raiz.querySelectorAll("[data-proponer-cerrar]")) b.addEventListener("click", () => void cerrar());
  $("cancelar").addEventListener("click", () => {
    if (ocupado) return;
    if (hayCambios()) dialogo.showModal();
    else void cerrar();
  });
  $("descartar-no").addEventListener("click", () => dialogo.close());
  $("descartar-si").addEventListener("click", () => {
    dialogo.close();
    void cerrar();
  });
  doc.defaultView?.addEventListener("beforeunload", (e) => {
    if (!hayCambios()) return;
    e.preventDefault();
    e.returnValue = "";
  });

  boton.hidden = false; // ya se sabe que esta persona puede proponer (src/lib/puede-proponer.ts)
}
