// Página /<proyecto>/auditoria/: completa en el navegador lo que el build no conoce. Pide el índice de cada disciplina
// de hardware y los hilos abiertos del proyecto, siempre al mismo origen y con la sesión del usuario.
// Todo dato se pinta con createElement y textContent, nunca como HTML.
import { pendientesHardware, revisionesAbiertas, type Pendiente, type RevisionAbierta } from "../lib/auditoria";
import { avisoAuditoriaBorrado, normalizarEstadoBorrado, urlBorrado } from "../lib/borrado";
import { fechaRelativa, urlProyecto } from "../lib/comentarios";
import {
  URL_PUBLICAR,
  cuerpoPublicar,
  pintarPublicacion,
  publicacionDe,
  publicacionRecordada,
  puedeMostrarPublicar,
  recordarPublicacion,
  resultadoPublicar,
  seguirPublicacion,
  urlPuedePublicar,
  type Publicacion,
} from "../lib/publicar";

const raiz = document.querySelector<HTMLElement>("[data-auditoria][data-proyecto]");
if (raiz) void iniciar(raiz);

interface Disciplina {
  id: string;
  etiqueta: string;
}

// Disciplinas del proyecto escritas por el build en data-disciplinas; cualquier cosa rara se descarta.
function leerDisciplinas(crudo: string | undefined): Disciplina[] {
  try {
    const v = JSON.parse(crudo ?? "[]");
    if (!Array.isArray(v)) return [];
    return v
      .filter((d) => d && typeof d.id === "string" && /^[a-z0-9-]{1,30}$/.test(d.id))
      .map((d) => ({ id: d.id, etiqueta: typeof d.etiqueta === "string" && d.etiqueta ? d.etiqueta : d.id }));
  } catch {
    return [];
  }
}

async function pedirJson(url: string): Promise<{ status: number; json: any }> {
  try {
    const res = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      /* sin cuerpo JSON */
    }
    return { status: res.status, json };
  } catch {
    return { status: 0, json: null };
  }
}

// Aviso de solicitud de borrado abierta ([data-auditoria-borrado]). El servidor solo responde 200 a quien puede
// aprobar; con cualquier otra respuesta la línea sigue oculta y no se añade ningún error a la página.
async function avisarBorrado(root: HTMLElement, proyecto: string) {
  const linea = root.querySelector<HTMLElement>("[data-auditoria-borrado]");
  if (!linea || !proyecto) return;
  const r = await pedirJson(urlBorrado(proyecto));
  if (r.status !== 200) return;
  const aviso = avisoAuditoriaBorrado(normalizarEstadoBorrado(r.json));
  if (!aviso) return;
  const a = document.createElement("a");
  a.href = aviso.href;
  a.textContent = aviso.enlace;
  linea.replaceChildren(document.createTextNode(`${aviso.texto} `), a);
  linea.hidden = false;
}

// Botón «Publicar» ([data-auditoria-publicar]): el servidor decide si la sesión puede publicar; con cualquier otra
// respuesta el bloque sigue oculto. El resultado se pinta con textContent en el aviso que toca. Mientras dura la
// petición el botón queda con aria-disabled (no disabled) para que no pierda el foco; un segundo clic no reenvía.
// Tras un despacho, [data-publicar-estado] dice si sigue en curso, terminó o falló; al recargar la pestaña se retoma.
async function prepararPublicar(root: HTMLElement, proyecto: string) {
  const bloque = root.querySelector<HTMLElement>("[data-auditoria-publicar]");
  const btn = bloque?.querySelector<HTMLButtonElement>("[data-publicar-btn]");
  const aviso = bloque?.querySelector<HTMLElement>("[data-publicar-aviso]");
  const exito = bloque?.querySelector<HTMLElement>("[data-publicar-exito]");
  const fallo = bloque?.querySelector<HTMLElement>("[data-publicar-error]");
  const estado = bloque?.querySelector<HTMLElement>("[data-publicar-estado]");
  if (!bloque || !btn || !aviso || !exito || !fallo || !estado || !proyecto) return;

  const r = await pedirJson(urlPuedePublicar(proyecto));
  if (!puedeMostrarPublicar(r.status, r.json)) return;
  bloque.hidden = false;

  const almacen = () => sessionStorage;
  let detener = () => {};
  const seguir = (publicacion: Publicacion, mensaje = "") => {
    detener();
    detener = seguirPublicacion({
      proyecto,
      publicacion,
      nueva: mensaje !== "",
      pedir: (url, init) => fetch(url, init),
      pintar: (vista) => pintarPublicacion(estado, vista),
      olvidar: () => recordarPublicacion(almacen, proyecto, null),
      // «Despliegue solicitado…» ya no aplica cuando se sabe cómo acabó.
      alTerminar: () => {
        if (mensaje && aviso.textContent === mensaje) aviso.hidden = true;
      },
    });
  };
  const recordada = publicacionRecordada(almacen, proyecto);
  if (recordada) seguir(recordada);

  const textoBoton = btn.textContent ?? "Publicar";
  let ocupado = false;
  btn.addEventListener("click", async () => {
    if (ocupado) return;
    ocupado = true;
    for (const p of [aviso, exito, fallo]) {
      p.hidden = true;
      p.textContent = "";
    }
    btn.setAttribute("aria-disabled", "true");
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Publicando…";
    try {
      let status: number | "red" = "red";
      let data: unknown = null;
      let retryAfter: string | null = null;
      try {
        const res = await fetch(URL_PUBLICAR, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          cache: "no-store",
          body: JSON.stringify(cuerpoPublicar(proyecto)),
        });
        status = res.status;
        retryAfter = res.headers.get("Retry-After");
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      } catch {
        status = "red";
      }
      const resultado = resultadoPublicar(status, data, retryAfter);
      const destino = resultado.tipo === "exito" ? exito : resultado.tipo === "aviso" ? aviso : fallo;
      destino.textContent = resultado.texto;
      destino.hidden = false;
      const publicacion = resultado.tipo === "aviso" ? publicacionDe(data) : null;
      if (publicacion) {
        recordarPublicacion(almacen, proyecto, publicacion);
        seguir(publicacion, resultado.texto);
      }
    } finally {
      btn.removeAttribute("aria-disabled");
      btn.removeAttribute("aria-busy");
      btn.textContent = textoBoton;
      ocupado = false;
    }
  });
}

