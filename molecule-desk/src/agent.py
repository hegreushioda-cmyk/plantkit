"""Bounded structural observations and edits. Only online() performs network I/O."""

import math
import os
import re
import statistics
import tempfile
from pathlib import Path

import assistant_api
import scene
import structures
from scene import require

TITLES = {}
TOOLS = []


def tool(tool_name, title, description, required="", **fields):
    TITLES[tool_name] = title
    properties = {}
    for key, kind in fields.items():
        if isinstance(kind, dict):
            properties[key] = kind
        elif isinstance(kind, list):
            properties[key] = dict(type="string", enum=kind)
        elif kind == "array":
            properties[key] = dict(type="array", items=dict(type="object"), maxItems=24)
        else:
            properties[key] = dict(type=kind)
    parameters = dict(
        type="object",
        properties=properties,
        required=required.split(),
        additionalProperties=False,
    )
    TOOLS.append(
        dict(
            type="function",
            function=dict(
                name=tool_name, description=description, parameters=parameters
            ),
        )
    )


S, N, B = "string", "number", "boolean"
tool(
    "inspect_structure_summary",
    "检查结构与选区",
    "读取链范围、配体、二硫键、选区、叠合及当前样式和视角。",
)
tool(
    "analyze_interface",
    "分析结合界面",
    "分析重原子接触和候选极性接触。两侧可用链 A、链组 A,B、配体 NAG:G:1 或 model1/model2。cutoff 默认 4 Å，限制 2.5–6。",
    "target_a target_b",
    target_a=S,
    target_b=S,
    cutoff=N,
)
tool(
    "search_sequence",
    "检索链序列",
    "按坐标中的残基编号切片，支持大写单字母及 N[^P][ST] 形式的基序。",
    "chain",
    chain=S,
    query=S,
    start_resi="integer",
    end_resi="integer",
)
tool(
    "measure_distance",
    "测量原子距离",
    "最短重原子距离。用链:编号、链:编号:原子、配体 RESN:链:编号，如 A:125、B:63:CA。draw_dash 可画标尺。",
    "atom_or_residue_1 atom_or_residue_2",
    atom_or_residue_1=S,
    atom_or_residue_2=S,
    draw_dash=B,
)
tool(
    "apply_visual_actions",
    "应用绘图样式",
    "按顺序执行已定义的场景操作，actions 见系统说明。",
    "actions",
    actions="array",
)
tool(
    "highlight_chain_interface",
    "绘制界面特写",
    "显示接触残基棒状图，chain_a 单链，chain_b 单链或逗号分隔的链如 A,B。默认 4 Å，三个开关默认打开。",
    "chain_a chain_b",
    chain_a=S,
    chain_b=S,
    cutoff=N,
    show_hbonds=B,
    label_residues=B,
    zoom=B,
)
tool(
    "structure_operation",
    "编辑三维结构",
    "突变需 chain、resi 字符串、target_aa 三字母；分离需 chain、distance_A；去水无需参数；标注需 text 和 target（链、A:125、interface）。",
    "op",
    op=["mutate_residue", "explode_chain", "remove_solvent", "add_3d_label"],
    chain=S,
    resi=S,
    target_aa=S,
    distance_A=N,
    text=S,
    target=S,
)
tool(
    "online_gene_or_structure",
    "检索或载入结构",
    "search_gene 查 UniProt（species 为分类号字符串，默认 33090，拟南芥 3702），load_structure 用 PDB 编号或 AlphaFold 的 UniProt 号。load_as_compare=true 叠合。",
    "action query",
    action=["search_gene", "load_structure"],
    query=S,
    species=S,
    load_as_compare=B,
)
tool(
    "inspect_and_adjust_view",
    "视觉审图",
    "先定向、聚焦，再按角度旋转和调整裁切。目标为链、残基、配体、all、selected、pocket、interface、model1/2。zoom_buffer 以 Å 计，默认截图，ray_preview 可光追。",
    turn_x=N,
    turn_y=N,
    turn_z=N,
    zoom_buffer=N,
    focus_target=S,
    orient_target=S,
    slab_delta=N,
    ray_preview=B,
    capture_image=B,
)

