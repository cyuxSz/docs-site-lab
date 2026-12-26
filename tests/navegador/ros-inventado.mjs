// Grafo ROS inventado, con las ids que usa el recorrido de projects.json.
const nodo = (id, layer, status = "en_uso") => ({ id, label: id.split("/").pop(), category: "ros2_node", package: id.split("/")[0], layer, status, configs: ["jetson"] });
const t = (n) => ({ id: `topic:${n}`, label: n, category: "ros2_topic", configs: ["jetson"] });
const e = (source, target, kind, label) => ({ source, target, kind, label, file: "src/x.py", line: 1 });
const nodes = [{ id: "hw:zed", label: "ZED 2i", category: "hardware", layer: "hardware", configs: ["jetson"] }, nodo("uuv_navigation/camera_opener", "navegacion"), nodo("uuv_mission/instruction_handler", "mision"), nodo("uuv_control/asmc", "control"), nodo("uuv_control/thrust_allocator", "control"), nodo("uuv_control/viejo", "control", "legado"), nodo("uuv_control/sin_uso", "control", "sin_uso"), t("/pose"), t("/pose_objetivo"), t("/forces")];
const edges = [e("hw:zed", "uuv_navigation/camera_opener", "hw", "USB"), e("uuv_navigation/camera_opener", "topic:/pose", "pub", "/pose"), e("topic:/pose", "uuv_control/asmc", "sub", "/pose"), e("topic:/pose", "uuv_mission/instruction_handler", "sub", "/pose"), e("uuv_mission/instruction_handler", "topic:/pose_objetivo", "pub", "/pose_objetivo"), e("topic:/pose_objetivo", "uuv_control/asmc", "sub", "/pose_objetivo"), e("uuv_control/asmc", "topic:/forces", "pub", "/forces"), e("topic:/forces", "uuv_control/thrust_allocator", "sub", "/forces"), e("topic:/forces", "uuv_control/viejo", "sub", "/forces")];
const base = { version: 1, configs: [], launches: [] };
export const ROS = { ...base, nodes, edges };
export const ROS_MAIN = { ...base, nodes: [...nodes, nodo("uuv_control/nuevo_en_main", "control")], edges: [...edges, e("topic:/forces", "uuv_control/nuevo_en_main", "sub", "/forces")] };
