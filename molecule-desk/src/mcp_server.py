"""MCP stdio adapter and authenticated, local-only Studio bridge."""

import hmac
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import sys
import threading

import agent
import assistant_api

VERSION = "0.7.2"
ENV_KEY = "PLANTKIT_MCP_SESSION"
LIVE = "live_mcp.json"


def config():
    python = Path(__file__).resolve().parents[1] / "runtime" / "python.exe"
    return {
        "mcpServers": {
            "pymol": {
                "command": str(python),
                "args": ["-I", "-B", "-X", "utf8", "-m", "desk", "--mcp"],
            }
        }
    }


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def do_POST(self):
        bridge = self.server
        auth = self.headers.get("Authorization", "")
        if (
            self.path != "/call"
            or not auth.isascii()
            or not hmac.compare_digest(auth, "Bearer " + bridge.info["token"])
        ):
            self.send_error(403)
            return
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 65536:
                raise ValueError("请求大小无效。")
            call = json.loads(self.rfile.read(size))
            name, args = call["name"], call["arguments"]
            agent.validate(name, args)
            session = call.get("turn")
            stop = bridge.closed
            if session is not None:
                current = bridge.turn
                if not current or session != current[0]:
                    raise ValueError("本轮已结束。")
                stop = current[1]
            payload = (
                agent.online(args, stop) if name == "online_gene_or_structure" else None
            )
            ticket = dict(
                name=name,
                args=args,
                payload=payload,
                turn=session,
                ready=threading.Event(),
            )
            if stop.is_set() or bridge.closed.is_set():
                raise InterruptedError
            bridge.dispatch(ticket)
            while not ticket["ready"].wait(0.1):
                if stop.is_set() or bridge.closed.is_set():
                    raise InterruptedError
            if "error" in ticket:
                raise ticket["error"]
            data = encode(dict(result=ticket["result"]))
        except (ValueError, RuntimeError) as exc:
            data = encode(dict(error=str(exc)[:200] or "参数无效。"))
        except Exception:
            data = encode(dict(error="请求中断或工具调用失败。"))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class Bridge(ThreadingHTTPServer):
    turn = None

    def __init__(self, dispatch):
        super().__init__(("127.0.0.1", 0), Handler)
        self.dispatch = dispatch
        self.closed = threading.Event()
        self.info = dict(
            port=self.server_port, token=secrets.token_hex(32), pid=os.getpid()
        )
        self.path = assistant_api.settings_path().with_name(LIVE)
        tmp = self.path.with_suffix(f".{os.getpid()}.tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_bytes(encode(self.info))
            tmp.replace(self.path)
        except OSError:
            self.server_close()
            tmp.unlink(missing_ok=True)
            raise
        threading.Thread(target=self.serve_forever, args=(0.05,), daemon=True).start()

    def begin(self, stop):
        key = secrets.token_hex(16)
        self.turn = key, stop
        return dict(self.info, turn=key)

    def close(self):
        self.closed.set()
        self.shutdown()
        self.server_close()
        try:
            if json.loads(self.path.read_bytes()) == self.info:
                self.path.unlink()
        except (OSError, ValueError):
            pass


def forward(name, arguments):
    try:
        env = os.environ.get(ENV_KEY)
        info = json.loads(
            env or assistant_api.settings_path().with_name(LIVE).read_bytes()
        )
        client = http.client.HTTPConnection("127.0.0.1", int(info["port"]), timeout=120)
        try:
            body = encode(dict(name=name, arguments=arguments, turn=info.get("turn")))
            client.request(
                "POST", "/call", body, {"Authorization": "Bearer " + info["token"]}
            )
            response = client.getresponse()
            if response.status != 200:
                raise OSError
            data = json.loads(response.read())
        finally:
            client.close()
    except (OSError, ValueError, KeyError, http.client.HTTPException):
        raise ValueError("无法连接绘图工作台。请确认窗口已打开并重新连接。") from None
    if "error" in data:
        raise ValueError(data["error"])
    return data["result"]


def respond(req):
    if (
        not isinstance(req, dict)
        or req.get("jsonrpc") != "2.0"
        or not isinstance(req.get("method"), str)
    ):
        return dict(
            jsonrpc="2.0", id=None, error=dict(code=-32600, message="Invalid Request")
        )
    if "id" not in req:
        return None
    reply = dict(jsonrpc="2.0", id=req["id"])
    method, params = req["method"], req.get("params", {})
    if not isinstance(params, dict):
        return dict(reply, error=dict(code=-32602, message="Invalid params"))
    if method == "initialize":
        result = dict(
            protocolVersion="2024-11-05",
            capabilities=dict(tools={}),
            serverInfo=dict(name="plantkit-pymol", version=VERSION),
        )
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = dict(
            tools=[
                dict(
                    name=f["name"],
                    description=f["description"],
                    inputSchema=f["parameters"],
                )
                for f in (t["function"] for t in agent.TOOLS)
            ]
        )
    elif method == "tools/call":
        try:
            name, args = params.get("name"), params.get("arguments", {})
            if not isinstance(name, str):
                raise ValueError("工具名无效。")
            agent.validate(name, args)
            data = forward(name, args)
            png = data.pop("_png", None)
            items = [dict(type="text", text=json.dumps(data, ensure_ascii=False))]
            if png:
                items.append(dict(type="image", data=png, mimeType="image/png"))
            result = dict(content=items)
        except (ValueError, TypeError, KeyError) as exc:
            result = dict(
                isError=True,
                content=[dict(type="text", text=str(exc)[:200] or "参数无效。")],
            )
    else:
        return dict(reply, error=dict(code=-32601, message="Method not found"))
    return dict(reply, result=result)


def serve():
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        try:
            reply = respond(json.loads(line))
        except (ValueError, RecursionError):
            reply = dict(
                jsonrpc="2.0", id=None, error=dict(code=-32700, message="Parse error")
            )
        if reply is not None:
            sys.stdout.buffer.write(encode(reply) + b"\n")
            sys.stdout.buffer.flush()
    return 0
