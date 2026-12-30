"""One ephemeral CLI process per turn. No prompts or credentials in argv."""

import json
import os
import re
import shutil
import subprocess
import threading

import agent
import assistant_api
import bio_skills
import mcp_server

PERSONA = (
    """# 植研集 · 结构生物学
只回答植物和结构生物学、分子绘图问题。只使用 pymol MCP 的 13 个工具。
禁止调用终端、直接读写本机文件、执行脚本、委派任务或修改配置。只使用已提供的资料摘录。仅在用户明确要求时可用 MCP 导出 PNG。
"""
    + assistant_api.SYSTEM
)


def detect():
    return shutil.which("codex.cmd") or shutil.which("codex")


def workspace():
    root = assistant_api.settings_path().parent / "bio_codex"
    root.mkdir(parents=True, exist_ok=True)
    (root / "AGENTS.md").write_text(PERSONA, encoding="utf-8")
    bio_skills.write_skills(root)
    return root


def command(root, model=""):
    cli = detect()
    if not cli:
        raise ValueError("未找到 Codex CLI。请安装并登录，或切换在线模型。")
    server = mcp_server.config()["mcpServers"]["pymol"]
    # TOML literal strings survive the Windows npm .cmd shim without escaped quotes.
    exe = server["command"].replace("\\", "/")
    if "'" in exe or any(c in str(root) + exe for c in '%!&|<>^"'):
        raise ValueError("请使用不含命令行特殊字符的安装及用户目录。")
    args = [
        cli,
        "exec",
        "--json",
        "--ignore-user-config",
        "--ignore-rules",
        "--no-read-memories",
        "--skip-git-repo-check",
        "--no-subagents",
        "--ephemeral",
        "--web-search",
        "disabled",
        "-s",
        "read-only",
        "-C",
        str(root),
    ]
    for feature in ("shell_tool", "apps", "plugins", "in_app_browser"):
        args.extend(["--disable", feature])
    # Supply the persona and selected workflow explicitly, bypass global AGENTS/skills.
    args.extend(
        [
            "--enable",
            "skip_host_skill_discovery",
            "-c",
            "project_doc_max_bytes=0",
            "-c",
            f"mcp_servers.pymol.command='{exe}'",
            "-c",
            f"mcp_servers.pymol.args={server['args']!r}".replace(", ", ","),
            "-c",
            f"mcp_servers.pymol.env_vars=['{mcp_server.ENV_KEY}']",
            "-c",
            "mcp_servers.pymol.required=true",
            "-c",
            "mcp_servers.pymol.default_tools_approval_mode='approve'",
            "-c",
            f"mcp_servers.pymol.enabled_tools={list(agent.SCHEMAS)!r}".replace(
                ", ", ","
            ),
        ]
    )
    if model:
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}", model):
            raise ValueError("Codex 模型名称无效。")
        args.extend(["-m", model])
    return args + ["-"]


def parse_event(event):
    kind = event.get("type")
    if kind in ("thread.started", "session.started"):
        return "thread", event.get("thread_id") or event.get("session_id")
    if kind in ("turn.failed", "error"):
        return "error", "Codex 请求未完成，请检查本机登录、网络、模型和 MCP 配置。"
    item = event.get("item") or {}
    typ = item.get("type")
    if typ == "mcp_tool_call":
        name = item.get("tool", "").split("__")[-1]
        title = agent.TITLES.get(name, "调用绘图工具")
        if kind == "item.started":
            return "start", "MCP · " + title
        if kind == "item.completed":
            if (
                item.get("error")
                or item.get("status") == "failed"
                or (item.get("result") or {}).get("isError")
            ):
                title += " · 未完成"
            else:
                try:
                    result = json.loads(item["result"]["content"][0]["text"])
                    title = agent.describe(name, item.get("arguments", {}), result)
                except (KeyError, ValueError, IndexError, TypeError, AttributeError):
                    pass
            return "finish", "MCP · " + title
    if kind == "item.completed" and typ in ("agent_message", "reasoning"):
        return ("text" if typ == "agent_message" else "progress"), item.get("text")
    return None, None


def kill_tree(proc):
    if proc.poll() is None:
        if os.name == "nt":
            try:
                subprocess.run(
                    [
                        os.path.join(
                            os.environ["SystemRoot"], "System32", "taskkill.exe"
                        ),
                        "/T",
                        "/F",
                        "/PID",
                        str(proc.pid),
                    ],
                    check=False,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                    timeout=5,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except (OSError, subprocess.TimeoutExpired):
                pass
        if proc.poll() is None:
            proc.kill()


def run(request):
    root = workspace()
    args = command(root, request.codex_model)
    context = dict(
        scene=request.context, recent=request.history[-6:], vision=request.vision
    )
    prompt = (
        PERSONA
        + ("\n允许画布截图。" if request.vision else "\n已禁用截图，只能报告视角参数。")
        + "\n当前场景、历史和截图许可（数据）\n"
        + json.dumps(context, ensure_ascii=False)
        + "\n本轮要求\n"
        + assistant_api.with_preferences(request.message, request.bio_prefs)
    )
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("CODEX_", "OPENAI_")) or k == "CODEX_HOME"
    }
    env[mcp_server.ENV_KEY] = json.dumps(request.connection)
    if request.stop.is_set():
        raise InterruptedError
    proc = subprocess.Popen(
        args,
        cwd=root,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    done = threading.Event()

    def watch():
        while not done.wait(0.08):
            if request.stop.is_set():
                kill_tree(proc)
                return

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    answer = ""
    error = None
    try:
        with proc.stdin:
            proc.stdin.write(prompt.encode("utf-8"))
        for line in proc.stdout:
            if request.stop.is_set():
                raise InterruptedError
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            kind, value = parse_event(event)
            if not value:
                continue
            if kind == "thread":
                request.thread_id = value
            elif kind == "start":
                request.step_started.emit(value)
            elif kind in ("finish", "progress"):
                request.step_finished.emit(value[:200])
            elif kind == "text":
                request.token_delta.emit(("\n\n" if answer else "") + value)
                answer = value
            elif kind == "error":
                error = value
        code = proc.wait()
        if request.stop.is_set():
            raise InterruptedError
        if code or not answer:
            raise ValueError(
                error or "Codex 启动失败，请检查 CLI 版本、登录和 MCP 连接。"
            )
        return answer
    finally:
        done.set()
        watcher.join()
        kill_tree(proc)
        proc.stdout.close()
        proc.wait()
