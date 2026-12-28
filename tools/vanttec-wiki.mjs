#!/usr/bin/env node
// Comando vanttec-wiki: crea, revisa, muestra y actualiza la wiki del repositorio donde se corre.
// Aquí solo está la entrada; la lógica vive en tools/wiki/.
import { interrumpir, main } from "./wiki/cli.mjs";
import { crearContexto } from "./wiki/contexto.mjs";

const ctx = crearContexto();
for (const senal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(senal, () => interrumpir(ctx, senal));
process.exitCode = await main(process.argv.slice(2), ctx);
