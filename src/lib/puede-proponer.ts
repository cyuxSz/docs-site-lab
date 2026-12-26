// ¿Se muestra «Proponer cambio»? Lo decide el servidor: función configurada y rol de edición. Va aparte para que quien solo
// lee no descargue nada más.
export const URL_WIKI = "/api/wiki/";

export async function puedeProponer(fetch: (url: string, init: RequestInit) => Promise<Response>, proyecto: string): Promise<boolean> {
  try {
    const r = await fetch(`${URL_WIKI}?${new URLSearchParams({ proyecto })}`, { credentials: "same-origin", cache: "no-store" });
    return r.status === 200 && (await r.json())?.puede === true;
  } catch {
    return false;
  }
}