REGION = dict(
    type="object",
    required=["chain", "resi"],
    additionalProperties=False,
    properties=dict(
        chain=dict(type=S, maxLength=12),
        resi=dict(type=S, maxLength=160),
        color=dict(type=S, pattern="^#[A-Fa-f0-9]{6}$"),
        style=dict(type=S, enum=scene.REGION_STYLES),
        label=dict(type=S, maxLength=40),
    ),
)
tool(
    "style_region",
    "结构域分色与标注",
    "为 model1 的链区间（如 25-210、120-135,148）分色、切换表示或加标签。keep_others_muted 淡化其余聚合物。",
    "regions",
    regions=dict(type="array", minItems=1, maxItems=16, items=REGION),
    keep_others_muted=B,
)
tool(
    "align_structures",
    "高级结构叠合",
    "叠合 model2 到 model1，分别指定 mobile_selection 和 target_selection（对象名、链 A 或 A:250-580）。远缘用 cealign。",
    method=["auto", "align", "super", "cealign"],
    mobile_selection=S,
    target_selection=S,
)
tool(
    "analyze_confidence_or_bfactor",
    "置信度与 B 因子统计",
    "按链统计 model1 蛋白质 Cα 的 pLDDT 或 B 因子。low_threshold 指定低置信下限或高 B 因子上限，默认 70 或各链均值加一倍标准差。",
    chain=S,
    low_threshold=N,
)
tool(
    "manage_view_and_export",
    "机位书签与光追出图",
    "按名称保存、恢复或列出机位。仅在用户要求时导出 300 dpi PNG，默认宽 2400，name 仅为文件名，不能指定目录。",
    "action",
    action=["save_bookmark", "recall_bookmark", "list_bookmarks", "export_png"],
    name=dict(type=S, maxLength=40),
    width=dict(type="integer", minimum=900, maximum=4500),
)

SCHEMAS = {t["function"]["name"]: t["function"]["parameters"] for t in TOOLS}


def validate_fields(schema, args):
    require(type(args) is dict)
    require(set(schema["required"]) <= args.keys() <= schema["properties"].keys())
    for key, value in args.items():
        field = schema["properties"][key]
        if value is None and key in (
            "start_resi",
            "end_resi",
            "zoom_buffer",
            "focus_target",
            "orient_target",
        ):
            continue
        match field["type"]:
            case "number":
                scene.number(value, -1e6, 1e6)
            case "integer":
                require(
                    type(value) is int
                    and field.get("minimum", -999999)
                    <= value
                    <= field.get("maximum", 999999)
                )
            case "string":
                require(
                    type(value) is str
                    and len(value) <= field.get("maxLength", 160)
                    and value.isprintable()
                )
                if "enum" in field:
                    require(value in field["enum"])
            case "boolean":
                require(type(value) is bool)
            case "array":
                require(type(value) is list and 1 <= len(value) <= field["maxItems"])


def validate(name, args):
    require(type(name) is str and name in SCHEMAS, "未知工具或参数。")
    validate_fields(SCHEMAS[name], args)
    if name == "style_region":
        for region in args["regions"]:
            validate_fields(REGION, region)
            scene.validate_region(region)
    if name == "manage_view_and_export":
        if "name" in args:
            require(args["name"].strip(), "名称不能为空。")
        require(args["action"] == "export_png" or "width" not in args)
        if args["action"] == "recall_bookmark":
            require("name" in args, "请指定要恢复的机位。")
        if args["action"] == "export_png":
            stem = args.get("name", "PlantKit").strip()
            require(
                re.fullmatch(r"[\w ·-]+", stem)
                and not os.path.isreserved(stem + ".png"),
                "请使用字母、数字、汉字、空格、短横线或下划线命名，不可指定路径。",
            )
    if name == "structure_operation":
        keys = dict(
            mutate_residue="chain resi target_aa",
            explode_chain="chain distance_A",
            remove_solvent="",
            add_3d_label="text target",
        )
        require(args.keys() == {"op", *keys[args["op"]].split()})


