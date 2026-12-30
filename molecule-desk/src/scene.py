"""Presentation-only operations. No string from a prompt is run as PyMOL code."""

import math
import json
import re
import tempfile
import structures
from pathlib import Path

PALETTE = {
    "松绿": "#328758",
    "湖蓝": "#4085ca",
    "琥珀": "#ee9332",
    "浅蓝": "#8bcdf6",
    "紫色": "#9672d0",
    "红色": "#db5751",
    "青色": "#19aaac",
    "粉色": "#e887ac",
    "黄色": "#e6bb2e",
    "灰色": "#89959c",
    "深蓝": "#244988",
    "浅绿": "#90ce86",
    "白色": "#ffffff",
    "黑色": "#14191e",
}
BASE = list(PALETTE.values())[:10]
BG = {"白底": "white", "黑底": "black", "透明": "transparent"}
STYLES = {
    "卡通": "cartoon",
    "表面": "surface",
    "棒状": "sticks",
    "球体": "spheres",
    "线条": "lines",
    "卡通＋表面": "cartoon_surface",
    "球棍": "ball_and_stick",
    "柔性胖瘦管": "putty",
}
RENDERS = {"标准光追": 0, "顶刊黑边插画": 1, "黑白素描线稿": 2, "色块教科书风": 3}
RENDER_KEYS = (
    "ray_trace_mode",
    "cartoon_fancy_helices",
    "show_disulfides",
    "electrostatic",
)
ESP_OBJECTS = ("model1_e_chg", "model1_e_map", "model1_e_pot")
SULFUR = "(model1 and resn CYS+CYX and name SG)"
BRIDGES = f"(byres ({SULFUR} and bound_to {SULFUR}))"
REPRESENTATIONS = {
    "cartoon_surface": ("cartoon", "surface"),
    "ball_and_stick": ("sticks",),
    "putty": ("cartoon",),
}
ALIASES = {
    "蓝色": "湖蓝",
    "绿色": "松绿",
    "橙色": "琥珀",
    "橘色": "琥珀",
    "天蓝": "浅蓝",
    "淡蓝": "浅蓝",
    "淡绿": "浅绿",
    "草绿": "浅绿",
    "蓝": "湖蓝",
    "绿": "松绿",
    "橙": "琥珀",
    "红": "红色",
    "粉": "粉色",
    "紫": "紫色",
    "灰": "灰色",
    "黄": "黄色",
    "青": "青色",
    "白": "白色",
    "黑": "黑色",
}
COLORS = dict(PALETTE, **{key: PALETTE[value] for key, value in ALIASES.items()})
COLOR_RE = "|".join(sorted(COLORS, key=len, reverse=True)) + r"|#[a-fA-F0-9]{6}"
CHAIN = re.compile("[A-Za-z0-9_]{0,12}", re.ASCII)
REGION_STYLES = [
    "cartoon",
    "surface",
    "sticks",
    "ball_and_stick",
    "spheres",
    "lines",
    "hide",
]


MODES = {
    "按链分色": "chain",
    "N→C 彩虹渐变": "chainbow",
    "pLDDT 置信度": "plddt",
    "二级结构": "ss",
    "按元素": "element",
    "统一单色": "uniform",
}
PRESETS = {
    "论文分链总览": "overview",
    "配体口袋与氢键": "pocket",
    "AlphaFold 置信度": "plddt",
    "半透明表面叠合": "surface",
    "表面静电势 · 真空近似": "electrostatic",
}
PLDDT = [
    ("b > 90", "0053d6"),
    ("b >= 70 and b <= 90", "65cbf3"),
    ("b >= 50 and b < 70", "ffdb13"),
    ("b < 50", "ff7d45"),
]


def initial(chains, polymer):
    return dict(
        polymer=polymer,
        ray_trace_mode=0,
        cartoon_fancy_helices=False,
        show_disulfides=False,
        disulfides=0,
        electrostatic=False,
        bg="white",
        style="cartoon" if polymer else "sticks",
        colors={c: BASE[i % len(BASE)] for i, c in enumerate(chains)},
        visible=dict.fromkeys(chains, True),
        sequence={},
        ligands=[],
        ions=0,
        waters=0,
        show_ions=False,
        show_waters=False,
        highlights=[],
        interface=None,
        pocket=None,
        color_mode="chain",
        surface_alpha=0.58,
        model2=False,
        show_model2=False,
        alignment=None,
        kind="本地结构",
        title="",
        session=False,
        objects=[],
    )


def require(valid, msg="绘图参数无效。"):
    if not valid:
        raise ValueError(msg)


def number(v, low, high):
    require(type(v) in (int, float) and low <= v <= high)
    return v


def shade(v):
    require(
        isinstance(v, str) and re.fullmatch(r"#[A-Fa-f0-9]{6}", v), "颜色需要 #RRGGBB。"
    )


def chain_id(c, chains):
    require(isinstance(c, str) and CHAIN.fullmatch(c) and c in chains, "请核对链名。")


def residues(value):
    require(type(value) is str and 0 < len(value) <= 240, "请填写残基编号。")
    parts = value.replace(" ", "").replace("，", ",").split(",")
    for s in parts:
        require(
            re.fullmatch(r"-?\d{1,6}[A-Za-z]?(?:--?\d{1,6}[A-Za-z]?)?", s, re.ASCII),
            "请输入 125,148 或 120-135。",
        )
    return "+".join(s.replace("-", r"\-", 1) if s.startswith("-") else s for s in parts)


FLAGS = {*RENDER_KEYS[1:], "show_ions", "show_waters", "show_ligands", "show_model2"}
TRIGGERS = {"align_models", "fit", "clear_highlights", "by_chain", "clear_pocket"}
KEYS = (
    FLAGS
    | TRIGGERS
    | {
        "ray_trace_mode",
        "turn",
        "bg",
        "style",
        "colors",
        "all",
        "color_mode",
        "surface_alpha",
        "chain_visibility",
        "pocket",
        "highlight_residues",
        "selection",
        "preset",
        "zoom_target",
        "ligand_visibility",
    }
)


