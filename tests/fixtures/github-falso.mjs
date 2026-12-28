// GitHub de mentira para las pruebas de /api/wiki: guarda archivos, ramas y PR en memoria y responde a las rutas que usa
// lib/github-app.mjs. `fallar(paso)` hace fallar la siguiente petición que coincida. Nada sale a la red.
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";

export const TOKEN = "ghs_token-secreto-de-instalacion";
export const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const PEM_PKCS1 = privateKey.export({ type: "pkcs1", format: "pem" });
export const PEM_PKCS8 = privateKey.export({ type: "pkcs8", format: "pem" });
export const shaBlob = (t) => createHash("sha1").update(`blob ${Buffer.byteLength(t)}\0`).update(t).digest("hex");
const sha1 = (t) => createHash("sha1").update(t).digest("hex");

export function githubFalso({ repo = "org/wiki", base = "main", archivos = {}, modos = {}, bytes = {}, truncado = false } = {}) {
  const g = { repo, base, archivos: { ...archivos }, ramas: new Map(), prs: [], peticiones: [], permisos: [], instalada: true, fallos: [], tokens: 0 };
  const arboles = new Map(); // sha → archivos
  const commits = new Map(); // sha → { tree, parents, message }
  const historia = []; // commits por los que pasó la rama base
  const contenido = (r) => bytes[r] ?? Buffer.from(g.archivos[r] ?? "", "utf8");
  const guardarArbol = (a) => {
    const s = sha1(`arbol${JSON.stringify(a)}`);
    arboles.set(s, { ...a });
    return s;
  };
  const cabeza = () => {
    const arbol = guardarArbol(g.archivos);
    const c = sha1(`commit${arbol}`);
    commits.set(c, { tree: arbol, parents: [], message: "base" });
    if (historia.at(-1) !== c) historia.push(c);
    return c;
  };
  // Lo que haría alguien con permiso de escritura: un commit encima de la rama con estos cambios.
  g.empujar = (rama, cambios, extra = {}) => {
    const arbol = guardarArbol({ ...arboles.get(commits.get(g.ramas.get(rama)).tree), ...cambios });
    const c = sha1(`empujado${arbol}${commits.size}`);
    commits.set(c, { tree: arbol, parents: [g.ramas.get(rama)], message: "a mano", ...extra });
    g.ramas.set(rama, c);
    return c;
  };
  g.commit = (sha) => commits.get(sha);
  const json = (status, x) => new Response(x === null ? null : JSON.stringify(x), { status, headers: { "content-type": "application/json; charset=utf-8" } });
  g.fallar = (patron, status, { despues = false, veces = 1 } = {}) => g.fallos.push({ patron, status, despues, veces });
  g.escrituras = () => g.peticiones.filter((p) => p.metodo !== "GET" && !p.ruta.startsWith("/app/"));

  function atender(metodo, ruta, cuerpo, headers) {
    const raiz = `/repos/${repo}`;
    if (ruta === `${raiz}/installation`) {
      const [h, p, f] = headers.authorization.replace("Bearer ", "").split(".");
      if (!createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(f, "base64url"))) return json(401, {});
      g.jwt = JSON.parse(Buffer.from(p, "base64url").toString());
      return g.instalada ? json(200, { id: 77 }) : json(404, { message: "Not Found" });
    }
    if (ruta === "/app/installations/77/access_tokens") {
      g.permisos.push(cuerpo);
      g.tokens++;
      return json(201, { token: TOKEN });
    }
    if (headers.authorization !== `Bearer ${TOKEN}`) return json(401, { message: "Bad credentials" });
    if (!ruta.startsWith(raiz)) return json(404, {});
    const url = new URL(`https://x${ruta.slice(raiz.length)}`);
    const r = decodeURIComponent(url.pathname);
    let m;
    if (metodo === "GET" && (m = /^\/git\/ref\/heads\/(.+)$/.exec(r))) {
      const s = m[1] === base ? cabeza() : g.ramas.get(m[1]);
      return s ? json(200, { object: { sha: s, type: "commit" } }) : json(404, { message: "Not Found" });
    }
    if (metodo === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(r))) {
      const c = commits.get(m[1]);
      return c ? json(200, { sha: m[1], message: c.message, tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })) }) : json(404, {});
    }
    if (metodo === "GET" && (m = /^\/compare\/(\w+)\.\.\.(\w+)$/.exec(r))) {
      const [a, b] = [historia.indexOf(m[1]), historia.indexOf(m[2])];
      return commits.has(m[1]) && commits.has(m[2]) ? json(200, { status: a < 0 || b < 0 ? "diverged" : a === b ? "identical" : a < b ? "ahead" : "behind", files: [] }) : json(404, {});
    }
    if (metodo === "GET" && (m = /^\/git\/trees\/(\w+)$/.exec(r))) {
      if (!url.searchParams.has("recursive")) return json(200, { tree: [{ path: "openwiki", type: "tree", mode: "040000", sha: m[1] }, { path: "src", type: "tree", mode: "040000", sha: "f".repeat(40) }] });
      const a = arboles.get(m[1]);
      const tree = Object.keys(a).filter((x) => x.startsWith("openwiki/")).map((x) => ({ path: x.slice(9), type: "blob", mode: modos[x] ?? "100644", sha: createHash("sha1").update(`blob ${contenido(x).length}\0`).update(contenido(x)).digest("hex"), size: contenido(x).length }));
      return json(200, { tree, truncated: truncado });
    }
    if (metodo === "GET" && (m = /^\/git\/blobs\/(\w+)$/.exec(r))) {
      const x = Object.keys(g.archivos).find((k) => createHash("sha1").update(`blob ${contenido(k).length}\0`).update(contenido(k)).digest("hex") === m[1]);
      return x ? json(200, { encoding: "base64", content: contenido(x).toString("base64").replace(/(.{60})/g, "$1\n") }) : json(404, {});
    }
    if (metodo === "GET" && (m = /^\/contents\/(.+)$/.exec(r))) {
      const ref = url.searchParams.get("ref");
      const a = arboles.get(commits.get(g.ramas.get(ref) ?? ref)?.tree);
      if (Object.keys(a ?? {}).some((k) => k.startsWith(`${m[1]}/`))) return json(200, []);
      return a && m[1] in a ? new Response(a[m[1]], { status: 200, headers: { "content-type": "application/vnd.github.raw+json" } }) : json(404, {});
    }
    if (metodo === "POST" && r === "/git/trees") return json(201, { sha: guardarArbol({ ...arboles.get(cuerpo.base_tree), ...Object.fromEntries(cuerpo.tree.map((t) => [t.path, t.content])) }) });
    if (metodo === "POST" && r === "/git/commits") {
      const s = sha1(`c${cuerpo.tree}${commits.size}`);
      commits.set(s, { tree: cuerpo.tree, parents: cuerpo.parents, message: cuerpo.message });
      return json(201, { sha: s });
    }
    if (metodo === "POST" && r === "/git/refs") {
      const rama = cuerpo.ref.replace("refs/heads/", "");
      if (rama === base || g.ramas.has(rama)) return json(422, { message: "Reference already exists" });
      g.ramas.set(rama, cuerpo.sha);
      return json(201, { ref: cuerpo.ref });
    }
    if (metodo === "DELETE" && (m = /^\/git\/refs\/heads\/(.+)$/.exec(r))) return g.ramas.delete(m[1]) ? new Response(null, { status: 204 }) : json(422, {});
    if (metodo === "GET" && r === "/pulls") return json(200, g.prs.filter((p) => `org:${p.head.ref}` === url.searchParams.get("head") && [null, p.base].includes(url.searchParams.get("base"))));
    if (metodo === "POST" && r === "/pulls") {
      if (g.prs.some((p) => p.head.ref === cuerpo.head && p.state === "open")) return json(422, { message: "A pull request already exists" });
      const pr = { number: g.prs.length + 1, html_url: `https://github.com/${repo}/pull/${g.prs.length + 1}`, state: "open", merged_at: null, head: { ref: cuerpo.head, repo: { full_name: repo } }, ...{ title: cuerpo.title, body: cuerpo.body, base: cuerpo.base } };
      g.prs.push(pr);
      return json(201, pr);
    }
    return json(404, { message: `sin ruta ${metodo} ${r}` });
  }

  g.fetch = async (entrada, init = {}) => {
    const url = new URL(entrada);
    if (url.origin !== "https://api.github.com") throw new Error(`fetch inesperado: ${entrada}`);
    const metodo = init.method ?? "GET";
    const ruta = url.pathname + url.search;
    const headers = Object.fromEntries(new Headers(init.headers));
    const cuerpo = init.body ? JSON.parse(init.body) : undefined;
    g.peticiones.push({ metodo, ruta, cuerpo });
    await new Promise((ok) => setTimeout(ok, 1));
    const f = g.fallos.find((x) => x.veces > 0 && x.patron.test(`${metodo} ${ruta}`));
    if (f) f.veces--;
    if (f && !f.despues) {
      if (f.status) return json(f.status, { message: "secreto del repo" });
      throw new TypeError("sin red");
    }
    const res = atender(metodo, ruta, cuerpo, headers);
    if (f) throw new TypeError("respuesta perdida");
    return res;
  };
  return g;
}
