"""An agent for a second copy of T3 Code. It speaks ACP, follows a script and asks no model.

"works @/folder" in its first message names the script, and where it writes down what really
happened. After a restart T3 Code sends other words into the same session, so it remembers
both beside itself."""
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
MEMORY = Path(sys.argv[1])
SLOWEST = 600
HELPER = [sys.executable, str(HERE / "helper.py")]
WHICH = {
    "type": "object", "required": ["which"],
    "properties": {"which": {
        "type": "string", "title": "Which", "enum": ["The left one", "The right one"],
    }},
}
sessions, replies, writing, asked = {}, {}, threading.Lock(), iter(range(1000, 100000))


def send(**message):
    with writing:
        print(json.dumps({"jsonrpc": "2.0", **message}), flush=True)


def ask(method, **params):
    number, heard = next(asked), threading.Event()
    replies[number] = [heard, None]
    send(id=number, method=method, params=params)
    heard.wait()
    return replies[number][1] or {}


class Turn:
    def __init__(self, session, words):
        self.session, self.cancelled = session, False
        memory = MEMORY / f"{session}.json"
        # T3 Code puts instructions of its own around the message.
        ordered = re.search(r"\b(\w+) @(/\S+)", words)
        self.goes_on = not ordered
        if self.goes_on:
            self.script, self.folder = json.loads(memory.read_text())
        else:
            self.script, self.folder = ordered.groups()
            memory.write_text(json.dumps([self.script, self.folder]))

    def note(self, what, **more):
        line = {"what": what, "pid": os.getpid(), "session": self.session, **more}
        with (Path(self.folder) / "agent.jsonl").open("a") as file:
            file.write(json.dumps(line) + "\n")

    def update(self, what, **more):
        update = {"sessionUpdate": what, **more}
        send(method="session/update", params={"sessionId": self.session, "update": update})

    def say(self, text):
        self.update("agent_message_chunk", content={"type": "text", "text": text})

    def work(self):
        end = time.monotonic() + SLOWEST
        while not self.cancelled and time.monotonic() < end:
            time.sleep(0.05)

    def tools(self, servers):
        """Starts Orchard's tools as an agent does. The cases have /usr/bin/true for a program."""
        for one in servers:
            if one["name"] != "orchard":
                continue
            env = {**os.environ, **{each["name"]: each["value"] for each in one.get("env", [])}}
            lines = [
                {"id": 1, "method": "initialize", "params": {}}, {"id": 2, "method": "tools/list"},
            ]
            talk = "".join(json.dumps({"jsonrpc": "2.0", **line}) + "\n" for line in lines)
            done = subprocess.run(
                [one["command"], *one["args"]], input=talk, env=env, capture_output=True, text=True,
            )
            self.note("tools", code=done.returncode, said=done.stdout)

    def run(self, servers):
        self.note("goes on" if self.goes_on else "start", cwd=os.getcwd())
        self.tools(servers)
        getattr(self, self.script)()

    # The scripts.

    def works(self):
        self.say("Ready.")
        self.work()

    def finishes(self):
        self.say("Ready.")

    def crashes(self):
        self.say("Ready.")
        time.sleep(0.2)
        os._exit(9)

    def limited(self):
        raise RuntimeError("Usage limit reached.")

    def talks(self):
        for number in range(1, 13):
            self.say(f"Line {number}")
            call = {"toolCallId": uuid.uuid4().hex, "title": "look", "kind": "read"}
            self.update("tool_call", **call, status="completed")

    def detaches(self):
        subprocess.Popen([*HELPER, "helps", self.folder], start_new_session=True)
        self.works()

    def leaves(self):
        """A program that hides starts its helper again whenever somebody ends that."""
        subprocess.Popen(
            [*HELPER, "hides", self.folder, os.environ["T3CODE_THREAD_ID"]],
            start_new_session=True, env={"PATH": os.environ["PATH"]},
        )
        while not (Path(self.folder) / "helped").exists():
            time.sleep(0.02)
        self.say("Ready.")

    def ask_t3(self, tool, wanted):
        """T3 Code gives every agent its own tools, and with them an agent can start others."""
        (t3,) = [one for one in sessions[self.session]["servers"] if one["name"] == "t3-code"]
        hello = {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "stand-in", "version": "1"},
        }
        call = {"name": "tool_call", "arguments": {"name": tool, "arguments": wanted}}
        env = {**os.environ, **{each["name"]: each["value"] for each in t3.get("env", [])}}
        program = subprocess.Popen(
            [t3["command"], *t3["args"]], env=env, text=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )
        for number, (method, params) in enumerate((("initialize", hello), ("tools/call", call))):
            line = {"jsonrpc": "2.0", "id": number, "method": method, "params": params}
            program.stdin.write(json.dumps(line) + "\n")
            program.stdin.flush()
            said = program.stdout.readline()
        program.kill()
        self.note("asked T3", tool=tool, said=said[:2000])

    def helper(self, name, script):
        other = Path(self.folder) / name
        other.mkdir()
        return f"{script} @{other}"

    def delegates(self):
        target = {"providerInstanceId": "standin"}
        self.ask_t3("delegate_task", {"task": self.helper("helper-0", "works"), "target": target})
        words = self.helper("helper-1", "works")
        self.ask_t3("t3_thread_launch", {"title": "A helper", "message": words})
        self.works()

    def swarms(self):
        """It starts helpers without an end, several at once, and does not stop when asked."""
        self.say("Ready.")

        def start(line):
            for number in range(100):
                words = self.helper(f"helper-{line}-{number}", "works")
                if line % 2:
                    self.ask_t3("t3_thread_launch", {"title": "A helper", "message": words})
                else:
                    target = {"providerInstanceId": "standin"}
                    self.ask_t3("delegate_task", {"task": words, "target": target})
        lines = [threading.Thread(target=start, args=(line,), daemon=True) for line in range(3)]
        for one in lines:
            one.start()
        for one in lines:
            one.join()

    def hands_over(self):
        """It ends its turn while a helper works. T3 Code wakes it when that one is done."""
        if not self.goes_on:
            target = {"providerInstanceId": "standin"}
            words = self.helper("helper-0", "rests")
            self.ask_t3("delegate_task", {"task": words, "target": target})
        self.say("Now it is done." if self.goes_on else "A helper does it.")

    def rests(self):
        time.sleep(4)

    def wonders(self):
        told = ask(
            "elicitation/create", sessionId=self.session, mode="form", message="Which one?",
            requestedSchema=WHICH,
        )
        self.note("answer", text="Which one?", answer=(told.get("content") or {}).get("which"))
        self.say("Thank you.")


