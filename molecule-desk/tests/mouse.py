"""Exercise PyMOL picking and rotation on a real Qt OpenGL surface."""

import ctypes
import faulthandler
import os
import tempfile
import sys
import traceback
from pathlib import Path

_profile = tempfile.TemporaryDirectory(prefix="desk-test-")
os.environ["LOCALAPPDATA"] = _profile.name

import desk

desk.environment()
from studio import C, Qt, Studio, create_app
from PySide6.QtTest import QTest

out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
log = (out / "mouse.log").open("w", encoding="utf-8", buffering=1)
ctypes.windll.kernel32.SetErrorMode(
    0x8003
)  # No modal Windows crash dialog in the test.
faulthandler.dump_traceback_later(40, file=log, exit=True)


def fail(*args):
    traceback.print_exception(*args, file=log)
    os._exit(2)


if sys.stdout is None:
    sys.stdout = sys.stderr = open(os.devnull, "w")
sys.excepthook = fail
app = create_app()
window = Studio()
window.setWindowOpacity(0)
window.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
window.show()
sys.excepthook = fail
canvas = window.canvas


def gesture(pt, drag, right=False):
    view = window.cmd.get_view()
    print("drag" if drag else "click", pt, file=log)
    left, plain = Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier
    if right:
        left = Qt.MouseButton.RightButton
    QTest.mouseMove(canvas, pt, 12)
    QTest.mousePress(canvas, left, plain, pt)
    QTest.qWait(58)
    if drag:
        for _ in range(26):
            pt = pt + C.QPoint(3, 2)
            QTest.mouseMove(canvas, pt, 7)
    QTest.mouseRelease(canvas, left, plain, pt)
    # Single-click picking is deferred. Wait past the double-click interval
    # and require another real frame before considering the gesture complete.
    QTest.qWait(410)
    print("pick", window.state.get("selected"), window.cmd.get_names(), file=log)
    if right and not drag:
        assert window.menu and window.menu.isVisible()
        assert "居中聚焦选区" in [a.text() for a in window.menu.actions()]
        window.menu.close()
        window.menu = None
        QTest.qWait(300)
    else:
        assert window.menu is None
    frames = []
    connection = canvas.frameSwapped.connect(lambda: frames.append(True))
    canvas.update()
    try:
        for _ in range(100):
            QTest.qWait(10)
            if frames:
                break
        assert frames, "Canvas did not present another frame"
    finally:
        C.QObject.disconnect(connection)
    print("dragged", canvas.dragged, view[11], window.cmd.get_view()[11], file=log)
    assert (window.cmd.get_view() != view) == drag
    assert "model1" in window.cmd.get_names("objects")


def check():
    assert canvas.isValid() and window.state
    faulthandler.enable(file=log)
    for size in (None, (1230, 795), (970, 644)):
        if size:
            window.resize(*size)
            QTest.qWait(350)
        print(canvas.size(), canvas.devicePixelRatioF(), file=log)
        assert window.cmd.get_setting_int("auto_show_selections") == 1
        window.fit_btn.click()
        QTest.qWait(120)
        frame = canvas.grabFramebuffer()
        cx, cy = frame.width() // 2, frame.height() // 2
        # Choose a visible cartoon pixel, never empty space between chains.
        pt = next(
            (x, y)
            for y in range(cy, cy + 70)
            for x in range(cx - 70, cx + 70)
            if all(frame.pixelColor(x + i, y).green() < 190 for i in range(-2, 3))
        )
        point = C.QPoint(*(round(v / canvas.devicePixelRatioF()) for v in pt))
        window.clear_selection()
        gesture(point, False)
        assert window.state["selected"]["atoms"] > 1
        assert window.sequence.selectedItems() and not window.sequence.isVisible()
        assert window.hud_bar.isVisible()
        assert canvas.grabFramebuffer().size() == frame.size()
        assert window.apply({"selection": {"label": True}})
        QTest.qWait(230)
        labeled = canvas.grabFramebuffer()
        assert any(
            labeled.pixelColor(x, y).green() < 190
            for x in range(0, labeled.width(), 8)
            for y in range(0, labeled.height(), 8)
        ), "Empty frame after label"
        window.undo()
        QTest.qWait(250)
        gesture(point, False, True)
        if not size:
            window.measure.setChecked(True)
            gesture(point, False)
            assert window.first_atom
            pt2 = next(
                (x, y)
                for y in range(cy, cy + 70)
                for x in range(cx + 75, cx + 190)
                if all(frame.pixelColor(x + i, y).green() < 190 for i in range(-2, 3))
            )
            gesture(
                C.QPoint(*(round(v / canvas.devicePixelRatioF()) for v in pt2)), False
            )
            assert "dist_01" in window.cmd.get_names("objects"), window.last_message
            window.clear_distances()
            window.clear_selection()
        gesture(point, True, True)
        gesture(point + C.QPoint(1, 1), True)
        gesture(C.QPoint(15, 60), False)
        assert not window.hud_bar.isVisible() and not window.state["selected"]
        gesture(point, False)
    window.fit_btn.click()
    QTest.qWait(150)
    assert window.undo_btn.isEnabled()
    print("OK", file=log)
    window.close()
    app.quit()


C.QTimer.singleShot(1450, check)
app.exec()
faulthandler.cancel_dump_traceback_later()
