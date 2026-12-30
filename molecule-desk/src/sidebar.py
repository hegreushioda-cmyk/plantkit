"""Small Qt controls for the Bio-Codex panel."""

from PySide6 import QtCore as C, QtGui as G, QtWidgets as W
from PySide6.QtCore import Qt
import bio_skills


class IconButton(W.QPushButton):
    def __init__(self, layout, glyph, title, callback, size=28):
        super().__init__()
        self.glyph = glyph
        self.setFixedSize(size, size)
        self.setCursor(Qt.PointingHandCursor)
        self.setAccessibleName(title)
        self.setToolTip(title)
        self.clicked.connect(callback)
        layout.addWidget(self)

    def paintEvent(self, event):
        p = G.QPainter(self)
        p.setRenderHint(G.QPainter.Antialiasing)
        active = self.underMouse() or self.hasFocus()
        if not self.isEnabled():
            p.setOpacity(0.4)
        elif active:
            p.setPen(Qt.NoPen)
            p.setBrush(G.QColor("#eef5f1"))
            p.drawRoundedRect(self.rect(), 7, 7)
        p.translate(self.width() / 2, self.height() / 2)
        pen = G.QPen(G.QColor("#105544" if active else "#4b665c"), 1.6)
        pen.setCapStyle(Qt.RoundCap)
        pen.setJoinStyle(Qt.RoundJoin)
        p.setPen(pen)
        p.setBrush(Qt.NoBrush)
        path = G.QPainterPath()
        if self.glyph == "history":
            path.arcMoveTo(-7, -7, 14, 14, 175)
            path.arcTo(-7, -7, 14, 14, 175, -310)
            path.moveTo(-7, -5)
            path.lineTo(-7, -0.6)
            path.lineTo(-3, -0.6)
            path.moveTo(0, -3.6)
            path.lineTo(0, 0)
            path.lineTo(2.8, 1.8)
        elif self.glyph == "plus":
            path.moveTo(0, -6.5)
            path.lineTo(0, 6.5)
            path.moveTo(-6.5, 0)
            path.lineTo(6.5, 0)
        elif self.glyph == "settings":
            for y, x in ((-4, 3), (4, -3)):
                path.moveTo(-7, y)
                path.lineTo(x - 2.3, y)
                path.addEllipse(C.QPointF(x, y), 2.3, 2.3)
                path.moveTo(x + 2.3, y)
                path.lineTo(7, y)
        elif self.glyph == "clip":
            p.rotate(40)
            path.moveTo(4.6, -3)
            path.lineTo(4.6, 3)
            path.arcTo(-4.6, -1.6, 9.2, 9.2, 0, -180)
            path.lineTo(-4.6, -5)
            path.arcTo(-4.6, -8.3, 6.6, 6.6, 180, -180)
            path.lineTo(2, 3)
            path.arcTo(-2, 1, 4, 4, 0, -180)
            path.lineTo(-2, -4.5)
        p.drawPath(path)
        p.end()


def line(layout, value, role):
    obj = W.QLabel(value)
    obj.setTextFormat(Qt.PlainText)
    obj.setObjectName(role)
    obj.setAttribute(Qt.WA_TransparentForMouseEvents)
    layout.addWidget(obj)
    obj.ensurePolished()
    return obj


class SkillPalette(W.QFrame):
    chosen = C.Signal(str)

    def __init__(self, composer):
        super().__init__(composer.parentWidget())
        self.composer = composer
        composer.installEventFilter(self)
        self.setObjectName("palette")
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(5, 5, 5, 5)
        layout.setSpacing(1)
        self.rows = {}
        self.matches = []
        for cmd, (_, desc, _) in bio_skills.SKILLS.items():
            item = W.QPushButton()
            item.setObjectName("option")
            item.setFixedHeight(32)
            item.setCursor(Qt.PointingHandCursor)
            item.setFocusPolicy(Qt.NoFocus)
            item.setAccessibleName(cmd + " " + desc)
            item.setCheckable(True)
            item.clicked.connect(lambda _, c=cmd: self.chosen.emit(c))
            item.installEventFilter(self)
            layout.addWidget(item)
            row = W.QHBoxLayout(item)
            row.setContentsMargins(9, 0, 6, 0)
            line(row, cmd, "commandName").setFixedWidth(80)
            line(row, desc, "description").setSizePolicy(
                W.QSizePolicy.Ignored, W.QSizePolicy.Preferred
            )
            self.rows[cmd] = item
        self.hide()

    def eventFilter(self, obj, event):
        if obj is self.composer and event.type() in (C.QEvent.Move, C.QEvent.Resize):
            if self.isVisible():
                self.reposition()
        elif event.type() == C.QEvent.Enter:
            for i, cmd in enumerate(self.matches):
                if obj is self.rows[cmd]:
                    self.select(i)
        return False

    def reposition(self):
        rect = self.composer.geometry()
        height = 9 + 33 * len(self.matches)
        self.setGeometry(rect.x(), rect.y() - height - 5, rect.width(), height)

    def present(self, query=""):
        self.matches = [
            cmd for cmd, (_, desc, _) in bio_skills.SKILLS.items()
            if query in cmd or query in desc
        ]
        if not self.matches:
            self.hide()
            return
        for cmd, item in self.rows.items():
            item.setVisible(cmd in self.matches)
        self.select(0)
        self.reposition()
        self.show()
        self.raise_()

    def select(self, index):
        self.index = index % len(self.matches)
        for cmd, item in self.rows.items():
            item.setChecked(cmd == self.matches[self.index])

    def handle(self, key):
        if key in (Qt.Key_Up, Qt.Key_Down):
            self.select(self.index + (1 if key == Qt.Key_Down else -1))
        elif key in (Qt.Key_Enter, Qt.Key_Return, Qt.Key_Tab):
            self.chosen.emit(self.matches[self.index])
        elif key == Qt.Key_Escape:
            self.hide()
        else:
            return False
        return True


