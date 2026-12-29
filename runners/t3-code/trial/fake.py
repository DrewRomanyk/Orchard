"""Stands in for the answers of T3 Code, for what the real one cannot be brought to do. It knows the
form of the tools and has no agent. A test puts its own answer in the place of a usual one."""
import contextlib
import datetime
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PLUGIN.parents[1] / "scripts"))
from runner_clock import Clock  # noqa: E402
from runner_rules import ANSWER, read  # noqa: E402


TABLE = "orchestration_v2_projection_threads"


class Refused(Exception):
    def __init__(self, code, message):
        self.said = {"_tag": "OrchestratorMcpFailure", "code": code, "message": message}


def levels(name, *values):
    return [{"id": name, "values": list(values), "default": values[0]}]


class Fake:
    # As T3 Code 0.1.17 names them.
    offers = [
        {"providerInstanceId": "codex", "constraints": [], "models": [
            {"id": "gpt-one", "options": [
                *levels("reasoningEffort", "low", "high"), {"id": "fast", "values": [False, True]},
            ]},
            {"id": "gpt-two"},
        ]},
        {"providerInstanceId": "antigravity", "constraints": [], "models": [
            {"id": "gemini-one", "options": levels("thought_level", "low", "high")},
        ]},
        {"providerInstanceId": "claudeAgent", "constraints": [], "models": [
            {"id": "claude-one", "options": levels("effort", "low", "high")},
        ]},
    ]

    def __init__(self, case):
        place = tempfile.TemporaryDirectory()
        case.addCleanup(place.cleanup)
        self.folder = Path(place.name).resolve()
        self.home, self.data = self.folder / "t3", self.folder / "data"
        self.files = self.folder / "private/notes"
        for name in ("t3/userdata", "t3/caches", "private/notes", "work"):
            (self.folder / name).mkdir(parents=True)
        self.data.mkdir(mode=0o700)
        self.projects, self.threads, self.called, self.instead = [], [], [], {}
        self.hangs_up, self.path = False, os.environ["PATH"]
        # Goes on only while somebody waits, and a moment with each answer.
        self.clock, self.connections, self.asks = Clock(self.folder / "clock"), threading.local(), False
        # T3 Code has these files open as long as it runs.
        self.notes, self.alone = self.home / "userdata/statev2.sqlite", threading.Lock()
        self.kept = sqlite3.connect(self.notes, check_same_thread=False)
        case.addCleanup(self.close)
        self.kept.execute("PRAGMA journal_mode=WAL")
        self.kept.execute(
            f"CREATE TABLE {TABLE} (thread_id PRIMARY KEY, project_id, archived_at, deleted_at)")
        self.server = server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler())
        server.daemon_threads = True  # A connection that is kept would hold up the end.
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        case.addCleanup(server.server_close)
        case.addCleanup(server.shutdown)
        self.write("t3/userdata/server-runtime.json", {
            "origin": f"http://127.0.0.1:{server.server_port}", "pid": os.getpid(),
            "startedAt": datetime.datetime.now(datetime.UTC).isoformat(),
        })
        (self.home / "userdata/environment-id").write_text("here\n")
        self.write("data/sign-in.json", {"token": "secret", "installation": "here"})
        self.account("codex", "chatgpt")
        self.account("antigravity", "oauth-personal")
        self.account("claudeAgent", "Claude Max")

    def close(self):
        """An answer can still be on its way, and Python crashes if its connection goes meanwhile."""
        with self.alone:
            self.kept.close()

    def write(self, name, value):
        file = self.folder / name
        file.parent.mkdir(exist_ok=True)
        file.write_text(value if isinstance(value, str) else json.dumps(value))
        file.chmod(0o600)

    def account(self, driver, pays, **more):
        self.write(f"t3/caches/{driver}.json", {
            "instanceId": driver, "driver": driver, "displayName": driver, "version": "1.0",
            "auth": {"type": pays}, **more,
        })

    def handler(fake):  # noqa: N805
        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"  # T3 Code keeps a connection, too.
            wbufsize = -1  # In one piece, or Linux waits a moment before the second one.

            def handle(self):
                with contextlib.suppress(ConnectionResetError):  # The plugin ended.
                    super().handle()

            def do_POST(self):  # noqa: N802
                asked = json.loads(self.rfile.read(int(self.headers["content-length"])))
                fake.connections.asker = self.connection
                fake.clock.on(0.01)
                result = {}
                if asked["method"] == "tools/call":
                    result = fake.answer(asked["params"]["name"], asked["params"]["arguments"])
                told = json.dumps({"jsonrpc": "2.0", "id": asked.get("id"), "result": result})
                with contextlib.suppress(BrokenPipeError, ConnectionResetError):  # The plugin had enough.
                    self.send_response(200)
                    self.send_header("content-length", str(len(told.encode())))
                    if fake.hangs_up:
                        self.send_header("connection", "close")
                    self.end_headers()
                    self.wfile.write(told.encode())

            def log_message(self, *_):
                pass

        return Handler

    def answer(self, tool, wanted):
        self.called.append((tool, wanted))
        try:
            return self.say(tool, wanted)
        finally:
            self.save()

    def passes(self, seconds):
        """T3 Code takes so long for the answer that a test gives now, or until the plugin waits no more."""
        self.clock.passes(seconds, self.connections.asker)

    def connects_after(self, seconds):
        """It takes the next connection only in so long. What the plugin does meanwhile moves the clock, which then stands until the
        connection is taken."""
        takes, due = self.server.get_request, self.clock.stands_in(seconds)

        def late():
            self.server.get_request = takes
            while self.asks and self.clock.now() < due:
                time.sleep(0.002)
            try:
                return takes()
            finally:
                self.clock.goes_on()
        self.server.get_request = late

    def save(self):
        """T3 Code also keeps the threads that its tools leave out, archived and deleted ones."""
        rows = [
            (
                one["threadId"], one["projectId"],
                "2026-01-01T00:00:00.000Z" if one["archived"] else None, one["deleted"],
            ) for one in self.threads
        ]
        with self.alone, contextlib.suppress(sqlite3.ProgrammingError), self.kept:  # It is over.
            self.kept.executemany(f"INSERT OR REPLACE INTO {TABLE} VALUES (?, ?, ?, ?)", rows)

    def say(self, tool, wanted):
        usual = lambda: getattr(self, tool, lambda **_: {})(**wanted)  # noqa: E731
        try:
            said, refused = self.instead[tool](wanted, usual) if tool in self.instead else usual(), False
        except Refused as error:
            said, refused = error.said, True
        return {"isError": refused, "content": [{"type": "text", "text": json.dumps(said)}]}

    def acts(self):
        """What it was told to change."""
        looks = ("t3_thread_read", "t3_thread_list", "t3_project_list", "t3_project_read")
        return [tool for tool, _ in self.called if tool not in (*looks, "orchestrator_capabilities")]

    # The tools.

    def orchestrator_capabilities(self, **_):
        return {"providers": self.offers}

    def page(self, key, found, cursor=0, limit=20, **_):
        end = cursor + limit
        return {key: found[cursor:end], "nextCursor": end if end < len(found) else None}

    def t3_project_list(self, **page):
        return self.page("projects", self.projects, **page)

    def t3_project_read(self, projectId):  # noqa: N803
        for one in self.projects:
            if one["id"] == projectId:
                return one
        raise Refused("invalid_request", "The project was not found.")

    def t3_project_create(self, title, workspaceRoot):  # noqa: N803
        self.projects.append({
            "id": f"project-{uuid.uuid4()}", "title": title, "workspaceRoot": workspaceRoot,
        })
        return self.projects[-1]

    def t3_project_delete(self, projectId, force=False):  # noqa: N803
        inside = [one for one in self.threads if one["projectId"] == projectId]
        if inside and not force:
            raise Refused("invalid_request", "The project is not empty.")
        for one in inside:
            one["deleted"] = "2026-01-01T00:00:00.000Z"
        self.projects = [one for one in self.projects if one["id"] != projectId]
        return {}

    def t3_thread_list(self, projectId, **page):  # noqa: N803
        self.t3_project_read(projectId)
        return self.page("threads", [
            {
                "threadId": one["threadId"], "projectId": projectId,
                "latestRunId": one["runs"][-1]["runId"] if one["runs"] else None,
            } for one in self.threads if one["projectId"] == projectId
            and not one["archived"] and not one["deleted"]
        ], **page)

    def t3_thread_launch(self, projectId, **_):  # noqa: N803
        self.threads.append({
            "threadId": f"thread-{uuid.uuid4()}", "projectId": projectId, "archived": False,
            "deleted": None, "runs": [], "items": [], "more": {},
        })
        return {"threadId": self.threads[-1]["threadId"]}

    def thread(self, name):
        for one in self.threads:
            if one["threadId"] == name and not one["deleted"]:
                return one
        raise Refused("thread_not_found", "The thread was not found.")

    def t3_thread_send(self, threadId, **_):  # noqa: N803
        self.run(self.thread(threadId), "running")
        return {}

    def run(self, thread, status):
        number = len(thread["runs"]) + 1
        thread["runs"].append({
            "runId": f"{thread['threadId']}:{number}", "ordinal": number, "status": status,
            "completedAt": None, "executedModel": None,
        })

    def t3_thread_read(self, threadId, limit=20, runLimit=0, afterPosition=None, **_):  # noqa: N803
        one = self.thread(threadId)
        items, more = one["items"][-limit:], False  # The newest, or those after a place.
        if afterPosition is not None:
            after = [item for item in one["items"] if item["position"] > afterPosition]
            items, more = after[:limit], len(after) > limit
        return {
            "thread": {
                "threadId": threadId, "projectId": one["projectId"], "archived": one["archived"],
                "pendingRequestCount": 0, "pendingBackgroundTasks": [], **one["more"],
            },
            "recentRuns": one["runs"][::-1][:runLimit],
            "items": items, "hasMore": more,
        }

    def t3_thread_organize(self, threadId, **_):  # noqa: N803
        one = self.thread(threadId)
        one["archived"] = True
        for run in one["runs"]:
            run["status"] = "failed" if run["status"] == "running" else run["status"]
        return {}

    # Orchard's side.

    def ask(self, call, **more):
        """One process for one call. Every answer has to fit the contract."""
        run = {} if call in ("describe", "models") else {"run": "run-1", "files": str(self.files)}
        self.asks = True
        try:
            done = subprocess.run(
                ["node", *self.clock.flags, "--disable-warning=ExperimentalWarning", str(PLUGIN / "runner.mjs")],
                input=json.dumps({"call": call, **run, **more}).encode() + b"\n",
                stdout=subprocess.PIPE, timeout=60,
                env={
                    "PATH": self.path, "T3CODE_HOME": str(self.home),
                    "ORCHARD_PLUGIN_DATA": str(self.data), **self.clock.env,
                },
            )
        finally:  # Or a connection that comes late waits for ever, and so does the next call if none came.
            self.asks = False
            self.clock.goes_on()
        assert done.returncode == 0, f"It ended with {done.returncode}"
        answer = read(done.stdout)
        ANSWER.validate(answer)
        return answer

    def look(self, after=None):
        return self.ask("look", after=after, wait=0)

    def prepare(self, driver="codex", model=None, effort=None):
        accounts = self.ask("describe")["accounts"]
        (account,) = [one for one in accounts if one["name"].startswith(driver)]
        return self.ask(
            "prepare", title="A run", account=account["id"], pays=account["pays"],
            reach=account["reach"], setup="owner", sandbox=False, model=model, effort=effort,
            message="Do it", place={
                "is": "local", "folder": str(self.folder / "work"), "scratch": str(self.folder),
                "readable": [], "private": str(self.folder / "private"),
                "tools": {"program": "/usr/bin/true", "args": [], "names": ["get_brief"]},
            },
        )

    def begin(self, status="running"):
        self.prepare()
        assert self.ask("go")["is"] == "started"
        thread = self.threads[-1]
        thread["runs"][-1]["status"] = status
        return thread
