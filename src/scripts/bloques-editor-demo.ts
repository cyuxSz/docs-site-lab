import { leerBloques, moverBloque, TONOS_BLOQUES, MAX_TITULO_BLOQUE, MAX_TEXTO_BLOQUE, type BloqueBorrador } from "../lib/bloques-editor";
import { conCuenta } from "../lib/cuenta-lectura";
import { almacenSeguro, type Almacen } from "../lib/rutas";

const tipos = { tarjeta: "Tarjeta", seccion: "Sección desplegable", mapa: "Mapa de bloques" } as const;
type Tipo = keyof typeof tipos;
type Contexto = "tablero" | "pagina";
type Bloque = BloqueBorrador & { tipo: Tipo };
const valores = {
  tablero: [
    { id:"datos", titulo:"Datos de Software", texto:"Resumen de las cifras y el estado de la documentación.", tono:"azul", enfasis:true, ancho:"ancho" },
    { id:"rutas", titulo:"Ruta de ejemplo", texto:"Empezar\nArquitectura\nOperación", tipo:"mapa" },
  ],
  pagina: [
    { id:"resumen", titulo:"Discrepancias de ejemplo", texto:"Aquí puedes explicar el contexto antes de desplegar las secciones.", ancho:"ancho" },
    { id:"revision", titulo:"Software y arquitectura", texto:"Una nota de revisión ilustrativa.", tipo:"seccion", tono:"turquesa" },
  ],
};

function leer(valor: unknown): Bloque[] {
  if (!Array.isArray(valor)) return [];
  const detalles = new Map<string, Tipo>();
  for (const v of valor.slice(0, 200)) {
    if (v && typeof v.id === "string" && !detalles.has(v.id)) detalles.set(v.id, Object.hasOwn(tipos, v.tipo) ? v.tipo : "tarjeta");
  }
  return leerBloques(valor).map(b => ({ ...b, tipo: detalles.get(b.id) ?? "tarjeta" }));
}
const root = document.querySelector<HTMLElement>("[data-editor-demo]");
if (root) conectar(root);

