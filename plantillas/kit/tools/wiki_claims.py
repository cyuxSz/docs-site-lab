#!/usr/bin/env python3
"""Valida que las afirmaciones de openwiki/ y del README sigan respaldadas por el código.

Una afirmación es cualquier línea de un .md que enlaza a código con un ancla de
líneas, p. ej. [`archivo.py:16`](../../src/modulo/archivo.py#L16)
o #L11-L23. Este script guarda el hash de las líneas citadas en
openwiki/.claims/claims.json y luego avisa si cambiaron.

Uso:
  python3 tools/wiki_claims.py check              # falla (exit 1) si hay citas rotas o cambiadas, un bloque de código sin
                                                  # cerrar (SIN_CERRAR), un encabezado mal escrito (ENCABEZADO), un enlace a
                                                  # una página que no existe (ENLACE) o citas sin claims.json (SIN_REGISTRO)
                                                  # avisa sin fallar de las citas nuevas o editadas (NUEVA), de las páginas sin
                                                  # título y (AVISO) de los bloques «## …» sin su «> **Idea:** …»
  python3 tools/wiki_claims.py check --fix-moved  # reescribe citas cuyo código solo se movió (sin ambigüedad)
  python3 tools/wiki_claims.py stamp              # registra los hashes; se niega si hay citas CAMBIADA/FALTA/FUERA/MOVIDA
                                                  # o un bloque SIN_CERRAR
  python3 tools/wiki_claims.py stamp --revisado   # registra también las CAMBIADA, tras confirmar que siguen siendo ciertas
"""
import argparse
import bisect
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from posixpath import dirname, join, normpath
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
WIKI = ROOT / "openwiki"
README = ROOT / "README.md"
CLAIMS = WIKI / ".claims" / "claims.json"
# Grupos: etiqueta, apertura, ruta, líneas y cierre. La ruta va entre < y > si tiene espacios; puede llevar título.
LINK = re.compile(
    r"""\[([^\]]*)\]\((\s*(?=<[^<>]*>|[^<])<?)((?<=<)[^<>#]+|(?<!<)[^)#\s<>]+)#L(\d+)(?:-L(\d+))?(>?(?:\s+["'][^)]*)?\s*)\)"""
)
EXTERNAL_SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
BLOCKING = ("CAMBIADA", "FALTA", "FUERA", "ILEGIBLE", "MOVIDA", "SIN_CERRAR")
FENCE = re.compile(r"^ {0,3}(`{3,}(?!`)(?!.*`)|~{3,})")  # con más acentos graves en la línea es código en línea
SANGRADO = re.compile(r" {4}| {0,3}\t")  # bloque de código sin cerco
VINETA = re.compile(r"( {0,3})([-+*]|[0-9]{1,9}[.)])([ \t]+|$)")
RAYA = re.compile(r" {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$")  # «- - -» es una raya, no una lista
TICKS = re.compile(r"`+")
AVISAN = ("NUEVA",)  # se muestran, pero no hacen fallar a check
ESTADOS = ("sin-auditar", "en-revision", "auditada")
CAMPO = re.compile(r"^[\w-]+:(\s|$)")
ENTRE_COMILLAS = re.compile(r"""^(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|'')*')""")
BLANCO = re.compile(r"\s*")
ANGULO = re.compile(r"<([^<>]*)>")
FIN_DESTINO = re.compile(r"[)\s]")
COLA = re.compile(r"(?:\s+(?:\"[^\"]*\"|'[^']*'))?\s*\)")
DEFINICION = re.compile(r"^ {0,3}\[[^\]]+\]:\s*(?:<([^<>]*)>|(\S+))")
IDEA = re.compile(r"^>\s*\*\*Idea:?\*\*:?\s*\S", re.IGNORECASE)


def use_root(root):
    """Revisa ese repositorio en vez del que contiene este script."""
    global ROOT, WIKI, README, CLAIMS
    ROOT = Path(root).resolve()
    WIKI = ROOT / "openwiki"
    README = ROOT / "README.md"
    CLAIMS = WIKI / ".claims" / "claims.json"


