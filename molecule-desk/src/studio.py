import json
import os
import time
import tempfile
import subprocess
import ctypes
from pathlib import Path
import pymol
from pymol.Qt import QtWidgets as W, QtGui as G, QtCore as C
from pmg_qt.pymol_gl_widget import PyMOLGLWidget
import scene
import structures
import assistant_api

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "example/8WEC-assembly1.cif"
Qt = C.Qt


def row(parent=None, gap=8):
    layout = W.QHBoxLayout(parent)
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(gap)
    return layout


def box(layout, name, horizontal=False, margin=18, gap=10, stretch=0):
    frame = W.QFrame()
    frame.setObjectName(name)
    contents = (W.QHBoxLayout if horizontal else W.QVBoxLayout)(frame)
    contents.setContentsMargins(margin, margin, margin, margin)
    contents.setSpacing(gap)
    layout.addWidget(frame, stretch)
    return contents


def label(layout, text, role="", stretch=0):
    obj = W.QLabel(text)
    obj.setTextFormat(Qt.TextFormat.PlainText)
    obj.setObjectName(role)
    layout.addWidget(obj, stretch)
    return obj


def button(layout, text, callback, role="", stretch=0, tip=""):
    obj = W.QPushButton(text)
    obj.setObjectName(role)
    obj.setCursor(Qt.CursorShape.PointingHandCursor)
    obj.setAutoDefault(False)
    if callback:
        obj.clicked.connect(lambda _=False: callback())
    if tip:
        obj.setToolTip(tip)
    layout.addWidget(obj, stretch)
    return obj


def rule(layout):
    bar = W.QFrame()
    bar.setObjectName("rule")
    layout.addWidget(bar)


def icon(color):
    pix = G.QPixmap(32, 32)
    pix.fill(Qt.GlobalColor.transparent)
    painter = G.QPainter(pix)
    painter.setRenderHint(G.QPainter.RenderHint.Antialiasing)
    painter.setPen(G.QPen(G.QColor("#d4dfda"), 1))
    painter.setBrush(G.QColor(color))
    painter.drawEllipse(2, 2, 28, 28)
    painter.end()
    return G.QIcon(pix)


def repaint_role(obj, name):
    obj.setObjectName(name)
    obj.style().unpolish(obj)
    obj.style().polish(obj)


class Prompt(W.QPlainTextEdit):
    submit = C.Signal()

    def keyPressEvent(self, ev):
        if (
            ev.key() in (Qt.Key.Key_Enter, Qt.Key.Key_Return)
            and not ev.modifiers() & Qt.KeyboardModifier.ShiftModifier
        ):
            self.submit.emit()
        else:
            super().keyPressEvent(ev)


class ModelRequest(C.QThread):
    result = C.Signal(object)

    def __init__(self, config, message, parent):
        super().__init__(parent)
        self.config, self.message = config, message
        self.context = assistant_api.build_scene_context(parent.state)
        self.history = parent.chat[:]

    def run(self):
        try:
            self.result.emit(
                assistant_api.request_plan(
                    self.config, self.message, self.context, self.history
                )
            )
        except Exception as exc:
            self.result.emit(exc)
        finally:
            self.config = None


class FetchRequest(C.QThread):
    result = C.Signal(object)

    def __init__(self, code, compare, parent):
        super().__init__(parent)
        self.code, self.compare = code, compare

    def run(self):
        try:
            self.result.emit((*structures.fetch(self.code), self.compare))
        except Exception as exc:
            self.result.emit(exc)


class Canvas(PyMOLGLWidget):
    def initializeGL(self):
        super().initializeGL()
        handle = self.window().windowHandle()
        if handle:
            self.updateFbScale(handle)

    def wheelEvent(self, ev):
        if ev.angleDelta().y():
            self.cmd.move(
                "z",
                self.cmd.get_view()[11] * (-0.08 if ev.angleDelta().y() > 0 else 0.08),
            )
            self.update()
        ev.accept()

    def mousePressEvent(self, ev, state=0):
        if ev.modifiers() != Qt.KeyboardModifier.NoModifier:
            return
        super().mousePressEvent(ev, state)


