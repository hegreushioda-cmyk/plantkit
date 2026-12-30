import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import desk

desk.environment()
import assistant_api as api
import scene
from unittest import mock
import gzip
import io
import os
from contextlib import chdir
import pymol2
import structures
import secrets
from urllib.error import HTTPError


class TestOffline(unittest.TestCase):
    def setUp(self):
        self.state = scene.initial("ABC", True)

    def test_multi(self):
        patch = scene.parse(
            "按链上色，A 链换成粉色，B 链改浅蓝，C 链橙色，透明背景，左转 20 度",
            self.state,
        )
        self.assertEqual(
            patch,
            {
                "by_chain": True,
                "colors": {"A": "#e887ac", "B": "#8bcdf6", "C": "#ee9332"},
                "bg": "transparent",
                "turn": -20,
            },
        )

    def test_followup(self):
        patch = scene.parse("蓝色太深了，换成浅蓝色，整体再旋转一点。", self.state)
        self.assertEqual(patch, {"colors": {"B": "#8bcdf6"}, "turn": 15})

    def test_all(self):
        patch = scene.parse("所有链设置为绿色，切换成表面，黑底，视角复位", self.state)
        result = scene.change(self.state, patch)
        self.assertEqual(result["style"], "surface")
        self.assertEqual(result["bg"], "black")
        self.assertEqual(set(result["colors"].values()), {"#328758"})
        self.assertNotEqual(result, self.state)

    def test_numbers(self):
        state = scene.initial(["1", "2"], True)
        self.assertEqual(
            scene.parse("1链 #FFCC80，2链蓝色，向左旋转 30 度", state)["turn"], -30
        )

    def test_invalid(self):
        for msg in ["删除所有", "请不要变成白底", "右转 480度", "D链红色", "foo"]:
            with self.subTest(msg=msg), self.assertRaises(ValueError):
                scene.parse(msg, self.state)

    def test_data_only(self):
        bad = [
            None,
            123,
            {},
            [],
            {"script": "cmd.reset()"},
            {"bg": "red"},
            {"style": "cartoon, all"},
            {"colors": {"A": "#111111\nquit"}},
            {"colors": {"D": "#ffffff"}},
            {"colors": {"A;": "#ffffff"}},
            {"turn": True},
            {"turn": float("nan")},
            {"turn": float("inf")},
            {"all": "blue"},
            {"all": False},
            {"fit": False},
            {"by_chain": 0},
            {"colors": {}},
            {"turn": 0, "extra": "anything"},
        ]
        for patch in bad:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                scene.change(self.state, patch)

    def test_no_polymer(self):
        with self.assertRaises(ValueError):
            scene.change(scene.initial([""], False), {"style": "cartoon"})


class TestModel(unittest.TestCase):
    def test_endpoint(self):
        self.assertEqual(
            api.endpoint("https://example.com"),
            "https://example.com/v1/chat/completions",
        )
        self.assertEqual(
            api.endpoint("https://example.com/v1/"),
            "https://example.com/v1/chat/completions",
        )
        for url in [
            "http://example.com/v1",
            "file:///test",
            "https://name@example.com",
            "https://example.com?secret",
            "bad",
        ]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                api.endpoint(url)

    def test_mock(self):
        sent = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                obj = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                sent.append((self.path, obj))
                self.send_response(200)
                self.end_headers()
                response = (
                    json.dumps({"bg": "black", "turn": 30})
                    if len(sent) == 1
                    else '{"script":"test"}'
                )
                self.wfile.write(
                    json.dumps(
                        {"choices": [{"message": {"content": response}}]}
                    ).encode()
                )

        with HTTPServer(("127.0.0.1", 0), Handler) as http:
            t = threading.Thread(target=http.serve_forever, daemon=True)
            t.start()
            try:
                config = (f"http://127.0.0.1:{http.server_port}/v1", "mock", "")
                msg = "改为黑底，右转三十度"
                self.assertEqual(
                    scene.checked(api.request_plan(config, msg), "ABC"),
                    {"bg": "black", "turn": 30},
                )
                with self.assertRaises(ValueError):
                    scene.checked(api.request_plan(config, msg), "ABC")
                self.assertEqual(len(sent), 2)
                for path, obj in sent:
                    self.assertEqual(path, "/v1/chat/completions")
                    self.assertEqual(
                        obj,
                        {
                            "model": "mock",
                            "stream": False,
                            "messages": [
                                {"role": "system", "content": api.SYSTEM},
                                {"role": "user", "content": msg},
                            ],
                        },
                    )
            finally:
                http.shutdown()
                t.join()

    def test_missing_endpoint(self):
        with self.assertRaises(ValueError):
            api.endpoint("")


