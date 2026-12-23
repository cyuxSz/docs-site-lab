import test from "node:test";
import assert from "node:assert/strict";

import {
  buscarConPrecision,
  extraerCodigosTecnicos,
} from "../src/lib/busqueda-exacta.ts";
import {
  evaluarPaqueteOffline,
  obtenerTokensTemaCampo,
  TOKENS_ESTANDAR,
  TOKENS_MODO_CAMPO,
} from "../src/lib/modo-campo.ts";
import {
  calcularProgresoOnboarding,
  obtenerRutaOnboarding,
} from "../src/lib/onboarding-disciplina.ts";

const entradas = [
  {
    id: "wiki-stm",
    titulo: "Control del STM32H743",
    ruta: "/wiki/hardware/stm32",
    tipo: "hardware",
    codigos: ["STM32H743"],
    texto: "Configuración del controlador STM32H743",
  },
  {
    id: "wiki-general",
    titulo: "Controladores de motores",
    ruta: "/wiki/controladores",
    tipo: "wiki",
    codigos: [],
    texto: "Introducción a controladores para robótica",
  },
];

test("extrae códigos MCU, tópicos, hexadecimal y paquetes ROS 2", () => {
  const codigos = extraerCodigosTecnicos(
    "STM32H743 publica /uuv/cmd_vel con 0x120 usando nav2_controller",
  );

  assert.ok(codigos.includes("STM32H743"));
  assert.ok(codigos.includes("/uuv/cmd_vel"));
  assert.ok(codigos.includes("0x120"));
  assert.ok(codigos.includes("nav2_controller"));
});

test("compara búsqueda simple contra coincidencia exacta de código", () => {
  const sinPrecision = buscarConPrecision(
    entradas,
    "STM32H743",
    { habilitada: false },
  );
  const conPrecision = buscarConPrecision(
    [entradas[1], entradas[0]],
    "STM32H743",
    { habilitada: true },
  );

  assert.deepEqual(sinPrecision.map((resultado) => resultado.id), ["wiki-stm"]);
  assert.equal(conPrecision[0].id, "wiki-stm");
  assert.equal(conPrecision[0].motivo, "codigo-exacto");
});

test("prioriza tópicos técnicos y expone su motivo", () => {
  const resultados = buscarConPrecision(
    [
      {
        id: "uuv",
        titulo: "Comandos UUV",
        ruta: "/wiki/uuv",
        tipo: "wiki",
        codigos: ["/uuv/cmd_vel"],
        texto: "Publicación de velocidad",
      },
    ],
    "/uuv/cmd_vel",
    { habilitada: true },
  );

  assert.equal(resultados[0].motivo, "topico");
});

test("alterna entre tokens estándar y Modo Campo", () => {
  assert.strictEqual(
    obtenerTokensTemaCampo({ habilitado: false, altoContraste: false }),
    TOKENS_ESTANDAR,
  );
  assert.strictEqual(
    obtenerTokensTemaCampo({ habilitado: true, altoContraste: true }),
    TOKENS_MODO_CAMPO,
  );
  assert.equal(TOKENS_MODO_CAMPO.fondo, "#ffffff");
  assert.equal(TOKENS_MODO_CAMPO.texto, "#09090b");
});

test("clasifica un paquete offline fresco", () => {
  const evaluacion = evaluarPaqueteOffline({
    proyecto: "UUV Atlas",
    sha: "abc123",
    actualizadoIso: "2026-12-19T10:00:00Z",
    ahoraIso: "2026-12-19T16:00:00Z",
  });

  assert.equal(evaluacion.estado, "fresco");
  assert.equal(evaluacion.manifiesto.descarga.modo, "1-clic");
  assert.equal(evaluacion.manifiesto.sha, "abc123");
});

test("clasifica paquetes envejecidos y desactualizados", () => {
  const envejecido = evaluarPaqueteOffline({
    proyecto: "USV Delta",
    sha: "def456",
    actualizadoIso: "2026-12-16T00:00:00Z",
    ahoraIso: "2026-12-19T00:00:00Z",
    maxHorasFrescura: 48,
  });
  const desactualizado = evaluarPaqueteOffline({
    proyecto: "UUV Sigma",
    sha: "ghi789",
    actualizadoIso: "2026-12-10T00:00:00Z",
    ahoraIso: "2026-12-19T00:00:00Z",
    maxHorasFrescura: 48,
  });

  assert.equal(envejecido.estado, "envejecido");
  assert.equal(desactualizado.estado, "desactualizado");
});

test("calcula progreso de onboarding de software", () => {
  const ruta = obtenerRutaOnboarding("software");
  const progreso = calcularProgresoOnboarding("software", [ruta[0].id]);

  assert.ok(ruta.length >= 4);
  assert.equal(progreso.total, ruta.length);
  assert.equal(progreso.completados, 1);
  assert.equal(progreso.porcentaje, 25);
  assert.equal(progreso.siguientePaso?.id, ruta[1].id);
});

