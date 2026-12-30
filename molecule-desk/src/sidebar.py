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
        elif self.glyph == "help":
            path.addEllipse(C.QPointF(0, 0), 7.5, 7.5)
            path.moveTo(-2.2, -2.3)
            path.cubicTo(-1.9, -5.4, 2.4, -5.1, 2.4, -2.3)
            path.cubicTo(2.4, -0.6, 0, -0.7, 0, 1.2)
            p.drawPoint(C.QPointF(0, 4))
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


class CapabilitiesDialog(W.QDialog):
    sections = (
        (
            "结构检索与远缘比对",
            (
                "/搜基因比对 查拟南芥 BAK1，叠合实验结构与预测模型。",
                "/搜基因比对 用 cealign 叠合两份结构，报告 RMSD 和覆盖范围。",
            ),
        ),
        (
            "结合面与点突变分析",
            (
                "/结合面 画出 C 链与 A、B 链的接触，标出候选氢键和盐桥。",
                "/点突变 比较 B:THR63 突变为 Trp 前的接触与突变后的空间碰撞。",
            ),
        ),
        (
            "结构域精绘与视觉自审",
            (
                "/结构域分色 将 A 链 50–180、181–320 分别画成蓝色和橙色，其余淡化。",
                "/顶刊插画 画白底黑边插画，比较三个角度，保留无遮挡的全景。",
            ),
        ),
        (
            "置信度诊断与多机位出图",
            (
                "/置信度诊断 列出各链平均 pLDDT 和低于 70 的连续区段。",
                "/多视角组图 保存全景和结合面特写机位，分别导出 300 dpi PNG。",
            ),
        ),
    )

    def __init__(self, owner):
        import agent

        super().__init__(owner)
        self.setWindowTitle("Bio-Codex 能力与示例速查")
        self.setObjectName("gallery")
        self.example = ""
        self.setMinimumWidth(540)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(18, 14, 18, 14)
        layout.setSpacing(9)
        top = W.QHBoxLayout()
        layout.addLayout(top)
        line(top, self.windowTitle(), "heading")
        top.addStretch()
        line(top, "填入后可编辑，回车发送", "description")
        for heading, prompts in self.sections:
            section = W.QFrame()
            section.setObjectName("card")
            layout.addWidget(section)
            group = W.QVBoxLayout(section)
            group.setContentsMargins(12, 8, 10, 8)
            group.setSpacing(3)
            line(group, heading, "caption")
            for prompt in prompts:
                row = W.QHBoxLayout()
                group.addLayout(row)
                line(row, prompt, "example")
                row.addStretch()
                fill = W.QPushButton("填入")
                fill.setObjectName("inline")
                fill.setCursor(Qt.PointingHandCursor)
                fill.setAccessibleName("填入 " + prompt)
                fill.clicked.connect(lambda _, text=prompt: self.choose(text))
                row.addWidget(fill)
        footer = W.QHBoxLayout()
        layout.addLayout(footer)
        tools = W.QPushButton(f"{len(agent.TOOLS)} 个内置 PyMOL MCP 工具  ▾")
        tools.setObjectName("chip")
        tools.setCursor(Qt.PointingHandCursor)
        menu = W.QMenu(tools)
        for name, title in agent.TITLES.items():
            menu.addAction(f"{title}    {name}")
        tools.setMenu(menu)
        footer.addWidget(tools)
        footer.addStretch()
        line(
            footer, f"在线模型 · 单轮最大工具步数：{owner.max_rounds} 步", "description"
        )

    def choose(self, text):
        self.example = text
        self.accept()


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
        self.descriptions = {}
        for cmd, (_, desc, _) in bio_skills.SKILLS.items():
            item = W.QPushButton()
            item.setObjectName("option")
            item.setFixedHeight(34)
            item.setCursor(Qt.PointingHandCursor)
            item.setFocusPolicy(Qt.NoFocus)
            item.setAccessibleName(cmd + " " + desc)
            item.setCheckable(True)
            item.clicked.connect(lambda _, c=cmd: self.chosen.emit(c))
            item.installEventFilter(self)
            layout.addWidget(item)
            row = W.QHBoxLayout(item)
            row.setContentsMargins(9, 0, 6, 0)
            line(row, cmd, "commandName").setFixedWidth(77)
            description = line(row, desc, "description")
            self.descriptions[cmd] = description
            description.setSizePolicy(
                W.QSizePolicy.Ignored, W.QSizePolicy.Preferred
            )
            item.setToolTip(desc)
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
        height = self.layout().sizeHint().height()
        self.setGeometry(rect.x(), rect.y() - height - 5, rect.width(), height)
        for cmd in self.matches:
            desc = self.descriptions[cmd]
            desc.setText(desc.fontMetrics().elidedText(
                bio_skills.SKILLS[cmd][1], Qt.ElideRight, rect.width() - 113
            ))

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
