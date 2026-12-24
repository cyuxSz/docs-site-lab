// Grafo interactivo con Sigma.js (WebGL) + Graphology. Se hidrata con client:visible, así que ni Sigma ni los
// datos se descargan hasta que el grafo entra en pantalla.
// - Filtros por configuración (launch en uso), por capa y por estado.
// - Al pasar o tocar un nodo se atenúa todo lo que no es su vecindario.
// - Al hacer clic se abre un panel con sus topics, tipos de mensaje y enlaces a código y documentación.
// - Las conexiones son tenues y unos puntos verdes viajan por ellas en el sentido del dato (canvas encima de Sigma);
//   con un nodo enfocado solo se animan y resaltan las suyas.
// - En pantallas táctiles hay que tocar una vez para activarlo, así no atrapa el scroll de la página.
// - Secciones (?seccion=<capa>): el grafo se reduce a los nodos de una capa, sus topics/servicios y, atenuado, el otro
//   lado de cada conexión. Tiene su propio layout (calculado en el build) y su recorrido.
// - Pantalla completa, exportar PNG y copiar el enlace a un nodo.
// - Vista ROS por capas: columnas en el sentido del dato (de arriba abajo en teléfono), topics como etiqueta de la flecha,
//   abre en la configuración del recorrido guiado y lo muestra la primera vez.
import { useEffect, useMemo, useRef, useState } from "react";
import Graph from "graphology";
import type Sigma from "sigma";
import type { GraphData, GraphNode } from "../lib/graph";
import { almacenSeguro, type Almacen } from "../lib/rutas";
import { claveSinCuenta, conCuenta } from "../lib/cuenta-lectura";
import { altoPocos, cambiaElAncho, encuadrarPocos, fueraDeVista, LETRA_POCOS, POCOS_NODOS } from "../lib/encuadre-pocos";
import { ocultoPorEstado, leerFiltrosUrl, escribirFiltrosUrl, estiloEstado, insignias, GRIS_SIN_USO, type FiltrosEstado } from "../lib/estados";
import { encuadre, aMinimapa, aGrafo, rectVista, minimapaVisible, claveMinimapa, type Encuadre } from "../lib/minimapa";
import { claveRecorrido, claveRecorridoVisto, guardarPaso, pasoGuardado, borrarPaso, textoRetomar, accionTecla } from "../lib/recorrido";
import { idsConPlan, planDisponible, planInicialParaNodo, claveLayout, etiquetaPlan, notaPlan, LEYENDA_PLAN } from "../lib/plan";
import { AVISO_LEGADO, configDelRecorrido, configInicial, recorridoActivo } from "../lib/legado";
import { navegarLista, accionMenu } from "../lib/menu";
import { compararConfigs, miembrosConfig, textoResumen, estiloComparar, leerCompararUrl, escribirCompararUrl } from "../lib/comparar";
import { caminoMasCorto, aristasCamino, textoCamino, leerCaminoUrl, escribirCaminoUrl, modoInicialUrl } from "../lib/camino";
import { candidatosBusqueda, filtrarBusqueda, destinoBusqueda, type ItemBusqueda } from "../lib/busqueda";
import { MAX_VISTAS, leerVistasProyecto, guardarVistasProyectoSerializado, esClaveVistasProyecto, agregarVista, renombrarVista, borrarVista, destinoVistaGuardada, urlVistaGrafo, vistaAplicable, type EstadoVista, type VistaGuardada } from "../lib/vistas";
import { avisoRama, AVISO_RAMA_NO_DISPONIBLE, buscarConRamaExplicita, claveRama, conteoDeGrafo, ramaElegida, ramaExplicitaNoDisponible, sinContextoRama } from "../lib/rama-elegida";
import { elegirRama } from "../scripts/rama";
import { compartenConfiguracion } from "../lib/u5-dot";
import { escapeDeselecciona } from "../lib/u6-escape";
import U5Map from "./U5Map";
import U5CircuitPreview from "./U5CircuitPreview";
import "./RoboticsGraph.css";

interface View {
  id: string;
  label: string;
  url: string;
}

interface Props {
  projectId: string;
  views: View[];
  mapasV02?: boolean;
  ramas?: { id: string; etiqueta: string; principal: boolean; url: string }[];
  principalId?: string | null;
}

const BROKEN = "#EF4444";
const OWNERS = new Set(["node", "hardware", "page"]);
const TIPO_PASO: Record<string, string> = { node: "nodo", topic: "topic", service: "servicio", action: "acción", hardware: "hardware", page: "página" };

const FLOW = { light: "#16a34a", dark: "#4ade80" };
// Nodos de contexto de una sección: más chicos y en gris, para que el núcleo destaque.
const CONTEXT = { light: "#a3aebf", dark: "#5b6b9a" };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// Oscuro por defecto (como vanttec.com); <html data-theme="light"> pide el claro.
const isDark = () => document.documentElement.dataset.theme !== "light";
const isNarrow = (el: HTMLElement) => el.clientWidth < 600;
// Colores del proyecto (Base.astro los pone en <body> como --accent y --p-warm); sin ellos, los del portal.
const cssVar = (name: string, fallback: string) => getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;

// Preferencias del aparato (rama, minimapa). Las vistas guardadas y los recorridos van por cuenta: `propio`, en el componente.
const storage = almacenSeguro(() => localStorage);
const MINI_W = 160;
const MINI_H = 110;
type MenuId = "vista" | "mas" | "vistas";
const nuevoId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now().toString(36));

// Etiqueta del nodo resaltado con los colores del tema (la de Sigma es siempre un recuadro blanco).
function drawHover(dark: boolean, accent: string) {
  return (ctx: CanvasRenderingContext2D, data: { x: number; y: number; size: number; label?: string | null }, settings: { labelSize: number; labelFont: string }) => {
    const size = settings.labelSize;
    ctx.font = `600 ${size}px ${settings.labelFont}`;
    const w = data.label ? ctx.measureText(data.label).width + 10 : 0;
    ctx.fillStyle = dark ? "#0a1646" : "#ffffff";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(data.x, data.y, data.size + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!data.label) return;
    const x = data.x + data.size + 4;
    const y = data.y - size / 2 - 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, size + 8, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = dark ? "#eef3fb" : "#0f1b2a";
    ctx.fillText(data.label, x + 5, data.y + size / 3);
  };
}

function readParams(search: string, retirada = false) {
  const limpio = retirada ? sinContextoRama(search) : search;
  const q = new URLSearchParams(limpio);
  const ramaRetirada = retirada ? new URLSearchParams(search).get("rama") : null;
  return { view: q.get("vista"), config: retirada ? "all" : q.get("config"), node: q.get("node"), seccion: q.get("seccion"), filtros: leerFiltrosUrl(limpio), search: limpio, retirada, ramaRetirada };
}

const AVISO_COPIAR_RETIRADA = "Elige una rama disponible antes de copiar el enlace.";

type ParConfigs = [string, string];
interface CaminoSel { desde: string | null; hasta: string | null }

function writeParams(view: string, config: string, node: string | null, seccion: string | null, filtros: FiltrosEstado, comparar: ParConfigs | null, camino: CaminoSel | null, ramaEnUrl: string | null) {
  const q = new URLSearchParams(location.search);
  escribirFiltrosUrl(q, filtros);
  escribirCompararUrl(q, comparar && comparar[0] !== comparar[1] ? comparar : null);
  escribirCaminoUrl(q, camino?.desde && camino.hasta ? { desde: camino.desde, hasta: camino.hasta } : null);
  if (view === "ros") {
    q.delete("vista");
    if (ramaEnUrl) q.set("rama", ramaEnUrl);
  } else {
    q.set("vista", view);
    q.delete("rama");
  }
  // Distingue «Todo el repo» elegido de un enlace sin configuración, que abre el recorrido inicial.
  if (config === "all" && view !== "ros") q.delete("config");
  else q.set("config", config);
  node ? q.set("node", node) : q.delete("node");
  seccion ? q.set("seccion", seccion) : q.delete("seccion");
  reemplazarParametros(q);
}

function reemplazarParametros(q: URLSearchParams) {
  const s = q.toString();
  history.replaceState(history.state, "", `${location.pathname}${s ? `?${s}` : ""}${location.hash}`);
}

// Combobox de nodo para el camino (origen y destino): mismos candidatos y filtro que el buscador de la barra.
function ComboNodo({ id, etiqueta, items, etiquetaValor, onElegir }: { id: string; etiqueta: string; items: ItemBusqueda[]; etiquetaValor: string; onElegir: (id: string) => void }) {
  const [texto, setTexto] = useState(etiquetaValor);
  const [abierto, setAbierto] = useState(false);
  const [idx, setIdx] = useState(0);
  const valorRef = useRef(etiquetaValor);
  valorRef.current = etiquetaValor;
  useEffect(() => setTexto(etiquetaValor), [etiquetaValor]);
  const res = useMemo(() => filtrarBusqueda(items, texto), [items, texto]);
  const lista = abierto && texto.trim() !== "" && texto !== etiquetaValor;
  const listaId = `${id}-lista`;
  const elegir = (it: ItemBusqueda) => {
    setAbierto(false);
    setIdx(0);
    setTexto(it.label);
    onElegir(it.id);
  };
  const tecla = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Con la lista abierta, Esc solo la cierra; si no, sube y sale del modo.
    if (e.key === "Escape" && lista) { e.preventDefault(); e.stopPropagation(); setAbierto(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!texto.trim()) return;
      e.preventDefault();
      if (!lista) { setAbierto(true); return; }
      const n = navegarLista(e.key, idx, res.length);
      if (n !== null && n >= 0) setIdx(n);
      return;
    }
    if (e.key === "Enter" && lista && res[idx]) { e.preventDefault(); elegir(res[idx]); }
  };
  return (
    <div className="rg-combo rg-camino-campo">
      <label htmlFor={id}>{etiqueta}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        placeholder="Nodo o topic…"
        aria-expanded={lista}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={lista && res[idx] ? `${listaId}-${idx}` : undefined}
        value={texto}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setIdx(0); }}
        onKeyDown={tecla}
        onBlur={() => { setAbierto(false); requestAnimationFrame(() => setTexto(valorRef.current)); }}
      />
      <ul className="rg-combo-lista" id={listaId} role="listbox" aria-label={`Resultados de ${etiqueta.toLowerCase()}`} hidden={!lista || res.length === 0}>
        {res.map((it, i) => (
          <li key={it.id} id={`${listaId}-${i}`} role="option" aria-selected={i === idx} className="rg-combo-op" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(it)}>
            <span className="rg-combo-nombre">{it.label}</span>
            <span className="rg-combo-meta">{it.tipo}{it.paquete ? ` · ${it.paquete}` : ""}</span>
          </li>
        ))}
      </ul>
      {lista && res.length === 0 && <p className="rg-combo-lista rg-combo-vacio">Sin resultados</p>}
    </div>
  );
}

