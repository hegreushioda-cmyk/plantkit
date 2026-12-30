import json
import html
import io
import re
from contextlib import redirect_stdout, redirect_stderr
import os
import time
import threading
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
import agent
import bio_skills
import codex_engine
import mcp_server
import conversations
from sidebar import CapabilitiesDialog, IconButton, SkillPalette, HistoryPopup
from types import SimpleNamespace
import tools3d
import exports
import pae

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


class ElidedLabel(W.QLabel):
    """Keep the original text available to tools even in a narrow window."""

    def paintEvent(self, ev):
        area = self.contentsRect()
        text = self.fontMetrics().elidedText(
            self.text(), Qt.TextElideMode.ElideRight, area.width()
        )
        painter = G.QPainter(self)
        painter.setPen(self.palette().windowText().color())
        painter.drawText(area, self.alignment(), text)
        painter.end()


def label(layout, text, role="", stretch=0, *, elide=False):
    obj = ElidedLabel(text) if elide else W.QLabel(text)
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


def menu_button(layout, title, role="quiet"):
    btn = button(layout, title, None, role)
    btn.setMenu(W.QMenu(btn))
    return btn


def menu_action(menu, title, callback):
    action = menu.addAction(title)
    action.triggered.connect(lambda _=False: callback())
    return action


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

    def event(self, ev):
        if (ev.type() == C.QEvent.ShortcutOverride and ev.key() == Qt.Key_Escape
                and self.skills.isVisible()):
            ev.accept()
            return True
        return super().event(ev)

    def focusInEvent(self, ev):
        super().focusInEvent(ev)
        self.complete()

    def focusOutEvent(self, ev):
        self.skills.hide()
        super().focusOutEvent(ev)

    def complete(self):
        text = self.toPlainText()
        if self.hasFocus() and re.fullmatch(r"/\S*", text):
            self.skills.present(text[1:])
        else:
            self.skills.hide()

    def keyPressEvent(self, ev):
        if self.skills.isVisible() and self.skills.handle(ev.key()):
            return
        if (
            ev.key() in (Qt.Key.Key_Enter, Qt.Key.Key_Return)
            and not ev.modifiers() & Qt.KeyboardModifier.ShiftModifier
        ):
            self.submit.emit()
        else:
            super().keyPressEvent(ev)


class ModelRequest(C.QThread):
    tool_requested = C.Signal(object)
    step_started = C.Signal(str)
    step_finished = C.Signal(str)
    token_delta = C.Signal(str)

    def __init__(self, config, message, parent):
        super().__init__(parent)
        self.config, self.message = config, message
        self.engine = parent.engine
        self.codex_model = parent.codex_model
        self.context = assistant_api.build_scene_context(parent.state)
        self.history = parent.chat[:]
        self.vision = parent.vision
        self.bio_prefs = parent.bio_prefs
        self.max_rounds = parent.max_rounds
        self.hit_limit = False
        self.stop = threading.Event()
        self.error = self.answer = None
        self.dirty = False

    def mark_limit(self):
        self.hit_limit = True

    def invoke(self, name, args, payload):
        if self.stop.is_set():
            raise InterruptedError
        ticket = dict(name=name, args=args, payload=payload, ready=threading.Event())
        self.tool_requested.emit(ticket)
        while not ticket["ready"].wait(0.05):
            if self.stop.is_set():
                raise InterruptedError
        if self.stop.is_set():
            raise InterruptedError
        if "error" in ticket:
            raise ticket["error"]
        return ticket["result"]

    def run(self):
        try:
            if self.engine == "codex":
                self.answer = codex_engine.run(self)
                return
            self.answer = assistant_api.run_agent(
                self.config,
                self.message,
                self.context,
                self.history,
                self.vision,
                self.stop,
                self.invoke,
                self.step_started.emit,
                self.step_finished.emit,
                self.token_delta.emit,
                bio_prefs=self.bio_prefs,
                max_rounds=self.max_rounds,
                on_limit=self.mark_limit,
            )
        except InterruptedError:
            pass
        except (ValueError, RuntimeError) as exc:
            self.error = str(exc)[:240]
        except Exception:
            self.error = "连接中断或响应格式无效，请检查模型服务。"
        finally:
            self.config = None


def chat_markup(text):
    def inline(line):
        safe = html.escape(line)
        safe = re.sub(r"\*\*([^*\n]+)\*\*", r"<b>\1</b>", safe)
        return re.sub(r"\x60([^\x60\n]+)\x60", r"<code>\1</code>", safe)

    result = []
    table = False
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("|") and line.endswith("|") and len(line) > 1:
            cells = line[1:-1].split("|")
            if all(re.fullmatch(r"\s*:?-+:?\s*", c) for c in cells):
                continue
            if not table:
                result.append('<table width="100%" cellspacing="1" cellpadding="3" style="font-size:12px">')
            bg = "#f1f6f4" if table else "#dceee7"
            result.append(
                "<tr>"
                + "".join(f'<td bgcolor="{bg}">{inline(c.strip())}</td>' for c in cells)
                + "</tr>"
            )
            table = True
            continue
        if table:
            result.append("</table>")
            table = False
        if not line:
            continue
        if re.match(r"^#{1,6}\s", line):
            result.append(
                '<p style="margin:6px 0 3px;color:#10654f;font-size:13px"><b>'
                + inline(line.lstrip("# "))
                + "</b></p>"
            )
        else:
            result.append(
                '<p style="font-size:12px;margin:2px 0;line-height:140%">'
                + inline(re.sub(r"^[-*] +", "• ", line))
                + "</p>"
            )
    return "".join(result) + ("</table>" if table else "")


class CodexSettingsDialog(W.QDialog):
    def __init__(self, owner):
        super().__init__(owner)
        dialog = self
        dialog.setWindowTitle("Codex 生物助手设置")
        dialog.setObjectName("bioSettings")
        dialog.setFixedWidth(510)
        v = W.QVBoxLayout(dialog)
        v.setContentsMargins(22, 20, 22, 20)
        v.setSpacing(8)
        label(v, "Codex 生物助手设置", "bioTitle")
        rule(v)
        label(v, "运行引擎", "section")
        self.engines = engines = W.QComboBox()
        engines.addItem("本机 Codex 生物引擎（复用本机登录 + PyMOL MCP）", "codex")
        engines.addItem("在线模型 Agent（兼容 OpenAI / DeepSeek 接口）", "api")
        engines.addItem("离线中文指令（本地解析，不联网）", "offline")
        v.addWidget(engines)
        api_panel = W.QWidget()
        fields = W.QFormLayout(api_panel)
        fields.setContentsMargins(0, 0, 0, 0)
        fields.setSpacing(8)
        v.addWidget(api_panel)
        saved = assistant_api.load_settings()
        base, model, key = owner.config or saved or ("", "", "")
        inputs = []
        for title, value, hint in [
            ("服务地址", base, "https://…/v1 或 http://127.0.0.1:端口/v1"),
            ("模型名称", model, "填写服务支持的模型 ID"),
            ("API Key", key, "允许留空"),
        ]:
            item = W.QLineEdit(value)
            item.setPlaceholderText(hint)
            fields.addRow(title, item)
            inputs.append(item)
        self.endpoint, self.model, self.key = inputs
        inputs[2].setEchoMode(W.QLineEdit.EchoMode.Password)
        inputs[0].textEdited.connect(lambda _: inputs[2].clear())
        remember = W.QCheckBox("记住配置（下次启动自动启用）")
        remember.setChecked(True)
        remember_key = W.QCheckBox("在此电脑加密保存 API Key（Windows DPAPI）")
        remember_key.setChecked(saved is None or bool(saved[2]))
        remember.toggled.connect(remember_key.setEnabled)
        fields.addRow(remember)
        fields.addRow(remember_key)
        codex_panel = W.QWidget()
        local = W.QVBoxLayout(codex_panel)
        local.setContentsMargins(0, 0, 0, 0)
        v.addWidget(codex_panel)
        detected = codex_engine.detect()
        label(
            local,
            "已检测到 Codex CLI · 隔离生物工作区 + PyMOL MCP"
            if detected
            else "未找到 Codex CLI，请安装并登录，或选择在线模型。",
            "small",
        )
        self.override = override = W.QComboBox()
        override.setEditable(True)
        override.addItems(["", "gpt-6.3-astra", "gpt-6.2-sol"])
        override.lineEdit().setPlaceholderText("默认模型（可选填）")
        override.setCurrentText(owner.codex_model)
        local.addWidget(override)
        rule(v)
        label(v, "生物助手行为与偏好", "section")
        self.vision = vision = W.QCheckBox("允许发送画布预览截图供模型视觉审图与自动调视角")
        vision.setChecked(owner.vision)
        v.addWidget(vision)
        limits = row()
        v.addLayout(limits)
        label(limits, "单轮最大工具步数", "field")
        self.max_rounds = W.QSpinBox()
        self.max_rounds.setRange(6, 30)
        self.max_rounds.setSuffix(" 步")
        self.max_rounds.setValue(owner.max_rounds)
        self.max_rounds.setAccessibleName("单轮最大工具步数")
        limits.addWidget(self.max_rounds)
        label(limits, "适用于在线模型 Agent", "small")
        limits.addStretch()
        label(v, "自定义生物绘图偏好", "field")
        self.bio_prefs = prefs = W.QPlainTextEdit()
        prefs.setPlaceholderText("可选：例如默认白底、色盲友好配色、残基采用三字母编号、图注附英文缩写…")
        prefs.setFixedHeight(62)
        prefs.setPlainText(owner.bio_prefs)
        prefs.textChanged.connect(self.limit_preferences)
        v.addWidget(prefs)
        label(v, f"已挂载 {len(bio_skills.SKILLS)} 项 / 生物技能 · {len(agent.TOOLS)} 个 PyMOL MCP 工具", "capabilities")
        note = label(v, "", "small")
        note.setWordWrap(True)
        actions = row()
        v.addLayout(actions)

        def show_mode():
            mode = engines.currentData()
            api_panel.setVisible(mode == "api")
            codex_panel.setVisible(mode == "codex")
            vision.setEnabled(mode != "offline")
            note.setText(
                "离线绘图不发送模型请求。手动查询数据库仍需要联网。"
                if mode == "offline"
                else "模型会收到绘图偏好、指令、最近六轮对话、资料摘录、场景与工具结果。可联网查询并编辑结构，服务商可能收费。"
            )
            repaint_role(note, "small")
            C.QTimer.singleShot(0, dialog.adjustSize)

        def finish():
            mode = engines.currentData()
            proposed = None
            style = prefs.toPlainText().strip()[:300]
            codex_model = override.currentText().strip()
            try:
                if mode == "api":
                    proposed = tuple(i.text().strip() for i in inputs)
                    assistant_api.endpoint(proposed[0])
                    if not proposed[1]:
                        raise ValueError("请填写模型名称。")
                    assistant_api.save_settings(
                        proposed if remember.isChecked() else None,
                        remember_key.isChecked(),
                        vision=vision.isChecked(),
                        codex_model=codex_model,
                        bio_prefs=style,
                        max_rounds=self.max_rounds.value(),
                    )
                else:
                    if mode == "codex":
                        if not owner.bridge:
                            raise ValueError("MCP 服务启动失败。")
                        codex_engine.command(codex_engine.workspace(), codex_model)
                    assistant_api.select_engine(
                        mode, codex_model, vision.isChecked(), bio_prefs=style,
                        max_rounds=self.max_rounds.value(),
                    )
            except (ValueError, OSError) as err:
                note.setText(str(err))
                repaint_role(note, "error")
                return
            owner.bio_prefs = style
            owner.max_rounds = self.max_rounds.value()
            owner.config = proposed
            owner.engine, owner.codex_model = mode, codex_model
            owner.vision = vision.isChecked()
            dialog.accept()

        button(actions, "复制外部 MCP 配置", owner.copy_mcp, "chip")
        actions.addStretch()
        button(actions, "取消", dialog.reject, "quiet")
        button(actions, "应用", finish, "primary")
        engines.setCurrentIndex(engines.findData(owner.engine))
        engines.currentIndexChanged.connect(show_mode)
        show_mode()

    def limit_preferences(self):
        edit = self.bio_prefs
        value = edit.toPlainText()
        if len(value) > 300:
            with C.QSignalBlocker(edit):
                edit.setPlainText(value[:300])
                edit.moveCursor(G.QTextCursor.End)


class InspectorDialog(W.QDialog):
    def __init__(self, owner):
        super().__init__(owner)
        self.setWindowTitle("外观与组分设置")
        self.setObjectName("inspectorDialog")
        self.setMinimumWidth(386)
        self.resize(420, 386)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(20, 16, 20, 18)
        layout.setSpacing(12)
        header = row()
        layout.addLayout(header)
        label(header, "外观与组分设置", "heading", 1)
        label(header, "实时预览", "tag")
        self.tabs = W.QTabWidget()
        self.tabs.setObjectName("inspector")
        layout.addWidget(self.tabs, 1)

    def present(self):
        self.show()
        self.raise_()
        self.activateWindow()


class DownloadBar(W.QFrame):
    def __init__(self, cancel):
        super().__init__()
        line = row(self)
        self.status = label(line, "", "small", elide=True)
        self.status.setMinimumWidth(110)
        self.meter = W.QProgressBar()
        self.meter.setTextVisible(False)
        self.meter.setFixedHeight(6)
        line.addWidget(self.meter, 1)
        self.cancel = button(line, "取消", cancel, "chip")
        self.hide()

    def report(self, received, total, stage):
        if total:
            percent = (
                100 if received >= total else min(99, round(received * 100 / total))
            )
            self.meter.setRange(0, 100)
            self.meter.setValue(percent)
            unit, scale = ("MB", 1 << 20) if total >= 1 << 20 else ("KB", 1024)
            text = f"{stage} · {received / scale:.1f} / {total / scale:.1f} {unit} ({percent}%)"
        else:
            self.meter.setRange(0, 0)
            text = f"{stage} · {received / 1024:,.0f} KB" if received else stage + "…"
        self.status.setText(text)
        self.status.setToolTip(text)
        self.show()


class Lookup(C.QThread):
    """Cancelled workers may still be waiting for a socket. Keep them until finished."""

    progress = C.Signal(int, int, str)

    def __init__(self, parent, operation, *args):
        super().__init__(parent)
        self.operation, self.args = operation, args
        self.stop = threading.Event()
        self.last_update = 0

    def report(self, received, total, stage):
        now = time.monotonic()
        if not received or received == total or now - self.last_update >= 0.05:
            self.progress.emit(received, total, stage)
            self.last_update = now

    def run(self):
        try:
            self.value = self.operation(
                *self.args, progress=self.report, stop=self.stop
            )
        except Exception as error:
            self.value = error


def download_pae(acc, load_model, **options):
    matrix = structures.fetch_pae(acc, **options)
    model = structures.fetch(acc, **options) if load_model else None
    return acc, matrix, model