class Studio(W.QWidget):
    def __init__(self, path=None):
        super().__init__()
        self.initial_file = path or SAMPLE
        self.chat = []
        self.setWindowTitle("植研集  ·  分子绘图 0.2.0")
        self.setObjectName("root")
        self.setMinimumSize(970, 580)
        s = W.QApplication.primaryScreen().availableGeometry()
        self.resize(min(1280, s.width() - 48), min(820, s.height() - 58))
        saved, enabled = assistant_api.load_state()
        self.config = saved if (saved and enabled) else None
        self.request = None
        self.job = None
        self.last_folder = None
        self.state = None
        self.history = []
        self.segments = {}
        self.make_ui()
        self.cmd = self.canvas.cmd
        self.setAcceptDrops(True)
        self.canvas.setAcceptDrops(False)
        C.QTimer.singleShot(140, self.started)

    def make_ui(self):
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        top = box(layout, "top", True, 0, 10)
        top.setContentsMargins(22, 12, 22, 12)
        mark = label(top, "")
        mark.setPixmap(
            G.QPixmap(str(ROOT / "app/mark.png")).scaled(
                36,
                36,
                Qt.AspectRatioMode.KeepAspectRatio,
                Qt.TransformationMode.SmoothTransformation,
            )
        )
        label(top, "植研集", "title")
        label(top, "  /  ", "small")
        label(top, "分子绘图", "heading")
        label(top, "0.2.0", "tag")
        top.addStretch()
        button(top, "使用说明", lambda: os.startfile(ROOT / "使用说明.txt"), "quiet")
        button(
            top,
            "经典界面",
            lambda: os.startfile(ROOT / "经典界面.exe"),
            "quiet",
            tip="另开一个空白的开源 PyMOL 窗口",
        )
        self.sample = button(top, "植物结构库", self.library, "light")
        button(top, "在线获取", self.online)
        button(top, "载入对比结构", lambda: self.choose(True))
        self.browse = button(
            top,
            "＋  打开结构",
            self.choose,
            "primary",
            tip="选择本地结构、配体、会话或脚本，也可拖入窗口",
        )
        body = row(None, 16)
        body.setContentsMargins(20, 18, 20, 18)
        layout.addLayout(body, 1)
        left = box(body, "card", margin=16, gap=10, stretch=1)
        line = row()
        left.addLayout(line)
        self.name = label(line, "准备画布…", "heading")
        self.name.setSizePolicy(
            W.QSizePolicy.Policy.Ignored, W.QSizePolicy.Policy.Preferred
        )
        line.setStretch(0, 1)
        self.meta = label(line, "", "small")
        self.undo_btn = button(
            line, "撤销", self.undo, "quiet", tip="撤销上一次助手或按钮操作  Ctrl+Z"
        )
        self.undo_btn.setDisabled(True)
        self.fit_btn = button(
            line, "复位视角", lambda: self.apply({"fit": True}), "quiet"
        )
        rule(left)
        self.canvas = Canvas(self)
        self.canvas.setMinimumSize(260, 160)
        self.canvas.setSizePolicy(
            W.QSizePolicy.Policy.Ignored, W.QSizePolicy.Policy.Ignored
        )
        left.addWidget(self.canvas, 1)
        self.compare_bar = W.QFrame()
        line = row(self.compare_bar)
        self.compare_info = label(line, "", "tag", 1)
        button(line, "叠合比对", lambda: self.apply({"align_models": True}), "chip")
        self.toggle2 = button(
            line,
            "隐藏对比",
            lambda: self.apply({"show_model2": not self.state["show_model2"]}),
            "chip",
        )
        button(line, "移除", self.remove_compare, "quiet")
        left.addWidget(self.compare_bar)
        self.compare_bar.hide()
        self.legend = label(left, "", "tag")
        self.legend.hide()
        tools = row()
        left.addLayout(tools)
        label(tools, "左键旋转 · 滚轮缩放 · 中键平移", "small", 1)
        self.axis = W.QComboBox()
        self.axis.addItems(["X 轴", "Y 轴", "Z 轴"])
        self.axis.setCurrentIndex(1)
        tools.addWidget(self.axis)
        for angle in (-15, 15):
            button(
                tools,
                f"{angle:+}°",
                lambda a=angle: self.apply(
                    {"turn": {"axis": "xyz"[self.axis.currentIndex()], "angle": a}}
                ),
                "chip",
            )
        button(tools, "命令记录", self.toggle_log, "mode", tip="展开 PyMOL 命令记录")
        self.log_area = W.QFrame()
        log = row(self.log_area)
        self.log = W.QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setAccessibleName("PyMOL 命令记录")
        self.log.setLineWrapMode(W.QPlainTextEdit.LineWrapMode.NoWrap)
        self.log.setFixedHeight(110)
        log.addWidget(self.log, 1)
        button(log, "复制命令", self.copy_log, "chip")
        left.addWidget(self.log_area)
        self.log_area.hide()
        self.log_timer = C.QTimer(self)
        self.log_timer.timeout.connect(self.update_log)
        rule(left)
        line = row()
        left.addLayout(line)
        self.chain = W.QComboBox()
        self.chain.currentIndexChanged.connect(self.populate_sequence)
        self.chain.setMinimumWidth(80)
        line.addWidget(self.chain)
        self.sequence = W.QListWidget()
        self.sequence.setFlow(W.QListView.Flow.LeftToRight)
        self.sequence.setHorizontalScrollMode(
            W.QAbstractItemView.ScrollMode.ScrollPerPixel
        )
        self.sequence.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.sequence.setFixedHeight(58)
        self.sequence.itemClicked.connect(
            lambda x: self.site.setText(x.data(Qt.ItemDataRole.UserRole))
        )
        line.addWidget(self.sequence, 1)
        line = row(None, 5)
        left.addLayout(line)
        self.site = W.QLineEdit()
        self.site.setPlaceholderText("A:120-135 或 125,148")
        self.site.returnPressed.connect(lambda: self.highlight("sticks"))
        line.addWidget(self.site, 1)
        for title, action in [
            ("高亮棒状", "sticks"),
            ("标注残基", "label"),
            ("聚焦位点", "zoom"),
        ]:
            button(line, title, lambda a=action: self.highlight(a), "chip")
        button(
            line,
            "清除",
            lambda: self.apply({"clear_highlights": True}),
            "quiet",
            tip="清除高亮与标注",
        )
        scroller = W.QScrollArea()
        scroller.setFrameShape(W.QFrame.Shape.NoFrame)
        scroller.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroller.setWidgetResizable(True)
        scroller.setFixedWidth(346)
        scroller.setStyleSheet("QScrollArea {background:transparent;}")
        scroller.viewport().setAutoFillBackground(False)
        body.addWidget(scroller)
        panel = W.QFrame()
        panel.setObjectName("card")
        side = W.QVBoxLayout(panel)
        side.setContentsMargins(18, 18, 18, 18)
        side.setSpacing(10)
        scroller.setWidget(panel)
        self.panel = side
        head = row()
        side.addLayout(head)
        label(head, "绘图助手", "heading", 1)
        button(head, "清空对话", self.clear_chat, "quiet")
        self.mode = button(
            head,
            "离线指令  ∨",
            self.settings,
            "mode",
            tip="选择离线指令或连接自己的模型",
        )
        self.sync_mode()
        self.prompt = Prompt()
        self.prompt.setPlaceholderText("例如，B 链换成浅蓝，向右转 20 度")
        self.prompt.setFixedHeight(78)
        self.prompt.submit.connect(self.submit)
        side.addWidget(self.prompt)
        chips = row(None, 6)
        side.addLayout(chips)
        for title, query in [
            ("白底分色", "白底，按链着色，视角复位"),
            ("浅蓝 B 链", "B 链改成浅蓝色"),
            ("透明底", "透明背景"),
        ]:
            button(
                chips,
                title,
                lambda q=query: self.prompt.setPlainText(q),
                "chip",
                1,
                query,
            )
        self.run_btn = button(
            side,
            "应用指令   ↵",
            self.submit,
            "light",
            tip="按回车应用，Shift + 回车换行",
        )
        self.reply = label(side, "正在载入 8WEC 示例…", "response")
        self.reply.setWordWrap(True)
        self.reply.setFixedHeight(36)
        rule(side)
        self.tabs = W.QTabWidget()
        side.addWidget(self.tabs, 1)
        for title in ("外观", "结构组分", "论文模板"):
            widget = W.QWidget()
            self.tabs.addTab(widget, title)
            target = W.QVBoxLayout(widget)
            target.setContentsMargins(2, 12, 2, 2)
            target.setSpacing(6)
            if title == "外观":
                self.panel = target
                self.make_segments("显示样式", "style", scene.STYLES)
                self.make_segments("背景", "bg", scene.BG)
                line = row()
                target.addLayout(line)
                label(line, "着色", "caption")
                self.scheme = W.QComboBox()
                self.scheme.addItems(list(scene.MODES))
                self.scheme.textActivated.connect(
                    lambda text: self.apply({"color_mode": scene.MODES[text]})
                )
                line.addWidget(self.scheme, 1)
                self.color_row = row(None, 5)
                target.addLayout(self.color_row)
                target.addStretch()
            elif title == "结构组分":
                self.components = W.QTreeWidget()
                self.components.setHeaderHidden(True)
                self.components.setIndentation(12)
                self.components.setColumnCount(3)
                self.components.header().setStretchLastSection(False)
                self.components.header().setSectionResizeMode(
                    0, W.QHeaderView.ResizeMode.Stretch
                )
                self.components.setColumnWidth(1, 36)
                self.components.setColumnWidth(2, 72)
                self.components.setMinimumHeight(170)
                self.components.itemChanged.connect(self.toggle_component)
                target.addWidget(self.components, 1)
                line = row(None, 5)
                target.addLayout(line)
                self.radius = W.QDoubleSpinBox()
                self.radius.setRange(3.5, 5)
                self.radius.setDecimals(1)
                self.radius.setSingleStep(0.1)
                self.radius.setValue(4)
                self.radius.setSuffix(" Å")
                line.addWidget(self.radius)
                self.hb = W.QCheckBox("氢键")
                self.labels = W.QCheckBox("标注")
                for check in (self.hb, self.labels):
                    check.setChecked(True)
                    line.addWidget(check)
                button(
                    line, "清除口袋", lambda: self.apply({"clear_pocket": True}), "chip"
                )
            else:
                label(target, "一键应用到当前结构", "small")
                for title, preset in scene.PRESETS.items():
                    button(
                        target,
                        title,
                        lambda v=preset: self.apply({"preset": v}),
                        "light",
                    )
                target.addStretch()
        self.panel = side
        rule(side)
        exp = row()
        side.addLayout(exp)
        label(exp, "导出宽度", "caption")
        exp.addStretch()
        self.size_box = W.QComboBox()
        self.size_box.setMinimumWidth(174)
        for size in (900, 1800, 3000, 4500):
            self.size_box.addItem(f"{size:,} px   ·   300 dpi", size)
        self.size_box.setCurrentIndex(1)
        exp.addWidget(self.size_box)
        self.export_btn = button(side, "导出图片与工程", self.choose_folder, "primary")
        self.results = row()
        side.addLayout(self.results)
        self.open_dest = button(
            self.results,
            "PNG 图片  ·  PSE 会话  ·  PML 脚本",
            self.open_last,
            "quiet",
            1,
        )
        self.edit_dest = button(
            self.results,
            "继续编辑  ↗",
            self.edit_last,
            "quiet",
            1,
            "在经典界面打开刚导出的会话",
        )
        self.edit_dest.hide()
        self.open_dest.setToolTip("按画布比例渲染，另附一份结构文件。")
        self.open_dest.setCursor(Qt.CursorShape.ArrowCursor)
        self.shortcut = G.QShortcut(G.QKeySequence("Ctrl+Z"), self)
        self.shortcut.activated.connect(self.undo)
        self.shortcut_open = G.QShortcut(G.QKeySequence("Ctrl+O"), self)
        self.shortcut_open.activated.connect(self.choose)

    def make_segments(self, title, key, options):
        label(self.panel, title, "caption")
        line = row(None, 5)
        self.panel.addLayout(line)
        self.segments[key] = {}
        for i, (title, value) in enumerate(options.items()):
            if i == 3:
                line = row(None, 5)
                self.panel.addLayout(line)
            btn = button(
                line, title, lambda v=value: self.apply({key: v}), "segment", 1
            )
            btn.setCheckable(True)
            self.segments[key][value] = btn

    def resizeEvent(self, event):
        super().resizeEvent(event)
        if hasattr(self, "panel"):
            small = event.size().height() < 735
            self.panel.setSpacing(4 if small else 7)
            self.prompt.setFixedHeight(48 if small else 60)
            self.panel.setContentsMargins(
                14 if small else 18,
                8 if small else 12,
                14 if small else 18,
                8 if small else 12,
            )

    def started(self):
        if not self.canvas.isValid():
            self.message("画布无法启动，请检查 OpenGL 显卡驱动。", True)
            return
        self.configure()
        self.open_file(self.initial_file)
        if not self.state and self.initial_file != SAMPLE:
            error = self.reply.text()
            self.open_file(SAMPLE)
            self.message(error, True)

    def configure(self):
        self.cmd.set("internal_gui", 0)
        self.cmd.set("internal_feedback", 0)
        self.cmd.set("auto_show_selections", 0)
        self.cmd.set("auto_zoom", 0)
        self.cmd.set("animation", 0)
        self.cmd.set("mouse_selection_mode", 1)
        self.cmd.config_mouse("three_button_viewing")

    def message(self, text, error=False):
        text = str(text).replace("\n", " ")[:400]
        repaint_role(self.reply, "error" if error else "response")
        self.reply.setText(text if len(text) <= 39 else text[:37] + "…")
        self.reply.setToolTip(text)

    def toggle_log(self):
        self.log_area.setVisible(self.log_area.isHidden())
        if self.log_area.isHidden():
            self.log_timer.stop()
        else:
            self.update_log()
            self.log_timer.start(400)

    def update_log(self):
        if not self.state:
            return
        width = self.size_box.currentData()
        height = round(width * self.canvas.height() / self.canvas.width())
        txt = scene.script(self.state, self.cmd.get_view(), self.ext, width, height)
        if self.log.toPlainText() != txt:
            self.log.setPlainText(txt)

    def copy_log(self):
        self.update_log()
        W.QApplication.clipboard().setText(self.log.toPlainText())
        self.message("已复制。请在导出的工程目录内回放。")

    def populate_sequence(self):
        self.sequence.clear()
        if not self.state:
            return
        c = self.chain.currentData()
        for resi, letter in self.state["sequence"].get(c, {}).items():
            item = W.QListWidgetItem(f"{letter}\n{resi}")
            item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item.setData(Qt.ItemDataRole.UserRole, resi)
            self.sequence.addItem(item)

    def highlight(self, action):
        text = self.site.text().strip().replace("：", ":")
        chain = self.chain.currentData()
        if ":" in text:
            chain, text = text.split(":", 1)
        self.apply(
            {
                "highlight_residues": dict(
                    chain=chain,
                    resi=text,
                    sticks=action == "sticks",
                    label=action == "label",
                    zoom=action == "zoom",
                )
            }
        )

    def toggle_component(self, item, col):
        data = item.data(0, Qt.ItemDataRole.UserRole)
        if not data:
            return
        key, value = data
        show = item.checkState(0) == Qt.CheckState.Checked
        if key == "chain_visibility":
            show = {value: show}
        elif key == "ligand_visibility":
            show = {"index": value, "visible": show}
        C.QTimer.singleShot(0, lambda: self.apply({key: show}))

    def draw_components(self):
        tree = self.components
        pos = tree.verticalScrollBar().value()
        expanded = [
            tree.topLevelItem(i).isExpanded() for i in range(tree.topLevelItemCount())
        ]
        tree.blockSignals(True)
        tree.clear()

        def add(parent, title, key=None, val=None, visible=False):
            item = W.QTreeWidgetItem(parent, [title])
            item.setToolTip(0, title)
            if key:
                item.setData(0, Qt.ItemDataRole.UserRole, (key, val))
                item.setCheckState(
                    0, Qt.CheckState.Checked if visible else Qt.CheckState.Unchecked
                )
            return item

        def control(item, col, title, callback, color=None):
            obj = W.QPushButton(title)
            obj.setObjectName("chip")
            obj.clicked.connect(lambda: callback())
            if color:
                obj.setIcon(icon(color))
            tree.setItemWidget(item, col, obj)

        s = self.state
        root = add(tree, f"聚合物链  ·  {len(s['colors']) if s['polymer'] else 0}")
        for c, col in s["colors"].items():
            if not s["polymer"]:
                break
            item = add(
                root,
                f"{c or '无名'}   {len(s['sequence'][c])} 残基",
                "chain_visibility",
                c,
                s["visible"][c],
            )
            control(item, 1, "", lambda c=c: self.recolor(c), col)
            control(item, 2, "聚焦", lambda c=c: self.apply({"zoom_target": c}))
        lig = add(tree, f"配体与辅因子  ·  {len(s['ligands'])}")
        for i, g in enumerate(s["ligands"]):
            item = add(
                lig,
                f"{g['resn']} {g['chain']}:{g['resi']} · {len(g['indices'])} 原子",
                "ligand_visibility",
                i,
                g["visible"],
            )
            control(
                item,
                2,
                "口袋特写",
                lambda i=i: self.apply(
                    {
                        "pocket": dict(
                            ligand=i,
                            radius=self.radius.value(),
                            hbonds=self.hb.isChecked(),
                            labels=self.labels.isChecked(),
                        )
                    }
                ),
            )
        for name, key in [("金属 / 无机离子", "ions"), ("水分子", "waters")]:
            add(
                tree, f"{name}  ·  {s[key]} 原子", "show_" + key, None, s["show_" + key]
            )
        if self.ext == ".pse":
            group = add(tree, "会话对象")
            for obj in self.cmd.get_names("objects"):
                add(group, obj)
        root.setExpanded(expanded[0] if expanded else True)
        lig.setExpanded(expanded[1] if len(expanded) > 1 else True)
        tree.verticalScrollBar().setValue(pos)
        tree.blockSignals(False)

    def choose(self, compare=False):
        if self.request:
            return
        formats = " ".join(
            "*" + x
            for x in structures.SUFFIXES
            if not compare or x not in (".pse", ".pml")
        )
        name, _ = W.QFileDialog.getOpenFileName(
            self,
            "载入对比结构" if compare else "打开结构文件",
            "",
            f"结构文件 ({formats})",
        )
        if name:
            self.open_file(Path(name), compare=compare)

    def library(self):
        if self.request:
            return
        dialog = W.QDialog(self)
        dialog.setWindowTitle("植研集植物结构库")
        dialog.resize(760, 510)
        v = W.QVBoxLayout(dialog)
        search = W.QLineEdit()
        search.setPlaceholderText("搜索 PDB 编号、物种、主题或关键词")
        v.addWidget(search)
        table = W.QTreeWidget()
        table.setHeaderLabels(["PDB", "结构名称", "物种", "主题", "发布日期"])
        table.setRootIsDecorated(False)
        table.setColumnWidth(0, 85)
        table.setColumnWidth(1, 260)
        table.setColumnWidth(2, 140)
        table.setColumnWidth(3, 140)
        v.addWidget(table)
        entries = json.loads(
            (ROOT / "app/plant_structures.json").read_text(encoding="utf-8")
        )
        for rec in entries:
            item = W.QTreeWidgetItem(
                table, [rec[k] for k in ("id", "title", "organism", "topic", "date")]
            )
            if rec["offline"]:
                item.setText(0, rec["id"] + " 离线")
            for j in range(5):
                item.setToolTip(j, item.text(j))

        def filter_rows(text):
            first = None
            for i, r in enumerate(entries):
                item = table.topLevelItem(i)
                item.setHidden(
                    text.lower() not in " ".join(map(str, r.values())).lower()
                )
                if first is None and not item.isHidden():
                    first = item
            table.setCurrentItem(first)

        search.textChanged.connect(filter_rows)
        filter_rows("")
        line = row()
        v.addLayout(line)
        label(line, "8WEC 已内置，其他结构从 RCSB 下载。", "small", 1)
        compare = W.QCheckBox("作为对比结构")
        line.addWidget(compare)
        button(line, "载入结构", dialog.accept, "primary")
        table.itemDoubleClicked.connect(dialog.accept)
        if dialog.exec() and table.currentItem():
            r = entries[table.indexOfTopLevelItem(table.currentItem())]
            if r["offline"]:
                self.open_file(SAMPLE, compare=compare.isChecked())
            else:
                self.online(r["id"], compare.isChecked())

    def online(self, code=None, compare=False):
        if self.request:
            return
        if code is None:
            code, ok = W.QInputDialog.getText(
                self,
                "在线获取结构",
                "输入 RCSB PDB 编号或 UniProt 登录号\n例如 8WEB、Q94F62 或 AF-Q94F62-F1",
            )
            if not ok:
                return
        self.message("正在获取结构…")
        self.request = FetchRequest(code, compare, self)
        self.request.result.connect(self.fetched)
        self.request.finished.connect(self.end_request)
        self.request.start()

    def fetched(self, result):
        if isinstance(result, Exception):
            self.message("下载失败，请检查编号与网络。" + str(result), True)
            return
        data, title, kind, compare = result
        self.install(data, ".cif", title, kind, compare)

    def preview(self, path, data):
        dialog = W.QDialog(self)
        dialog.resize(700, 480)
        dialog.setWindowTitle("PML 只读预览 · 不执行脚本")
        v = W.QVBoxLayout(dialog)
        view = W.QPlainTextEdit()
        view.setReadOnly(True)
        view.setPlainText(data.decode("utf-8-sig", "replace"))
        v.addWidget(view)

        def classic():
            subprocess.Popen(
                [
                    str(ROOT / "runtime/pythonw.exe"),
                    "-I",
                    "-B",
                    "-X",
                    "utf8",
                    "-m",
                    "desk",
                    "--classic",
                ],
                cwd=path.parent,
            )
            dialog.accept()

        button(v, "在经典界面中打开工作目录", classic)
        dialog.exec()

    def dragEnterEvent(self, event):
        urls = event.mimeData().urls()
        if len(urls) == 1 and urls[0].isLocalFile():
            event.acceptProposedAction()

    def dropEvent(self, event):
        self.open_file(Path(event.mimeData().urls()[0].toLocalFile()))
        event.acceptProposedAction()

    def open_file(self, path, *, compare=False, trusted=False):
        if self.request:
            return
        try:
            data, ext = structures.read_local(path)
            if ext == ".pml":
                return self.preview(path, data)
            if ext == ".pse" and not trusted:
                if (
                    W.QMessageBox.question(
                        self,
                        "确认来源",
                        "PSE 会话可能包含可执行内容。仅打开可信文件，继续吗？",
                        W.QMessageBox.Yes | W.QMessageBox.No,
                        W.QMessageBox.No,
                    )
                    != W.QMessageBox.Yes
                ):
                    return
            title = "8WEC   ·   MIK2–BAK1–SCOOP12" if path == SAMPLE else path.name
            self.install(
                data,
                ext,
                title,
                "内置示例" if path == SAMPLE else "本地 " + ext[1:].upper(),
                compare,
                path,
            )
        except Exception as err:
            self.message("无法载入。" + str(err), True)

    def install(self, data, ext, title, kind, compare, path=None):
        W.QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        old = None
        try:
            old = self.cmd.get_session() if self.state else None
            with tempfile.TemporaryDirectory() as d:
                local = Path(d) / ("source" + ext)
                local.write_bytes(data)
                if compare:
                    scene.require(self.state and ext != ".pse", "请先载入主结构。")
                    self.cmd.delete("model2")
                    scene.load_structure(self.cmd, local, "model2")
                    new = dict(
                        self.state,
                        model2=True,
                        show_model2=True,
                        ext2=ext,
                        alignment=None,
                        title2=title,
                    )
                    new = scene.change(new, {"align_models": True})
                    new["alignment"] = scene.align(self.cmd)
                    scene.paint(self.cmd, new)
                    self.data2 = data
                else:
                    self.cmd.reinitialize()
                    self.configure()
                    new = scene.load_structure(self.cmd, local, trusted=True)
                    new.update(
                        title=title if not path or path == SAMPLE else kind, kind=kind
                    )
                    if ext == ".pse":
                        self.configure()
                        self.cmd.save(str(local))
                        data = local.read_bytes()
                    else:
                        if kind == "AlphaFold":
                            new["color_mode"] = "plddt"
                        scene.paint(self.cmd, new)
                        scene.fit(self.cmd, new)
                    self.data, self.ext, self.data2 = data, ext, None
                    self.name.setText(title[:30] + ("…" if len(title) > 30 else ""))
                    self.name.setToolTip(str(path or title))
                    self.meta.setText(f"{self.cmd.count_atoms('model1'):,} 原子")
                    self.site.clear()
                    self.chain.clear()
                    for c in new["colors"]:
                        if new["polymer"]:
                            self.chain.addItem((c or "无名") + " 链", c)
            self.state = new
            self.history.clear()
            self.chat.clear()
            self.populate_sequence()
            self.refresh()
            self.message(
                ("已叠合 · " + title)
                if compare
                else (
                    "保留原会话视图，外观操作作用于 model1。"
                    if ext == ".pse"
                    else f"{kind}  ·  {len(new['ligands'])} 个配体，可在「结构组分」查看。"
                )
            )
        except Exception as err:
            if old:
                self.cmd.set_session(old)
            self.message("无法载入。" + str(err), True)
        finally:
            W.QApplication.restoreOverrideCursor()

    def remove_compare(self):
        self.cmd.delete("model2")
        self.state = dict(
            self.state, model2=False, show_model2=False, alignment=None, ext2=None
        )
        self.data2 = None
        self.history.clear()
        self.refresh()

    def refresh(self):
        s = self.state
        for key, buttons in self.segments.items():
            for value, obj in buttons.items():
                obj.setChecked(s[key] == value)
        self.undo_btn.setEnabled(bool(self.history))
        self.scheme.setCurrentIndex(list(scene.MODES.values()).index(s["color_mode"]))
        while self.color_row.count():
            item = self.color_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if len(s["colors"]) <= 4:
            for c, col in s["colors"].items():
                b = button(
                    self.color_row, c or "无名", lambda c=c: self.recolor(c), "chip", 1
                )
                b.setIcon(icon(col))
        button(
            self.color_row, "恢复分色", lambda: self.apply({"by_chain": True}), "quiet"
        )
        legend = {
            "plddt": "pLDDT   深蓝 >90   ·   浅蓝 70–90   ·   黄 50–70   ·   橙 <50",
            "ss": "二级结构    红 · 螺旋     金 · 折叠     绿 · 环区",
        }.get(s["color_mode"])
        self.legend.setText(legend or "")
        self.legend.setVisible(bool(legend))
        self.compare_bar.setVisible(s["model2"])
        a = s["alignment"]
        self.compare_info.setText(
            f"{a['method'].upper()}   RMSD {a['rmsd']:.3f} Å   ·   {a['atoms']} 个原子"
            if a
            else "对比结构 · model2"
        )
        self.compare_info.setToolTip(s.get("title2", "model2"))
        self.toggle2.setText("隐藏对比" if s["show_model2"] else "显示对比")
        if s["pocket"]:
            self.radius.setValue(s["pocket"]["radius"])
            self.hb.setChecked(s["pocket"]["hbonds"])
            self.labels.setChecked(s["pocket"]["labels"])
        self.draw_components()
        self.canvas.update()

    def recolor(self, chain):
        col = W.QColorDialog.getColor(
            G.QColor(self.state["colors"][chain]), self, "修改链颜色"
        )
        if col.isValid():
            self.apply({"colors": {chain: col.name()}})

    def apply(self, plan):
        if not self.state:
            return False
        try:
            new, views = scene.transition(self.state, plan)
            for h in new["highlights"]:
                scene.require(
                    self.cmd.count_atoms(scene.site_sel(h)),
                    "当前结构没有该位点的坐标。",
                )
        except Exception as err:
            self.message(str(err), True)
            self.refresh()
            return False
        snapshot = (
            self.cmd.get_session()
            if self.state["session"] and not new["session"] or ("align",) in views
            else None
        )
        before = self.state, self.cmd.get_view(), snapshot
        try:
            if self.state != new:
                scene.paint(self.cmd, new)
            scene.run_views(self.cmd, new, views)
            self.state = new
            self.refresh()
            self.history = (self.history + [before])[-40:]
            self.undo_btn.setEnabled(True)
            self.message(
                plan.get("reply")
                or (
                    "白底预览，PNG 透明。"
                    if new["bg"] == "transparent"
                    else "已应用，可按 Ctrl+Z 撤销。"
                )
            )
            return True
        except Exception as err:
            self.restore(before)
            self.message(str(err), True)
            return False

    def restore(self, before):
        self.state, view, snapshot = before
        if snapshot:
            self.cmd.set_session(snapshot)
        else:
            scene.paint(self.cmd, self.state)
        self.cmd.set_view(view, animate=0)
        self.refresh()

    def undo(self):
        if self.history:
            self.restore(self.history.pop())
            self.message("已撤销上一次绘图操作。")

    def clear_chat(self):
        if self.request:
            return
        self.chat.clear()
        self.prompt.clear()
        self.message("对话已清空。")

    def sync_mode(self):
        self.mode.setText("模型已启用  ∨" if self.config else "离线指令  ∨")
        self.mode.setProperty("connected", bool(self.config))
        self.mode.setToolTip(
            f"已连接在线模型：{self.config[1]}（点击修改或切回离线）"
            if self.config
            else "选择离线指令或连接自己的模型"
        )
        repaint_role(self.mode, "mode")

    def settings(self):
        dialog = W.QDialog(self)
        dialog.setWindowTitle("助手模式")
        dialog.setMinimumWidth(440)
        v = W.QVBoxLayout(dialog)
        v.setContentsMargins(22, 20, 22, 20)
        v.setSpacing(10)
        label(v, "离线指令或自选模型", "heading")
        label(
            v,
            "启用后发送指令、最近六轮对话与场景摘要（链、配体及样式）。\n不发送原子坐标、图片和本地路径。",
            "small",
        )
        saved = assistant_api.load_settings()
        base, model, key = self.config or saved or ("", "", "")
        inputs = []
        for title, value, hint in [
            ("服务地址", base, "https://…/v1 或 http://127.0.0.1:端口/v1"),
            ("模型名称", model, "填写服务支持的模型 ID"),
            ("API Key", key, "仅本次使用，允许留空"),
        ]:
            label(v, title, "caption")
            item = W.QLineEdit(value)
            item.setPlaceholderText(hint)
            v.addWidget(item)
            inputs.append(item)
        inputs[2].setEchoMode(W.QLineEdit.EchoMode.Password)
        inputs[0].textEdited.connect(lambda _: inputs[2].clear())
        remember = W.QCheckBox("记住配置（下次启动默认自动连接）")
        remember.setChecked(True if saved is None else True)
        remember_key = W.QCheckBox("在此电脑记住 API Key（Windows 加密）")
        remember_key.setChecked(True if saved is None else bool(saved[2]))
        remember_key.setEnabled(remember.isChecked())
        remember.toggled.connect(remember_key.setEnabled)
        v.addWidget(remember)
        v.addWidget(remember_key)
        note = label(v, "兼容 Chat Completions。服务商可能收取费用。", "small")
        actions = row()
        v.addLayout(actions)

        def finish(enable):
            if enable:
                proposed = tuple(i.text().strip() for i in inputs)
                try:
                    assistant_api.endpoint(proposed[0])
                    if not proposed[1]:
                        raise ValueError("请填写模型名称。")
                    assistant_api.save_settings(
                        proposed if remember.isChecked() else None,
                        remember_key.isChecked(),
                        enabled=True,
                    )
                except (ValueError, OSError) as err:
                    note.setText(str(err))
                    repaint_role(note, "error")
                    return
                self.config = proposed
            else:
                if saved:
                    try:
                        assistant_api.save_settings(
                            saved if remember.isChecked() else None,
                            remember_key.isChecked(),
                            enabled=False,
                        )
                    except (ValueError, OSError) as err:
                        note.setText(str(err))
                        return
                self.config = None
            self.chat.clear()
            dialog.accept()

        button(actions, "使用离线指令", lambda: finish(False))
        actions.addStretch()
        button(actions, "取消", dialog.reject, "quiet")
        button(actions, "启用模型", lambda: finish(True), "primary")
        if dialog.exec():
            self.sync_mode()
            self.message(
                f"模型模式已开启（{self.config[1]}），发送的文字将交给所选服务。"
                if self.config
                else "已切回离线模式，不发送请求。"
            )
        for item in inputs:
            item.clear()
        dialog.deleteLater()

    def submit(self):
        text = self.prompt.toPlainText().strip()
        if not self.state or self.request:
            return
        if not 1 <= len(text) <= 800:
            self.message("请输入 1 到 800 个字的绘图要求。", True)
            self.prompt.setFocus()
            return
        if not self.config:
            try:
                plan = scene.parse(text, self.state)
            except ValueError as err:
                self.message(err, True)
                return
            if self.apply(plan):
                self.prompt.clear()
        else:
            self.message("正在发送绘图要求、对话与场景摘要…")
            self.request = ModelRequest(self.config, text, self)
            self.request.result.connect(self.process_reply)
            self.request.finished.connect(self.end_request)
            for w in [self.mode, self.browse, self.sample, self.run_btn, self.prompt]:
                w.setDisabled(True)
            self.request.start()

    def process_reply(self, value):
        if isinstance(value, Exception):
            self.message(str(value), True)
        elif self.apply(value):
            if isinstance(self.request, ModelRequest):
                self.chat = (
                    self.chat
                    + [(self.request.message, json.dumps(value, ensure_ascii=False))]
                )[-6:]
            self.prompt.clear()

    def end_request(self):
        self.request.deleteLater()
        self.request = None
        for w in [self.mode, self.browse, self.sample, self.run_btn, self.prompt]:
            w.setEnabled(True)

    def choose_folder(self):
        if self.job or not self.state:
            return
        initial = (
            str(self.last_folder.parent)
            if self.last_folder
            else C.QStandardPaths.writableLocation(
                C.QStandardPaths.StandardLocation.PicturesLocation
            )
        )
        path = W.QFileDialog.getExistingDirectory(
            self, "选择保存位置，将新建独立的绘图文件夹", initial
        )
        if path:
            self.export(Path(path))

    def export(self, parent):
        if self.job:
            return
        try:
            stem = time.strftime("PlantKit-%Y%m%d-%H%M%S")
            for idx in range(1000):
                target = parent / (stem if not idx else f"{stem}-{idx}")
                try:
                    target.mkdir()
                except FileExistsError:
                    continue
                break
            else:
                raise OSError("请选择其他目录。")
            (target / ("source1" + self.ext)).write_bytes(self.data)
            if self.data2:
                (target / ("source2" + self.state["ext2"])).write_bytes(self.data2)
            width = self.size_box.currentData()
            height = round(width * self.canvas.height() / self.canvas.width())
            args = dict(
                state=self.state,
                view=self.cmd.get_view(),
                width=width,
                height=height,
                ext=self.ext,
            )
            self.target = target
            self.job = C.QProcess(self)
            self.job.setWorkingDirectory(str(target))
            self.job.finished.connect(self.done)
            self.job.errorOccurred.connect(self.worker_error)
            self.job.setProgram(str(ROOT / "runtime/python.exe"))
            self.job.setArguments(["-I", "-B", "-X", "utf8", "-m", "desk", "--render"])
            self.export_btn.setDisabled(True)
            self.export_btn.setText(f"正在渲染  {width} × {height} …")
            self.job.start()
            self.job.write(json.dumps(args).encode("ascii"))
            self.job.closeWriteChannel()
        except Exception as err:
            self.message("无法写入目录。" + str(err), True)
            self.reset_worker()

    def worker_error(self, error):
        if error == C.QProcess.ProcessError.FailedToStart:
            self.message("渲染进程未能启动。请检查是否完整解压。", True)
            self.reset_worker()

    def done(self, code, status):
        if (
            code == 0
            and status == C.QProcess.ExitStatus.NormalExit
            and all(
                (self.target / f).is_file()
                for f in ("figure.png", "figure.pse", "figure.pml")
            )
        ):
            self.last_folder = self.target
            self.open_dest.setText("打开文件夹  ↗")
            self.edit_dest.show()
            self.open_dest.setCursor(Qt.CursorShape.PointingHandCursor)
            self.open_dest.setToolTip(str(self.target))
            self.message("已保存图片、会话、脚本和原始结构。")
        else:
            error = bytes(self.job.readAllStandardError()).decode("utf-8", "replace")
            self.message(
                "导出未完成，请检查可用空间或降低分辨率。" + error[-220:], True
            )
        self.reset_worker()

    def reset_worker(self):
        self.export_btn.setText("导出图片与工程")
        self.export_btn.setEnabled(True)
        if self.job:
            self.job.deleteLater()
        self.job = None

    def open_last(self):
        if self.last_folder and self.last_folder.is_dir():
            G.QDesktopServices.openUrl(C.QUrl.fromLocalFile(str(self.last_folder)))

    def edit_last(self):
        if not self.last_folder or not (self.last_folder / "figure.pse").is_file():
            self.message("找不到导出的会话，请重新导出。", True)
            return
        subprocess.Popen(
            [
                str(ROOT / "runtime/pythonw.exe"),
                "-I",
                "-B",
                "-X",
                "utf8",
                "-m",
                "desk",
                "--classic",
                "--project",
            ],
            cwd=self.last_folder,
        )

    def closeEvent(self, event):
        if self.job or self.request:
            self.message("正在处理请求，请等本次任务结束后再关闭。", True)
            event.ignore()
            return
        event.accept()


def create_app():
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
        "PlantKit.MoleculeDesk"
    )
    C.QCoreApplication.setAttribute(Qt.ApplicationAttribute.AA_UseDesktopOpenGL)
    pymol.invocation.parse_args(["pymol", "-qkxiQ"])
    opts = pymol.invocation.options
    opts.show_splash = 0
    opts.internal_gui = 0
    opts.internal_feedback = 0
    opts.external_gui = 0
    opts.plugins = 0
    # Picking followed by a redraw can crash the Windows OpenGL driver on a
    # multisampled Qt framebuffer. Ray-traced exports use their own antialiasing.
    opts.multisample = 0
    app = W.QApplication(["植研集"])
    app.setStyle("Fusion")
    app.setWindowIcon(G.QIcon(str(ROOT / "app/mark.ico")))
    app.setStyleSheet(
        (ROOT / "app/theme.qss")
        .read_text(encoding="utf-8")
        .replace("APP_CARET", (ROOT / "app/caret.svg").as_posix())
    )
    return app


def launch(path=None):
    app = create_app()
    window = Studio(path)
    window.show()
    return app.exec()