async function iniciar(root: HTMLElement) {
  const proyecto = root.dataset.proyecto ?? "";
  void avisarBorrado(root, proyecto);
  void prepararPublicar(root, proyecto);
  const disciplinas = leerDisciplinas(root.dataset.disciplinas);
  const estado = root.querySelector<HTMLElement>("[data-auditoria-estado]")!;
  const error = root.querySelector<HTMLElement>("[data-auditoria-error]")!;
  const lista = (clave: string) => root.querySelector<HTMLElement>(`[data-auditoria-lista="${clave}"]`)!;
  const vacio = (clave: string) => root.querySelector<HTMLElement>(`[data-auditoria-vacio="${clave}"]`)!;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, txt?: string) => {
    const n = document.createElement(tag);
    if (txt !== undefined) n.textContent = txt;
    return n;
  };
  const enlace = (href: string, txt: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = txt;
    return a;
  };
  const filaPendiente = (x: Pendiente) => {
    const li = el("li");
    li.append(enlace(x.href, x.titulo), el("span", x.origen));
    return li;
  };
  const filaRevision = (x: RevisionAbierta) => {
    const li = el("li");
    const datos = [x.pagina, x.autor, fechaRelativa(x.creado)].filter(Boolean).join(" · ");
    li.append(enlace(x.href, x.extracto || "Ver la revisión"), el("span", datos));
    return li;
  };

  const [hardware, comentarios] = await Promise.all([
    Promise.all(disciplinas.map((d) => pedirJson(`/api/hardware/?${new URLSearchParams({ proyecto, disciplina: d.id })}`))),
    pedirJson(urlProyecto(proyecto)),
  ]);

  const fallos: string[] = [];
  const sinSesion = [...hardware, comentarios].some((r) => r.status === 401);

  // Hardware: una petición por disciplina. Si alguna falla, sus páginas no se listan y se avisa.
  let hardwareCompleto = true;
  hardware.forEach((r, i) => {
    if (r.status !== 200 || !Array.isArray(r.json?.paginas)) {
      hardwareCompleto = false;
      return;
    }
    const d = disciplinas[i];
    const pendientes = pendientesHardware(r.json, { proyecto, disciplina: d.id, etiqueta: d.etiqueta });
    lista("sin-auditar").append(...pendientes.sinAuditar.map(filaPendiente));
    lista("en-revision").append(...pendientes.enRevision.map(filaPendiente));
  });
  if (!hardwareCompleto) fallos.push("No se pudieron cargar las páginas de hardware.");

  // Revisiones abiertas: hilos de tipo revisión del listado del proyecto.
  const revisionesOk = comentarios.status === 200 && Array.isArray(comentarios.json?.paginas);
  if (revisionesOk) lista("revisiones").append(...revisionesAbiertas(comentarios.json, disciplinas.map((d) => d.id)).map(filaRevision));
  else fallos.push("No se pudieron cargar las revisiones.");

  // El texto de vacío solo sale cuando se sabe que la lista está completa.
  for (const [clave, completo] of [["sin-auditar", hardwareCompleto], ["en-revision", hardwareCompleto], ["revisiones", revisionesOk]] as const) {
    vacio(clave).hidden = !(completo && lista(clave).childElementCount === 0);
  }

  const truncado = revisionesOk && comentarios.json.truncado === true;
  estado.textContent = truncado ? "Hay más comentarios abiertos de los que se muestran: puede faltar alguna revisión." : "";
  estado.hidden = !truncado;
  if (fallos.length) {
    error.textContent = sinSesion ? "Tu sesión caducó. Vuelve a iniciar sesión." : `${fallos.join(" ")} Recarga la página para intentarlo de nuevo.`;
    error.hidden = false;
  }
}