def checked(data, chains):
    require(
        type(data) is dict and data and not data.keys() - KEYS,
        "仅支持已定义的绘图操作。",
    )
    for key, v in data.items():
        if key in FLAGS:
            require(type(v) is bool)
        elif key in TRIGGERS:
            require(v is True)
        elif key == "ray_trace_mode":
            require(type(v) is int and v in RENDERS.values())
        elif key == "style":
            require(v in STYLES.values())
        elif key == "bg":
            require(v in BG.values())
        elif key == "color_mode":
            require(v in MODES.values())
        elif key == "preset":
            require(v in PRESETS.values())
        elif key == "all":
            shade(v)
        elif key == "surface_alpha":
            number(v, 0, 1)
        elif key == "turn":
            if type(v) is dict:
                require(v.keys() == {"axis", "angle"} and v["axis"] in ("x", "y", "z"))
                v = v["angle"]
            number(v, -360, 360)
        elif key in ("colors", "chain_visibility"):
            require(type(v) is dict and v)
            for c, x in v.items():
                chain_id(c, chains)
                if key == "colors":
                    shade(x)
                else:
                    require(type(x) is bool)
        elif key == "ligand_visibility":
            require(
                type(v) is dict
                and v.keys() == {"index", "visible"}
                and type(v["index"]) is int
                and type(v["visible"]) is bool
            )
        elif key == "pocket":
            require(
                type(v) is dict
                and not v.keys() - {"ligand", "radius", "labels", "hbonds"}
            )
            number(v.get("radius", 4), 3.5, 5)
            for k in ("labels", "hbonds"):
                require(type(v.get(k, True)) is bool)
            target = v.get("ligand", "auto")
            require(type(target) is int or type(target) is str and len(target) <= 50)
        elif key == "selection":
            require(
                type(v) is dict
                and v
                and not v.keys() - {"sticks", "label", "color", "zoom", "pocket"}
            )
            for k, option in v.items():
                if k == "color":
                    shade(option)
                else:
                    require(type(option) is bool)
        elif key == "highlight_residues":
            require(
                type(v) is dict
                and not v.keys() - {"chain", "resi", "sticks", "label", "color", "zoom"}
            )
            chain_id(v.get("chain"), chains)
            residues(v.get("resi"))
            for k in ("sticks", "label", "zoom"):
                require(type(v.get(k, True)) is bool)
            if "color" in v:
                shade(v["color"])
        elif key == "zoom_target":
            if v not in ("all", "ligands", "pocket", "model2"):
                chain_id(v, chains)
    return data


def actions(plan, chains):
    if type(plan) is dict and "actions" in plan:
        require(
            not plan.keys() - {"actions", "reply"}
            and isinstance(plan.get("reply", ""), str)
            and len(plan.get("reply", "")) <= 800
        )
        items = plan["actions"]
        require(type(items) is list and 1 <= len(items) <= 24)
    else:
        items = [plan]
    result = []
    for item in items:
        if type(item) is dict and "type" in item:
            k = item["type"]
            require(isinstance(k, str))
            fields = {x: y for x, y in item.items() if x != "type"}
            item = {
                k: fields["value"]
                if fields.keys() == {"value"}
                else True
                if not fields and (k in TRIGGERS or k == "electrostatic")
                else fields
            }
        result.append(checked(item, chains))
    return result


def ligand_index(state, target):
    groups = state["ligands"]
    require(groups, "未发现有机配体。")
    if target == "auto":
        if state["pocket"]:
            return state["pocket"]["ligand"]
        return next((i for i, g in enumerate(groups) if g["visible"]), 0)
    for i, g in enumerate(groups):
        if target in (i, g["resn"], f"{g['resn']}:{g['chain']}:{g['resi']}"):
            return i
    raise ValueError("配体不存在，请核对编号。")


