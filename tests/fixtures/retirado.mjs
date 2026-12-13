// Lo que se retiró con el login de la app (lote quitar-login-app): el prefijo de los tokens de alcance completo, sus
// filas y sus rutas. Los tests que comprueban que ya no autentican ni responden lo importan de aquí, que es el único
// fixture que puede nombrarlos (tests/quitar-app-rust.test.mjs lo excluye de la búsqueda de rastros).
export const PREFIJO_RETIRADO = "vtd_";
export const RUTAS_RETIRADAS = Object.freeze(["/auth/app/iniciar", "/auth/app/autorizar", "/auth/app/dispositivos", "/auth/app/canje"]);
// Campos de una fila como las que se emitían: se insertan con insertarToken(env, { login, ...FILA_RETIRADA }).
export const FILA_RETIRADA = Object.freeze({ prefijo: PREFIJO_RETIRADO, tipo: "dispositivo", alcance: "completo" });