function conectar(root: HTMLElement) {
  const $ = <T extends HTMLElement>(nombre: string) => root.querySelector<T>("[data-" + nombre + "]")!;
  const lista = $("fichas");
  const hoja = $("hoja");
  const vista = $<HTMLButtonElement>("vista");
  const selector = $<HTMLSelectElement>("contexto");
  const agregar = $("agregar");
  const estado = $("estado");
  const clave = "vanttec:demo-bloques:v1:";
  let contexto: Contexto = "tablero";
  const borradores = { tablero: leer(valores.tablero), pagina: leer(valores.pagina) };
  let propio: Almacen | null = null; // lo de esta cuenta; null hasta saber cuál es
  const sinMostrar = new Set<Contexto>(); // borradores guardados que no se abrieron porque ya se estaba editando
  const actuales = () => borradores[contexto];
  function guardado(alm: Almacen, c: Contexto): Bloque[] | null {
    try { const txt = alm.get(clave + c); return txt === null ? null : leer(JSON.parse(txt)); } catch { return null; }
  }
  const crea = <K extends keyof HTMLElementTagNameMap>(k: K, texto = "", clase = "") => {
    const el = document.createElement(k);
    el.textContent = texto;
    el.className = clase;
    return el;
  };
  function campo(nombre: string, el: HTMLElement) { const n = crea("label", nombre); n.append(el); return n; }
  function boton(nombre: string, f: () => void, deshabilitado = false) {
    const b = crea("button", nombre, "btn"); b.type="button"; b.disabled=deshabilitado; b.addEventListener("click",f); return b;
  }
  function opciones(o: Record<string,string>, actual: string, f: (v: string) => void) {
    const s = crea("select");
    for (const [id,nombre] of Object.entries(o)) { const op = crea("option",nombre); op.value=id; s.append(op); }
    s.value=actual; s.addEventListener("change",()=>f(s.value)); return s;
  }
  function estilo(el: HTMLElement, b: Bloque) {
    el.dataset.tono=b.tono; el.dataset.ancho=b.ancho; el.dataset.enfasis=String(b.enfasis);
  }
  function pintar(enfocar?: string) {
    lista.replaceChildren();
    actuales().forEach((b, i) => {
      const el=crea("li","","bloque-edicion"); estilo(el,b);
      const titulo=crea("input"); titulo.value=b.titulo; titulo.maxLength=MAX_TITULO_BLOQUE;
      titulo.addEventListener("input",()=>{b.titulo=titulo.value;});
      const texto=crea("textarea"); texto.value=b.texto; texto.maxLength=MAX_TEXTO_BLOQUE; texto.rows=3;
      texto.addEventListener("input",()=>{b.texto=texto.value;});
      const nota=crea("p","En los mapas, cada renglón se convierte en un bloque en ese orden.","muted");
      nota.hidden=b.tipo!=="mapa";
      const enfasis=crea("input"); enfasis.type="checkbox"; enfasis.checked=b.enfasis;
      enfasis.addEventListener("change",()=>{b.enfasis=enfasis.checked; estilo(el,b);});
      const mover=(paso:-1|1)=>{
        borradores[contexto]=moverBloque(actuales(),b.id,paso) as Bloque[];
        pintar(b.id); estado.textContent="Bloque movido a la posición "+(i+1+paso)+".";
      };
      const barra=crea("div","","bloque-opciones");
      const subir=boton("Subir",()=>mover(-1),i===0);
      const bajar=boton("Bajar",()=>mover(1),i===actuales().length-1);
      subir.setAttribute("aria-label","Subir bloque "+(i+1));
      bajar.setAttribute("aria-label","Bajar bloque "+(i+1));
      barra.append(
        campo("Tipo", opciones(tipos,b.tipo,v=>{b.tipo=v as Tipo;nota.hidden=b.tipo!=="mapa";})),
        campo("Color", opciones(TONOS_BLOQUES,b.tono,v=>{b.tono=v as Bloque["tono"];estilo(el,b);})),
        campo("Énfasis", enfasis),
        campo("Ancho", opciones({normal:"Normal",ancho:"Ancho completo"},b.ancho,v=>{b.ancho=v as Bloque["ancho"];})), subir,bajar,
        boton("Quitar del borrador",()=>{borradores[contexto]=actuales().filter(x=>x.id!==b.id); pintar(actuales()[i]?.id??actuales()[i-1]?.id);if(!actuales().length)agregar.focus();}));
      el.append(campo("Título",titulo),campo("Contenido",texto),nota,barra); lista.append(el);
      if(b.id===enfocar)titulo.focus();
    });
  }
  function lectura() {
    hoja.dataset.formato=contexto;
    $("titulo").textContent=contexto==="pagina"?"Página de ejemplo":"Tablero de ejemplo";
    const salida=$("cuerpo"); salida.replaceChildren();
    for (const b of actuales()) {
      const box=crea(b.tipo==="seccion"?"details":"article","","bloque-hoja"); estilo(box,b);
      box.append(crea(b.tipo==="seccion"?"summary":"h3",b.titulo||"Sin título"));
      if(b.tipo==="mapa") {
        const mapa=crea("ol","","mapa-demo"); mapa.setAttribute("aria-label","Secuencia");
        for(const fila of b.texto.split(/\r?\n/)) if(fila.trim()) mapa.append(crea("li",fila.trim()));
        box.append(mapa);
      } else box.append(crea("p",b.texto));
      salida.append(box);
    }
  }
  selector.addEventListener("change",()=>{contexto=selector.value==="pagina"?"pagina":"tablero";estado.textContent="";if(hoja.hidden)pintar();else lectura();});
  agregar.addEventListener("click",()=>{
    const id="b-"+crypto.randomUUID();
    borradores[contexto]=leer([...actuales(),{id}]);
    if(!actuales().some(b=>b.id===id)){estado.textContent="Máximo de bloques alcanzado.";return;}
    pintar(id);estado.textContent="Bloque añadido.";
  });
  vista.addEventListener("click",()=>{
    const mostrar=hoja.hidden; hoja.hidden=!mostrar;$("edicion").hidden=mostrar;
    vista.setAttribute("aria-pressed",String(mostrar));vista.textContent=mostrar?"Volver a editar":"Vista de lectura";
    if(mostrar){lectura();$("titulo").focus();}
  });
  $("guardar").addEventListener("click",()=>{
    const alm=propio;
    if(sinMostrar.size&&!confirm("Ya tenías un borrador guardado que no se ha abierto. ¿Reemplazarlo por lo que ves ahora?")){
      estado.textContent="No se guardó: tu borrador anterior sigue intacto. Para verlo, recarga la página.";
      return;
    }
    // El almacén seguro no lanza: se comprueba que lo escrito quedó.
    const ok=alm!==null&&(["tablero","pagina"] as const).map(c=>{const txt=JSON.stringify(leer(borradores[c]));alm.set(clave+c,txt);return alm.get(clave+c)===txt;}).every(Boolean);
    if(ok)sinMostrar.clear();
    estado.textContent=ok?"Borrador guardado en este navegador.":"No se pudo guardar el borrador.";
  });
  pintar();
  conCuenta(document,almacenSeguro(()=>localStorage),(alm)=>{
    propio=alm;
    let cambio=false;
    for(const c of ["tablero","pagina"] as const){
      const suyo=guardado(alm,c);
      if(!suyo)continue;
      // Lo que se haya editado mientras se comprobaba la cuenta no se pisa, ni tampoco lo guardado: se pregunta al guardar.
      if(JSON.stringify(borradores[c])!==JSON.stringify(leer(valores[c]))){sinMostrar.add(c);continue;}
      borradores[c]=suyo;cambio=true;
    }
    if(sinMostrar.size)estado.textContent="Tienes un borrador guardado que no se abrió para no borrar lo que escribes.";
    if(!cambio)return;
    if(hoja.hidden)pintar();else lectura();
  });
}