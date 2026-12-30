"""Check real launcher command lines with a minimal, non-graphical desk module."""

import os
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

_profile = tempfile.TemporaryDirectory(prefix="desk-test-")
os.environ["LOCALAPPDATA"] = _profile.name

bundle = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(prefix="植研集 便携测试 ") as tmp:
    base = Path(tmp)
    root = base / "runtime"
    root.mkdir()
    for pattern in ["pythonw.exe", "*.dll", "*.pyd", "*.zip", "python313._pth"]:
        for file in (bundle / "runtime").glob(pattern):
            shutil.copy(file, root)
    app = base / "app"
    app.mkdir()
    (app / "desk.py").write_text(
        'import json,sys,pathlib\npathlib.Path("result.json").write_text(json.dumps([str(pathlib.Path.cwd()),sys.argv[1:]]),encoding="utf-8")\n',
        encoding="utf-8",
    )
    sample = str(base / "植物 结构.cif")
    for launcher, args in [
        ("植研集绘图.exe", []),
        ("经典界面.exe", ["--classic"]),
        ("植研集绘图.exe", ["--file", sample]),
    ]:
        shutil.copy(bundle / launcher, base)
        subprocess.run([str(base / launcher), *args[1:]], check=True, timeout=10)
        report = base / "result.json"
        for i in range(80):
            time.sleep(0.1)
            if report.is_file() and report.stat().st_size:
                break
        cwd, received = json.loads(report.read_text(encoding="utf-8"))
        assert Path(cwd).samefile(base) and received == args
        print(launcher, received, "OK")
        time.sleep(0.25)
        report.unlink()