def transition(state, plan):
    # Sequence metadata and index lists are read-only and shared by undo steps.
    out = state.copy()
    out["colors"] = state["colors"].copy()
    out["visible"] = state["visible"].copy()
    out["ligands"] = [dict(g) for g in state["ligands"]]
    out["highlights"] = state["highlights"][:]
    views = []
    for step in actions(plan, state["colors"]):
        step = step.copy()
        if "selection" in step:
            require(state.get("selected"), "请先在画布或序列中点选。")
            views.append(("selection", step.pop("selection")))
        preset = step.pop("preset", None)
        if preset:
            step.update(bg="white", style="cartoon", color_mode="chain", by_chain=True)
            if preset == "overview":
                step.update(
                    fit=True,
                    clear_pocket=True,
                    clear_highlights=True,
                    show_ligands=False,
                    show_ions=False,
                    show_waters=False,
                    chain_visibility=dict.fromkeys(out["colors"], True),
                )
            elif preset == "electrostatic":
                step.update(
                    electrostatic=True,
                    fit=True,
                    clear_pocket=True,
                    clear_highlights=True,
                )
            elif preset == "pocket":
                step["pocket"] = {"radius": 4, "hbonds": True, "labels": True}
            elif preset == "plddt":
                step.update(color_mode="plddt", fit=True)
            else:
                step.update(style="cartoon_surface", surface_alpha=0.58)
        if (
            out["style"] == "putty"
            and not "style" in step
            and ({"color_mode", "colors", "by_chain", "all"} & step.keys())
        ):
            step["style"] = "cartoon"
        if {
            "style",
            "pocket",
            "color_mode",
            "show_disulfides",
            "highlight_residues",
            "by_chain",
            "all",
            "colors",
        } & step.keys():
            step.setdefault("electrostatic", False)
        if step.keys() - {
            "turn",
            "fit",
            "zoom_target",
            "bg",
            "show_model2",
            "ray_trace_mode",
            "cartoon_fancy_helices",
        }:
            out["session"] = False
        for k in (
            *RENDER_KEYS,
            "style",
            "bg",
            "color_mode",
            "show_ions",
            "show_waters",
            "surface_alpha",
            "show_model2",
        ):
            if k in step:
                out[k] = step[k]
        require(
            out["polymer"]
            or (
                not out["electrostatic"]
                and out["style"] not in ("cartoon", "cartoon_surface", "putty")
            ),
            "当前文件没有聚合物链。",
        )
        if step.get("by_chain") or step.get("color_mode") == "chain":
            out["colors"] = initial(out["colors"], out["polymer"])["colors"]
            if "color_mode" not in step:
                out["color_mode"] = "chain"
        if "all" in step or step.get("color_mode") == "uniform":
            out["colors"] = dict.fromkeys(out["colors"], step.get("all", BASE[0]))
            out["color_mode"] = "uniform"
        if "colors" in step:
            out["colors"].update(step["colors"])
            out["color_mode"] = "chain"
        out["visible"].update(step.get("chain_visibility", {}))
        if step.get("clear_highlights") or step.get("electrostatic"):
            out["interface"] = None
        if step.get("clear_highlights"):
            out.pop("region_layers", None)
            out["highlights"] = []
            if out["pocket"]:
                out["pocket"] = dict(out["pocket"], labels=False)
        if step.get("clear_pocket"):
            out["pocket"] = None
        if "show_ligands" in step:
            for g in out["ligands"]:
                g["visible"] = step["show_ligands"]
            if not step["show_ligands"]:
                out["pocket"] = None
        if "ligand_visibility" in step:
            v = step["ligand_visibility"]
            i = ligand_index(out, v["index"])
            out["ligands"][i]["visible"] = v["visible"]
            if not v["visible"] and (out["pocket"] or {}).get("ligand") == i:
                out["pocket"] = None
        if "pocket" in step:
            p = step["pocket"]
            i = ligand_index(out, p.get("ligand", "auto"))
            require(out["polymer"], "口袋特写需要聚合物链。")
            out["pocket"] = {
                **dict(radius=4, labels=True, hbonds=True),
                **(out["pocket"] or {}),
                **p,
                "ligand": i,
            }
            out["ligands"][i]["visible"] = True
            views.append(("zoom", ligand_sel(out["ligands"][i]), 7))
        if "highlight_residues" in step:
            h = step["highlight_residues"]
            require(out["polymer"], "未找到聚合物链。")
            require(len(out["highlights"]) < 100, "请先清除高亮。")
            if h.get("sticks", True) or h.get("label") or h.get("color"):
                out["highlights"].append(h.copy())
            else:
                require(h.get("zoom"), "请选择高亮、标注或聚焦。")
            out["visible"][h["chain"]] = True
            if h.get("zoom"):
                views.append(("zoom", site_sel(h), 5))
        if (
            "show_model2" in step
            or step.get("align_models")
            or step.get("zoom_target") == "model2"
        ):
            require(out["model2"], "请先载入对比结构。")
        if step.get("align_models"):
            out.update(
                show_model2=True,
                color_mode="uniform",
                colors=dict.fromkeys(out["colors"], "#1975b5"),
            )
            views.append(("align",))
        if step.get("fit"):
            views.append(("fit",))
        if "zoom_target" in step:
            target = step["zoom_target"]
            if target == "pocket":
                i = ligand_index(out, "auto")
                sel = ligand_sel(out["ligands"][i])
            elif target == "ligands":
                sel = "model1 and organic"
            elif target == "all":
                sel = scope(out)
            elif target == "model2":
                sel = target
            else:
                sel = chain_sel(target)
            views.append(("zoom", sel, 4))
        if "turn" in step:
            turn = step["turn"]
            views.append(
                ("turn", turn["axis"], turn["angle"])
                if type(turn) is dict
                else ("turn", "y", turn)
            )
    return out, views


def change(state, plan):
    return transition(state, plan)[0]


