"""Windows x64. Build with CPython 3.13, Pillow and w64devkit on PATH."""

import hashlib
import json
import shutil
import subprocess
import argparse
import re
import zipfile
from pathlib import Path
from urllib.request import urlopen
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("stage", type=Path)
modes = parser.add_mutually_exclusive_group()
modes.add_argument("--reuse-runtime", type=Path)
modes.add_argument("--refresh", action="store_true")
parser.add_argument("--pack", action="store_true")
args = parser.parse_args()
WEB = HERE.parent / "plantkit"
TMP = args.stage.resolve()
STAGE = TMP / "MoleculeDesk"
RT = STAGE / "runtime"
CACHE = TMP / "wheels"
ARCHIVE = "PlantKit-MoleculeDesk-0.7.2-win-x64.zip"
PINS = [
    (
        "python",
        "3.13.14",
        "90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907",
    ),
    (
        "pymol-open-source",
        "3.2.0a0.post5937",
        "3ff759b8bac0be06bff4e292d4c8f5ef7169911e7a6629a906c82ff6f631c8f8",
    ),
    (
        "numpy",
        "2.4.6",
        "c4fc99836233ea196540b17ab0983aff60ed07941751930f5f4d05bc3b3b7359",
    ),
    (
        "shiboken6",
        "6.10.2",
        "10f3c8c5e1b8bee779346f21c10dbc14cff068f0b0b4e62420c82a6bf36ac2e7",
    ),
    (
        "pyside6-essentials",
        "6.10.2",
        "0741018c2b6395038cad4c41775cfae3f13a409e87995ac9f7d89e5b1fb6b22a",
    ),
]


def dependency(name, version, digest):
    CACHE.mkdir(exist_ok=True, parents=True)
    if name == "python":
        filename = f"python-{version}-embed-amd64.zip"
        url = f"https://www.python.org/ftp/python/{version}/{filename}"
    else:
        stem = name.replace("-", "_")
        abi = (
            "cp39-abi3"
            if name in ("pyside6-essentials", "shiboken6")
            else "cp313-cp313"
        )
        filename = f"{stem}-{version}-{abi}-win_amd64.whl"
        if not (CACHE / filename).exists():
            info = json.load(
                urlopen(f"https://pypi.org/pypi/{name}/{version}/json", timeout=40)
            )
            url = next(
                item["url"] for item in info["urls"] if item["filename"] == filename
            )
    file = CACHE / filename
    if not file.is_file():
        print("Downloading", filename, flush=True)
        with urlopen(url, timeout=120) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(filename)
        file.write_bytes(data)
    if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError(filename + " SHA256")
    return file


def keep(name):
    if name.startswith("PySide6/"):
        part = name.split("/", 1)[1]
        if part.startswith(
            (
                "qml/",
                "translations/",
                "typesystems/",
                "include/",
                "glue/",
                "doc/",
                "examples/",
                "metatypes/",
                "scripts/",
                "support/",
            )
        ):
            return False
        if part.startswith("plugins/"):
            return part.startswith(
                (
                    "plugins/platforms/",
                    "plugins/imageformats/",
                    "plugins/iconengines/",
                    "plugins/styles/",
                    "plugins/platformthemes/",
                )
            )
        if part.endswith((".exe", ".lib", ".pdb", ".pyi")):
            return False
        if part.startswith("Qt") and part.endswith((".dll", ".pyd")):
            lib = part.split(".")[0].removeprefix("Qt").removeprefix("6")
            return lib in (
                "Core",
                "Gui",
                "Widgets",
                "OpenGL",
                "OpenGLWidgets",
                "Network",
                "Svg",
                "SvgWidgets",
                "PrintSupport",
                "UiTools",
                "Xml",
                "Concurrent",
                "Test",
                "Help",
                "Sql",
                "DBus",
                "OpenGLFunctions",
                "Core5Compat",
            )
    return ".data/scripts/" not in name