class GeneSearchDialog(W.QDialog):
    def __init__(self, owner):
        super().__init__(owner)
        self.owner = owner
        self.setWindowTitle("搜基因 / 结构库")
        size = owner.screen().availableGeometry()
        self.resize(min(1160, size.width() - 46), min(725, size.height() - 64))
        self.hits = []
        self.jobs = set()
        self.search_job = None
        self.titles = {"8WEC": "[内置免网] MIK2–BAK1–SCOOP12 复合物"}
        self.pending = []
        self.title_jobs = set()
        self.items = {}
        outer = W.QVBoxLayout(self)
        self.tabs = W.QTabWidget()
        outer.addWidget(self.tabs)
        online = W.QWidget()
        self.tabs.addTab(online, "在线搜基因 / 编号")
        layout = W.QVBoxLayout(online)
        layout.setContentsMargins(12, 12, 12, 8)
        layout.setSpacing(12)
        head = row()
        layout.addLayout(head)
        label(head, "搜植物基因 · 在线拉取结构", "title")
        label(head, "UniProt  /  RCSB PDB  /  AlphaFold DB", "small", 1)
        self.status = label(head, "输入关键词，或点下方示例", "tag")
        self.download = DownloadBar(self.cancel_search)
        outer.addWidget(self.download)
        search = row()
        layout.addLayout(search)
        self.species = W.QComboBox()
        for taxon, name in structures.SPECIES:
            self.species.addItem(name, taxon)
        self.species.setFixedWidth(220)
        search.addWidget(self.species)
        self.query = W.QLineEdit()
        self.query.setPlaceholderText(
            "输入植物基因名、位点号、PDB/UniProt 编号或粘贴网页链接（如 BAK1、AT4G33430、OsBRI1、8WEC）"
        )
        self.query.returnPressed.connect(self.search)
        search.addWidget(self.query, 1)
        button(search, "搜索 / 直拉", self.search, "primary")
        chips = row()
        layout.addLayout(chips)
        label(chips, "试试", "small")
        for name, taxon in [
            ("BAK1 (AT4G33430)", "33090"),
            ("MIK2 (AT4G08850)", "3702"),
            ("SPY (AT3G11540)", "3702"),
            ("FLS2", "3702"),
            ("BRI1", "3702"),
            ("OsBRI1 (水稻)", "4530"),
            ("NSP1 (豆科固氮)", "3880"),
        ]:
            button(
                chips, name, lambda n=name, t=taxon: self.start(n.split()[0], t), "chip"
            )
        chips.addStretch()
        body = row(gap=12)
        layout.addLayout(body, 1)
        left = box(body, "card", margin=14, stretch=3)
        label(left, "匹配的基因与蛋白", "heading")
        self.results = W.QListWidget()
        self.results.setObjectName("genes")
        self.results.setMinimumWidth(260)
        self.results.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.results.setVerticalScrollMode(W.QAbstractItemView.ScrollPerPixel)
        self.results.currentRowChanged.connect(self.show_hit)
        left.addWidget(self.results, 1)
        right = box(body, "card", margin=14, stretch=7)
        heading = row()
        right.addLayout(heading)
        self.heading = label(heading, "该蛋白可直接加载的三维结构", "heading", 1)
        self.more = button(heading, "功能简介 ▾", self.toggle_summary, "chip")
        self.more.setCheckable(True)
        self.protein = label(
            right, "选择左侧条目，查看实验结构和全长预测模型。", "small"
        )
        self.protein.setWordWrap(True)
        self.summary = W.QTextBrowser()
        self.summary.setMaximumHeight(88)
        self.summary.setObjectName("feed")
        right.addWidget(self.summary)
        self.af = button(right, "AlphaFold 全长预测模型", self.load_af, "light")
        self.count = label(right, "实验测定结构  ·  RCSB PDB", "caption")
        self.table = W.QTreeWidget()
        self.table.setObjectName("structures")
        self.table.setRootIsDecorated(False)
        self.table.setHeaderLabels(
            ["PDB 编号", "方法", "分辨率", "覆盖区段", "结构标题"]
        )
        self.table.setSelectionMode(W.QAbstractItemView.SingleSelection)
        self.table.setTextElideMode(Qt.ElideRight)
        for i, width in enumerate([85, 70, 78, 158]):
            self.table.setColumnWidth(i, width)
        self.table.itemDoubleClicked.connect(self.load_pdb)
        self.table.currentItemChanged.connect(self.selected)
        right.addWidget(self.table, 1)
        actions = row()
        layout.addLayout(actions)
        self.compare = W.QCheckBox("作为对比结构载入（与当前画布分子自动叠合算 RMSD）")
        actions.addWidget(self.compare, 1)
        self.af_action = button(actions, "载入 AlphaFold 预测结构", self.load_af)
        self.pdb_action = button(actions, "载入选中实验结构", self.load_pdb, "primary")
        self.show_hit(-1)
        self.add_library()

    def add_library(self):
        page = W.QWidget()
        v = W.QVBoxLayout(page)
        search = W.QLineEdit()
        search.setPlaceholderText("搜索 PDB 编号、物种、主题或关键词")
        v.addWidget(search)
        table = W.QTreeWidget()
        table.setObjectName("structures")
        table.setHeaderLabels(["PDB", "结构名称", "物种", "主题", "发布日期"])
        table.setRootIsDecorated(False)
        table.setColumnWidth(0, 85)
        table.header().setStretchLastSection(False)
        table.header().setSectionResizeMode(1, W.QHeaderView.ResizeMode.Stretch)
        table.setColumnWidth(2, 200)
        table.setColumnWidth(4, 110)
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
        self.tabs.addTab(page, f"植研集内置结构库 ({len(entries)})")
        self.library_compare = compare
        self.library_search = search

        def load_entry():
            item = table.currentItem()
            if item and not item.isHidden():
                code = entries[table.indexOfTopLevelItem(item)]["id"]
                self.accept()
                self.owner.online(code, compare.isChecked())

        button(line, "载入结构", load_entry, "primary")
        table.itemDoubleClicked.connect(load_entry)
        search.returnPressed.connect(load_entry)

    def start(self, query, taxon):
        self.query.setText(query)
        self.species.setCurrentIndex(self.species.findData(taxon))
        self.search()

    def search(self):
        term = self.query.text().strip()
        if not term:
            self.query.setFocus()
            return
        target = structures.parse_direct_target(term)
        if target and target[0] != "uniprot":
            self.load(target[1])
            return
        taxon = self.species.currentData()
        if target:
            term, taxon = target[1], ""
            self.species.setCurrentIndex(self.species.findData(""))
        if len(self.jobs - self.title_jobs) >= 3:
            self.status.setText("有多个查询进行中，请稍后再试")
            return
        self.stop_jobs()
        self.results.clear()
        self.hits = []
        self.status.setText("正在查询…")
        self.search_job = Lookup(self, structures.search_genes, term, taxon)
        self.jobs.add(self.search_job)
        self.download.report(0, 0, "正在检索 UniProt")
        self.search_job.progress.connect(self.search_progress)
        self.search_job.finished.connect(self.search_done)
        self.search_job.start()

    def search_progress(self, received, total, stage):
        if self.sender() is self.search_job:
            self.download.report(received, 0, stage)

    def stop_jobs(self):
        self.pending.clear()
        for job in self.jobs:
            job.stop.set()
        self.search_job = None
        self.download.hide()

    def cancel_search(self):
        self.stop_jobs()
        self.status.setText("已取消下载")

    def search_done(self):
        job = self.sender()
        self.jobs.remove(job)
        job.deleteLater()
        if job is not self.search_job:
            return
        self.search_job = None
        self.download.hide()
        if isinstance(job.value, Exception):
            self.status.setText("查询失败，请检查输入或网络")
            self.protein.setText(str(job.value)[:180])
            return
        self.hits = job.value
        self.status.setText(
            f"显示 {len(self.hits)} 个匹配条目"
            if self.hits
            else "未找到匹配条目，请更换物种或关键词"
        )
        for hit in self.hits:
            name = (hit["genes"] or [hit["entry_id"]])[0]
            locus = (hit["loci"] or [hit["accession"]])[0]
            count = len(hit["pdbs"])
            item = W.QListWidgetItem(self.results)
            item.setSizeHint(C.QSize(240, 87))
            item.setToolTip(
                " · ".join(
                    hit["genes"] + hit["loci"] + [hit["accession"], hit["organism"]]
                )
            )
            card = W.QWidget()
            lines = W.QVBoxLayout(card)
            lines.setContentsMargins(10, 7, 10, 7)
            lines.setSpacing(2)
            for text, role in [
                (f"{name} · {locus}", "caption"),
                (hit["organism"], "small"),
            ]:
                line = label(lines, text, role)
                line.setSizePolicy(W.QSizePolicy.Ignored, W.QSizePolicy.Preferred)
            badges = row(gap=4)
            lines.addLayout(badges)
            if hit["reviewed"]:
                label(badges, "★ 审阅", "tag")
            label(badges, f"{hit['length'] or '—'} aa", "small")
            label(badges, f"{count} 个实验结构" if count else "仅预测模型", "tag")
            badges.addStretch()
            self.results.setItemWidget(item, card)
        if self.hits:
            self.results.setCurrentRow(0)

    def toggle_summary(self):
        opened = self.more.isChecked()
        self.more.setText("收起简介 ▴" if opened else "功能简介 ▾")
        self.summary.setVisible(opened)

    def show_hit(self, index):
        self.pending.clear()
        self.items.clear()
        self.table.clear()
        self.more.setChecked(False)
        self.toggle_summary()
        self.pdb_action.setEnabled(False)
        self.af.setEnabled(index >= 0)
        self.af_action.setEnabled(index >= 0)
        if index < 0:
            self.more.hide()
            self.heading.setText("该蛋白可直接加载的三维结构")
            self.protein.setText("选择左侧条目，查看实验结构和全长预测模型。")
            self.count.setText("实验测定结构  ·  RCSB PDB")
            self.af.setText("AlphaFold 全长预测模型")
            return
        hit = self.hits[index]
        self.gene = (hit["genes"] or hit["loci"] or [hit["entry_id"]])[0]
        self.acc = hit["accession"]
        self.heading.setText(f"{self.gene}  ·  {self.acc}  /  {hit['entry_id']}")
        self.protein.setText(hit["protein_name"] or hit["organism"])
        self.more.setVisible(bool(hit["function_summary"]))
        self.summary.setPlainText(hit["function_summary"])
        self.af.setText(
            f"载入 AlphaFold 全长预测模型  (AF-{self.acc}-F1 · {hit['length'] or '—'} aa)"
        )
        pdbs = hit["pdbs"]
        self.count.setText(
            f"实验测定结构  ·  RCSB PDB  ({len(pdbs)})     按分辨率优先排序"
            if pdbs
            else "UniProt 暂无实验结构记录，可尝试载入上方预测模型。"
        )
        for pdb in pdbs:
            code = pdb["id"]
            values = [
                code,
                pdb["method"] or "—",
                pdb["resolution"].replace(" A", " Å") or "—",
                pdb["chains"] or "—",
                self.titles.get(code, "—"),
            ]
            item = W.QTreeWidgetItem(self.table, values)
            for col, value in enumerate(values):
                item.setToolTip(col, value)
            self.items[code] = item
        self.pending = [p["id"] for p in pdbs if p["id"] not in self.titles][:8]
        if pdbs:
            self.table.setCurrentItem(self.table.topLevelItem(0))
        self.next_title()

    def selected(self, item, previous):
        self.pdb_action.setEnabled(bool(item))
        if item and item.text(0) not in self.titles:
            code = item.text(0)
            if code in self.pending:
                self.pending.remove(code)
            self.pending.insert(0, code)
            self.next_title()

    def next_title(self):
        while self.pending and len(self.title_jobs) < 3:
            code = self.pending.pop(0)
            if any(
                not job.stop.is_set() and job.args[0] == [code]
                for job in self.title_jobs
            ):
                continue
            job = Lookup(self, structures.fetch_pdb_titles, [code])
            self.jobs.add(job)
            self.title_jobs.add(job)
            job.finished.connect(self.title_done)
            job.start()
        if not self.search_job:
            if self.pending or any(not job.stop.is_set() for job in self.title_jobs):
                self.download.report(0, 0, "正在查询 PDB 标题")
            else:
                self.download.hide()

    def title_done(self):
        job = self.sender()
        self.jobs.remove(job)
        self.title_jobs.remove(job)
        job.deleteLater()
        if not job.stop.is_set() and isinstance(job.value, dict):
            self.titles.update(job.value)
            for code, title in job.value.items():
                if code in self.items:
                    self.items[code].setText(4, title)
                    self.items[code].setToolTip(4, title)
        self.next_title()

    def load_af(self):
        self.load(self.acc, self.gene)

    def load_pdb(self):
        item = self.table.currentItem()
        if item:
            self.load(item.text(0), self.gene)

    def load(self, code, gene=""):
        self.accept()
        self.owner.online(code, self.compare.isChecked(), gene)

    def done(self, result):
        if self.search_job:
            self.status.setText("输入关键词，或点下方示例")
        self.stop_jobs()
        super().done(result)


class CommandLine(W.QLineEdit):
    def __init__(self, owner):
        super().__init__()
        self.owner = owner
        self.entries = []
        self.position = 0
        self.setObjectName("command")
        self.setPlaceholderText("输入本地命令  ·  Tab 补全  ↑↓ 历史")
        self.setToolTip("直接执行本地 PyMOL 命令，可运行 Python。只输入可信内容。")
        self.returnPressed.connect(owner.execute_command)

    def remember(self, line):
        self.entries = (self.entries + [line])[-100:]
        self.position = len(self.entries)
        self.clear()

    def event(self, ev):
        if ev.type() == C.QEvent.Type.KeyPress and ev.key() == Qt.Key.Key_Tab:
            self.complete()
            return True
        return super().event(ev)

    def complete(self):
        prefix = self.text()[: self.cursorPosition()]
        match = re.search(r"[\w.-]+$", prefix)
        if not match:
            return
        word = match[0]
        cmd = self.owner.cmd
        matches = sorted(
            x
            for x in set(cmd.keyword) | set(cmd.get_names("all"))
            if x.lower().startswith(word.lower())
        )
        if matches:
            self.setSelection(match.start(), len(word))
            self.insert(os.path.commonprefix(matches) or word)
            if len(matches) > 1:
                self.owner.output("   ".join(matches))

    def keyPressEvent(self, ev):
        if ev.key() in (Qt.Key.Key_Up, Qt.Key.Key_Down) and self.entries:
            if self.position == len(self.entries):
                self.draft = self.text()
            delta = -1 if ev.key() == Qt.Key.Key_Up else 1
            self.position = max(0, min(len(self.entries), self.position + delta))
            self.setText((self.entries + [self.draft])[self.position])
        elif ev.matches(G.QKeySequence.StandardKey.Undo) and not self.isUndoAvailable():
            self.owner.undo()
        else:
            super().keyPressEvent(ev)