def parse(text, state):
    text = re.sub(r"\s+", "", text.strip())
    plan = {}
    if re.search(
        r"不要|别把|不要把|不要再|不想|不改|不需要|别改|不要用|别用|不是|不旋转|不转|别转|不换|删除",
        text,
    ):
        raise ValueError("请直接描述要显示的效果，例如“白底，B 链浅蓝”。")
    if re.search(r"选中|点选|选区|刚选|当前位点", text):
        selection = {}
        for key, pattern in [
            ("sticks", "棒状|高亮"),
            ("label", "标注|标出|标签"),
            ("zoom", "聚焦|居中|放大"),
            ("pocket", "口袋|氢键|极性接触"),
        ]:
            if re.search(pattern, text):
                selection[key] = True
        color = re.search(COLOR_RE, text)
        if color:
            selection["color"] = COLORS.get(color[0], color[0])
        require(selection, "试试“选中位点标成红色棒状并标注”。")
        return checked({"selection": selection}, state["colors"])
    if re.search(r"按链|不同链|分链|每条链|链分色|各链|区分链", text):
        plan["by_chain"] = True
    if re.search("居中|复位|摆正|适应窗口|重置视角|回到正面|全景|初始视角", text):
        plan["fit"] = True
    for key, rx in [
        ("show_ligands", "配体|辅因子"),
        ("show_ions", "金属离子|离子"),
        ("show_waters", "水分子|水"),
        ("show_disulfides", "二硫键"),
        ("cartoon_fancy_helices", "立体管状螺旋|管状螺旋"),
    ]:
        m = re.search(r"(隐藏|显示|打开|关闭|不显示)(?:全部|所有)?(?:" + rx + ")", text)
        if m:
            plan[key] = m[1] in ("显示", "打开")
    if "口袋" in text or "氢键" in text or "极性接触" in text:
        if re.search("(隐藏|关闭|清除)口袋", text):
            plan["clear_pocket"] = True
        elif re.search("(隐藏|关闭|清除|不显示)氢键", text):
            if state["pocket"]:
                plan["pocket"] = {"hbonds": False}
            else:
                plan["clear_pocket"] = True
        else:
            plan["pocket"] = {"hbonds": True}
    if re.search("叠合比对|对齐结构|结构叠合|结构比对", text):
        plan["align_models"] = True
    if re.search("清除(高亮|标注)|取消标注", text):
        plan["clear_highlights"] = True
    if "显示所有链" in text or "显示全部链" in text:
        plan["chain_visibility"] = dict.fromkeys(state["colors"], True)
    for m in re.finditer(
        r"(只显示|隐藏|不显示|显示)((?:[A-Za-z0-9_]+链(?:和|与|、)?)+)", text
    ):
        vis = plan.setdefault("chain_visibility", {})
        if m[1] == "只显示":
            vis.update(dict.fromkeys(state["colors"], False))
        for chain in re.findall(r"([A-Za-z0-9_]+)链", m[2]):
            vis[chain if chain in state["colors"] else chain.upper()] = m[1] in (
                "只显示",
                "显示",
            )
    site = re.search(
        r"([A-Za-z0-9_]{1,12})(?:链|[:：])(\d+(?:-\d+)?(?:[,，]\d+(?:-\d+)?)*)", text
    )
    if site:
        plan["highlight_residues"] = dict(
            chain=site[1],
            resi=site[2],
            label="标注" in text or "标出" in text,
            zoom="聚焦" in text,
        )
        text = text.replace("棒状", "")
    if re.search("置信度|alphafold|plddt", text, re.I):
        plan["color_mode"] = "plddt"
    if "二级结构" in text:
        plan["color_mode"] = "ss"
    if "按元素" in text:
        plan["color_mode"] = "element"
    for mode, pattern in enumerate(
        ("标准光追", "顶刊|黑边|描边插画", "素描|线稿", "色块|教科书")
    ):
        if re.search(pattern, text):
            plan["ray_trace_mode"] = mode
    if "管状螺旋" in text:
        plan.setdefault("cartoon_fancy_helices", True)
    if re.search("静电表面|表面静电势|静电势", text):
        plan["electrostatic"] = not bool(re.search("(隐藏|关闭|不显示).*静电", text))
        text = re.sub("静电表面|表面静电势|静电势", "", text)
    if re.search("彩虹|chainbow", text, re.I):
        plan["color_mode"] = "chainbow"
    if "胖瘦管" in text:
        plan["style"] = "putty"
    if re.search(r"半透明表面|卡通[+加和]表面", text):
        plan["style"] = "cartoon_surface"
        text = re.sub(r"半透明表面|卡通[+加和]表面", "", text)
    for label, value in STYLES.items():
        if label in text or value in text.lower():
            plan["style"] = value
    for name, value in [
        ("丝带", "cartoon"),
        ("飘带", "cartoon"),
        ("分子面", "surface"),
    ]:
        if name in text:
            plan["style"] = value

    def bg(m):
        word = m.group(0)
        plan["bg"] = (
            "transparent" if "透明" in word else "white" if "白" in word else "black"
        )
        return ","

    text = re.sub(
        r"(?:白|黑|透明)色?(?:背景|底色?|底图)|(?:背景|底色)(?:调整|改|换|设|变)?(?:为|成|置为|用)?(?:白|黑|透明)色?|透明",
        bg,
        text,
    )
    rotation = re.search(
        r"(?:向|往|朝)?([左右]?)(?:旋转|转动|转)(?:了|大约|约)?([-+]?\d+(?:\.\d+)?)?(?:°|度|一点|一下)?",
        text,
    )
    if rotation:
        degrees = float(rotation.group(2)) if rotation.group(2) else 15
        plan["turn"] = -abs(degrees) if rotation.group(1) == "左" else degrees

    axis = re.search(r"(?:绕)?([xyzXYZ])轴", text)
    if rotation and (axis or re.search("上转|下转|上旋转|下旋转", text)):
        plan["turn"] = {
            "axis": axis[1].lower() if axis else "x",
            "angle": (-1 if re.search("下转|下旋转", text) else 1) * degrees,
        }

    def shade(word):
        return COLORS.get(word, word)

    def chain_color(m):
        chain = m.group(1) or m.group(2) or m.group(3)
        if chain not in state["colors"] and chain.upper() in state["colors"]:
            chain = chain.upper()
        plan.setdefault("colors", {})[chain] = shade(m.group(4))
        return ","

    text = re.sub(
        r"(?:([a-zA-Z0-9_]{1,12})链|链([A-Za-z0-9_]{1,12})|([a-zA-Z]))(?:的颜色|颜色)?(?:设置|调整|显示|涂|染|换|改|变|设|用)?(?:为|成)?("
        + COLOR_RE
        + r")色?",
        chain_color,
        text,
    )
    for old, new in re.findall(
        "("
        + COLOR_RE
        + r")色?(?:太深了?|太浅了?)?[，,]?(?:改成|换成|改为|换为|变成)("
        + COLOR_RE
        + ")",
        text,
    ):
        matches = {
            c: shade(new)
            for c, v in state["colors"].items()
            if v.lower() == shade(old).lower()
        }
        if not matches:
            raise ValueError("没有匹配的原色。请指明链名，例如“B 链换成浅蓝”。")
        plan.setdefault("colors", {}).update(matches)
    m = re.search(
        "(?:全部|所有链|全体|统一|整体)(?:都)?(?:换成|改成|改为|设置为|设为|变成|染成|用)?("
        + COLOR_RE
        + ")",
        text,
    )
    if m:
        plan["all"] = shade(m.group(1))
    if not plan:
        raise ValueError("试试“按链上色，白底，向右旋转 20 度”或“B 链改成浅蓝”。")
    return checked(plan, state["colors"])


