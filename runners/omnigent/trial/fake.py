"""A made-up Omnigent and a made-up computer with it and Codex, for the tests of the plugin."""
import base64
import contextlib
import hashlib
import json
import os
import queue
import shutil
import socket
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

PLUGIN = Path(__file__).resolve().parents[1]
HOUR = 3600


def of(item, name):
    """Some tests put an item of a strange form there."""
    return item.get(name) if isinstance(item, dict) else None


class Server(ThreadingHTTPServer):
    """The part of Omnigent 0.27.0 that the plugin asks, after its own source and after what a real
    one said. An agent does what its first message says, and lives as long as its room."""
    daemon_threads = True

    def __init__(self, login_url="/login"):
        super().__init__(("127.0.0.1", 0), Handler)
        self.address = f"http://127.0.0.1:{self.server_port}"
        self.login_url, self.user, self.password = login_url, "ann", uuid.uuid4().hex
        self.refresh, self.accesses, self.gives = uuid.uuid4().hex, set(), {}
        self.asked, self.polls, self.late, self.is_admin = [], 0, None, False
        self.hosts, self.gone, self.sessions, self.starts, self.lasts = set(), set(), {}, 0, HOUR
        self.takes, self.slow_since, self.away, self.restless, self.counted = 0, None, set(), set(), 0
        self.is_away, self.holds, self.held, self.loses, self.ignores = False, False, [], False, False
        # How long a stop takes, and what somebody does just before it.
        self.stops_after, self.on_stop, self.refuses = 0, None, None
        # Any answer that has this item takes so many seconds, or fails.
        self.slow, self.fails, self.wish = {}, set(), "Run: cargo fetch"
        # What is on its way: from when on, and what it does.
        self.coming = []
        # A test can give it one that it moves, see runner_clock.py. What hangs, breaks off or `takes` its time needs one.
        self.clock = None
        # Instead of the usual ones.
        self.wishes, self.lists = None, None
        # What happens to a question for the log: "refuses", "fails", "hangs", "breaks off", or the seconds that it takes for each item.
        self.log = None
        # How long the plugin waited for each log that hung or broke off, in seconds.
        self.waited = queue.Queue()
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def end(self):
        self.shutdown()
        self.server_close()

    def restart(self):
        """What it stored is still there. The rooms come back a moment after somebody saw them away, and
        the program that works in one after that, because it connects by itself."""
        self.end()
        self.away, self.hosts = self.hosts, set()
        time.sleep(0.3)
        self.socket = socket.socket(self.address_family, self.socket_type)
        self.server_bind()
        self.server_activate()
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def come_back(self, later=0.5):
        came, self.away = self.away, set()
        self.restless = came - self.gone
        threading.Timer(later, lambda: self.hosts.update(came - self.gone)).start()
        threading.Timer(2 * later, self.restless.clear).start()

    def leave(self, host):
        """Its room has ended, and with it everything in there."""
        self.gone.add(host)
        self.hosts.discard(host)

    def later(self, act, seconds=1):
        """Whoever asks for items after that time finds it done, and nobody before. A timer could be late itself."""
        self.coming.append((time.monotonic() + seconds, act))

    def arrive(self):
        due = [one for one in self.coming if one[0] <= time.monotonic()]
        for one in due:
            self.coming.remove(one)
            one[1]()

    def running(self):
        return sum(len(one["alive"]) for one in self.sessions.values() if one["host"] not in self.gone)

    def begin(self, session, text):
        if session["host"] not in self.hosts:
            return
        self.starts += 1
        what = text.split()[0]
        self.says(session, "user", text)
        session.update({
            "works": {"status": "running", "alive": ["agent"]},
            "finishes": {"status": "idle"}, "talks": {"status": "idle"},
            "detaches": {"status": "idle", "alive": ["its child"]},
            "asks": {"status": "waiting", "alive": ["agent"]},
            # A real one tells only this of a limit.
            "limited": {"status": "failed", "error": "You\u2019ve hit your usage limit. Try again later."},
            "crashes": {"status": "failed", "error": "stream disconnected"},
        }[what])
        for n in range(1, 13) if what == "talks" else ():
            self.says(session, "assistant", f"Line {n}", phase="commentary")
        if what not in ("works", "limited", "crashes"):
            self.says(session, "assistant", phase="final_answer")

    def says(self, session, role, text="Hello", **more):
        """Each message of somebody begins a turn."""
        session["turn"] += role == "user"
        return self.does(session, "message", role=role, content=[{"type": "text", "text": text}], **more)

    def does(self, session, kind, /, **more):
        self.counted += 1
        one = {"id": f"i-{self.counted}", "type": kind, "response_id": f"codex_{session['turn']}", **more}
        session["items"].append(one)
        return one

    def calls(self, session, name, output=None, **arguments):
        """A call that has no output yet still runs."""
        call = self.does(session, "function_call", name=name, arguments=json.dumps(arguments), call_id=uuid.uuid4().hex)
        if output is not None:
            self.answers(session, call, output)
        return call

    def answers(self, session, call, output):
        self.does(session, "function_call_output", call_id=call["call_id"], output=output)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def show(self, session):
        error = session["error"] and {"code": "codex_turn_error", "message": session["error"]}
        wishes = self.server.wishes or [None, {"elicitation_id": "e-1", "params": {"message": self.server.wish}}]
        if session["host"] in self.server.away:
            self.server.come_back()
        return self.tell(200, {
            "id": session["id"], "status": session["status"], "host_id": session["host"],
            "host_online": session["host"] in self.server.hosts,
            "runner_online": session["host"] in self.server.hosts - self.server.restless and not session["halted"],
            "last_task_error": error or None,
            "runner_id": session["runner"],
            "pending_elicitations": session["asks"] if session["asks"] is not None else wishes if session["status"] == "waiting" else [],
            "background_task_count": session["alive"].count("its child"),
            "terminal_launch_args": session["args"], "model_override": session["model"],
            "pending_inputs": session["said"], "dropped_pending_inputs": session["dropped"],
            "failed_inputs": session["failed"],
            "usage_by_model": {session["model"]: {}} if session["model"] else {},
        })

    def about_a_run(self, way, body, asked):
        """The hosts and sessions of whoever signed in."""
        all_ = self.server
        refuses = lambda status, why, code="refused": self.tell(status, {"error": {"code": code, "message": why}})  # noqa: E731
        if way == ["hosts"]:
            return self.tell(200, {"hosts": [{"host_id": one, "status": "online"} for one in all_.hosts]})
        if way == ["sessions"] and self.command == "GET":
            assert asked["include_archived"] == ["true"]
            # Like a real one, it leaves out side chats, and those with a parent unless it is asked for any kind.
            listed = [{"id": id_, "host_id": one["host"], "runner_id": one["runner"], "parent_session_id": one["parent"]}
                      for id_, one in reversed(all_.sessions.items())
                      if not one["side_of"] and (not one["parent"] or asked.get("kind") == ["any"])]
            return self.tell(200, {"data": listed} if all_.lists is None else all_.lists)
        if way == ["sessions"]:
            said = json.loads(body.split("\r\n\r\n", 1)[1].split("\r\n--", 1)[0])
            if said["host_id"] not in all_.hosts:
                return refuses(409, "host is offline")
            made = {"id": uuid.uuid4().hex, "host": said["host_id"], "status": "idle", "alive": [], "turn": 0,
                    "items": [], "halted": False, "said": [], "dropped": 0, "failed": [], "runner": "r-" + said["host_id"],
                    "parent": None, "side_of": None, "asks": None, "args": None, "error": None,
                    "archived": False, "asked": said,
                    "model": said.get("model_override")}
            all_.does(made, "resource_event", response_id="its own")
            all_.sessions[made["id"]] = made
            if all_.loses:
                return self.connection.close()
            return self.tell(201, {"session_id": made["id"]})
        if all_.refuses:
            return refuses(400, all_.refuses)
        session = all_.sessions.get(way[1])
        if not session:
            return refuses(404, "no such session")
        if self.command == "PATCH":
            session["archived"] = json.loads(body)["archived"]
        elif way[2:] == ["side_chats"]:
            return self.tell(200, {"data": [{"id": id_} for id_, one in all_.sessions.items() if one["side_of"] == way[1]]})
        elif way[2:] == ["items"]:
            all_.arrive()
            items = [one for one in session["items"] if "type" not in asked or of(one, "type") in asked["type"]]
            items = items if asked["order"] == ["asc"] else items[::-1]
            most, (after,) = int(asked["limit"][0]), asked.get("after", [None])
            if all_.log == "refuses" and "type" not in asked:
                return refuses(400, "not now")
            if asked["order"] == ["asc"] and "type" not in asked and all_.log:
                if all_.log == "fails":
                    return self.tell(500, {})
                if all_.log == "hangs":
                    return self.wait_until_they_go()
                time.sleep(all_.log * int(asked["limit"][0]) if isinstance(all_.log, float) else 0)
            if after and after not in (of(one, "id") for one in items):
                everything = session["items"] if asked["order"] == ["asc"] else session["items"][::-1]
                at = next((at for at, one in enumerate(everything) if of(one, "id") == after), None)
                if at is None:
                    return refuses(400, "no longer exists", "stale_cursor")
                items = [one for one in everything[at + 1:] if one in items]
                after = None
            at = next((at + 1 for at, one in enumerate(items) if after and of(one, "id") == after), 0)
            some = items[at:at + most]
            if any(of(one, "id") in all_.fails for one in some):
                return self.tell(500, {})
            time.sleep(sum(all_.slow.get(of(one, "id"), 0) for one in some))
            said = {"data": some, "has_more": len(items) > at + most}
            if all_.log == "breaks off" and asked["order"] == ["asc"] and "type" not in asked:
                body = json.dumps(said).encode()
                self.send_response(200)
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body[:-9])
                self.wfile.flush()
                return self.wait_until_they_go()
            return self.tell(200, said)
        elif way[2:] == ["events"] and json.loads(body)["type"] == "stop_session":
            if session["host"] not in all_.hosts:
                return refuses(503, "Couldn't confirm the session's runner stopped.")
            if all_.stops_after:
                all_.clock.passes(all_.stops_after)
            if all_.on_stop:
                all_.on_stop()
            if not all_.ignores:
                session.update(halted=True, alive=[], status="idle")
            return self.tell(202, {})
        elif way[2:] == ["events"]:
            text = json.loads(body)["data"]["content"][0]["text"]
            if all_.holds:
                all_.held.append((session, text))
                return self.connection.close()
            all_.begin(session, text)
            return self.tell(202, {})
        else:
            # A long history would not fit into one answer.
            assert asked == {"include_items": ["false"]}, asked
        return self.show(session)

    def wait_until_they_go(self):
        """Says nothing more. Whoever asked says nothing either, so what comes is that they gave up."""
        clock = self.server.clock
        began = clock.now()
        clock.passes(15, self.connection)
        self.server.waited.put(clock.now() - began)

    def is_left_alone(self):
        """Takes its time for an answer, and hears if nobody waits for it any more. How long that took counts from the first
        question that was slow."""
        all_, clock = self.server, self.server.clock
        all_.slow_since = clock.now() if all_.slow_since is None else all_.slow_since
        if clock.passes(all_.takes, self.connection):
            return False
        all_.waited.put(clock.now() - all_.slow_since)
        return True

    def tell(self, status, said):
        body = said if isinstance(said, bytes) else json.dumps(said).encode()
        self.send_response(status)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do(self):
        all_, url = self.server, urlsplit(self.path)
        body = self.rfile.read(int(self.headers.get("content-length", 0))).decode(errors="replace")
        all_.asked.append(url.path)
        if all_.takes and self.is_left_alone():
            return self.connection.close()
        if all_.is_away:
            return self.connection.close()
        if url.path in all_.gives:
            return self.tell(*all_.gives[url.path])
        # Something that breaks only after the lasting sign-in was given.
        if url.path == all_.late and "/auth/login" in all_.asked:
            return self.tell(502, {})
        if url.path.startswith("/v1/"):
            token = (self.headers.get("authorization") or "").removeprefix("Bearer ")
            if token not in all_.accesses:
                return self.tell(401, {"user_id": None, "login_url": all_.login_url})
            if url.path == "/v1/me":
                return self.tell(200, {"user_id": all_.user, "is_admin": all_.is_admin})
            return self.about_a_run(url.path.split("/")[2:], body, parse_qs(url.query))
        signed_in = {"token": "a session of a day", "expires_in": 24 * HOUR, "refresh_token": all_.refresh}
        if url.path == "/auth/login":
            said = json.loads(body)
            if (said["username"], said["password"]) != (all_.user, all_.password):
                return self.tell(401, {"error": "invalid username or password"})
            assert said["issue_refresh"] is True
            return self.tell(200, signed_in)
        if url.path == "/auth/cli-login":
            all_.challenge = json.loads(body)["code_challenge"]
            return self.tell(200, {"ticket": "t-1", "login_url": "/auth/login?ticket=t-1", "user_code": "ABCD"})
        if url.path == "/auth/cli-poll":
            told = self.headers["x-omnigent-code-verifier"].encode()
            code = base64.urlsafe_b64encode(hashlib.sha256(told).digest()).rstrip(b"=").decode()
            assert (code, parse_qs(url.query)) == (all_.challenge, {"ticket": ["t-1"]})
            all_.polls += 1
            return self.tell(202, {}) if all_.polls == 1 else self.tell(200, signed_in)
        if url.path == "/oauth/token":
            said = parse_qs(body)
            if said != {"grant_type": ["refresh_token"], "refresh_token": [all_.refresh]}:
                return self.tell(400, {"error": "invalid_grant"})
            token = uuid.uuid4().hex
            all_.accesses.add(token)
            return self.tell(200, {"access_token": token, "refresh_token": all_.refresh, "expires_in": all_.lasts})
        if url.path == "/oauth/revoke":
            if parse_qs(body) == {"refresh_token": [all_.refresh]}:
                all_.refresh = "taken back"
            return self.tell(200, {"revoked": True})
        return self.tell(404, {})

    do_GET = do_POST = do_PATCH = do