test("calcula progreso para electrónica y mecánica", () => {
  for (const disciplina of ["electronica", "mecanica"]) {
    const ruta = obtenerRutaOnboarding(disciplina);
    const progreso = calcularProgresoOnboarding(
      disciplina,
      ruta.map((paso) => paso.id),
    );

    assert.ok(ruta.length >= 4);
    assert.equal(progreso.completados, progreso.total);
    assert.equal(progreso.porcentaje, 100);
    assert.equal(progreso.siguientePaso, undefined);
  }
});

test("un tópico no genera códigos con sus segmentos y conserva los paquetes independientes", () => {
  assert.deepEqual(extraerCodigosTecnicos("/uuv/cmd_vel"), ["/uuv/cmd_vel"]);
  assert.deepEqual(
    extraerCodigosTecnicos("/uuv/cmd_vel con nav2_controller y cmd_vel"),
    ["/uuv/cmd_vel", "nav2_controller", "cmd_vel"],
  );

  const entrada = (id, texto) => ({
    id, titulo: id, ruta: "/" + id, tipo: "wiki", codigos: [], texto,
  });
  const resultados = buscarConPrecision(
    [entrada("usv", "Publica /usv/cmd_vel"), entrada("uuv", "Publica /uuv/cmd_vel")],
    "/uuv/cmd_vel",
    { habilitada: true },
  );
  assert.deepEqual(resultados.map((r) => [r.id, r.motivo]), [["uuv", "topico"]]);
});

test("el onboarding solo enlaza páginas que el proyecto publica", () => {
  const pagina = (route) => ({ route });
  const proyecto = {
    id: "uuv",
    repo: "org/uuv",
    disciplinas: { electronica: { plantilla: "electronica", editores: [] } },
    pageList: [
      pagina("/uuv/software/arquitectura-control/"),
      pagina("/uuv/electronica/sensores-uuv-usv/"),
      pagina("/uuv/mecanica/casco-flotabilidad/"),
    ],
  };
  const rutas = (disciplina, p) => obtenerRutaOnboarding(disciplina, p).map((paso) => paso.rutaWiki);

  assert.deepEqual(rutas("software", proyecto), [
    "/uuv/software/arquitectura-control/", "/uuv/software/", "/uuv/software/", "/uuv/software/",
  ]);
  assert.deepEqual(rutas("electronica", proyecto), [
    "/uuv/electronica/", "/uuv/electronica/sensores-uuv-usv/", "/uuv/electronica/", "/uuv/electronica/",
  ]);
  assert.deepEqual(rutas("mecanica", proyecto), [
    "/uuv/mecanica/casco-flotabilidad/", undefined, undefined, undefined,
  ], "sin portada de la disciplina no se inventa un destino");
  assert.deepEqual(rutas("software"), [undefined, undefined, undefined, undefined]);
  assert.equal(
    calcularProgresoOnboarding("software", [], proyecto).siguientePaso.rutaWiki,
    "/uuv/software/arquitectura-control/",
  );
});

test("un tópico de un solo segmento se conserva y no coincide con el nombre suelto", () => {
  for (const [texto, esperado] of [
    ["/cmd_vel", ["/cmd_vel"]],
    ["Publica en /cmd_vel.", ["/cmd_vel"]],
    ["`/cmd_vel`, (/odom) y tópico:/tf", ["/cmd_vel", "/odom", "/tf"]],
    ["remap cmd_vel:=/uuv/cmd_vel", ["/uuv/cmd_vel", "cmd_vel"]],
    ["/uuv/cmd_vel/", ["/uuv/cmd_vel"]],
    ["", []],
    ["/", []],
  ]) assert.deepEqual(extraerCodigosTecnicos(texto), esperado, texto);

  const entrada = (id, codigos) => ({ id, titulo: id, ruta: "/wiki/" + id, tipo: "wiki", codigos, texto: "" });
  const r = buscarConPrecision([entrada("suelto", ["cmd_vel"]), entrada("topico", ["/cmd_vel"])], "/cmd_vel", { habilitada: true });
  assert.deepEqual(r.map((x) => [x.id, x.motivo]), [["topico", "topico"]]);
});

test("rutas de archivos, URL, fechas y unidades no son tópicos", () => {
  for (const texto of [
    "src/control", "src/uuv/control", "./launch/uuv", "../src/uuv", "~/ws/src", "C:/Users/demo/ws", "/control.yaml", "/config/uuv.yaml",
    "/etc/hosts", "/dev/ttyUSB0", "/tmp", "/wiki/",
    "https://docs.example/uuv/control", "http://127.0.0.1:4321/uuv", "https://docs.example/?t=/uuv/odom", "www.docs.example/uuv/x",
    "12/dic/2026", "2026/12/23", "23/Dic", "km/h", "entrada/salida", "</code>",
  ]) assert.deepEqual(extraerCodigosTecnicos(texto).filter((c) => c.startsWith("/")), [], texto);
  assert.deepEqual(extraerCodigosTecnicos("src/lib/nav2_controller.ts"), [], "las partes de una ruta siguen sin ser códigos sueltos");
});
