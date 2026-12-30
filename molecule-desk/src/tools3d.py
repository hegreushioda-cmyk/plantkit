"""Local protein editing and bounded density overlays with validated parameters."""

from pathlib import Path
import json
import re
import struct
import tempfile
import numpy as np
import pymol

import scene
import structures


def pick_scopes(info):
    model, chain = info["model"], info["chain"]
    atom = f"({model} and index {info['index']})"
    return {
        "atom": atom,
        "residue": f"(byres {atom})",
        "chain": f'({model} and chain "{chain}")' if chain else model,
        "object": model,
    }


def translate(cmd, sel, vector=None, distance=12):
    if vector is None:
        coords = cmd.get_coords(sel, state=-1)
        rest = cmd.get_coords(f"not ({sel}) and not elem PS", state=-1)
        direction = np.zeros(3)
        if rest is not None and len(rest):
            direction = coords.mean(axis=0) - rest.mean(axis=0)
        norm = np.linalg.norm(direction)
        if norm < 1e-5:
            # A standalone object has no interface. Use the camera's X axis.
            direction = np.asarray(cmd.get_view()[:3])
            norm = np.linalg.norm(direction)
        vector = (direction * (distance / norm)).tolist()
    cmd.translate(vector, sel, camera=0)


def clean_local(cmd, sel):
    scene.require(
        0 < cmd.count_atoms(sel) <= 400, "请选择不超过 400 个原子的残基或配体。"
    )
    try:
        cmd.clean(sel)
    except pymol.IncentiveOnlyException:
        # Open-source PyMOL has no MMFF Clean. Sculpt a temporary copy so
        # constraints, sculpt state and coordinates outside the site stay intact.
        tmp = cmd.get_unused_name("_desk_sculpt")
        try:
            cmd.create(tmp, f"(byobj {sel}) within 5 of {sel}", -1, 1, zoom=0)
            mobile = f"({tmp} in {sel})"
            scene.require(
                cmd.count_atoms(mobile) == cmd.count_atoms(sel), "无法定位松弛范围。"
            )
            cmd.flag("fix", f"{tmp} and not {mobile}", "set")
            cmd.flag("fix", mobile, "clear")
            cmd.sculpt_activate(tmp, 1)
            cmd.sculpt_iterate(tmp, 1, 25)
            cmd.sculpt_deactivate(tmp)
            cmd.update(sel, mobile, target_state=-1, source_state=1)
        finally:
            cmd.delete(tmp)
        return "已用开源 PyMOL Sculpt 松弛局部几何，周围原子固定。此构建不含 MMFF 能量最小化。"


def add_note(cmd, atom, text, *, pos=None):
    if pos is None:
        pos = cmd.get_atom_coords(atom) if atom else cmd.get_position()
    index = 1
    names = set(cmd.get_names())
    while f"note_{index}" in names:
        index += 1
    name = f"note_{index}"
    cmd.pseudoatom(name, pos=pos)
    cmd.hide("everything", name)
    cmd.label(name, repr(text))
    cmd.set("label_color", "front", name)
    cmd.set("label_outline_color", "back", name)
    cmd.set("label_size", 20, name)
    cmd.show("labels", name)


AMINO = {
    "ALA": "A · 丙氨酸",
    "ARG": "R · 精氨酸",
    "ASN": "N · 天冬酰胺",
    "ASP": "D · 天冬氨酸",
    "CYS": "C · 半胱氨酸",
    "GLN": "Q · 谷氨酰胺",
    "GLU": "E · 谷氨酸",
    "GLY": "G · 甘氨酸",
    "HIS": "H · 组氨酸",
    "ILE": "I · 异亮氨酸",
    "LEU": "L · 亮氨酸",
    "LYS": "K · 赖氨酸",
    "MET": "M · 甲硫氨酸",
    "PHE": "F · 苯丙氨酸",
    "PRO": "P · 脯氨酸",
    "SER": "S · 丝氨酸",
    "THR": "T · 苏氨酸",
    "TRP": "W · 色氨酸",
    "TYR": "Y · 酪氨酸",
    "VAL": "V · 缬氨酸",
}