def online(args, stop):
    validate("online_gene_or_structure", args)
    query = args["query"].strip()
    if args["action"] == "search_gene":
        require(
            not args.get("load_as_compare") and re.fullmatch(r"[a-zA-Z0-9_. -]+", query)
        )
        species = args.get("species", "33090")
        require(re.fullmatch("[0-9]{1,9}", species))
        hits = structures.search_genes(query, species, size=8, stop=stop)
        return dict(
            candidates=[
                dict(
                    accession=h["accession"],
                    organism=h["organism"],
                    genes=h["genes"][:8],
                    loci=h["loci"][:5],
                    protein=h["protein_name"][:160],
                    length=h["length"],
                    alphafold=h["alphafold"],
                    pdb_count=len(h["pdbs"]),
                    pdbs=h["pdbs"][:12],
                )
                for h in hits
            ]
        )
    require(
        re.fullmatch(r"[A-Za-z0-9_-]{4,24}", query)
        and structures.parse_direct_target(query),
        "请提供 PDB 编号或 UniProt 登录号。",
    )
    return structures.fetch(query, stop=stop)


def describe(name, args, result):
    title = TITLES[name]
    if name in ("analyze_interface", "highlight_chain_interface"):
        title += " " + result["target_a"] + " ↔ " + result["target_b"]
        if name == "analyze_interface":
            title += f"（{sum(result['residue_counts'])} 残基，{result['polar_count']} 极性接触）"
    elif name == "inspect_and_adjust_view":
        title = "视觉审图" if result["captured"] else "检查视角"
        if result["adjusted"]:
            title += " · 已调整视角"
    elif name == "apply_visual_actions" and any(
        a.get("ray_trace_mode") == 1 for a in args["actions"]
    ):
        title += " · 黑边插画"
    elif name == "measure_distance":
        title += f" · {result['distance_A']:.2f} Å"
    elif name == "manage_view_and_export":
        title = {
            "save_bookmark": "保存机位",
            "recall_bookmark": "切回机位",
            "list_bookmarks": "查看已存机位",
            "export_png": "导出 300 dpi PNG",
        }[args["action"]]
        if "name" in result:
            title += " · " + result["name"]
    elif name == "align_structures":
        title += f" · {result['method']} RMSD {result['rmsd']:.2f} Å"
    elif name == "online_gene_or_structure":
        title += " · " + args["query"]
        if "rmsd" in result:
            title += f"（RMSD {result['rmsd']:.2f} Å）"
    return title


def camera(cmd):
    view = cmd.get_view()
    return dict(
        rotation=[round(x, 4) for x in view[:9]],
        distance=round(-view[11], 2),
        clip=[round(x, 2) for x in view[15:17]],
        orthoscopic=bool(cmd.get_setting_int("orthoscopic")),
    )


def inspect_structure_summary(cmd, state):
    data = assistant_api.build_scene_context(state)
    for chain in data["chains"]:
        seq = state["sequence"].get(chain["id"], {})
        chain.update(first=next(iter(seq), None), last=next(reversed(seq), None))
    for item, g in zip(data["ligands"], state["ligands"]):
        item["atoms"] = len(g["indices"])
    if data["selected"]:
        data["selected"].update(
            {k: state["selected"][k] for k in ("model", "residues", "name")}
        )
    sulfur = cmd.get_model(scene.SULFUR, state=-1)
    ids = [f"{a.chain}:{a.resi}" for a in sulfur.atom]
    data.update(
        disulfide_pairs=[[ids[i] for i in b.index] for b in sulfur.bond],
        camera=camera(cmd),
        alignment=state["alignment"],
        interface=state.get("interface"),
    )
    return data


def chains(state, names):
    parts = names.split(",")
    for c in parts:
        scene.chain_id(c, state["colors"])
    require(1 <= len(parts) <= 12 and len(set(parts)) == len(parts))
    return "(" + " or ".join(scene.chain_sel(c) for c in parts) + ")"


