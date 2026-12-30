"""Exercise PyMOL picking and rotation on a real Qt OpenGL surface."""

import ctypes
import faulthandler
import os
import sys
import traceback
from pathlib import Path

import desk

desk.environment()
from studio import C, Qt, Studio, create_app
from PySide6.QtTest import QTest

out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
os.environ["LOCALAPPDATA"] = str(out / "_appdata")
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


def gesture(pt, drag):
    view = window.cmd.get_view()
    print("drag" if drag else "click", pt, file=log)
    left, plain = Qt.MouseButton.LeftButton, Qt.KeyboardModifier.NoModifier
    QTest.mouseMove(canvas, pt, 12)
    QTest.mousePress(canvas, left, plain, pt)
    QTest.qWait(58)
    if drag:
        for _ in range(26):
            pt += C.QPoint(3, 2)
            QTest.mouseMove(canvas, pt, 7)
    QTest.mouseRelease(canvas, left, plain, pt)
    # Single-click picking is deferred. Wait past the double-click interval
    # and require another real frame before considering the gesture complete.
    QTest.qWait(410)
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
        point = canvas.rect().center() + C.QPoint(13, -3)
        gesture(point, False)
        gesture(point + C.QPoint(1, 1), True)
        gesture(C.QPoint(15, 15), False)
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