def mutate(cmd, state, chain, resi, target, *, report_count=False):
    scene.chain_id(chain, state["colors"])
    scene.require(
        target in AMINO and re.fullmatch(r"-?[0-9]{1,6}[A-Za-z]?", resi),
        "请选择单个残基和标准氨基酸。",
    )
    site = dict(chain=chain, resi=resi, sticks=True, label=True, color="#ee9332")
    sel = scene.site_sel(site) + " and polymer.protein"
    atoms = cmd.get_model(sel + " and name CA").atom
    scene.require(
        len(atoms) == 1 and cmd.count_atoms(sel + " and name N+CA+C+O") == 4,
        "请选择主链完整、无多重构象的单个蛋白质残基。",
    )
    source = atoms[0].resn
    scene.require(source != target, "目标氨基酸与原残基相同。")
    scene.require(cmd.count_states("model1") == 1, "点突变需要单状态主结构。")
    scene.require("mutation" not in cmd.get_names(), "请先重命名已有的 mutation 对象。")
    if state["electrostatic"]:
        state = scene.change(state, {"electrostatic": False})
        scene.paint(cmd, state)
    view = cmd.get_view()
    name = cmd.get_unused_name("_desk_target")
    try:
        cmd.wizard("mutagenesis")
        wizard = cmd.get_wizard()
        wizard.set_mode(target)
        cmd.select(name, sel)
        wizard.do_select(name)
        scene.require(not wizard.error, "无法生成该位点的侧链构象。")
        wizard.apply()
    finally:
        cmd.set_wizard()
        cmd.delete(name)
        cmd.set_view(view, animate=0)
    scene.require(
        cmd.count_atoms(sel + " and name CA and resn " + target) == 1, "点突变未完成。"
    )
    # Reindex ligands after the wizard replaces and sorts the residue.
    current = scene.inspect_structure(cmd, "model1")
    visible = {
        (g["chain"], g["resn"], g["resi"]): g["visible"] for g in state["ligands"]
    }
    for g in current["ligands"]:
        g["visible"] = visible.get((g["chain"], g["resn"], g["resi"]), False)
    updated = dict(
        state,
        native=True,
        sequence=current["sequence"],
        ligands=current["ligands"],
        disulfides=current["disulfides"],
    )
    updated = scene.change(updated, {"highlight_residues": site})
    scene.paint(cmd, updated)
    cmd.select("sele", sel)
    # Count distinct neighbouring heavy atoms near the new side chain, excluding peptide bonds.
    contacts = cmd.count_atoms(
        f"(model1 and not hydro and not solvent and not ({sel})) within 2.5 of "
        f"({sel} and not hydro and not name N+CA+C+O+OXT)"
    )
    if report_count:
        return updated, contacts
    return (
        updated,
        f"已完成点突变 {chain}:{source}{resi} → {target}（检测到 {contacts} 处近距接触 <2.5 Å，可按 Ctrl+Z 还原）",
    )


def load_map(cmd, data, ext):
    scene.require(
        ext in structures.MAPS and len(data) >= 1024, "密度图格式或文件头无效。"
    )
    # Validate dimensions before passing the header to a native map reader.
    for order in ("<", ">"):
        x, y, z, mode = struct.unpack_from(order + "4i", data)
        width = {0: 1, 1: 2, 2: 4, 6: 2, 12: 2}.get(mode)
        if width and min(x, y, z) > 0 and x * y * z * width <= len(data) - 1024:
            break
    else:
        raise ValueError("密度图尺寸、体素类型或数据长度无效。")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / ("volume" + ext)
        path.write_bytes(data)
        cmd.delete("density_mesh")
        cmd.delete("density_map")
        cmd.load(
            str(path), "density_map", format="mrc" if ext == ".mrc" else "ccp4", zoom=0
        )
    return density_stats(cmd)


def density_stats(cmd):
    field = cmd.get_volume_field("density_map", copy=0)
    mean = float(field.mean(dtype=np.float64))
    std = float(field.std(dtype=np.float64))
    scene.require(
        np.isfinite(mean) and np.isfinite(std) and std > 0, "密度图没有有效的强度变化。"
    )
    return dict(mean=mean, std=std, sigma=1.5, local=False)


def saved_density(cmd):
    if not {"density_map", "density_mesh"} <= set(cmd.get_names("objects")):
        return None
    settings = density_stats(cmd)
    raw = getattr(cmd._pymol.session, "plantkit_density", None)
    if isinstance(raw, str) and len(raw) < 1024:
        try:
            saved = json.loads(raw)
            settings["sigma"] = scene.number(saved["sigma"], 0.5, 6)
            settings["local"] = saved.get("local") is True
        except (ValueError, KeyError, TypeError):
            pass
    return settings


def mesh(cmd, settings):
    sigma = scene.number(settings["sigma"], 0.5, 6)
    level = settings["mean"] + settings["std"] * sigma
    target = "model1" if "model1" in cmd.get_names("objects") else ""
    if settings["local"]:
        scene.require(
            "sele" in cmd.get_names("selections", enabled_only=1)
            and cmd.count_atoms("sele"),
            "请先在画布或序列中点选。",
        )
        target = "sele"
    cmd.delete("density_mesh")
    if target:
        cmd.isomesh("density_mesh", "density_map", level, target, buffer=2.0, carve=2.0)
    else:
        cmd.isomesh("density_mesh", "density_map", level)
        cmd.zoom("density_mesh", animate=0)
    cmd.color("0x3e82ce", "density_mesh")
    cmd.set("mesh_width", 1.2, "density_mesh")