def read_text(path):
    """Solo archivos normales dentro del repositorio: uno ajeno puede traer un enlace a un dispositivo o a otra carpeta."""
    try:
        real = path.resolve()
        if not real.is_file() or not real.is_relative_to(ROOT):
            return None
        return real.read_text(encoding="utf-8")
    except (OSError, RuntimeError, UnicodeDecodeError):
        return None


def read_lines(path):
    text = read_text(path)
    return None if text is None else text.replace("\r\n", "\n").split("\n")


def digest(lines):
    return hashlib.sha256("\n".join(l.rstrip() for l in lines).encode()).hexdigest()


def statement(line):
    text = LINK.sub(lambda m: m.group(1), line)
    return re.sub(r"\s+", " ", re.sub(r"^\s*(?:[-*]|\d+\.|\|)\s*", "", text)).strip()


def pages():
    md_files = sorted(WIKI.rglob("*.md")) if WIKI.exists() else []
    return ([README] if README.exists() else []) + md_files


def code_spans(line):
    """Intervalos [inicio, fin) de code spans: cada racha de N comillas se empareja con la siguiente de N exactas."""
    runs = [(m.start(), m.end()) for m in TICKS.finditer(line)]
    by_size = {}
    for idx, (a, b) in enumerate(runs):
        by_size.setdefault(b - a, []).append(idx)
    pointer = {size: 0 for size in by_size}
    spans, i = [], 0
    while i < len(runs):
        size = runs[i][1] - runs[i][0]
        positions = by_size[size]
        p = pointer[size]
        while p < len(positions) and positions[p] <= i:
            p += 1
        pointer[size] = p
        if p >= len(positions):
            i += 1
            continue
        j = positions[p]
        spans.append((runs[i][0], runs[j][1]))
        i = j + 1
    return spans


def closes(fm, line, fence):
    """¿Esta línea cierra el cerco? Mismo carácter, al menos igual de largo y solo espacios después."""
    return bool(fm) and fm.group(1).startswith(fence) and not line[fm.end():].strip()


def scan():
    """Devuelve (citas encontradas, páginas ilegibles, bloques de código sin cerrar como «página:línea»)."""
    found, unreadable, unclosed = [], [], []
    for md in pages():
        lines = read_lines(md)
        if lines is None:
            unreadable.append(md.relative_to(ROOT).as_posix())
            continue
        fence, fence_line = None, 0
        for n, line in enumerate(lines, 1):
            fm = FENCE.match(line)
            if fence:
                if closes(fm, line, fence):
                    fence = None
                continue
            if fm:
                fence, fence_line = fm.group(1), n
                continue
            spans = code_spans(line)
            starts = [a for a, _ in spans]
            for m in LINK.finditer(line):
                k = bisect.bisect_right(starts, m.start()) - 1
                if k >= 0 and m.start() < spans[k][1]:
                    continue
                raw_target = m.group(3)
                if EXTERNAL_SCHEME.match(raw_target):
                    continue
                target = (md.parent / unquote(raw_target)).resolve()
                inside = target.is_relative_to(ROOT)
                start = int(m.group(4))
                end = int(m.group(5) or start)
                found.append({
                    "page": md.relative_to(ROOT).as_posix(),
                    "page_line": n,
                    "statement": statement(line),
                    "path": target.relative_to(ROOT).as_posix() if inside else raw_target,
                    "outside": not inside,
                    "lines": [start, end],
                    "link": m.group(0),
                })
        if fence:
            unclosed.append(f"{md.relative_to(ROOT).as_posix()}:{fence_line}")
    return found, unreadable, unclosed


