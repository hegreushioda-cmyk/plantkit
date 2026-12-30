"""AlphaFold predicted aligned error, indexed by sequence position."""

import numpy as np
from PySide6 import QtCore as C, QtGui as G, QtWidgets as W


def heatmap(matrix):
    stops = [[13, 108, 69], [141, 211, 163], [244, 247, 245]]
    lut = np.array(
        [np.interp(np.arange(301), [0, 150, 300], c) for c in zip(*stops)],
        dtype=np.uint8,
    ).T
    rgb = np.ascontiguousarray(lut[np.rint(matrix * 10).clip(0, 300).astype(np.int16)])
    n = len(matrix)
    return G.QImage(rgb.data, n, n, 3 * n, G.QImage.Format.Format_RGB888).copy()


class Heatmap(W.QWidget):
    selected = C.Signal(int, int, int, int)
    hovered = C.Signal(str)

    def __init__(self, matrix):
        super().__init__()
        self.matrix = matrix
        self.image = heatmap(matrix)
        self.setMouseTracking(True)
        self.setMinimumSize(340, 340)
        self.start = self.end = None

    def bounds(self):
        side = min(self.width(), self.height()) - 72
        return C.QRect((self.width() - side) // 2 + 12, 22, side, side)

    def cell(self, point):
        b = self.bounds()
        n = len(self.matrix)
        return tuple(
            max(0, min(n - 1, offset * n // b.width()))
            for offset in (point.x() - b.x(), point.y() - b.y())
        )

    def paintEvent(self, event):
        p = G.QPainter(self)
        b = self.bounds()
        p.drawImage(b, self.image)
        p.setPen(G.QColor("#245642"))
        n = len(self.matrix)
        for i in sorted({round(x * (n - 1) / 5) for x in range(6)}):
            shift = round((i + 0.5) * b.width() / n)
            p.drawText(
                b.left() - 45,
                b.top() + shift - 10,
                40,
                20,
                C.Qt.AlignRight | C.Qt.AlignVCenter,
                str(i + 1),
            )
            p.drawText(
                b.left() + shift - 20,
                b.bottom() + 4,
                40,
                22,
                C.Qt.AlignCenter,
                str(i + 1),
            )
        if self.start is not None:
            p.setPen(G.QPen(G.QColor("#ee7133"), 2))
            p.drawRect(C.QRect(self.start, self.end).normalized().intersected(b))
        p.end()

    def mousePressEvent(self, ev):
        if ev.button() == C.Qt.LeftButton and self.bounds().contains(
            ev.position().toPoint()
        ):
            self.start = self.end = ev.position().toPoint()
            self.update()

    def mouseMoveEvent(self, ev):
        x, y = self.cell(ev.position().toPoint())
        self.hovered.emit(f"残基 {x + 1} ↔ {y + 1}  ·  误差 {self.matrix[y, x]:.1f} Å")
        if ev.buttons() & C.Qt.LeftButton and self.start is not None:
            self.end = ev.position().toPoint()
            self.update()

    def mouseReleaseEvent(self, ev):
        if self.start is not None and ev.button() == C.Qt.LeftButton:
            self.end = ev.position().toPoint()
            x, y = self.cell(self.start)
            u, v = self.cell(self.end)
            self.selected.emit(
                min(x, u) + 1, max(x, u) + 1, min(y, v) + 1, max(y, v) + 1
            )
            self.update()


def show_panel(window, acc, matrix, *, linked=True):
    dialog = W.QDialog(window)
    dialog.setAttribute(C.Qt.WA_DeleteOnClose)
    dialog.setWindowTitle(f"{acc} · AlphaFold 预测对齐误差")
    dialog.resize(530, 590)
    layout = W.QVBoxLayout(dialog)
    title = W.QLabel(
        "点击或框选两个轴上的残基范围，同步至三维选区"
        if linked
        else "无法确认模型位置映射，仅显示热图"
    )
    layout.addWidget(title)
    plot = Heatmap(matrix)
    layout.addWidget(plot, 1)
    plot.hovered.connect(title.setText)
    if linked:
        plot.selected.connect(window.select_pae)
    scale = W.QLabel()
    scale.setStyleSheet(
        "padding:6px; background:qlineargradient(x1:0,y1:0,x2:1,y2:0,stop:0 #0d6c45,stop:0.5 #8dd3a3,stop:1 #f4f7f5)"
    )
    scale.setText(
        '<span style="color:white">0 Å · 低误差</span>　　　　　　　　　　高误差 · 30+ Å'
    )
    layout.addWidget(scale)
    dialog.show()
    return dialog
