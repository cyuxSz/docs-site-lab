import test from "node:test";
import assert from "node:assert/strict";

import {
  calcularDiffLineas,
  verificarConflictoSha,
} from "../src/lib/editor-diff.ts";
import { evaluarSaludSubsistema } from "../src/lib/salud-docs.ts";
import { compilarManualTdr } from "../src/lib/exportar-tdr.ts";
import {
  buscarHwPorNodo,
  buscarNodosPorHw,
  crearIndiceHwSw,
} from "../src/lib/mapa-hw-sw.ts";

test("calcula líneas iguales, altas y bajas", () => {
  const resultado = calcularDiffLineas("uno\ndos", "uno\ntres");

  assert.equal(resultado.altas, 1);
  assert.equal(resultado.bajas, 1);
  assert.equal(resultado.sinCambios, false);
  assert.deepEqual(
    resultado.lineas.map((linea) => [linea.tipo, linea.texto]),
    [
      ["igual", "uno"],
      ["baja", "dos"],
      ["alta", "tres"],
    ],
  );
});

test("marca un diff idéntico como sin cambios", () => {
  const resultado = calcularDiffLineas("alpha\nbeta", "alpha\nbeta");

  assert.equal(resultado.sinCambios, true);
  assert.equal(resultado.altas, 0);
  assert.equal(resultado.bajas, 0);
  assert.deepEqual(resultado.lineas[0], {
    tipo: "igual",
    texto: "alpha",
    lineaAntes: 1,
    lineaDespues: 1,
  });
});

test("conserva el borrador cuando cambia el SHA remoto", () => {
  const borrador = "# Cambios locales\nContenido pendiente";
  const resultado = verificarConflictoSha("sha-base", "sha-remoto", borrador);

  assert.equal(resultado.conflicto, true);
  assert.equal(resultado.borradorConservado, borrador);
  assert.match(resultado.mensaje, /borrador local se conserva/i);
});

test("no informa conflicto cuando los SHA coinciden", () => {
  const resultado = verificarConflictoSha("abc123", "abc123", "borrador");

  assert.equal(resultado.conflicto, false);
  assert.equal(resultado.borradorConservado, "borrador");
});

test("salud-docs devuelve modo SIN integración", () => {
  const resultado = evaluarSaludSubsistema(
    {
      id: "core",
      nombre: "Core",
      owner: "equipo",
      shaCodigo: "abc",
      commitsDesdeDoc: 20,
    },
    { habilitado: false },
  );

  assert.deepEqual(resultado, {
    visible: false,
    estado: "desactivado",
    etiqueta: "",
  });
});

test("salud-docs clasifica al día, revisar y desactualizada", () => {
  const config = {
    habilitado: true,
    umbralCommitsRevisar: 2,
    umbralCommitsObsoleta: 5,
  };

  const base = {
    id: "net",
    nombre: "Red",
    owner: "equipo",
    shaCodigo: "sha",
  };

  assert.equal(
    evaluarSaludSubsistema({ ...base, commitsDesdeDoc: 1 }, config).estado,
    "al-dia",
  );
  assert.equal(
    evaluarSaludSubsistema({ ...base, commitsDesdeDoc: 3 }, config).estado,
    "revisar",
  );
  assert.equal(
    evaluarSaludSubsistema({ ...base, commitsDesdeDoc: 5 }, config).estado,
    "desactualizada",
  );
});

test("compila portada, índice, Mermaid e inventario TDR", () => {
  const resultado = compilarManualTdr({
    proyecto: "VantTEC Docs",
    version: "0.0.1",
    fechaIso: "2026-12-19",
    secciones: [
      {
        titulo: "Arquitectura",
        markdown: "Descripción del sistema.",
        diagramasMermaid: ["graph TD\n  A-->B"],
      },
      {
        titulo: "Operación",
        markdown: "Pasos de operación.",
        diagramasMermaid: ["sequenceDiagram\n  A->>B: Ping"],
      },
    ],
    nodosRos: [
      { nombre: "/camera", paquete: "vision_pkg", estado: "activo" },
      { nombre: "/motor", paquete: "motion_pkg", estado: "experimental" },
    ],
  });

  assert.match(resultado.markdown, /# Manual TDR — VantTEC Docs/);
  assert.match(resultado.markdown, /## Índice/);
  assert.match(resultado.markdown, /```mermaid/);
  assert.match(resultado.markdown, /\| \/camera \| vision_pkg \| activo \|/);
  assert.equal(resultado.totalSecciones, 2);
  assert.equal(resultado.totalDiagramas, 2);
  assert.equal(resultado.totalNodos, 2);
});

test("compila un TDR sin secciones ni nodos", () => {
  const resultado = compilarManualTdr({
    proyecto: "Vacío",
    version: "1.0.0",
    fechaIso: "2026-12-19",
    secciones: [],
    nodosRos: [],
  });

  assert.match(resultado.markdown, /_Sin secciones\._/);
  assert.match(resultado.markdown, /_Sin nodos registrados\._/);
  assert.equal(resultado.totalSecciones, 0);
  assert.equal(resultado.totalDiagramas, 0);
  assert.equal(resultado.totalNodos, 0);
});

test("busca hardware por nodo normalizando slash y mayúsculas", () => {
  const indice = crearIndiceHwSw([
    {
      nodoRos: "/Camera/Main",
      componenteHwId: "HW-CAM-01",
      nombreHw: "Cámara principal",
      rutaFichaHw: "hw/camera.md",
      interfaz: "USB",
      pinoutResumen: "VBUS, D-, D+, GND",
    },
  ]);

  const resultados = buscarHwPorNodo(indice, "camera/main");
  assert.equal(resultados.length, 1);
  assert.equal(resultados[0].componenteHwId, "HW-CAM-01");
});

test("busca nodos por hardware y conserva el orden", () => {
  const indice = crearIndiceHwSw([
    {
      nodoRos: "/camera/front",
      componenteHwId: "hw-cam-01",
      nombreHw: "Cámara frontal",
      rutaFichaHw: "hw/front.md",
      interfaz: "USB",
      pinoutResumen: "USB",
    },
    {
      nodoRos: "/camera/rear",
      componenteHwId: "HW-CAM-01",
      nombreHw: "Cámara trasera",
      rutaFichaHw: "hw/rear.md",
      interfaz: "USB",
      pinoutResumen: "USB",
    },
  ]);

  assert.deepEqual(buscarNodosPorHw(indice, "HW-CAM-01"), [
    "/camera/front",
    "/camera/rear",
  ]);
});