def target(state, value, *, site=False, view=False):
    if view:
        if value == "interface":
            require(state.get("interface"), "请先高亮界面。")
            return scene.interface_selection(state["interface"])
        if value == "pocket":
            require(state["pocket"], "请先显示口袋。")
            return scene.ligand_sel(state["ligands"][state["pocket"]["ligand"]])
        if value in ("all", "selected", "ligands"):
            return {"all": "all", "selected": "?sele", "ligands": "model1 and organic"}[
                value
            ]
    if not site or view:
        if value in ("model1", "model2"):
            require(value == "model1" or state["model2"], "请先载入对比结构。")
            return f"({value} and not solvent)"
        if ":" not in value:
            return chains(state, value)
    if value.count(":") == 2:
        for g in state["ligands"]:
            if value == f"{g['resn']}:{g['chain']}:{g['resi']}":
                return scene.ligand_sel(g)
    match = re.fullmatch(
        r"(\w{0,12}):(-?\d{1,6}[A-Za-z]?)(?::([A-Za-z0-9]{1,5}))?", value, re.ASCII
    )
    require((site or view) and match, "目标应为链、配体或指定残基。")
    c, r, atom = match.groups()
    scene.chain_id(c, state["colors"])
    sel = scene.site_sel(dict(chain=c, resi=r))
    return f"({sel} and name {atom})" if atom else sel


def residue(a):
    return dict(chain=a.chain, resn=a.resn, resi=a.resi)


def atom_id(a):
    return f"{a.chain}:{a.resn}{a.resi}:{a.name}"


def pair(a, b, distance):
    return dict(atom1=atom_id(a), atom2=atom_id(b), distance_A=round(distance, 3))


def heavy(cmd, sel):
    sel = f"({sel} and not hydro)"
    atoms = cmd.get_model(sel, state=-1).atom
    require(atoms, "目标没有可用重原子。")
    return sel, {(a.model, a.index): a for a in atoms}


def analyze_interface(cmd, state, target_a, target_b, cutoff=4.0):
    cutoff = min(6.0, max(2.5, cutoff))
    left, a = heavy(cmd, target(state, target_a))
    right, b = heavy(cmd, target(state, target_b))
    require(a.keys().isdisjoint(b), "界面两侧不能重叠。")
    contacts = [set(), set()]
    residues = [{}, {}]
    polar = []
    closest = None
    pairs = cmd.find_pairs(left, right, cutoff=cutoff, mode=0, state1=-1, state2=-1)
    for i, j in pairs:
        x, y = a[i], b[j]
        d = math.dist(x.coord, y.coord)
        if closest is None or d < closest[0]:
            closest = d, x, y
        for side, key, atom in ((0, i, x), (1, j, y)):
            contacts[side].add(key)
            rid = (atom.chain, atom.resi, atom.resn, atom.segi)
            if rid not in residues[side] or d < residues[side][rid][0]:
                residues[side][rid] = d, atom
        if d <= 3.6 and x.symbol in ("N", "O", "S") and y.symbol in ("N", "O", "S"):
            item = pair(x, y, d)
            item["salt_bridge_candidate"] = any(
                p.resn in ("ASP", "GLU")
                and p.name in ("OD1", "OD2", "OE1", "OE2")
                and q.resn in ("ARG", "LYS")
                and q.name in ("NE", "NH1", "NH2", "NZ")
                for p, q in ((x, y), (y, x))
            )
            polar.append(item)
    polar.sort(key=lambda p: p["distance_A"])
    sides = [
        [residue(atom) for _, atom in sorted(group.values(), key=lambda v: v[0])[:40]]
        for group in residues
    ]
    return dict(
        target_a=target_a,
        target_b=target_b,
        cutoff=cutoff,
        residues_a=sides[0],
        residues_b=sides[1],
        residue_counts=list(map(len, residues)),
        contact_atoms=list(map(len, contacts)),
        atom_pairs=len(pairs),
        closest=pair(closest[1], closest[2], closest[0]) if closest else None,
        polar_count=len(polar),
        polar_contacts=polar[:30],
    )


def search_sequence(cmd, state, chain, query="", start_resi=None, end_resi=None):
    scene.chain_id(chain, state["colors"])
    require(
        len(query) <= 64 and re.fullmatch(r"(?:[A-Z]|\[\^?[A-Z]{1,26}\])*", query),
        "只支持大写单字母和字符组。",
    )
    names = {}
    cmd.iterate(
        scene.chain_sel(chain),
        "_ = names.setdefault(resi,resn)",
        space={"names": names},
    )
    seq = []
    for r, one in state["sequence"][chain].items():
        if start_resi is not None or end_resi is not None:
            n = re.match(r"-?\d+", r)
            if (
                not n
                or start_resi is not None
                and int(n[0]) < start_resi
                or end_resi is not None
                and int(n[0]) > end_resi
            ):
                continue
        seq.append((one, dict(resi=r, resn=names[r])))
    letters = "".join(one for one, _ in seq)
    matches = []
    if query:
        for m in re.finditer("(?=(" + query + "))", letters):
            matches.append([item for _, item in seq[m.start() : m.end(1)]])
            if len(matches) == 100:
                break
    return dict(
        chain=chain,
        sequence=letters[:5000],
        length=len(seq),
        residues=[item for _, item in seq[:100]],
        matches=matches,
        truncated=len(seq) > 5000 or len(matches) == 100,
    )