export default function RoboticsGraph({ projectId, views, ramas, principalId = ramas?.find((r) => r.principal)?.id ?? null, mapasV02 = false }: Props) {
  const initial = useMemo(() => {
    if (typeof window === "undefined") return readParams("");
    const q = new URLSearchParams(location.search);
    const vistaInicial = views.find((v) => v.id === q.get("vista"))?.id ?? views[0].id;
    if (vistaInicial !== "ros") {
      q.delete("rama");
      return readParams(q.toString());
    }
    return readParams(location.search, ramaExplicitaNoDisponible(ramas ?? [], location.search, principalId));
  }, []);
  // Páginas tiene su propia URL; al volver a ROS se conserva un enlace explícito sin escribir la preferencia.
  const ramaEnUrl = useRef(new URLSearchParams(initial.search).get("rama"));
  const [enlaceRamaRetirada, setEnlaceRamaRetirada] = useState(initial.retirada);
  const [view, setView] = useState(views.find((v) => v.id === initial.view)?.id ?? views[0].id);
  const [hidratado, setHidratado] = useState(false);
  const [propio, setPropio] = useState<Almacen | null>(null); // lo de esta cuenta; null hasta saber cuál es
  const porGuardar = useRef<Array<(alm: Almacen) => void>>([]);
  const conPropio = (hacer: (alm: Almacen) => void) => {
    if (propio) hacer(propio);
    else porGuardar.current.push(hacer);
  };
  useEffect(() => conCuenta(document, storage, setPropio), []);
  // Antes que los demás efectos: lo hecho mientras se comprobaba la cuenta cuenta como guardado.
  useEffect(() => {
    if (propio) for (const hacer of porGuardar.current.splice(0)) hacer(propio);
  }, [propio]);
  const estrenarRecorrido = useRef(false);
  const noEstrenar = () => { estrenarRecorrido.current = false; }; // la persona ya eligió qué ver en el grafo
  const [mapaCircuito, setMapaCircuito] = useState(() => mapasV02 && new URLSearchParams(initial.search).get("mapa") === "circuito");
  const volverDeDetalleU5 = useRef<HTMLElement | null>(null);
  const [rama, setRama] = useState<string | null>(() =>
    typeof window === "undefined" || !ramas?.length
      ? null
      : ramaElegida(ramas, initial.search, initial.retirada ? null : storage.get(claveRama(projectId))),
  );
  const urlVista = urlVistaGrafo(views, ramas ?? [], view, rama);
  const [carga, setCarga] = useState<{ url: string; data: GraphData | null; error: string | null } | null>(null);
  const data = carga?.url === urlVista ? carga.data : null;
  const error = carga?.url === urlVista ? carga.error : null;
  const [config, setConfig] = useState(initial.config ?? "all");
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(new Set());
  const [filtros, setFiltros] = useState<FiltrosEstado>(initial.filtros);
  const showOld = filtros.legado || filtros.sinUso;
  const [selected, setSelected] = useState<string | null>(initial.node);
  useEffect(() => {
    if (!selected) volverDeDetalleU5.current = null;
  }, [selected]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [touch, setTouch] = useState(false);
  const [active, setActive] = useState(true);
  const [ready, setReady] = useState(0);
  const [stageHeight, setStageHeight] = useState<number | null>(null);
  const [anchoTick, setAnchoTick] = useState(0); // sube al cambiar el ancho del lienzo (girar el teléfono)
  const [query, setQuery] = useState("");
  const [seccionId, setSeccionId] = useState<string | null>(initial.seccion);
  const [secStep, setSecStep] = useState<number | null>(null);
  const [tema, setTema] = useState(0);
  const [fsOk, setFsOk] = useState(false);
  const [fs, setFs] = useState(false);
  const [aviso, setAviso] = useState("");
  const [present, setPresent] = useState(false);
  const [miniOn, setMiniOn] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [showPlan, setShowPlan] = useState(false);
  const [panoramaOn, setPanoramaOn] = useState(false);
  const [menu, setMenu] = useState<MenuId | null>(null);
  const [menuItem, setMenuItem] = useState("");
  const [leyendaOn, setLeyendaOn] = useState(false);
  const [vistas, setVistas] = useState<VistaGuardada[]>([]);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [renombrando, setRenombrando] = useState<{ id: string; texto: string } | null>(null);
  const [avisoVistas, setAvisoVistas] = useState("");
  const [comboOpen, setComboOpen] = useState(false);
  const [comboIdx, setComboIdx] = useState(0);
  const [camTick, setCamTick] = useState(0);
  const [comparar, setComparar] = useState<ParConfigs | null>(null);
  const [camino, setCamino] = useState<CaminoSel | null>(null);
  const modoAplicado = useRef(false);
  const inicioAplicado = useRef(false);
  const planInicialAplicado = useRef(false);
  const enfocarModo = useRef(false);
  const resalteRef = useRef<{ nodos: Set<string>; aristas: Set<string> } | null>(null);
  const ladosRef = useRef<Map<string, "a" | "b" | "ambas"> | null>(null);
  const menuBtns = useRef<Record<MenuId, HTMLButtonElement | null>>({ vista: null, mas: null, vistas: null });
  const menuFoco = useRef<"primero" | "ultimo" | null>(null);
  const camaraPend = useRef<EstadoVista["camara"]>(undefined);
  const saltarCentro = useRef(false);
  const vistaPend = useRef<{ estado: EstadoVista; url: string } | null>(null);
  const vistasPend = useRef(false);
  const mini = useRef<HTMLCanvasElement>(null);
  const miniT = useRef<Encuadre | null>(null);
  const miniDrag = useRef(false);
  const presBtn = useRef<HTMLButtonElement>(null);
  const panoramaBtn = useRef<HTMLButtonElement>(null);
  const presFs = useRef(false);
  const wasPresent = useRef(false);
  const togglePresentRef = useRef<() => void>(() => {});
  const exitPresentRef = useRef<() => void>(() => {});

  const root = useRef<HTMLDivElement>(null);
  const barra = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const sigma = useRef<Sigma | null>(null);
  const graph = useRef<Graph | null>(null);
  // Sección elegida (una ?seccion inválida se ignora) y recorrido que está activo: el de la sección o el global.
  const sec = data?.view === "ros" ? data.sections?.find((s) => s.id === seccionId) : undefined;
  const secVariant = sec ? (showOld ? sec.old : sec) : undefined;
  const tour = data?.tour ?? [];
  const configObj = data?.configs.find((c) => c.id === config);
  // Recorrido activo: sección > configuración con recorrido propio > global.
  const activo = recorridoActivo({ global: tour, config: configObj, seccion: sec ?? null, enSeccion: secStep !== null });
  const steps = activo.pasos;
  const planFlow = data?.planFlowEdges ?? [];
  const planOn = showPlan && planDisponible({ planFlow: planFlow.length, seccion: sec?.id ?? null, config: configObj });
  const planRef = useRef(planOn);
  planRef.current = planOn;
  // Guard: nunca un índice fuera del recorrido activo (p. ej. al cambiar de configuración, sección o vista).
  const rawIdx = secStep !== null ? secStep : tourStep;
  const stepIdx = rawIdx !== null && steps.length ? Math.min(Math.max(rawIdx, 0), steps.length - 1) : null;
  const setStepIdx = secStep !== null ? setSecStep : setTourStep;
  const tourNode = stepIdx !== null ? steps[stepIdx]?.node ?? null : null;
  useEffect(() => {
    if (rawIdx !== null && !steps.length) { setTourStep(null); setSecStep(null); }
  }, [rawIdx, steps.length]);
  const state = useRef({ selected, hovered, tourNode });
  state.current = { selected, hovered, tourNode };
  const ramaRecorrido = view === "ros" ? ramas?.find((r) => r.id === rama && !r.principal)?.id : undefined;
  const recKey = claveRecorrido(projectId, view, activo.claveSeccion, ramaRecorrido);
  const tourSeen = claveRecorridoVisto(projectId, ramaRecorrido);
  const nav = useRef({ present, stepIdx, total: steps.length, setStepIdx });
  nav.current = { present, stepIdx, total: steps.length, setStepIdx };

  useEffect(() => {
    setHidratado(true);
    const coarse = matchMedia("(pointer: coarse)").matches;
    setTouch(coarse);
    setActive(!coarse);
    setFsOk(Boolean(document.fullscreenEnabled));
    // El botón de tema de Base.astro cambia data-theme: el grafo se vuelve a pintar con los colores del tema.
    const watcher = new MutationObserver(() => setTema((n) => n + 1));
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const onFs = () => {
      const on = document.fullscreenElement === root.current;
      setFs(on);
      // Salir de la pantalla completa nativa (p. ej. con Esc del navegador) también quita el modo presentación.
      if (!on && presFs.current) {
        presFs.current = false;
        setPresent(false);
      }
    };
    document.addEventListener("fullscreenchange", onFs);
    setMiniOn(minimapaVisible(storage.get(claveMinimapa), innerWidth));
    // Leyenda plegada por defecto en todas las pantallas (sin persistir).
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const escribiendo = Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
      const a = accionTecla({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, escribiendo }, nav.current.present);
      if (!a) return;
      // Con el foco en un botón o enlace, espacio conserva su función normal.
      if (e.key === " " && t && /^(BUTTON|A)$/.test(t.tagName)) return;
      e.preventDefault();
      const n = nav.current;
      if (a === "alternar") togglePresentRef.current();
      else if (a === "salir") exitPresentRef.current();
      else if (n.stepIdx !== null) {
        if (a === "siguiente" && n.stepIdx < n.total - 1) n.setStepIdx(n.stepIdx + 1);
        if (a === "anterior" && n.stepIdx > 0) n.setStepIdx(n.stepIdx - 1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      watcher.disconnect();
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, []);

  // Sincronización con el evento global de rama (wiki ↔ grafo y botón de volver a la principal).
  useEffect(() => {
    const onRama = (e: Event) => {
      const detail = (e as CustomEvent<{ proyecto?: string; id?: string }>).detail;
      const id = detail?.id;
      if (detail?.proyecto !== projectId || !id || (id !== principalId && !ramas?.some((r) => r.id === id))) return;
      // Elegir una rama descarta la inicialización del plan del enlace anterior, aun si sigue cargando.
      planInicialAplicado.current = true;
      ramaEnUrl.current = new URLSearchParams(location.search).get("rama") === id ? id : null;
      setEnlaceRamaRetirada(false);
      setAviso((actual) => (actual === AVISO_COPIAR_RETIRADA ? "" : actual));
      if (ramas?.length) setRama(id);
    };
    document.addEventListener("rama-codigo", onRama);
    return () => document.removeEventListener("rama-codigo", onRama);
  }, [projectId, ramas, principalId]);

  const cambiarRama = (nuevaId: string) => {
    const opciones = ramas?.length ? ramas : principalId ? [{ id: principalId, etiqueta: principalId, principal: true }] : [];
    if (!opciones.some((r) => r.id === nuevaId) || (nuevaId === rama && !enlaceRamaRetirada)) return;
    vistaPend.current = null;
    setTourStep(null);
    setSecStep(null);
    elegirRama(projectId, nuevaId, opciones);
  };

  // Datos de la vista y rama elegidas (JSON estático generado en el build).

  useEffect(() => {
    let cancelled = false;
    setCarga(null);
    fetch(urlVista)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        if (!cancelled) setCarga({ url: urlVista, data: d, error: null });
      })
      .catch((e) => {
        if (!cancelled) setCarga({ url: urlVista, data: null, error: String(e.message || e) });
      });
    return () => {
      cancelled = true;
    };
  }, [urlVista]);

  // Vista ROS: flechas nodo → nodo y columnas.
  const capas = data?.view === "ros" && Boolean(data.flowEdges);
  const nodeById = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data]);
  // El hardware toma el color cálido del vehículo (naranja en el UUV), como en su página de vanttec.com.
  const groupColor = useMemo(
    () => new Map((data?.groups ?? []).map((g) => [g.id, g.id === "hardware" ? cssVar("--p-warm", g.color) : g.color])),
    [data],
  );
  // Configuración donde se ven todos los nodos del recorrido (p. ej. el sub real).
  const tourConfig = useMemo(() => (data ? configDelRecorrido(data.configs, tour, data.nodes) : null), [data]);

  // Abre en la configuración del recorrido y lo muestra la primera vez.
  useEffect(() => {
    if (!capas || !data || initial.retirada || initial.seccion || inicioAplicado.current) return;
    inicioAplicado.current = true;
    if (initial.config === "all") return;
    if (!initial.config && config === "all") setConfig(configInicial(data.configs, tour, data.nodes));
    const delConfig = data.configs.find((c) => c.id === initial.config)?.tour?.length;
    estrenarRecorrido.current = Boolean(tour.length && tourConfig && !delConfig && !initial.node);
  }, [capas, data, tourSeen]);
  // Saber si ya se vio depende de la cuenta. Si mientras tanto la persona empezó a usar el grafo, no se la interrumpe.
  useEffect(() => {
    if (!propio || !data || !estrenarRecorrido.current) return;
    estrenarRecorrido.current = false;
    if (rawIdx === null && !selected && !seccionId && !comparar && !camino && !propio.get(tourSeen)) setTourStep(0);
  }, [propio, data, tourSeen]);

  // Al cambiar de rama, conserva ?node=/?config= si existen en la nueva rama; si no, los limpia.
  useEffect(() => {
    if (!data || data.view !== "ros") return;
    if (selected && !data.nodes.some((n) => n.id === selected)) setSelected(null);
    if (config !== "all" && !data.configs.some((c) => c.id === config)) setConfig("all");
    if (seccionId && !(data.sections ?? []).some((s) => s.id === seccionId)) setSeccionId(null);
    if (comparar && (!data.configs.some((c) => c.id === comparar[0]) || !data.configs.some((c) => c.id === comparar[1]))) setComparar(null);
    if (camino && ((camino.desde && !data.nodes.some((n) => n.id === camino.desde)) || (camino.hasta && !data.nodes.some((n) => n.id === camino.hasta)))) setCamino(null);
  }, [data]);

  // ?node= hacia un nodo solo-plan: inicializa en la primera carga ROS, no en cambios posteriores.
  useEffect(() => {
    if (!capas || !data || !initial.node || planInicialAplicado.current) return;
    planInicialAplicado.current = true;
    const cfg = initial.config ?? configInicial(data.configs, tour, data.nodes);
    const r = planInicialParaNodo({ nodo: nodeById.get(initial.node), planFlow: planFlow.length, seccion: initial.seccion, config: data.configs.find((c) => c.id === cfg) });
    if (r.showPlan) setShowPlan(true);
    if (r.config) setConfig(r.config);
  }, [capas, data]);

  // Comparar: unión de las dos configuraciones, clasificada por lado.
  const comparacion = useMemo(
    () => (data?.view === "ros" && comparar ? compararConfigs(data.nodes, data.edges, comparar[0], comparar[1]) : null),
    [data, comparar],
  );
  ladosRef.current = comparacion?.lado ?? null;

  // Qué se ve con los filtros actuales. Un topic o servicio solo se muestra si algún nodo visible lo usa,
  // para que al ocultar el legado no queden topics sueltos. En el diseño A los topics no son nodos.
  const visiblesReales = useMemo(() => {
    const ids = new Set<string>();
    if (!data) return ids;
    // Con sección: solo su núcleo, canales y contexto (la variante con legado si "mostrar legado" está activo).
    if (secVariant) {
      const inSec = new Set([...secVariant.core, ...secVariant.channels, ...secVariant.context]);
      for (const n of data.nodes) if (inSec.has(n.id) && !hiddenGroups.has(n.group) && !ocultoPorEstado(n, filtros) && (!capas || OWNERS.has(n.kind))) ids.add(n.id);
      return ids;
    }
    if (comparacion) {
      for (const id of comparacion.lado.keys()) {
        const n = nodeById.get(id);
        if (n && !hiddenGroups.has(n.group) && (!capas || OWNERS.has(n.kind))) ids.add(id);
      }
      return ids;
    }
    const passes = (n: GraphNode) => {
      if (hiddenGroups.has(n.group) || n.soloPlan) return false;
      if (config === "all" && ocultoPorEstado(n, filtros)) return false;
      if (config !== "all" && !n.configs.includes(config)) return false;
      return true;
    };
    for (const n of data.nodes) if (OWNERS.has(n.kind) && passes(n)) ids.add(n.id);
    if (capas) return ids;
    for (const e of data.edges) {
      for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) {
        const other = nodeById.get(b);
        if (ids.has(a) && other && !OWNERS.has(other.kind) && passes(other)) ids.add(b);
      }
    }
    return ids;
  }, [data, config, hiddenGroups, filtros, capas, secVariant, comparacion, nodeById]);
  const visibleIds = useMemo(() => {
    if (!capas || !planOn || secVariant || comparacion) return visiblesReales;
    return new Set([...idsConPlan(visiblesReales, planFlow, true)].filter((id) => !hiddenGroups.has(nodeById.get(id)?.group ?? "")));
  }, [visiblesReales, capas, planOn, secVariant, comparacion, planFlow, hiddenGroups, nodeById]);
  const resumenU5 = useMemo(() => {
    if (!mapasV02 || !data) return null;
    const nodosU5 = data.nodes.filter((n) => visibleIds.has(n.id));
    const visibles = (e: { source: string; target: string }) => visibleIds.has(e.source) && visibleIds.has(e.target);
    const comparten = (e: { source: string; target: string }) =>
      !comparacion || compartenConfiguracion(comparacion.lado.get(e.source), comparacion.lado.get(e.target));
    const reales = (e: { source: string; target: string }) =>
      visiblesReales.has(e.source) && visiblesReales.has(e.target) && comparten(e);
    const flujo = data.flowEdges ?? data.edges;
    const principales = capas ? flujo : data.edges;
    const previstos = planOn ? (capas ? data.planFlowEdges : data.planEdges) ?? [] : [];
    return {
      nodes: nodosU5,
      edgeDot: [...principales.filter(reales), ...previstos.filter((e) => visibles(e) && comparten(e))],
      edgeCircuito: flujo.filter(reales),
    };
  }, [mapasV02, data, visibleIds, visiblesReales, capas, planOn, comparacion]);
  const visibleRef = useRef(visibleIds);
  visibleRef.current = visibleIds;
  // Con pocos nodos se ven todas las etiquetas y más grandes.
  const pocos = visibleIds.size > 0 && visibleIds.size <= POCOS_NODOS;
  const pocosRef = useRef(pocos);
  pocosRef.current = pocos;
  const letra = present ? 18 : pocos ? LETRA_POCOS : 12;
  // Camino entre nodos: solo por lo que existe en la configuración y los filtros actuales.
  const ruta = useMemo(() => {
    if (!data || data.view !== "ros" || !camino?.desde || !camino.hasta) return null;
    const permitidos = miembrosConfig(data.nodes, data.edges, config, filtros);
    return caminoMasCorto(data.nodes, data.edges, camino.desde, camino.hasta, permitidos);
  }, [data, camino, config, filtros]);
  const resalte = useMemo(() => {
    if (!data || !ruta) return null;
    const nodos = new Set(capas ? ruta.pasos.filter((id) => OWNERS.has(nodeById.get(id)?.kind ?? "")) : ruta.pasos);
    if (!capas) return { nodos, aristas: new Set(aristasCamino(ruta.pasos, data.edges)) };
    // Por capas las flechas van entre dueños: las de dueños consecutivos del camino.
    const flechas = new Set((data.flowEdges ?? []).map((e) => `${e.source}>${e.target}`));
    const duenos = ruta.pasos.filter((id) => nodos.has(id));
    const aristas = new Set<string>();
    for (let i = 0; i + 1 < duenos.length; i++) for (const k of [`${duenos[i]}>${duenos[i + 1]}`, `${duenos[i + 1]}>${duenos[i]}`]) if (flechas.has(k)) aristas.add(k);
    return { nodos, aristas };
  }, [data, ruta, capas, nodeById]);
  resalteRef.current = resalte;
  const contextRef = useRef(new Set<string>());
  contextRef.current = new Set(secVariant?.context ?? []);
  const visible = (n: GraphNode | undefined) => Boolean(n && visibleRef.current.has(n.id));

  // Crea el renderer una vez por vista; los filtros solo cambian los reducers y hacen refresh().
  useEffect(() => {
    if (!data || !container.current) return;
    const g = new Graph({ multi: true, type: "directed" });
    for (const n of data.nodes) {
      const est = estiloEstado(n.status, groupColor.get(n.group) ?? "#888");
      g.addNode(n.id, { x: n.x, y: n.y, size: n.size, label: est.prefijo + n.label, color: n.status === "roto" ? BROKEN : est.color });
    }
    const edgeList = capas ? data.flowEdges! : data.edges;
    edgeList.forEach((e, i) => {
      if (g.hasNode(e.source) && g.hasNode(e.target)) g.addEdgeWithKey(`e${i}`, e.source, e.target, { size: capas ? 1 : 0.8, label: e.label ?? undefined });
    });
    // Aristas de la capa plan: están en el grafo, pero el reducer las oculta mientras el plan no esté activo.
    if (capas) {
      (data.planFlowEdges ?? []).forEach((e, i) => {
        if (g.hasNode(e.source) && g.hasNode(e.target)) g.addEdgeWithKey(`p${i}`, e.source, e.target, { size: 1.6, label: e.label ?? undefined, plan: true });
      });
    }
    graph.current = g;

    const dark = isDark();
    const el = container.current;
    const narrow = isNarrow(el);
    const faded = dark ? "#1b2a63" : "#e3e8ee";
    // Colores sólidos ya mezclados con el fondo: Sigma pinta las líneas sin respetar bien el alfa.
    const edgeColor = projectId === "uuv" ? (dark ? "#283863" : "#cfd8e4") : capas ? (dark ? "#344a86" : "#c3ccd7") : dark ? "#26397a" : "#d3dbe4";
    const edgeFaded = dark ? "#121d55" : "#eef2f6";
    const accent = cssVar("--accent", dark ? "#49c1d2" : "#0b7a8a");
    const edgeFocus = accent;
    const planColor = cssVar("--plan", dark ? "#b69cf0" : "#6d3fc0");
    const flow = overlay.current;
    let cancelled = false;
    let renderer: Sigma | null = null;
    let raf = 0;
    let onScreen = true;
    let io: IntersectionObserver | null = null;
    // Fase al azar por conexión para que los puntos no salgan todos a la vez.
    const phase = new Map<string, number>();
    g.forEachEdge((id) => phase.set(id, Math.random()));
    const focusOf = () => state.current.hovered ?? state.current.selected ?? state.current.tourNode;

    const tick = (now: number) => {
      raf = 0;
      const r = renderer;
      const ctx = flow?.getContext("2d");
      if (cancelled || !r || !flow || !ctx || !onScreen) return;
      const dpr = devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (flow.width !== Math.round(w * dpr) || flow.height !== Math.round(h * dpr)) {
        flow.width = Math.round(w * dpr);
        flow.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const focus = focusOf();
      const color = dark ? FLOW.dark : FLOW.light;
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      const t = now / 1000;
      g.forEachEdge((id, attrs, s, tg) => {
        if (attrs.plan) return;
        if (!visible(nodeById.get(s)) || !visible(nodeById.get(tg))) return;
        const on = Boolean(focus && (s === focus || tg === focus));
        if (focus && !on) return;
        const a = r.getNodeDisplayData(s);
        const b = r.getNodeDisplayData(tg);
        if (!a || !b) return;
        const p = r.framedGraphToViewport(a);
        const q = r.framedGraphToViewport(b);
        const len = Math.hypot(q.x - p.x, q.y - p.y);
        if (len < 4) return;
        // Velocidad constante en pantalla: las conexiones largas tardan más.
        const duration = Math.max(0.9, len / (on ? 110 : 60));
        const count = on ? Math.min(4, 1 + Math.floor(len / 120)) : 1;
        ctx.globalAlpha = on ? 1 : 0.8;
        ctx.shadowBlur = on ? 10 : 4;
        for (let k = 0; k < count; k++) {
          const f = (t / duration + phase.get(id)! + k / count) % 1;
          ctx.beginPath();
          ctx.arc(p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f, on ? 3.2 : 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!raf && !reducedMotion()) raf = requestAnimationFrame(tick);
    };
    // Sigma usa WebGL al importarse: se carga solo en el navegador.
    import("sigma").then(({ default: Sigma }) => {
      if (cancelled) return;
      renderer = new Sigma(g, el, {
        defaultEdgeType: capas ? "arrow" : "line",
        renderEdgeLabels: capas,
        edgeLabelColor: { color: dark ? "#a8b6d3" : "#5a6878" },
        edgeLabelSize: 11,
        edgeLabelFont: "ui-monospace, monospace",
        labelColor: { color: dark ? "#eef3fb" : "#0f1b2a" },
        labelFont: "system-ui, sans-serif",
        labelSize: 12,
        // A tiene pocos nodos: todas las etiquetas. B en teléfono: solo las de los nodos grandes.
        labelDensity: capas ? 1 : narrow ? 0.5 : 1,
        labelGridCellSize: capas ? 60 : 100,
        labelRenderedSizeThreshold: capas ? 0 : narrow ? 9 : 4,
        zIndex: true,
        // Margen para que la etiqueta del último nodo (a su derecha) no se corte en el borde.
        stagePadding: capas ? 70 : 30,
        defaultDrawNodeHover: drawHover(dark, accent),
        minCameraRatio: 0.08,
        maxCameraRatio: 4,
        nodeReducer: (id, base) => {
          const raw = pocosRef.current ? { ...base, forceLabel: true } : base;
          const n = nodeById.get(id);
          if (!visible(n)) return { ...raw, hidden: true };
          // Nodo que solo existe en el plan: color de aviso y "(plan)" en la etiqueta, para no depender del color.
          let attrs = n?.soloPlan ? { ...raw, color: planColor, label: `${raw.label} (plan)`, forceLabel: true } : raw;
          // Comparar: color y ícono por lado (el ícono se antepone a la etiqueta: no depende solo del color).
          const lado = ladosRef.current?.get(id);
          if (lado) {
            const est = estiloComparar(lado);
            attrs = { ...attrs, color: est.color, label: `${est.icono} ${raw.label}`, forceLabel: true };
          }
          // Camino: sus nodos resaltados y el resto atenuado.
          const res = resalteRef.current;
          if (res) {
            if (res.nodos.has(id)) return { ...attrs, highlighted: true, zIndex: 2, forceLabel: true };
            return { ...attrs, color: faded, label: capas ? attrs.label : "", forceLabel: false, zIndex: 0 };
          }
          // Contexto de la sección: chico, gris y sin etiqueta salvo que esté enfocado o junto al nodo enfocado.
          const ctx = contextRef.current.has(id);
          const estilo = ctx ? { ...attrs, size: attrs.size * 0.7, color: dark ? CONTEXT.dark : CONTEXT.light, label: "" } : attrs;
          const focus = focusOf();
          if (!focus || !g.hasNode(focus)) return estilo;
          if (id === focus) return { ...estilo, label: attrs.label, highlighted: true, zIndex: 2, forceLabel: true };
          if (g.areNeighbors(id, focus)) return { ...estilo, label: attrs.label, zIndex: 1, forceLabel: true };
          return { ...estilo, color: faded, label: capas ? estilo.label : "", zIndex: 0 };
        },
        edgeReducer: (id, attrs) => {
          const [s, t] = g.extremities(id);
          if (!visible(nodeById.get(s)) || !visible(nodeById.get(t))) return { ...attrs, hidden: true };
          if (attrs.plan) {
            if (!planRef.current) return { ...attrs, hidden: true };
            // Etiqueta solo al enfocar (como el resto de aristas); el "plan · " distingue por texto, no solo por color.
            const f = focusOf();
            const enfocada = Boolean(f && (s === f || t === f));
            return { ...attrs, type: "arrow", color: planColor, size: 1.6, label: enfocada ? etiquetaPlan(attrs.label) : undefined, zIndex: 1 };
          }
          const res = resalteRef.current;
          if (res) {
            const [a, b] = [s, t];
            if (res.aristas.has(`${a}>${b}`)) return { ...attrs, type: "arrow", color: edgeFocus, size: 3, zIndex: 2 };
            return { ...attrs, color: edgeFaded, label: undefined };
          }
          const focus = focusOf();
          // El nombre del topic solo aparece en las flechas del nodo enfocado, para no llenar el dibujo de texto.
          if (!focus) return { ...attrs, color: edgeColor, size: projectId === "uuv" ? 0.85 : attrs.size, label: undefined };
          if (s === focus || t === focus) return { ...attrs, type: "arrow", color: edgeFocus, size: 2.4, zIndex: 1 };
          return { ...attrs, color: edgeFaded, label: undefined };
        },
      });
      renderer.on("enterNode", ({ node }) => setHovered(node));
      renderer.on("leaveNode", () => setHovered(null));
      renderer.on("clickNode", ({ node }) => {
        volverDeDetalleU5.current = null;
        // Sigma dibuja en canvas; dale foco al área para que Escape llegue desde un clic con ratón.
        container.current?.focus({ preventScroll: true });
        setTourStep(null);
        setSecStep(null);
        setSelected(node);
      });
      renderer.on("clickStage", () => setSelected(null));
      sigma.current = renderer;
      // Solo se anima mientras el grafo está en pantalla.
      io = new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        if (onScreen) start();
      });
      io.observe(el);
      start();
      setReady((n) => n + 1);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      io?.disconnect();
      flow?.getContext("2d")?.clearRect(0, 0, flow.width, flow.height);
      renderer?.kill();
      sigma.current = null;
    };
  }, [data, capas, tema]);

  // Al cambiar el filtro: posiciones del layout de ese filtro (calculado en el build) y encuadre de lo visible.
  // En teléfono, el diseño A gira las columnas para que el dato baje de arriba abajo, y el alto del lienzo se ajusta
  // a la forma del dibujo para no dejar huecos.
  useEffect(() => {
    const r = sigma.current;
    const g = graph.current;
    const el = container.current;
    if (!r || !g || !data || !el) return;
    const key = claveLayout({ seccion: sec?.id ?? null, showOld, config, plan: planOn });
    const narrow = isNarrow(el);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of data.nodes) {
      let xy = (capas && n.pos?.[`capas:${key}`]) || n.pos?.[key];
      // Girado, las filas pasan a ser horizontales: se separan más porque el teléfono es angosto y las etiquetas
      // van a la derecha de cada nodo.
      if (xy && capas && narrow) xy = [xy[1] * 4, -xy[0]];
      g.mergeNodeAttributes(n.id, { x: xy ? xy[0] : n.x, y: xy ? xy[1] : n.y });
      if (!visibleIds.has(n.id)) continue;
      const { x, y } = g.getNodeAttributes(n.id);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    // El alto fijado para otro ancho o antes de la pantalla completa no cuenta: se mide el del CSS.
    const escenario = el.parentElement;
    const fijado = escenario?.style.height ?? "";
    if (escenario) escenario.style.height = "";
    const altoLibre = el.clientHeight;
    if (escenario) escenario.style.height = fijado;
    const alto = narrow && !fs && !present ? altoPocos(visibleIds.size, innerHeight * 0.62) : altoLibre;
    const vista = encuadrarPocos(
      data.nodes.filter((n) => visibleIds.has(n.id)).map((n) => {
        const { x, y, size, label } = g.getNodeAttributes(n.id);
        return { id: n.id, x, y, size, label: n.soloPlan ? `${label} (plan)` : comparacion ? `${label}  ` : label };
      }),
      { ancho: el.clientWidth, alto, padding: capas ? 70 : 30, letra },
    );
    if (vista) {
      for (const [id, [x, y]] of vista.posiciones) g.mergeNodeAttributes(id, { x, y });
      r.setCustomBBox(vista.caja);
      setStageHeight(narrow && !fs && !present ? alto : null);
    } else if (Number.isFinite(x0)) {
      // Con el plan se abre el encuadre (más a la derecha, donde van las etiquetas, y arriba/abajo por la banda plan).
      const mx = planOn ? (x1 - x0 || 1) * 0.02 : 0;
      const my = planOn ? (y1 - y0 || 1) * 0.12 : 0;
      r.setCustomBBox({ x: [x0 - mx * 0.5, x1 + mx * 1.5], y: [y0 - my, y1 + my] });
      if (narrow) {
        const aspect = (y1 - y0 || 1) / (x1 - x0 || 1);
        // Tope de 62 % del alto: deja lugar a la tarjeta del recorrido y a la barra del navegador.
        setStageHeight(Math.round(Math.min(innerHeight * 0.62, Math.max(340, el.clientWidth * aspect * 1.1 + 60))));
      } else setStageHeight(null);
    }
    r.getCamera().setState({ x: 0.5, y: 0.5, ratio: 1, angle: 0 });
    // Vista guardada con cámara: se aplica después del reset y el centrado del nodo no la pisa.
    if (camaraPend.current) {
      r.getCamera().setState({ ...camaraPend.current, angle: 0 });
      saltarCentro.current = true;
      setTimeout(() => { camaraPend.current = undefined; }, 400);
    }
    r.refresh();
    // Si el primer dibujo cae justo cuando Sigma termina de montarse se pierde: se repite en el siguiente cuadro.
    const frame = requestAnimationFrame(() => r.refresh());
    return () => cancelAnimationFrame(frame);
  }, [visibleIds, ready, planOn, camTick, fs, present, anchoTick]);

  // Sigma no se entera solo de que cambió el alto del contenedor.
  useEffect(() => {
    const r = sigma.current;
    if (!r) return;
    r.resize();
    r.getCamera().setState({ x: 0.5, y: 0.5, ratio: 1, angle: 0 });
    if (camaraPend.current) r.getCamera().setState({ ...camaraPend.current, angle: 0 });
    r.refresh();
  }, [stageHeight, fs, present, anchoTick]);

  // Al girar el teléfono cambian el alto y el encuadre. Solo se mira el ancho: el alto lo fija el propio grafo y observarlo
  // haría un ciclo. En un lienzo ancho con muchos nodos basta con lo que ya hace Sigma, y se conserva la vista.
  useEffect(() => {
    const el = container.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let ancho = el.clientWidth;
    let angosto = isNarrow(el);
    const observador = new ResizeObserver(() => {
      if (!cambiaElAncho(ancho, el.clientWidth)) return;
      const rehacer = pocosRef.current || angosto || isNarrow(el);
      ancho = el.clientWidth;
      angosto = isNarrow(el);
      if (rehacer) setAnchoTick((n) => n + 1);
    });
    observador.observe(el);
    return () => observador.disconnect();
  }, []);

  useEffect(() => {
    // Las refs se actualizan antes de repintar, en el mismo efecto, para que los reducers lean el valor nuevo.
    resalteRef.current = resalte;
    ladosRef.current = comparacion?.lado ?? null;
    sigma.current?.refresh({ skipIndexation: true });
  }, [selected, hovered, tourStep, secStep, planOn, resalte, comparacion]);

  useEffect(() => {
    if (!data) return;
    if (enlaceRamaRetirada && view === "ros") {
      // Al volver de Páginas sigue pendiente confirmar la rama. Restaura el enlace ROS
      // sin reusar ni el contexto retirado ni el nodo de la wiki.
      if (new URLSearchParams(location.search).get("vista") === "paginas" && initial.ramaRetirada !== null) {
        const q = new URLSearchParams(sinContextoRama(location.search));
        q.delete("vista");
        q.set("rama", initial.ramaRetirada);
        reemplazarParametros(q);
      }
      return;
    }
    writeParams(view, config, selected, sec?.id ?? null, filtros, comparar, camino, ramaEnUrl.current);
  }, [view, config, selected, data, sec, filtros, comparar, camino, enlaceRamaRetirada]);

  // Abre el modo que pida el enlace (comparar gana a camino); los ids se validan contra la configuración y los nodos.
  useEffect(() => {
    if (!data || data.view !== "ros" || modoAplicado.current) return;
    modoAplicado.current = true;
    const configIds = data.configs.map((c) => c.id);
    const ids = new Set(data.nodes.map((n) => n.id));
    const modo = modoInicialUrl(initial.search, configIds, ids);
    if (modo?.tipo === "comparar") setComparar(leerCompararUrl(initial.search, configIds));
    else if (modo?.tipo === "camino") setCamino(leerCaminoUrl(initial.search, ids));
    if (modo) { setTourStep(null); setSecStep(null); setSeccionId(null); }
  }, [data]);

  // Al elegir un nodo (también desde ?node=) la cámara lo centra. En el recorrido no se mueve: se ve todo el camino
  // y solo cambia lo resaltado.
  useEffect(() => {
    const r = sigma.current;
    if (!r || !selected || !graph.current?.hasNode(selected) || saltarCentro.current) return;
    const pos = r.getNodeDisplayData(selected);
    if (!pos) return;
    // Con pocos nodos, si ya se ve no se mueve: sacaría otro de la pantalla.
    const { width, height } = r.getDimensions();
    if (pocosRef.current && !fueraDeVista(r.framedGraphToViewport(pos), r.scaleSize(pos.size), width, height)) return;
    r.getCamera().animate({ x: pos.x, y: pos.y }, { duration: reducedMotion() ? 0 : 400 });
  }, [selected, ready]);
  // Después de los demás efectos de cada commit: el salto del centrado solo vale para ese commit.
  useEffect(() => {
    saltarCentro.current = false;
  });

  // Guarda el paso en cada cambio; así se puede retomar tras recargar. Sin saber la cuenta queda en cola, en orden con endTour.
  useEffect(() => {
    if (data && stepIdx !== null && steps.length) conPropio((alm) => guardarPaso(alm, recKey, stepIdx, steps.length));
  }, [propio, data, stepIdx, steps.length, recKey]);

  // Paso a retomar del recorrido que ofrece la barra (global o de la sección); se lee tras hidratar.
  useEffect(() => {
    const total = activo.pasos.length;
    setSaved(propio && total ? pasoGuardado(propio, recKey, total) : null);
  }, [propio, recKey, activo.pasos.length, tourStep, secStep]);

  // Minimapa: canvas propio con las posiciones ya calculadas; un solo rAF pendiente.
  useEffect(() => {
    const r = sigma.current;
    const g = graph.current;
    const cv = mini.current;
    const el = container.current;
    if (!r || !g || !cv || !el || !miniOn) return;
    const pts: { x: number; y: number; color: string }[] = [];
    g.forEachNode((id, a) => {
      if (visibleIds.has(id)) pts.push({ x: a.x, y: a.y, color: a.color });
    });
    const t = encuadre(pts, MINI_W, MINI_H, 8);
    miniT.current = t;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = MINI_W * dpr;
    cv.height = MINI_H * dpr;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, MINI_W, MINI_H);
      for (const p of pts) {
        const [px, py] = aMinimapa(t, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      const a = r.viewportToGraph({ x: 0, y: 0 });
      const b = r.viewportToGraph({ x: el.clientWidth, y: el.clientHeight });
      const v = rectVista(t, { x0: a.x, y0: a.y, x1: b.x, y1: b.y }, MINI_W, MINI_H);
      ctx.strokeStyle = cssVar("--accent", "#49c1d2");
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fillRect(v.x, v.y, v.w, v.h);
      ctx.globalAlpha = 1;
      ctx.strokeRect(v.x + 0.75, v.y + 0.75, Math.max(0, v.w - 1.5), Math.max(0, v.h - 1.5));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    r.getCamera().on("updated", schedule);
    schedule();
    return () => {
      r.getCamera().off("updated", schedule);
      cancelAnimationFrame(frame);
    };
  }, [ready, miniOn, tema, visibleIds, present, anchoTick]);

  const miniGo = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = sigma.current;
    const t = miniT.current;
    if (!r || !t) return;
    const box = e.currentTarget.getBoundingClientRect();
    const [gx, gy] = aGrafo(t, ((e.clientX - box.left) * MINI_W) / (box.width || MINI_W), ((e.clientY - box.top) * MINI_H) / (box.height || MINI_H));
    const f = r.viewportToFramedGraph(r.graphToViewport({ x: gx, y: gy }));
    r.getCamera().setState({ x: f.x, y: f.y });
  };
  const toggleMini = () => {
    storage.set(claveMinimapa, miniOn ? "0" : "1");
    setMiniOn(!miniOn);
  };

  const enterPresent = () => {
    setPresent(true);
    setSelected(null);
    if (fsOk && root.current?.requestFullscreen) {
      presFs.current = true;
      void root.current.requestFullscreen().catch(() => { presFs.current = false; });
    }
    if (stepIdx === null && !comparar && !camino) {
      if (sec && sec.tour.length) startSecTour(saved ?? 0);
      else if (capas && activo.pasos.length) startTour(saved ?? 0);
    }
  };
  const exitPresent = () => {
    presFs.current = false;
    setPresent(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  togglePresentRef.current = () => (nav.current.present ? exitPresent() : enterPresent());
  exitPresentRef.current = exitPresent;
  useEffect(() => {
    // El foco vuelve al botón al salir y pasa a "Salir" al entrar.
    if (wasPresent.current && !present) menuBtns.current.mas?.focus();
    if (present) root.current?.querySelector<HTMLElement>(".rg-exit")?.focus();
    wasPresent.current = present;
  }, [present]);

  // Sin scroll de la página de fondo mientras se presenta; también se limpia al desmontar.
  useEffect(() => {
    if (!present) return;
    document.documentElement.classList.add("rg-no-scroll");
    return () => document.documentElement.classList.remove("rg-no-scroll");
  }, [present]);

  // Etiquetas más grandes en presentación y con pocos nodos.
  useEffect(() => {
    const r = sigma.current;
    if (!r) return;
    r.setSetting("labelSize", letra);
    r.refresh();
  }, [letra, ready]);

  // Modos Comparar y Camino: se excluyen entre sí y con el recorrido, la sección y el Panorama.
  const prepararModo = () => {
    setTourStep(null);
    setSecStep(null);
    setSeccionId(null);
    setPanoramaOn(false);
    setSelected(null);
    enfocarModo.current = true;
  };
  const entrarComparar = () => {
    if (!data || data.configs.length < 2) return;
    prepararModo();
    setCamino(null);
    const vigentes = data.configs.filter((c) => !c.legado);
    const primera = vigentes[0] ?? data.configs[0];
    const segunda = vigentes.find((c) => c.id !== primera.id) ?? data.configs.find((c) => c.id !== primera.id)!;
    setComparar([primera.id, segunda.id]);
  };
  const entrarCamino = () => {
    prepararModo();
    setComparar(null);
    setCamino({ desde: null, hasta: null });
  };
  const salirComparar = () => {
    setComparar(null);
    menuBtns.current.vista?.focus();
  };
  const salirCamino = () => {
    setCamino(null);
    menuBtns.current.vista?.focus();
  };
  const hayModo = Boolean(comparar || camino);
  const nombreConfig = (id: string) => data?.configs.find((c) => c.id === id)?.label ?? id;
  // Enfoca el elemento (o el primer visible que lo toca, si es un topic que la vista por capas no dibuja).
  const irA = (id: string) => {
    if (!data) return;
    const dest = destinoBusqueda(id, data.edges, visibleIds);
    if (dest) setSelected(dest);
  };
  useEffect(() => {
    // Al entrar desde el menú, el foco pasa al primer control del panel.
    if (!hayModo || !enfocarModo.current) return;
    enfocarModo.current = false;
    root.current?.querySelector<HTMLElement>(".rg-comparar select, .rg-camino input")?.focus();
  }, [comparar === null, camino === null]);

  const camera = (action: "in" | "out" | "reset") => {
    const c = sigma.current?.getCamera();
    if (!c) return;
    const duration = reducedMotion() ? 0 : 250;
    if (action === "in") c.animatedZoom({ duration });
    if (action === "out") c.animatedUnzoom({ duration });
    if (action === "reset") c.animatedReset({ duration });
  };

  const toggleGroup = (id: string) =>
    setHiddenGroups((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const startTour = (from = 0) => {
    setComparar(null);
    setCamino(null);
    setSelected(null);
    setSecStep(null);
    // El recorrido de una configuración no cambia la configuración; el global va a la que muestra todos sus nodos.
    if (activo.tipo === "global" && tourConfig && config !== tourConfig) setConfig(tourConfig);
    setTourStep(from);
  };
  const endTour = () => {
    // Solo el recorrido global se marca como visto; el de una sección se puede repetir sin efectos.
    conPropio((alm) => {
      if (activo.tipo === "global") alm.set(tourSeen, "1");
      borrarPaso(alm, recKey);
    });
    setTourStep(null);
    setSecStep(null);
    camera("reset");
  };
  // Elegir una sección vuelve a "todas" las configuraciones; elegir una configuración quita la sección.
  const pickSection = (id: string) => {
    if (id) { setComparar(null); setCamino(null); }
    setSelected(null);
    setTourStep(null);
    setSecStep(null);
    setSeccionId(id || null);
    if (id) setConfig("all");
  };
  const startSecTour = (from = 0) => {
    setComparar(null);
    setCamino(null);
    setSelected(null);
    setTourStep(null);
    setSecStep(from);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen?.().catch(() => {});
  };

  // PNG: se redibuja y, en el mismo turno (antes de que el navegador limpie el búfer de WebGL), se combinan las capas
  // de Sigma sobre el fondo del tema. Se descarga con un blob: local, sin red.
  const exportPng = () => {
    const r = sigma.current;
    if (!r) return;
    r.refresh({ skipIndexation: true });
    const layers = Object.entries(r.getCanvases()).filter(([name]) => name !== "mouse");
    const first = layers[0]?.[1];
    if (!first) return;
    const out = document.createElement("canvas");
    out.width = first.width;
    out.height = first.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = cssVar("--surface", isDark() ? "#0a1646" : "#ffffff");
    ctx.fillRect(0, 0, out.width, out.height);
    for (const [, canvas] of layers) ctx.drawImage(canvas, 0, 0, out.width, out.height);
    out.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectId}-grafo${sec ? `-${sec.id}` : ""}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  };

  // Copia el enlace al nodo abierto (la URL ya lleva ?node= y, si hay, ?seccion=; la actualiza el efecto de writeParams).
  const copyLink = async () => {
    if (view === "ros" && enlaceRamaRetirada) {
      setAviso(AVISO_COPIAR_RETIRADA);
      return;
    }
    try {
      const url = new URL(location.href);
      if (view === "ros") {
        const id = rama ?? principalId;
        if (id) url.searchParams.set("rama", id);
      } else url.searchParams.delete("rama");
      await navigator.clipboard.writeText(url.href);
      setAviso("Enlace copiado");
    } catch {
      setAviso("No se pudo copiar el enlace");
    }
    setTimeout(() => setAviso(""), 2500);
  };

  // Buscador (combobox): nodos visibles y los topics/servicios que los tocan, con tipo y paquete.
  // Un solo cálculo de candidatos: lo usan el buscador de la barra y los de origen/destino del camino.
  const candidatos = useMemo(() => (data ? candidatosBusqueda(data.nodes, data.edges, visibleIds) : []), [data, visibleIds]);
  const resultados = useMemo(() => filtrarBusqueda(candidatos, query), [candidatos, query]);
  const listaAbierta = comboOpen && query.trim() !== "";
  const comboListId = `rg-combo-lista-${projectId}`;
  const elegirResultado = (it: ItemBusqueda) => {
    if (!data) return;
    const dest = destinoBusqueda(it.id, data.edges, visibleIds);
    if (!dest) return;
    setTourStep(null);
    setSecStep(null);
    setSelected(dest);
    setQuery("");
    setComboOpen(false);
    setComboIdx(0);
  };
  const teclaCombo = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Con la lista abierta solo la cierra; con texto y lista cerrada lo borra; si no, deja pasar el Esc.
      if (listaAbierta) { e.preventDefault(); e.stopPropagation(); setComboOpen(false); }
      else if (query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!query.trim()) return;
      e.preventDefault();
      if (!listaAbierta) { setComboOpen(true); return; }
      const n = navegarLista(e.key, comboIdx, resultados.length);
      if (n !== null && n >= 0) setComboIdx(n);
      return;
    }
    if (e.key === "Enter" && listaAbierta && resultados[comboIdx]) {
      e.preventDefault();
      elegirResultado(resultados[comboIdx]);
    }
  };

  // Menús desplegables de la barra ("Vista", "Vistas", "Más"): uno abierto a la vez, foco en los ítems.
  const menuPanelId = (id: MenuId) => `rg-menu-${id}-${projectId}`;
  const menuBtnId = (id: MenuId) => `rg-menubtn-${id}-${projectId}`;
  const itemsMenu = (id: MenuId) => Array.from(root.current?.querySelectorAll<HTMLElement>(`[data-menu="${id}"] [role^="menuitem"]`) ?? []);
  const rv = (k: string) => ({ tabIndex: menuItem === k ? 0 : -1, onFocus: () => setMenuItem(k) });
  const abrirMenu = (id: MenuId, donde: "primero" | "ultimo") => {
    menuFoco.current = donde;
    setMenuItem("");
    setMenu(id);
  };
  const cerrarMenu = (devolverFoco: boolean) => {
    const m = menu;
    setMenu(null);
    setGuardando(null);
    setRenombrando(null);
    setAvisoVistas("");
    if (devolverFoco && m) menuBtns.current[m]?.focus();
  };
  const alternarMenu = (id: MenuId) => (menu === id ? cerrarMenu(false) : abrirMenu(id, "primero"));
  // Ítem de acción: ejecuta y cierra el menú devolviendo el foco a su botón.
  const accion = (fn: () => void) => () => { cerrarMenu(true); fn(); };
  const teclaMenu = (id: MenuId) => (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (menu !== id) {
      if (t === menuBtns.current[id] && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        abrirMenu(id, e.key === "ArrowUp" ? "ultimo" : "primero");
      }
      return;
    }
    const a = accionMenu(e.key);
    if (a === "cerrar") {
      // Esc cierra solo el menú: no sale de la presentación ni cierra el Panorama ni el panel.
      e.preventDefault();
      e.stopPropagation();
      cerrarMenu(true);
      return;
    }
    // Tab cierra sin quitar el foco al siguiente control (el cambio de foco ocurre antes de ocultar el menú).
    if (a === "salir") { setTimeout(() => setMenu(null), 0); return; }
    if (t.tagName === "INPUT") return;
    // Enter y espacio activan el botón enfocado de forma nativa.
    const items = itemsMenu(id);
    const n = navegarLista(e.key, items.indexOf(t), items.length);
    if (n !== null) { e.preventDefault(); items[n]?.focus(); }
  };
  useEffect(() => {
    if (!menu || !menuFoco.current) return;
    const items = itemsMenu(menu);
    (menuFoco.current === "ultimo" ? items[items.length - 1] : items[0])?.focus();
    menuFoco.current = null;
  }, [menu]);
  // Clic o toque fuera del menú lo cierra; el listener solo existe mientras hay un menú abierto.
  useEffect(() => {
    if (!menu) return;
    const fuera = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.(".rg-menu")) {
        setMenu(null);
        setGuardando(null);
        setRenombrando(null);
      }
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [menu]);

  // Panorama: al abrirlo el foco pasa a la primera caja (Esc lo cierra y devuelve el foco a su botón).
  useEffect(() => {
    if (panoramaOn) root.current?.querySelector<HTMLElement>(".rg-panorama-caja")?.focus();
  }, [panoramaOn]);

  // Sincronización en vivo entre pestañas del mismo proyecto cuando cambia localStorage.
  useEffect(() => {
    if (!propio) return;
    setVistas(leerVistasProyecto(propio, projectId, principalId));
    const onStorage = (ev: StorageEvent) => {
      const clave = ev.key === null ? null : claveSinCuenta(document, ev.key) ?? "";
      if (esClaveVistasProyecto(projectId, clave)) setVistas(leerVistasProyecto(propio, projectId, principalId));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [propio, projectId, principalId]);

  // Vistas guardadas (localStorage vía almacenSeguro; lo leído ya viene validado).
  // Mientras se espera el candado del proyecto se ignora otra orden: partiría de la misma base y se rechazaría.
  const persistirVistas = async (lista: VistaGuardada[]) => {
    if (vistasPend.current) return false;
    if (!propio) {
      setAvisoVistas("No se pudo guardar el cambio: todavía no se ha comprobado tu sesión. Inténtalo de nuevo en un momento.");
      return false;
    }
    vistasPend.current = true;
    let ok = false;
    try {
      ({ ok } = await guardarVistasProyectoSerializado(propio, projectId, principalId ?? null, lista, vistas));
    } catch {
      // Sin candado no se escribe: se avisa igual que con una base obsoleta.
    } finally {
      vistasPend.current = false;
    }
    // Se relee: otra pestaña pudo escribir entre la liberación del candado y este punto.
    setVistas(leerVistasProyecto(propio, projectId, principalId));
    if (!ok) {
      setAvisoVistas("No se pudo guardar el cambio. Revisa si la lista cambió en otra pestaña o si el almacenamiento está lleno e inténtalo de nuevo.");
      return false;
    }
    return true;
  };
  const guardarVista = async () => {
    if (guardando === null) return;
    const cam = sigma.current?.getCamera().getState();
    const ramaVista = view === "ros" ? rama ?? principalId : null;
    const estado: EstadoVista = {
      vista: view,
      ...(ramaVista ? { rama: ramaVista } : {}),
      config,
      seccion: sec?.id ?? null,
      legado: filtros.legado,
      sinUso: filtros.sinUso,
      plan: showPlan,
      ocultos: [...hiddenGroups],
      nodo: selected,
      ...(cam ? { camara: { x: cam.x, y: cam.y, ratio: cam.ratio } } : {}),
    };
    const r = agregarVista(vistas, guardando, estado, nuevoId(), Date.now(), principalId);
    if (!r.ok) {
      setAvisoVistas(r.motivo === "otra-rama" ? "Ya existe una vista con ese nombre en otra rama. Elige otro nombre." : r.motivo === "lleno" ? `Máximo ${MAX_VISTAS} vistas: borra una para guardar otra` : "Escribe un nombre para la vista");
      return;
    }
    if (!(await persistirVistas(r.lista))) return;
    setGuardando(null);
    setAvisoVistas("Vista guardada");
    requestAnimationFrame(() => itemsMenu("vistas")[0]?.focus());
  };
  const aplicarEstado = (e: EstadoVista) => {
    if (!data) return;
    const a = vistaAplicable(e, {
      configs: data.configs.map((c) => c.id),
      secciones: (data.sections ?? []).map((x) => x.id),
      nodos: new Set(data.nodes.map((n) => n.id)),
      grupos: data.groups.map((g) => g.id),
    });
    setTourStep(null);
    setSecStep(null);
    setComparar(null);
    setCamino(null);
    setSeccionId(a.seccion);
    setConfig(a.config);
    setFiltros({ legado: a.legado, sinUso: a.sinUso });
    setShowPlan(a.plan);
    setHiddenGroups(new Set(a.ocultos));
    setSelected(a.nodo);
    if (a.camara) {
      camaraPend.current = a.camara;
      setCamTick((n) => n + 1);
    }
  };
  const aplicarVista = (v: VistaGuardada) => {
    const destino = destinoVistaGuardada(v.estado, { vista: view, rama }, views, ramas ?? [], principalId);
    if (!destino) {
      setAvisoVistas("La rama de esta vista guardada ya no está disponible.");
      return;
    }
    vistaPend.current = null;
    const mismaFuente = Boolean(data && destino.url === urlVista);
    cerrarMenu(mismaFuente);
    // Al cambiar de fuente se desmonta Guardadas. La barra sigue disponible mientras carga.
    if (!mismaFuente) barra.current?.focus({ preventScroll: true });
    if (destino.vista === "ros" && destino.rama && (enlaceRamaRetirada || (ramas?.length && destino.rama !== rama))) {
      cambiarRama(destino.rama);
    }
    if (destino.vista !== view) setView(destino.vista);
    if (mismaFuente) aplicarEstado(v.estado);
    else {
      setSelected(null);
      vistaPend.current = { estado: v.estado, url: destino.url };
    }
  };
  // Aplica después de la apertura inicial y solo con el JSON de la vista y rama de destino.
  useEffect(() => {
    const pendiente = vistaPend.current;
    if (!pendiente || !data || pendiente.url !== urlVista) return;
    vistaPend.current = null;
    aplicarEstado(pendiente.estado);
    // Si el usuario ya tabuló a otro control, no interrumpirlo al terminar la petición.
    if (document.activeElement === barra.current) menuBtns.current.vistas?.focus({ preventScroll: true });
  }, [data, urlVista]);

  const node = selected ? nodeById.get(selected) : undefined;
  const neighbors = useMemo(() => {
    if (!node || !data) return { out: [], in: [] };
    // Con el plan activo se suman las aristas plan, marcadas como tales.
    const todas = [
      ...data.edges.map((e) => ({ e, plan: false })),
      ...(planOn ? (data.planEdges ?? []).map((e) => ({ e: { ...e, label: etiquetaPlan(e.label) }, plan: true })) : []),
    ];
    const out = todas.filter(({ e }) => e.source === node.id && nodeById.get(e.target)).map(({ e, plan }) => ({ e, plan, n: nodeById.get(e.target)! }));
    const inc = todas.filter(({ e }) => e.target === node.id && nodeById.get(e.source)).map(({ e, plan }) => ({ e, plan, n: nodeById.get(e.source)! }));
    return { out, in: inc };
  }, [node, data, planOn]);
  const codeUrl = (file?: string, line?: number | null) => (file && data ? `${data.repoUrl}/blob/${data.sha}/${file}${line ? `#L${line}` : ""}` : undefined);
  const verbs = node?.kind === "node" ? ["Publica / sirve", "Recibe de"] : node?.kind === "page" ? ["Enlaza a", "La enlazan"] : ["Lo usan", "Viene de"];
  const visibleCount = visibleIds.size;
  const step = stepIdx !== null ? steps[stepIdx] : null;
  const sinNucleo = Boolean(sec && !showOld && sec.core.length === 0);

  const cambiarMapaU5 = (circuito: boolean) => {
    setMapaCircuito(circuito);
    const url = new URL(location.href);
    if (circuito) url.searchParams.set("mapa", "circuito");
    else url.searchParams.delete("mapa");
    history.replaceState(history.state, "", url);
  };
  const seleccionarU5 = (id: string) => {
    if (!visibleIds.has(id)) return;
    volverDeDetalleU5.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTourStep(null);
    setSecStep(null);
    setSelected(id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(".rg-drawer header button")?.focus());
  };
  const cerrarDetalleU5 = (devolverAlGrafo: boolean) => {
    setSelected(null);
    const origen = volverDeDetalleU5.current;
    volverDeDetalleU5.current = null;
    if (origen?.isConnected) origen.focus();
    else if (devolverAlGrafo) {
      const destino = root.current?.querySelector<HTMLElement>("#grafo-interactivo") ?? container.current;
      destino?.focus({ preventScroll: true });
    }
  };
  const conteoRama = useMemo(() => (ramas?.length && data?.view === "ros" ? conteoDeGrafo(data) : null), [ramas, data]);
  const avisoDeRama = hidratado && view === "ros" && ramas?.length && rama ? avisoRama(ramas, rama) : null;

  const escapeDelMapa = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!escapeDeselecciona(e, {
      seleccionado: Boolean(selected),
      protegido: Boolean(target?.closest("input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]")),
      pantallaCompleta: fs || present,
    })) return;
    e.preventDefault();
    e.stopPropagation();
    cerrarDetalleU5(Boolean(target?.closest(".rg-drawer")));
  };
  const tarjetaRecorrido = step && stepIdx !== null ? (
    <div className="rg-tour" role="dialog" aria-label={secStep !== null ? "Recorrido de la sección" : activo.tipo === "config" ? (configObj?.legado ? "Recorrido del sistema anterior" : "Recorrido de la configuración") : "Recorrido guiado"} aria-live="polite">
      <p className="rg-tour-step">{secStep !== null && sec ? `${sec.label} · ` : ""}Paso {stepIdx + 1} de {steps.length}</p>
      <p>{step.text}</p>
      {activo.tipo === "config" && configObj?.legado && configObj.enlace && <p><a className="rg-tour-link" href={configObj.enlace}>Ver discrepancias</a></p>}
      <div className="rg-tour-actions">
        <button onClick={endTour}>{secStep !== null ? "Cerrar" : "Saltar"}</button>
        {present && stepIdx > 0 && <button onClick={() => setStepIdx(0)}>Desde el inicio</button>}
        {present ? <small className="rg-keys">← → para avanzar</small> : null}
        <span />
        {stepIdx > 0 && <button onClick={() => setStepIdx(stepIdx - 1)}>Anterior</button>}
        {stepIdx < steps.length - 1
          ? <button className="rg-primary" onClick={() => setStepIdx(stepIdx + 1)}>Siguiente</button>
          : <button className="rg-primary" onClick={endTour}>Terminar</button>}
      </div>
    </div>
  ) : null;

  return (
    <div className={present ? "rg rg-presenting" : "rg"} ref={root} data-pagefind-ignore="all" data-tablero-grafo={projectId === "uuv" ? "" : undefined} onKeyDown={escapeDelMapa} onChangeCapture={noEstrenar}>
      <div className="rg-toolbar" ref={barra} role="group" aria-label="Controles del grafo" tabIndex={-1}>
        {(views.length > 1 || (hidratado && view === "ros" && ramas && ramas.length > 0)) && (
          <div className="rg-bloque" role="group" aria-label="Datos del mapa">
            <span className="rg-bloque-titulo" aria-hidden="true">Datos del mapa</span>
            {views.length > 1 && (
              <div className="rg-tabs" role="tablist" aria-label="Vista">
                {views.map((v) => (
                  <button key={v.id} role="tab" aria-selected={view === v.id} onClick={() => { vistaPend.current = null; setSelected(null); setTourStep(null); setSecStep(null); setSeccionId(null); setComparar(null); setCamino(null); setConfig("all"); setHiddenGroups(new Set()); setView(v.id); }}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}
            {hidratado && view === "ros" && ramas && ramas.length > 0 && (
              <fieldset className="rama-selector" style={{ "--rama-n": ramas.length } as React.CSSProperties}>
                <legend>Rama del código</legend>
                {ramas.map((r) => (
                  <label key={r.id}>
                    <input
                      type="radio"
                      name={`rg-rama-${projectId}`}
                      value={r.id}
                      checked={rama === r.id}
                      onChange={() => cambiarRama(r.id)}
                      onClick={() => { if (enlaceRamaRetirada && r.id === rama) cambiarRama(r.id); }}
                    />
                    <span className="rama-etiqueta">
                      <span>{r.etiqueta}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )}
        {data && (
          <div className="rg-bloque" role="group" aria-label="Explorar">
            <span className="rg-bloque-titulo" aria-hidden="true">Explorar</span>
            {data && data.configs.length > 0 && (
              <label className="rg-field">
                <span>Configuración</span>
                <select value={config} onChange={(e) => { setSelected(null); setTourStep(null); setSecStep(null); setSeccionId(null); setConfig(e.target.value); }}>
                  <option value="all">Todo el repo</option>
                  {data.configs.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
            )}
            {data?.view === "ros" && data.sections && data.sections.length > 0 && (
              <label className="rg-field">
                <span>Sección</span>
                <select value={sec?.id ?? ""} onChange={(e) => pickSection(e.target.value)}>
                  <option value="">Todo el sistema</option>
                  {data.sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
            )}
            {data?.view === "ros" && data.panorama?.length ? (
              <button ref={panoramaBtn} type="button" className="rg-tour-btn" aria-pressed={panoramaOn} onClick={() => { if (!panoramaOn) { setComparar(null); setCamino(null); } setPanoramaOn((v) => !v); }}>Panorama</button>
            ) : null}
            {data && (
              <div className="rg-combo rg-search">
                <label className="sr-only" htmlFor={`rg-combo-${projectId}`}>Ir a un nodo o topic</label>
                <input
                  id={`rg-combo-${projectId}`}
                  type="text"
                  role="combobox"
                  autoComplete="off"
                  placeholder="Ir a nodo o topic…"
                  aria-expanded={listaAbierta}
                  aria-controls={comboListId}
                  aria-autocomplete="list"
                  aria-activedescendant={listaAbierta && resultados[comboIdx] ? `${comboListId}-${comboIdx}` : undefined}
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setComboOpen(true); setComboIdx(0); }}
                  onKeyDown={teclaCombo}
                  onBlur={() => setComboOpen(false)}
                />
                <ul className="rg-combo-lista" id={comboListId} role="listbox" aria-label="Resultados" hidden={!listaAbierta || resultados.length === 0}>
                  {resultados.map((it, i) => (
                    <li
                      key={it.id}
                      id={`${comboListId}-${i}`}
                      role="option"
                      aria-selected={i === comboIdx}
                      className="rg-combo-op"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => elegirResultado(it)}
                    >
                      <span className="rg-combo-nombre">{it.label}</span>
                      <span className="rg-combo-meta">{it.tipo}{it.paquete ? ` · ${it.paquete}` : ""}</span>
                    </li>
                  ))}
                </ul>
                {listaAbierta && resultados.length === 0 && <p className="rg-combo-lista rg-combo-vacio">Sin resultados</p>}
              </div>
            )}
          </div>
        )}
        {data && (
          <div className="rg-bloque rg-bloque--herramientas" role="group" aria-label="Herramientas">
            <span className="rg-bloque-titulo" aria-hidden="true">Herramientas</span>
            {capas && !sec && activo.pasos.length > 0 && tourStep === null && (
              <>
                <button className="rg-tour-btn" onClick={() => startTour(0)}>{activo.tipo === "config" ? (configObj?.legado ? "▶ Recorrido del sistema anterior" : "▶ Recorrido de la configuración") : "▶ Recorrido"}</button>
                {saved !== null && (
                  <>
                    <button className="rg-tour-btn" onClick={() => startTour(saved)}>{textoRetomar(saved, activo.pasos.length)}</button>
                    <button className="rg-tool" type="button" onClick={() => { conPropio((alm) => borrarPaso(alm, recKey)); startTour(0); }}>Empezar de nuevo</button>
                  </>
                )}
              </>
            )}
            {sec && sec.tour.length > 0 && secStep === null && (
              <>
                <button className="rg-tour-btn" onClick={() => startSecTour(0)}>▶ Recorrido de la sección</button>
                {saved !== null && (
                  <>
                    <button className="rg-tour-btn" onClick={() => startSecTour(saved)}>{textoRetomar(saved, sec.tour.length)}</button>
                    <button className="rg-tool" type="button" onClick={() => startSecTour(0)}>Empezar de nuevo</button>
                  </>
                )}
              </>
            )}
            {data && (
              <div className="rg-menu" onKeyDown={teclaMenu("vista")}>
                <button ref={(el) => { menuBtns.current.vista = el; }} id={menuBtnId("vista")} type="button" className="rg-tool" aria-haspopup="menu" aria-expanded={menu === "vista"} aria-controls={menuPanelId("vista")} onClick={() => alternarMenu("vista")}>Mostrar ▾</button>
                <div className="rg-menu-panel" role="menu" id={menuPanelId("vista")} aria-labelledby={menuBtnId("vista")} data-menu="vista" hidden={menu !== "vista"}>
                  {data.view === "ros" && config === "all" && (<>
                    <button type="button" role="menuitemcheckbox" aria-checked={filtros.legado} className="rg-menu-item" {...rv("legado")} onClick={() => setFiltros((f) => ({ ...f, legado: !f.legado }))}>Mostrar legado</button>
                    <button type="button" role="menuitemcheckbox" aria-checked={filtros.sinUso} className="rg-menu-item" {...rv("sinuso")} onClick={() => setFiltros((f) => ({ ...f, sinUso: !f.sinUso }))}>Mostrar sin uso</button>
                  </>)}
                  {data.view === "ros" && planDisponible({ planFlow: planFlow.length, seccion: sec?.id ?? null, config: configObj }) && (
                    <button type="button" role="menuitemcheckbox" aria-checked={showPlan} className="rg-menu-item" {...rv("plan")} onClick={() => setShowPlan((v) => !v)}>Mostrar plan (arquitectura objetivo)</button>
                  )}
                  <button type="button" role="menuitemcheckbox" aria-checked={miniOn} className="rg-menu-item" {...rv("mini")} onClick={toggleMini}>Mostrar minimapa</button>
                  {data.view === "ros" && data.configs.length >= 2 && (
                    <button type="button" role="menuitem" className="rg-menu-item" aria-pressed={Boolean(comparar)} {...rv("comparar")} onClick={accion(entrarComparar)}>Comparar configuraciones</button>
                  )}
                  {data.view === "ros" && (
                    <button type="button" role="menuitem" className="rg-menu-item" aria-pressed={Boolean(camino)} {...rv("camino")} onClick={accion(entrarCamino)}>Camino entre nodos</button>
                  )}
                </div>
              </div>
            )}
            {data && (
              <div className="rg-menu rg-vistas" onKeyDown={teclaMenu("vistas")}>
                <button ref={(el) => { menuBtns.current.vistas = el; }} id={menuBtnId("vistas")} type="button" className="rg-tool" aria-haspopup="menu" aria-expanded={menu === "vistas"} aria-controls={menuPanelId("vistas")} onClick={() => alternarMenu("vistas")}>Guardadas ▾</button>
                <div className="rg-menu-panel" role="menu" id={menuPanelId("vistas")} aria-labelledby={menuBtnId("vistas")} data-menu="vistas" hidden={menu !== "vistas"}>
                  <button type="button" role="menuitem" className="rg-menu-item" {...rv("guardar")} onClick={() => { setGuardando(""); setAvisoVistas(vistas.length >= MAX_VISTAS ? `Máximo ${MAX_VISTAS} vistas: borra una para guardar otra` : ""); }}>Guardar vista…</button>
                  {guardando !== null && (
                    <form className="rg-vistas-form" onSubmit={(e) => { e.preventDefault(); void guardarVista(); }}>
                      <input
                        type="text"
                        maxLength={60}
                        autoFocus
                        aria-label="Nombre de la vista"
                        placeholder="Nombre de la vista"
                        value={guardando}
                        onChange={(e) => setGuardando(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== "Escape") return;
                          e.preventDefault();
                          e.stopPropagation();
                          setGuardando(null);
                          setAvisoVistas("");
                          itemsMenu("vistas")[0]?.focus();
                        }}
                      />
                      <button type="submit" className="rg-tool">Guardar</button>
                    </form>
                  )}
                  <p className="rg-vistas-aviso" role="status">{avisoVistas}</p>
                  {vistas.length === 0 && <p className="rg-vistas-vacio">Aún no hay vistas guardadas.</p>}
                  <ul className="rg-vistas-lista" role="none">
                    {vistas.map((v) => (
                      <li key={v.id} role="none">
                        {renombrando?.id === v.id ? (
                          <input
                            type="text"
                            maxLength={60}
                            autoFocus
                            aria-label={`Nuevo nombre de ${v.nombre}`}
                            value={renombrando.texto}
                            onChange={(e) => setRenombrando({ id: v.id, texto: e.target.value })}
                            onKeyDown={async (e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                if (!(await persistirVistas(renombrarVista(vistas, v.id, renombrando.texto)))) return;
                                setRenombrando(null);
                                requestAnimationFrame(() => itemsMenu("vistas")[0]?.focus());
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenombrando(null);
                                requestAnimationFrame(() => itemsMenu("vistas")[0]?.focus());
                              }
                            }}
                          />
                        ) : (
                          <>
                            <button type="button" role="menuitem" className="rg-menu-item rg-vistas-nombre" {...rv(`aplicar-${v.id}`)} onClick={() => aplicarVista(v)}>{v.nombre}</button>
                            <button type="button" role="menuitem" className="rg-menu-item rg-vistas-op" aria-label={`Renombrar ${v.nombre}`} {...rv(`ren-${v.id}`)} onClick={() => setRenombrando({ id: v.id, texto: v.nombre })}>Renombrar</button>
                            <button type="button" role="menuitem" className="rg-menu-item rg-vistas-op" aria-label={`Borrar ${v.nombre}`} {...rv(`del-${v.id}`)} onClick={async () => { if (!(await persistirVistas(borrarVista(vistas, v.id)))) return; setAvisoVistas("Vista borrada"); requestAnimationFrame(() => itemsMenu("vistas")[0]?.focus()); }}>Borrar</button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {data && (
              <div className="rg-menu" onKeyDown={teclaMenu("mas")}>
                <button ref={(el) => { menuBtns.current.mas = el; }} id={menuBtnId("mas")} type="button" className="rg-tool" aria-haspopup="menu" aria-expanded={menu === "mas"} aria-controls={menuPanelId("mas")} onClick={() => alternarMenu("mas")}>Más ▾</button>
                <div className="rg-menu-panel" role="menu" id={menuPanelId("mas")} aria-labelledby={menuBtnId("mas")} data-menu="mas" hidden={menu !== "mas"}>
                  <button ref={presBtn} type="button" role="menuitem" className="rg-menu-item" aria-pressed={present} aria-keyshortcuts="P" {...rv("pres")} onClick={accion(() => (present ? exitPresent() : enterPresent()))}>Modo presentación</button>
                  {fsOk && <button type="button" role="menuitem" className="rg-menu-item" {...rv("fs")} onClick={accion(toggleFullscreen)}>{fs ? "Salir de pantalla completa" : "Pantalla completa"}</button>}
                  <button type="button" role="menuitem" className="rg-menu-item" aria-disabled={ready === 0} {...rv("png")} onClick={accion(() => { if (ready !== 0) exportPng(); })}>Exportar PNG</button>
                  <button type="button" role="menuitem" className="rg-menu-item" {...rv("enlace")} onClick={accion(() => { void copyLink(); })}>Copiar enlace</button>
                  {data.view === "ros" && !ramaRecorrido && <a role="menuitem" className="rg-menu-item" href={`/${projectId}/limpieza/`} {...rv("limpieza")}>Limpieza del repo</a>}
                </div>
              </div>
            )}
            {data && (
              <button type="button" className="rg-tool rg-leyenda-btn" aria-expanded={leyendaOn} aria-controls={`rg-leyenda-${projectId}`} onClick={() => setLeyendaOn((v) => !v)}>Leyenda</button>
            )}
          </div>
        )}
      </div>

      {hidratado && view === "ros" && enlaceRamaRetirada && (
        <p className="rama-aviso" role="status">
          {AVISO_RAMA_NO_DISPONIBLE}{" "}
          <a href={location.pathname + (principalId
            ? buscarConRamaExplicita(sinContextoRama(location.search), [{ id: principalId }], principalId)
            : sinContextoRama(location.search)) + location.hash}>Abrir el grafo disponible</a>
        </p>
      )}
      {!enlaceRamaRetirada && view === "ros" && ramas && ramas.length > 0 && (
        <p className="rama-aviso" role="status">
          {avisoDeRama && (
            <>
              {avisoDeRama.texto}{" "}
              <a
                href={`${location.pathname}${buscarConRamaExplicita(location.search, ramas, avisoDeRama.principal)}`}
                onClick={(e) => {
                  e.preventDefault();
                  cambiarRama(avisoDeRama.principal);
                  const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(avisoDeRama.principal) : avisoDeRama.principal;
                  root.current?.querySelector<HTMLInputElement>(`.rama-selector input[value="${esc}"]`)?.focus();
                }}
              >
                {avisoDeRama.enlace}
              </a>
            </>
          )}
        </p>
      )}

      <p className="rg-copied rg-aviso" role="status" aria-live="polite">{aviso}</p>

      {data && (
        <div className="rg-legend" id={`rg-leyenda-${projectId}`} aria-label="Capas" hidden={!leyendaOn || Boolean(comparar)}>
          {data.groups.filter((gr) => !capas || !["topic", "service"].includes(gr.id)).map((gr) => (
            <button key={gr.id} className="rg-chip" aria-pressed={!hiddenGroups.has(gr.id)} title={gr.hint} onClick={() => toggleGroup(gr.id)}>
              <span className="rg-dot" style={{ background: groupColor.get(gr.id) }} />
              {gr.label}
            </button>
          ))}
          {data.view === "ros" && <span className="rg-chip rg-static"><span className="rg-dot" style={{ background: BROKEN }} aria-hidden="true" />Roto{conteoRama ? ` · ${conteoRama.rotos}` : ""}</span>}
          {data.view === "ros" && <span className="rg-chip rg-chip-legado rg-static" title="Solo lo lanza el sistema anterior"><span className="rg-reloj" aria-hidden="true">◷</span>Legado{conteoRama ? ` · ${conteoRama.legado}` : ""}</span>}
          {data.view === "ros" && <span className="rg-chip rg-chip-sin_uso rg-static" title="Ningún launch file lo lanza"><span className="rg-dot" style={{ background: GRIS_SIN_USO }} aria-hidden="true" />Sin uso{conteoRama ? ` · ${conteoRama.sinUso}` : ""}</span>}
          {planOn && <span className="rg-chip rg-static"><span className="rg-dot rg-dot-plan" />{LEYENDA_PLAN}</span>}
          {sec && contextRef.current.size > 0 && <span className="rg-chip rg-static"><span className="rg-dot" style={{ background: isDark() ? CONTEXT.dark : CONTEXT.light }} />En gris: lo que conecta con la sección</span>}
        </div>
      )}
      <span className="rg-count" aria-live="polite">{data ? `${visibleCount} de ${data.nodes.filter((n) => !capas || OWNERS.has(n.kind)).length}` : ""}</span>
      {configObj?.legado && (
        <p className="rg-legado" role="note">
          {AVISO_LEGADO}
          {configObj.enlace && <a href={configObj.enlace}>Ver discrepancias</a>}
        </p>
      )}
      {sinNucleo && <p className="rg-note" role="status">En esta sección solo hay nodos de legado o sin uso. Activa «Mostrar legado» o «Mostrar sin uso» para verlos.</p>}

      {panoramaOn && data?.view === "ros" && data.panorama?.length ? (
        <nav className="rg-panorama" aria-label="Panorama del sistema" onKeyDown={(e) => {
          // Esc cierra solo el Panorama (no la presentación) y devuelve el foco a su botón.
          if (e.key !== "Escape") return;
          e.stopPropagation();
          setPanoramaOn(false);
          panoramaBtn.current?.focus();
        }}>
          <ol>
            {data.panorama.map((c, i) => (
              <li key={c.seccion}>
                {i > 0 && <span className="rg-panorama-flecha" aria-hidden="true">→</span>}
                <button type="button" className="rg-panorama-caja" aria-label={`${c.titulo}: ${c.texto}`} onClick={() => { pickSection(c.seccion); setPanoramaOn(false); }}>
                  <strong>{c.titulo}</strong>
                  <span>{c.texto}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}

      {comparar && comparacion && data?.view === "ros" && (
        <section className="rg-comparar" aria-label="Comparar configuraciones" onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          salirComparar();
        }}>
          <div className="rg-comparar-campos">
            {([["Configuración A", 0], ["Configuración B", 1]] as const).map(([titulo, i]) => (
              <label key={titulo} className="rg-comparar-campo">
                <span>{titulo}</span>
                <select value={comparar[i]} onChange={(e) => setComparar(i === 0 ? [e.target.value, comparar[1]] : [comparar[0], e.target.value])}>
                  {data.configs.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
            ))}
            <button type="button" className="rg-tool" onClick={salirComparar}>Salir de comparar</button>
          </div>
          <p className="rg-comparar-resumen" role="status" aria-live="polite">{textoResumen(comparacion.resumen, nombreConfig(comparar[0]), nombreConfig(comparar[1]))} (nodos y topics)</p>
          <ul className="rg-comparar-leyenda" aria-label="Leyenda de la comparación">
            {(["a", "b", "ambas"] as const).map((l) => {
              const est = estiloComparar(l);
              return (
                <li key={l}>
                  <svg className="rg-comparar-punto" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={est.color} /></svg>
                  <span className="rg-comparar-icono" aria-hidden="true">{est.icono}</span>
                  <span>{est.texto}{l === "a" ? `: ${nombreConfig(comparar[0])}` : l === "b" ? `: ${nombreConfig(comparar[1])}` : ""}</span>
                </li>
              );
            })}
          </ul>
          <details className="rg-comparar-dif">
            <summary>Diferencias ({comparacion.resumen.soloA + comparacion.resumen.soloB})</summary>
            {([["soloA", comparar[0]], ["soloB", comparar[1]]] as const).map(([clave, cfg]) => (
              <div key={clave}>
                <h4>Solo en {nombreConfig(cfg)}</h4>
                {comparacion.diferencias[clave].length === 0 ? <p className="rg-comparar-vacio">Nada</p> : (
                  <ul>
                    {comparacion.diferencias[clave].map((it) => (
                      <li key={it.id}>
                        <button type="button" className="rg-link" onClick={() => irA(it.id)}>{it.label}</button>
                        <span className="rg-comparar-tipo">{it.kind === "topic" ? "topic" : "nodo"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </details>
        </section>
      )}

      {camino && data?.view === "ros" && (
        <section className="rg-camino" aria-label="Camino entre nodos" onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          salirCamino();
        }}>
          <div className="rg-camino-campos">
            <ComboNodo id={`rg-camino-desde-${projectId}`} etiqueta="Origen" items={candidatos} etiquetaValor={camino.desde ? nodeById.get(camino.desde)?.label ?? "" : ""} onElegir={(id) => setCamino({ ...camino, desde: id })} />
            <button type="button" className="rg-tool rg-camino-swap" aria-label="Intercambiar origen y destino" title="Intercambiar origen y destino" onClick={() => setCamino({ desde: camino.hasta, hasta: camino.desde })}>⇄</button>
            <ComboNodo id={`rg-camino-hasta-${projectId}`} etiqueta="Destino" items={candidatos} etiquetaValor={camino.hasta ? nodeById.get(camino.hasta)?.label ?? "" : ""} onElegir={(id) => setCamino({ ...camino, hasta: id })} />
            <button type="button" className="rg-tool" onClick={salirCamino}>Salir del camino</button>
          </div>
          {ruta ? (
            <>
              <p className="rg-camino-texto">{textoCamino(ruta.pasos, data.nodes, data.edges)}</p>
              {!ruta.dirigido && <p className="rg-camino-aviso" role="status">⚠ La ruta no respeta el sentido de los mensajes</p>}
              <ol className="rg-camino-pasos">
                {ruta.pasos.map((id) => (
                  <li key={id}>
                    <button type="button" className="rg-link" onClick={() => irA(id)}>{nodeById.get(id)?.label ?? id}</button>
                    <span className="rg-comparar-tipo">{TIPO_PASO[nodeById.get(id)?.kind ?? "node"] ?? nodeById.get(id)?.kind}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : camino.desde && camino.hasta ? (
            <p className="rg-camino-aviso" role="status">No hay camino entre {nodeById.get(camino.desde)?.label} y {nodeById.get(camino.hasta)?.label} en esta configuración</p>
          ) : (
            <p className="rg-camino-ayuda" role="status">Elige un origen y un destino.</p>
          )}
        </section>
      )}

      {mapasV02 && data && resumenU5 && !present && !fs && (
        <section className="u5-overview" aria-labelledby="formato-mapa-titulo">
          <header className="u5-overview-head">
            <h2 id="formato-mapa-titulo">Mapa de dependencias</h2>
            <a href="#grafo-interactivo">Ir al grafo interactivo ↓</a>
          </header>
          {data.view === "ros" && (
            <div className="u5-map-switch" role="group" aria-label="Formato del mapa">
              <button type="button" aria-pressed={!mapaCircuito} onClick={() => cambiarMapaU5(false)}>Por secciones</button>
              <button type="button" aria-pressed={mapaCircuito} onClick={() => cambiarMapaU5(true)}>Circuito de puntos</button>
            </div>
          )}
          {comparacion && <p className="u5-map-note">En comparación, solo se muestran conexiones cuyos dos extremos comparten al menos una configuración.</p>}
          {mapaCircuito && data.view === "ros" ? (
            <U5CircuitPreview nodes={resumenU5.nodes} edges={resumenU5.edgeCircuito} onSelect={seleccionarU5} />
          ) : (
            <U5Map nodes={resumenU5.nodes} edges={resumenU5.edgeDot} groups={data.groups} onSelect={seleccionarU5} />
          )}
        </section>
      )}
      {data && !present && !fs && <h2 id="grafo-interactivo" className="u5-graph-title" tabIndex={-1}>Grafo interactivo</h2>}
      {!present && tarjetaRecorrido}
      <div className="rg-stage" style={stageHeight ? { height: stageHeight } : undefined} onClick={(e) => {
        if (e.target === e.currentTarget) setSelected(null);
      }}>
        <div ref={container} className="rg-canvas" tabIndex={-1} style={{ pointerEvents: active ? "auto" : "none" }} role="img" aria-label={`Grafo: ${data?.title ?? ""}. La tabla de abajo tiene la misma información en texto.`} />
        <canvas ref={overlay} className="rg-flow" aria-hidden="true" />
        {!data && !error && <p className="rg-msg">Cargando el grafo…</p>}
        {error && <p className="rg-msg">No se pudo cargar el grafo ({error}).</p>}
        {touch && !active && data && !step && (
          <button className="rg-shield" onClick={() => setActive(true)}>Tocar para explorar el grafo</button>
        )}
        {miniOn && data && (
          <canvas
            ref={mini}
            className="rg-minimap"
            aria-hidden="true"
            onPointerDown={(e) => { miniDrag.current = true; e.currentTarget.setPointerCapture(e.pointerId); miniGo(e); }}
            onPointerMove={(e) => { if (miniDrag.current) miniGo(e); }}
            onPointerUp={(e) => { miniDrag.current = false; e.currentTarget.releasePointerCapture?.(e.pointerId); }}
            onPointerCancel={() => { miniDrag.current = false; }}
          />
        )}
        {present && <button className="rg-exit" type="button" onClick={exitPresent}>Salir (Esc)</button>}
        <div className="rg-zoom" hidden={!active || Boolean(step)}>
          {touch && active && <button onClick={() => { setActive(false); setSelected(null); }} aria-label="Soltar el grafo y volver a desplazar la página">Listo</button>}
          <button onClick={() => camera("in")} aria-label="Acercar">+</button>
          <button onClick={() => camera("out")} aria-label="Alejar">−</button>
          <button onClick={() => camera("reset")} aria-label="Encuadrar todo">⤢</button>
        </div>

        {node && (
          <aside className="rg-drawer" aria-label={`Detalle de ${node.label}`}>
            <header>
              <div>
                <strong className="rg-title">{node.label}</strong>
                <span className="rg-sub">
                  {data?.groups.find((g) => g.id === node.group)?.label}
                  <span className="insignias">{insignias({ status: node.status, plan: node.plan, soloPlan: node.soloPlan }).map((b) => <span key={b.clase} className={`badge ${b.clase}`} title={b.titulo}>{b.texto}</span>)}</span>
                </span>
              </div>
              <button onClick={() => cerrarDetalleU5(true)} aria-label="Cerrar">×</button>
            </header>
            {notaPlan(node) && <p className="rg-row rg-plan-nota">{notaPlan(node)}</p>}
            {node.rosName && <p className="rg-row">Nombre en ROS: <code>{node.rosName}</code></p>}
            {node.types && node.types.length > 0 && <p className="rg-row">Tipo: {node.types.map((t) => <code key={t}>{t}</code>)}</p>}
            {node.configs.length > 0 && data && (
              <p className="rg-row">Se usa en: {node.configs.map((c) => data.configs.find((x) => x.id === c)?.label ?? c).join(", ")}</p>
            )}
            {[[verbs[0], neighbors.out] as const, [verbs[1], neighbors.in] as const].map(([title, list]) =>
              list.length ? (
                <div key={title}>
                  <h4>{title}</h4>
                  <ul>
                    {list.map(({ e, n, plan }, i) => (
                      <li key={i}>
                        <button className="rg-link" onClick={() => setSelected(n.id)}>{n.label}</button>
                        {e.label && <code className="rg-type">{e.label}</code>}
                        {e.file && <a href={codeUrl(e.file, e.line)} target="_blank" rel="noopener noreferrer" aria-label="Ver la línea en GitHub (se abre en otra pestaña)">↗</a>}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
            <div className="rg-actions">
              {node.file && node.kind !== "page" && <a className="btn" href={codeUrl(node.file, node.line)} target="_blank" rel="noopener noreferrer">Ver código ↗</a>}
              {node.hwPagina && <a className="btn" href={node.hwPagina.href}>{node.hwPagina.etiqueta}</a>}
              {node.doc && <a className="btn btn-primary" href={node.doc}>Ver documentación completa</a>}
              <button className="btn" type="button" onClick={copyLink}>Copiar enlace a este nodo</button>
            </div>
            <p className="rg-copied" aria-hidden="true">{aviso}</p>
          </aside>
        )}
      </div>

      {present && tarjetaRecorrido}
    </div>
  );
}
