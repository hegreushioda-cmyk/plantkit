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
    assert window.canvas.height() >= 0.8 * window.canvas.parentWidget().height()
    assert not window.hud_bar.isVisible() and not window.sequence.isVisible()
    assert not window.command.isVisible() and not window.log_area.isVisible()
    assert not window.download.isVisible()
    assert not window.edit_dest.isEnabled() and not window.open_dest.isEnabled()
    assert [a.data() for a in window.resolutions.actions()] == [900, 1800, 3000, 4500]
    assert window.resolutions.checkedAction().data() == 1800
    assert window.style_box.count() == len(s.scene.STYLES)
    assert window.style_box.currentData() == "cartoon"
    window.sequence_btn.click()
    assert window.sequence.isVisible() and window.site.isVisible()
    window.select_residue(window.sequence.item(20))
    assert window.hud_bar.isVisible()
    window.sequence_btn.click()
    assert window.hud_bar.isVisible() and not window.sequence.isVisible()
    window.hud_buttons[-1].click()
    assert not window.hud_bar.isVisible() and not window.state["selected"]
    window.scheme.activated.emit(window.scheme.findData("uniform"))
    assert window.state["color_mode"] == "uniform"
    window.scheme.activated.emit(window.scheme.findText("恢复默认分色"))
    assert window.scheme.currentData() == "chain"
    assert window.state["colors"]["B"] == "#4085ca"
    window.save_view()
    assert window.views.actions()[0].text() == "机位 1"
    window.views.actions()[0].trigger()
    window.granularity.actions()[1].trigger()
    assert window.cmd.get_setting_int("mouse_selection_mode") == 2
    window.granularity.actions()[0].trigger()
    assert window.cmd.get_setting_int("mouse_selection_mode") == 1
    window.open_search()
    dialog = window.gene_dialog
    assert dialog.tabs.count() == 2 and dialog.tabs.currentIndex() == 0
    dialog.tabs.setCurrentIndex(1)
    dialog.library_search.setText("8WEC")
    dialog.library_search.returnPressed.emit()
    assert not dialog.isVisible() and window.state["kind"] == "内置示例"
    assert not window.views.actions()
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
    window.command_shortcut.activated.emit()
    assert window.command.isVisible() and not window.log_area.isVisible()
    window.log_btn.click()
    assert window.log_area.isVisible()
    assert "load source1.cif" in window.log.toPlainText()
    window.command_btn.click()
    assert not window.command.isVisible() and not window.log_area.isVisible()
    assert not window.log_timer.isActive()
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
    try:
        s.agent.execute(
            window, "apply_visual_actions", {"actions": [{"script": "quit"}]}
        )
    except ValueError:
        pass
    else:
        raise AssertionError("Unexpected executable model action")
    assert window.state == previous and window.cmd.get_view() == previous_view
    before = window.snapshot()
    s.agent.execute(
        window,
        "apply_visual_actions",
        {"actions": [{"style": "cartoon", "bg": "black"}]},
    )
    window.remember(before)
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
    window.style_box.activated.emit(window.style_box.findData("surface"))
    window.segments["bg"]["black"].click()
    C.QTimer.singleShot(1200, surface)


def surface():
    window.grab().save(str(dst / "surface.png"))
    assert window.state["style"] == "surface" and window.state["bg"] == "black"
    assert window.style_box.currentData() == "surface"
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
    assert window.edit_dest.isEnabled() and window.open_dest.isEnabled()
    assert window.edit_dest in window.more.menu().actions()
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
