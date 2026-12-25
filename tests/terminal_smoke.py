"""Unix only. Exercise an installed mod in an actual interactive CLI with canned local SSE.
No gateway, provider account or credentials needed. No prompt or request contents are logged.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
EXPECTED = ["任务进度", "已接收任务", "读取文件", "后台任务运行中", "SSE_FIXTURE_COMPLETE", "本轮已结束"]
DONE = threading.Event()


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length < 0 or length > 8_000_000 or self.path.split("?")[0] != "/v1/messages":
            self.send_error(404)
            return
        self.rfile.read(length)
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("connection", "close")
        self.end_headers()

        def event(kind, **fields):
            data = json.dumps({"type": kind, **fields}, ensure_ascii=False)
            self.wfile.write(("event: " + kind + "\ndata: " + data + "\n\n").encode())
            self.wfile.flush()

        def block(i, kind, text, seconds):
            event("content_block_start", index=i, content_block={"type": kind, kind: ""})
            event("content_block_delta", index=i, delta={"type": kind + "_delta", kind: text})
            DONE.wait(seconds)
            event("content_block_stop", index=i)

        try:
            event("message_start", message=dict(id="msg_test", type="message", role="assistant",
                  model="safecode-cloudcli-default", content=[], stop_reason=None, stop_sequence=None,
                  usage=dict(input_tokens=1, output_tokens=0)))
            block(0, "text", "\n\n> **SafeCode** · 已接收任务\n\n", 1.0)
            block(1, "thinking", "\n\n[SafeCode] 正在运行 \x60Read\x60\n\n", 1.6)
            block(2, "thinking", "\n\n[SafeCode] 后台任务运行中\n\n", 1.5)
            block(3, "text", "SSE_FIXTURE_COMPLETE", 0.3)
            event("message_delta", delta=dict(stop_reason="end_turn", stop_sequence=None),
                  usage=dict(output_tokens=24))
            event("message_stop")
        except (BrokenPipeError, ConnectionResetError):
            pass


def run(engine, root, port):
    for part in ("config", "home", "project"):
        (root / part).mkdir()
    project = root / "project"
    prefs = {"hasCompletedOnboarding": True, "theme": "dark", "lastOnboardingVersion": "2.1.358",
             "projects": {str(project.resolve()): {"hasTrustDialogAccepted": True}}}
    (root / "config/.claude.json").write_text(json.dumps(prefs))
    env = {
        "HOME": str(root / "home"), "CLAUDE_CONFIG_DIR": str(root / "config"),
        "TERM": "xterm-256color", "LANG": "en_US.UTF-8", "USER": "test", "SHELL": "/bin/sh",
        "TMPDIR": str(root), "NO_PROXY": "127.0.0.1,localhost", "HTTP_PROXY": "http://127.0.0.1:1",
        "HTTPS_PROXY": "http://127.0.0.1:1", "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1", "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1",
        "DISABLE_AUTOUPDATER": "1", "ANTHROPIC_AUTH_TOKEN": "fixture-only",
        "ANTHROPIC_BASE_URL": "http://127.0.0.1:" + str(port), "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "DISABLE_TELEMETRY": "1", "DISABLE_ERROR_REPORTING": "1", "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY": "1",
        "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS": "1", "CLAUDE_CODE_DISABLE_ANALYTICS": "1"}
    market = root / "marketplace"
    for folder in (".claude-plugin", "plugins"):
        shutil.copytree(ROOT / folder, market / folder)
    for op in [["marketplace", "add", str(market)], ["install", "safecode-progress@safecode-extensions"]]:
        subprocess.run([engine, "plugin", *op, "--scope", "user", "--json"], env=env, cwd=project,
                       stdout=subprocess.DEVNULL, check=True, timeout=30)

    host, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 46, 140, 0, 0))
    cmd = [engine, "--setting-sources", "user", "--tools", "", "--strict-mcp-config", "--permission-mode",
           "dontAsk", "--model", "safecode-cloudcli-default", "--system-prompt", "Offline renderer test",
           "fixture-progress"]
    proc = subprocess.Popen(cmd, env=env, cwd=project, start_new_session=True,
                            stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    data = bytearray()
    end = time.monotonic() + 25
    try:
        while time.monotonic() < end and proc.poll() is None:
            if not select.select([host], [], [], 0.25)[0]:
                continue
            chunk = os.read(host, 65536)
            data.extend(chunk)
            if b"\x1b[6n" in chunk:
                os.write(host, b"\x1b[1;1R")
            if EXPECTED[-1].encode() in data:
                # Allow the real client to flush its own transcript before teardown.
                for _ in range(40):
                    if any("SSE_FIXTURE_COMPLETE" in path.read_text(encoding="utf-8")
                           for path in (root / "config/projects").rglob("*.jsonl")):
                        break
                    time.sleep(0.1)
                break
    finally:
        DONE.set()
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
        os.close(host)
    missing = [item for item in EXPECTED if item.encode() not in data]
    assert not missing, ("terminal missing labels", missing)
    assert data.index("读取文件".encode()) < data.index(b"SSE_FIXTURE_COMPLETE")
    logs = [path.read_text(encoding="utf-8") for path in (root / "config/projects").rglob("*.jsonl")]
    assert any("SSE_FIXTURE_COMPLETE" in log for log in logs), "No completed disposable turn"
    assert not any(item in log for item in ("任务进度", "读取文件", "本轮已结束") for log in logs)
    print("PASS real terminal • installed marketplace, live progress, answer intact, UI labels absent from history")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("engine", type=Path, help="Path to the official Claude Code executable")
    binary = parser.parse_args().engine.resolve(strict=True)
    with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(str(binary), Path(temp), server.server_port)
        finally:
            server.shutdown()