def without_idea():
    """Bloques (H2 con contenido) sin su idea debajo, como «página:línea  título». Solo informa."""
    out = []
    for md in pages():
        rel = md.relative_to(ROOT).as_posix()
        if md == README or re.search(r"openwiki/(index|INSTRUCTIONS|rutas)\.md$|openwiki/rutas/", rel):
            continue
        fence, text = None, []
        parrafo = False
        lista = 0  # columna donde empieza el contenido de la lista abierta; 0 fuera de una lista
        for n, line in enumerate(read_lines(md) or [], 1):
            fm = FENCE.match(line)
            sangria = len(re.match(r"\s*", line).group().expandtabs(4))
            en_lista = lista > 0 and sangria >= lista
            # «===» o «---» bajo un párrafo lo convierte en título: ahí termina.
            subrayado = parrafo and re.match(r" {0,3}(?:=+|-+)[ \t]*$", line)
            if line.strip() and not en_lista:
                v = None if fence or subrayado or RAYA.match(line) else VINETA.match(line)
                if v and parrafo and v.group(2)[0].isdigit() and int(v.group(2)[:-1]) != 1:
                    v = None
                hueco = len(v.group().expandtabs(4)) - v.end(2) if v else 0
                lista = v.end(2) + (hueco if 1 <= hueco <= 4 else 1) if v else 0
            # Lo que va dentro de una lista o de un bloque de código es contenido: ni título ni idea.
            inside = bool(fence or fm or en_lista or SANGRADO.match(line))
            if fence:
                fence = None if closes(fm, line, fence) else fence
            elif fm:
                fence = fm.group(1)
            parrafo = not inside and not lista and not subrayado and bool(line.strip()) and not RAYA.match(line) and not re.match(r" {0,3}(?:#{1,6}(?:\s|$)|>)", line)
            if line.strip():
                text.append((n, "contenido" if inside else line.strip()))
        for (n, line), (_, following) in zip(text, text[1:]):
            titulo = re.fullmatch(r"##\s+(.+?)\s*#*", line)
            if titulo and not re.match(r"##?\s", following) and not IDEA.match(following):
                out.append(f"{rel}:{n}  {titulo.group(1)}")
    return out


def encabezado(lines):
    """Problemas del encabezado YAML como (línea, mensaje, falla). Un «---» que no encierra campos es una raya normal."""
    if not lines or lines[0].lstrip("\ufeff").rstrip() != "---":
        return [(1, "no tiene encabezado: añade al principio «---», «title: …», «description: …» y «---»", False)]
    end = next((i for i, l in enumerate(lines[1:], 1) if l.rstrip() == "---"), None)
    if end is None:
        if len(lines) > 1 and CAMPO.match(lines[1]):
            return [(1, "el encabezado no se cierra: añade una línea «---» después del último campo", True)]
        return []
    if not any(re.match(r"[\w-]+:(?!//)", l) for l in lines[1:end]):
        return []  # texto entre dos rayas
    out, seen = [], set()
    for n, line in enumerate(lines[1:end], 2):
        if not line.strip() or line.startswith("#"):
            continue
        if line[0] in " \t" or re.match(r"-(\s|$)", line):
            if not seen:
                out.append((n, f"«{line.strip()[:60]}» no pertenece a ningún campo: escribe «campo: valor»", True))
            continue
        if not CAMPO.match(line):
            out.append((n, f"«{line.strip()[:60]}» no es un campo: escribe «campo: valor», con un espacio tras los dos puntos", True))
            continue
        name, value = line.split(":", 1)
        value = value.strip()
        if value[:1] in ("\"", "'"):  # un valor entre comillas puede seguir en las líneas con sangría
            stop = n
            while stop < end and (lines[stop][:1] in (" ", "\t") or not lines[stop].strip()):
                stop += 1
            value = "\n".join([value, *lines[n:stop]]).strip()
        if name in seen:
            out.append((n, f"el campo «{name}» está repetido: deja solo uno", True))
        seen.add(name)
        quoted = ENTRE_COMILLAS.match(value)
        if quoted and all(re.match(r"\s*(?:#|$)", l) for l in value[quoted.end():].split("\n")):  # detrás, solo comentarios
            value = quoted.group(0)
        elif value[:1] in ("\"", "'"):
            out.append((n, f"las comillas de «{name}» no se cierran bien", True))
        if name == "estado":
            state = re.sub(r"\s+#.*$", "", value).strip("\"'")
            if state and state not in ESTADOS:
                out.append((n, f"estado «{state[:40]}» no es válido: usa {', '.join(ESTADOS)}", True))
    if "title" not in seen:
        out.append((1, "el encabezado no tiene «title»: añade «title: Nombre de la página»", False))
    return out