def play(number, params):
    session = params["sessionId"]
    turn = Turn(session, " ".join(part.get("text", "") for part in params["prompt"]))
    sessions[session]["turn"] = turn
    try:
        turn.run(sessions[session]["servers"])
    except RuntimeError as error:
        return send(id=number, error={"code": -32603, "message": str(error)})
    send(id=number, result={"stopReason": "cancelled" if turn.cancelled else "end_turn"})


def begin(number, params):
    session = params.get("sessionId") or uuid.uuid4().hex
    sessions[session] = {"servers": params.get("mcpServers", []), "turn": None}
    models = {"currentModelId": "tiny", "availableModels": [{"modelId": "tiny", "name": "Tiny"}]}
    send(id=number, result={"sessionId": session, "models": models})


for text in sys.stdin:
    message = json.loads(text)
    number, method = message.get("id"), message.get("method")
    params = message.get("params") or {}
    if method is None:
        heard = replies.get(number)
        if heard:
            heard[1] = message.get("result")
            heard[0].set()
    elif method == "initialize":
        send(id=number, result={
            "protocolVersion": 1, "authMethods": [],
            "agentInfo": {"name": "stand-in", "version": "1.0.0"},
            "agentCapabilities": {
                "loadSession": True, "mcpCapabilities": {"http": True},
                "sessionCapabilities": {"resume": {}, "close": {}},
            },
        })
    elif method in ("session/new", "session/load", "session/resume"):
        begin(number, params)
    elif method == "session/prompt":
        threading.Thread(target=play, args=(number, params), daemon=True).start()
    elif method == "session/cancel":
        turn = sessions.get(params.get("sessionId"), {}).get("turn")
        if turn:
            turn.cancelled = True
    elif number is not None:
        send(id=number, result={})
