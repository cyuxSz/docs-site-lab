// Subida de archivos del editor de hardware: envío con avance, tandas en fila, espera cuando el servidor la pide y reintentos.
import { alAbortar, enlaceArchivo, mensajeError, porcentaje, urlSubidaDirecta, archivoDanado, validarArchivo } from "../lib/hardware-editor";
import { prepararFoto } from "../lib/foto";
import { crearFila, enviarConEspera, ErrorSubida, esperarSegundos, type Envio, type ResultadoTurno, type Turno } from "../lib/subir-cola";

interface OpcionesSubidas {
  proyecto: string;
  disciplina: string;
  senal: AbortSignal;
  /** Se corta al cerrar la edición actual; cada edición tiene la suya. */
  corteEdicion: () => AbortSignal;
  /** Dice, cuando se le pregunte después, si sigue abierta la edición de ahora. */
  mismaEdicion: () => () => boolean;
  /** Se está guardando o cargando el editor visual. */
  bloqueada: () => boolean;
  /** Suma a las subidas en curso, que bloquean «Guardar». */
  contar: (n: number) => void;
  insertar: (texto: string) => boolean;
  errorEditor: (texto: string) => void;
  mostrarEstado: (texto: string) => void;
  enfocarActivo: () => void;
}

export function conectarSubidas({ proyecto, disciplina, senal, corteEdicion, mismaEdicion, bloqueada, contar, insertar, errorEditor, mostrarEstado, enfocarActivo }: OpcionesSubidas) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const progreso = $<HTMLProgressElement>("[data-hw-progreso]");
  const lblSubiendo = $("[data-hw-subiendo]");
  const chkOriginal = $<HTMLInputElement>("[data-hw-original]");
  const cajaFallos = $("[data-hw-subida-fallos]");
  const listaFallos = $("[data-hw-subida-lista]");
  const btnReintentarSubida = $<HTMLButtonElement>("[data-hw-subida-reintentar]");
  const btnOlvidarSubida = $<HTMLButtonElement>("[data-hw-subida-olvidar]");

  // Sin avance durante este tiempo se aborta: si la subida se queda parada, la barra
  // se quedaría en 0 sin decir nada.
  const SIN_AVANCE_MS = 45_000;

  // Subida directa al Worker con XHR (para tener upload.onprogress). Rechaza con TypeError si no hay red.
  function subirDirecto(archivo: File, id: string, corte: AbortSignal, alAvanzar: (cargado: number, total: number) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", urlSubidaDirecta(proyecto, disciplina, id, archivo.name));
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.onprogress = (e) => alAvanzar(e.loaded, e.lengthComputable ? e.total : archivo.size);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new ErrorSubida(xhr.status, xhr.getResponseHeader("Retry-After")));
      };
      xhr.onerror = () => reject(new TypeError("red"));
      xhr.onabort = () => reject(new TypeError("abortado"));
      alAbortar(corte, () => xhr.abort());
      if (corte.aborted) return reject(new TypeError("abortado"));
      xhr.send(archivo);
    });
  }
  // `diagrama`: la subida es de un diagrama (C1): usa el id dado, no inserta enlace en el textarea y entrega el error a `fallo`.
  // `bloque` (D1a): la subida es de un PDF para un bloque ```pdf: exige uno de `tipos`, no inserta el enlace normal y entrega el id a `alSubir`.
  // `enFila`: es uno de una tanda (subirVarios): usa el id de su turno y entrega el motivo del fallo para la lista de reintentos.
  type EnFila = { turno: Turno<File>; cuenta: string; corte: AbortSignal; fallo: (motivo: string, reintentable: boolean) => void };
  async function subir(archivo: File, diagrama?: { id: string; fallo: (texto: string) => void }, bloque?: { tipos: string[]; alSubir: (id: string) => void }, enFila?: EnFila): Promise<boolean> {
    errorEditor("");
    mostrarEstado("");
    const nombre = String(archivo?.name ?? "archivo");
    const quien = diagrama ? "El diagrama" : nombre; // en diagramas no se muestran nombres de archivo
    const fallar = (motivo: string, reintentable = false) => {
      if (enFila) enFila.fallo(motivo, reintentable);
      else if (diagrama) diagrama.fallo(`${quien}: ${motivo}`);
      else errorEditor(`${nombre}: ${motivo}`);
      return false;
    };
    // Lo que se inserta en el texto es de esta edición: si se cierra, ni sigue subiendo ni entra en la siguiente. Un diagrama no,
    // porque también se guarda desde la lectura.
    const edicion = enFila?.corte ?? (bloque ? corteEdicion() : undefined);
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const quitarBarra = () => {
      progreso.value = 0;
      progreso.hidden = true;
    };
    // Al cerrar la edición se quita en el acto; lo que esta subida tarde en acabar ya no toca la barra ni el texto de otra.
    if (edicion) alAbortar(edicion, quitarBarra);
    try {
      const v = validarArchivo(archivo);
      if (!v.ok || (bloque && !bloque.tipos.includes(v.tipo))) return fallar(!v.ok ? v.error : `Tipo de archivo no admitido aquí. Usa: ${bloque!.tipos.join(", ")}.`);
      const inicio = new Uint8Array(await archivo.slice(0, 1024).arrayBuffer());
      if (edicion?.aborted) return false;
      if (archivoDanado(v.tipo, inicio, archivo.size)) return fallar("El archivo está dañado o no es del tipo que dice su nombre.");
      const id = diagrama?.id ?? enFila?.turno.id ?? crypto.randomUUID();
      const rotulo = diagrama ? "Guardando el diagrama…" : `Subiendo ${enFila?.cuenta ?? ""}${nombre}…`;
      lblSubiendo.textContent = rotulo;
      progreso.value = 0;
      progreso.hidden = false;
      const corte = new AbortController();
      const envio: Envio = enFila?.turno ?? { dudosa: false };
      let sinAvance = false;
      const armar = () => {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => {
          sinAvance = true;
          corte.abort();
        }, SIN_AVANCE_MS);
      };
      alAbortar(senal, () => corte.abort());
      if (edicion) alAbortar(edicion, () => corte.abort());
      const enviar = async () => {
        armar();
        await subirDirecto(archivo, id, corte.signal, (cargado, total) => {
          armar();
          progreso.value = porcentaje(cargado, total);
        });
      };
      const esperar = async (segundos: number) => {
        clearTimeout(temporizador);
        progreso.value = 0;
        lblSubiendo.textContent = `Van muchos archivos seguidos: la subida sigue sola en ${segundos} s. No cierres la página.`;
        await esperarSegundos(segundos, corte.signal);
        lblSubiendo.textContent = rotulo;
      };
      try {
        if (!enFila?.turno.subido) await enviarConEspera(envio, enviar, esperar);
      } catch (err) {
        if (sinAvance) throw new TypeError("sin avance");
        throw err;
      }
      if (enFila) enFila.turno.subido = true;
      if (edicion?.aborted) return false;
      if (bloque) bloque.alSubir(id);
      else if (!diagrama && !insertar(enlaceArchivo({ proyecto, id, nombre: archivo.name, imagen: v.imagen }))) {
        lblSubiendo.textContent = "";
        return fallar("se subió, pero no se pudo insertar el enlace en el cursor. Colócalo fuera del bloque de código e inténtalo de nuevo.", true);
      }
      lblSubiendo.textContent = diagrama ? "" : `${nombre} subido`;
      return true;
    } catch (err) {
      // Si el error no trae un estado HTTP conocido se da una causa general.
      const red = err instanceof TypeError;
      if (edicion?.aborted) return false;
      lblSubiendo.textContent = "";
      const status = err instanceof ErrorSubida ? err.status : 0;
      // El 409 de mensajeError habla de páginas; aquí es un archivo.
      const motivo = status ? mensajeError(status === 409 ? 0 : status) : red ? mensajeError("red") : "No se pudo subir. Revisa el tipo y el tamaño.";
      if (!enFila && !diagrama) errorEditor(`${nombre}: ${motivo}`);
      else fallar(motivo, ![400, 403, 404, 413, 415].includes(status));
      return false;
    } finally {
      clearTimeout(temporizador);
      if (!edicion?.aborted) quitarBarra();
    }
  }

  async function subirVarios(archivos: FileList | File[]) {
    if (bloqueada()) return;
    const lista = [...archivos];
    await pasarTanda(lista.length, (sigue, alTerminar) => fila.agregar(lista, sigue, alTerminar));
  }

  // La foto que se envió en cada turno. Si pudo haber llegado, el reintento manda esa misma: su identificador ya es de esos bytes.
  const enviadas = new WeakMap<Turno<File>, Awaited<ReturnType<typeof prepararFoto>>>();
  const fila = crearFila<File>({ uuid: () => crypto.randomUUID(), subir: subirTurno });
  async function subirTurno(turno: Turno<File>, n: number, de: number): Promise<ResultadoTurno> {
    const corte = corteEdicion();
    let r: ResultadoTurno = { ok: false, motivo: mensajeError(0), reintentable: true };
    lblSubiendo.textContent = `Preparando ${turno.archivo.name}…`;
    let foto: Awaited<ReturnType<typeof prepararFoto>>;
    try {
      const enviada = turno.dudosa || turno.subido ? enviadas.get(turno) : undefined;
      foto = enviada ?? (await prepararFoto(turno.archivo, { original: chkOriginal.checked }));
      enviadas.set(turno, foto);
    } catch {
      return { ok: false, motivo: "no se pudo leer el archivo. Vuelve a elegirlo.", reintentable: false };
    }
    if (corte.aborted) return r;
    if (!foto.ok) return { ok: false, motivo: foto.error, reintentable: true };
    const fallo = (motivo: string, reintentable: boolean) => (r = { ok: false, motivo, reintentable });
    if (!(await subir(foto.archivo, undefined, undefined, { turno, cuenta: de > 1 ? `${n} de ${de}: ` : "", corte, fallo }))) return r;
    return { ok: true, ajustada: Boolean(foto.cambio) };
  }
  // Una tanda nueva o los reintentos: bloquea «Guardar» hasta que termina, dice cómo fue y deja a la vista lo que falló.
  async function pasarTanda(n: number, pasar: (sigue: () => boolean, alTerminar: () => void) => ReturnType<typeof fila.agregar>) {
    if (!n) return;
    const sigue = mismaEdicion();
    contar(n);
    const r = await pasar(
      sigue,
      () => contar(-1),
    );
    if (!sigue()) return;
    const foto = !r.ajustadas ? "" : r.ajustadas === 1 ? " (foto ajustada y sin ubicación)" : ` (${r.ajustadas} fotos ajustadas y sin ubicación)`;
    lblSubiendo.textContent = !r.hechos ? "" : `${r.hechos === 1 ? "1 archivo subido" : `${r.hechos} archivos subidos`}${foto}`;
    const [uno] = r.fallidos;
    if (uno) errorEditor(r.fallidos.length === 1 ? `${uno.archivo.name}: ${uno.motivo}` : `No se subieron ${r.fallidos.length} de ${n} archivos.`);
    pintarFallos();
  }
  function pintarFallos() {
    const fallidos = fila.fallidos();
    const n = fallidos.filter((t) => t.reintentable).length;
    cajaFallos.hidden = !fallidos.length;
    btnReintentarSubida.hidden = !n;
    btnReintentarSubida.textContent = n === 1 ? "Reintentar 1 archivo" : `Reintentar ${n} archivos`;
    listaFallos.replaceChildren(
      ...fallidos.map((t) => {
        const li = document.createElement("li");
        li.textContent = `${t.archivo.name}: ${t.motivo}`;
        return li;
      }),
    );
  }
  escuchar(btnReintentarSubida, "click", async () => {
    if (bloqueada()) return;
    const turnos = fila.tomarReintentables();
    errorEditor("");
    pintarFallos();
    enfocarActivo();
    await pasarTanda(turnos.length, (sigue, alTerminar) => fila.repetir(turnos, sigue, alTerminar));
  });
  escuchar(btnOlvidarSubida, "click", () => {
    fila.olvidar();
    errorEditor("");
    pintarFallos();
    enfocarActivo();
  });

  return { subir, subirVarios, fila, pintarFallos };
}
