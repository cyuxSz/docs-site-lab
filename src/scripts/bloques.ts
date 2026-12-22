// Bloques de la wiki: uno abierto a la vez (lo hace el navegador con <details name>), paso a paso en Enfoque e impresión completa.
import { marcarRevisado, primerPendiente, revisados, textoPaso } from "../lib/bloques-wiki.ts";
import { revelarSeccion } from "../lib/lectura.ts";
import { almacenSeguro } from "../lib/rutas.ts";

const alm = almacenSeguro(() => localStorage);
const cuerpo = document.querySelector<HTMLElement>(".wiki-cuerpo");
const barra = document.querySelector<HTMLElement>("[data-wiki-pasos]");
const paneles = [...(cuerpo?.querySelectorAll<HTMLDetailsElement>(".wiki-estacion > details") ?? [])];
const ids = paneles.map((panel, i) => panel.querySelector("summary h2")?.id || `bloque-${i + 1}`);
const ruta = document.querySelector<HTMLElement>("[data-pagina]")?.dataset.route ?? location.pathname;
const hechos = new Set(revisados(alm, ruta));
// Con «until-found», Ctrl+F también encuentra texto en los bloques ocultos de Enfoque.
const OCULTO = "onbeforematch" in document.body ? "until-found" : "";

let actual = -1; // Paso visible en Enfoque; -1 fuera de Enfoque.
let imprimiendo = false;

// Cada paso es un bloque más lo que está suelto antes de él; lo suelto del final va con el último bloque.
function pasos(): HTMLElement[][] {
  const lista: HTMLElement[][] = [];
  let sueltos: HTMLElement[] = [];
  for (const hijo of [...(cuerpo?.children ?? [])] as HTMLElement[]) {
    if (!hijo.matches(".wiki-mapa")) {
      sueltos.push(hijo);
      continue;
    }
    for (const estacion of [...hijo.children] as HTMLElement[]) {
      lista.push([...sueltos, estacion]);
      sueltos = [];
    }
  }
  lista.at(-1)?.push(...sueltos);
  return lista;
}

function ocultar(el: HTMLElement, fuera: boolean) {
  el.toggleAttribute("data-fuera-de-paso", fuera);
  if (fuera) el.setAttribute("hidden", OCULTO);
  else el.removeAttribute("hidden");
}

function pintarRevisados() {
  paneles.forEach((panel, i) => {
    const resumen = panel.querySelector("summary");
    if (!hechos.has(ids[i]) || !resumen || resumen.querySelector(".wiki-revisado")) return;
    const marca = document.createElement("span");
    marca.className = "wiki-revisado";
    marca.textContent = "Revisado";
    resumen.append(marca);
  });
}

function irA(i: number, mover = true) {
  if (!barra || !paneles[i]) return;
  actual = i;
  const lista = pasos();
  lista.forEach((elementos, n) => elementos.forEach((el) => ocultar(el, n !== i)));
  paneles[i].open = true;
  barra.hidden = false;
  barra.querySelector("[data-paso-actual]")!.textContent = textoPaso(i, paneles.length);
  barra.querySelector("[data-paso-revisados]")!.textContent = `Revisados: ${ids.filter((id) => hechos.has(id)).length}`;
  barra.querySelector<HTMLButtonElement>("[data-paso-anterior]")!.disabled = i === 0;
  barra.querySelector("[data-paso-siguiente]")!.textContent =
    i < paneles.length - 1 ? "Revisado, siguiente" : hechos.has(ids[i]) ? "Revisado" : "Marcar como revisado";
  if (!mover) return;
  paneles[i].querySelector("summary")?.focus({ preventScroll: true });
  lista[i][0].scrollIntoView({ block: "start" });
}

function salir() {
  const ultimo = paneles[actual];
  actual = -1;
  pasos().flat().forEach((el) => ocultar(el, false));
  if (barra) barra.hidden = true;
  if (!ultimo) return;
  ultimo.open = true;
  ultimo.scrollIntoView({ block: "start" });
}

function entrar(mover: boolean) {
  const abierto = paneles.findIndex((panel) => panel.open);
  irA(abierto >= 0 ? abierto : primerPendiente(ids, [...hechos]), mover);
}

/** Deja a la vista el destino: abre su bloque y, en Enfoque, cambia a su paso. Devuelve si algo cambió. */
export function mostrarDestino(destino: Element | null): boolean {
  const paso = actual < 0 || !destino ? -1 : pasos().findIndex((elementos) => elementos.some((el) => el.contains(destino)));
  const cambia = paso >= 0 && paso !== actual;
  if (cambia) irA(paso, false);
  return revelarSeccion(destino) || cambia;
}

if (barra && paneles.length) {
  pintarRevisados();
  barra.querySelector("[data-paso-anterior]")!.addEventListener("click", () => irA(actual - 1));
  barra.querySelector("[data-paso-siguiente]")!.addEventListener("click", () => {
    hechos.add(ids[actual]);
    marcarRevisado(alm, ruta, ids[actual]);
    pintarRevisados();
    const ultimo = actual === paneles.length - 1;
    irA(ultimo ? actual : actual + 1, !ultimo);
  });
  document.addEventListener("wiki:paso-a-paso", (e) => ((e as CustomEvent<boolean>).detail ? entrar(true) : salir()));
  if (document.documentElement.dataset.enfoque) entrar(false);

  // Ctrl+F: el navegador avisa antes de saltar a un texto oculto.
  cuerpo!.addEventListener("beforematch", (e) => void mostrarDestino(e.target as Element));
  // Al abrir un bloque se cierra el de arriba: si el título quedó fuera de la pantalla, se vuelve a él.
  cuerpo!.addEventListener("toggle", (e) => {
    const panel = e.target as HTMLDetailsElement;
    if (!imprimiendo && panel.open && paneles.includes(panel) && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start" });
  }, true);

  // Imprimir muestra todo. Sin el nombre común pueden estar abiertos varios bloques a la vez.
  let cerrados: HTMLDetailsElement[] = [];
  let paso = -1;
  addEventListener("beforeprint", () => {
    if (imprimiendo) return;
    imprimiendo = true;
    paso = actual;
    pasos().flat().forEach((el) => ocultar(el, false));
    cerrados = [...cuerpo!.querySelectorAll<HTMLDetailsElement>("details:not([open])")];
    for (const panel of paneles) panel.removeAttribute("name");
    for (const panel of cerrados) panel.open = true;
  });
  addEventListener("afterprint", () => {
    for (const panel of cerrados) panel.open = false;
    for (const panel of paneles) panel.setAttribute("name", "wiki-bloque");
    if (paso >= 0) irA(paso, false);
    cerrados = [];
    imprimiendo = false;
  });
}
