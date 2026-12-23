"""A second copy of T3 Code with data and a port of its own, beside the owner's. It knows only the
stand-in agent. Nothing here ever reaches the owner's copy."""
import atexit
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parent
PROGRAM = Path(os.environ.get("T3_PROGRAM", Path.home() / ".t3/bin/t3"))
OTHERS = ("codex", "claudeAgent", "antigravity")


def until(true, seconds, what):
    end = time.monotonic() + seconds
    while not (found := true()):
        if time.monotonic() > end:
            raise AssertionError(f"Never came: {what}")
        time.sleep(0.05)
    return found


def post(url, body, **headers):
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": "application/json", **headers}
    with urllib.request.urlopen(urllib.request.Request(url, data, headers), timeout=30) as answer:
        return answer.read().decode(), answer.headers


class Second:
    def __init__(self):
        self.home = Path(tempfile.mkdtemp(prefix="orchard-t3-")).resolve()
        atexit.register(self.remove)
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # So atexit also runs then.
        (self.home / "userdata").mkdir()
        (self.home / "sessions").mkdir()
        (self.home / "start").mkdir()
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            self.port = free.getsockname()[1]
        self.origin = f"http://127.0.0.1:{self.port}"
        agent = {
            "driver": "acpRegistry", "enabled": True, "displayName": "Stand-in", "config": {
                "source": "local", "commandPath": sys.executable,
                "commandArgs": [str(HERE / "agent.py"), str(self.home / "sessions")],
            },
        }
        off = {name: {"driver": name, "enabled": False} for name in OTHERS}
        settings = {"providerInstances": {"standin": agent, **off}}
        (self.home / "userdata/settings.json").write_text(json.dumps(settings))
        self.server = None
        self.start()
        until((self.home / "caches/standin.json").exists, 20, "the stand-in agent")
        (self.home / "plugin-data").mkdir(mode=0o700)
        self.sign_in_file = self.sign_in(self.home / "plugin-data")
        self.token = json.loads(self.sign_in_file.read_text())["token"]

    def env(self):
        """T3 Code gives its own variables to what it starts. The second copy may not get them."""
        foreign = ("T3", "CLAUDE", "ANTHROPIC", "ELECTRON")
        own = {name: value for name, value in os.environ.items() if not name.startswith(foreign)}
        return {**own, "T3CODE_HOME": str(self.home)}

    def start(self):
        place = ["--host", "127.0.0.1", "--port", str(self.port), "--base-dir", str(self.home)]
        with (self.home / "server.log").open("a") as log:
            self.server = subprocess.Popen(
                [PROGRAM, "serve", *place, str(self.home / "start")], env=self.env(),
                stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True,
            )
        until(self.answers, 30, "the second T3 Code")

    def answers(self):
        try:
            with urllib.request.urlopen(f"{self.origin}/api/auth/session", timeout=2):
                # It answers a moment before it writes down that it is there.
                note = json.loads((self.home / "userdata/server-runtime.json").read_text())
                return note["pid"] == self.server.pid
        except (OSError, ValueError):
            return False

    def end(self, how=signal.SIGKILL):
        """Only the process that it started itself."""
        if self.server and self.server.poll() is None:
            self.server.send_signal(how)
            self.server.wait(20)

    def remove(self):
        self.end()
        shutil.rmtree(self.home, ignore_errors=True)

    def sign_in(self, folder, access="full-access"):
        """The owner's step, with a code of the second copy in place of the owner's click."""
        program = subprocess.Popen(
            ["node", "--disable-warning=ExperimentalWarning", PLUGIN / "sign-in.mjs"],
            env={**self.env(), "ORCHARD_PLUGIN_DATA": str(folder)}, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True,
        )
        page = next(line for line in program.stdout if line.startswith("http"))
        wanted = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(page.strip()).query))
        made = subprocess.run(
            [PROGRAM, "auth", "pairing", "create", "--base-dir", self.home, "--ttl", "5m", "--json"],
            env=self.env(), capture_output=True, text=True, check=True,
        ).stdout
        told = json.loads(made[made.index("{"):])
        code = told.get("credential") or told.get("token") or told.get("code")
        decision = {"_tag": "pairing-code", "access": access, "code": code}
        answer, _ = post(
            f"{self.origin}/oauth/mcp/decision", {"authorization": wanted, "decision": decision},
            origin=self.origin,
        )
        with urllib.request.urlopen(json.loads(answer)["redirectTo"], timeout=20) as page:
            shown = page.read().decode()
        rest = program.communicate(timeout=20)[0]
        if program.returncode:
            return shown, rest
        assert "is signed in" in shown and re.search(r"signed in for \d+ days", rest), rest
        return folder / "sign-in.json"

    def projects(self):
        found, cursor = [], 0
        while cursor is not None:
            told = self.call("t3_project_list", limit=100, cursor=cursor)
            found, cursor = [*found, *told["projects"]], told["nextCursor"]
        return found

    def call(self, tool, **arguments):
        """As a client of its own. What T3 Code refuses comes back as None."""
        headers = {
            "authorization": f"Bearer {self.token}", "mcp-protocol-version": "2025-06-18",
            "accept": "application/json, text/event-stream",
        }
        hello = {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "bench", "version": "1"},
        }
        base = {"jsonrpc": "2.0", "id": 1}
        _, told = post(
            f"{self.origin}/mcp", {**base, "method": "initialize", "params": hello}, **headers,
        )
        if told.get("mcp-session-id"):
            headers["mcp-session-id"] = told["mcp-session-id"]
        params = {"name": tool, "arguments": arguments}
        text, told = post(
            f"{self.origin}/mcp", {**base, "method": "tools/call", "params": params}, **headers,
        )
        if "event-stream" in told.get("content-type", ""):
            text = next(line[5:] for line in text.splitlines() if line.startswith("data:"))
        result = json.loads(text).get("result", {"isError": True})
        return None if result.get("isError") else result["structuredContent"]