def measure_distance(cmd, state, atom_or_residue_1, atom_or_residue_2, draw_dash=False):
    a, b = [
        heavy(cmd, target(state, v, site=True))[1]
        for v in (atom_or_residue_1, atom_or_residue_2)
    ]
    require(
        len(a) * len(b) <= 1000000 and a.keys().isdisjoint(b), "请指定两个不同位点。"
    )
    d, i, j = min(
        (math.dist(x.coord, y.coord), x.index, y.index)
        for x in a.values()
        for y in b.values()
    )
    result = pair(a["model1", i], b["model1", j], d)
    if draw_dash:
        name = cmd.get_unused_name("dist_")
        cmd.distance(name, f"model1 and index {i}", f"model1 and index {j}", label=1)
        result["object"] = name
    return result


def highlight_chain_interface(
    window, chain_a, chain_b, cutoff=4, show_hbonds=True, label_residues=True, zoom=True
):
    state, cmd = window.state, window.cmd
    scene.chain_id(chain_a, state["colors"])
    data = analyze_interface(cmd, state, chain_a, chain_b, cutoff)
    require(data["atom_pairs"], "阈值内没有接触。")
    labels = []
    if label_residues:
        # Keep only the closest representative pair for each receptor chain.
        for c in chain_b.split(","):
            hits = [p for p in data["polar_contacts"] if p["atom2"].split(":")[0] == c]
            for side, key in (("a", "atom1"), ("b", "atom2")):
                for res in data["residues_" + side]:
                    prefix = f"{res['chain']}:{res['resn']}{res['resi']}:"
                    if hits and not hits[0][key].startswith(prefix):
                        continue
                    if side == "b" and res["chain"] != c:
                        continue
                    h = dict(chain=res["chain"], resi=res["resi"])
                    if (
                        h not in labels
                        and len(labels) < 6
                        and re.fullmatch(r"-?\d{1,6}[A-Za-z]?", res["resi"])
                    ):
                        labels.append(h)
                    break
    overlay = dict(
        left=chain_a,
        right=chain_b.split(","),
        cutoff=data["cutoff"],
        hbonds=show_hbonds,
        labels=labels,
    )
    scene.validate_interface(overlay, state["colors"])
    updated = scene.change(
        state,
        dict(
            chain_visibility=dict.fromkeys([chain_a, *overlay["right"]], True),
            electrostatic=False,
        ),
    )
    updated.update(interface=overlay, native=True)
    scene.paint(cmd, updated)
    window.state = updated
    if zoom:
        sel = scene.interface_selection(overlay)
        cmd.orient(sel, animate=0)
        cmd.zoom(sel, buffer=4, animate=0, complete=0)
    return data


def structure_operation(w, op, **args):
    import tools3d

    cmd, state = w.cmd, w.state
    if op == "mutate_residue":
        updated, count = tools3d.mutate(
            cmd,
            state,
            args["chain"],
            args["resi"],
            args["target_aa"],
            report_count=True,
        )
        w.state = updated
        w.configure()
        w.sync_structure()
        return dict(
            clashes_below_2_5_A=count,
            target_aa=args["target_aa"],
            chain=args["chain"],
            resi=args["resi"],
        )
    if op == "explode_chain":
        scene.chain_id(args["chain"], state["colors"])
        distance = scene.number(args["distance_A"], 0.1, 100)
        tools3d.translate(cmd, scene.chain_sel(args["chain"]), distance=distance)
        w.state = dict(state, native=True, alignment=None)
        return dict(distance_A=distance)
    if op == "remove_solvent":
        count = cmd.count_atoms("model1 and solvent")
        cmd.remove("model1 and solvent")
        w.read_scene()
        return dict(removed_atoms=count)
    text = args["text"].strip()
    require(1 <= len(text) <= 80)
    sel = target(state, args["target"], view=True)
    coords = cmd.get_coords(sel, state=-1)
    require(coords is not None and len(coords))
    center = coords.mean(axis=0)
    index = int(((coords - center) ** 2).sum(axis=1).argmin())
    obj, atom = cmd.index(sel)[index]
    require(re.fullmatch("[A-Za-z0-9_]+", obj))
    tools3d.add_note(cmd, f"({obj} and index {atom})", text)
    w.state = dict(state, native=True)
    return dict(added=True)