class TestPortable(unittest.TestCase):
    def test_isolated(self):
        import sys

        for location in sys.path:
            self.assertTrue(Path(location).is_relative_to(desk.ROOT), location)

    def test_local_pdb(self):
        import pymol2

        with tempfile.TemporaryDirectory() as d, pymol2.PyMOL() as engine:
            file = Path(d) / "simple.pdb"
            file.write_text(
                "HETATM    1  C   UNK     1       0.000   0.000   0.000  1.00 20.00           C  \nHETATM    2  O   UNK     1       1.200   0.000   0.000  1.00 20.00           O  \nCONECT    1    2\nEND\n",
                encoding="ascii",
            )
            state = scene.load_structure(engine.cmd, file)
            self.assertEqual(list(state["colors"]), [""])
            self.assertEqual(state["style"], "sticks")
            scene.paint(engine.cmd, state)
            self.assertEqual(engine.cmd.count_atoms('model1 and chain ""'), 2)


SAMPLE = desk.ROOT / "example/8WEC-assembly1.cif"


class TestActions(unittest.TestCase):
    def test_offline(self):
        s = scene.initial("ABC", True)
        s.update(
            ligands=[dict(resn="NAG", chain="G", resi="1", indices=[1], visible=False)],
            model2=True,
        )
        for msg, field, expected in [
            ("隐藏 C 链", "visible", dict(A=True, B=True, C=False)),
            ("只显示 A 链和 B 链", "visible", dict(A=True, B=True, C=False)),
            ("显示所有链", "visible", dict(A=True, B=True, C=True)),
            ("显示金属离子", "show_ions", True),
            ("显示水分子", "show_waters", True),
            ("AlphaFold 着色", "color_mode", "plddt"),
            ("按二级结构着色", "color_mode", "ss"),
            ("卡通加表面", "style", "cartoon_surface"),
            ("半透明表面", "bg", "white"),
            ("标出 A 链 125 位", "style", "cartoon_surface"),
            ("A:120-135 显示棒状并标注", "style", "cartoon_surface"),
            ("清除标注", "highlights", []),
            ("叠合比对", "show_model2", True),
        ]:
            with self.subTest(msg=msg):
                s = scene.change(s, scene.parse(msg, s))
                self.assertEqual(s[field], expected)
        for msg, expect in [
            ("向上转 20 度", ("x", 20)),
            ("向左转 15 度", ("y", -15)),
            ("绕 X 轴旋转 30 度", ("x", 30)),
            ("绕Z轴转-10度", ("z", -10)),
        ]:
            self.assertEqual(
                scene.transition(s, scene.parse(msg, s))[1][0], ("turn", *expect)
            )
        for msg in ("显示配体", "聚焦配体口袋", "显示氢键", "隐藏氢键"):
            s = scene.change(s, scene.parse(msg, s))
        self.assertFalse(s["pocket"]["hbonds"])
        self.assertTrue(s["ligands"][0]["visible"])

    def test_validation(self):
        s = scene.initial("ABC", True)
        for step in [
            {"turn": {"axis": "x;", "angle": 1}},
            {"turn": {"axis": "x", "angle": False}},
            {"pocket": {"radius": 6}},
            {"pocket": {"labels": 0}},
            {"show_waters": 1},
            {"align_models": True},
            {"chain_visibility": {"Z": False}},
            {"surface_alpha": float("nan")},
            {"highlight_residues": {"chain": "A", "resi": "1) or all"}},
            {"zoom_target": "file"},
            {"type": "color_mode", "value": "plddt", "python": "x"},
            {"preset": "other"},
        ]:
            with self.subTest(step=step), self.assertRaises(ValueError):
                scene.change(s, {"actions": [{"bg": "black"}, step], "reply": "ok"})
            self.assertEqual(s["bg"], "white")

    def test_context_http(self):
        sent = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                sent.append(
                    json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                )
                answer = dict(
                    actions=[
                        {"type": "turn", "axis": "x", "angle": 25},
                        {"chain_visibility": {"C": False}},
                    ],
                    reply="完成",
                )
                self.send_response(200)
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {"choices": [{"message": {"content": json.dumps(answer)}}]}
                    ).encode()
                )

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                config = (f"http://127.0.0.1:{server.server_port}", "mock", "")
                s = scene.initial("ABC", True)
                history = []
                for n in range(8):
                    ctx = api.build_scene_context(s)
                    msg = f"更新 {n}"
                    plan = api.request_plan(config, msg, ctx, history)
                    s = scene.change(s, plan)
                    history.append((msg, json.dumps(plan)))
                messages = sent[-1]["messages"]
                self.assertEqual(len(messages), 14)
                self.assertEqual(messages[1]["content"], "更新 1")
                self.assertIn('"visible": false', messages[0]["content"])
                self.assertNotIn("indices", messages[0]["content"])
            finally:
                server.shutdown()
                t.join()

    def test_dpapi(self):
        with (
            tempfile.TemporaryDirectory() as d,
            mock.patch.dict(os.environ, LOCALAPPDATA=d),
        ):
            secret = secrets.token_hex(32)
            config = ("https://example.com/v1", "test", secret)
            api.save_settings(config, True)
            self.assertTrue(
                secret not in api.settings_path().read_text(encoding="utf-8")
            )
            self.assertTrue(api.load_settings() == config)
            self.assertEqual(api.load_state(), (config, True))
            api.save_settings(config, True, enabled=False)
            self.assertEqual(api.load_state(), (config, False))
            api.save_settings(config, False)
            self.assertFalse(api.load_settings()[2])
            self.assertEqual(api.load_state()[1], True)
            api.save_settings(None)
            self.assertFalse(api.settings_path().exists())

    def test_online_sources(self):
        with mock.patch.object(
            structures,
            "get",
            side_effect=[
                HTTPError("", 404, "missing", None, None),
                gzip.compress(b"data"),
                b'{"struct":{"title":"test"}}',
            ],
        ) as get:
            self.assertEqual(structures.fetch("pdb_00008web")[0], b"data")
            self.assertIn("8WEB.cif.gz", get.call_args_list[1].args[0])
        with mock.patch.object(
            structures,
            "get",
            side_effect=[
                b'[{"cifUrl":"https://alphafold.ebi.ac.uk/files/a.cif"}]',
                b"data",
            ],
        ):
            self.assertEqual(structures.fetch("AF-Q94F62-F1")[2], "AlphaFold")
        for bad in (
            "file:///local",
            "http://files.rcsb.org/test",
            "https://example.com/test",
        ):
            with self.assertRaises(ValueError):
                structures.get(bad)
        with self.assertRaises(ValueError):
            structures.bounded(io.BytesIO(b"123"), 2)

    def test_library(self):
        catalog = json.loads(
            (desk.ROOT / "app/plant_structures.json").read_text(encoding="utf-8")
        )
        self.assertEqual([r["id"] for r in catalog[:3]], ["8WEC", "8WEB", "7Y4I"])
        self.assertEqual(len(set(r["id"] for r in catalog)), len(catalog))
        self.assertGreater(len(catalog), 3)