def inspect_structure(cmd, name, session=False):
    polymer = bool(cmd.count_atoms(name + " and polymer"))
    chains = cmd.get_chains(name + (" and polymer" if polymer else ""))
    require(chains and cmd.count_atoms(name), "文件中没有原子。")
    require(
        len(chains) <= 200 and all(CHAIN.fullmatch(c) for c in chains),
        "仅支持 200 条以内、链名为字母数字或下划线的结构。",
    )
    s = initial(chains, polymer)
    seq = {c: {} for c in chains}
    groups = {}

    def ligand(resn, chain, resi, index, segi):
        g = groups.setdefault(
            (resn, chain, resi, segi),
            dict(resn=resn, chain=chain, resi=resi, indices=[], visible=not polymer),
        )
        g["indices"].append(index)

    cmd.iterate(
        name + " and organic", "add(resn,chain,resi,index,segi)", space={"add": ligand}
    )
    cmd.iterate(
        name + " and polymer",
        "_ = seq[chain].setdefault(resi,oneletter or 'X')",
        space={"seq": seq},
    )
    # Prefer a ligand with actual contacts for the automatic 4 Å close-up.
    contacts = set()
    if polymer and groups:
        cmd.iterate(
            f"({name} and organic) within 4 of ({name} and polymer)",
            "found.add(index)",
            space={"found": contacts},
        )
    s.update(
        sequence=seq,
        disulfides=len(cmd.get_bonds(SULFUR.replace("model1", name))),
        ligands=sorted(
            groups.values(), key=lambda g: contacts.isdisjoint(g["indices"])
        ),
        ions=cmd.count_atoms(name + " and inorganic"),
        waters=cmd.count_atoms(name + " and solvent"),
        session=session,
        objects=[name],
    )
    if not polymer:
        s["show_ions"] = bool(s["ions"])
    if session:
        s["objects"] = cmd.get_names("objects")
        s["ray_trace_mode"] = cmd.get_setting_int("ray_trace_mode")
        s["cartoon_fancy_helices"] = bool(cmd.get_setting_int("cartoon_fancy_helices"))
        s["electrostatic"] = all(n in s["objects"] for n in ESP_OBJECTS)
        enabled = cmd.get_names("objects", enabled_only=1)
        s["model2"] = (
            "model2" in s["objects"] and cmd.get_type("model2") == "object:molecule"
        )
        s["show_model2"] = "model2" in enabled
        s["session_model2"] = s["model2"]
        rgb = cmd.get_color_tuple(cmd.get("bg_rgb"))
        s["bg"] = (
            "transparent"
            if cmd.get_setting_int("ray_opaque_background") == 0
            else "black"
            if rgb == (0, 0, 0)
            else "white"
        )
        s["session_bg"] = "0x" + "".join(f"{round(x * 255):02x}" for x in rgb)
        s["original_bg"] = s["bg"]
        for c in chains:
            sel = chain_sel(c) if polymer else name
            s["visible"][c] = bool(cmd.count_atoms(sel + " and visible"))
            colors = []
            cmd.iterate(
                "first (" + sel + ")", "colors.append(color)", space={"colors": colors}
            )
            if colors:
                s["colors"][c] = "#" + "".join(
                    f"{round(x * 255):02x}" for x in cmd.get_color_tuple(colors[0])
                )
        visible = set()
        cmd.iterate(name + " and visible", "found.add(index)", space={"found": visible})
        for g in s["ligands"]:
            g["visible"] = bool(visible.intersection(g["indices"]))
        for k, sel in [("show_ions", "inorganic"), ("show_waters", "solvent")]:
            s[k] = bool(cmd.count_atoms(name + " and visible and " + sel))
        reps = [
            r
            for r in STYLES.values()
            if r not in REPRESENTATIONS and cmd.count_atoms(scope(s) + " and rep " + r)
        ]
        if reps:
            s["style"] = (
                "cartoon_surface" if {"cartoon", "surface"} <= set(reps) else reps[0]
            )
    return s


def session_edits(state):
    """Keep editable overlays in our PSE without file paths, coordinates or chat."""
    edits = [
        {"colors": state["colors"]},
        {k: state[k] for k in ("style", "color_mode", "surface_alpha", *RENDER_KEYS)},
    ]
    if state["pocket"]:
        edits.append({"pocket": state["pocket"]})
    edits.extend({"highlight_residues": h} for h in state["highlights"])
    if state["electrostatic"]:
        edits.append({"electrostatic": True})
    return json.dumps(edits)


def store_edits(cmd, state):
    cmd._pymol.session.plantkit_edits = session_edits(state)
    cmd._pymol.session.plantkit_interface = json.dumps(state.get("interface"))
    cmd._pymol.session.plantkit_density = json.dumps(state.get("density"))
    cmd._pymol.session.plantkit_regions = json.dumps(state.get("region_layers", []))


def validate_region(region):
    require(
        type(region) is dict
        and {"chain", "resi"}
        <= region.keys()
        <= {"chain", "resi", "color", "style", "label"}
    )
    site_sel(region)
    if "color" in region:
        shade(region["color"])
    if "style" in region:
        require(region["style"] in REGION_STYLES)
    if "label" in region:
        text = region["label"]
        require(
            type(text) is str
            and text.strip()
            and text.isprintable()
            and len(text) <= 40,
            "请使用 1–40 个可见字符标注区段。",
        )


def restore_edits(cmd, state):
    # Revalidate even our own metadata. Never dispatch strings read from a file.
    raw = getattr(cmd._pymol.session, "plantkit_edits", None)
    if type(raw) is not str or len(raw) > 128000:
        return state
    try:
        overlay = json.loads(getattr(cmd._pymol.session, "plantkit_interface", "null"))
        if overlay:
            validate_interface(overlay, state["colors"])
            state["interface"] = overlay
        edits = json.loads(raw)
        require(type(edits) is list and len(edits) <= 104)
        updated = state
        for step in edits:
            require(
                type(step) is dict
                and not step.keys()
                - {
                    *RENDER_KEYS,
                    "style",
                    "colors",
                    "color_mode",
                    "surface_alpha",
                    "pocket",
                    "highlight_residues",
                }
            )
            updated = change(updated, step)
        for key in (
            "style",
            "color_mode",
            "surface_alpha",
            "highlights",
            "pocket",
            *RENDER_KEYS,
        ):
            state[key] = updated[key]
        state["colors"] = (
            edits[0]["colors"]
            if edits
            and edits[0].keys() == {"colors"}
            and edits[0]["colors"].keys() == state["colors"].keys()
            else state["colors"]
        )
        raw_layers = getattr(cmd._pymol.session, "plantkit_regions", "[]")
        require(type(raw_layers) is str and len(raw_layers) <= 128000)
        layers = json.loads(raw_layers)
        require(type(layers) is list)
        for regions, mute in layers:
            require(
                type(regions) is list and 1 <= len(regions) <= 16 and type(mute) is bool
            )
            for region in regions:
                validate_region(region)
                chain_id(region["chain"], state["colors"])
        if layers:
            # Notes already exist as pseudoatoms in the native session.
            state.update(region_layers=layers, native=True)
    except (ValueError, TypeError, KeyError, RecursionError):
        pass
    return state