class Canvas(PyMOLGLWidget):
    start_pos = None
    right_press = None
    dragged = False
    native_popup = False

    def bind_right(self):
        mode = "menu" if self.gui.native_menu.isChecked() else "none"
        self.cmd.button("single_right", "none", mode)

    def open_native_menu(self, position):
        if not self.gui.state:
            return
        point = self.mapFromGlobal(position)
        x = int(self.fb_scale * point.x())
        y = int(self.fb_scale * (self.height() - point.y()))
        self.gui.remember(self.gui.snapshot())
        self.gui.state = dict(self.gui.state, native=True)
        self.native_popup = True
        self.cmd.button("single_right", "none", "menu")
        self.pymol.button(2, 0, x, y, 0)
        self.pymol.button(2, 1, x, y, 0)
        # PyMOL resolves single clicks after its double-click timeout.
        C.QTimer.singleShot(350, self.bind_right)
        self.update()

    def initializeGL(self):
        super().initializeGL()
        handle = self.window().windowHandle()
        if handle:
            self.updateFbScale(handle)

    def wheelEvent(self, ev):
        steps = ev.angleDelta().y() / 120
        if steps:
            view = self.cmd.get_view()
            if ev.modifiers() & Qt.KeyboardModifier.ShiftModifier:
                self.cmd.clip("slab", max(1, (view[16] - view[15]) * 0.9**steps))
            else:
                self.cmd.move("z", view[11] * (0.92**steps - 1))
            self.update()
        ev.accept()

    def mousePressEvent(self, ev):
        self.start_pos = ev.position()
        self.dragged = False
        if ev.button() == Qt.MouseButton.RightButton and ev.modifiers() in (
            Qt.KeyboardModifier.NoModifier,
            Qt.KeyboardModifier.ShiftModifier,
        ):
            # Defer tiny movements so a context click never changes the camera.
            self.right_press = self._event_x_y_mod(ev)
        else:
            super().mousePressEvent(ev)

    def mouseMoveEvent(self, ev):
        if (
            self.start_pos is not None
            and C.QLineF(self.start_pos, ev.position()).length() >= 5
        ):
            self.dragged = True
        if self.right_press:
            if not self.dragged:
                return
            self.pymol.button(2, 0, *self.right_press)
            self.right_press = None
        super().mouseMoveEvent(ev)

    def mouseReleaseEvent(self, ev):
        click = (
            self.start_pos is not None
            and not self.dragged
            and C.QLineF(self.start_pos, ev.position()).length() < 5
        )
        self.start_pos = None
        menu = None
        if (
            self.right_press
            and click
            and (self.gui.native_menu.isChecked() or self.right_press[2])
        ):
            self.right_press = None
            self.open_native_menu(ev.globalPosition().toPoint())
            return
        if self.native_popup:
            self.native_popup = False
            if not self.right_press:
                super().mousePressEvent(ev, 1)
                C.QTimer.singleShot(80, self.gui.native_menu_done)
                return
        if (
            click
            and not ev.modifiers()
            and ev.button() in (Qt.MouseButton.LeftButton, Qt.MouseButton.RightButton)
        ):
            # A normal pick replaces the previous site, including the first atom of a pair.
            self.cmd.delete("sele")
        if self.right_press and not click:
            self.pymol.button(2, 0, *self.right_press)
            self.pymol.drag(*self._event_x_y_mod(ev))
            self.right_press = None
        if self.right_press:
            # Pick the exact atom before expanding to the requested granularity.
            self.cmd.set("mouse_selection_mode", 0)
            self.pymol.button(0, 0, *self.right_press)
            self.pymol.button(0, 1, *self.right_press)
            self.right_press = None
            if click:
                menu = ev.globalPosition().toPoint()
        else:
            super().mousePressEvent(ev, 1)
        # PyMOL defers single clicks until its double-click interval expires.
        if menu or (
            click and ev.button() == Qt.MouseButton.LeftButton and not ev.modifiers()
        ):
            C.QTimer.singleShot(300, lambda: self.gui.picked(menu))
        elif ev.modifiers():
            C.QTimer.singleShot(60, self.gui.sync_selection)


