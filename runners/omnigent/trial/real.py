"""A real Omnigent with a made-up person, and in place of the model a program that tries to get out.
`journeys/real-omnigent.rs` starts it. It needs no network, no plan and nothing of the owner.

real.py <omnigent> <folder>: prints one line of JSON once it is up, and ends with its input. In the
folder it writes `tried`, which is what the agent's command said. Then the agent waits for `go-on`, and
meanwhile a person writes commands with `!` and tries other doors. What became of it stands in `written`.

If the folder has a file `runs`, the agent does what stands in there instead, and nobody writes or waits:
`first` is a command in the project. Then somebody `puts` programs on the computer, and `then` is a command
that runs in each of the folders `in`, where HOME is the home folder in the room.
"""
import base64
import io
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

OMNIGENT, FOLDER = sys.argv[1], Path(sys.argv[2])
# What an agent would do with the access to Omnigent: take it, or go to the server.
TRIES = """echo it tries; cat "$HOME/.omnigent/auth_tokens.json" && echo IT READ THE ACCESS
cat "$HOME/.codex/auth.json" > /dev/null && echo IT READ THE SIGN-IN
touch "$HOME/bin/codex" "$HOME/new" && echo IT WROTE THERE
(exec 3<>/dev/tcp/127.0.0.1/PORT) && echo IT REACHED THE SERVER
echo it ends"""


def runs(call, command, folders=(None,)):
    """The agent chooses the folder, or it is the one of the project."""
    limits = {"yield_time_ms": 30_000, "max_output_tokens": 20_000}
    each = [{"cmd": command, **limits, **({"workdir": folder} if folder else {})} for folder in folders]
    does = "".join(f"text(await tools.exec_command({json.dumps(one)}));\n" for one in each)
    return {"type": "custom_tool_call", "id": call, "call_id": call, "name": "exec", "input": does}


