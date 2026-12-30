import os
import json
import tempfile
import threading
import unittest
import zipfile
from urllib.parse import parse_qs, urlsplit
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

_profile = tempfile.TemporaryDirectory(prefix="desk-test-")
os.environ["LOCALAPPDATA"] = _profile.name

import desk

desk.environment()
import assistant_api as api
import scene
import agent
from unittest import mock
import gzip
import io
from contextlib import chdir
import pymol2
import structures
import secrets
from urllib.error import HTTPError


def gene_record():
    return {
        "primaryAccession": "Q94F62",
        "uniProtkbId": "BAK1_ARATH",
        "entryType": "UniProtKB reviewed (Swiss-Prot)",
        "sequence": {"length": 615},
        "organism": {"scientificName": "Arabidopsis thaliana"},
        "genes": [
            {
                "geneName": {"value": "BAK1"},
                "synonyms": [{"value": "SERK3"}],
                "orderedLocusNames": [{"value": "At4g33430"}],
            }
        ],
        "proteinDescription": {
            "recommendedName": {"fullName": {"value": "Receptor kinase"}}
        },
        "comments": [{"commentType": "FUNCTION", "texts": [{"value": "Coreceptor."}]}],
        "uniProtKBCrossReferences": [
            {
                "database": "PDB",
                "id": code,
                "properties": [
                    {"key": "Method", "value": "X-ray"},
                    {"key": "Resolution", "value": resolution},
                    {"key": "Chains", "value": chains},
                ],
            }
            for code, resolution, chains in (
                ("8WEC", "3.10 A", "B/E=1-220"),
                ("3UIM", "2.20 A", "A=258-583"),
            )
        ],
    }


class TestStructures(unittest.TestCase):
    def test_direct_targets(self):
        parse = structures.parse_direct_target
        for code in (
            "8wec",
            "pdb_00008wec",
            "https://www.rcsb.org/structure/8WEC",
            "https://www.rcsb.org/3d-view/8WEC?assembly=1",
            "https://files.rcsb.org/download/8WEC-assembly1.cif.gz",
        ):
            self.assertEqual(parse(code), ("pdb", "8WEC"))
        for code in (
            "AF-Q94F62-F1",
            "https://alphafold.ebi.ac.uk/entry/Q94F62",
            "https://alphafold.ebi.ac.uk/entry/AF-Q94F62-F1",
        ):
            self.assertEqual(parse(code), ("alphafold", "Q94F62"))
        for code in ("q94f62", "https://www.uniprot.org/uniprotkb/Q94F62/entry"):
            self.assertEqual(parse(code), ("uniprot", "Q94F62"))
        for text in (
            "AT4G33430",
            "BAK1",
            "https://www.rcsb.org.example/structure/8WEC",
            "http://www.rcsb.org/structure/8WEC",
            "https://www.rcsb.org/structure/Q94F62",
        ):
            self.assertIsNone(parse(text))

    def test_gene_search(self):
        exact = gene_record()
        partial = dict(
            exact, primaryAccession="Q9LSI9", genes=[{"geneName": {"value": "BIR2"}}]
        )
        unreviewed = dict(
            exact, primaryAccession="F4JIX9", entryType="UniProtKB unreviewed (TrEMBL)"
        )
        other = dict(exact, primaryAccession="B8BB68", uniProtKBCrossReferences=[])
        response = json.dumps({"results": [partial, unreviewed, other, exact]}).encode()
        with mock.patch.object(structures, "get", return_value=response) as get:
            for query in ("BAK1", "serk3", "AT4G33430"):
                hit = structures.search_genes(query)[0]
                self.assertEqual(hit["accession"], "Q94F62")
                url = urlsplit(get.call_args.args[0])
                self.assertEqual(url.netloc, "rest.uniprot.org")
                args = parse_qs(url.query)
                self.assertEqual(
                    args["query"],
                    [
                        f'((gene:"{query}") OR (protein_name:"{query}")) AND taxonomy_id:33090'
                    ],
                )
                self.assertEqual(args["size"], ["12"])
                self.assertIn("xref_pdb", args["fields"][0])
        self.assertEqual(hit["loci"], ["AT4G33430"])
        self.assertEqual(hit["genes"], ["BAK1", "SERK3"])
        self.assertEqual(hit["function_summary"], "Coreceptor.")
        self.assertEqual(hit["length"], 615)
        self.assertEqual(
            hit["pdbs"][0],
            dict(
                id="3UIM",
                resolution="2.20 A",
                resolution_value=2.2,
                method="X-ray",
                chains="A=258-583",
            ),
        )

    def test_query_safety(self):
        with mock.patch.object(
            structures, "get", return_value=b'{"results":[]}'
        ) as get:

            def query(text, taxon=""):
                structures.search_genes(text, taxon)
                return parse_qs(urlsplit(get.call_args.args[0]).query)["query"][0]

            self.assertEqual(query("Q94F62"), "accession:Q94F62")
            self.assertIn('gene:"LOC_Os01g52050"', query("LOC_Os01g52050", "4530"))
            self.assertIn(
                'protein_name:"brassinosteroid insensitive 1"',
                query("brassinosteroid insensitive 1"),
            )
            self.assertIn('gene:"Glyma.01G123400"', query("Glyma.01G123400"))
            unsafe = query('BAK1") OR (*:* \\ AND taxonomy_id:9606', "3702")
            self.assertEqual(unsafe.count('"'), 4)
            self.assertEqual(unsafe.count("taxonomy_id:"), 1)
            self.assertNotIn("\\", unsafe)
            with self.assertRaises(ValueError):
                query("BAK1", "33090 OR *")
            with self.assertRaises(ValueError):
                query("https://example.com/search")

    def test_search_commands(self):
        for message, target in [
            ("搜基因 BAK1", ("BAK1", "33090")),
            ("搜索水稻 OsBRI1", ("OsBRI1", "4530")),
            ("查找拟南芥 AT4G33430 的结构", ("AT4G33430", "3702")),
            ("在线获取 8WEB", ("8WEB", "33090")),
            ("按链上色", None),
        ]:
            self.assertEqual(structures.search_command(message), target)

    def test_prediction_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "模型.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("fold/model_1.cif", b"other")
                z.writestr("fold/model_0.cif", b"best")
                z.writestr(
                    "fold/summary_confidences_0.json",
                    '{"iptm":0.9,"ptm":0.8,"ranking_score":0.88}',
                )
                z.writestr(
                    "fold/full_data_0.json",
                    '{"pae":[[0,1],[2,0]],"token_chain_ids":["A","B"],"token_res_ids":[1,1]}',
                )
            meta = {}
            self.assertEqual(structures.read_local(path, meta), (b"best", ".cif"))
            self.assertEqual(meta["pae"].tolist(), [[0, 1], [2, 0]])
            self.assertEqual(meta["tokens"], [("A", "1"), ("B", "1")])
            self.assertEqual(
                meta["scores"], dict(iptm=0.9, ptm=0.8, ranking_score=0.88)
            )
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("other_rank_002.pdb", b"other")
                z.writestr("best_rank_001_model_2.pdb", b"best")
                z.writestr("result_pae.json", '[{"predicted_aligned_error":[[1]]}]')
            self.assertEqual(structures.read_local(path, meta), (b"best", ".pdb"))
            self.assertEqual(meta["pae"].tolist(), [[1]])

    def test_prediction_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "模型.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("script.pml", "quit")
            with self.assertRaisesRegex(ValueError, "未找到预测结构"):
                structures.read_local(path)
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("model_0.cif", b"ok")
                z.writestr("unused", b"0" * 10000)
            with (
                mock.patch.object(structures, "CAP", 1024),
                self.assertRaisesRegex(ValueError, "解压总量"),
            ):
                structures.read_local(path)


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
                                {"role": "system", "content": api.LEGACY_SYSTEM},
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

    def test_download_progress_and_cancel(self):
        body = b"abc" * 50000
        stream = io.BytesIO(body)
        stream.headers = {"Content-Length": str(len(body))}
        updates = []
        with mock.patch.object(structures, "build_opener") as opener:
            opener.return_value.open.return_value = stream
            data = structures.get(
                "https://files.rcsb.org/download/8WEB.cif.gz",
                progress=lambda *args: updates.append(args),
            )
        self.assertEqual(data, body)
        self.assertEqual([n for n, _, _ in updates], [0, 65536, 131072, len(body)])
        self.assertTrue(
            all(t == len(body) and "8WEB" in stage for _, t, stage in updates[1:])
        )
        stop = threading.Event()
        stream = io.BytesIO(body)

        def cancel(received, total, stage):
            self.assertEqual((received, total), (65536, 0))
            stop.set()

        with self.assertRaisesRegex(InterruptedError, "已取消下载"):
            structures.bounded(stream, progress=cancel, stop=stop)
        self.assertEqual(stream.tell(), 65536)
        with self.assertRaises(InterruptedError):
            structures.fetch_pdb_titles(["8WEB"], stop=stop)
        short = io.BytesIO(b"a")
        short.headers = {"Content-Length": "2"}
        with self.assertRaisesRegex(ValueError, "下载不完整"):
            structures.bounded(short)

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


def density_data():
    import struct
    import numpy as np

    header = bytearray(1024)
    struct.pack_into(
        "<10i6f3i",
        header,
        0,
        24,
        24,
        24,
        2,
        0,
        0,
        0,
        24,
        24,
        24,
        24,
        24,
        24,
        90,
        90,
        90,
        1,
        2,
        3,
    )
    xyz = np.indices((24, 24, 24)) - 12
    values = np.exp(-np.sum(xyz**2, axis=0) / 20).astype("<f4")
    struct.pack_into(
        "<3fii", header, 76, values.min(), values.max(), values.mean(), 1, 0
    )
    struct.pack_into("<4s4sf", header, 208, b"MAP ", b"DA", values.std())
    return bytes(header) + values.tobytes()