class Studio(W.QWidget):
    mcp_requested = C.Signal(object)

    def __init__(self, path=None):
        super().__init__()
        self.initial_file = path or SAMPLE
        self.pae_panel = None
        self.local_pae = self.pae_tokens = None
        self.gene_dialog = None
        self.chat = []
        self.session = None
        self.current_turn = None
        self.pending_saves = {}
        self.pending_step = False
        self.bio_prefs = assistant_api.drawing_preferences()
        self.max_rounds = assistant_api.tool_rounds()
        self.bookmarks = {}
        self.first_atom = None
        self.menu = None
        self.setWindowTitle("植研集 · 分子绘图 0.7.2")
        self.setObjectName("root")
        self.setMinimumSize(970, 580)
        s = W.QApplication.primaryScreen().availableGeometry()
        self.resize(min(1280, s.width() - 48), min(820, s.height() - 58))
        self.vision = assistant_api.vision_enabled()
        self.stream_timer = C.QTimer(self)
        self.stream_timer.setSingleShot(True)
        self.stream_timer.timeout.connect(self.render_stream)
        saved, enabled = assistant_api.load_state()
        self.engine, self.codex_model = assistant_api.engine_settings()
        self.config = saved if self.engine == "api" and enabled else None
        if self.engine == "api" and not self.config:
            self.engine = "offline"
        self.attachment = None
        self.codex_thread_id = None
        self.bridge = None
        self.request = None
        self.downloads = set()
        self.job = None
        self.last_folder = None
        self.state = None
        self.history = []
        self.segments = {}
        self.make_ui()
        self.cmd = self.canvas.cmd
        self.mcp_requested.connect(
            self.perform_tool, Qt.ConnectionType.QueuedConnection
        )
        try:
            self.bridge = mcp_server.Bridge(self.mcp_requested.emit)
        except OSError:
            self.status_dot.setToolTip("MCP 启动失败，仍可用在线模型或离线指令。")
        self.setAcceptDrops(True)
        self.canvas.setAcceptDrops(False)
        C.QTimer.singleShot(140, self.started)

    def make_ui(self):
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        top = box(layout, "top", True, 0, 10)
        top.setContentsMargins(16, 12, 16, 12)
        top.setSpacing(12)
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
        label(top, " / ", "small")
        label(top, "分子绘图", "heading")
        label(top, "0.7.2", "tag")
        top.addStretch()
        self.search_button = button(
            top,
            "搜基因 / 结构库",
            self.open_search,
            "light",
            tip="搜基因、位点、结构编号或打开内置目录  Ctrl+F",
        )
        self.search_button.setShortcut("Ctrl+F")
        self.browse = menu_button(top, "＋ 打开文件  ▾", "primary")
        files = self.browse.menu()
        menu_action(files, "打开主结构…\tCtrl+O", self.choose)
        menu_action(files, "载入对比结构并叠合…", lambda: self.choose(True))
        menu_action(files, "叠加电子密度图 (.mrc / .map)…", self.choose_density)
        files.addSeparator()
        self.recent = files.addMenu("最近打开")
        self.recent.aboutToShow.connect(self.recent_menu)
        files.addSeparator()
        menu_action(files, "快速保存会话 (.pse)\tCtrl+S", lambda: self.save_as(".pse"))
        more = menu_button(top, "更多  ▾").menu()
        self.native_menu = more.addAction("使用原版 PyMOL 黑框右键菜单")
        self.native_menu.setCheckable(True)
        self.native_menu.toggled.connect(lambda: self.canvas.bind_right())
        menu_action(
            more, "打开经典 PyMOL 界面", lambda: os.startfile(ROOT / "经典界面.exe")
        )
        menu_action(more, "PAE 预测误差热图…", self.open_pae)
        menu_action(more, "虚拟氨基酸点突变…", self.mutation_dialog)
        more.addSeparator()
        menu_action(more, "Codex 生物助手设置…", self.settings)
        menu_action(more, "复制外部 MCP 配置", self.copy_mcp)
        menu_action(more, "新建助手会话", self.clear_chat)
        menu_action(more, "使用说明", lambda: os.startfile(ROOT / "使用说明.txt"))
        body = row(gap=0)
        body.setContentsMargins(14, 12, 14, 14)
        layout.addLayout(body, 1)
        self.splitter = W.QSplitter(Qt.Orientation.Horizontal)
        self.splitter.setChildrenCollapsible(False)
        self.splitter.setHandleWidth(8)
        body.addWidget(self.splitter)

        def make_pane(width):
            card = W.QFrame()
            card.setObjectName("card")
            card.setMinimumWidth(width)
            self.splitter.addWidget(card)
            return W.QVBoxLayout(card)

        left = make_pane(570)
        left.setSpacing(6)
        self.stage = left
        line = row()
        left.addLayout(line)
        self.name = label(line, "准备画布…", "heading", elide=True)
        self.name.setMinimumWidth(50)
        self.name.setSizePolicy(W.QSizePolicy.Ignored, W.QSizePolicy.Preferred)
        line.setStretch(0, 1)
        line.setSpacing(5)
        self.meta = label(line, "", "small")
        self.undo_btn = button(
            line, "撤销", self.undo, "quiet", tip="撤销上一次助手或按钮操作  Ctrl+Z"
        )
        self.undo_btn.setDisabled(True)
        self.fit_btn = button(line, "复位", lambda: self.apply({"fit": True}), "quiet")
        self.make_view_menu(line)
        self.inspector = InspectorDialog(self)
        self.inspector_btn = button(
            line, "外观与组分 ⚙", self.inspector.present, "light"
        )
        button(line, "光追预览", self.ray, "light")
        self.canvas = Canvas(self)
        self.canvas.setMinimumSize(260, 82)
        self.canvas.setSizePolicy(
            W.QSizePolicy.Policy.Ignored, W.QSizePolicy.Policy.Ignored
        )
        left.addWidget(self.canvas, 1)
        # Overlay the selection controls so a pick never shifts the viewport.
        overlay = W.QVBoxLayout(self.canvas)
        overlay.setContentsMargins(4, 4, 4, 4)
        hud = box(overlay, "hud", True, 4, 4)
        drag = box(overlay, "hud", True, 4, 4)
        self.drag_bar = drag.parentWidget()
        self.drag_bar.hide()
        label(
            drag,
            "正在拖拽对象位置（Shift+左键/中键移动旋转对象）",
            "hudText",
            1,
            elide=True,
        )
        button(drag, "完成拖拽", self.finish_drag, "inline")
        overlay.addStretch()
        self.hud_bar = hud.parentWidget()
        self.hud_bar.hide()
        self.hud = label(
            hud,
            "",
            "hudText",
            1,
            elide=True,
        )
        self.hud.setSizePolicy(
            W.QSizePolicy.Policy.Ignored, W.QSizePolicy.Policy.Preferred
        )
        self.hud_buttons = []
        for title, handler in [
            ("棒状", lambda: self.apply({"selection": {"sticks": True}})),
            ("标注", lambda: self.apply({"selection": {"label": True}})),
            ("改色", self.pick_color),
            ("4Å 口袋", lambda: self.apply({"selection": {"pocket": True}})),
            ("点突变", self.mutation_dialog),
            ("聚焦", lambda: self.apply({"selection": {"zoom": True}})),
            ("×", self.clear_selection),
        ]:
            obj = button(hud, title, handler, "inline")
            obj.hide()
            self.hud_buttons.append(obj)
        self.mut_btn = self.hud_buttons[-3]
        self.hud_buttons[-1].setToolTip("清除选区并退出测距  Esc")
        self.hud_bar.setFixedHeight(36)
        self.canvas.setToolTip(
            "点击分子查看残基  ·  左键旋转  ·  右键菜单  ·  右拖或滚轮缩放"
        )
        self.download = DownloadBar(self.cancel_download)
        left.addWidget(self.download)
        self.density_bar = W.QFrame()
        line = row(self.density_bar, 5)
        label(line, "等值面 σ", "caption")
        self.sigma = W.QDoubleSpinBox()
        self.sigma.setRange(0.5, 6.0)
        self.sigma.setSingleStep(0.1)
        self.sigma.setDecimals(1)
        self.sigma.setKeyboardTracking(False)
        self.sigma.setValue(1.5)
        self.sigma.valueChanged.connect(self.change_density)
        line.addWidget(self.sigma)
        self.local_mesh = W.QCheckBox("仅选区周围")
        self.local_mesh.clicked.connect(self.change_density)
        line.addWidget(self.local_mesh)
        line.addStretch()
        self.hide_mesh = button(line, "隐藏密度图", self.toggle_mesh, "chip")
        button(line, "移除", self.remove_mesh, "quiet")
        left.addWidget(self.density_bar)
        self.density_bar.hide()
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
        self.legend = W.QScrollArea()
        self.legend.setFixedHeight(32)
        self.legend.setFrameShape(W.QFrame.Shape.NoFrame)
        self.legend.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.legend.setStyleSheet(
            "QScrollArea {background:white;} QScrollBar:horizontal {height:6px;}"
        )
        holder = W.QWidget()
        holder.setStyleSheet("background:white")
        self.legend_row = row(holder, 5)
        self.legend_row.setSizeConstraint(W.QLayout.SizeConstraint.SetFixedSize)
        self.legend.setWidget(holder)
        self.legend.setAlignment(
            Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter
        )
        tools = row(gap=8)
        left.addLayout(tools)
        tools.addWidget(self.legend, 1)
        self.sequence_btn = button(tools, "序列  ▾", None, "chip")
        self.sequence_btn.setCheckable(True)
        self.command_btn = button(
            tools, "PyMOL>  ▾", None, "chip", tip="本机命令栏  Ctrl+`"
        )
        self.command_btn.setCheckable(True)
        self.command_shortcut = G.QShortcut(G.QKeySequence("Ctrl+`"), self)
        self.command_shortcut.activated.connect(self.command_btn.click)
        self.site_bar = W.QWidget()
        left.addWidget(self.site_bar)
        self.site_bar.hide()
        self.sequence_btn.toggled.connect(self.toggle_sequence)
        line = row(self.site_bar, 5)
        self.chain = W.QComboBox()
        self.chain.currentIndexChanged.connect(self.populate_sequence)
        self.chain.setObjectName("compact")
        self.chain.setFixedWidth(82)
        line.addWidget(self.chain)
        self.sequence = W.QListWidget()
        self.sequence.setFlow(W.QListView.Flow.LeftToRight)
        self.sequence.setHorizontalScrollMode(
            W.QAbstractItemView.ScrollMode.ScrollPerPixel
        )
        self.sequence.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.sequence.setObjectName("sequence")
        self.sequence.setFixedHeight(48)
        self.sequence.itemClicked.connect(self.select_residue)
        line.addWidget(self.sequence, 1)
        self.site = W.QLineEdit()
        self.site.setFixedWidth(110)
        self.site.setPlaceholderText("A:120-135")
        self.site.setToolTip("输入位点或范围，例如 A:120-135 或 125,148")
        self.site.returnPressed.connect(lambda: self.highlight("sticks"))
        line.addWidget(self.site)
        for title, action in [
            ("棒状", "sticks"),
            ("标注", "label"),
            ("聚焦", "zoom"),
        ]:
            button(line, title, lambda a=action: self.highlight(a), "chip")
        button(
            line,
            "清除",
            lambda: self.apply({"clear_highlights": True}),
            "quiet",
            tip="清除高亮与标注",
        )
        self.log_area = W.QFrame()
        log = row(self.log_area)
        self.logs = W.QTabWidget()
        self.console = W.QPlainTextEdit()
        self.console.setMaximumBlockCount(1500)
        self.log = W.QPlainTextEdit()
        for pane, title in [
            (self.console, "实时控制台"),
            (self.log, "完整复现脚本 (.pml)"),
        ]:
            pane.setReadOnly(True)
            pane.setObjectName("terminal")
            pane.setLineWrapMode(W.QPlainTextEdit.LineWrapMode.NoWrap)
            self.logs.addTab(pane, title)
        self.logs.setFixedHeight(126)
        self.logs.currentChanged.connect(self.update_log)
        copy = W.QPushButton("复制")
        copy.setObjectName("chip")
        copy.clicked.connect(self.copy_log)
        self.logs.setCornerWidget(copy)
        log.addWidget(self.logs)
        left.addWidget(self.log_area)
        self.log_area.hide()
        self.log_timer = C.QTimer(self)
        self.log_timer.timeout.connect(self.update_log)
        self.command_bar = W.QWidget()
        left.addWidget(self.command_bar)
        self.command_bar.hide()
        self.command_btn.toggled.connect(self.toggle_command)
        line = row(self.command_bar, 6)
        label(line, "PyMOL>", "prompt")
        self.command = CommandLine(self)
        line.addWidget(self.command, 1)
        button(line, "执行", self.execute_command, "light")
        self.log_btn = button(line, "控制台 / 脚本", self.toggle_log, "mode")
        self.log_btn.setCheckable(True)
        side = make_pane(310)
        self.panel = side
        self.splitter.setStretchFactor(0, 1)
        self.splitter.setStretchFactor(1, 0)
        self.splitter.setSizes([max(570, self.width() - 426), 390])
        self.splitter.splitterMoved.connect(self.fit_header)
        head = row(gap=5)
        side.addLayout(head)
        self.status_dot = label(head, "")
        self.status_dot.setFixedSize(8, 8)
        label(head, "Codex · 生物助手", "bioTitle", 1)
        self.history_popup = HistoryPopup(self)
        self.history_popup.selected.connect(self.restore_chat)
        self.history_popup.remove.connect(self.delete_chat)
        self.help_btn = IconButton(head, "help", "能力与提问示例", self.show_capabilities, 26)
        self.history_btn = IconButton(head, "history", "历史会话", self.show_history)
        self.new_chat_btn = IconButton(head, "plus", "新建会话", self.clear_chat)
        self.settings_btn = IconButton(head, "settings", "Codex 生物助手设置", self.settings)
        self.sync_mode()
        rule(side)
        self.feed = W.QTextBrowser()
        self.feed.setOpenLinks(False)
        self.feed.anchorClicked.connect(self.quick_prompt)
        self.feed.setObjectName("feed")
        self.feed.setMinimumHeight(42)
        self.feed.setWordWrapMode(G.QTextOption.WrapMode.WrapAtWordBoundaryOrAnywhere)
        side.addWidget(self.feed, 1)
        composer = box(side, "composer", margin=0, gap=0)
        self.composer = composer.parentWidget()
        chip = row()
        chip.setContentsMargins(6, 0, 6, 0)
        composer.addLayout(chip)
        self.attachment_btn = button(chip, "", self.remove_attachment, "mode")
        chip.addStretch()
        self.attachment_btn.hide()
        self.prompt = Prompt()
        self.prompt.setObjectName("promptInput")
        self.update_prompt_hint()
        self.prompt.setFixedHeight(56)
        self.prompt.submit.connect(self.submit)
        composer.addWidget(self.prompt)
        self.skill_palette = self.prompt.skills = SkillPalette(self.composer)
        self.skill_palette.chosen.connect(self.insert_skill)
        self.prompt.textChanged.connect(self.prompt.complete)
        toolbar = row(gap=3)
        toolbar.setContentsMargins(6, 0, 6, 6)
        composer.addLayout(toolbar)
        self.slash_btn = button(toolbar, "/", self.show_skills, "slash",
                                tip="输入 / 或点击选择生物技能")
        self.slash_btn.setFixedSize(26, 26)
        self.attach_btn = IconButton(toolbar, "clip", "附加序列、结构或文本资料", self.attach, 26)
        toolbar.addStretch()
        self.run_btn = button(toolbar, "发送 ↵", self.submit, "primary",
                              tip="按回车发送，Shift + 回车换行")
        self.run_btn.setFixedSize(66, 27)
        self.last_message = ""
        self.last_error = False
        self.welcome()
        self.tabs = self.inspector.tabs
        for title in ("外观", "组分", "模板"):
            widget = W.QWidget()
            self.tabs.addTab(widget, title)
            target = W.QVBoxLayout(widget)
            target.setContentsMargins(2, 12, 2, 2)
            target.setSpacing(6)
            if title == "外观":
                self.appearance = target
                self.style_box = self.make_combo(
                    "显示样式",
                    "style",
                    {
                        "卡通 (Cartoon)": "cartoon",
                        "卡通 + 半透明表面": "cartoon_surface",
                        "分子表面 (Surface)": "surface",
                        "球棍 (Ball & Stick)": "ball_and_stick",
                        "棒状 (Sticks)": "sticks",
                        "球体 (Spheres)": "spheres",
                        "线条 (Lines)": "lines",
                        "柔性胖瘦管 (Putty)": "putty",
                    },
                )
                self.make_segments("画布背景", "bg", scene.BG)
                self.scheme = self.make_combo("配色方案", "color_mode", scene.MODES)
                self.scheme.insertSeparator(self.scheme.count())
                self.scheme.addItem("恢复默认分色")
                self.render_mode = self.make_combo(
                    "渲染风格", "ray_trace_mode", scene.RENDERS
                )
                self.render_mode.setToolTip("光追预览和 PNG 导出时生效")
                line = row()
                target.addLayout(line)
                self.fancy = W.QCheckBox("立体管状螺旋")
                self.bridges = W.QCheckBox("显示二硫键")
                self.fancy.clicked.connect(
                    lambda on: self.apply({"cartoon_fancy_helices": on})
                )
                self.bridges.clicked.connect(
                    lambda on: self.apply({"show_disulfides": on})
                )
                line.addWidget(self.fancy)
                line.addWidget(self.bridges)
            elif title == "组分":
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
                self.components.setMinimumHeight(130)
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
                for title, preset in scene.PRESETS.items():
                    button(
                        target,
                        "真空表面静电势" if preset == "electrostatic" else title,
                        lambda v=preset: self.apply({"preset": v}),
                        "light",
                    )
                target.addStretch()
        actions = tools
        button(
            actions,
            "复制图片",
            self.copy_image,
            "light",
            tip="复制高清 PNG  Ctrl+Shift+C",
        )
        split = row(gap=0)
        actions.addLayout(split)
        self.export_btn = button(
            split,
            "导出",
            self.choose_folder,
            "primary",
            1,
            tip="导出图片与工程 · 按画布比例渲染 PNG，附会话、脚本和结构文件",
        )
        self.export_btn.setProperty("split", "main")
        self.more = menu_button(split, "▾", "primary")
        self.more.setProperty("split", "arrow")
        self.more.setToolTip("导出宽度、其他格式与上次导出目录")
        self.make_export_menu(self.more.menu())
        self.quick_save = G.QShortcut(G.QKeySequence("Ctrl+S"), self)
        self.quick_save.activated.connect(lambda: self.save_as(".pse"))
        self.shortcut = G.QShortcut(G.QKeySequence("Ctrl+Z"), self)
        self.shortcut.activated.connect(self.undo)
        self.shortcut_open = G.QShortcut(G.QKeySequence("Ctrl+O"), self)
        self.shortcut_open.activated.connect(self.choose)
        self.escape = G.QShortcut(G.QKeySequence("Esc"), self)
        self.escape.activated.connect(self.clear_selection)
        self.copy_shortcut = G.QShortcut(G.QKeySequence("Ctrl+Shift+C"), self)
        self.copy_shortcut.activated.connect(self.copy_image)

    def make_combo(self, title, key, options):
        line = row()
        self.appearance.addLayout(line)
        label(line, title, "field")
        combo = W.QComboBox()
        combo.setObjectName("field")
        for name, value in options.items():
            combo.addItem(name, value)
        line.addWidget(combo, 1)

        def activate(index):
            value = combo.itemData(index)
            plan = {"by_chain": True} if value is None else {key: value}
            self.apply(plan)

        combo.activated.connect(activate)
        return combo

    def make_segments(self, title, key, options):
        line = row()
        self.appearance.addLayout(line)
        label(line, title, "field")
        segments = row(gap=0)
        line.addLayout(segments, 1)
        self.segments[key] = {}
        for i, (name, value) in enumerate(options.items()):
            btn = button(
                segments, name, lambda v=value: self.apply({key: v}), "segment", 1
            )
            btn.setProperty("position", ("first", "middle", "last")[i])
            btn.setCheckable(True)
            self.segments[key][value] = btn

    def resizeEvent(self, event):
        super().resizeEvent(event)
        if hasattr(self, "panel"):
            small = event.size().height() < 735
            pad = 7 if small else 12
            self.stage.setContentsMargins(12, pad, 12, pad)
            compact = event.size().height() < 635
            self.panel.setSpacing(5 if compact else 7 if small else 9)
            self.appearance.setSpacing(12)
            self.logs.setFixedHeight(108 if small else 126)
            self.panel.setContentsMargins(13, pad, 13, pad)
            C.QTimer.singleShot(0, self.fit_header)

    def fit_header(self, *_):
        self.meta.setVisible(self.splitter.sizes()[0] >= 710)

    def show_skills(self):
        self.prompt.setFocus()
        self.skill_palette.present()

    def insert_skill(self, cmd):
        self.skill_palette.hide()
        text = self.prompt.toPlainText().lstrip()
        if text.startswith("/"):
            text = text.partition(" ")[2]
        self.prompt.setPlainText(cmd + " " + text)
        self.prompt.moveCursor(G.QTextCursor.End)
        self.prompt.setFocus()

    def attach(self):
        path, _ = W.QFileDialog.getOpenFileName(
            self,
            "引用资料（PDF 仅文件名）",
            "",
            "资料 (*.fa *.fasta *.txt *.md *.csv *.pdb *.cif *.mmcif *.pdf)",
        )
        if path:
            try:
                self.attachment = bio_skills.attachment(path)
            except (ValueError, OSError):
                self.message("无法读取资料。", True)
                return
            name = self.attachment[0]
            suffix = "（仅文件名）" if name.lower().endswith(".pdf") else ""
            self.attachment_btn.setText(
                "@ "
                + self.fontMetrics().elidedText(name, Qt.ElideMiddle, 138)
                + suffix
                + "   ×"
            )
            self.attachment_btn.setToolTip(name + " · 本轮发送资料摘要，点击移除")
            self.attachment_btn.show()

    def remove_attachment(self):
        self.attachment = None
        self.attachment_btn.hide()

    def update_prompt_hint(self):
        state = self.state or {}
        site = state.get("selected")
        if site:
            ref = f"{site['chain']}:{site['resn']}{site['resi']}"
            examples = "“看周围 4 Å 口袋”"
            if not site["is_ligand"] and site["residues"] == 1 and site["model"] == "model1":
                examples = "“突变成 Trp 会碰撞吗？”或" + examples
            hint = f"已选 {ref} · 可问{examples}，按 / 选技能…"
        elif state.get("model2"):
            hint = "已载入对比结构 · 可问“用 cealign 远缘叠合并对比差异区段”，或按 / 选技能…"
        elif agent.is_prediction(state):
            hint = "当前为预测模型 · 可输入 /置信度诊断 分析低 pLDDT 柔性区，或按 / 选技能…"
        else:
            hint = f"输入绘图或分析要求，输入 / 选择 {len(bio_skills.SKILLS)} 项生物技能…"
        self.prompt.setPlaceholderText(hint)

    def fill_prompt(self, text):
        self.prompt.setPlainText(text)
        self.prompt.moveCursor(G.QTextCursor.End)
        self.prompt.setFocus()

    def show_capabilities(self):
        if self.request:
            return
        dialog = CapabilitiesDialog(self)
        if dialog.exec():
            self.fill_prompt(dialog.example)
        dialog.deleteLater()

    def quick_prompt(self, url):
        if url.scheme() != "ask" or self.request:
            return
        if url.path() == "help":
            self.show_capabilities()
        elif url.path() == "continue":
            self.fill_prompt("请基于刚才的审图结论，切回或调整到最佳无裁切视角并做最终复查")
            if self.engine != "offline" and not self.attachment:
                self.submit()
        elif url.path() in ("0", "1", "2"):
            self.fill_prompt(self.examples[int(url.path())])

    def welcome(self):
        self.examples = [
            "/结合面 分析当前结合界面与氢键",
            "/顶刊插画 生成顶刊黑边插画并视觉审图",
            "/搜基因比对 搜拟南芥 BAK1 并叠合预测结构",
        ]
        self.fresh = True
        self.feed.setHtml(
            '<p style="font-size:12px;color:#697e75;margin:6px 0">输入需求直接绘图或分析，输入 / 选择生物技能</p>'
            + "".join(
                f'<p style="font-size:12px;margin:8px 0"><a style="color:#11735a;text-decoration:none" href="ask:{i}">↗ {example.split(" ", 1)[1]}</a></p>'
                for i, example in enumerate(self.examples)
            )
            + '<p style="font-size:12px;margin:12px 0"><a style="color:#627b71;text-decoration:none" href="ask:help">查看全部能力与示例 ↗</a></p>'
        )

    def started(self):
        if not self.canvas.isValid():
            self.message("画布无法启动，请检查 OpenGL 显卡驱动。", True)
            return
        self.configure()
        self.open_file(self.initial_file)
        if not self.state and self.initial_file != SAMPLE:
            error = self.last_message
            self.open_file(SAMPLE)
            self.message(error, True)

    def configure(self):
        self.cmd.set("internal_gui", 0)
        self.cmd.set("internal_feedback", 0)
        # Qt's framebuffer can go blank when the legacy OpenGL path draws text.
        self.cmd.set("use_shaders", 1)
        self.cmd.set("auto_show_selections", 1)
        self.cmd.set("auto_zoom", 0)
        self.cmd.set("animation", 0)
        self.cmd.config_mouse("three_button_viewing")
        self.cmd.button("single_left", "none", "sele")
        self.canvas.bind_right()
        self.cmd.button("double_left", "none", "sele")
        self.set_pick_mode()

    def message(self, text, error=False):
        text = str(text).replace("\n", " ")[:400]
        self.last_message = text
        self.last_error = error
        self.append_chat(
            "错误" if error else "助手", text, "#aa482e" if error else "#16725b"
        )

    def append_chat(self, who, text, color="#365f9e"):
        if who == "你":
            if self.fresh:
                self.feed.clear()
                self.fresh = False
            safe = html.escape(text).replace("\n", "<br>")
            safe = re.sub(r"^(/\S+)", r"<b>\1</b>", safe)
            self.feed.append(
                '<table width="100%" cellspacing="0" cellpadding="6" style="font-size:12px"><tr><td bgcolor="#e8f3ed">'
                f'<b style="color:#17664d">你</b>　{safe}</td></tr></table>'
            )
            self.scroll_feed()
            return
        self.feed.append(
            f'<p style="font-size:12px;line-height:140%;margin:3px 0 5px">'
            f'<span style="color:{color}"><b>{who}</b></span>　{html.escape(text)}</p>'
        )
        self.feed.verticalScrollBar().setValue(self.feed.verticalScrollBar().maximum())

    def output(self, text):
        self.console.appendPlainText(text.rstrip())
        self.logs.setCurrentIndex(0)
        if self.log_area.isHidden():
            self.toggle_log()

    def snapshot(self):
        return self.state, self.cmd.get_view(), self.cmd.get_session()

    def remember(self, before):
        self.history = (self.history + [before])[-40:]
        self.undo_btn.setEnabled(True)

    def execute_command(self):
        line = self.command.text().strip()
        if not line or not self.state:
            return
        self.command.remember(line)
        try:
            self.remember(self.snapshot())
        except Exception as error:
            self.output(f"无法保存撤销快照：{error}")
            return
        output = io.StringIO()
        cmd = self.cmd
        try:
            # This is the only entry point for local, explicitly typed commands.
            cmd._get_feedback()  # Drain older native messages before this command.
            with redirect_stdout(output), redirect_stderr(output):
                cmd.feedback("enable", "all", "output results warnings errors actions")
                cmd.do(line, echo=0)
        except Exception as err:
            print(err, file=output)
        feedback = output.getvalue().splitlines()
        for result in cmd._get_feedback() or []:
            if result.strip() and result not in feedback:
                feedback.append(result)
        self.output("\n".join([f"PyMOL> {line}", *feedback]))
        self.first_atom = None
        try:
            self.read_scene()
        except Exception as err:
            self.output(f"结构信息更新失败：{err}")
        self.refresh()
        self.canvas.setFocus()

    def read_scene(self):
        cmd = self.cmd
        self.state = dict(self.state, native=True)
        if "model1" in cmd.get_names("objects") and cmd.count_atoms("model1"):
            observed = scene.inspect_structure(cmd, "model1", session=True)
            for key in ("kind", "title", "ext2", "title2", "alignment"):
                if key in self.state and (
                    observed["model2"] or key in ("kind", "title")
                ):
                    observed[key] = self.state[key]
            if self.state.get("density") and "density_mesh" in observed["objects"]:
                observed["density"] = self.state["density"]
            if observed["sequence"] == self.state["sequence"]:
                for key in (
                    "highlights",
                    "interface",
                    "pocket",
                    "surface_alpha",
                    "color_mode",
                    "show_disulfides",
                ):
                    observed[key] = self.state[key]
                if len(observed["ligands"]) != len(self.state["ligands"]):
                    observed["pocket"] = None
            self.state = dict(observed, native=True)
        else:
            self.state = dict(
                scene.initial([], False),
                native=True,
                session=True,
                objects=cmd.get_names("objects"),
            )
        self.sync_structure()

    def sync_structure(self):
        c = self.chain.currentData()
        self.chain.blockSignals(True)
        self.chain.clear()
        for name in self.state["sequence"]:
            if self.state["polymer"]:
                self.chain.addItem((name or "无名") + " 链", name)
        self.chain.setCurrentIndex(max(0, self.chain.findData(c)))
        self.site.clear()
        self.chain.blockSignals(False)
        self.populate_sequence()
        self.meta.setText(f"{self.cmd.count_atoms('all'):,} 原子")

    def set_pick_mode(self):
        self.first_atom = None
        measuring = self.measure.isChecked()
        self.pick_mode.setEnabled(not measuring)
        self.cmd.set(
            "mouse_selection_mode",
            0 if measuring else self.granularity.checkedAction().data(),
        )
        if self.state:
            self.sync_selection()

    def clear_selection(self):
        self.measure.setChecked(False)
        self.first_atom = None
        self.cmd.delete("sele")
        self.sync_selection()

    def select_residue(self, item):
        self.cmd.select(
            "sele",
            scene.site_sel(
                dict(
                    chain=self.chain.currentData(),
                    resi=item.data(Qt.ItemDataRole.UserRole),
                )
            ),
        )
        self.cmd.enable("sele")
        self.sync_selection()

    def sync_selection(self, hit=None):
        if not self.state:
            return
        cmd = self.cmd
        info = None
        if "sele" in cmd.get_names("selections", enabled_only=1) and cmd.count_atoms(
            "sele"
        ):
            atoms = []
            cmd.iterate(
                "sele",
                "add((model, chain, resn, resi, name, index, segi))",
                space={"add": atoms.append},
            )
            picked = (
                next((a for a in atoms if hit == (a[0], a[5])), atoms[0])
                if hit
                else atoms[0]
            )
            model, chain, resn, resi, name, index, segi = picked
            residues = len({(m, c, n, r, seg) for m, c, n, r, _, _, seg in atoms})
            atom = f"({model} and index {index})"
            ligand = bool(cmd.count_atoms(atom + " and organic"))
            info = dict(
                model=model,
                chain=chain,
                resn=resn,
                resi=resi,
                name=name,
                index=index,
                atoms=len(atoms),
                residues=residues,
                is_ligand=ligand,
            )
            summary = (
                f"{chain or '无名'} 链 · {resn} {resi}（{name} 等 {len(atoms)} 原子）"
            )
            if len(atoms) == 1:
                summary = f"{model} · {chain}:{resn}{resi} · {name}"
            if residues > 1:
                group = f"{chain} 链" if all(a[1] == chain for a in atoms) else "多链"
                summary = f"{model} · {group} · {residues} 残基 / {len(atoms)} 原子"
            elif ligand:
                summary = f"配体 {resn} {chain}:{resi}（{len(atoms)} 原子）"
            self.selection_title = summary
            hint = "已点选　" + summary
        else:
            hint = ""
        previous = self.state.get("selected")
        if (
            "selected" not in self.state
            or previous != info
            or (info and not self.sequence.selectedItems())
        ):
            self.state = dict(self.state, selected=info)
            self.sequence.clearSelection()
            if info:
                self.site.setText(f"{chain}:{resi}")
                if model == "model1" and cmd.count_atoms(atom + " and polymer"):
                    self.chain.setCurrentIndex(self.chain.findData(chain))
                    for i in range(self.sequence.count()):
                        item = self.sequence.item(i)
                        if item.data(Qt.ItemDataRole.UserRole) == resi:
                            self.sequence.setCurrentItem(item)
                            self.sequence.scrollToItem(
                                item, W.QAbstractItemView.ScrollHint.PositionAtCenter
                            )
                            break
            elif previous:
                self.site.clear()
        self.update_prompt_hint()
        measuring = self.measure.isChecked()
        if measuring:
            hint = (
                f"测距　{self.first_atom[1]}　→　请点第二个原子（Esc 退出）"
                if self.first_atom
                else "测距模式：请依次点击两个原子测量距离（Esc 退出）"
            )
        if info and previous != info and (self.state.get("density") or {}).get("local"):
            self.change_density()
        self.hud_bar.setVisible(bool(info) or measuring)
        self.hud.setText(hint.partition("（")[0] if info and not measuring else hint)
        self.hud.setToolTip(hint)
        for obj in self.hud_buttons[:-1]:
            obj.setVisible(bool(info) and not measuring)
        self.hud_buttons[-1].setVisible(bool(info) or measuring)
        self.mut_btn.setVisible(
            bool(
                info
                and not measuring
                and info["model"] == "model1"
                and residues == 1
                and cmd.count_atoms("(first sele) and polymer.protein")
            )
        )
        self.canvas.update()
        return info

    def picked(self, menu=None):
        hit = []
        if menu is not None:
            mode = (
                0
                if self.measure.isChecked()
                else self.granularity.checkedAction().data()
            )
            self.cmd.set("mouse_selection_mode", mode)
            hit = self.cmd.index("?sele")
            if hit and mode:
                expand = {1: "byres", 2: "bychain", 5: "byobj"}[mode]
                self.cmd.select("sele", f"{expand} (sele)")
        info = self.sync_selection(hit[0] if hit else None)
        if menu is not None:
            self.context_menu(menu, info)
        elif info and self.measure.isChecked() and info["atoms"] == 1:
            self.measure_atom(info)

    def measure_atom(self, info):
        atom = (info["model"], info["index"])
        title = "{chain}:{resn}{resi}:{name}".format(**info)
        if not self.first_atom:
            self.first_atom = (atom, title)
            self.sync_selection()
            return
        start, first_title = self.first_atom
        if start == atom:
            self.message("请点选另一个原子。", True)
            return
        self.first_atom = None
        cmd = self.cmd
        before = self.snapshot()
        try:
            name = cmd.get_unused_name("dist_", alwaysnumber=1)
            first = cmd.get_unused_name("_desk_first")
            cmd.select_list(first, start[0], [start[1]], mode="index")
            distance = cmd.distance(name, first, "sele")
            cmd.set("dash_color", "0xffae24", name)
            cmd.set("label_color", "front", name)
            cmd.set("label_distance_digits", 2, name)
            cmd.show("labels", name)
            cmd.delete(first)
            self.state = dict(self.state, native=True)
            self.remember(before)
            self.refresh()
            text = f"测距：{first_title} ↔ {title} = {distance:.2f} Å"
            self.console.appendPlainText(text)
            self.message(text)
        except Exception as err:
            self.restore(before)
            self.message(err, True)

    def clear_distances(self):
        names = [
            n
            for n in self.cmd.get_names("objects")
            if n.startswith("dist_") and self.cmd.get_type(n) == "object:measurement"
        ]
        self.first_atom = None
        if names:
            self.edit_objects(names, "delete")
        self.sync_selection()

    def native_edit(self, action, *args, rescan=False, **kwargs):
        """Keep an entire local edit (including partial failures) atomic."""
        before = None
        try:
            before = self.snapshot()
            report = action(*args, **kwargs)
            self.state = dict(
                self.state, native=True, objects=self.cmd.get_names("objects")
            )
            if rescan:
                self.first_atom = None
                self.read_scene()
            self.refresh()
            self.remember(before)
            if isinstance(report, str) and report:
                self.message(report)
            return True
        except Exception as err:
            if before:
                self.restore(before)
            self.message(f"未完成操作。{err}", True)
            return False

    def native_menu_done(self):
        try:
            self.read_scene()
            self.drag_bar.setVisible(self.cmd.get_editor_scheme() == 3)
            if self.cmd.get_setting_int("internal_gui"):
                self.cmd.set("internal_gui", 0)
            self.canvas.bind_right()
            self.refresh()
        except Exception as err:
            self.message(f"更新会话失败。{err}", True)

    def edit_objects(self, names, operation):
        def edit():
            for name in names:
                getattr(self.cmd, operation)(name)
            if "hbonds" in names and operation == "delete" and self.state["pocket"]:
                self.state = dict(
                    self.state, pocket=dict(self.state["pocket"], hbonds=False)
                )

        self.native_edit(edit, rescan=operation == "delete")

    def pick_color(self, sel=None):
        color = W.QColorDialog.getColor(G.QColor("#db5751"), self, "修改选区颜色")
        if color.isValid():
            if sel:
                self.native_edit(
                    self.cmd.color, "0x" + color.name()[1:], sel, rescan=True
                )
            else:
                self.apply({"selection": {"color": color.name()}})

    def show_scope(self, sel, rep):
        if rep == "ball_and_stick":
            self.cmd.set("sphere_scale", 0.25, sel)
            self.cmd.set("stick_radius", 0.14, sel)
            self.cmd.show("sticks", sel)
            self.cmd.show("spheres", sel)
        else:
            if rep == "spheres":
                self.cmd.unset("sphere_scale", sel)
            self.cmd.show(rep, sel)

    def scope_menu(self, menu, sel):
        show = menu.addMenu("显示样式")
        for title, rep in [
            ("卡通 (Cartoon)", "cartoon"),
            ("棒状 (Sticks)", "sticks"),
            ("球棍 (Ball && Stick)", "ball_and_stick"),
            ("球体 (Spheres)", "spheres"),
            ("分子表面 (Surface)", "surface"),
            ("网格 (Mesh)", "mesh"),
            ("点云 (Dots)", "dots"),
            ("线条 (Lines)", "lines"),
        ]:
            menu_action(
                show,
                title,
                lambda r=rep: self.native_edit(self.show_scope, sel, r, rescan=True),
            )
        hide = menu.addMenu("隐藏")
        for title, rep in [
            ("隐藏全部", "everything"),
            ("仅隐藏棒状", "sticks"),
            ("仅隐藏表面", "surface"),
            ("仅隐藏标签", "labels"),
        ]:
            menu_action(
                hide,
                title,
                lambda r=rep: self.native_edit(self.cmd.hide, r, sel, rescan=True),
            )
        menu_action(
            hide,
            "隐藏非极性氢",
            lambda: self.native_edit(
                self.cmd.hide,
                "everything",
                f"({sel}) and hydro and neighbor elem C",
                rescan=True,
            ),
        )
        menu_action(menu, "单独修改颜色…", lambda: self.pick_color(sel))
        menu_action(
            menu,
            "对准最佳视角 (Orient)",
            lambda: self.native_edit(self.cmd.orient, sel, animate=0),
        )
        menu_action(
            menu,
            "设为旋转中心 (Origin)",
            lambda: self.native_edit(self.cmd.origin, sel),
        )

    def split_object(self, sel, extract):
        def split():
            name = self.cmd.get_unused_name(
                "extract_" if extract else "copy_", alwaysnumber=1
            )
            operation = self.cmd.extract if extract else self.cmd.create
            operation(name, sel, zoom=0)
            scene.require(self.cmd.count_atoms(name), "没有可提取的原子。")
            self.cmd.select("sele", name, enable=1)
            return f"已创建 {name}，可在「组分」中单独操作。"

        self.native_edit(split, rescan=True)

    def custom_shift(self, sel):
        distance, ok = W.QInputDialog.getDouble(
            self,
            "空间平移拆解",
            "沿远离其余原子中心的方向平移（Å，负值靠近）",
            12,
            -1000,
            1000,
            2,
        )
        if ok and distance:
            self.native_edit(tools3d.translate, self.cmd, sel, distance=distance)

    def start_drag(self, model, mode=1):
        if self.native_edit(self.cmd.drag, model, mode=mode):
            self.drag_bar.show()
            self.canvas.setFocus()

    def finish_drag(self):
        if not self.drag_bar.isHidden():
            self.cmd.drag()
            self.cmd.set_wizard()
            self.drag_bar.hide()
            self.configure()
            self.canvas.update()

    def structure_menu(self, menu, scopes):
        residue, chain, model = scopes["residue"], scopes["chain"], scopes["object"]
        extract = menu.addMenu("提取为独立对象 (Extract)")
        copy = menu.addMenu("复制为新对象 (Copy to Object)")
        for title, sel in [("当前残基 / 配体", residue), ("整条链", chain)]:
            menu_action(
                extract, "提取" + title, lambda s=sel: self.split_object(s, True)
            )
            menu_action(copy, "复制" + title, lambda s=sel: self.split_object(s, False))
        menu_action(copy, "复制整个对象", lambda: self.split_object(model, False))
        shift = menu.addMenu("空间平移拆解（拉开结合面）")
        menu_action(
            shift,
            "向镜头外拉开 12 Å（拆解展示）",
            lambda: self.native_edit(tools3d.translate, self.cmd, chain),
        )
        for axis, i in [("X", 0), ("Y", 1)]:
            for delta in [10, -10]:
                vector = [0, 0, 0]
                vector[i] = delta
                menu_action(
                    shift,
                    f"沿 {axis} 轴平移 {delta:+d} Å",
                    lambda v=vector: self.native_edit(
                        tools3d.translate, self.cmd, chain, v
                    ),
                )
        menu_action(shift, "自定义平移距离…", lambda: self.custom_shift(chain))
        shift.addSeparator()
        menu_action(
            shift,
            "启用鼠标自由拖拽此对象 (Drag Matrix)",
            lambda: self.start_drag(model),
        )
        menu_action(
            shift, "拖拽对象坐标 (Drag Coords)", lambda: self.start_drag(model, 0)
        )
        menu_action(
            menu,
            "局部几何构象松弛 (Clean)",
            lambda: self.native_edit(tools3d.clean_local, self.cmd, residue),
        )
        menu.addSeparator()
        for title, sel in [
            ("删除选中残基 / 配体", residue),
            ("删除整条链", chain),
            ("一键清理全部结晶水与溶剂", "solvent"),
        ]:
            menu_action(
                menu,
                title,
                lambda s=sel: self.native_edit(self.cmd.remove, s, rescan=True),
            )

    def insert_note(self, atom):
        text, ok = W.QInputDialog.getText(self, "悬浮文字批注", "批注内容")
        if ok and text.strip():
            self.native_edit(
                tools3d.add_note, self.cmd, atom, text.strip(), rescan=True
            )

    def fit_scene(self):
        self.cmd.orient("enabled", animate=0)
        self.cmd.zoom("enabled", buffer=3, animate=0)

    def context_menu(self, position, info):
        menu = self.menu = W.QMenu(self)
        menu.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
        atom = None
        if info:
            scopes = tools3d.pick_scopes(info)
            atom = scopes["atom"]
            menu.addAction(self.selection_title).setEnabled(False)
            menu.addSeparator()
            for title, option in [
                ("居中聚焦选区", "zoom"),
                ("切换棒状突出显示", "sticks"),
                ("添加 / 清除残基标签", "label"),
                ("4Å 结合口袋与氢键", "pocket"),
            ]:
                rep = {"sticks": "sticks", "label": "labels"}.get(option)
                enabled = not rep or not self.cmd.count_atoms(f"sele and rep {rep}")
                menu_action(
                    menu,
                    title,
                    lambda k=option, v=enabled: self.native_edit(
                        scene.style_selection, self.cmd, {k: v}
                    ),
                )
            if info["model"] == "model1" and self.cmd.count_atoms(
                atom + " and polymer.protein"
            ):
                menu_action(menu, "虚拟氨基酸点突变…", self.mutation_dialog)
            fine = menu.addMenu("按层级精细操作")
            for title, key in [
                ("当前原子 (Atom)", "atom"),
                ("当前残基 (Residue)", "residue"),
                ("所在整条链 (Chain)", "chain"),
                ("整个对象 (Object)", "object"),
            ]:
                self.scope_menu(fine.addMenu(title), scopes[key])
            self.structure_menu(menu.addMenu("结构拆解、移动与清理"), scopes)
            menu_action(menu, "清除选区", self.clear_selection)
            menu.addSeparator()
        menu_action(
            menu,
            "在此处插入悬浮文字批注… (Pseudoatom Label)",
            lambda: self.insert_note(atom),
        )
        menu_action(menu, "复位全景视角", lambda: self.native_edit(self.fit_scene))
        menu_action(menu, "光追高清预览 (Ray)", self.ray)
        menu_action(menu, "复制当前画面到剪贴板", self.copy_image)
        menu.addSeparator()
        menu_action(
            menu,
            "弹出原版 PyMOL 黑框菜单 (Shift+右键)",
            lambda: self.canvas.open_native_menu(position),
        )
        menu.popup(position)

    def standard_view(self, axis):
        plan = [{"fit": True}]
        if axis:
            plan.append({"turn": {"axis": axis, "angle": 90}})
        self.apply({"actions": plan})

    def make_view_menu(self, line):
        tools = menu_button(line, "视角与工具  ▾").menu()
        for title, axis in [("正视", None), ("侧视", "y"), ("俯视", "x")]:
            menu_action(tools, title, lambda a=axis: self.standard_view(a))
        tools.addSeparator()
        for title, axis, angle in [
            ("左转", "y", -15),
            ("右转", "y", 15),
            ("上转", "x", 15),
            ("下转", "x", -15),
            ("绕 Z 轴 −", "z", -15),
            ("绕 Z 轴 +", "z", 15),
        ]:
            menu_action(
                tools,
                title + " 15°",
                lambda a=axis, v=angle: self.apply({"turn": {"axis": a, "angle": v}}),
            )
        self.rock = tools.addAction("立体摇摆 (Rock)")
        self.rock.setCheckable(True)
        self.rock.triggered.connect(lambda on: self.cmd.rock(int(on)))
        tools.addSeparator()
        menu_action(tools, "保存当前机位", self.save_view)
        self.views = tools.addMenu("已存机位")
        self.views.setEnabled(False)
        tools.addSeparator()
        self.measure = tools.addAction("点选测距模式")
        self.measure.setCheckable(True)
        self.measure.toggled.connect(self.set_pick_mode)
        self.clear_dist = menu_action(tools, "清除测距", self.clear_distances)
        self.clear_dist.setVisible(False)
        self.pick_mode = tools.addMenu("点选粒度")
        self.granularity = G.QActionGroup(self.pick_mode)
        for title, value in [("按残基", 1), ("按链", 2), ("按原子", 0), ("按对象", 5)]:
            action = self.pick_mode.addAction(title)
            self.granularity.addAction(action)
            action.setData(value)
            action.setCheckable(True)
            action.setChecked(value == 1)
        self.granularity.triggered.connect(self.set_pick_mode)

    def sync_bookmarks(self):
        self.views.clear()
        for name in self.bookmarks:
            menu_action(self.views, name.replace("&", "&&"), lambda n=name: self.recall_view(n))
        self.views.setEnabled(bool(self.bookmarks))

    def save_view(self, name=""):
        if not name:
            index = len(self.bookmarks) + 1
            while f"机位 {index}" in self.bookmarks:
                index += 1
            name = f"机位 {index}"
        self.bookmarks[name] = self.cmd.get_view()
        self.sync_bookmarks()
        return name

    def recall_view(self, name, *, remember=True):
        if isinstance(name, int):
            name = list(self.bookmarks)[name]
        scene.require(name in self.bookmarks, "找不到机位，请先查看已存机位。")
        if remember:
            self.remember((self.state, self.cmd.get_view(), None))
        self.cmd.set_view(self.bookmarks[name], animate=0)
        self.canvas.update()

    def ray(self):
        W.QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        try:
            self.cmd.ray(*self.cmd.get_viewport())
            self.canvas.update()
        except Exception as err:
            self.message(err, True)
        finally:
            W.QApplication.restoreOverrideCursor()

    def copy_image(self):
        W.QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        try:
            with tempfile.TemporaryDirectory() as directory:
                file = str(Path(directory) / "frame.png")
                width = self.resolutions.checkedAction().data()
                self.cmd.png(
                    file,
                    width,
                    round(width * self.canvas.height() / self.canvas.width()),
                    dpi=300,
                    ray=1,
                )
                image = G.QImage(file)
                scene.require(not image.isNull(), "没有可复制的画面。")
                W.QApplication.clipboard().setImage(image)
                self.message(
                    f"已复制 {image.width()} × {image.height()} 图片，可直接粘贴。"
                )
        except Exception as err:
            self.message(err, True)
        finally:
            W.QApplication.restoreOverrideCursor()

    def toggle_sequence(self, visible):
        self.site_bar.setVisible(visible)
        self.sequence_btn.setText("序列  ▴" if visible else "序列  ▾")
        if visible and self.sequence.selectedItems():
            self.sequence.scrollToItem(
                self.sequence.currentItem(),
                W.QAbstractItemView.ScrollHint.PositionAtCenter,
            )

    def toggle_command(self, visible):
        self.command_bar.setVisible(visible)
        self.command_btn.setText("PyMOL>  ▴" if visible else "PyMOL>  ▾")
        if visible:
            self.command.setFocus()
        elif self.log_btn.isChecked():
            self.toggle_log()

    def toggle_log(self):
        visible = self.log_area.isHidden()
        if visible:
            self.command_btn.setChecked(True)
            self.update_log()
            self.log_timer.start(400)
        else:
            self.log_timer.stop()
        self.log_area.setVisible(visible)
        self.log_btn.setChecked(visible)

    def update_log(self):
        if not self.state:
            return
        width = self.resolutions.checkedAction().data()
        height = round(width * self.canvas.height() / self.canvas.width())
        txt = scene.script(self.state, self.cmd.get_view(), self.ext, width, height)
        if self.log.toPlainText() != txt:
            self.log.setPlainText(txt)

    def copy_log(self):
        self.update_log()
        W.QApplication.clipboard().setText(self.logs.currentWidget().toPlainText())
        self.message(
            "已复制控制台文本。"
            if self.logs.currentIndex() == 0
            else "已复制。请在导出的工程目录内回放。"
        )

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
        if key == "density":
            C.QTimer.singleShot(0, self.toggle_mesh)
            return
        if key == "object":
            C.QTimer.singleShot(
                0, lambda: self.edit_objects([value], "enable" if show else "disable")
            )
            return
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
            if col == 1 and title:
                obj.setStyleSheet("padding: 5px 1px")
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
        add(
            tree,
            f"二硫键  ·  {s['disulfides']} 对",
            "show_disulfides",
            None,
            s["show_disulfides"],
        )
        enabled = set(self.cmd.get_names("objects", enabled_only=1))
        groups = {}
        if s.get("density"):
            group = groups["测量与网格对象"] = add(tree, "测量与网格对象")
            group.setExpanded(True)
            item = add(
                group, "电子密度网格", "density", None, "density_mesh" in enabled
            )
            control(item, 2, "移除", self.remove_mesh)
        for name in self.cmd.get_names("objects"):
            if name in ("density_mesh", "density_map", *scene.ESP_OBJECTS):
                continue
            if name == "model1" or name == "model2" and s["model2"]:
                continue
            category = (
                "测量与网格对象"
                if self.cmd.get_type(name) in ("object:measurement", "object:mesh")
                else "会话对象"
            )
            if category not in groups:
                groups[category] = add(tree, category)
                groups[category].setExpanded(True)
            item = add(groups[category], name, "object", name, name in enabled)
            if self.cmd.get_type(name) == "object:molecule":
                control(
                    item,
                    1,
                    "聚焦",
                    lambda n=name: self.native_edit(
                        self.cmd.zoom, n, buffer=4, animate=0
                    ),
                )
            control(item, 2, "删除", lambda n=name: self.edit_objects([n], "delete"))
        self.clear_dist.setVisible(
            any(
                n.startswith("dist_") and self.cmd.get_type(n) == "object:measurement"
                for n in self.cmd.get_names("objects")
            )
        )
        root.setExpanded(expanded[0] if expanded else True)
        lig.setExpanded(expanded[1] if len(expanded) > 1 else True)
        tree.verticalScrollBar().setValue(pos)
        tree.blockSignals(False)

    def recent_files(self):
        try:
            path = assistant_api.settings_path().with_name("recent.json")
            entries = json.loads(path.read_text(encoding="utf8"))
            if isinstance(entries, list):
                return [
                    v for v in entries if isinstance(v, str) and 0 < len(v) < 32768
                ][:10]
        except (OSError, ValueError):
            pass
        return []

    def remember_file(self, value):
        try:
            path = assistant_api.settings_path().with_name("recent.json")
            entries = [value] + [
                v for v in self.recent_files() if v.casefold() != value.casefold()
            ]
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
                f.write(json.dumps(entries[:10]).encode())
            Path(f.name).replace(path)
        except OSError:
            self.message("无法写入最近打开记录。", True)

    def recent_menu(self):
        menu = self.recent
        menu.clear()
        for value in self.recent_files():
            title = self.fontMetrics().elidedText(
                value, Qt.TextElideMode.ElideMiddle, 480
            )
            action = menu.addAction(title.replace("&", "&&"))
            action.setToolTip(value)
            action.triggered.connect(lambda checked=False, v=value: self.reopen(v))
        if not menu.actions():
            menu.addAction("暂无记录").setEnabled(False)

    def reopen(self, value):
        if Path(value).is_absolute():
            self.open_file(Path(value))
        else:
            gene, _, code = value.rpartition(" · ")
            self.online(code.removesuffix(" (AlphaFold)"), gene=gene)

    def make_export_menu(self, menu):
        menu.addAction("图片宽度  ·  300 dpi").setEnabled(False)
        self.resolutions = G.QActionGroup(menu)
        for width in (900, 1800, 3000, 4500):
            action = menu.addAction(f"{width:,} px")
            self.resolutions.addAction(action)
            action.setData(width)
            action.setCheckable(True)
            action.setChecked(width == 1800)
        menu.addSeparator()
        menu_action(menu, "快速保存会话 (.pse)\tCtrl+S", lambda: self.save_as(".pse"))
        for title, ext in [
            ("导出氨基酸序列 (.fasta)", ".fasta"),
            ("导出当前结构或选区 (.pdb / .cif)", ".pdb .cif"),
            ("导出 3D 打印 / PPT 三维模型 (.stl / .obj)", ".stl .obj"),
            ("导出 360° 旋转动图 (.gif)", ".gif"),
        ]:
            menu.addAction(title).triggered.connect(
                lambda checked=False, e=ext: self.save_as(e)
            )
        menu.addSeparator()
        self.open_dest = menu_action(menu, "打开上次导出目录", self.open_last)
        self.edit_dest = menu_action(menu, "在经典界面继续编辑", self.edit_last)
        self.open_dest.setEnabled(False)
        self.edit_dest.setEnabled(False)

    def save_as(self, formats):
        if not self.state:
            return
        options = {f"{x[1:].upper()} (*{x})": x for x in formats.split()}
        title = (
            "导出当前选区"
            if ".pdb" in formats and self.state.get("selected")
            else "保存文件"
        )
        value, selected = W.QFileDialog.getSaveFileName(
            self, title, "", ";;".join(options)
        )
        if not value:
            return
        path = Path(value)
        if not path.suffix:
            path = path.with_suffix(options.get(selected, formats.split()[0]))
            if (
                path.exists()
                and W.QMessageBox.question(self, "覆盖文件", f"覆盖 {path.name}？")
                != W.QMessageBox.Yes
            ):
                return
        W.QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        try:
            scene.require(
                path.suffix.lower() in options.values(), "请使用所选格式的扩展名。"
            )
            exports.save(self.cmd, self.state, path, self.grab_frame)
            self.message("已保存 " + str(path))
        except Exception as exc:
            self.message("保存失败。" + str(exc), True)
        finally:
            W.QApplication.restoreOverrideCursor()
            self.canvas.update()

    def grab_frame(self):
        self.canvas.repaint()
        frame = self.canvas.grabFramebuffer()
        if frame.width() > 720:
            frame = frame.scaledToWidth(720, Qt.TransformationMode.SmoothTransformation)
        return frame

    def mutation_dialog(self):
        selected = self.state.get("selected") or {}
        dialog = W.QDialog(self)
        dialog.setWindowTitle("虚拟点突变 · 主结构")
        form = W.QFormLayout(dialog)
        chain = W.QComboBox()
        for c in self.state["sequence"]:
            chain.addItem(c or "无名", c)
        chain.setCurrentIndex(max(0, chain.findData(selected.get("chain"))))
        resi = W.QLineEdit(selected.get("resi", ""))
        amino = W.QComboBox()
        for code, name in tools3d.AMINO.items():
            amino.addItem(code + " · " + name, code)
        form.addRow("链", chain)
        form.addRow("残基编号", resi)
        form.addRow("突变为", amino)
        form.addRow(W.QLabel("使用 PyMOL 侧链构象库，未进行能量最小化。"))
        buttons = W.QDialogButtonBox(W.QDialogButtonBox.Ok | W.QDialogButtonBox.Cancel)
        buttons.accepted.connect(dialog.accept)
        buttons.rejected.connect(dialog.reject)
        form.addRow(buttons)
        if dialog.exec():
            self.mutate(chain.currentData(), resi.text().strip(), amino.currentData())

    def mutate(self, chain, resi, target):
        before = self.snapshot()
        try:
            self.state, report = tools3d.mutate(
                self.cmd, self.state, chain, resi, target
            )
            self.configure()
            self.sync_structure()
            self.refresh()
            self.remember(before)
            self.message(report)
            return True
        except Exception as exc:
            self.restore(before)
            self.message("突变失败。" + str(exc), True)
            return False

    def open_pae(self):
        if self.request or not self.state:
            return
        if self.local_pae is not None:
            self.pae_ready((self.name.text(), self.local_pae, None))
            return
        load = self.state["kind"] != "AlphaFold"
        if load:
            acc, ok = W.QInputDialog.getText(
                self,
                "PAE 热图",
                "输入 UniProt 登录号（如 Q94F62）。将同时载入对应的 AlphaFold 模型并替换当前主结构。",
            )
            if not ok:
                return
            acc = acc.strip().upper()
        else:
            acc = self.state["title"].split()[0]
        self.start_download(
            Lookup(self, download_pae, acc, load), "正在查询 AlphaFold DB"
        )

    def pae_ready(self, result):
        if isinstance(result, Exception):
            self.message("PAE 下载失败。" + str(result), True)
            return
        acc, matrix, model = result
        if model and not self.install(model[0], ".cif", model[1], model[2], False):
            return
        if self.local_pae is None and len(matrix) != sum(
            len(seq) for seq in self.state["sequence"].values()
        ):
            self.message("PAE 长度与主结构不一致，无法联动。", True)
            return
        if self.pae_panel:
            self.pae_panel.close()
        linked = self.local_pae is None or bool(self.pae_tokens)
        self.pae_panel = pae.show_panel(self, acc, matrix, linked=linked)
        self.pae_panel.finished.connect(lambda _: setattr(self, "pae_panel", None))
        if not linked:
            self.message("PAE 长度与主结构不一致，仅显示热图。")
        else:
            self.message("已打开预测误差热图。横纵轴均为模型中的位置。")

    def select_pae(self, a, b, c, d):
        if self.pae_tokens:
            keys = set(self.pae_tokens[a - 1 : b] + self.pae_tokens[c - 1 : d])
            indices = []
            self.cmd.iterate(
                "model1",
                "_ = (chain,resi) in keys and indices.append(index)",
                space={"keys": keys, "indices": indices},
            )
            self.cmd.select_list("sele", "model1", indices, mode="index")
        else:
            self.cmd.select(
                "sele", f"model1 and polymer.protein and resi {a}-{b}+{c}-{d}"
            )
        self.cmd.enable("sele")
        self.sync_selection()

    def choose_density(self):
        patterns = " ".join(
            "*" + x
            for x in structures.SUFFIXES
            if x.removesuffix(".gz") in structures.MAPS
        )
        name, _ = W.QFileDialog.getOpenFileName(
            self, "叠加密度图", "", f"密度图 ({patterns})"
        )
        if name:
            self.open_file(Path(name))

    def add_density(self, data, ext, path):
        before = self.snapshot() if self.state else None
        try:
            settings = tools3d.load_map(self.cmd, data, ext)
            settings["local"] = bool(self.state and self.state.get("selected"))
            tools3d.mesh(self.cmd, settings)
            if not self.state:
                self.state = scene.initial([], False)
                self.data, self.ext, self.data2 = b"", ".pse", None
                self.name.setText(path.name)
            self.state = dict(self.state, native=True, density=settings)
            self.refresh()
            if before:
                self.remember(before)
            self.remember_file(str(path.resolve()))
            self.message("已叠加密度网格。等值面以全图均值和标准差计算。")
        except Exception:
            if before:
                self.restore(before)
            raise

    def sync_density(self):
        density = self.state.get("density")
        self.density_bar.setVisible(bool(density))
        if density:
            with C.QSignalBlocker(self.sigma):
                self.sigma.setValue(density["sigma"])
            self.local_mesh.setChecked(density["local"])
            visible = "density_mesh" in self.cmd.get_names("objects", enabled_only=1)
            self.hide_mesh.setText("隐藏密度图" if visible else "显示密度图")

    def change_density(self, *_):
        old = self.state["density"]
        updated = dict(old, sigma=self.sigma.value(), local=self.local_mesh.isChecked())
        try:
            tools3d.mesh(self.cmd, updated)
            self.state = dict(self.state, density=updated, native=True)
        except Exception as exc:
            self.message(str(exc), True)
        self.sync_density()
        self.draw_components()
        self.canvas.update()

    def toggle_mesh(self):
        if "density_mesh" in self.cmd.get_names("objects", enabled_only=1):
            self.cmd.disable("density_mesh")
        else:
            self.cmd.enable("density_mesh")
        self.sync_density()
        self.draw_components()
        self.canvas.update()

    def remove_mesh(self):
        self.remember(self.snapshot())
        self.cmd.delete("density_mesh")
        self.cmd.delete("density_map")
        self.state = dict(self.state, density=None, native=True)
        self.refresh()

    def choose(self, compare=False):
        if self.request:
            return
        formats = " ".join(
            "*" + x
            for x in structures.SUFFIXES
            if not compare or x == ".zip" or x.removesuffix(".gz") in structures.COORD
        )
        name, _ = W.QFileDialog.getOpenFileName(
            self,
            "载入对比结构" if compare else "打开结构文件",
            "",
            f"结构文件 ({formats})",
        )
        if name:
            self.open_file(Path(name), compare=compare)

    def open_search(self, query="", taxon="33090"):
        if self.request:
            return
        if self.gene_dialog is None:
            self.gene_dialog = GeneSearchDialog(self)
        dialog = self.gene_dialog
        dialog.tabs.setCurrentIndex(0)
        for check in (dialog.compare, dialog.library_compare):
            check.setChecked(False)
            check.setEnabled(bool(self.state))
        dialog.open()
        dialog.query.setFocus()
        dialog.query.selectAll()
        if query:
            dialog.start(query, taxon)
        elif dialog.results.currentRow() >= 0:
            dialog.show_hit(dialog.results.currentRow())

    def online(self, code=None, compare=False, gene=""):
        if self.request:
            return
        if code is None:
            return self.open_search()
        if structures.parse_direct_target(code) == ("pdb", "8WEC"):
            self.open_file(SAMPLE, compare=compare, gene=gene)
            return
        job = Lookup(self, structures.fetch, code)
        job.gene, job.compare = gene, compare
        self.start_download(job, "正在获取结构")

    def start_download(self, job, stage):
        self.request = job
        self.downloads.add(job)
        self.download.report(0, 0, stage)
        job.progress.connect(self.download_progress)
        job.finished.connect(self.download_done)
        job.start()

    def download_progress(self, received, total, stage):
        if self.sender() is self.request:
            self.download.report(
                received, 0 if stage.startswith("正在查询") else total, stage
            )

    def cancel_download(self):
        if isinstance(self.request, Lookup):
            self.request.stop.set()
            self.request = None
            self.download.hide()
            self.message("已取消下载。")

    def download_done(self):
        job = self.sender()
        self.downloads.remove(job)
        job.deleteLater()
        if job is not self.request:
            return
        self.request = None
        self.download.hide()
        if job.operation is download_pae:
            self.pae_ready(job.value)
        elif isinstance(job.value, Exception):
            self.message("下载失败，请检查编号与网络。" + str(job.value), True)
        else:
            data, title, kind = job.value
            self.install(data, ".cif", title, kind, job.compare, gene=job.gene)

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

    def open_file(self, path, *, compare=False, trusted=False, gene=""):
        if self.request:
            return
        try:
            metadata = {}
            data, ext = structures.read_local(path, metadata)
            if ext in structures.MAPS:
                self.add_density(data, ext, path)
                return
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
                (
                    "内置示例"
                    if path == SAMPLE
                    else "本地预测模型"
                    if metadata
                    else "本地 " + ext[1:].upper()
                ),
                compare,
                path,
                gene=gene,
                prediction=metadata,
            )
        except Exception as err:
            self.message("无法载入。" + str(err), True)

    def install(
        self,
        data,
        ext,
        title,
        kind,
        compare,
        path=None,
        *,
        gene="",
        prediction=None,
        agent_turn=False,
    ):
        W.QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        old = None
        try:
            self.finish_drag()
            self.canvas.native_popup = False
            old = self.cmd.get_session() if self.state and not agent_turn else None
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
                    if new["alignment"]["method"] != "super":
                        new["native"] = True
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
                        new["native"] = True
                        density = tools3d.saved_density(self.cmd)
                        if density:
                            new.update(native=True, density=density)
                        self.cmd.save(str(local))
                        data = local.read_bytes()
                    else:
                        if kind == "AlphaFold" or prediction:
                            new["color_mode"] = "plddt"
                        scene.paint(self.cmd, new)
                        scene.fit(self.cmd, new)
                    self.data, self.ext, self.data2 = data, ext, None
                    self.name.setText(title)
                    self.name.setToolTip(str(path or title))
                    self.meta.setText(f"{self.cmd.count_atoms('?model1'):,} 原子")
                    self.site.clear()
                    self.chain.clear()
                    for c in new["colors"]:
                        if new["polymer"]:
                            self.chain.addItem((c or "无名") + " 链", c)
            if not compare and self.pae_panel:
                self.pae_panel.close()
                self.pae_panel = None
            self.state = new
            if not agent_turn:
                self.history.clear()
                if not compare:
                    self.clear_chat()
            self.measure.setChecked(False)
            self.first_atom = None
            if not compare:
                self.local_pae = (prediction or {}).get("pae")
                self.pae_tokens = (prediction or {}).get("tokens")
                if self.local_pae is not None and not self.pae_tokens:
                    positions = [
                        (chain, resi)
                        for chain, residues in new["sequence"].items()
                        for resi in residues
                    ]
                    if len(positions) == len(self.local_pae):
                        self.pae_tokens = positions
                self.views.clear()
                self.views.setEnabled(False)
                self.bookmarks.clear()
            self.populate_sequence()
            self.refresh()
            if agent_turn:
                return True
            if compare or path != SAMPLE:
                self.message(
                    ("已叠合 · " + title)
                    if compare
                    else (
                        "保留原会话视图，外观操作作用于 model1。"
                        if ext == ".pse"
                        else f"{kind}  ·  在「组分」查看 {len(new['ligands'])} 个配体。"
                    )
                )
            if prediction:
                details = [prediction["model"]]
                details.extend(
                    f"{key} {score:g}"
                    for key, score in prediction.get("scores", {}).items()
                )
                if "pae" in prediction and not compare:
                    details.append("可离线查看 PAE 热图")
                details.extend(prediction.get("warnings", []))
                self.message("  ·  ".join(details))
            if gene:
                suffix = " (AlphaFold)" if kind == "AlphaFold" else ""
                self.remember_file(f"{gene} · {title.split()[0]}{suffix}")
            elif path != SAMPLE:
                self.remember_file(str(path.resolve()) if path else title.split()[0])
            return True
        except Exception as err:
            if agent_turn:
                # Failed loads may have already cleared model1. Restore the only
                # transaction snapshot instead of leaving a half-loaded session.
                self.restore(self.request.before)
                self.request.dirty = False
                raise RuntimeError("载入或叠合失败，本轮已还原。") from err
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
        self.rock.setChecked(bool(self.cmd.get_setting_int("rock")))
        self.render_mode.setCurrentIndex(self.render_mode.findData(s["ray_trace_mode"]))
        self.fancy.setChecked(s["cartoon_fancy_helices"])
        self.bridges.setToolTip(f"当前结构有 {s['disulfides']} 对二硫键")
        self.bridges.setChecked(s["show_disulfides"])
        self.sync_density()
        self.scheme.setCurrentIndex(self.scheme.findData(s["color_mode"]))
        self.style_box.setCurrentIndex(self.style_box.findData(s["style"]))
        while self.legend_row.count():
            self.legend_row.takeAt(0).widget().deleteLater()
        legend = (
            "esp"
            if s["electrostatic"]
            else "putty"
            if s["style"] == "putty"
            else s["color_mode"]
        )
        if legend in ("chain", "uniform"):
            for chain, color in s["colors"].items():
                count = len(s["sequence"].get(chain, {}))
                title = (chain or "无名") + " 链" + (f" · {count} aa" if count else "")
                chip = button(
                    self.legend_row,
                    title,
                    lambda c=chain: self.recolor(c),
                    "inline",
                    tip="修改链颜色",
                )
                chip.setIcon(icon(color))
        else:
            bands = {
                "esp": [("负电", "#d62728"), ("中性", "#ffffff"), ("正电", "#1556df")],
                "putty": [("细 · 低 B 因子 →", "#1b58ce"), ("粗 · 高柔性", "#e03332")],
                "chainbow": [
                    ("N 端 →", "#1b58ce"),
                    ("中段 →", "#32b74a"),
                    ("C 端", "#e03332"),
                ],
                "plddt": [
                    (text, "#" + pair[1])
                    for text, pair in zip(
                        [">90 极高", "70–90 较高", "50–70 低", "<50 极低"], scene.PLDDT
                    )
                ],
                "ss": [("螺旋", "#da5865"), ("折叠", "#e4aa32"), ("环", "#81b7ae")],
                "element": [
                    ("C 碳", "#33ff33"),
                    ("N 氮", "#3333ff"),
                    ("O 氧", "#ff3333"),
                    ("S 硫", "#ffff33"),
                ],
            }
            for title, color in bands[legend]:
                label(self.legend_row, "").setPixmap(icon(color).pixmap(16, 16))
                label(self.legend_row, title + "　", "small")
        self.legend_row.activate()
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
        self.sync_selection()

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
        native_edit = any(
            op == "selection" and set(args[0]) - {"zoom"} for op, *args in views
        )
        before = (
            self.snapshot()
            if native_edit
            or self.state["electrostatic"] != new["electrostatic"]
            or ("align",) in views
            or (
                self.state != new
                and (self.state["session"] or self.state.get("native"))
            )
            else (self.state, self.cmd.get_view(), None)
        )
        try:
            if self.state != new:
                # A background change must not rebuild the entire molecule and erase native edits.
                if (
                    (self.state.get("native") or self.state["electrostatic"])
                    and self.state.keys() == new.keys()
                    and all(
                        self.state[k] == new[k]
                        for k in new
                        if k not in ("bg", "ray_trace_mode", "cartoon_fancy_helices")
                    )
                ):
                    scene.paint(self.cmd, dict(new, session=True))
                else:
                    scene.paint(self.cmd, new)
            scene.run_views(self.cmd, new, views)
            if native_edit:
                new["native"] = True
            self.state = new
            self.refresh()
            self.remember(before)
            site_reply = ""
            if native_edit and new.get("selected"):
                info = new["selected"]
                site_reply = (
                    f"已更新选区 · {info['chain']} 链 {info['resn']} {info['resi']}。"
                )
            self.message(
                (
                    f"检测到 {new['disulfides']} 对二硫键。"
                    if new["show_disulfides"] and not before[0]["show_disulfides"]
                    else ""
                )
                or (
                    "真空静电势仅作定性参考。未能分配电荷的残基会略过。"
                    if new["electrostatic"] and not before[0]["electrostatic"]
                    else ""
                )
                or plan.get("reply")
                or site_reply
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
        self.finish_drag()
        self.canvas.native_popup = False
        self.state, view, snapshot, *extras = before
        if snapshot:
            self.cmd.set_session(snapshot)
            self.configure()
            self.sync_structure()
            if extras:
                (
                    self.data,
                    self.ext,
                    self.data2,
                    title,
                    tip,
                    self.local_pae,
                    self.pae_tokens,
                    self.bookmarks,
                    picked,
                ) = extras[0]
                self.name.setText(title)
                self.name.setToolTip(tip)
                self.sync_bookmarks()
                self.state = dict(self.state, selected=None)
                self.sync_selection(picked)
            else:
                self.state = dict(self.state, selected=None)
        elif not self.state.get("native"):
            scene.paint(self.cmd, self.state)
        self.cmd.set_view(view, animate=0)
        self.refresh()

    def undo(self):
        if self.history and not isinstance(self.request, ModelRequest):
            self.restore(self.history.pop())
            self.message("已撤销上一次绘图操作。")

    def begin_turn(self, question, attachment=None):
        if self.session is None:
            self.session = conversations.new(self.name.text(), question)
        self.current_turn = dict(user=question, attachment=attachment, steps=[])
        self.show_question(self.current_turn)

    def show_question(self, turn):
        name = turn["attachment"]
        self.append_chat("你", turn["user"] + ("\n@ " + name if name else ""))

    def record_turn(self, answer=None, error=None):
        turn = conversations.clean_turn(dict(self.current_turn, assistant=answer, error=error))
        self.current_turn = None
        turns = self.session["turns"]
        turns.append(turn)
        del turns[:-100]
        if turn["assistant"]:
            self.chat = (self.chat + [(turn["user"], turn["assistant"])])[-6:]
        self.pending_saves[self.session["id"]] = self.session
        self.save_chat()

    def save_chat(self):
        for sid, session in list(self.pending_saves.items()):
            try:
                conversations.save(session)
                del self.pending_saves[sid]
            except (OSError, UnicodeError):
                self.message("会话未保存，请检查用户目录权限和磁盘空间。", True)
                break

    def show_history(self):
        if self.request:
            return
        self.save_chat()
        if self.pending_saves:
            return
        try:
            sessions = conversations.load()
        except OSError:
            self.message("无法读取历史会话，请检查用户目录权限。", True)
            return
        self.history_popup.populate(sessions, self.session and self.session["id"])
        self.history_popup.present(self.settings_btn)

    def delete_chat(self, sid):
        if self.request:
            return
        try:
            conversations.write([s for s in conversations.load() if sid and s["id"] != sid])
        except OSError:
            self.message("无法删除会话，请检查用户目录权限。", True)
            return
        if sid:
            self.pending_saves.pop(sid, None)
        else:
            self.pending_saves.clear()
        if self.session and (not sid or sid == self.session["id"]):
            self.clear_chat()
        self.show_history()

    def restore_chat(self, session):
        self.history_popup.hide()
        if self.request:
            return
        self.clear_chat()
        self.session = session
        turns = session["turns"]
        self.chat = [(t["user"], t["assistant"]) for t in turns if t["assistant"]][-6:]
        for turn in turns:
            self.show_question(turn)
            for step in turn["steps"]:
                self.start_badge(step["text"], done=True, failed=step["failed"])
            if turn["assistant"]:
                self.append_answer(turn["assistant"])
                self.render_stream()
            if turn["error"]:
                self.start_badge(turn["error"], done=True, failed=True)
        self.scroll_feed()
        self.prompt.setFocus()

    def clear_chat(self):
        if self.request:
            return
        self.save_chat()
        self.session = self.current_turn = None
        self.pending_step = False
        self.stream_start = None
        self.chat.clear()
        self.codex_thread_id = None
        self.prompt.clear()
        self.remove_attachment()
        self.welcome()

    def copy_mcp(self):
        if not self.bridge:
            self.message("MCP 服务不可用，请检查本机端口与用户目录权限。", True)
            return
        W.QApplication.clipboard().setText(
            json.dumps(mcp_server.config(), ensure_ascii=False, indent=2)
        )
        self.message(
            "已复制外部 MCP 配置。连接后可读取和修改当前结构，请仅交给可信客户端。"
        )

    def sync_mode(self):
        title = (
            "本机 Codex · MCP"
            if self.engine == "codex"
            else "在线 Agent · " + self.config[1]
            if self.config
            else "离线指令"
        )
        color = {"codex": "#188062", "api": "#2c5ea8", "offline": "#9aaea5"}[self.engine]
        self.status_dot.setStyleSheet(f"background:{color};border-radius:4px")
        self.status_dot.setToolTip(f"当前引擎：{title}（点击右侧设置图标修改）")

    def settings(self):
        if self.request:
            return
        dialog = CodexSettingsDialog(self)
        if dialog.exec():
            self.sync_mode()
            if self.fresh:
                self.welcome()
        dialog.key.clear()
        dialog.deleteLater()

    def submit(self):
        if isinstance(self.request, ModelRequest):
            self.request.stop.set()
            self.finish_turn(self.request)
            return
        text = self.prompt.toPlainText().strip()
        if not self.state or self.request:
            return
        if not 1 <= len(text) <= 800:
            self.message("请输入 1 到 800 个字的绘图要求。", True)
            self.prompt.setFocus()
            return
        self.sync_selection()
        self.begin_turn(text, self.attachment[0] if self.attachment else None)
        if self.engine == "offline" and (self.attachment or text.startswith("/")):
            self.message("技能与资料需要在线模型或本机 Codex，请点击右上角设置切换。", True)
            self.record_turn(error=self.last_message)
            return
        if self.engine == "codex" and not self.bridge:
            self.message("MCP 启动失败，暂时无法使用本机 Codex。", True)
            self.record_turn(error=self.last_message)
            return
        search = structures.search_command(text)
        if search and not self.attachment and not text.startswith("/"):
            self.prompt.clear()
            self.record_turn()
            target = structures.parse_direct_target(search[0])
            if target and target[0] != "uniprot":
                self.online(target[1])
            else:
                self.open_search(*search)
            return
        if self.engine == "offline":
            try:
                plan = scene.parse(text, self.state)
            except ValueError as err:
                self.message(err, True)
                self.record_turn(error=self.last_message)
                return
            if self.apply(plan):
                self.prompt.clear()
                self.record_turn(self.last_message)
            else:
                self.record_turn(error=self.last_message)
        else:
            self.finish_drag()
            request = ModelRequest(
                self.config, bio_skills.expand(text, self.attachment), self
            )
            request.before = self.turn_snapshot()
            if self.engine == "codex":
                request.connection = self.bridge.begin(request.stop)
            self.remove_attachment()
            self.request = request
            self.downloads.add(request)
            request.tool_requested.connect(
                self.perform_tool, Qt.ConnectionType.QueuedConnection
            )
            request.step_started.connect(self.step_started)
            request.step_finished.connect(self.step_finished)
            request.token_delta.connect(self.token_delta)
            request.finished.connect(self.end_request)
            for widget in (
                self.settings_btn, self.new_chat_btn, self.history_btn, self.help_btn,
                self.prompt,
                self.tabs,
                self.search_button,
                self.browse,
            ):
                widget.setDisabled(True)
            W.QApplication.instance().installEventFilter(self)
            self.run_btn.setText("停止")
            self.run_btn.setToolTip("停止本轮请求，保留已完成的操作")
            self.pending_step = False
            self.stream_start = None
            self.start_badge("正在请求模型…")
            request.start()

    def turn_snapshot(self):
        selected = self.state.get("selected")
        picked = (selected["model"], selected["index"]) if selected else None
        return (
            *self.snapshot(),
            (
                self.data,
                self.ext,
                self.data2,
                self.name.text(),
                self.name.toolTip(),
                self.local_pae,
                self.pae_tokens,
                self.bookmarks.copy(),
                picked,
            ),
        )

    def eventFilter(self, obj, event):
        # Serialize scene edits while leaving the feed and Stop button usable.
        if isinstance(
            getattr(self, "request", None), ModelRequest
        ) and event.type() in (
            C.QEvent.MouseButtonPress,
            C.QEvent.MouseButtonDblClick,
            C.QEvent.Wheel,
            C.QEvent.KeyPress,
            C.QEvent.Shortcut,
            C.QEvent.Drop,
            C.QEvent.ContextMenu,
        ):
            if event.type() == C.QEvent.Shortcut and obj.parent() is self:
                return True
            if isinstance(obj, W.QWidget) and self.isAncestorOf(obj):
                return obj not in (
                    self.run_btn,
                    self.feed,
                ) and not self.feed.isAncestorOf(obj)
        return super().eventFilter(obj, event)

    @C.Slot(object)
    def perform_tool(self, ticket):
        request = self.sender()
        external = False
        try:
            name, args = ticket["name"], ticket["args"]
            if "turn" in ticket:
                if (
                    not self.state
                    or not self.bridge
                    or self.bridge.closed.is_set()
                    or self.job
                ):
                    raise ValueError("画布尚未就绪或正在导出。")
                if ticket["turn"] is not None:
                    request = self.request
                    if (
                        not self.bridge.turn
                        or ticket["turn"] != self.bridge.turn[0]
                        or not isinstance(request, ModelRequest)
                    ):
                        raise ValueError("本轮已结束。")
                else:
                    if self.request or W.QApplication.activeModalWidget():
                        raise ValueError("工作台忙，请稍后再试。")
                    external = True
                    request = SimpleNamespace(
                        stop=threading.Event(), dirty=False, before=None
                    )
                    self.request = request
            if request is not self.request or request.stop.is_set():
                raise InterruptedError
            if name == "online_gene_or_structure" and args["action"] == "search_gene":
                ticket["result"] = ticket["payload"]
                return
            changes = name not in (
                "inspect_structure_summary",
                "search_sequence",
                "analyze_interface",
                "analyze_confidence_or_bfactor",
            )
            if name == "manage_view_and_export":
                changes = args["action"] in ("save_bookmark", "recall_bookmark")
            if name == "measure_distance":
                changes = args.get("draw_dash", False)
            if name == "inspect_and_adjust_view":
                changes = (
                    any(
                        args.get(k)
                        for k in (
                            "turn_x",
                            "turn_y",
                            "turn_z",
                            "orient_target",
                            "focus_target",
                            "slab_delta",
                        )
                    )
                    or args.get("zoom_buffer") is not None
                )
            if external and changes:
                request.before = self.turn_snapshot()
            request.dirty |= changes
            ticket["result"] = agent.execute(self, name, args, ticket["payload"])
        except ValueError as exc:
            ticket["error"] = ValueError(str(exc)[:200])
        except Exception:
            ticket["error"] = RuntimeError(
                "载入或叠合失败，本轮已还原。"
                if ticket["name"] == "online_gene_or_structure"
                and not getattr(request, "dirty", False)
                else "执行绘图工具失败。"
            )
        finally:
            if external:
                self.request = None
                if request.dirty and request.before:
                    self.remember(request.before)
                self.begin_turn("外部 MCP · " + agent.TITLES.get(name, name))
                if "result" in ticket:
                    summary = agent.describe(name, args, ticket["result"])
                    self.start_badge(summary, done=True)
                    self.current_turn["steps"].append(dict(text=summary, failed=False))
                    self.record_turn()
                else:
                    reason = str(ticket["error"])
                    self.start_badge(reason, done=True, failed=True)
                    self.record_turn(error=reason)
            ticket["ready"].set()

    def scroll_feed(self):
        bar = self.feed.verticalScrollBar()
        bar.setValue(bar.maximum())

    def start_badge(self, text, done=False, failed=False):
        if self.stream_timer.isActive():
            self.render_stream()
        self.stream_start = None
        if not self.pending_step:
            self.feed.append("")
        cursor = G.QTextCursor(self.feed.document())
        cursor.movePosition(G.QTextCursor.End)
        cursor.movePosition(G.QTextCursor.StartOfBlock, G.QTextCursor.KeepAnchor)
        fmt = G.QTextBlockFormat()
        failed = failed or text.endswith("未完成")
        fmt.setBackground(
            G.QColor("#fff2ed" if failed else "#edf6f2" if done else "#eff3fa")
        )
        fmt.setLeftMargin(6)
        fmt.setLineHeight(135, 1)
        fmt.setBottomMargin(2)
        fmt.setTopMargin(1)
        cursor.setBlockFormat(fmt)
        color = "#a34f35" if failed else "#247567" if done else "#637691"
        marker = "!" if failed else "✓" if done else "…"
        cursor.insertHtml(
            f'<span style="color:{color};font-size:11px">{marker}　{html.escape(text)}</span>'
        )
        self.pending_step = not done
        self.scroll_feed()

    @C.Slot(str)
    def step_started(self, text):
        if self.sender() is self.request:
            self.start_badge(text + "…")

    @C.Slot(str)
    def step_finished(self, text):
        if self.sender() is self.request:
            self.start_badge(text, done=True)
            self.current_turn["steps"].append(dict(text=text, failed=text.endswith("未完成")))

    @C.Slot(str)
    def token_delta(self, text):
        if self.sender() is not self.request:
            return
        self.append_answer(text)

    def append_answer(self, text):
        if self.stream_start is None:
            if self.pending_step:
                cursor = G.QTextCursor(self.feed.document())
                cursor.movePosition(G.QTextCursor.End)
                cursor.movePosition(
                    G.QTextCursor.StartOfBlock, G.QTextCursor.KeepAnchor
                )
                cursor.removeSelectedText()
                self.pending_step = False
            else:
                self.feed.append("")
            self.stream_start = self.feed.document().characterCount() - 1
            self.stream_text = ""
        self.stream_text += text
        if not self.stream_timer.isActive():
            self.stream_timer.start(35)

    def render_stream(self):
        self.stream_timer.stop()
        cursor = G.QTextCursor(self.feed.document())
        cursor.setPosition(self.stream_start)
        cursor.movePosition(G.QTextCursor.End, G.QTextCursor.KeepAnchor)
        cursor.setBlockFormat(G.QTextBlockFormat())
        cursor.insertHtml(
            '<span style="color:#16725b"><b>助手</b></span>　<span style="color:#233853">'
            + chat_markup(self.stream_text)
            + "</span>"
        )
        self.scroll_feed()

    def finish_turn(self, request):
        if self.stream_timer.isActive():
            self.render_stream()
        W.QApplication.instance().removeEventFilter(self)
        self.request = None
        if request.engine == "codex":
            self.bridge.turn = None
            self.codex_thread_id = getattr(request, "thread_id", None)
        if request.dirty:
            self.remember(request.before)
        request.before = None
        self.run_btn.setText("发送 ↵")
        self.run_btn.setToolTip("按回车发送，Shift + 回车换行")
        for widget in (
            self.settings_btn, self.new_chat_btn, self.history_btn, self.help_btn,
            self.prompt,
            self.tabs,
            self.search_button,
            self.browse,
        ):
            widget.setEnabled(True)
        if request.stop.is_set() or request.error or not request.answer:
            reason = (
                "已停止。" if request.stop.is_set() else request.error or "请求未完成。"
            )
            if request.dirty:
                reason += "已保留修改，按 Ctrl+Z 可整轮撤销。"
            if self.pending_step:
                self.start_badge(reason, done=True, failed=True)
            else:
                self.message(reason, bool(request.error))
            self.record_turn(error=reason)
        else:
            self.record_turn(request.answer)
            self.last_message, self.last_error = request.answer, False
            self.prompt.clear()
        if request.hit_limit and not request.stop.is_set():
            self.feed.append(
                '<p style="margin:8px 0"><a style="color:#10654f;text-decoration:none" '
                'href="ask:continue">↗ 继续完成画面调整</a></p>'
            )
            self.scroll_feed()

    @C.Slot()
    def end_request(self):
        request = self.sender()
        self.downloads.discard(request)
        if request is self.request:
            self.finish_turn(request)
        request.deleteLater()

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
            if self.data:
                (target / ("source1" + self.ext)).write_bytes(self.data)
            if len(self.cmd.get_names("objects")) > 1:
                self.state = dict(self.state, native=True)
            if self.state.get("native"):
                scene.store_edits(self.cmd, self.state)
                self.cmd.save(str(target / "figure.pse"))
            if self.data2 and self.state.get("ext2"):
                (target / ("source2" + self.state["ext2"])).write_bytes(self.data2)
            width = self.resolutions.checkedAction().data()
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
            self.export_btn.setText("正在渲染…")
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
            self.open_dest.setEnabled(True)
            self.edit_dest.setEnabled(True)
            self.open_dest.setToolTip(str(self.target))
            self.message("已保存图片、会话、脚本和原始结构。")
        else:
            error = bytes(self.job.readAllStandardError()).decode("utf-8", "replace")
            self.message(
                "导出未完成，请检查可用空间或降低分辨率。" + error[-220:], True
            )
        self.reset_worker()

    def reset_worker(self):
        self.export_btn.setText("导出")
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
        if (
            self.job
            or self.request
            or self.downloads
            or (self.gene_dialog and self.gene_dialog.jobs)
        ):
            self.message("正在处理请求，请等本次任务结束后再关闭。", True)
            event.ignore()
            return
        self.save_chat()
        if self.bridge:
            self.bridge.close()
        self.inspector.close()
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
