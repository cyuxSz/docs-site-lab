#!/usr/bin/env python3
"""Valida que las afirmaciones de openwiki/ y del README sigan respaldadas por el código.

Una afirmación es cualquier línea de un .md que enlaza a código con un ancla de
líneas, p. ej. [`archivo.py:16`](../../src/modulo/archivo.py#L16)
o #L11-L23. Este script guarda el hash de las líneas citadas en
openwiki/.claims/claims.json y luego avisa si cambiaron.

Uso:
  python3 tools/wiki_claims.py check              # falla (exit 1) si hay citas rotas, cambiadas o sin registrar,
                                                  # o un bloque de código sin cerrar (SIN_CERRAR)
                                                  # avisa (AVISO, sin fallar) de los bloques «## …» sin su «> **Idea:** …»
  python3 tools/wiki_claims.py check --fix-moved  # reescribe citas cuyo código solo se movió (sin ambigüedad)
  python3 tools/wiki_claims.py stamp              # registra los hashes; se niega si hay citas CAMBIADA/FALTA/FUERA/MOVIDA
                                                  # o un bloque SIN_CERRAR
  python3 tools/wiki_claims.py stamp --revisado   # registra también las CAMBIADA, tras confirmar que siguen siendo ciertas
"""
import argparse
import bisect
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIKI = ROOT / "openwiki"
README = ROOT / "README.md"
CLAIMS = WIKI / ".claims" / "claims.json"
LINK = re.compile(r"\[([^\]]*)\]\(([^)#\s]+)#L(\d+)(?:-L(\d+))?\)")
EXTERNAL_SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
BLOCKING = ("CAMBIADA", "FALTA", "FUERA", "ILEGIBLE", "MOVIDA", "SIN_CERRAR")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
TICKS = re.compile(r"`+")
IDEA = re.compile(r"^>\s*\*\*Idea:?\*\*:?\s*\S", re.IGNORECASE)


def read_text(path):
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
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
                if fm and fm.group(1)[0] == fence[0] and len(fm.group(1)) >= len(fence) and not line.strip().strip(fence[0]):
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
                raw_target = m.group(2)
                if EXTERNAL_SCHEME.match(raw_target):
                    continue
                target = (md.parent / raw_target).resolve()
                inside = target.is_relative_to(ROOT)
                start = int(m.group(3))
                end = int(m.group(4) or start)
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
        for n, line in enumerate(read_lines(md) or [], 1):
            fm = FENCE.match(line)
            mark = fm.group(1) if fm else ""
            inside = bool(fence or mark)
            if fence:
                fence = None if mark.startswith(fence) else fence
            elif mark:
                fence = mark
            if line.strip():
                text.append((n, "código" if inside else line.strip()))
        for (n, line), (_, following) in zip(text, text[1:]):
            if re.match(r"##\s", line) and not re.match(r"##?\s", following) and not IDEA.match(following):
                out.append(f"{rel}:{n}  {line[2:].strip()}")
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
        data = json.loads(CLAIMS.read_text(encoding="utf-8"))
        for c in data.get("claims", []):
            stored[(c["page"], c["evidence"]["path"], tuple(c["evidence"]["lines"]), c["statement"])] = c["evidence"]["sha256"]
    return stored


def audit():
    """Devuelve (citas, problemas) donde cada problema es (tipo, cita, mensaje, nueva_ubicación)."""
    stored = load_stored()
    claims, unreadable, unclosed = scan()
    problems = [("ILEGIBLE", None, f"{p} no se puede leer como UTF-8", None) for p in unreadable]
    problems += [
        ("SIN_CERRAR", None, f"{w}  bloque de código sin cerrar: las citas que siguen no se revisan", None) for w in unclosed
    ]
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
        if b > len(src):
            problems.append(("FUERA", c, f'{where}  {c["path"]}#L{a}-L{b} pasa del final del archivo ({len(src)} líneas)', None))
            continue
        old = stored.get((c["page"], c["path"], (a, b), c["statement"]))
        if old is None:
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
            return f"[{label}]({m.group(2)}{anchor})"

        lines = text.replace("\r\n", "\n").split("\n")
        lines = [LINK.sub(lambda m, n=n: rewrite(m, n), line) for n, line in enumerate(lines, 1)]
        md.write_bytes(newline.join(lines).encode("utf-8"))
    print(f"{len(moved)} citas movidas reescritas; corre stamp para registrarlas.")


def stamp(args):
    claims, problems = audit()
    blocking = [p for p in problems if p[0] in BLOCKING and not (args.revisado and p[0] == "CAMBIADA")]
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
    for where in without_idea():
        print(f"{'AVISO':<9} {where}: bloque sin idea («> **Idea:** …» bajo el título)")
    moved = [(c, loc) for kind, c, _, loc in problems if kind == "MOVIDA"]
    if args.fix_moved and moved:
        fix_moved(moved)
    print(f"{len(problems)} problema(s)" if problems else "Todas las afirmaciones siguen respaldadas por el código.")
    return 1 if problems else 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check")
    c.add_argument("--fix-moved", action="store_true")
    s = sub.add_parser("stamp")
    s.add_argument("--revisado", action="store_true", help="registra también las citas CAMBIADA ya revisadas")
    args = ap.parse_args()
    sys.exit(check(args) if args.cmd == "check" else stamp(args))


if __name__ == "__main__":
    main()
