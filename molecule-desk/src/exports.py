"""Standalone exports and streaming GIF89a encoding for the portable runtime."""

from pathlib import Path
import struct
import tempfile

import numpy as np
from PySide6.QtGui import QImage
import scene


def lzw(indices):
    # Restart before the dictionary needs 10-bit codes. This also bounds memory.
    codes = [256]
    table = {}
    prefix = indices[0]
    for pixel in indices[1:]:
        pair = (prefix << 8) | pixel
        if pair in table:
            prefix = table[pair]
            continue
        codes.append(prefix)
        table[pair] = len(table) + 258
        prefix = pixel
        if len(table) == 250:
            codes.append(256)
            table.clear()
    codes.extend((prefix, 257))
    bits = np.arange(9, dtype=np.uint16)
    return np.packbits(
        (np.asarray(codes, dtype=np.uint16)[:, None] >> bits) & 1, bitorder="little"
    ).tobytes()


def encode_gif(stream, images, delay=10):
    # One global 6 x 7 x 6 colour cube avoids palette flicker across frames.
    levels = np.array([5, 6, 5])
    palette = np.indices(levels + 1).reshape(3, -1).T * 255 // levels
    size = None
    for image in images:
        scene.require(not image.isNull(), "无法读取旋转帧。")
        w, h = image.width(), image.height()
        if size is None:
            size = (w, h)
            stream.write(b"GIF89a" + struct.pack("<HHBBB", w, h, 0xF7, 0, 0))
            stream.write(palette.astype(np.uint8).tobytes() + bytes(12))
            stream.write(b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00")
        scene.require((w, h) == size, "动图画幅发生变化。")
        frame = image.convertToFormat(QImage.Format.Format_RGBA8888)
        rgb = np.frombuffer(frame.constBits(), dtype=np.uint8).reshape(h, w, 4)[
            :, :, :3
        ]
        bins = (rgb * levels + 127) // 255
        pixels = (bins @ [42, 6, 1]).astype(np.uint8).tobytes()
        stream.write(b"\x21\xf9\x04\x04" + struct.pack("<H", delay) + b"\0\0")
        stream.write(b"\x2c" + struct.pack("<HHHHBB", 0, 0, w, h, 0, 8))
        data = lzw(pixels)
        for start in range(0, len(data), 255):
            block = data[start : start + 255]
            stream.write(bytes([len(block)]) + block)
        stream.write(b"\0")
    scene.require(size, "没有可导出的帧。")
    stream.write(b";")


def rotation(cmd, path, grab, frames=24):
    view = cmd.get_view()
    rocking = cmd.get_setting_int("rock")

    def images():
        for i in range(frames):
            cmd.set_view(view, animate=0)
            cmd.turn("y", i * 360 / frames)
            yield grab()

    try:
        cmd.rock(0)
        with path.open("wb") as stream:
            encode_gif(stream, images())
    finally:
        cmd.set_view(view, animate=0)
        cmd.rock(rocking)


def save(cmd, state, path, grab=None):
    ext = path.suffix.lower()
    scene.require(
        ext in (".pse", ".pdb", ".cif", ".fasta", ".obj", ".stl", ".gif"),
        "请确认文件扩展名。",
    )
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        out = Path(tmp) / ("figure" + ext)
        if ext == ".gif":
            rotation(cmd, out, grab)
        elif ext in (".stl", ".obj"):
            save_mesh(cmd, out)
        elif ext == ".fasta":
            seq = cmd.get_fastastr("model1")
            scene.require(seq.strip(), "主结构没有可导出的序列。")
            out.write_text(seq, encoding="utf8")
        elif ext in (".pdb", ".cif"):
            sel = "sele" if state.get("selected") else "model1"
            cmd.save(str(out), sel)
        else:
            if ext == ".pse":
                scene.store_edits(cmd, state)
            cmd.save(str(out))
        scene.require(out.stat().st_size > 0, "当前视图没有可导出的数据。")
        out.replace(path)


def triangles(cmd, dae):
    # Open-source PyMOL has a COLLADA tessellator but no STL writer.
    # Its positions are already in model space, with a common scene translation.
    from xml.etree import ElementTree

    cmd.save(str(dae))
    for _, mesh in ElementTree.iterparse(dae):
        if not mesh.tag.endswith("}mesh"):
            continue
        xyz = np.fromstring(
            mesh.findtext("{*}source/{*}float_array"), sep=" ", dtype="<f4"
        ).reshape(-1, 3)
        for poly in mesh.findall("{*}polylist"):
            stride = len(poly.findall("{*}input"))
            sizes = np.fromstring(poly.findtext("{*}vcount"), sep=" ", dtype=int)
            ids = np.fromstring(poly.findtext("{*}p"), sep=" ", dtype=int)[::stride]
            starts = np.cumsum(sizes) - sizes
            for i in range(1, int(sizes.max()) - 1):
                base = starts[sizes > i + 1]
                yield xyz[ids[base[:, None] + [0, i, i + 1]]]
        mesh.clear()


def save_mesh(cmd, path):
    binary = path.suffix == ".stl"
    count = 0
    with path.open("wb") as stream:
        if binary:
            stream.write(bytes(84))
        for faces in triangles(cmd, path.with_suffix(".dae")):
            normals = np.cross(faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0])
            lengths = np.linalg.norm(normals, axis=1)
            valid = lengths > 0
            faces = faces[valid]
            if binary:
                records = np.zeros(
                    len(faces),
                    dtype=[
                        ("normal", "<f4", 3),
                        ("xyz", "<f4", (3, 3)),
                        ("attr", "<u2"),
                    ],
                )
                records["normal"] = normals[valid] / lengths[valid, None]
                records["xyz"] = faces
                stream.write(records.tobytes())
            else:
                np.savetxt(stream, faces.reshape(-1, 3), fmt="v %.5f %.5f %.5f")
                ids = np.arange(count * 3 + 1, (count + len(faces)) * 3 + 1).reshape(
                    -1, 3
                )
                np.savetxt(stream, ids, fmt="f %d %d %d")
            count += len(faces)
        scene.require(count, "请先显示卡通、棒状、球体或表面。")
        if binary:
            stream.seek(80)
            stream.write(struct.pack("<I", count))
