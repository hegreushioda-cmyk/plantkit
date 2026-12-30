"""Launch the real Qt client without stealing keyboard focus. Only open our own PSE."""

import os
import tempfile
import sys
import traceback
from pathlib import Path

_profile = tempfile.TemporaryDirectory(prefix="desk-test-")
os.environ["LOCALAPPDATA"] = _profile.name

import desk

desk.environment()
from pmg_qt import pymol_qt_gui as gui
from pymol.Qt import QtCore as C

dst = Path(sys.argv[1]).resolve()
project = Path((dst / "project.txt").read_text(encoding="utf-8"))
log = (dst / "classic.log").open("w", encoding="utf-8", buffering=1)


def snap():
    try:
        w = gui.window
        w.grab().save(str(dst / "classic.png"))
        print(
            "classic:",
            w.pymolwidget.isValid(),
            w.cmd.get_chains("model1 and polymer"),
            w.cmd.get_scene_list(),
            file=log,
        )
        assert w.pymolwidget.isValid()
        assert (
            w.cmd.get_chains("model1 and polymer") == list("ABC")
            and "overview" in w.cmd.get_scene_list()
        )
        print("OK", file=log)
        C.QCoreApplication.quit()
    except BaseException:
        traceback.print_exc(file=log)
        os._exit(2)


def check():
    try:
        assert gui.window.cmd.get_names() == ["model1"]
        C.QTimer.singleShot(650, snap)
    except BaseException:
        traceback.print_exc(file=log)
        os._exit(2)


original = gui.PyMOLQtGUI.show


def hidden(self):
    self.setAttribute(C.Qt.WidgetAttribute.WA_ShowWithoutActivating)
    self.setWindowOpacity(0)
    original(self)
    C.QTimer.singleShot(500, check)
    C.QTimer.singleShot(12000, lambda: os._exit(4))


gui.PyMOLQtGUI.show = hidden
gui.PyMOLQtGUI.raise_ = lambda self: None
os.chdir(project)
sys.argv = ["desk", "--classic", "--project"]
desk.run()
