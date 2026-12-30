"""Portable application entry point. Run as a module with the private interpreter."""

from pathlib import Path
import sys
import os
import json

ROOT = Path(__file__).resolve().parents[1]


def environment():
    for k in (
        "PYMOL_PATH",
        "PYMOL_DATA",
        "PYMOL_SCRIPTS",
        "PYMOL_HOME",
        "PYMOL_STARTUP",
        "PYMOL_PLUGIN_PATH",
        "QT_PLUGIN_PATH",
        "QT_QPA_PLATFORM_PLUGIN_PATH",
        "QT_API",
        "PYMOL_USE_QOPENGLWIDGET",
        "QT_OPENGL",
    ):
        os.environ.pop(k, None)
    os.environ["PYMOL_PATH"] = str(ROOT / "runtime/pymol/pymol_path")
    os.environ["PYMOL_DATA"] = str(ROOT / "runtime/pymol/pymol_path/data")
    os.environ["QT_API"] = "pyside6"
    os.environ["QT_OPENGL"] = "desktop"
    os.environ["PYMOL_USE_QOPENGLWIDGET"] = "1"
    os.environ["OPENBLAS_NUM_THREADS"] = "1"


def run():
    if sys.argv[1:] == ["--mcp"]:
        import mcp_server

        return mcp_server.serve()
    environment()
    import pymol

    if "--render" in sys.argv:
        import scene
        import pymol2

        job = json.load(sys.stdin)
        with pymol2.PyMOL() as engine:
            scene.save_project(engine.cmd, Path("."), **job)
        return 0
    if "--classic" in sys.argv:
        files = []
        if sys.argv[1:] == ["--classic", "--project"] and Path("figure.pse").is_file():
            files.append("figure.pse")
        return pymol.launch(["pymol", "-k", *files])
    import studio

    return studio.launch(
        Path(sys.argv[2]) if len(sys.argv) == 3 and sys.argv[1] == "--file" else None
    )


if __name__ == "__main__":
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w")
    try:
        sys.exit(run())
    except Exception as exc:
        if "--render" in sys.argv or not sys.executable.lower().endswith("pythonw.exe"):
            raise
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            0,
            "无法启动。请先完整解压，确认系统为 Windows 10/11 x64，显卡驱动支持 OpenGL。\n\n"
            + str(exc)[:600],
            "植研集 · 分子绘图",
            16,
        )
        sys.exit(1)