def make_runtime():
    if RT.exists():
        raise SystemExit(
            "Use a fresh staging directory or --refresh for source-only updates."
        )
    if args.reuse_runtime:
        verify_runtime(args.reuse_runtime)
        shutil.copytree(
            args.reuse_runtime,
            RT,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        return
    packages = [dependency(*p) for p in PINS]
    RT.mkdir(parents=True)
    for package in packages:
        with zipfile.ZipFile(package) as z:
            for file in z.namelist():
                if keep(file):
                    z.extract(file, RT)
    (RT / "python313._pth").write_text("python313.zip\n.\n../app\n", encoding="ascii")


def verify_runtime(root):
    for key in (
        "python.exe",
        "pythonw.exe",
        "python313._pth",
        "pymol/__init__.py",
        "PySide6/__init__.py",
        "PySide6/QtWidgets.pyd",
    ):
        if not (root / key).is_file() or not (root / key).stat().st_size:
            raise ValueError(f"Missing runtime file {key}")


def resources():
    verify_runtime(RT)
    with zipfile.ZipFile(WEB / "handbook/pymol-8wec.zip") as bundle:
        cif = bundle.read("8WEC-assembly1.cif")
        if (
            hashlib.sha256(cif).hexdigest()
            != "cc512602eb825181ee37c54dd2bf9fe77864594ab1bc44e3795930b790cb387f"
        ):
            raise ValueError("8WEC")
        for f in bundle.namelist():
            bundle.extract(f, STAGE / "example")
    shutil.copytree(HERE / "licenses", STAGE / "licenses", dirs_exist_ok=True)
    shutil.copy(RT / "pymol/pymol_path/LICENSE", STAGE / "licenses/PyMOL.txt")
    shutil.copy(RT / "LICENSE.txt", STAGE / "licenses/Python.txt")


def catalog():
    rows = {}
    for code, title in [
        ("8WEC", "MIK2-BAK1-SCOOP12 复合物"),
        ("8WEB", "MIK2 胞外结构域"),
        ("7Y4I", "SPINDLY 与 GDP 复合物"),
    ]:
        rows[code] = dict(
            id=code,
            title=title,
            organism="Arabidopsis thaliana · 拟南芥",
            topic="精选",
            date="",
            offline=code == "8WEC",
        )
    feed = json.loads((WEB / "data/discovery.json").read_text(encoding="utf-8"))
    for row in feed["rows"]:
        for entry in row.get("pdbEntries", []):
            code = entry["pdbId"].upper()
            if re.fullmatch("[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8}", code):
                rows.setdefault(
                    code,
                    dict(
                        id=code,
                        title=row["title"],
                        organism=" / ".join(row.get("organisms", [])),
                        topic=row.get("pdbCategory", "植物与固氮"),
                        date=entry.get(
                            "releaseDate", row.get("firstPublicationDate", "")
                        ),
                        offline=False,
                    ),
                )
    (STAGE / "app/plant_structures.json").write_text(
        json.dumps(list(rows.values()), ensure_ascii=False, indent=2), encoding="utf-8"
    )


def artwork():
    (STAGE / "app/caret.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><path d="M3 5 L7 9 L11 5" stroke="#426e61" stroke-width="1.5" fill="none"/></svg>',
        encoding="ascii",
    )
    img = Image.new("RGBA", (512, 512))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((8, 8, 504, 504), radius=126, fill="#105746")
    nodes = [(121, 279), (249, 188), (392, 249), (267, 383)]
    for i, j in [(0, 1), (1, 2), (1, 3)]:
        draw.line((nodes[i], nodes[j]), fill="#e5ffe7", width=25)
    for (x, y), r, color in zip(
        nodes, [45, 62, 46, 40], ["#a9e8b9", "#f6fff7", "#ffd18b", "#d5f4de"]
    ):
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)
    img.save(
        STAGE / "app/mark.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]
    )
    img.resize((104, 104), Image.Resampling.LANCZOS).save(STAGE / "app/mark.png")


def refresh():
    (STAGE / "app").mkdir(exist_ok=True)
    shutil.copy(HERE / "README.md", STAGE / "README.md")
    for f in (HERE / "src").glob("*.py"):
        shutil.copy(f, STAGE / "app")
    for f in (HERE / "src").glob("*.qss"):
        shutil.copy(f, STAGE / "app")
    if (HERE / "Guide.txt").exists():
        license = (STAGE / "licenses/PyMOL.txt").read_text(encoding="utf-8")
        (STAGE / "使用说明.txt").write_text(
            (HERE / "Guide.txt").read_text(encoding="utf-8") + "\n\n" + license,
            encoding="utf-8-sig",
        )
    catalog()
    artwork()
    (TMP / "icon.rc").write_text(
        '1 ICON "MoleculeDesk/app/mark.ico"\n', encoding="ascii"
    )
    subprocess.run(
        ["windres", "icon.rc", "-O", "coff", "-o", "icon.o"], cwd=TMP, check=True
    )
    # Some MinGW builds pass output filenames through a different ANSI code page.
    # Keep the compiler's target ASCII and copy it via Python's wide Windows APIs.
    shutil.copy(HERE / "src/start.c", TMP / "start.c")
    for name, args in [("植研集绘图.exe", []), ("经典界面.exe", ["-DCLASSIC"])]:
        subprocess.run(
            [
                "gcc",
                "-Os",
                "-s",
                "-municode",
                "-mwindows",
                "-static",
                "-finput-charset=UTF-8",
                *args,
                "start.c",
                "icon.o",
                "-o",
                "launcher.exe",
            ],
            cwd=TMP,
            check=True,
        )
        shutil.copyfile(TMP / "launcher.exe", STAGE / name)
    if {f.name for f in STAGE.glob("*.exe")} != {"植研集绘图.exe", "经典界面.exe"}:
        raise ValueError("Unexpected launcher filenames")


def package():
    output = TMP / ARCHIVE
    with zipfile.ZipFile(
        output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as z:
        for f in sorted(STAGE.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts:
                z.write(f, f.relative_to(TMP).as_posix())
    sha = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(".zip.sha256").write_text(
        sha + "  " + output.name + "\n", encoding="ascii"
    )
    print(output, output.stat().st_size, sha)


if __name__ == "__main__":
    if not args.refresh:
        make_runtime()
    resources()
    refresh()
    if args.pack:
        package()