def prose(lines):
    """Líneas (número, texto) fuera de los bloques de código, con el código en línea tapado."""
    fence = None
    for n, line in enumerate(lines, 1):
        fm = FENCE.match(line)
        if fence:
            if closes(fm, line, fence):
                fence = None
            continue
        if fm:
            fence = fm.group(1)
            continue
        out, last = [], 0
        for a, b in code_spans(line):
            out += [line[last:a], "`" * (b - a)]
            last = b
        yield n, "".join(out) + line[last:]


def link_targets(line):
    """Destinos de los enlaces [texto](destino "título"), sin volver a recorrer lo ya descartado."""
    out, pos, end = [], line.find("]("), -1
    while pos >= 0:
        start, after = BLANCO.match(line, pos + 2).end(), pos + 1
        angle = ANGULO.match(line, start)
        tail = angle and COLA.match(line, angle.end())
        if tail:
            out.append(angle.group(1))
        else:
            if end < start:
                m = FIN_DESTINO.search(line, start)
                end = m.start() if m else len(line)
            tail = COLA.match(line, end) if end > start else None
            if tail:
                out.append(line[start:end])
        pos = line.find("](", tail.end() if tail else after)
    return out


def broken_links(page, lines, known):
    """Enlaces a páginas de openwiki/ que no existen, como (línea, destino, página buscada). Distingue mayúsculas."""
    for n, line in prose(lines):
        found = link_targets(line)
        found += [m.group(1) or m.group(2) or "" for m in [DEFINICION.match(line)] if m]
        for raw in found:
            target = unquote(re.split(r"[#?]", raw, maxsplit=1)[0])
            if not target or target.startswith("/") or EXTERNAL_SCHEME.match(raw) or not target.endswith(".md"):
                continue
            full = normpath(join(dirname(page), target))
            if full.startswith("openwiki/") and full not in known:
                yield n, raw, full


def page_problems():
    """Problemas de encabezado y de enlaces: (tipo, mensaje, falla)."""
    out = []
    wiki = [p for p in pages() if p != README]
    known = {p.relative_to(ROOT).as_posix() for p in wiki}
    for md in wiki:
        rel, lines = md.relative_to(ROOT).as_posix(), read_lines(md)
        if lines is None:
            continue
        out += [("ENCABEZADO", f"{rel}:{n}  {'' if fails else 'aviso: '}{msg}", fails) for n, msg, fails in encabezado(lines)]
        out += [
            ("ENLACE", f"{rel}:{n}  {raw} no existe ({full}): corrige la ruta o quita el enlace", True)
            for n, raw, full in broken_links(rel, lines, known)
        ]
    return out


def key(c):
    return f'{c["page"]}|{c["path"]}#L{c["lines"][0]}-L{c["lines"][1]}|{c["statement"]}'


def relocate(src, old_hash, length):
    """Todas las posiciones (1-based) donde aparece el bloque citado."""
    return [(i + 1, i + length) for i in range(len(src) - length + 1) if digest(src[i:i + length]) == old_hash]


def head():
    try:
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return None


