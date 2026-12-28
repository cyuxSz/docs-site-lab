import test from "node:test";
import assert from "node:assert/strict";
import {
  TONOS_BLOQUES, MAX_BLOQUES, MAX_TITULO_BLOQUE, MAX_TEXTO_BLOQUE, leerBloques, moverBloque,
} from "../src/lib/bloques-editor.ts";

test("abre borradores vacios, valida propiedades conocidas y no interpreta Markdown o HTML", () => {
  assert.deepEqual(leerBloques(null), []);
  assert.deepEqual(leerBloques('{ "blocks": [] }'), []);
  const md = "# Texto\n\n**negritas** <b>texto literal</b>";
  const entrada = Object.freeze({id:"datos-1",titulo:"Datos",texto:md,tono:"azul",enfasis:true,ancho:"ancho",extra:true});
  const [bloque] = leerBloques([entrada]);
  assert.notEqual(bloque, entrada);
  assert.deepEqual(bloque,{id:"datos-1",titulo:"Datos",texto:md,tono:"azul",enfasis:true,ancho:"ancho"});
  assert.deepEqual(Object.keys(TONOS_BLOQUES), ["neutro","azul","turquesa","ambar"]);
});

test("descarta IDs invalidos y repetidos; ignora propiedades heredadas y accesores", () => {
  const heredado = Object.assign(Object.create({titulo:"heredado",ancho:"ancho"}), {id:"valido"});
  Object.defineProperty(heredado, "texto", {get() { throw new Error("no leer"); }});
  const entrada = [null, [], {id:"<img>"}, {id:"a\n"}, {id:"a".repeat(81)}, {id:"__proto__"},
    Object.create({id:"heredado"}), heredado, {id:"valido",titulo:"otro"},
    {id:"otro",tono:"constructor",enfasis:"true",ancho:2,texto:123}];
  assert.deepEqual(leerBloques(entrada), ["valido","otro"].map(id=>({
    id,titulo:"",texto:"",tono:"neutro",enfasis:false,ancho:"normal",
  })));
  const hueco = Object.create(Array.prototype);
  Object.defineProperty(hueco, 0, {get() { throw new Error("no leer"); }});
  assert.deepEqual(leerBloques(Object.setPrototypeOf(new Array(1), hueco)), []);
});

test("limita cantidad, titulo y texto sin cortar caracteres compuestos por pares UTF-16", () => {
  const titulo = "x".repeat(MAX_TITULO_BLOQUE - 1) + "\u{1F4A1}";
  const texto = "z".repeat(MAX_TEXTO_BLOQUE + 1);
  const salida = leerBloques(Array.from({length: MAX_BLOQUES + 3}, (_, i) => ({id:"bloque-"+i,titulo,texto})));
  assert.equal(salida.length, MAX_BLOQUES);
  assert.equal(salida[0].titulo, "x".repeat(MAX_TITULO_BLOQUE - 1));
  assert.equal(salida[0].texto.length, MAX_TEXTO_BLOQUE);
});

test("mueve al vecino sin cambiar los datos de entrada y conserva los limites", () => {
  const lista = Object.freeze(leerBloques([{id:"a"},{id:"b"},{id:"c"}]));
  assert.deepEqual(moverBloque(lista,"b",-1).map(x=>x.id), ["b","a","c"]);
  const nueva = moverBloque(lista,"a",1);
  assert.equal(nueva[1], lista[0]);
  assert.deepEqual(lista.map(x=>x.id), ["a","b","c"]);
  for (const [id,paso] of [["a",-1],["c",1],["ausente",1],["b",2]]) {
    const sinCambio = moverBloque(lista,id,paso);
    assert.deepEqual(sinCambio, lista);
    assert.notEqual(sinCambio, lista);
  }
});