class TestRealScene(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.cmd = self.enterContext(pymol2.PyMOL()).cmd

    def test_publication_styles(self):
        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        s = scene.change(
            s, scene.parse("球棍，显示配体，顶刊黑边插画，立体管状螺旋", s)
        )
        scene.paint(c, s)
        self.assertEqual(s["style"], "ball_and_stick")
        self.assertEqual(c.get_setting_int("stick_ball", "model1"), 1)
        self.assertEqual(c.get_setting_int("valence", "model1"), 1)
        self.assertAlmostEqual(
            c.get_setting_float("stick_radius", "model1"), 0.14, places=4
        )
        self.assertTrue(c.count_atoms("organic and rep sticks"))
        self.assertEqual(c.get_setting_int("cartoon_side_chain_helper"), 1)
        self.assertEqual(c.get_setting_int("cartoon_fancy_helices"), 1)
        for text, mode in scene.RENDERS.items():
            s = scene.change(s, scene.parse(text, s))
            scene.paint(c, s)
            self.assertEqual(c.get_setting_int("ray_trace_mode"), mode)
            self.assertIn(
                f"set ray_trace_mode, {mode}",
                scene.script(s, c.get_view(), ".cif", 900, 600),
            )
        for patch in (
            {"ray_trace_mode": True},
            {"ray_trace_mode": 4},
            {"show_disulfides": "yes"},
            {"electrostatic": "quit"},
        ):
            with self.assertRaises(ValueError):
                scene.change(s, patch)

    def test_motifs(self):
        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        s = scene.change(s, scene.parse("N→C 彩虹渐变，显示二硫键", s))
        scene.paint(c, s)
        self.assertEqual(s["disulfides"], 3)
        self.assertEqual(
            c.count_atoms(scene.BRIDGES + " and name SG and rep sticks"), 6
        )
        colors = []
        c.iterate("chain A and name CA", "add(color)", space={"add": colors.append})
        self.assertGreater(len(set(colors)), 50)
        self.assertGreater(c.get_color_tuple(colors[0])[2], 0.8)
        self.assertGreater(c.get_color_tuple(colors[-1])[0], 0.8)
        s = scene.change(s, scene.parse("柔性胖瘦管，隐藏二硫键", s))
        scene.paint(c, s)
        self.assertEqual(s["style"], "putty")
        self.assertTrue(c.count_atoms("rep cartoon"))
        self.assertFalse(c.count_atoms(scene.BRIDGES + " and rep sticks"))

    def test_density_mesh(self):
        import tools3d

        c = self.cmd
        c.pseudoatom("model1", pos=[9, 9, 9])
        for ext in structures.MAPS:
            path = self.root / ("map" + ext + ".gz")
            path.write_bytes(gzip.compress(density_data()))
            settings = tools3d.load_map(c, *structures.read_local(path))
            tools3d.mesh(c, settings)
            self.assertEqual(c.get_type("density_mesh"), "object:mesh")
            self.assertAlmostEqual(c.get_extent("density_mesh")[0][0], 7, places=2)
            c.select("sele", "model1")
            c.enable("sele")
            tools3d.mesh(c, dict(settings, local=True, sigma=2.5))
        c.delete("model1")
        tools3d.mesh(c, settings)
        self.assertIn("density_mesh", c.get_names())

    def test_exports(self):
        import exports, struct

        c = self.cmd
        s = scene.load_structure(c, SAMPLE)
        scene.paint(c, s)
        c.hide("everything")
        c.show("sticks", "chain B and resi 63")
        for ext in (".fasta", ".pdb", ".cif", ".obj", ".stl", ".pse"):
            path = self.root / ("导出" + ext)
            exports.save(c, s, path)
            self.assertGreater(path.stat().st_size, 100)
        self.assertIn(">", (self.root / "导出.fasta").read_text(encoding="utf8"))
        self.assertIn("\nf ", (self.root / "导出.obj").read_text(encoding="ascii"))
        data = (self.root / "导出.stl").read_bytes()
        self.assertEqual(len(data), 84 + 50 * struct.unpack_from("<I", data, 80)[0])

    def test_pae(self):
        import pae

        metadata = b'[{"cifUrl":"https://alphafold.ebi.ac.uk/a","paeDocUrl":"https://alphafold.ebi.ac.uk/b"}]'
        with mock.patch.object(
            structures,
            "get",
            side_effect=[metadata, b'[{"predicted_aligned_error":[[0,30],[3,0]]}]'],
        ):
            matrix = structures.fetch_pae("Q94F62")
        image = pae.heatmap(matrix)
        self.assertEqual(image.pixelColor(0, 0).name(), "#0d6c45")
        self.assertEqual(image.pixelColor(1, 0).name(), "#f4f7f5")
        rounded = (
            b'[{"predicted_aligned_error":[[32]],"max_predicted_aligned_error":31.75}]'
        )
        with mock.patch.object(structures, "get", side_effect=[metadata, rounded]):
            self.assertEqual(structures.fetch_pae("Q94F62")[0, 0], 31.75)
        for rows in ([[0, 1]], [[32]], [[float("nan")]]):
            data = json.dumps([{"predicted_aligned_error": rows}]).encode()
            with (
                mock.patch.object(structures, "get", side_effect=[metadata, data]),
                self.assertRaises(ValueError),
            ):
                structures.fetch_pae("Q94F62")
        with (
            mock.patch.object(
                structures,
                "prediction",
                return_value={"paeDocUrl": "https://example.org/x"},
            ),
            self.assertRaises(ValueError),
        ):
            structures.fetch_pae("Q94F62")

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
                    {
                        "preset": "surface",
                        "ray_trace_mode": 1,
                        "cartoon_fancy_helices": True,
                    },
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
            self.assertEqual(restored["ray_trace_mode"], 1)
            self.assertTrue(restored["cartoon_fancy_helices"])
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


class AgentServer:
    """Loopback Chat Completions fixture. Split function arguments across SSE events."""

    def __init__(self, *steps):
        self.requests = []
        self.steps = steps
        self.gate = threading.Event()

    def __enter__(self):
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                obj = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                fixture.requests.append(obj)
                step = fixture.steps[len(fixture.requests) - 1]
                if step == 400:
                    self.send_error(400)
                    return
                if isinstance(step, dict):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(
                        json.dumps(
                            dict(choices=[dict(message=dict(content=json.dumps(step)))])
                        ).encode()
                    )
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()

                def emit(**delta):
                    data = json.dumps(
                        dict(choices=[dict(delta=delta)]), ensure_ascii=False
                    )
                    self.wfile.write(f"data: {data}\n\n".encode())
                    self.wfile.flush()

                if isinstance(step, str):
                    if step == "wait":
                        fixture.gate.wait(10)
                    for i in range(0, len(step), 6):
                        emit(content=step[i : i + 6])
                else:
                    calls = []
                    for i, (name, args) in enumerate(step):
                        raw = json.dumps(args)
                        calls.append(
                            dict(
                                index=i,
                                id=f"call_{len(fixture.requests)}_{i}",
                                type="function",
                                function=dict(name=name, arguments=raw[:2]),
                            )
                        )
                    emit(tool_calls=calls)
                    for i, (_, args) in enumerate(step):
                        emit(
                            tool_calls=[
                                dict(
                                    index=i,
                                    function=dict(arguments=json.dumps(args)[2:]),
                                )
                            ]
                        )
                self.wfile.write(b"data: [DONE]\n\n")

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.config = (f"http://127.0.0.1:{self.server.server_port}", "mock", "")
        self.worker = threading.Thread(
            target=self.server.serve_forever, args=(0.05,), daemon=True
        )
        self.worker.start()
        return self

    def __exit__(self, *_):
        self.gate.set()
        self.server.shutdown()
        self.worker.join()
        self.server.server_close()


class TestBioCodex(unittest.TestCase):
    def setUp(self):
        profile = tempfile.TemporaryDirectory()
        self.addCleanup(profile.cleanup)
        patch = mock.patch.dict(os.environ, LOCALAPPDATA=profile.name)
        patch.start()
        self.addCleanup(patch.stop)

    def test_legacy_engine_and_switch(self):
        import base64

        config = ("https://example.org", "gpt-6.2-sol", "fixture")
        obj = dict(
            endpoint=config[0],
            model=config[1],
            enabled=True,
            protected=base64.b64encode(api.crypt(config[2].encode())).decode(),
        )
        api.write_settings(obj)
        self.assertEqual(api.engine_settings(), ("api", ""))
        self.assertEqual(api.load_state(), (config, True))
        for mode in ("codex", "offline", "api"):
            api.select_engine(mode, "example", False)
            self.assertEqual(api.preferences()["protected"], obj["protected"])
            self.assertEqual(api.engine_settings(), (mode, "example"))
            self.assertEqual(api.load_state(), (config, mode == "api"))
            self.assertFalse(api.vision_enabled())

    def test_tool_rounds(self):
        config = ("https://example.org", "mock", "")
        self.assertEqual(api.tool_rounds(), 16)
        for value, expected in [(2, 6), (21, 21), (99, 30), ("bad", 16)]:
            api.save_settings(config, max_rounds=value)
            api.select_engine("offline", "", True)
            api.save_settings(config)
            self.assertEqual(api.preferences()["max_rounds"], expected)
            self.assertEqual(api.tool_rounds(), expected)
        api.select_engine("codex", "", False, max_rounds=12)
        api.save_settings(None)
        self.assertEqual(api.tool_rounds(), 12)

    def test_preference_storage(self):
        config = ("https://example.org", "mock", "")
        api.save_settings(config, bio_prefs="色盲友好" * 100)
        self.assertEqual(len(api.drawing_preferences()), 300)
        api.select_engine("offline", "", False)
        api.save_settings(config)
        self.assertEqual(api.drawing_preferences(), ("色盲友好" * 100)[:300])
        api.save_settings(None, bio_prefs="白底")
        self.assertIsNone(api.load_settings())
        self.assertEqual(api.drawing_preferences(), "白底")

    def test_recent_conversation_limits(self):
        import conversations as history

        history.path().parent.mkdir(parents=True, exist_ok=True)
        history.path().write_text("bad data", encoding="utf8")
        self.assertEqual(history.load(), [])
        for i in range(31):
            session = history.new("8WEC", str(i) * 80)
            session["turns"].append(history.clean_turn(dict(user=str(i), payload="unused")))
            history.save(session)
        saved = history.load()
        self.assertEqual(len(saved), 30)
        self.assertEqual(len(saved[0]["title"]), 60)
        self.assertEqual(saved[-1]["turns"][0]["user"], "1")
        self.assertNotIn("unused", history.path().read_text(encoding="utf8"))

    def test_skill_bundle(self):
        import bio_skills as bio, codex_engine as ce

        root = ce.workspace()
        self.assertTrue((root / "AGENTS.md").is_file())
        self.assertEqual(
            list(bio.SKILLS),
            ["/顶刊插画", "/结合面", "/结构域分色", "/搜基因比对",
             "/置信度诊断", "/点突变", "/多视角组图", "/结构解读"],
        )
        for cmd, (name, _, workflow) in bio.SKILLS.items():
            path = root / ".agents" / "skills" / name / "SKILL.md"
            self.assertIn(workflow, path.read_text(encoding="utf8"))
            self.assertIn(workflow, bio.expand(cmd + " 示例"))
        self.assertEqual(bio.expand("普通提问"), "普通提问")

    def test_attachments(self):
        import bio_skills as bio

        path = Path(os.environ["LOCALAPPDATA"]) / "示例.pdb"
        path.write_text("HEADER example\nATOM   456\n", encoding="utf8")
        question = bio.expand("/结合面", bio.attachment(path))
        self.assertIn("example", question)
        self.assertNotIn("ATOM", question)
        self.assertNotIn(str(path.parent), question)
        path = path.with_suffix(".fasta")
        path.write_text(">x\n" + "Q" * 10000, encoding="utf8")
        self.assertIn("截断", bio.attachment(path)[1])
        self.assertIn("仅引用", bio.attachment(path.with_suffix(".pdf"))[1])
        self.assertRaises(ValueError, bio.attachment, path.with_suffix(".exe"))

    def test_cli_flags_and_events(self):
        import codex_engine as ce

        with mock.patch.object(ce, "detect", return_value="codex.cmd"):
            args = ce.command(ce.workspace(), "gpt-6.3-astra")
            for flag in (
                "--ignore-user-config",
                "--ignore-rules",
                "--no-read-memories",
                "--skip-git-repo-check",
                "--no-subagents",
                "--json",
                "read-only",
                "-m",
            ):
                self.assertIn(flag, args)
            self.assertEqual(args[-1], "-")
            self.assertRaises(ValueError, ce.command, ce.workspace(), "invalid&model")
        self.assertEqual(
            ce.parse_event(dict(type="session.started", session_id="123")),
            ("thread", "123"),
        )
        event = dict(
            type="item.completed",
            item=dict(
                type="mcp_tool_call",
                tool="analyze_interface",
                result=dict(
                    content=[
                        dict(
                            text=json.dumps(
                                dict(
                                    target_a="C",
                                    target_b="A,B",
                                    residue_counts=[1, 2],
                                    polar_count=3,
                                )
                            )
                        )
                    ]
                ),
            ),
        )
        self.assertIn("C ↔ A,B", ce.parse_event(event)[1])
        self.assertEqual(
            ce.parse_event(
                dict(type="item.completed", item=dict(type="reasoning", text="摘要"))
            ),
            ("progress", "摘要"),
        )

    def test_cli_process_and_cancellation(self):
        import codex_engine as ce, sys
        from types import SimpleNamespace

        root = ce.workspace()
        script = root / "mock.py"
        script.write_text(
            """import sys,json,time,os
text=sys.stdin.buffer.read().decode()
assert '资料标记' in text and '资料标记' not in str(sys.argv)
assert '绘图偏好' in text and '三字母编号' in text and '三字母编号' not in str(sys.argv)
assert 'PLANTKIT_MCP_SESSION' in os.environ
print(json.dumps(dict(type="thread.started",thread_id="test")),flush=True)
if '阻塞测试' in text: time.sleep(20)
print(json.dumps(dict(type="item.completed",item=dict(type="agent_message",text="已回答"))))
""",
            encoding="utf8",
        )
        req = SimpleNamespace(
            context={},
            history=[],
            message="资料标记",
            bio_prefs="三字母编号",
            vision=False,
            connection={},
            stop=threading.Event(),
            codex_model="",
            token_delta=mock.Mock(),
        )
        with mock.patch.object(
            ce,
            "command",
            return_value=[sys.executable, "-I", "-B", "-X", "utf8", str(script)],
        ):
            self.assertEqual(ce.run(req), "已回答")
            self.assertEqual(req.thread_id, "test")
            req.token_delta.emit.assert_called_once_with("已回答")
            req.message += "阻塞测试"
            timer = threading.Timer(0.6, req.stop.set)
            timer.start()
            self.addCleanup(timer.cancel)
            self.assertRaises(InterruptedError, ce.run, req)

    def test_bridge_lifetime_and_authentication(self):
        import mcp_server as m
        import http.client

        with m.Bridge(lambda _: self.fail("unauthorized tool")) as b:
            try:
                info = json.loads(b.path.read_bytes())
                self.assertEqual(info["pid"], os.getpid())
                self.assertEqual(len(info["token"]), 64)
                self.assertNotIn(info["token"], json.dumps(m.config()))
                c = http.client.HTTPConnection("127.0.0.1", info["port"], timeout=2)
                c.request("POST", "/call", b"{}", {"Authorization": "Bearer bad"})
                self.assertEqual(c.getresponse().status, 403)
                c.close()
            finally:
                b.close()
        self.assertFalse(b.path.exists())


class TestWorkbench(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import studio
        from PySide6.QtTest import QTest

        cls.app = studio.create_app()
        cls.config = ("https://example.com", "mock", "")
        api.save_settings(cls.config, enabled=True)
        cls.window = studio.Studio()
        cls.window.setWindowOpacity(0)
        cls.window.setAttribute(studio.Qt.WidgetAttribute.WA_ShowWithoutActivating)
        cls.window.show()
        QTest.qWait(900)
        cls.cmd = cls.window.cmd

    @classmethod
    def tearDownClass(cls):
        cls.window.close()
        cls.app.quit()

    def setUp(self):
        self.window.open_file(SAMPLE)
        self.assertTrue(self.window.state)

    def wait_agent(self, condition):
        from PySide6.QtTest import QTest

        for _ in range(600):
            QTest.qWait(20)
            if condition():
                return
        self.fail(self.window.feed.toPlainText())

    def ask_agent(self, server, prompt="绘制 C 链小肽与 A、B 链的结合界面"):
        w = self.window
        w.config = server.config
        self.addCleanup(setattr, w, "config", self.config)
        w.prompt.setPlainText(prompt)
        w.submit()
        self.assertEqual(w.run_btn.text(), "停止")

    def test_mcp_stdio_live(self):
        import mcp_server as m, subprocess
        from concurrent.futures import ThreadPoolExecutor

        w = self.window
        calls = [
            ("initialize", {}),
            ("notifications/initialized", {}),
            ("ping", {}),
            ("tools/list", {}),
            ("tools/call", dict(name="inspect_structure_summary")),
            (
                "tools/call",
                dict(
                    name="analyze_interface",
                    arguments=dict(target_a="C", target_b="A,B"),
                ),
            ),
            (
                "tools/call",
                dict(
                    name="inspect_and_adjust_view",
                    arguments=dict(turn_y=5, capture_image=True),
                ),
            ),
            ("tools/call", dict(name="not_a_tool")),
        ]
        requests = []
        for i, (method, params) in enumerate(calls):
            req = dict(jsonrpc="2.0", method=method, params=params)
            if not method.startswith("notifications/"):
                req["id"] = i
            requests.append(json.dumps(req) + "\n")
        cfg = m.config()["mcpServers"]["pymol"]
        env = os.environ.copy()
        env.pop(m.ENV_KEY, None)
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(
                subprocess.run,
                [cfg["command"], *cfg["args"]],
                input="".join(requests).encode(),
                capture_output=True,
                env=env,
                timeout=15,
                check=True,
            )
            self.wait_agent(result.done)
            replies = [json.loads(line) for line in result.result().stdout.splitlines()]
        self.assertEqual([r["id"] for r in replies], [0, 2, 3, 4, 5, 6, 7])
        items = {r["id"]: r["result"] for r in replies}
        self.assertEqual(items[0]["protocolVersion"], "2024-11-05")
        self.assertEqual(items[0]["serverInfo"]["version"], "0.7.2")
        self.assertEqual(items[2], {})
        self.assertEqual(
            {t["name"]: t["inputSchema"] for t in items[3]["tools"]}, agent.SCHEMAS
        )
        self.assertEqual(len(items[3]["tools"]), 13)
        for name in ("style_region", "align_structures", "analyze_confidence_or_bfactor",
                     "manage_view_and_export"):
            self.assertIn(name, agent.SCHEMAS)
        self.assertFalse(agent.SCHEMAS["style_region"]["properties"]["regions"]["items"]["additionalProperties"])
        data = lambda i: json.loads(items[i]["content"][0]["text"])
        self.assertEqual([c["id"] for c in data(4)["chains"]], list("ABC"))
        self.assertGreater(data(5)["polar_count"], 0)
        self.assertTrue(data(6)["captured"])
        image = items[6]["content"][1]
        self.assertEqual(image["mimeType"], "image/png")
        self.assertTrue(image["data"].startswith("iVBOR"))
        self.assertTrue(items[7]["isError"])
        self.assertEqual(len(w.history), 1)
        self.assertEqual(len(w.session["turns"]), 3)
        self.assertIn("视觉审图", w.session["turns"][-1]["steps"][0]["text"])
        w.undo()

    def test_engine_selector(self):
        import codex_engine
        from studio import W

        w = self.window
        w.begin_turn("设置前的会话")
        w.record_turn("保留回答")
        w.prompt.setPlainText("/结构解读")
        body = w.feed.toPlainText()
        self.addCleanup(setattr, w, "bio_prefs", "")
        self.addCleanup(setattr, w, "max_rounds", 16)
        self.addCleanup(api.save_settings, self.config, bio_prefs="", max_rounds=16)

        def select(dialog):
            self.assertEqual(dialog.windowTitle(), "Codex 生物助手设置")
            self.assertEqual(dialog.key.echoMode(), W.QLineEdit.Password)
            if target == "codex":
                self.assertEqual(dialog.max_rounds.value(), 16)
                self.assertEqual(dialog.max_rounds.minimum(), 6)
                self.assertEqual(dialog.max_rounds.maximum(), 30)
                self.assertEqual(dialog.max_rounds.suffix(), " 步")
                dialog.max_rounds.setValue(23)
                dialog.bio_prefs.setPlainText("蓝" * 301)
                self.assertEqual(len(dialog.bio_prefs.toPlainText()), 300)
                dialog.bio_prefs.setPlainText("蓝橙配色")
            self.assertEqual(dialog.bio_prefs.toPlainText(), "蓝橙配色")
            selector = next(
                combo
                for combo in dialog.findChildren(W.QComboBox)
                if combo.findData(target) >= 0
            )
            selector.setCurrentIndex(selector.findData(target))
            next(
                b for b in dialog.findChildren(W.QPushButton) if b.text() == "应用"
            ).click()
            return dialog.result()

        with (
            mock.patch.object(W.QDialog, "exec", select),
            mock.patch.object(codex_engine, "detect", return_value="codex.cmd"),
        ):
            for target in ("codex", "offline", "api"):
                w.settings()
                self.assertEqual(w.engine, target)
                self.assertEqual(api.tool_rounds(), 23)
                self.assertEqual(w.max_rounds, 23)
                self.assertEqual(api.engine_settings()[0], target)
                self.assertEqual(w.feed.toPlainText(), body)
                self.assertEqual(w.chat, [("设置前的会话", "保留回答")])
                self.assertEqual(api.drawing_preferences(), "蓝橙配色")
                self.assertEqual(w.bio_prefs, "蓝橙配色")
                self.assertEqual(api.load_settings(), self.config)
                self.assertEqual(w.prompt.toPlainText(), "/结构解读")
        self.assertEqual(w.config, self.config)
        w.clear_chat()

    def test_bio_layout(self):
        from studio import Qt, C

        w = self.window
        self.assertEqual(w.splitter.count(), 2)
        self.assertEqual(w.splitter.handleWidth(), 8)
        self.assertTrue(w.splitter.widget(1).isAncestorOf(w.feed))
        self.assertFalse(hasattr(w, "mode"))
        for btn, tip in zip(
            (w.history_btn, w.new_chat_btn, w.settings_btn),
            ("历史会话", "新建会话", "Codex 生物助手设置"),
        ):
            self.assertEqual(btn.toolTip(), tip)
            self.assertEqual(btn.size(), C.QSize(28, 28))
            self.assertFalse(btn.text())
        self.assertEqual(w.feed.font().pixelSize(), 12)
        self.assertTrue(w.composer.isAncestorOf(w.prompt))
        self.assertTrue(w.inspector.isAncestorOf(w.tabs))
        self.assertFalse(w.inspector.isModal())
        w.inspector.setWindowOpacity(0)
        w.inspector.setAttribute(Qt.WA_ShowWithoutActivating)
        w.inspector.show()
        self.assertTrue(w.tabs.isVisible())
        w.inspector.reject()
        self.assertFalse(w.tabs.isVisible())
        w.clear_chat()
        w.quick_prompt(C.QUrl("ask:1"))
        self.assertTrue(w.prompt.toPlainText().startswith("/顶刊插画"))
        w.insert_skill("/结构解读")
        self.assertTrue(w.prompt.toPlainText().startswith("/结构解读"))
        w.clear_chat()

    def test_capabilities_and_hints(self):
        from studio import W, C, CapabilitiesDialog

        w = self.window
        w.clear_chat()
        W.QApplication.setActiveWindow(w)
        self.assertIn("8 项生物技能", w.prompt.placeholderText())
        self.assertEqual(w.help_btn.toolTip(), "能力与提问示例")
        self.assertEqual(w.help_btn.size(), C.QSize(26, 26))
        self.assertIn("ask:help", w.feed.toHtml())

        def fill(dialog):
            self.assertIsInstance(dialog, CapabilitiesDialog)
            self.assertEqual(dialog.windowTitle(), "Bio-Codex 能力与示例速查")
            buttons = dialog.findChildren(W.QPushButton)
            self.assertEqual(len(next(b for b in buttons if b.menu()).menu().actions()), 13)
            examples = [b for b in buttons if b.text() == "填入"]
            self.assertEqual(len(examples), 8)
            examples[4].click()
            return dialog.result()

        with mock.patch.object(W.QDialog, "exec", fill):
            w.help_btn.click()
            self.assertTrue(w.prompt.toPlainText().startswith("/结构域分色"))
            w.prompt.clear()
            w.quick_prompt(C.QUrl("ask:help"))
            self.assertTrue(w.prompt.hasFocus())
            self.assertTrue(w.prompt.toPlainText().startswith("/结构域分色"))
            self.assertIsNone(w.request)
        w.clear_chat()
        w.state = dict(w.state, kind="AlphaFold")
        w.refresh()
        self.assertIn("/置信度诊断", w.prompt.placeholderText())
        self.assertTrue(w.install(SAMPLE.read_bytes(), ".cif", "test", "RCSB", True))
        self.assertIn("cealign", w.prompt.placeholderText())
        w.cmd.select("sele", "model1 and chain B and resi 63")
        w.sync_selection()
        self.assertIn("B:THR63", w.prompt.placeholderText())
        w.clear_selection()
        self.assertIn("cealign", w.prompt.placeholderText())

    def test_skill_palette(self):
        from studio import W, Qt
        from PySide6.QtTest import QTest

        w = self.window
        W.QApplication.setActiveWindow(w)
        w.prompt.setFocus()
        p = w.skill_palette
        QTest.keyClick(w.prompt, Qt.Key_Slash)
        self.assertTrue(p.isVisible())
        self.assertEqual(len(p.matches), 8)
        self.assertGreaterEqual(p.y(), 0)
        self.assertTrue(p.rect().contains(p.rows["/结构解读"].geometry()))
        QTest.keyClick(w.prompt, Qt.Key_Down)
        QTest.keyClick(w.prompt, Qt.Key_Return)
        self.assertEqual(w.prompt.toPlainText(), "/结合面 ")
        self.assertIsNone(w.request)
        w.prompt.setPlainText("/氢键")
        self.assertEqual(p.matches, ["/结合面"])
        w.prompt.setPlainText("/点")
        QTest.keyClick(w.prompt, Qt.Key_Tab)
        self.assertEqual(w.prompt.toPlainText(), "/点突变 ")
        w.prompt.setPlainText("/结合")
        self.assertEqual(p.matches, ["/结合面"])
        QTest.keyClick(w.prompt, Qt.Key_Escape)
        self.assertFalse(p.isVisible())
        w.prompt.setPlainText("/没有匹配项")
        self.assertFalse(p.isVisible())
        w.prompt.setPlainText("保留草稿")
        QTest.mouseClick(w.slash_btn, Qt.LeftButton)
        self.assertTrue(p.isVisible())
        self.assertEqual(len(p.matches), 8)
        QTest.mouseClick(p.rows["/顶刊插画"], Qt.LeftButton)
        self.assertTrue(w.prompt.hasFocus())
        self.assertEqual(w.prompt.toPlainText(), "/顶刊插画 保留草稿")
        self.assertFalse(p.isVisible())
        w.prompt.setPlainText("/点 ")
        self.assertFalse(p.isVisible())
        w.prompt.setPlainText("/")
        w.feed.setFocus()
        self.assertFalse(p.isVisible())
        self.assertIsNone(w.request)

    def test_history_retries_and_mcp_error(self):
        import conversations

        w = self.window
        ticket = dict(name="inspect_structure_summary", args={}, payload=None,
                      turn=None, ready=threading.Event())
        with (
            mock.patch.object(agent, "execute", side_effect=ValueError("工具未完成")),
            mock.patch.object(conversations, "save", side_effect=OSError),
        ):
            w.perform_tool(ticket)
            self.assertTrue(ticket["ready"].is_set())
            self.assertTrue(w.pending_saves)
            w.clear_chat()
        w.show_history()
        self.addCleanup(w.history_popup.hide)
        self.assertFalse(w.pending_saves)
        latest = conversations.load()[0]
        self.assertEqual(latest["turns"][0]["error"], "工具未完成")
        w.restore_chat(latest)
        self.assertIn("工具未完成", w.feed.toPlainText())
        self.assertFalse(w.chat)

    def test_conversation_history(self):
        from studio import W
        import conversations

        w = self.window
        conversations.write([])
        w.attachment = ("参考.txt", "仅当轮资料")
        with AgentServer(
            [("inspect_structure_summary", {})], "## 结果\n**首轮**", "第二轮", "继续"
        ) as server:
            for q in ("/结构解读 当前结构", "补充说明"):
                self.ask_agent(server, q)
                self.wait_agent(lambda: not w.request)
            saved = conversations.load()[0]
            self.assertEqual(len(saved["turns"]), 2)
            self.assertTrue(saved["turns"][0]["steps"])
            self.assertNotIn("仅当轮资料", conversations.path().read_text(encoding="utf8"))
            w.new_chat_btn.click()
            self.assertTrue(w.fresh)
            self.assertFalse(w.chat)
            w.history_btn.click()
            popup = w.history_popup
            self.addCleanup(popup.hide)
            popup.scroll.widget().findChild(W.QPushButton, "option").click()
            self.assertFalse(popup.isVisible())
            self.assertIn("参考.txt", w.feed.toPlainText())
            self.assertIn("首轮", w.feed.toPlainText())
            self.assertNotIn("**", w.feed.toPlainText())
            self.assertIn("✓", w.feed.toPlainText())
            self.assertEqual(len(w.chat), 2)
            self.ask_agent(server, "恢复之后")
            self.wait_agent(lambda: not w.request)
            self.assertIn("第二轮", str(server.requests[-1]["messages"]))
            self.assertEqual(conversations.load()[0]["id"], saved["id"])
            self.assertEqual(len(conversations.load()[0]["turns"]), 3)
        w.open_file(SAMPLE)
        self.assertIsNone(w.session)
        w.engine = "offline"
        self.addCleanup(setattr, w, "engine", "api")
        for text in ("黑色背景", "/点突变"):
            w.prompt.setPlainText(text)
            w.submit()
        sessions = conversations.load()
        self.assertTrue(sessions[0]["turns"][0]["assistant"])
        self.assertTrue(sessions[0]["turns"][1]["error"])
        self.assertEqual(len(sessions), 2)
        w.history_btn.click()
        popup.scroll.widget().findChild(W.QPushButton, "quiet").click()
        self.assertEqual(len(conversations.load()), 1)
        popup.clear_btn.click()
        self.assertFalse(conversations.load())
        self.assertTrue(w.fresh)

    def test_bio_context_single_turn(self):
        w = self.window
        w.attachment = ("test.txt", "上下文标记")
        w.bio_prefs = "残基三字母编号"
        self.addCleanup(setattr, w, "bio_prefs", "")
        with AgentServer(
            "## 结构解读\n|链|数目|\n|---|---|\n|A|1|", "下一轮"
        ) as server:
            self.ask_agent(server, "/结构解读")
            self.wait_agent(lambda: not w.request)
            msg = server.requests[0]["messages"][-1]["content"]
            self.assertIn("上下文标记", msg)
            self.assertIn("残基三字母编号", msg)
            self.assertNotIn("残基三字母编号", server.requests[0]["messages"][0]["content"])
            self.assertIn("inspect_structure_summary", msg)
            self.assertNotIn("##", w.feed.toPlainText())
            self.assertIsNone(w.attachment)
            self.ask_agent(server, "下一轮")
            self.wait_agent(lambda: not w.request)
            self.assertNotIn("上下文标记", str(server.requests[-1]))

    def test_agent_online_compare(self):
        w, c = self.window, self.cmd
        original = w.data, w.name.text(), w.ext
        w.save_view()
        c.select("sele", "model1 and chain B and resi 63")
        w.sync_selection()
        sample = SAMPLE.read_bytes()
        record = gene_record()
        record["uniProtKBCrossReferences"].append(
            dict(database="AlphaFoldDB", id="Q94F62")
        )
        threads = []

        def fetch(code, **kwargs):
            threads.append(threading.current_thread())
            return sample, code, "AlphaFold" if code == "Q94F62" else "RCSB"

        name = "online_gene_or_structure"
        with (
            AgentServer(
                [(name, dict(action="search_gene", query="BAK1", species="3702"))],
                [
                    (name, dict(action="load_structure", query="8WEC")),
                    (
                        name,
                        dict(
                            action="load_structure",
                            query="Q94F62",
                            load_as_compare=True,
                        ),
                    ),
                ],
                "叠合完成",
            ) as server,
            mock.patch.object(
                structures,
                "get",
                return_value=json.dumps(dict(results=[record])).encode(),
            ),
            mock.patch.object(structures, "fetch", side_effect=fetch),
        ):
            self.ask_agent(server, "查找拟南芥 BAK1 并叠合预测模型")
            self.wait_agent(lambda: not w.request)
            results = [
                json.loads(m["content"])
                for m in server.requests[-1]["messages"]
                if m["role"] == "tool"
            ]
            self.assertTrue(results[0]["candidates"][0]["alphafold"])
            self.assertEqual(results[0]["candidates"][0]["pdbs"][0]["id"], "3UIM")
            self.assertGreater(results[2]["aligned_atoms"], 100)
            self.assertLess(results[2]["rmsd"], 0.01)
            self.assertEqual(len(threads), 2)
            self.assertNotIn(threading.current_thread(), threads)
            self.assertTrue(w.state["model2"])
            self.assertEqual(len(w.history), 1)
            self.assertEqual(w.data2, sample)
            self.assertIn("叠合完成", w.feed.toPlainText())
            w.undo()
            self.assertEqual(original, (w.data, w.name.text(), w.ext))
            self.assertFalse(w.state["model2"])
            self.assertIsNone(w.data2)
            self.assertEqual(len(w.bookmarks), 1)
            self.assertEqual(c.count_atoms("?sele"), 7)
            self.assertEqual(w.state["selected"]["resi"], "63")

    def test_agent_structure_and_error(self):
        w, c = self.window, self.cmd
        before = c.get_atom_coords("model1 and chain C and resi 7 and name CA")
        name = "structure_operation"
        with AgentServer(
            [
                (
                    name,
                    dict(op="mutate_residue", chain="B", resi="63", target_aa="TRP"),
                ),
                (name, dict(op="remove_solvent")),
                (name, dict(op="explode_chain", chain="C", distance_A=12)),
                (name, dict(op="add_3d_label", target="C:7", text="SCOOP12")),
            ],
            400,
        ) as server:
            self.ask_agent(server, "修改结构")
            self.wait_agent(lambda: not w.request)
            results = [
                json.loads(m["content"])
                for m in server.requests[-1]["messages"]
                if m["role"] == "tool"
            ]
            self.assertEqual(len(results), 4, w.feed.toPlainText())
            self.assertIsInstance(results[0]["clashes_below_2_5_A"], int)
            self.assertIn("note_1", c.get_names())
            self.assertIn("HTTP 400", w.feed.toPlainText())
            self.assertEqual(w.state["sequence"]["B"]["63"], "W")
            self.assertNotEqual(
                before, c.get_atom_coords("model1 and chain C and resi 7 and name CA")
            )
            self.assertEqual(len(w.history), 1)
            w.undo()
            self.assertEqual(
                before, c.get_atom_coords("model1 and chain C and resi 7 and name CA")
            )
            self.assertNotIn("note_1", c.get_names())
            self.assertEqual(w.state["sequence"]["B"]["63"], "T")

    def test_agent_round_limit(self):
        from studio import C

        w = self.window
        step = [("inspect_structure_summary", {})]
        self.addCleanup(setattr, w, "max_rounds", 16)
        for limit in (16, 6):
            w.max_rounds = limit
            with AgentServer(*([step] * limit), "已达到上限", "复查完成") as server:
                self.ask_agent(server)
                self.wait_agent(lambda: not w.request)
                self.assertEqual(len(server.requests), limit + 1)
                self.assertIn("tools", server.requests[-2])
                self.assertNotIn("tools", server.requests[-1])
                self.assertIn(
                    f"{limit} 步工具上限",
                    server.requests[-1]["messages"][-1]["content"],
                )
                self.assertIn("ask:continue", w.feed.toHtml())
                self.assertFalse(w.history)
                w.feed.anchorClicked.emit(C.QUrl("ask:continue"))
                self.wait_agent(lambda: not w.request)
                self.assertIn(
                    "最佳无裁切视角", server.requests[-1]["messages"][-1]["content"]
                )
                self.assertEqual(w.last_message, "复查完成")

    def test_style_region_and_undo(self):
        w, c = self.window, self.cmd
        before = w.turn_snapshot()
        args = dict(
            keep_others_muted=True,
            regions=[
                dict(
                    chain="A",
                    resi="120-135,148",
                    color="#ee7722",
                    style="sticks",
                    label="Domain A",
                ),
                dict(chain="B", resi="63", color="#003399", style="ball_and_stick"),
                dict(chain="C", resi="7", style="hide"),
            ],
        )
        result = agent.execute(w, "style_region", args)
        self.assertEqual(result["applied"], 3)
        self.assertTrue(w.state["native"])
        self.assertTrue(c.count_atoms("note_1 and rep labels"))
        self.assertTrue(c.count_atoms("model1 and chain B and resi 63 and rep spheres"))
        self.assertFalse(c.count_atoms("model1 and chain C and resi 7 and visible"))

        def color(selection):
            values = []
            c.iterate(
                f"first ({selection})",
                "values.append(color)",
                space=dict(values=values),
            )
            return tuple(round(n * 255) for n in c.get_color_tuple(values[0]))

        def verify():
            self.assertTrue(
                c.count_atoms("model1 and chain A and resi 148 and rep sticks")
            )
            self.assertEqual(color("model1 and chain A and resi 148"), (238, 119, 34))
            self.assertEqual(color("model1 and chain A and resi 246"), (213, 222, 217))

        verify()
        agent.execute(w, "apply_visual_actions", {"actions": [{"bg": "black"}]})
        verify()
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "region.pse"
            c.save(str(path))
            c.reinitialize()
            loaded = scene.load_structure(c, path, trusted=True)
            verify()
            self.assertTrue(loaded["region_layers"])
            scene.paint(c, scene.change(loaded, {"show_waters": True}))
            verify()
        w.remember(before)
        w.undo()
        self.assertNotIn("note_1", c.get_names())
        self.assertFalse(
            c.count_atoms("model1 and chain A and resi 148 and rep sticks")
        )

    def test_align_structures(self):
        w, c = self.window, self.cmd
        with self.assertRaises(ValueError):
            agent.execute(w, "align_structures", {})
        self.assertTrue(w.install(SAMPLE.read_bytes(), ".cif", "8WEC", "RCSB", True))
        for method in ("auto", "align", "super", "cealign"):
            c.translate([10, 0, 0], "model2", camera=0)
            result = agent.execute(
                w,
                "align_structures",
                dict(
                    method=method,
                    mobile_selection="A:120-210",
                    target_selection="A:120-210",
                ),
            )
            self.assertGreater(result["aligned_atoms"], 16)
            self.assertLess(result["rmsd"], 0.01)
            self.assertTrue(w.compare_bar.isVisible())
            self.assertIn(result["method"].upper(), w.compare_info.text())
            self.assertEqual(w.state["alignment"]["atoms"], result["aligned_atoms"])
            self.assertLess(
                c.get_distance(
                    "model1 and chain A and resi 148 and name CA",
                    "model2 and chain A and resi 148 and name CA",
                ),
                0.02,
            )
        with self.assertRaises(ValueError):
            agent.execute(w, "align_structures", dict(mobile_selection="A:120; quit"))
        with self.assertRaises(ValueError):
            agent.execute(
                w, "align_structures", dict(method="cealign", target_selection="C:7")
            )

    def test_confidence_and_bfactor(self):
        w, c = self.window, self.cmd
        name = "analyze_confidence_or_bfactor"
        c.alter("model1 and name CA", "b=95")
        c.alter("model1 and chain C and resi 5-6", "b=45")
        c.alter("model1 and chain C and resi 7", "b=50")
        c.alter("model1 and chain C and resi 8", "b=70")
        data = agent.execute(w, name, {"low_threshold": 90})
        self.assertEqual(data["metric"], "B-factor")
        self.assertEqual(len(data["chains"]), 3)
        self.assertEqual(data["low_confidence_or_high_flex_segments"][0]["mean_b"], 95)
        w.state = dict(w.state, kind="AlphaFold")
        data = agent.execute(w, name, {"chain": "C"})
        self.assertEqual(data["metric"], "pLDDT")
        (summary,) = data["chains"]
        self.assertEqual(summary["bands"]["<50"], 2)
        self.assertEqual(summary["bands"]["50-70"], 1)
        self.assertEqual(summary["bands"]["70-90"], 1)
        self.assertEqual(sum(summary["bands"].values()), summary["count"])
        self.assertEqual(
            data["low_confidence_or_high_flex_segments"],
            [dict(chain="C", start="5", end="7", length=3, mean_b=46.67)],
        )
        c.remove("model1 and chain C and resi 6")
        data = agent.execute(w, name, dict(chain="C", low_threshold=51))
        self.assertEqual(data["segment_count"], 2)

    def test_manage_view_and_export(self):
        from PySide6.QtGui import QImage

        w, c = self.window, self.cmd
        tool = "manage_view_and_export"
        saved = c.get_view()
        name = "Panel A 总览"
        agent.execute(w, tool, dict(action="save_bookmark", name=name))
        self.assertEqual(
            agent.execute(w, tool, dict(action="list_bookmarks"))["bookmarks"], [name]
        )
        self.assertEqual(w.views.actions()[0].text(), name)
        c.turn("x", 60)
        agent.execute(w, tool, dict(action="recall_bookmark", name=name))
        self.assertFalse(w.history)
        for a, b in zip(saved, c.get_view()):
            self.assertAlmostEqual(a, b, places=4)
        c.turn("y", 40)
        w.views.actions()[0].trigger()
        self.assertEqual(len(w.history), 1)
        for a, b in zip(saved, c.get_view()):
            self.assertAlmostEqual(a, b, places=4)
        with (
            tempfile.TemporaryDirectory() as d,
            mock.patch.object(w, "last_folder", Path(d)),
        ):
            old = Path(d) / (name + ".png")
            old.write_bytes(b"preserve")
            result = agent.execute(
                w, tool, dict(action="export_png", name=name, width=900)
            )
            path = Path(result["path"])
            self.assertEqual(path.parent, Path(d))
            self.assertEqual(old.read_bytes(), b"preserve")
            image = QImage(str(path))
            self.assertEqual(image.width(), 900)
            self.assertEqual(image.height(), result["height"])
            self.assertAlmostEqual(image.dotsPerMeterX() * 0.0254, 300, places=1)
            self.assertAlmostEqual(image.dotsPerMeterY() * 0.0254, 300, places=1)
            self.assertEqual(result["dpi"], 300)
            for bad in ("..\\escape", "C:/bad", "con", "foo.png", "x" * 41):
                with self.assertRaises(ValueError):
                    agent.execute(w, tool, dict(action="export_png", name=bad))

    def test_agent_ray_preview(self):
        data = agent.execute(
            self.window, "inspect_and_adjust_view", dict(ray_preview=True)
        )
        self.assertTrue(data["captured"])
        self.assertTrue(data["_png"].startswith("iVBOR"))

    def test_agent_measurements(self):
        w, c = self.window, self.cmd
        summary = agent.inspect_structure_summary(c, w.state)
        self.assertIn(["B:57", "B:64"], summary["disulfide_pairs"])
        self.assertEqual(summary["chains"][2]["last"], "13")
        self.assertEqual(summary["ligands"][0]["atoms"], 14)
        for chain, counts, pair in (
            ("A", [11, 31], ("C:SER5:OG", "A:ASP246:OD1", 2.682)),
            ("B", [2, 3], ("C:GLY12:O", "B:VAL54:N", 2.781)),
        ):
            result = agent.analyze_interface(c, w.state, "C", chain)
            self.assertEqual(result["residue_counts"], counts)
            self.assertIn(
                pair,
                [
                    (p["atom1"], p["atom2"], p["distance_A"])
                    for p in result["polar_contacts"]
                ],
            )
        result = agent.analyze_interface(c, w.state, "C", "A,B")
        self.assertEqual(result["polar_count"], 22)
        self.assertEqual(result["contact_atoms"], [49, 87])
        self.assertTrue(
            any(p["salt_bridge_candidate"] for p in result["polar_contacts"])
        )
        self.assertTrue(
            agent.analyze_interface(c, w.state, "NAG:G:1", "A", 10)["atom_pairs"]
        )
        data = agent.search_sequence(c, w.state, "C", "S[^P][ST]", 4, 8)
        self.assertEqual(data["sequence"], "SSQSS")
        self.assertEqual(data["matches"][0][0], dict(resn="SER", resi="5"))
        self.assertEqual(
            agent.measure_distance(c, w.state, "C:5:OG", "A:246:OD1")["distance_A"],
            2.682,
        )
        data = agent.measure_distance(c, w.state, "C:12", "B:54", True)
        self.assertEqual(data["distance_A"], 2.781)
        self.assertIn(data["object"], c.get_names())
        self.assertGreater(
            agent.measure_distance(c, w.state, "C:12:CA", "B:54:CA")["distance_A"],
            2.781,
        )

    def test_agent_validation(self):
        w = self.window
        for name, args in (
            ("do", {}),
            ("inspect_structure_summary", {"raw": "quit"}),
            ("apply_visual_actions", dict(actions=[dict(script="quit")])),
            ("search_sequence", dict(chain="C", query="(A+)+$")),
            (
                "measure_distance",
                dict(atom_or_residue_1="C:7", atom_or_residue_2="A:292; quit"),
            ),
            ("analyze_interface", dict(target_a="C", target_b="A,C")),
            ("structure_operation", dict(op="remove_solvent", target="all")),
            ("highlight_chain_interface", dict(chain_a="C", chain_b="A", zoom=1)),
            ("inspect_and_adjust_view", dict(orient_target="all; quit")),
            ("inspect_and_adjust_view", dict(turn_x=float("nan"))),
            ("style_region", dict(regions=[dict(chain="A", resi="5 or all")])),
            ("style_region", dict(regions=[dict(chain="A", resi="120", style="cmd")])),
            ("style_region", dict(regions=[dict(chain="A", resi="120", color="red")])),
            ("style_region", dict(regions=[dict(chain="A", resi="120")] * 17)),
            ("style_region", dict(regions=[dict(chain="B", resi="63", other=True)])),
            ("manage_view_and_export", dict(action="export_png", width=4501)),
            ("manage_view_and_export", dict(action="recall_bookmark", name="不存在")),
            ("analyze_confidence_or_bfactor", dict(chain="A; quit")),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                agent.execute(w, name, args)
        with self.assertRaises(ValueError):
            agent.online(
                dict(action="load_structure", query="https://example.com"),
                threading.Event(),
            )

    def test_agent_vision_loop(self):
        import base64
        from PySide6 import QtGui as G, QtCore as C
        from PySide6.QtTest import QTest

        w, c = self.window, self.cmd
        path = os.getenv("DESK_AGENT_PREVIEW")
        if path:
            w.setFixedSize(1390, 983)
            self.addCleanup(w.setMaximumSize, 16777215, 16777215)
            self.addCleanup(w.setMinimumSize, 970, 580)
            QTest.qWait(200)
        before = c.get_view()
        answer = (
            "## 8WEC · 结合界面\n"
            "在 **4 Å** 范围内，共有 **45 个接触残基**。C 链贡献 11 个，A 链 31 个，B 链 3 个。\n"
            "## 代表性极性接触\n"
            "| C 链 · SCOOP12 | 受体侧原子 | 距离 |\n"
            "|---|---|---|\n"
            "| Ser7 · OG | A · Ser292 · OG | 2.40 Å |\n"
            "| Ser5 · OG | A · Asp246 · OD1 | 2.68 Å |\n"
            "| Gly12 · O | B · Val54 · N | 2.78 Å |\n"
            "## 如何解读\n"
            "小肽主要与 **MIK2（A 链）** 接触，末端也靠近 BAK1（B 链）。青色虚线标出候选极性接触。\n"
            "距离筛选不能确证氢键，也不能据此判断结合亲和力。"
        )
        with (
            AgentServer(
                [("analyze_interface", dict(target_a="C", target_b="A,B"))],
                [
                    (
                        "apply_visual_actions",
                        dict(
                            actions=[
                                dict(ray_trace_mode=1),
                                dict(
                                    colors={
                                        "A": "#8EB6D6",
                                        "B": "#68BCAF",
                                        "C": "#E89036",
                                    }
                                ),
                            ]
                        ),
                    ),
                    ("highlight_chain_interface", dict(chain_a="C", chain_b="A,B")),
                ],
                [("inspect_and_adjust_view", dict(capture_image=True))],
                [
                    (
                        "inspect_and_adjust_view",
                        dict(
                            turn_y=10,
                            turn_x=24,
                            focus_target="interface",
                            zoom_buffer=-2,
                            capture_image=True,
                        ),
                    )
                ],
                answer,
            ) as server,
            mock.patch.object(w, "snapshot", wraps=w.snapshot) as snapshot,
        ):
            self.ask_agent(server)
            tokens = []
            w.request.token_delta.connect(tokens.append)
            self.wait_agent(lambda: not w.request)
            self.assertEqual(len(server.requests), 5, w.feed.toPlainText())
            self.assertEqual(snapshot.call_count, 1)
            self.assertEqual(len(server.requests[0]["tools"]), 13)
            self.assertTrue(server.requests[0]["stream"])
            messages = server.requests[-1]["messages"]
            observations = [m for m in messages if m["role"] == "tool"]
            self.assertEqual(
                [m["tool_call_id"] for m in observations],
                ["call_1_0", "call_2_0", "call_2_1", "call_3_0", "call_4_0"],
            )
            self.assertEqual(json.loads(observations[0]["content"])["polar_count"], 22)
            pngs = [
                base64.b64decode(m["content"][1]["image_url"]["url"].split(",")[1])
                for m in messages
                if isinstance(m.get("content"), list)
            ]
            self.assertEqual(len(pngs), 2)
            self.assertNotEqual(*pngs)
            for png in pngs:
                self.assertTrue(png.startswith(b"\x89PNG"))
                self.assertTrue(0 < G.QImage.fromData(png).width() <= 640)
            self.assertEqual("".join(tokens), answer)
            self.assertIn("分析结合界面", w.feed.toPlainText())
            self.assertIn("绘制 C 链小肽", w.feed.toPlainText())
            self.assertIn("视觉审图", w.feed.toPlainText())
            self.assertNotIn("**", w.feed.toPlainText())
            self.assertEqual(w.chat[-1][1], answer)
            self.assertIn("interface_hbonds", c.get_names())
            self.assertTrue(c.count_atoms("model1 and rep sticks"))
            self.assertTrue(c.count_atoms("model1 and rep labels"))
            self.assertNotEqual(c.get_view(), before)
            self.assertEqual(len(w.history), 1)
            if path:
                QTest.qWait(300)
                self.assertTrue(w.grab().save(path))
            with tempfile.TemporaryDirectory() as d:
                scene.store_edits(c, w.state)
                file = Path(d) / "figure.pse"
                c.save(str(file))
                with pymol2.PyMOL() as engine:
                    scene.save_project(
                        engine.cmd, Path(d), w.state, c.get_view(), 900, 600, w.ext
                    )
                    self.assertTrue(
                        (Path(d) / "figure.png").read_bytes().startswith(b"\x89PNG")
                    )
                    engine.cmd.reinitialize()
                    restored = scene.load_structure(engine.cmd, file, trusted=True)
                    self.assertEqual(restored["interface"], w.state["interface"])
                    self.assertIn("interface_hbonds", engine.cmd.get_names())
            # Trigger the same Qt shortcut event without stealing desktop focus.
            C.QCoreApplication.sendEvent(
                w.shortcut, G.QShortcutEvent(G.QKeySequence("Ctrl+Z"), w.shortcut.id())
            )
            self.assertFalse(w.history)
            self.assertNotIn("interface_hbonds", c.get_names())
            self.assertEqual(w.state["ray_trace_mode"], 0)
            self.assertFalse(c.count_atoms("model1 and rep sticks"))
            for a, b in zip(before, c.get_view()):
                self.assertAlmostEqual(a, b, places=3)

    def test_agent_cancel(self):
        w = self.window
        with AgentServer(
            [("apply_visual_actions", dict(actions=[dict(bg="black")]))], "wait"
        ) as server:
            self.ask_agent(server)
            self.wait_agent(lambda: len(server.requests) == 2)
            self.assertEqual(w.state["bg"], "black")
            w.run_btn.click()
            self.assertIsNone(w.request)
            self.assertEqual(w.run_btn.text(), "发送 ↵")
            self.assertIn("已停止", w.feed.toPlainText())
            self.assertEqual(len(w.history), 1)
            w.undo()
            self.assertEqual(w.state["bg"], "white")
            server.gate.set()
            self.wait_agent(lambda: not w.downloads)
            self.assertFalse(w.chat)

    def test_agent_no_vision(self):
        w = self.window
        api.save_settings(self.config, vision=False)
        self.addCleanup(api.save_settings, self.config)
        self.assertFalse(api.vision_enabled())
        w.vision = False
        self.addCleanup(setattr, w, "vision", True)
        with (
            AgentServer(
                [
                    (
                        "inspect_and_adjust_view",
                        dict(capture_image=True, ray_preview=True),
                    )
                ],
                "未发送截图",
            ) as server,
            mock.patch.object(agent, "preview") as preview,
        ):
            self.ask_agent(server)
            self.wait_agent(lambda: not w.request)
            preview.assert_not_called()
            self.assertNotIn("image_url", json.dumps(server.requests))
            self.assertFalse(w.history)

    def test_agent_fallback(self):
        w = self.window
        with AgentServer(
            400, dict(actions=[dict(bg="black")], reply="已切换黑底")
        ) as server:
            self.ask_agent(server)
            self.wait_agent(lambda: not w.request)
            self.assertNotIn("tools", server.requests[-1])
            self.assertFalse(server.requests[-1]["stream"])
            self.assertEqual(w.state["bg"], "black", w.feed.toPlainText())
            w.undo()
            self.assertEqual(w.state["bg"], "white")

    def test_esp_undo(self):
        c, w = self.cmd, self.window
        count = c.count_atoms("model1")
        self.assertTrue(w.apply(scene.parse("静电表面", w.state)), w.last_message)
        self.assertTrue(c.count_atoms("model1_e_chg and rep surface"))
        self.assertEqual(count, c.count_atoms("model1"))
        self.assertTrue(set(scene.ESP_OBJECTS) <= set(c.get_names("objects")))
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            c.png(str(path / "esp.png"), width=320, height=240, ray=1)
            c.save(str(path / "esp.pse"))
            self.assertGreater((path / "esp.png").stat().st_size, 1000)
            self.assertGreater((path / "esp.pse").stat().st_size, 1000)
        self.assertTrue(w.apply({"style": "sticks"}))
        self.assertFalse(set(scene.ESP_OBJECTS) & set(c.get_names("objects")))
        w.undo()
        self.assertIn("model1_e_pot", c.get_names("objects"))
        w.undo()
        self.assertFalse(set(scene.ESP_OBJECTS) & set(c.get_names("objects")))
        self.assertIn("model1", c.get_names("objects", enabled_only=1))
        self.assertEqual(count, c.count_atoms("model1"))

    def test_mutate_undo(self):
        c, w = self.cmd, self.window
        c.select("sele", "model1 and chain B and resi 63")
        w.sync_selection()
        self.assertTrue(w.mutate("B", "63", "TRP"), w.last_message)
        self.assertEqual(
            c.count_atoms("sele and resn TRP and name CA and rep labels"), 1
        )
        self.assertIn("THR63 → TRP", w.last_message)
        self.assertEqual(w.state["sequence"]["B"]["63"], "W")
        self.assertIsNone(c.get_wizard())
        w.undo()
        self.assertEqual(
            c.count_atoms("model1 and chain B and resi 63 and resn THR"), 7
        )
        self.assertEqual(w.state["sequence"]["B"]["63"], "T")

    def test_download_bar_cancel(self):
        from PySide6.QtTest import QTest

        w = self.window
        release = threading.Event()

        def slow_fetch(code, progress, stop):
            progress(100, 400, "正在下载 " + code)
            release.wait(3)
            # A result queued after cancellation must never replace the scene.
            return SAMPLE.read_bytes(), "late", "RCSB"

        with mock.patch.object(structures, "fetch", side_effect=slow_fetch):
            w.online("8WEB")
            job = w.request
            try:
                self.assertTrue(w.download.isVisible())
                self.assertEqual(w.download.meter.maximum(), 0)
                for _ in range(120):
                    QTest.qWait(10)
                    if w.download.meter.value() == 25:
                        break
                self.assertEqual(w.download.meter.value(), 25)
                w.download.cancel.click()
                self.assertTrue(job.stop.is_set())
                self.assertIsNone(w.request)
                self.assertFalse(w.download.isVisible())
                w.open_file(SAMPLE)
            finally:
                release.set()
                job.wait(3000)
                QTest.qWait(60)
        self.assertFalse(w.downloads)
        self.assertIn("8WEC", w.name.text())

    def test_gene_workflow(self):
        from PySide6.QtTest import QTest
        from studio import GeneSearchDialog, Qt

        w = self.window
        dialog = GeneSearchDialog(w)
        dialog.setWindowOpacity(0)
        dialog.setAttribute(Qt.WA_ShowWithoutActivating)
        w.gene_dialog = dialog

        def wait_for(test):
            for _ in range(200):
                QTest.qWait(15)
                if test():
                    return
            self.fail("后台任务超时")

        response = json.dumps({"results": [gene_record()]}).encode()
        with (
            mock.patch.object(structures, "get", return_value=response),
            mock.patch.object(
                structures, "fetch_pdb_titles", return_value={"3UIM": "BAK1 structure"}
            ),
        ):
            w.prompt.setPlainText("查找拟南芥 AT4G33430 的结构")
            w.submit()
            self.assertTrue(dialog.download.isVisible())
            wait_for(lambda: not dialog.jobs)
            self.assertFalse(dialog.download.isVisible())
            self.assertEqual(dialog.species.currentData(), "3702")
            self.assertEqual(dialog.query.text(), "AT4G33430")
            self.assertIn("AF-Q94F62-F1", dialog.af.text())
            self.assertEqual(dialog.table.currentItem().text(4), "BAK1 structure")
            dialog.more.click()
            self.assertTrue(dialog.summary.isVisible())
            dialog.table.setCurrentItem(dialog.items["8WEC"])
            dialog.pdb_action.click()
            self.assertIn("8WEC", w.name.text())
            self.assertEqual(w.recent_files()[0], "BAK1 · 8WEC")
            w.open_search()
            with mock.patch.object(
                structures,
                "fetch",
                return_value=(SAMPLE.read_bytes(), "Q94F62 · predicted", "AlphaFold"),
            ):
                dialog.af.click()
                wait_for(lambda: not w.request)
            self.assertEqual(w.state["color_mode"], "plddt")
            self.assertEqual(w.recent_files()[0], "BAK1 · Q94F62 (AlphaFold)")
            w.open_search()
            dialog.compare.setChecked(True)
            dialog.table.setCurrentItem(dialog.items["8WEC"])
            dialog.pdb_action.click()
            self.assertAlmostEqual(w.state["alignment"]["rmsd"], 0, places=3)
            w.reopen(w.recent_files()[0])
            self.assertEqual(w.state["kind"], "内置示例")

    def test_offline_complex_pae(self):
        w = self.window
        with (
            tempfile.TemporaryDirectory() as tmp,
            mock.patch.object(
                structures, "get", side_effect=AssertionError("离线操作不应发请求")
            ),
        ):
            path = Path(tmp) / "fold.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("fold_model_0.cif", SAMPLE.read_bytes())
                z.writestr("fold_summary_confidences_0.json", '{"iptm":0.9}')
                z.writestr(
                    "fold_full_data_0.json",
                    '{"pae":[[0,1],[2,0]],"token_chain_ids":["A","B"],"token_res_ids":[63,63]}',
                )
            w.open_file(path)
            self.assertIn("iptm 0.9", w.last_message)
            self.assertIsNotNone(w.local_pae)
            w.open_pae()
            self.assertTrue(w.pae_panel.isVisible())
            w.select_pae(2, 2, 2, 2)
            self.assertGreater(self.cmd.count_atoms("sele and chain B and resi 63"), 0)
            self.assertEqual(self.cmd.count_atoms("sele and not chain B"), 0)
            w.open_file(SAMPLE)
            self.assertIsNone(w.local_pae)
            self.assertIsNone(w.pae_panel)

    def test_pae_selection(self):
        import numpy as np
        import pae
        from PySide6.QtTest import QTest
        from studio import Qt, C

        w = self.window
        plot = pae.Heatmap(np.zeros((100, 100)))
        plot.selected.connect(w.select_pae)
        plot.resize(472, 472)
        self.assertFalse(plot.grab().isNull())
        p = plot.bounds().topLeft()
        QTest.mousePress(plot, Qt.LeftButton, pos=p + C.QPoint(241, 261))
        QTest.mouseRelease(plot, Qt.LeftButton, pos=p + C.QPoint(249, 265))
        self.assertGreater(w.state["selected"]["residues"], 1)
        self.assertFalse(self.cmd.count_atoms("sele and not resi 61-63+66-67"))
        self.assertIn("残基", w.hud.text())

    def test_density_controls(self):
        import exports

        w, c = self.window, self.cmd
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "密度.mrc"
            path.write_bytes(density_data())
            w.open_file(path)
            self.assertTrue(w.density_bar.isVisible(), w.last_message)
            w.sigma.setValue(2.2)
            w.hide_mesh.click()
            self.assertNotIn("density_mesh", c.get_names("objects", enabled_only=1))
            w.hide_mesh.click()
            saved = path.with_suffix(".pse")
            exports.save(c, w.state, saved)
            w.open_file(saved, trusted=True)
            self.assertTrue(w.density_bar.isVisible(), w.last_message)
            self.assertEqual(w.sigma.value(), 2.2)
            w.remove_mesh()
            self.assertNotIn("density_map", c.get_names("objects"))
            w.undo()
            self.assertIn("density_mesh", c.get_names("objects"))

    def test_recent_and_save(self):
        from studio import W

        w = self.window
        for i in range(12):
            w.remember_file(f"8WE{i}")
        w.remember_file("8WE5")
        self.assertEqual(len(w.recent_files()), 10)
        self.assertEqual(w.recent_files()[0], "8WE5")
        self.assertTrue(api.settings_path().with_name("recent.json").exists())
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "会话.pse"
            w.apply(
                {
                    "ray_trace_mode": 1,
                    "cartoon_fancy_helices": True,
                    "style": "ball_and_stick",
                }
            )
            with mock.patch.object(
                W.QFileDialog, "getSaveFileName", return_value=(str(path), "")
            ):
                w.quick_save.activated.emit()
            self.assertTrue(path.exists(), w.last_message)
            w.open_file(path, trusted=True)
            self.assertEqual(w.state["ray_trace_mode"], 1)
            self.assertEqual(w.state["style"], "ball_and_stick")
            self.assertTrue(w.state["cartoon_fancy_helices"])
        self.assertEqual(api.load_state(), (self.config, True))

    def test_rotating_gif(self):
        import exports
        from studio import G, Qt

        c, w = self.cmd, self.window
        w.rock.trigger()
        self.assertTrue(c.get_setting_int("rock"))
        w.rock.trigger()
        view = c.get_view()
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "spin.gif"
            exports.rotation(
                c,
                path,
                lambda: w.grab_frame().scaledToWidth(180, Qt.SmoothTransformation),
                frames=24,
            )
            self.assertEqual(path.read_bytes()[:6], b"GIF89a")
            reader = G.QImageReader(str(path))
            self.assertEqual(reader.imageCount(), 24)
            frames = [reader.read() for _ in range(24)]
            self.assertFalse(any(f.isNull() for f in frames))
            del reader
            self.assertNotEqual(frames[0], frames[1])
        for a, b in zip(view, c.get_view()):
            self.assertAlmostEqual(a, b, places=4)

    def test_auto_online(self):
        self.assertEqual(self.window.config, self.config)
        self.assertEqual(api.load_state(), (self.config, True))
        self.assertEqual(
            api.endpoint(self.window.config[0]),
            "https://example.com/v1/chat/completions",
        )

    def test_console(self):
        from PySide6.QtTest import QTest
        from studio import Qt

        w = self.window
        w.command.setText("count_atoms model1")
        QTest.keyClick(w.command, Qt.Key.Key_Return)
        output = w.console.toPlainText()
        self.assertIn(str(self.cmd.count_atoms("model1")), output)
        self.assertNotIn("DEBUG", output)
        w.command.setText("create example, chain C")
        w.execute_command()
        self.assertIn("example", self.cmd.get_names("objects"))
        self.assertIn("created", w.console.toPlainText())
        QTest.keyClick(w.command, Qt.Key.Key_Up)
        self.assertEqual(w.command.text(), "create example, chain C")
        QTest.keyClick(w.command, Qt.Key.Key_Down)
        self.assertEqual(w.command.text(), "")
        w.command.setText("show sticks, exampl")
        QTest.keyClick(w.command, Qt.Key.Key_Tab)
        self.assertEqual(w.command.text(), "show sticks, example")
        w.undo()
        self.assertNotIn("example", self.cmd.get_names("objects"))
        w.command.setText("delete all")
        w.execute_command()
        self.assertFalse(self.cmd.get_names("objects"))
        w.undo()
        self.assertGreater(self.cmd.count_atoms("model1"), 6000)
        w.toggle_log()

    def test_pick(self):
        w = self.window
        self.cmd.select("sele", "model1 and chain B and resi 63")
        info = w.sync_selection()
        self.assertEqual(w.site.text(), "B:63")
        self.assertEqual(w.chain.currentData(), "B")
        self.assertTrue(w.sequence.selectedItems())
        self.assertEqual(info["residues"], 1)
        ctx = api.build_scene_context(w.state)["selected"]
        self.assertEqual(
            ctx, dict(chain="B", resn="THR", resi="63", atoms=7, is_ligand=False)
        )
        self.assertTrue(
            w.apply(scene.parse("把当前选中位点标成红色棒状并标注", w.state))
        )
        self.assertEqual(self.cmd.count_atoms("sele and rep sticks"), 7)
        self.assertEqual(self.cmd.count_atoms("sele and rep labels"), 1)
        self.assertTrue(w.apply(scene.parse("聚焦刚选中的位置看口袋氢键", w.state)))
        self.assertIn("hbonds", self.cmd.get_names("objects"))
        self.assertFalse(w.apply({"selection": {"color": "#aaaaaa; quit"}}))
        self.assertFalse(w.apply({"selection": {"target": "all"}}))
        w.clear_selection()
        self.assertIsNone(api.build_scene_context(w.state)["selected"])
        w.select_residue(w.sequence.item(0))
        self.assertTrue(self.cmd.count_atoms("sele"))
        self.assertTrue(w.state["selected"])
        self.cmd.select("sele", scene.ligand_sel(w.state["ligands"][0]))
        w.sync_selection()
        self.assertTrue(api.build_scene_context(w.state)["selected"]["is_ligand"])

    def test_measure(self):
        w = self.window
        w.measure.setChecked(True)
        for atom in ("N", "CA"):
            self.cmd.select("sele", "model1 and chain B and resi 63 and name " + atom)
            w.picked()
        self.assertIn("dist_01", self.cmd.get_names("objects"), w.last_message)
        self.assertIn("Å", w.console.toPlainText())
        self.assertIsNone(w.first_atom)
        self.assertTrue(w.clear_dist.isVisible())
        w.clear_distances()
        self.assertNotIn("dist_01", self.cmd.get_names("objects"))
        w.undo()
        self.assertIn("dist_01", self.cmd.get_names("objects"))
        w.clear_selection()

    def pick_scopes(self):
        import tools3d

        self.cmd.select("sele", "model1 and chain B and resi 63 and name CA")
        return tools3d.pick_scopes(self.window.sync_selection())

    def test_scope_actions(self):
        import studio

        w, c = self.window, self.cmd
        scopes = self.pick_scopes()
        self.assertEqual([c.count_atoms(s) for s in list(scopes.values())[:2]], [1, 7])
        self.assertLess(c.count_atoms(scopes["chain"]), c.count_atoms("model1"))
        for key, sel in scopes.items():
            with self.subTest(scope=key):
                menu = studio.W.QMenu()
                w.scope_menu(menu, sel)
                show, hide, color, orient, origin = menu.actions()
                self.assertEqual(len(show.menu().actions()), 8)
                self.assertEqual(len(hide.menu().actions()), 5)
                show.menu().actions()[1].trigger()
                self.assertEqual(c.count_atoms("rep sticks"), c.count_atoms(sel))
                hide.menu().actions()[1].trigger()
                self.assertFalse(c.count_atoms("rep sticks"))
                w.undo()
                self.assertEqual(c.count_atoms("rep sticks"), c.count_atoms(sel))
                w.undo()
                with mock.patch.object(
                    studio.W.QColorDialog,
                    "getColor",
                    return_value=studio.G.QColor("#fc0272"),
                ):
                    color.trigger()
                colors = []
                c.iterate("all", "add(color)", space={"add": colors.append})
                self.assertEqual(
                    colors.count(c.get_color_index("0xfc0272")), c.count_atoms(sel)
                )
                w.undo()
                self.assertFalse(w.history)

    def test_context_menu(self):
        w, c = self.window, self.cmd
        c.select("sele", "model1 and chain B and resi 63")
        info = w.sync_selection()
        pos = w.canvas.mapToGlobal(w.canvas.rect().center())
        w.context_menu(pos, info)
        actions = {a.text(): a for a in w.menu.actions()}
        self.assertIn("虚拟氨基酸点突变…", actions)
        self.assertEqual(len(actions["按层级精细操作"].menu().actions()), 4)
        self.assertIn("结构拆解、移动与清理", actions)
        for count in (1, 0):
            actions["添加 / 清除残基标签"].trigger()
            self.assertEqual(c.count_atoms("sele and rep labels"), count)
            w.menu.close()
            w.context_menu(pos, info)
            actions = {a.text(): a for a in w.menu.actions()}
        w.menu.close()
        w.clear_selection()
        w.context_menu(pos, None)
        self.assertEqual(len([a for a in w.menu.actions() if not a.isSeparator()]), 5)
        w.menu.close()
        w.menu = None

    def test_extract_copy_and_tree(self):
        from PySide6.QtTest import QTest
        from studio import Qt

        w, c = self.window, self.cmd
        scopes = self.pick_scopes()
        original = c.count_atoms("model1")
        for extract, scope in [(True, "residue"), (False, "chain"), (True, "chain")]:
            sel = scopes[scope]
            count = c.count_atoms(sel)
            w.split_object(sel, extract)
            name = "extract_01" if extract else "copy_01"
            self.assertIn(name, c.get_names("objects"), w.last_message)
            self.assertEqual(c.count_atoms(name), count)
            self.assertEqual(
                c.count_atoms("model1"), original - (count if extract else 0)
            )
            tree = w.components

            def item():
                return tree.findItems(name, Qt.MatchFlag.MatchRecursive)[0]

            self.assertTrue(w.state["native"])
            self.assertEqual(tree.itemWidget(item(), 1).text(), "聚焦")
            tree.itemWidget(item(), 1).click()
            w.undo()
            item().setCheckState(0, Qt.CheckState.Unchecked)
            QTest.qWait(60)
            self.assertNotIn(name, c.get_names("objects", enabled_only=1))
            w.undo()
            tree.itemWidget(item(), 2).click()
            self.assertNotIn(name, c.get_names("objects"))
            w.undo()
            self.assertEqual(c.count_atoms(name), count)
            w.undo()
            self.assertEqual(c.get_names("objects"), ["model1"])
            self.assertEqual(c.count_atoms("model1"), original)

    def test_translate_and_drag(self):
        import numpy as np
        import tools3d

        w, c = self.window, self.cmd
        sel = self.pick_scopes()["chain"]
        before = c.get_coords(sel)
        rest = c.get_coords("not " + sel)
        direction = before.mean(axis=0) - rest.mean(axis=0)
        for vector in ([10, 0, 0], [0, -10, 0], None):
            self.assertTrue(
                w.native_edit(tools3d.translate, c, sel, vector), w.last_message
            )
            expected = vector if vector else 12 * direction / np.linalg.norm(direction)
            np.testing.assert_allclose(c.get_coords(sel), before + expected, atol=2e-5)
            np.testing.assert_allclose(c.get_coords("not " + sel), rest)
            w.undo()
            np.testing.assert_allclose(c.get_coords(sel), before)
        w.start_drag("model1")
        self.assertTrue(w.drag_bar.isVisible(), w.last_message)
        self.assertEqual(c.get_editor_scheme(), 3)
        w.finish_drag()
        self.assertFalse(w.drag_bar.isVisible())
        self.assertNotEqual(c.get_editor_scheme(), 3)
        w.undo()

    def test_cleanup_and_remove(self):
        import numpy as np
        import tools3d

        w, c = self.window, self.cmd
        scopes = self.pick_scopes()
        residue = scopes["residue"]
        before = c.get_coords("model1")
        other = c.get_coords("not " + residue)
        self.assertFalse(w.native_edit(tools3d.clean_local, c, "model1"))
        self.assertIn("400", w.last_message)
        self.assertFalse(w.history)
        self.assertTrue(w.native_edit(tools3d.clean_local, c, residue), w.last_message)
        np.testing.assert_allclose(c.get_coords("not " + residue), other)
        self.assertEqual(c.get_names("objects"), ["model1"])
        w.undo()
        np.testing.assert_allclose(c.get_coords("model1"), before)
        if not c.count_atoms("solvent"):
            c.pseudoatom("water", resn="HOH", name="O", elem="O")
        for sel in (residue, scopes["chain"], "solvent"):
            count = c.count_atoms(sel)
            self.assertGreater(count, 0)
            self.assertTrue(w.native_edit(c.remove, sel, rescan=True), w.last_message)
            # Atom indices shift after removal. Check the old residue identity.
            target = "model1 and chain B and resi 63" if sel == residue else sel
            self.assertEqual(c.count_atoms(target), 0)
            w.undo()
            self.assertEqual(c.count_atoms(sel), count)

    def test_annotation_and_toggle(self):
        import studio
        import numpy as np

        w, c = self.window, self.cmd
        atom = self.pick_scopes()["atom"]
        for sel, pos in [(atom, c.get_atom_coords(atom)), (None, c.get_position())]:
            text = "B:63 'THR' · 批注"
            with mock.patch.object(
                studio.W.QInputDialog, "getText", return_value=(text, True)
            ):
                w.insert_note(sel)
            self.assertIn("note_1", c.get_names("objects"), w.last_message)
            self.assertEqual(c.count_atoms("note_1 and rep labels"), 1)
            np.testing.assert_allclose(c.get_atom_coords("note_1"), pos, atol=1e-5)
            labels = []
            c.iterate("note_1", "add(label)", space={"add": labels.append})
            self.assertEqual(labels, [text])
            w.undo()
            self.assertNotIn("note_1", c.get_names("objects"))
        self.assertFalse(w.native_menu.isChecked())
        with mock.patch.object(c, "button", wraps=c.button) as button:
            for action in ("menu", "none"):
                w.native_menu.trigger()
                button.assert_called_with("single_right", "none", action)
                self.assertEqual(c.get_setting_int("internal_gui"), 0)

    def test_native_replay(self):
        import tools3d

        w = self.window
        w.command.setText("create comparison, chain C")
        w.execute_command()
        scopes = self.pick_scopes()
        w.split_object(scopes["residue"], False)
        w.split_object(scopes["residue"], True)
        w.native_edit(tools3d.add_note, w.cmd, None, "Study site")
        w.edit_objects(["copy_01"], "disable")
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            self.cmd.save(str(folder / "figure.pse"))
            with pymol2.PyMOL() as engine:
                scene.save_project(
                    engine.cmd, folder, w.state, self.cmd.get_view(), 900, 360, ".cif"
                )
            script = (folder / "figure.pml").read_text(encoding="ascii")
            self.assertIn("load figure.pse", script)
            self.assertNotIn("create comparison", script)
            with pymol2.PyMOL() as engine:
                engine.cmd.load(str(folder / "figure.pse"))
                self.assertEqual(
                    set(engine.cmd.get_names("objects")),
                    {"model1", "comparison", "extract_01", "copy_01", "note_1"},
                )
                self.assertNotIn(
                    "copy_01", engine.cmd.get_names("objects", enabled_only=1)
                )
                self.assertEqual(engine.cmd.count_atoms("note_1 and rep labels"), 1)
                self.assertEqual(engine.cmd.count_atoms("extract_01"), 7)

    def test_bookmarks(self):
        w = self.window
        w.save_view()
        saved = self.cmd.get_view()
        w.standard_view("y")
        self.assertNotEqual(saved, self.cmd.get_view())
        w.recall_view(0)
        for a, b in zip(saved, self.cmd.get_view()):
            self.assertAlmostEqual(a, b, places=4)

    def test_clipboard(self):
        w = self.window
        w.resolutions.actions()[0].trigger()
        clipboard = self.app.clipboard()
        from studio import C

        previous = C.QMimeData()
        data = clipboard.mimeData()
        if data:
            for fmt in data.formats():
                previous.setData(fmt, data.data(fmt))
        try:
            w.copy_image()
            self.assertEqual(clipboard.image().width(), 900, w.last_message)
        finally:
            clipboard.setMimeData(previous)


if __name__ == "__main__":
    unittest.main(verbosity=2)