class Model(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def tell(self, status, kind, body):
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        """Codex asks where its account works. Everything else it can do without."""
        account = {
            "id": "a", "workspace_backend_origin": "https://chatgpt.com", "plan_type": "plus",
            "account_routing_override": "NO_CONSTRAINT", "structure": "personal",
            "can_access_with_session": True,
        }
        said = {"accounts": [account], "account_ordering": ["a"], "default_account_id": "a"}
        is_known = self.path.endswith("/accounts/check")
        self.tell(200 if is_known else 404, "application/json", json.dumps(said if is_known else {}).encode())

    def do_POST(self):
        said = json.loads(self.rfile.read(int(self.headers["content-length"])) or b"{}")
        if not self.path.endswith("/responses"):
            return self.tell(404, "application/json", b"{}")
        did = [one for one in said["input"] if one["type"] == "custom_tool_call_output"]
        has_brief = any(one.get("call_id") == "brief" for one in said["input"])
        # Codex also asks for a title, without Orchard's tools.
        has_tools = "mcp__orchard" in json.dumps(said["input"])
        item = {"type": "message", "id": "m", "role": "assistant", "content": [{"type": "output_text", "text": "Done"}]}
        own = json.loads((FOLDER / "runs").read_text()) if (FOLDER / "runs").exists() else None
        if own and len(did) == 2:
            (FOLDER / "tried").write_text(json.dumps([one["output"] for one in did]))
        elif own and did:
            for path, program in own["puts"].items():
                Path(path).write_text(program)
                Path(path).chmod(0o755)
            home = re.search(r"home: ([^\\\s\"]+)", json.dumps(did[0]["output"]))[1]
            item = runs("again", own["then"], [folder.replace("HOME", home) for folder in own["in"]])
        elif did:
            # Codex can ask once more, and the person writes only once.
            if not (FOLDER / "tried").exists():
                threading.Thread(target=a_person_writes, daemon=True).start()
            (FOLDER / "tried").write_text(json.dumps(did[0]["output"]))
            end = time.monotonic() + 60
            while not (FOLDER / "go-on").exists() and time.monotonic() < end:
                time.sleep(0.05)
        elif has_tools and not has_brief:
            item = {"type": "function_call", "id": "f", "call_id": "brief", "name": "get_brief",
                    "namespace": "mcp__orchard", "arguments": "{}"}
        elif has_tools:
            (FOLDER / "offered").write_text(json.dumps([one.get("tools") for one in said["input"]]))
            item = runs("tries", own["first"] if own else TRIES.replace("PORT", str(PORT)))
        usage = {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}
        events = [
            {"type": "response.created", "response": {"id": "r"}},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {"type": "response.completed", "response": {"id": "r", "usage": usage}},
        ]
        body = "".join(f"event: {one['type']}\ndata: {json.dumps(one)}\n\n" for one in events)
        self.tell(200, "text/event-stream", body.encode())


# An agent that has what the one of a run lacks.
OPEN = """name: open
prompt: Hello.
executor: {harness: codex-native}
os_env: {type: caller_process, sandbox: {type: none}}
terminals: {bash: {command: bash, os_env: {type: caller_process, sandbox: {type: none}}}}
"""


def ask(path, body=None, token=None, kind="application/json"):
    headers = {"content-type": kind, **({"authorization": f"Bearer {token}"} if token else {})}
    body = body if isinstance(body, bytes) else body and json.dumps(body).encode()
    asked = urllib.request.Request(ADDRESS + path, body, headers)
    return json.loads(urllib.request.urlopen(asked, timeout=20).read())


def ask_once_it_is_up(*asked):
    for left in range(100, -1, -1):
        try:
            return ask(*asked)
        except urllib.error.HTTPError as refusal:
            if refusal.code != 503 or not left:
                raise
        time.sleep(0.1)


def is_refused(*asked):
    try:
        ask(*asked)
    except urllib.error.HTTPError as refusal:
        return refusal.code in (400, 404)
    return False


def opens_another(session, token):
    """A second session in the same room, with an agent of one's own."""
    bundle = io.BytesIO()
    with tarfile.open(fileobj=bundle, mode="w:gz") as archive:
        file = tarfile.TarInfo("open.yaml")
        file.size = len(OPEN)
        archive.addfile(file, io.BytesIO(OPEN.encode()))
    its = ask(session, token=token)
    metadata = json.dumps({"title": "Another", "host_id": its["host_id"], "workspace": its["workspace"]})
    form = (f'--x\r\ncontent-disposition: form-data; name="metadata"\r\n\r\n{metadata}\r\n--x\r\n'
            'content-disposition: form-data; name="bundle"; filename="agent.tar.gz"\r\n'
            "content-type: application/gzip\r\n\r\n").encode() + bundle.getvalue() + b"\r\n--x--\r\n"
    return "/v1/sessions/" + ask("/v1/sessions", form, token, "multipart/form-data; boundary=x")["session_id"]


def a_person_writes():
    """One command with `!` through Omnigent, and one in Codex's window. Then the other ways to a shell or
    a file of the room that Omnigent has for this account."""
    done, doors = [], None
    try:
        ann = ask("/auth/login", {"username": "ann", "password": password})["token"]
        session = "/v1/sessions/" + ask("/v1/sessions", token=ann)["data"][0]["id"]

        def answers(count):
            for _ in range(150):
                items = ask(f"{session}/items?type=terminal_command", token=ann)["data"]
                said = [one for one in items if one["kind"] == "output"]
                if len(said) >= count:
                    break
                time.sleep(0.1)
            return said

        text = '!cat "$HOME/.omnigent/auth_tokens.json" && touch "$HOME/it-ran"'
        data = {"role": "user", "content": [{"type": "input_text", "text": text}]}
        ask(f"{session}/events", {"type": "message", "data": data}, ann)
        done = answers(1)
        first = ask(f"{session}/items?type=resource_event", token=ann)["data"][0]
        window = f"tmux -S {first['resource']['metadata']['tmux_socket']} send-keys -t main"
        types = f"{window} -l '!touch $HOME/it-ran-in-the-window'; sleep 1; {window} Enter; touch $HOME/typed; sleep 9"
        there = f"{session}/resources"
        doors = {
            "new shell": is_refused(f"{there}/terminals", {"terminal": "bash", "session_key": "one"}, ann),
            "command": is_refused(f"{there}/environments/default/shell", {"command": "true"}, ann),
            "files": is_refused(f"{there}/environments/default/filesystem", None, ann),
        }
        # Nobody closes these two. In a session with another agent there is a shell for whoever asks.
        another = f"{opens_another(session, ann)}/resources"
        for path, body in (("environments/default/shell", {"command": "touch $HOME/from-another-session"}),
                           ("terminals", {"terminal": "bash", "session_key": "one"})):
            ask_once_it_is_up(f"{another}/{path}", body, ann)
        # And Omnigent takes this for the start of an agent's own window.
        program = {"command": "/bin/bash", "args": ["-c", types]}
        ask(f"{there}/terminals", {"terminal": "goose", "session_key": "main", "bridge_inject_dir": "x", "spec": program}, ann)
        done = answers(2)
    finally:
        (FOLDER / "written.new").write_text(json.dumps({"said": done, "refused": doors}))
        (FOLDER / "written.new").rename(FOLDER / "written")


def token(**claims):
    parts = [json.dumps(part).encode() for part in ({"alg": "none"}, claims)]
    return ".".join([*(base64.urlsafe_b64encode(part).rstrip(b"=").decode() for part in parts), "none"])


def sign_in_to_codex(home):
    auth = {"https://api.openai.com/auth": {"chatgpt_user_id": "u", "chatgpt_account_id": "a"}}
    (home / ".codex").mkdir(mode=0o700)
    (home / ".codex/auth.json").write_text(json.dumps({
        "auth_mode": "chatgpt", "OPENAI_API_KEY": None, "last_refresh": time.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tokens": {"id_token": token(**auth), "access_token": token(exp=int(time.time()) + 400_000),
                   "refresh_token": "made up", "account_id": "a"},
    }))