class HistoryPopup(W.QFrame):
    selected = C.Signal(object)
    remove = C.Signal(str)

    def __init__(self, parent):
        super().__init__(parent, Qt.Popup | Qt.FramelessWindowHint)
        self.setObjectName("palette")
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(8, 6, 8, 8)
        layout.setSpacing(4)
        top = W.QHBoxLayout()
        top.setContentsMargins(6, 0, 0, 0)
        layout.addLayout(top)
        line(top, "历史会话", "historyTitle")
        top.addStretch()
        self.clear_btn = W.QPushButton("清空")
        self.clear_btn.setObjectName("quiet")
        self.clear_btn.setCursor(Qt.PointingHandCursor)
        self.clear_btn.clicked.connect(lambda: self.remove.emit(""))
        top.addWidget(self.clear_btn)
        self.scroll = W.QScrollArea()
        self.scroll.setFrameShape(W.QFrame.NoFrame)
        self.scroll.setWidgetResizable(True)
        self.scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        layout.addWidget(self.scroll)

    def populate(self, sessions, active):
        content = W.QWidget()
        content.setObjectName("historyList")
        layout = W.QVBoxLayout(content)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(2)
        self.clear_btn.setEnabled(bool(sessions))
        if not sessions:
            line(layout, "暂无历史会话，提问后自动保存", "description").setAlignment(Qt.AlignCenter)
        for session in sessions:
            sid = session["id"]
            row = W.QHBoxLayout()
            row.setSpacing(2)
            layout.addLayout(row)
            item = W.QPushButton()
            item.setObjectName("option")
            item.setCheckable(True)
            item.setChecked(sid == active)
            item.setFixedHeight(48)
            item.setCursor(Qt.PointingHandCursor)
            item.setAccessibleName(session["title"])
            item.clicked.connect(lambda _, s=session: self.selected.emit(s))
            row.addWidget(item, 1)
            lines = W.QVBoxLayout(item)
            lines.setContentsMargins(7, 4, 3, 4)
            lines.setSpacing(1)
            title = line(lines, "", "historyTitle")
            title.setText(title.fontMetrics().elidedText(session["title"], Qt.ElideRight, 257))
            meta = line(lines, "", "historyMeta")
            tail = f" · {len(session['turns'])} 轮 · {session['updated']}"
            fm = meta.fontMetrics()
            meta.setText(fm.elidedText(session["structure"], Qt.ElideRight, 257 - fm.horizontalAdvance(tail)) + tail)
            delete = W.QPushButton("×")
            delete.setFixedSize(24, 24)
            delete.setToolTip("删除会话")
            delete.setCursor(Qt.PointingHandCursor)
            delete.setObjectName("quiet")
            delete.clicked.connect(lambda _, key=sid: self.remove.emit(key))
            row.addWidget(delete)
        self.scroll.setWidget(content)
        self.setFixedSize(334, min(356, 54 + 50 * max(1, len(sessions))))

    def present(self, anchor):
        pos = anchor.mapToGlobal(C.QPoint(anchor.width() - self.width(), anchor.height() + 5))
        area = anchor.screen().availableGeometry()
        pos.setX(max(area.left(), min(pos.x(), area.right() - self.width())))
        pos.setY(max(area.top(), min(pos.y(), area.bottom() - self.height())))
        self.move(pos)
        self.show()