def load_stored():
    stored = {}
    if CLAIMS.exists():
        text = read_text(CLAIMS)
        if text is None:
            sys.exit(f"{CLAIMS.relative_to(ROOT).as_posix()} no se puede leer: tiene que ser un archivo normal del repositorio, en UTF-8.")
        try:
            data = json.loads(text)
        except ValueError:
            sys.exit(f"{CLAIMS.relative_to(ROOT).as_posix()} no es un JSON válido: recupéralo de git, o bórralo y corre stamp.")
        for c in data.get("claims", []):
            stored[(c["page"], c["evidence"]["path"], tuple(c["evidence"]["lines"]), c["statement"])] = c["evidence"]["sha256"]
    return stored


def audit():
    """Devuelve (citas, problemas) donde cada problema es (tipo, cita, mensaje, nueva_ubicación)."""
    stored = load_stored()
    # La misma cita con otro texto: la línea se editó. Se compara con el código que estaba registrado.
    edited = {(page, path, lines): sha for (page, path, lines, _), sha in stored.items()}
    claims, unreadable, unclosed = scan()
    problems = [("ILEGIBLE", None, f"{p} no se puede leer como UTF-8", None) for p in unreadable]
    problems += [
        ("SIN_CERRAR", None, f"{w}  bloque de código sin cerrar: las citas que siguen no se revisan", None) for w in unclosed
    ]
    if claims and not CLAIMS.exists():
        problems.append(("SIN_REGISTRO", None, f"falta {CLAIMS.relative_to(ROOT).as_posix()}: revisa las citas y corre stamp", None))
    for c in claims:
        a, b = c["lines"]
        where = f'{c["page"]}:{c["page_line"]}'
        if c.get("outside"):
            problems.append(("FALTA", c, f'{where}  {c["path"]} apunta fuera del repositorio', None))
            continue
        if a < 1 or b < a:
            problems.append(("FUERA", c, f'{where}  {c["path"]}#L{a}-L{b} tiene rango de líneas inválido', None))
            continue
        src = read_lines(ROOT / c["path"])
        if src is None:
            problems.append(("FALTA", c, f'{where}  {c["path"]} ya no existe o no es legible', None))
            continue
        old = stored.get((c["page"], c["path"], (a, b), c["statement"]))
        if b > len(src):
            # Aunque el archivo sea más corto, el bloque puede seguir entero más arriba.
            locs = relocate(src, old, b - a + 1) if old else []
            if len(locs) == 1:
                problems.append(("MOVIDA", c, f'{where}  {c["path"]}#L{a}-L{b} -> #L{locs[0][0]}-L{locs[0][1]}', locs[0]))
                continue
            problems.append(("FUERA", c, f'{where}  {c["path"]}#L{a}-L{b} pasa del final del archivo ({len(src)} líneas)', None))
            continue
        if old is None:
            old = edited.get((c["page"], c["path"], (a, b)))
            c["edited"] = old is not None
        if old is None or (c.get("edited") and digest(src[a - 1:b]) == old):
            problems.append(("NUEVA", c, f'{where}  {c["path"]}#L{a}-L{b} sin registrar (revísala y corre stamp)', None))
        elif digest(src[a - 1:b]) != old:
            locs = relocate(src, old, b - a + 1)
            if len(locs) == 1:
                problems.append(("MOVIDA", c, f'{where}  {c["path"]}#L{a}-L{b} -> #L{locs[0][0]}-L{locs[0][1]}', locs[0]))
            elif locs:
                found = ", ".join(f"L{x}" for x, _ in locs)
                problems.append(("CAMBIADA", c, f'{where}  {c["path"]}#L{a}-L{b} se movió pero aparece en varias partes ({found}); elige a mano', None))
            else:
                problems.append(("CAMBIADA", c, f'{where}  {c["path"]}#L{a}-L{b}  «{c["statement"][:90]}»', None))
    return claims, problems


