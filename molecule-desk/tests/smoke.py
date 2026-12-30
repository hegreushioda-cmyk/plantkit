"""Integration smoke test with a real, transparent native OpenGL window."""

import sys
import os
import tempfile
import traceback
from pathlib import Path

_profile = tempfile.TemporaryDirectory(prefix="desk-test-")
os.environ["LOCALAPPDATA"] = _profile.name

import desk

desk.environment()
import studio as s
from studio import C, G

dst = Path(sys.argv[1]).resolve()
dst.mkdir(exist_ok=True, parents=True)
log = (dst / "test.log").open("w", encoding="utf-8", buffering=1)


def write(*args):
    print(*args, file=log, flush=True)


def fail(*args):
    traceback.print_exception(*args, file=log)
    log.flush()
    os._exit(2)


sys.excepthook = fail
app = s.create_app()
window = s.Studio()
window.setWindowOpacity(0)
window.setAttribute(s.Qt.WidgetAttribute.WA_ShowWithoutActivating)
window.resize(1230, 795)
window.show()
sys.excepthook = fail


def capture():
    write(
        "OpenGL",
        window.canvas.isValid(),
        window.canvas.fb_scale,
        "state",
        list(window.state or {}),
        window.last_message,
    )
    write(
        "canvas:",
        window.canvas.size(),
        window.cmd.get_viewport(),
        window.cmd.get_renderer(),
    )
    window.grab().save(str(dst / "main.png"))
    assert window.components.topLevelItem(0).childCount() == 3
    assert window.components.topLevelItem(1).childCount() == 23
    assert window.sequence.count() > 600
    window.tabs.setCurrentIndex(1)
    window.grab().save(str(dst / "components.png"))
    window.tabs.setCurrentIndex(0)
    assert window.apply({"preset": "pocket"})
    assert window.cmd.count_atoms("polymer and rep sticks") > 0
    window.undo()
    assert window.apply(
        {
            "actions": [
                {"turn": {"axis": "z", "angle": 10}},
                {"chain_visibility": {"C": False}},
            ]
        }
    )
    assert not window.cmd.count_atoms("model1 and polymer and chain C and visible")
    window.undo()
    window.open_file(s.SAMPLE, compare=True)
    assert window.state["alignment"] and window.state["alignment"]["atoms"] > 1000, (
        window.last_message
    )
    window.toggle2.click()
    assert not window.state["show_model2"]
    window.remove_compare()
    window.open_file(s.SAMPLE)
    window.toggle_log()
    assert "load source1.cif" in window.log.toPlainText()
    window.toggle_log()
    window.canvas.grabFramebuffer().save(str(dst / "gl.png"))
    assert window.state and list(window.state["colors"]) == ["A", "B", "C"]
    assert window.canvas.isValid()
    window.prompt.setPlainText("把 B 链换成浅蓝，向右旋转 20 度，透明背景")
    view = window.cmd.get_view()
    window.run_btn.click()
    write("prompt =>", window.last_message, window.state["bg"])
    assert (
        window.state["colors"]["B"] == "#8bcdf6" and window.state["bg"] == "transparent"
    )
    assert window.cmd.get_view() != view
    window.undo_btn.click()
    assert window.state["bg"] == "white" and window.state["colors"]["B"] == "#4085ca"
    # A provider can propose styling, never executable instructions.
    from copy import deepcopy

    previous = deepcopy(window.state)
    previous_view = window.cmd.get_view()
    assert not window.apply(
        {
            "actions": [
                {"bg": "black"},
                {"turn": {"axis": "y", "angle": 25}},
                {"zoom_target": "model2"},
            ]
        }
    )
    assert previous_view == window.cmd.get_view() and window.state == previous
    assert not window.apply(
        {
            "actions": [
                {"bg": "black"},
                {"turn": {"axis": "z", "angle": 18}},
                {
                    "highlight_residues": {
                        "chain": "A",
                        "resi": "999999",
                        "zoom": True,
                        "sticks": False,
                    }
                },
            ]
        }
    )
    assert window.state == previous and window.cmd.get_color_tuple(
        window.cmd.get("bg_rgb")
    ) == (1, 1, 1)
    assert all(
        abs(a - b) < 0.0001 for a, b in zip(previous_view, window.cmd.get_view())
    )
    window.process_reply({"script": "quit"})
    assert window.state == previous
    assert window.last_error
    window.process_reply({"style": "cartoon", "bg": "black"})
    assert window.state["bg"] == "black"
    window.undo()
    window.resize(970, 644)
    C.QTimer.singleShot(400, small)


def small():
    window.grab().save(str(dst / "small.png"))
    write(
        "small",
        window.size(),
        window.sizeHint(),
        window.minimumSizeHint(),
        window.canvas.size(),
        window.cmd.get_viewport(),
    )
    window.segments["style"]["surface"].click()
    window.segments["bg"]["black"].click()
    C.QTimer.singleShot(1200, surface)


def surface():
    window.grab().save(str(dst / "surface.png"))
    assert window.state["style"] == "surface" and window.state["bg"] == "black"
    window.undo()
    window.undo()
    testfile = dst / "我的结构 1.mmcif"
    testfile.write_bytes(s.SAMPLE.read_bytes())
    window.open_file(testfile)
    assert window.name.toolTip() == str(testfile)
    window.prompt.setPlainText("把 B 链换成浅蓝，向右旋转 20 度，透明背景")
    window.submit()
    window.export(dst)
    C.QTimer.singleShot(100, wait_done)


def wait_done():
    if window.job:
        C.QTimer.singleShot(100, wait_done)
        return
    write(window.last_message, window.last_folder)
    assert window.last_folder and (window.last_folder / "figure.png").exists()
    image = G.QImage(str(window.last_folder / "figure.png"))
    write("render", image.size(), image.hasAlphaChannel(), image.pixelColor(0, 0))
    assert image.width() == 1800 and image.pixelColor(0, 0).alpha() == 0
    (dst / "project.txt").write_text(str(window.last_folder), encoding="utf-8")
    assert window.edit_dest.isVisible()
    window.grab().save(str(dst / "exported.png"))
    window.open_file(window.last_folder / "figure.pse", trusted=True)
    assert window.state["session"] and window.state["bg"] == "transparent", (
        window.last_message
    )
    assert window.apply({"style": "sticks"})
    window.undo()
    assert window.state["session"] and window.cmd.count_atoms("rep cartoon") > 0
    write("OK")
    window.close()
    app.quit()


C.QTimer.singleShot(1300, capture)
C.QTimer.singleShot(40000, lambda: os._exit(3))
app.exec()