def load_structure(cmd, path, name="model1", *, trusted=False):
    path = Path(path)
    data, ext = structures.read_local(path)
    require(ext != ".pml", "PML 仅供预览。")
    require(ext != ".pse" or trusted and name == "model1", "仅打开可信会话。")
    with tempfile.TemporaryDirectory() as d:
        local = Path(d) / ("input" + ext)
        local.write_bytes(data)
        if ext == ".pse":
            cmd.load(str(local), format="pse", quiet=1)
            molecules = [
                n
                for n in cmd.get_names("objects")
                if cmd.get_type(n) == "object:molecule"
            ]
            if not molecules and "density_map" in cmd.get_names("objects"):
                return dict(initial([], False), session=True, native=True)
            require(molecules, "会话没有分子对象。")
            if name not in molecules:
                require(name not in cmd.get_names(), "会话中 model1 名称冲突。")
                cmd.set_name(molecules[0], name)
            return restore_edits(cmd, inspect_structure(cmd, name, True))
        cmd.load(str(local), name, format=ext[1:], quiet=1)
    return inspect_structure(cmd, name)


def scope(state):
    return "(model1 and polymer)" if state["polymer"] else "model1"


def chain_sel(c):
    require(isinstance(c, str) and CHAIN.fullmatch(c))
    return f'(model1 and polymer and chain "{c}")'


def ligand_sel(g):
    require(g["indices"] and all(type(x) is int and x > 0 for x in g["indices"]))
    return "(model1 and index " + "+".join(map(str, g["indices"])) + ")"


def site_sel(h):
    return "(" + chain_sel(h["chain"]) + " and resi " + residues(h["resi"]) + ")"


def labels(sel):
    return "label", (f"({sel}) and name CA+C1'", "resn+resi")


def validate_interface(p, colors):
    require(
        type(p) is dict and p.keys() == {"left", "right", "cutoff", "hbonds", "labels"}
    )
    require(
        type(p["left"]) is str
        and type(p["right"]) is list
        and 1 <= len(p["right"]) <= 12
    )
    for c in [p["left"], *p["right"]]:
        chain_id(c, colors)
    require(p["left"] not in p["right"] and type(p["hbonds"]) is bool)
    number(p["cutoff"], 2.5, 6)
    require(type(p["labels"]) is list and len(p["labels"]) <= 6)
    for h in p["labels"]:
        require(type(h) is dict and h.keys() == {"chain", "resi"})
        chain_id(h["chain"], colors)
        residues(h["resi"])


def interface_sides(p):
    a = chain_sel(p["left"])
    b = "(" + " or ".join(chain_sel(c) for c in p["right"]) + ")"
    return f"({a} and not hydro)", f"({b} and not hydro)"


def interface_selection(p):
    a, b = interface_sides(p)
    d = p["cutoff"]
    return f"(byres (({a} within {d} of {b}) or ({b} within {d} of {a})))"


def region_operations(regions, mute):
    if mute:
        selected = " or ".join(site_sel(region) for region in regions)
        yield "color", ("0xd5ded9", f"(model1 and polymer and not ({selected}))")
    for region in regions:
        sel = site_sel(region)
        if "color" in region:
            yield "color", ("0x" + region["color"][1:], sel)
        style = region.get("style")
        if style:
            yield "hide", ("everything", sel)
            if style == "ball_and_stick":
                yield "show", ("sticks", sel)
                yield "show", ("spheres", sel)
                yield "set", ("sphere_scale", 0.23, sel)
            elif style != "hide":
                if style == "spheres":
                    yield "set", ("sphere_scale", 1, sel)
                yield "show", (style, sel)


