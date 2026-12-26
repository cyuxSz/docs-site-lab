// Botón «Descargar todo (.zip)» de una disciplina. La lógica está en src/lib/exportar-zip.ts; aquí solo se enseña el avance.
// Los nombres de páginas y archivos entran al DOM como texto.
import { alAbortar } from "../lib/hardware-editor";
import { crearDescarga, type EstadoDescarga } from "../lib/exportar-zip";

export function guardarArchivo(nombre: string, datos: Blob) {
  const url = URL.createObjectURL(datos);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function conectarDescargar({ zona, proyecto, disciplina, senal }: { zona: HTMLElement; proyecto: string; disciplina: string; senal: AbortSignal }): () => Promise<void> {
  const $ = <T extends HTMLElement>(sel: string) => zona.querySelector<T>(sel)!;
  const boton = $<HTMLButtonElement>("[data-hw-descargar]");
  const barra = $<HTMLProgressElement>("[data-hw-descargar-barra]");
  const estado = $("[data-hw-descargar-estado]");
  const lista = $("[data-hw-descargar-fallos]");
  const cancelar = $<HTMLButtonElement>("[data-hw-descargar-cancelar]");
  const parcial = $<HTMLButtonElement>("[data-hw-descargar-parcial]");
  const TEXTO = boton.textContent ?? "";
  const nueva = () =>
    crearDescarga({
      proyecto,
      disciplina,
      fetch: (u, i) => fetch(u, i),
      alProgreso: ({ tipo, n, de }) => {
        // Las páginas llenan la primera mitad de la barra y los adjuntos la segunda.
        barra.value = (tipo === "pagina" ? 0 : 0.5) + (n - 1) / de / 2;
        const texto = tipo === "pagina" ? "Leyendo las páginas…" : "Bajando los archivos…";
        if (estado.textContent !== texto) estado.textContent = texto;
      },
    });
  let descarga = nueva();
  let corte: AbortController | null = null;
  alAbortar(senal, () => corte?.abort());

  async function guardar(previo: string) {
    try {
      const { nombre, datos, aviso } = await descarga.zip();
      guardarArchivo(nombre, datos);
      estado.textContent = [previo, aviso].filter(Boolean).join(" ");
    } catch {
      estado.textContent = "No se pudo armar el .zip: es demasiado grande para este navegador.";
    }
  }
  function pintar(e: EstadoDescarga) {
    lista.replaceChildren(
      ...e.fallos.map((f) => {
        const li = document.createElement("li");
        li.textContent = `${f.nombre}: ${f.motivo}`;
        return li;
      }),
    );
    lista.hidden = !e.fallos.length;
    parcial.hidden = e.completa || !e.paginas;
    boton.textContent = e.completa ? TEXTO : "Reintentar lo que falta";
  }

  async function bajar() {
    if (corte) return;
    corte = new AbortController();
    boton.disabled = true;
    parcial.hidden = true;
    lista.hidden = true;
    barra.value = 0;
    barra.hidden = cancelar.hidden = false;
    let e: EstadoDescarga;
    try {
      e = await descarga.ejecutar(corte.signal);
    } finally {
      corte = null;
      boton.disabled = false;
      barra.hidden = cancelar.hidden = true;
    }
    if (senal.aborted) return;
    pintar(e);
    if (e.completa) {
      await guardar(`Descarga completa: ${cuantos(e.paginas, "página", "páginas")} y ${cuantos(e.adjuntos, "archivo", "archivos")}.`);
      descarga = nueva(); // la próxima vuelve a leerlo todo
    } else estado.textContent = e.detenida || `La descarga no está completa: falta${e.fallos.length === 1 ? "" : "n"} ${e.fallos.length}. No se guardó nada todavía.`;
    boton.focus();
  }
  cancelar.addEventListener("click", () => corte?.abort(), { signal: senal });
  parcial.addEventListener("click", () => void guardar("Se guardó un .zip incompleto. Dentro, manifiesto.json dice qué falta."), { signal: senal });
  return bajar;
}