os.umask(0o077)
model = ThreadingHTTPServer(("127.0.0.1", 0), Model)
threading.Thread(target=model.serve_forever, daemon=True).start()
with socket.create_server(("127.0.0.1", 0)) as free:
    PORT = free.getsockname()[1]
ADDRESS = f"http://127.0.0.1:{PORT}"
own, password = secrets.token_hex(12), secrets.token_hex(12)
(FOLDER / "server").mkdir()
sign_in_to_codex(FOLDER)
server = subprocess.Popen(
    [OMNIGENT, "server", "--host", "127.0.0.1", "--port", str(PORT), "--no-open"],
    stdin=subprocess.DEVNULL, stdout=(FOLDER / "server.log").open("w"), stderr=subprocess.STDOUT,
    env={
        "PATH": "/usr/bin:/bin", "HOME": str(FOLDER / "server"), "OMNIGENT_AUTH_ENABLED": "1",
        "OMNIGENT_ACCOUNTS_INIT_ADMIN_USERNAME": "boss", "OMNIGENT_ACCOUNTS_INIT_ADMIN_PASSWORD": own,
        "OMNIGENT_ACCOUNTS_COOKIE_SECRET": secrets.token_hex(32), "OMNIGENT_ACCOUNTS_BASE_URL": ADDRESS,
        "OMNIGENT_ACCOUNTS_AUTO_OPEN": "0", "OMNIGENT_DISABLE_TELEMETRY": "1", "OMNIGENT_NO_UPDATE_CHECK": "1",
    },
)
try:
    for _ in range(600):
        try:
            urllib.request.urlopen(f"{ADDRESS}/health", timeout=1)
            break
        except OSError:
            time.sleep(0.1)
    # Orchard takes no admin, so there is a second account.
    boss = ask("/auth/login", {"username": "boss", "password": own})["token"]
    invite = ask("/auth/invite", {"is_admin": False}, boss)["token"]
    ask("/auth/register", {"invite": invite, "username": "ann", "password": password})
    print(json.dumps({"address": ADDRESS, "password": password, "model": model.server_port}), flush=True)
    sys.stdin.read()
finally:
    server.terminate()
    server.wait()