def style_region(w, regions, keep_others_muted=False):
    import tools3d

    cmd, state = w.cmd, w.state
    counts, notes = [], []
    for region in regions:
        scene.chain_id(region["chain"], state["colors"])
        sel = scene.site_sel(region)
        count = cmd.count_atoms(sel)
        require(count, f"未找到 {region['chain']}:{region['resi']} 的坐标。")
        counts.append(count)
        if "label" in region:
            coords = cmd.get_coords(sel + " and guide", state=-1)
            if coords is None:
                coords = cmd.get_coords(sel, state=-1)
            require(coords is not None and len(coords), "当前构象缺少该区段的坐标。")
            notes.append((region["label"], coords.mean(axis=0).tolist()))

    if state["electrostatic"]:
        state = scene.change(state, {"electrostatic": False})
        scene.paint(cmd, state)
    for op, args in scene.region_operations(regions, keep_others_muted):
        getattr(cmd, op)(*args)
    for text, pos in notes:
        tools3d.add_note(cmd, None, text, pos=pos)
    layers = [*state.get("region_layers", []), (regions, keep_others_muted)]
    w.state = dict(state, native=True, region_layers=layers)
    scene.store_edits(cmd, w.state)
    return dict(applied=len(regions), atom_counts=counts, labels=len(notes))


def alignment_selection(model, value):
    if value == model:
        return f"({model} and polymer)"
    chain, sep, resi = value.partition(":")
    require(
        scene.CHAIN.fullmatch(chain) and chain not in ("model1", "model2"),
        "请指定对应模型、链或链区间。",
    )
    region = " and resi " + scene.residues(resi) if sep else ""
    return f'({model} and polymer and chain "{chain}"{region})'


def align_structures(
    w, method="auto", mobile_selection="model2", target_selection="model1"
):
    require(w.state["model2"], "请先载入对比结构。")
    mobile = alignment_selection("model2", mobile_selection)
    target = alignment_selection("model1", target_selection)
    result = scene.align(w.cmd, method, (mobile, target))
    w.state = dict(w.state, alignment=result, native=True, show_model2=True)
    w.cmd.enable("model2")
    w.cmd.zoom("model1 or model2", buffer=4, animate=0, complete=1)
    note = "CE 按主链引导原子计数。" if result["method"] == "cealign" else ""
    return dict(
        method=result["method"],
        rmsd=result["rmsd"],
        aligned_atoms=result["atoms"],
        note=note
        + f"匹配范围为 {mobile_selection} → {target_selection}，RMSD 仅代表参与叠合的原子。",
    )


def is_prediction(state):
    return (
        state.get("kind") in ("AlphaFold", "本地预测模型")
        or state.get("color_mode") == "plddt"
    )