class TestRealScene(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.cmd = self.enterContext(pymol2.PyMOL()).cmd

    def test_compressed(self):
        data = gzip.compress(SAMPLE.read_bytes())
        for ext in [".cif.gz", ".mmcif.gz"]:
            path = self.root / ("中文" + ext)
            path.write_bytes(data)
            s = scene.load_structure(self.cmd, path)
            self.assertEqual(len(s["ligands"]), 23)
            self.assertGreater(len(s["sequence"]["A"]), 500)
            self.cmd.delete("all")
        path = self.root / "test.pml"
        path.write_text("quit", encoding="ascii")
        with self.assertRaises(ValueError):
            scene.load_structure(self.cmd, path)

    def test_ligand(self):
        data = """Ligand
  PlantKit

  2  1  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.2100    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  2  0  0  0  0
M  END
"""
        mol2 = """@<TRIPOS>MOLECULE
Ligand
 2 1 0 0 0
SMALL
NO_CHARGES

@<TRIPOS>ATOM
1 C1 0.0 0.0 0.0 C.2 1 LIG 0.0
2 O1 1.2 0.0 0.0 O.2 1 LIG 0.0
@<TRIPOS>BOND
1 1 2 2
"""
        for ext, content in [
            (".mol", data),
            (".sdf", data + "$$$$\n"),
            (".mol2", mol2),
        ]:
            path = self.root / ("lig" + ext)
            path.write_text(content, encoding="ascii")
            s = scene.load_structure(self.cmd, path)
            scene.paint(self.cmd, s)
            self.assertEqual(self.cmd.count_atoms("rep sticks"), 2)
            self.cmd.delete("all")

    def test_components(self):
        c = self.cmd
        path = self.root / "ions.pdb.gz"
        path.write_bytes(
            gzip.compress(
                b"ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \nHETATM    2 ZN    ZN A 201       3.900   0.000   0.000  1.00 20.00          ZN  \nHETATM    3  O   HOH A 301       2.000   0.000   0.000  1.00 20.00           O  \nEND\n"
            )
        )
        s = scene.load_structure(c, path)
        self.assertEqual((s["ions"], s["waters"]), (1, 1))
        scene.paint(c, s)
        self.assertEqual(c.count_atoms("solvent and visible"), 0)
        scene.paint(c, scene.change(s, dict(show_ions=True, show_waters=True)))
        self.assertEqual(c.count_atoms("rep spheres"), 2)

    def test_plddt(self):
        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        s = scene.change(s, {"preset": "plddt"})
        scene.paint(c, s)
        for selection, hex_value in scene.PLDDT:
            colors = set()
            c.iterate(
                "polymer and " + selection,
                "colors.add(color)",
                space={"colors": colors},
            )
            self.assertEqual(colors, {0x40000000 + int(hex_value, 16)})
        scene.paint(c, scene.change(s, {"color_mode": "ss"}))
        self.assertGreater(c.count_atoms("ss S and rep cartoon"), 0)

    def test_pocket(self):
        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        s = scene.change(s, {"preset": "pocket"})
        scene.paint(c, s)
        self.assertIn("hbonds", c.get_names())
        self.assertGreater(c.count_atoms("polymer and rep sticks"), 0)
        self.assertGreater(c.count_atoms("polymer and rep labels"), 0)
        self.assertGreater(c.count_atoms("organic and rep sticks"), 0)
        s = scene.change(
            s, {"highlight_residues": {"chain": "A", "resi": "125,148", "label": True}}
        )
        scene.paint(c, s)
        self.assertEqual(c.count_atoms("chain A and resi 125+148 and rep labels"), 2)
        self.assertGreater(c.count_atoms("chain A and rep cartoon"), 100)
        scene.paint(
            c, scene.change(s, {"clear_highlights": True, "clear_pocket": True})
        )
        self.assertNotIn("hbonds", c.get_names())
        self.assertEqual(c.count_atoms("rep labels"), 0)

    def test_external_session(self):
        c = self.cmd
        scene.load_structure(c, SAMPLE, "original")
        c.bg_color("black")
        c.show("sticks", "organic")
        c.hide("everything", "polymer and chain C")
        c.turn("y", 30)
        view = c.get_view()
        path = self.root / "other.pse"
        c.save(str(path))
        c.reinitialize()
        s = scene.load_structure(c, path, trusted=True)
        self.assertEqual(s["bg"], "black")
        self.assertFalse(s["visible"]["C"])
        self.assertTrue(all(g["visible"] for g in s["ligands"]))
        self.assertIn("model1", s["objects"])
        for a, b in zip(view, c.get_view()):
            self.assertAlmostEqual(a, b, places=3)

    def test_session_and_replay(self):
        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        # A small real fragment keeps the double ray-trace test quick.
        sel = scene.ligand_sel(s["ligands"][0])
        c.save(
            str(self.root / "source1.pdb"),
            f"{sel} or (byres (polymer within 9 of {sel}))",
        )
        c.delete("all")
        s = scene.load_structure(c, self.root / "source1.pdb")
        c.save(str(self.root / "source2.pdb"), "polymer")
        scene.load_structure(c, self.root / "source2.pdb", "model2")
        s.update(model2=True, ext2=".pdb")
        s, views = scene.transition(
            s,
            {
                "actions": [
                    {"align_models": True},
                    {"preset": "surface"},
                    {"pocket": {}},
                    {"color_mode": "plddt"},
                ]
            },
        )
        scene.paint(c, s)
        scene.run_views(c, s, views)
        self.assertLess(s["alignment"]["rmsd"], 0.01)
        self.assertGreater(s["alignment"]["atoms"], 20)
        view = c.get_view()
        with pymol2.PyMOL() as engine:
            scene.save_project(engine.cmd, self.root, s, view, 900, 560, ".pdb")
        with pymol2.PyMOL() as engine:
            with self.assertRaises(ValueError):
                scene.load_structure(engine.cmd, self.root / "figure.pse")
            restored = scene.load_structure(
                engine.cmd, self.root / "figure.pse", trusted=True
            )
            self.assertTrue(restored["session"] and restored["model2"])
            self.assertEqual(restored["style"], "cartoon_surface")
            self.assertEqual(len(restored["ligands"]), 1)
            self.assertEqual(restored["color_mode"], "plddt")
            self.assertTrue(restored["pocket"]["hbonds"])
            scene.paint(engine.cmd, scene.change(restored, {"style": "cartoon"}))
            self.assertIn("hbonds", engine.cmd.get_names())
        with chdir(self.root), pymol2.PyMOL() as engine:
            # Only the trusted PML generated above, never arbitrary input.
            replay = engine.cmd
            replay.load("figure.pml")
            self.assertTrue(Path("replay.pse").exists() and Path("replay.png").exists())
            self.assertIn("hbonds", replay.get_names())
            self.assertIn("model2", replay.get_names())
            self.assertGreater(replay.count_atoms("model1 and rep surface"), 0)
            self.assertGreater(replay.count_atoms("model1 and rep labels"), 0)
            self.assertAlmostEqual(
                replay.get_setting_float("transparency", "model1"), 0.58, places=4
            )
            for a, b in zip(view, replay.get_view()):
                self.assertAlmostEqual(a, b, places=3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