def operations(s):
    subject = scope(s)
    bg = "black" if s["bg"] == "black" else "white"
    if s.get("original_bg") == s["bg"] and re.fullmatch(
        "0x[A-Fa-f0-9]{6}", s.get("session_bg", "")
    ):
        bg = s["session_bg"]
    yield "bg_color", (bg,)
    for k, v in [
        ("ray_opaque_background", int(s["bg"] != "transparent")),
        ("ray_shadows", 0),
        ("ray_trace_mode", s["ray_trace_mode"]),
        ("ray_trace_gain", 0.08),
        ("cartoon_fancy_helices", int(s["cartoon_fancy_helices"])),
        ("cartoon_side_chain_helper", 1),
        ("label_outline_color", "black" if s["bg"] == "black" else "white"),
        ("label_color", "white" if s["bg"] == "black" else "black"),
        ("label_font_id", 7),
        ("float_labels", 1),
        ("ray_trace_fog", 0 if s["ray_trace_mode"] else -1),
        ("label_position", "[0,0,2.5]"),
        ("orthoscopic", 1),
        ("antialias", 2),
        ("specular", 0.22),
    ]:
        if k != "orthoscopic" or not s["session"]:
            yield "set", (k, v)
    if s.get("session_model2") and not s["model2"]:
        yield "delete", ("model2",)
    if s["model2"]:
        if not s["session"] or not s.get("session_model2"):
            yield "hide", ("everything", "model2")
            yield "show", ("cartoon", "model2 and polymer")
            yield "show", ("sticks", "model2 and organic")
            yield "color", ("0xe97b30", "model2")
        yield "enable" if s["show_model2"] else "disable", ("model2",)
    if s["session"]:
        return
    yield "delete", ("hbonds",)
    yield "delete", ("interface_hbonds",)
    for obj in ESP_OBJECTS:
        yield "delete", (obj,)
    yield "enable", ("model1",)
    if s["electrostatic"]:
        yield "vacuum_esp", ("model1",)
        return
    ball = s["style"] == "ball_and_stick"
    yield "set", ("stick_ball", int(ball), "model1")
    yield "set", ("stick_ball_ratio", 1.7, "model1")
    yield "set", ("stick_radius", 0.14 if ball else 0.20, "model1")
    yield "set", ("valence", 1, "model1")
    yield "cartoon", ("putty" if s["style"] == "putty" else "automatic", subject)
    yield "hide", ("everything", "model1")
    yield (
        "set",
        (
            "transparency",
            s["surface_alpha"] if s["style"] == "cartoon_surface" else 0,
            "model1",
        ),
    )
    for rep in REPRESENTATIONS.get(s["style"], (s["style"],)):
        yield "show", (rep, subject)
    mode = s["color_mode"]
    if s["style"] == "putty":
        yield "spectrum", ("b", "blue_white_red", subject)
    elif mode == "chainbow":
        for c in s["colors"]:
            yield (
                "spectrum",
                (
                    "count",
                    "rainbow",
                    chain_sel(c) if s["polymer"] else subject,
                    0,
                    -1,
                    1,
                ),
            )
    elif mode in ("chain", "uniform"):
        for c, color in s["colors"].items():
            yield (
                "color",
                (
                    "0x" + color[1:],
                    chain_sel(c) if s["polymer"] else f'model1 and chain "{c}"',
                ),
            )
    elif mode == "element":
        yield "color", ("atomic", subject)
    elif mode == "plddt":
        for sel, color in PLDDT:
            yield "color", ("0x" + color, subject + " and " + sel)
    elif mode == "ss":
        yield "color", ("0x81b7ae", subject)
        yield "color", ("0xda5865", subject + " and ss H")
        yield "color", ("0xe4aa32", subject + " and ss S")
    for regions, mute in s.get("region_layers", []):
        yield from region_operations(regions, mute)
    for h in s["highlights"]:
        sel = site_sel(h)
        if h.get("sticks", True):
            yield "show", ("sticks", sel)
        if h.get("color"):
            yield "color", ("0x" + h["color"][1:], sel)
        if h.get("label"):
            yield labels(sel)
    for g in s["ligands"]:
        if not g["visible"]:
            if not s["polymer"]:
                yield "hide", ("everything", ligand_sel(g))
        elif s["polymer"]:
            sel = ligand_sel(g)
            yield "show", ("sticks", sel)
            yield "color", ("0xf3aa27", sel)
            # Equivalent to util.cnc, using the same command in PML and the API.
            yield "color", ("atomic", sel + " and not elem C")
    for flag, kind, rep in [
        ("show_ions", "inorganic", "spheres"),
        ("show_waters", "solvent", "spheres"),
    ]:
        sel = "model1 and " + kind
        if s[flag]:
            yield "show", (rep, sel)
            yield "color", ("atomic", sel)
            yield "set", ("sphere_scale", 0.26 if kind == "solvent" else 0.65, sel)
        else:
            yield "hide", ("everything", sel)
    p = s["pocket"]
    if p:
        ligand = ligand_sel(s["ligands"][p["ligand"]])
        nearby = f"(byres ((model1 and polymer) within {p['radius']} of {ligand}))"
        yield "show", ("sticks", nearby)
        yield "color", ("atomic", nearby + " and not elem C")
        if p["labels"]:
            yield labels(nearby)
        if p["hbonds"]:
            yield "distance", ("hbonds", ligand, nearby, 3.6, 2)
            yield "hide", ("labels", "hbonds")
            yield "set", ("dash_color", "0x1aa587", "hbonds")
            yield "set", ("dash_radius", 0.065, "hbonds")
    interface = s.get("interface")
    if interface:
        validate_interface(interface, s["colors"])
        nearby = interface_selection(interface)
        yield "show", ("sticks", nearby)
        yield "color", ("atomic", nearby + " and not elem C")
        if interface["hbonds"] and all(
            s["visible"][c] for c in [interface["left"], *interface["right"]]
        ):
            a, b = interface_sides(interface)
            yield (
                "distance",
                (
                    "interface_hbonds",
                    a + " and elem N+O+S",
                    b + " and elem N+O+S",
                    min(3.6, interface["cutoff"]),
                    0,
                ),
            )
            yield "hide", ("labels", "interface_hbonds")
            yield "set", ("dash_color", "0x119e93", "interface_hbonds")
            yield "set", ("dash_radius", 0.055, "interface_hbonds")
        if interface["labels"]:
            yield "set", ("label_size", 16)
            for h in interface["labels"]:
                yield "label", (site_sel(h) + " and name CA", 'chain+":"+resn+resi')
    if s["show_disulfides"]:
        yield "show", ("sticks", BRIDGES)
        yield "color", ("0xe6bb2e", BRIDGES)
    for c, visible in s["visible"].items():
        if not visible:
            yield "hide", ("everything", chain_sel(c))
    if s["highlights"] or p:
        yield "set", ("label_color", "white" if s["bg"] == "black" else "black")
        yield "set", ("label_size", 20)


def paint(cmd, state):
    for name, args in operations(state):
        if name == "vacuum_esp":
            from pymol import util

            require(
                cmd.count_atoms("model1 and polymer.protein"), "真空静电势需要蛋白质。"
            )
            util.protein_vacuum_esp("model1", _self=cmd)
            require(cmd.count_atoms(ESP_OBJECTS[0]), "无法为此蛋白质分配电荷。")
        else:
            getattr(cmd, name)(*args)


def fit(cmd, state):
    target = scope(state)
    cmd.orient(target, animate=0)
    cmd.zoom(target, buffer=3, animate=0, complete=0)


def alignment_args(method):
    require(method in ("super", "align"))
    return (
        ("model2 and polymer", "model1 and polymer")
        if method == "super"
        else ("model2", "model1")
    )


def sequence_align(cmd, mobile, target):
    # PyMOL's native matrix reader cannot open a non-ASCII Windows path.
    # Launchers start in the bundle root, so pass a relative ASCII name there.
    matrix = (
        Path(__file__).resolve().parents[1]
        / "runtime/pymol/pymol_path/data/pymol/matrices/BLOSUM62"
    )
    path = (
        matrix.relative_to(Path.cwd()) if matrix.is_relative_to(Path.cwd()) else matrix
    )
    if str(path).isascii():
        return cmd.align(mobile, target, matrix=str(path))
    with tempfile.TemporaryDirectory() as folder:
        local = Path(folder) / matrix.name
        local.write_bytes(matrix.read_bytes())
        return cmd.align(mobile, target, matrix=str(local))


