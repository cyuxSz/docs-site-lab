#!/usr/bin/env python3
"""Grafo estático de ROS 2 para el portal de documentación: nodos, topics, servicios, launches y hardware.

Uso:
  python3 tools/ros_graph.py           escribe openwiki/.graph/ros.json
  python3 tools/ros_graph.py --check   falla si ros.json no coincide con el código (CI)

Todo sale del código (CMakeLists, launch files, create_publisher/subscription/service/client),
salvo lo declarado en tools/ros_graph.config.json: launches en uso, capa de cada paquete y hardware.
Cada nodo y arista lleva archivo y línea.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
OUT = ROOT / "openwiki" / ".graph" / "ros.json"
CONFIG_PATH = ROOT / "tools" / "ros_graph.config.json"
CONFIG = json.loads(CONFIG_PATH.read_text(encoding="utf-8")) if CONFIG_PATH.exists() else {}
LEGACY = {c["id"] for c in CONFIG.get("configs", []) if c.get("legado")}
KNOWN_EXTERNAL = {
    "robot_state_publisher",
    "parameter_bridge",
    "create",
    "rviz2",
    "joy_node",
    "static_transform_publisher",
    "ekf_node",
    "usb_cam_node_exe",
}


def rel(p):
    return p.relative_to(ROOT).as_posix()


def strip_cmake_comments(text):
    return [re.sub(r"#.*$", "", l) for l in text.split("\n")]


def cmake_executables(pkg_dir):
    """Ejecutables que el CMakeLists realmente instala (ignora líneas comentadas)."""
    cm = pkg_dir / "CMakeLists.txt"
    if not cm.exists():
        return {}
    text = "\n".join(strip_cmake_comments(cm.read_text(encoding="utf-8", errors="replace")))
    exes = {}
    # install(PROGRAMS path [DESTINATION ...] [RENAME name])
    for m in re.finditer(r"install\s*\(\s*PROGRAMS\s+([^\)]*)\)", text, re.S):
        body = m.group(1)
        line = text[: m.start()].count("\n") + 1
        files = [t for t in body.split() if t.endswith(".py") or t.endswith(".sh")]
        rename = re.search(r"RENAME\s+(\S+)", body)
        for f in files:
            name = rename.group(1) if rename and len(files) == 1 else Path(f).name
            exes[name] = {"source": f"{rel(pkg_dir)}/{f}", "cmake_line": line, "exists": (pkg_dir / f).exists()}
    # add_executable(...) + install(TARGETS ...)
    sources = {}
    for m in re.finditer(r"add_executable\s*\(\s*(\$\{target\}|\w+)\s+([^\s\)]+)", text):
        if not m.group(1).startswith("$"):
            sources[m.group(1)] = (m.group(2), text[: m.start()].count("\n") + 1)
    for m in re.finditer(r"install\s*\(\s*TARGETS\s+([^\)]*)\)", text, re.S):
        for t in m.group(1).split():
            if t in ("DESTINATION", "ARCHIVE", "LIBRARY", "RUNTIME", "EXPORT") or t.startswith("lib/") or t.startswith("$"):
                continue
            if t in sources:
                src, aline = sources[t]
                exes[t] = {"source": f"{rel(pkg_dir)}/{src}", "cmake_line": aline, "exists": (pkg_dir / src).exists()}
    return exes


def launch_nodes(path):
    lines = path.read_text(encoding="utf-8", errors="replace").split("\n")
    text = "\n".join(lines)
    # executable=nombre_variable: resuelve asignaciones simples como executable_name = 'nodo.py'
    strings = dict(re.findall(r"^\s*(\w+)\s*=\s*['\"]([^'\"]+)['\"]\s*$", text, re.M))
    value = r"(?:['\"]([^'\"]+)['\"]|(\w+))"
    resolve = lambda m: m.group(1) or strings.get(m.group(2))
    nodes = []
    for i, l in enumerate(lines):
        m = re.search(r"\bexecutable\s*=\s*" + value, l)
        if not m or l.strip().startswith("#") or not resolve(m):
            continue
        pkg = None
        for j in list(range(i, max(-1, i - 6), -1)) + list(range(i, min(len(lines), i + 6))):
            pm = re.search(r"\bpackage\s*=\s*" + value, lines[j])
            if pm and resolve(pm):
                pkg = resolve(pm)
                break
        var = None
        for j in range(i, max(-1, i - 6), -1):
            vm = re.match(r"\s*(\w+)\s*=\s*Node\(", lines[j])
            if vm:
                var = vm.group(1)
                break
        nodes.append({"package": pkg, "executable": resolve(m), "line": i + 1, "var": var})
    # ¿está dentro de la LaunchDescription final o solo definido?
    used = set(re.findall(r"^\s*(\w+),?\s*$", "\n".join(lines[-80:]), re.M))
    used |= set(re.findall(r"add_action\((\w+)\)", text))
    opening = re.compile(r"LaunchDescription\(\s*\[")
    pos = 0
    while True:
        m = opening.search(text, pos)
        if not m:
            break
        end = text.find("]", m.end())
        if end < 0:
            break
        used |= set(re.findall(r"\w+", text[m.end():end]))
        pos = end + 1
    for n in nodes:
        n["in_description"] = (n["var"] is None) or (n["var"] in used)
    return nodes


# El nombre del topic va como texto ("/pose") o en una variable (pose_topic, self.topic); la variable se resuelve
# con su asignación en el mismo archivo (std::string pose_topic = "/pose"; o self.topic = 'pose').
NAME = r"""(?:['\"]([^'\"]+)['\"]|(?:self\.|this->)?([A-Za-z_]\w*)\s*,)"""
TOPIC_PATTERNS = [
    ("pub", r"create_publisher\s*(?:<[^>]*>)?\s*\(\s*(?:([\w:.]+)\s*,\s*)?" + NAME),
    ("sub", r"create_subscription\s*(?:<[^>]*>)?\s*\(\s*(?:([\w:.]+)\s*,\s*)?" + NAME),
    ("srv", r"create_service\s*(?:<[^>]*>)?\s*\(\s*(?:([\w:.]+)\s*,\s*)?" + NAME),
    ("cli", r"create_client\s*(?:<[^>]*>)?\s*\(\s*(?:([\w:.]+)\s*,\s*)?" + NAME),
    ("act_srv", r"(?:ActionServer|create_server)\s*(?:<[^>]*>)?\s*\(\s*(?:self|this)?\s*,?\s*([\w:.]+)?\s*,?\s*['\"]([^'\"]+)['\"]"),
    ("act_cli", r"(?:ActionClient|create_client<[^>]*Action)\s*(?:<[^>]*>)?\s*\(\s*(?:self|this)?\s*,?\s*([\w:.]+)?\s*,?\s*['\"]([^'\"]+)['\"]"),
]


def topics(path):
    text = path.read_text(encoding="utf-8", errors="replace")
    out = []
    flat = re.sub(r"\s*\n\s*", " ", text)  # llamadas partidas en varias líneas
    for kind, pat in TOPIC_PATTERNS:
        for m in re.finditer(pat, flat):
            name = m.group(2)
            if name is None and m.lastindex and m.lastindex >= 3 and m.group(3):
                var = re.search(rf"\b{m.group(3)}\s*(?:=|\{{)\s*['\"]([^'\"]+)['\"]", text)
                if not var:
                    continue
                name = var.group(1)
            if name is None:
                continue
            idx = text.find(f"'{name}'")
            if idx < 0:
                idx = text.find(f'"{name}"')
            line = text[:idx].count("\n") + 1 if idx >= 0 else None
            out.append({"kind": kind, "type": m.group(1), "name": name, "line": line})
    node = re.search(r"(?:super\(\).__init__|Node)\s*\(\s*['\"]([^'\"]+)['\"]", text)
    return out, (node.group(1) if node else None)


def scan():
    if not SRC.exists():
        return {}, {}, {}
    exes, launches, files = {}, {}, {}
    for pkg_dir in sorted(p for p in SRC.iterdir() if p.is_dir() and (p / "package.xml").exists()):
        exes[pkg_dir.name] = cmake_executables(pkg_dir)
    found = (
        set(SRC.rglob("*launch*.py"))
        | set(SRC.glob("*/launch/*.py"))
        | set(SRC.glob("*/sim_launch/*.py"))
        | set(SRC.glob("*/test_launch/*.py"))
    )
    for lf in sorted(found):
        launches[rel(lf)] = launch_nodes(lf)
    for f in sorted(list(SRC.rglob("*.py")) + list(SRC.rglob("*.cpp"))):
        if "launch" in f.name or "/launch" in f.as_posix():
            continue
        t, node = topics(f)
        if t or node:
            files[rel(f)] = {"node": node, "topics": t}
    return exes, launches, files


def ros_name(name):
    return name if name.startswith("/") else "/" + name


def build():
    exes, launches, files = scan()
    layers = CONFIG.get("layers", {})
    configs = CONFIG.get("configs", [])
    hardware = CONFIG.get("hardware", [])
    nodes, edges = {}, {}

    def add_edge(source, target, label, kind, file, line):
        key = (source, target, label or "")
        if key not in edges:
            edges[key] = {"source": source, "target": target, "label": label, "kind": kind, "file": file, "line": line}

    # Ejecutables instalados por CMake
    for pkg, items in exes.items():
        for name, e in items.items():
            nodes[f"{pkg}/{name}"] = {
                "id": f"{pkg}/{name}",
                "label": name,
                "category": "ros2_node",
                "package": pkg,
                "layer": layers.get(pkg, "otros"),
                "file": e["source"],
                "line": e["cmake_line"],
                "exists": e["exists"],
                "configs": [],
                "launches": [],
            }

    # Launches: qué nodos levanta cada uno y cuáles piden algo que no está instalado
    config_by_launch = {c["launch"]: c["id"] for c in configs if "launch" in c and "id" in c}
    launch_out = []
    for path, items in launches.items():
        members, broken = [], []
        for n in items:
            if not n["in_description"] or not n["package"]:
                continue
            nid = f'{n["package"]}/{n["executable"]}'
            if nid not in nodes:
                external = n["package"] not in exes or n["executable"] in KNOWN_EXTERNAL
                nodes[nid] = {
                    "id": nid,
                    "label": n["executable"],
                    "category": "ros2_node",
                    "package": n["package"],
                    "layer": "externo" if external else layers.get(n["package"], "otros"),
                    "file": path,
                    "line": n["line"],
                    "exists": external,
                    "configs": [],
                    "launches": [],
                }
            if not nodes[nid]["exists"]:
                broken.append({"node": nid, "line": n["line"]})
            nodes[nid]["launches"].append(path)
            if path in config_by_launch:
                nodes[nid]["configs"].append(config_by_launch[path])
            members.append(nid)
        launch_out.append({"path": path, "config": config_by_launch.get(path), "nodes": sorted(set(members)), "broken": broken})

    # Topics, servicios y acciones de cada ejecutable
    by_source = {n["file"]: n["id"] for n in nodes.values() if n.get("exists") and n["layer"] != "externo"}
    kinds = {
        "pub": "ros2_topic",
        "sub": "ros2_topic",
        "srv": "ros2_service",
        "cli": "ros2_service",
        "act_srv": "ros2_action",
        "act_cli": "ros2_action",
    }
    for path, info in files.items():
        owner = by_source.get(path)
        if not owner:
            continue
        if info["node"]:
            nodes[owner]["ros_name"] = info["node"]
        for t in info["topics"]:
            cat = kinds[t["kind"]]
            tid = f"{cat.split('_')[1]}:{ros_name(t['name'])}"
            node = nodes.setdefault(tid, {"id": tid, "label": ros_name(t["name"]), "category": cat, "types": [], "configs": []})
            if t["type"] and t["type"] not in node["types"]:
                node["types"].append(t["type"])
            if t["kind"] in ("pub", "srv", "act_srv"):
                add_edge(owner, tid, t["type"], t["kind"], path, t["line"])
            else:
                add_edge(tid, owner, t["type"], t["kind"], path, t["line"])

    # Hardware, declarado en la configuración
    for h in hardware:
        nodes[h["id"]] = {
            "id": h["id"],
            "label": h["label"],
            "category": "hardware",
            "layer": "hardware",
            "file": h["file"],
            "line": h["line"],
            "configs": [],
        }
        if "to" in h:
            add_edge(h["id"], h["to"], h["edge"], "hw", h["file"], h["line"])
        if "from" in h:
            add_edge(h["from"], h["id"], h["edge"], "hw", h["file"], h["line"])

    # Estado de cada ejecutable (una config legada no cuenta como "en uso"): externo, roto, en uso, legado o sin uso
    for n in nodes.values():
        if n["category"] != "ros2_node":
            continue
        n["configs"] = sorted(set(n["configs"]))
        n["launches"] = sorted(set(n["launches"]))
        if n["layer"] == "externo":
            n["status"] = "externo"
        elif not n["exists"]:
            n["status"] = "roto"
        elif set(n["configs"]) - LEGACY:
            n["status"] = "en_uso"
        elif n["launches"]:
            n["status"] = "legado"
        else:
            n["status"] = "sin_uso"

    # Topics y hardware aparecen en las configuraciones de los nodos que los tocan
    for _ in range(2):
        for e in edges.values():
            a, b = nodes.get(e["source"]), nodes.get(e["target"])
            if not a or not b:
                continue
            for x, y in ((a, b), (b, a)):
                if y["category"] != "ros2_node" and (x["category"] == "ros2_node" or y["category"] == "hardware"):
                    y["configs"] = sorted(set(y["configs"]) | set(x["configs"]))

    # Capa "Plan": aristas de la arquitectura objetivo (no alteran configs ni status)
    plan = CONFIG.get("plan")
    if plan and plan.get("edges"):
        for pe in plan["edges"]:
            for end in (pe["from"], pe["to"]):
                if end not in nodes:
                    sys.exit(f"ros_graph: la config plan usa el id '{end}' que no existe en el grafo")
        for pe in plan["edges"]:
            add_edge(pe["from"], pe["to"], pe["label"], "plan", plan["file"], plan["line"])
            for end in (pe["from"], pe["to"]):
                if not set(nodes[end]["configs"]) - LEGACY:
                    nodes[end]["plan"] = True

    return {
        "version": 1,
        "configs": configs,
        "launches": launch_out,
        "nodes": sorted(nodes.values(), key=lambda n: n["id"]),
        "edges": sorted(edges.values(), key=lambda e: (e["source"], e["target"], e["label"] or "")),
    }


def main():
    text = json.dumps(build(), ensure_ascii=False, indent=1) + "\n"
    if "--check" in sys.argv:
        if not OUT.exists():
            print("openwiki/.graph/ros.json todavía no existe. Cuando tengas el grafo listo, genéralo con: python3 tools/ros_graph.py")
            return
        current = OUT.read_text(encoding="utf-8")
        if current != text:
            print("openwiki/.graph/ros.json no coincide con el código. Corre: python3 tools/ros_graph.py")
            sys.exit(1)
        print("ros.json al día.")
        return
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8", newline="\n")
    g = json.loads(text)
    print(f"ros.json: {len(g['nodes'])} nodos, {len(g['edges'])} aristas, {len(g['launches'])} launches.")


if __name__ == "__main__":
    main()