def fix_moved(moved):
    """Reescribe cada enlace en su línea exacta, todos a la vez, para no encadenar reemplazos."""
    targets = {(c["page"], c["page_line"], c["link"]): loc for c, loc in moved}
    for page in {c["page"] for c, _ in moved}:
        md = ROOT / page
        text = read_text(md)
        newline = "\r\n" if "\r\n" in text else "\n"

        def rewrite(m, n):
            loc = targets.get((page, n, m.group(0)))
            if not loc:
                return m.group(0)
            na, nb = loc
            rng = f"{na}" if na == nb else f"{na}-{nb}"
            label = re.sub(r":\d+(?:-\d+)?(`?)$", rf":{rng}\1", m.group(1))
            anchor = f"#L{na}" if na == nb else f"#L{na}-L{nb}"
            return f"[{label}]({m.group(2)}{m.group(3)}{anchor}{m.group(6)})"

        lines = text.replace("\r\n", "\n").split("\n")
        lines = [LINK.sub(lambda m, n=n: rewrite(m, n), line) for n, line in enumerate(lines, 1)]
        md.write_bytes(newline.join(lines).encode("utf-8"))
    print(f"{len(moved)} citas movidas reescritas; corre stamp para registrarlas.")


def stamp(args):
    claims, problems = audit()
    blocking = [p for p in problems if p[0] in BLOCKING and not (p[0] == "CAMBIADA" and args.revisado)]
    if blocking:
        for kind, _, msg, _ in blocking:
            print(f"{kind:<9} {msg}")
        if any(p[0] == "MOVIDA" for p in blocking):
            print("Hay citas MOVIDA: corre primero check --fix-moved para reescribirlas.")
        print("No se registró nada. Corrige la wiki o, si revisaste las CAMBIADA y siguen siendo ciertas, usa stamp --revisado.")
        return 1
    records = []
    for c in claims:
        a, b = c["lines"]
        src = read_lines(ROOT / c["path"])
        records.append({
            "id": hashlib.sha1(key(c).encode()).hexdigest()[:12],
            "page": c["page"],
            "statement": c["statement"],
            "evidence": {"path": c["path"], "lines": [a, b], "sha256": digest(src[a - 1:b])},
        })
    CLAIMS.parent.mkdir(parents=True, exist_ok=True)
    CLAIMS.write_text(
        json.dumps({"schemaVersion": 1, "commit": head(), "claims": records}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"{len(records)} afirmaciones registradas en {CLAIMS.relative_to(ROOT).as_posix()}")
    return 0


def check(args):
    _, problems = audit()
    for kind, _, msg, _ in problems:
        print(f"{kind:<9} {msg}")
    wiki = page_problems()
    for kind, msg, _ in wiki:
        print(f"{kind:<10} {msg}")
    for where in without_idea():
        print(f"{'AVISO':<9} {where}: bloque sin idea («> **Idea:** …» bajo el título)")
    moved = [(c, loc) for kind, c, _, loc in problems if kind == "MOVIDA"]
    if args.fix_moved and moved:
        fix_moved(moved)
    failed = sum(1 for p in problems if p[0] not in AVISAN) + sum(1 for p in wiki if p[2])
    pending = sum(1 for p in problems if p[0] in AVISAN)
    if pending:
        note = f"{pending} cita(s) nuevas o editadas: no hacen fallar la revisión. Compruébalas y corre stamp."
        print(note)
        if os.environ.get("GITHUB_ACTIONS") == "true":  # a la vista en el PR: verde no quiere decir registrado
            print(f"::warning title=Citas sin registrar::{note}")
    if failed:
        print(f"{failed} problema(s)")
    elif not pending:
        print("Todas las afirmaciones siguen respaldadas por el código.")
    return 1 if failed else 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check")
    c.add_argument("--fix-moved", action="store_true")
    c.add_argument("--raiz", help="repositorio que se revisa (por defecto, el que contiene este script)")
    s = sub.add_parser("stamp")
    s.add_argument("--revisado", action="store_true", help="registra también las citas CAMBIADA ya revisadas")
    args = ap.parse_args()
    if getattr(args, "raiz", None):
        use_root(args.raiz)
    sys.exit(check(args) if args.cmd == "check" else stamp(args))


if __name__ == "__main__":
    main()