def align(cmd, method="auto", selections=None):
    require(method in ("auto", "align", "super", "cealign"))
    methods = ("super", "align", "cealign") if method == "auto" else (method,)
    for candidate in methods:
        mobile, target = selections or alignment_args(
            "super" if candidate == "cealign" else candidate
        )
        if not all(cmd.count_atoms(sel) for sel in (mobile, target)):
            continue
        try:
            if candidate == "cealign":
                if any(
                    cmd.count_atoms(f"({sel}) and guide") < 16
                    for sel in (mobile, target)
                ):
                    continue
                result = cmd.cealign(target, mobile)
                rmsd, atoms = result["RMSD"], result["alignment_length"]
            elif candidate == "align":
                rmsd, atoms = sequence_align(cmd, mobile, target)[:2]
            else:
                rmsd, atoms = cmd.super(mobile, target)[:2]
            if atoms > 0 and math.isfinite(rmsd) and rmsd >= 0:
                return dict(method=candidate, rmsd=rmsd, atoms=atoms)
        except Exception:
            pass
    raise ValueError("无法叠合，请检查两份结构是否具有可比的原子。")


def style_selection(cmd, options):
    # The target is always the local selection. Never interpolate model output.
    require(
        "sele" in cmd.get_names("selections") and cmd.count_atoms("sele"),
        "选区已清空。",
    )
    if "sticks" in options:
        (cmd.show if options["sticks"] else cmd.hide)("sticks", "sele")
    if options.get("color"):
        cmd.color("0x" + options["color"][1:], "sele")
    if "label" in options:
        target = "sele and name CA+C1'"
        if not cmd.count_atoms(target):
            target = "first sele"
        if options["label"]:
            cmd.label(target, "resn+resi")
            cmd.show("labels", target)
        else:
            cmd.label("sele", "")
            cmd.hide("labels", "sele")
        cmd.set("label_color", "front")
        cmd.set("label_size", 20)
    if options.get("pocket"):
        nearby = "(byres ((polymer or organic) within 4 of sele)) and not (byres sele)"
        cmd.show("sticks", "sele or (" + nearby + ")")
        cmd.delete("hbonds")
        if cmd.count_atoms(nearby):
            cmd.distance("hbonds", "sele", nearby, 3.6, 2)
            cmd.hide("labels", "hbonds")
            cmd.set("dash_color", "0x1aa587", "hbonds")
        cmd.zoom("sele", buffer=7, animate=0)
    elif options.get("zoom"):
        cmd.zoom("sele", buffer=5, animate=0)


def run_views(cmd, state, views):
    for op, *args in views:
        if op == "selection":
            style_selection(cmd, args[0])
        if op == "fit":
            fit(cmd, state)
        if op == "turn":
            cmd.turn(*args)
        if op == "zoom":
            require(cmd.count_atoms(args[0]), "找不到这个位点或组分。")
            cmd.zoom(args[0], buffer=args[1], animate=0)
        if op == "align":
            state["alignment"] = align(cmd)
            if state["alignment"]["method"] != "super":
                state["native"] = True


def script(s, view, ext, width, height):
    require(ext in structures.COORD + (".pse",))
    lines = ["# Run from the export directory in an empty PyMOL session."]
    if s.get("native"):
        # Arbitrary local commands can have side effects. Replay their result only.
        lines.extend(["load figure.pse", f"viewport {width}, {height}"])
    else:
        lines.append("load source1" + ext + ("" if ext == ".pse" else ", model1"))
        if s["model2"] and s.get("ext2"):
            require(s["ext2"] in structures.COORD)
            if s.get("session_model2"):
                lines.append("delete model2")
            lines.append("load source2" + s["ext2"] + ", model2")
        if s["alignment"]:
            method = s["alignment"]["method"]
            lines.append(method + " " + ", ".join(alignment_args(method)))
        lines.append(f"viewport {width}, {height}")
        lines.extend(
            'from pymol import util\nutil.protein_vacuum_esp("model1", _self=cmd)'
            if name == "vacuum_esp"
            else name + " " + ", ".join(map(str, args))
            for name, args in operations(s)
        )
    lines.extend(
        [
            "set_view (" + ", ".join(f"{x:.10f}" for x in view) + ")",
            "scene overview, store",
            "save replay.pse",
            f"png replay.png, width={width}, height={height}, dpi=300, ray=1",
        ]
    )
    return "\n".join(lines) + "\n"


def save_project(cmd, folder, state, view, width, height, ext):
    require(
        width in (900, 1800, 3000, 4500)
        and 100 <= height <= 6000
        and ext in structures.COORD + (".pse",)
    )
    require(
        len(view) == 18
        and all(type(x) in (float, int) and math.isfinite(x) for x in view)
    )
    if state.get("native"):
        cmd.load(str(folder / "figure.pse"), format="pse", quiet=1)
        cmd.viewport(width, height)
    else:
        original = load_structure(cmd, folder / ("source1" + ext), trusted=True)
        require(
            original["polymer"] == state["polymer"]
            and original["colors"].keys() == state["colors"].keys(),
            "结构文件发生变化。",
        )
        checked(
            {
                k: state[k]
                for k in (
                    "bg",
                    "style",
                    "colors",
                    "color_mode",
                    "surface_alpha",
                    *RENDER_KEYS,
                )
            },
            original["colors"],
        )
        if state["model2"] and state.get("ext2"):
            require(state["ext2"] in structures.COORD)
            cmd.delete("model2")
            load_structure(cmd, folder / ("source2" + state["ext2"]), "model2")
        if state["alignment"]:
            method = state["alignment"]["method"]
            args = alignment_args(method)
            getattr(cmd, method)(*args)
        cmd.viewport(width, height)
        paint(cmd, state)
    cmd.set_view(view, animate=0)
    cmd.scene("overview", "store")
    store_edits(cmd, state)
    cmd.save(str(folder / "figure.pse"))
    cmd.png(
        str(folder / "figure.png"), width=width, height=height, dpi=300, ray=1, quiet=1
    )
    (folder / "figure.pml").write_text(
        script(state, view, ext, width, height), encoding="ascii"
    )
    for name in ("figure.pse", "figure.png", "figure.pml"):
        require((folder / name).stat().st_size > 100, "导出不完整。")