def token(**claims):
    parts = [json.dumps(part).encode() for part in ({"alg": "none"}, claims)]
    return ".".join([*(base64.urlsafe_b64encode(part).rstrip(b"=").decode() for part in parts), "none"])


class Computer:
    """The owner's, in a folder. `server` is the Omnigent that they use."""

    def furnish(self, root, server):
        self.root, self.server = root, server
        self.owner, self.data, self.bin = (root / name for name in ("home", "data", "bin"))
        for one in (self.owner / ".codex", self.data, self.bin):
            one.mkdir(mode=0o700, parents=True)
        self.install()
        self.sign_in_to_codex()
        self.allow()

    def install(self, version="0.27.0", codex="0.180.0"):
        """As `uv` puts it there: a link in the path, an environment, and a Python named by a link."""
        self.omnigent, pythons = self.root / f"tools/omnigent-{version}", self.root / "python"
        (self.omnigent / f"lib/python3.13/site-packages/omnigent-{version}.dist-info").mkdir(parents=True, exist_ok=True)
        (pythons / "3.13.12/bin").mkdir(parents=True, exist_ok=True)
        if not (pythons / "3.13").exists():
            (pythons / "3.13").symlink_to(pythons / "3.13.12")
        (self.omnigent / "pyvenv.cfg").write_text(f"home = {pythons}/3.13/bin\nversion_info = 3.13.12\n")
        self.codex = self.root / f"codex/{codex}"
        self.program(self.omnigent / "bin/omnigent")
        self.program(self.codex / "bin/codex")
        package = {"version": codex, "entrypoint": "bin/codex"}
        (self.codex / "codex-package.json").write_text(json.dumps(package))

    def program(self, file):
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("#!/bin/sh\nexit 1\n")
        file.chmod(0o755)
        link = self.bin / file.name
        link.unlink(missing_ok=True)
        link.symlink_to(file)

    def sign_in_to_codex(self, user="user-1", account="account-1", hours=100, **more):
        auth = {"https://api.openai.com/auth": {"chatgpt_user_id": user, "chatgpt_account_id": account}}
        self.secrets = [token(exp=int(time.time()) + int(hours * HOUR)), uuid.uuid4().hex]
        said = {"auth_mode": "chatgpt", "OPENAI_API_KEY": None, "tokens": {
            "id_token": token(**auth), "access_token": self.secrets[0], "refresh_token": self.secrets[1],
            "account_id": account,
        }, **more}
        (self.owner / ".codex/auth.json").write_text(json.dumps(said))

    def allow(self, **more):
        said = {"server": self.server.address, "user": "ann", "refresh": self.server.refresh, **more}
        file = self.data / "sign-in.json"
        file.write_text(json.dumps(said))
        file.chmod(0o600)

    def start(self, program, *words):
        """How Orchard starts it, and with as little environment."""
        node, *flags, file = json.loads((PLUGIN / "runner.json").read_text())[program]
        clock = self.server.clock
        # Not the owner's PATH, because their real tools are there.
        node = str(Path(shutil.which(node)).resolve())
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.owner),
               "ORCHARD_PLUGIN_DATA": str(self.data)}
        if clock:
            flags, env = [*flags, *clock.flags], {**env, **clock.env}
        return [node, *flags, str(PLUGIN / file), *words], env

    def run_it(self, program, said, *words):
        command, env = self.start(program, *words)
        return subprocess.run(command, input=said, env=env, capture_output=True, text=True, timeout=30)