def analyze_confidence_or_bfactor(cmd, state, chain=None, low_threshold=None):
    sel = "model1 and polymer.protein and name CA"
    if chain is not None:
        scene.chain_id(chain, state["colors"])
        sel += f' and chain "{chain}"'
    # Use one Cα per residue, preferring the highest occupancy alternate location.
    groups = {}
    for a in cmd.get_model(sel, state=-1).atom:
        if not math.isfinite(a.b):
            continue
        residues = groups.setdefault(a.chain, {})
        key = (a.segi, a.resi)
        if key not in residues or a.q > residues[key].q:
            residues[key] = a
    require(groups, "未找到可统计的蛋白质 Cα 原子。")
    # Experimental B factors can also all be in [0, 100]. Range alone is ambiguous.
    predicted = is_prediction(state)
    if predicted:
        require(
            all(0 <= a.b <= 100 for g in groups.values() for a in g.values()),
            "Cα 数值超出 pLDDT 的 0–100 范围，请核对模型来源。",
        )
    if low_threshold is not None:
        scene.number(low_threshold, 0, 100 if predicted else 1e6)
    summaries, segments = [], []
    for c, residues in groups.items():
        values = [a.b for a in residues.values()]
        mean = statistics.fmean(values)
        threshold = low_threshold
        if threshold is None:
            threshold = 70.0 if predicted else mean + statistics.pstdev(values)
        summary = dict(
            chain=c,
            count=len(values),
            mean=round(mean, 2),
            min=round(min(values), 2),
            max=round(max(values), 2),
            threshold=round(threshold, 3),
        )
        if predicted:
            summary["bands"] = {
                ">90": sum(v > 90 for v in values),
                "70-90": sum(70 <= v <= 90 for v in values),
                "50-70": sum(50 <= v < 70 for v in values),
                "<50": sum(v < 50 for v in values),
            }
        summaries.append(summary)
        run = []
        for a in [*residues.values(), None]:
            flagged = a is not None and (
                a.b < threshold if predicted else a.b > threshold
            )
            if run and (
                not flagged
                or a.segi != run[-1].segi
                or a.resi_number - run[-1].resi_number not in (0, 1)
            ):
                segments.append(
                    dict(
                        chain=c,
                        start=run[0].resi,
                        end=run[-1].resi,
                        length=len(run),
                        mean_b=round(statistics.fmean(x.b for x in run), 2),
                    )
                )
                run = []
            if flagged:
                run.append(a)
    return dict(
        metric="pLDDT" if predicted else "B-factor",
        chains=summaries,
        low_confidence_or_high_flex_segments=segments[:60],
        segment_count=len(segments),
        truncated=len(segments) > 60,
        note="低置信度不等于无序。"
        if predicted
        else "高 B 因子也受晶体环境与精修影响。",
    )


def manage_view_and_export(w, action, name="", width=2400):
    name = name.strip()
    if action == "list_bookmarks":
        return dict(bookmarks=list(w.bookmarks))
    if action == "save_bookmark":
        return dict(name=w.save_view(name), camera=camera(w.cmd))
    if action == "recall_bookmark":
        w.recall_view(name, remember=False)
        return dict(name=name, camera=camera(w.cmd))
    folder = w.last_folder or Path.home() / "Pictures" / "PlantKit"
    folder.mkdir(parents=True, exist_ok=True)
    stem = name or "PlantKit"
    height = round(width * w.canvas.height() / max(w.canvas.width(), 1))
    require(1 <= height <= 6000, "画布过窄，请拉宽画布或减小导出宽度。")
    # Give PyMOL only a private, fixed path. Never overwrite an existing file.
    with tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / "render.png"
        w.cmd.png(str(image), width=width, height=height, dpi=300, ray=1, quiet=1)
        data = image.read_bytes()
        require(data.startswith(b"\x89PNG\r\n\x1a\n"), "未能生成 PNG。")
        for index in range(1000):
            path = folder / (f"{stem}-{index}.png" if index else f"{stem}.png")
            try:
                with path.open("xb") as f:
                    f.write(data)
            except FileExistsError:
                continue
            return dict(
                path=str(path), name=path.name, width=width, height=height, dpi=300
            )
    raise ValueError("重名文件过多，请更换名称。")


def preview(w, ray):
    from PySide6 import QtCore as C, QtGui as G

    if ray:
        with tempfile.TemporaryDirectory() as d:
            path = str(Path(d) / "preview.png")
            w.cmd.png(
                path, 480, round(480 * w.canvas.height() / w.canvas.width()), ray=1
            )
            frame = G.QImage(path)
    else:
        w.canvas.repaint()
        frame = w.canvas.grabFramebuffer()
    require(not frame.isNull(), "画布尚未就绪。")
    if frame.width() > 640:
        frame = frame.scaledToWidth(640, C.Qt.SmoothTransformation)
    out = C.QBuffer()
    out.open(C.QIODevice.WriteOnly)
    require(frame.save(out, "PNG"), "无法生成预览。")
    return bytes(out.data().toBase64()).decode("ascii")


def inspect_and_adjust_view(
    w,
    turn_x=0,
    turn_y=0,
    turn_z=0,
    zoom_buffer=None,
    focus_target=None,
    orient_target=None,
    slab_delta=0,
    ray_preview=False,
    capture_image=True,
):
    cmd = w.cmd
    angles = [scene.number(n, -360, 360) for n in (turn_x, turn_y, turn_z)]
    scene.number(slab_delta, -100, 100)
    if zoom_buffer is not None:
        scene.number(zoom_buffer, -10, 100)
    orient = (
        target(w.state, orient_target, view=True) if orient_target is not None else None
    )
    focus = (
        target(w.state, focus_target, view=True) if focus_target is not None else None
    )
    for sel in (orient, focus):
        require(not sel or cmd.count_atoms(sel), "未找到指定目标。")
    if orient:
        cmd.orient(orient, animate=0)
    if focus or zoom_buffer is not None:
        cmd.zoom(
            focus or orient or "all",
            buffer=zoom_buffer if zoom_buffer is not None else 4,
            animate=0,
            complete=0,
        )
    for axis, n in zip("xyz", angles):
        if n:
            cmd.turn(axis, n)
    if slab_delta:
        view = list(cmd.get_view())
        half = max(0.5, (view[16] - view[15] + slab_delta) / 2)
        mid = (view[15] + view[16]) / 2
        view[15:17] = [mid - half, mid + half]
        cmd.set_view(view, animate=0)
    adjusted = bool(
        any(angles) or orient or focus or zoom_buffer is not None or slab_delta
    )
    result = dict(camera=camera(cmd), adjusted=adjusted, captured=False)
    if capture_image and w.vision:
        result.update(_png=preview(w, ray_preview), captured=True)
    return result


def execute(w, name, args, payload=None):
    """GUI thread only. Arguments are never command strings."""
    from PySide6.QtCore import QThread

    require(QThread.currentThread() == w.thread(), "绘图需要主线程。")
    validate(name, args)
    cmd, state = w.cmd, w.state
    if name == "inspect_structure_summary":
        return inspect_structure_summary(cmd, state)
    if name == "analyze_interface":
        return analyze_interface(cmd, state, **args)
    if name == "search_sequence":
        return search_sequence(cmd, state, **args)
    if name == "analyze_confidence_or_bfactor":
        return analyze_confidence_or_bfactor(cmd, state, **args)
    if name == "manage_view_and_export":
        return manage_view_and_export(w, **args)
    if name == "style_region":
        result = style_region(w, **args)
    elif name == "align_structures":
        result = align_structures(w, **args)
    elif name == "measure_distance":
        result = measure_distance(cmd, state, **args)
        if not args.get("draw_dash"):
            return result
        w.state = dict(state, native=True)
    elif name == "inspect_and_adjust_view":
        result = inspect_and_adjust_view(w, **args)
        if result["adjusted"]:
            w.canvas.update()
        return result
    elif name == "highlight_chain_interface":
        result = highlight_chain_interface(w, **args)
    elif name == "apply_visual_actions":
        updated, views = scene.transition(state, args)
        for h in updated["highlights"]:
            require(cmd.count_atoms(scene.site_sel(h)), "当前结构没有该位点的坐标。")
        if updated != state:
            scene.paint(cmd, updated)
        scene.run_views(cmd, updated, views)
        if any(v[0] == "selection" for v in views):
            updated["native"] = True
        w.state = updated
        result = dict(
            applied=len(args["actions"]),
            style=updated["style"],
            alignment=updated["alignment"],
        )
    elif name == "structure_operation":
        result = structure_operation(w, **args)
    elif name == "online_gene_or_structure":
        require(args["action"] == "load_structure" and payload)
        data, title, kind = payload
        compare = args.get("load_as_compare", False)
        if not w.install(data, ".cif", title, kind, compare, agent_turn=True):
            raise RuntimeError("无法载入或叠合结构。")
        result = dict(title=title, kind=kind)
        if compare:
            alignment = w.state["alignment"]
            result.update(
                rmsd=alignment["rmsd"],
                aligned_atoms=alignment["atoms"],
                method=alignment["method"],
            )
    w.refresh()
    return result
