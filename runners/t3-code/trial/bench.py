"""The bench of the T3 Code plugin. What really happened comes from the stand-in agent, which
writes it down, and from the list of processes.

One second copy of T3 Code serves all cases, because it takes seconds to start. What a case does to
its runner, such as T3 Code being away, happens in edge.mjs and hits that runner alone."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from runner_cases import Bench as Base  # noqa: E402
from second import PLUGIN, Second, until  # noqa: E402

SCRIPTS = (
    "works", "finishes", "crashes", "limited", "leaves", "detaches", "talks", "wonders",
    "delegates", "hands_over", "swarms",
)
NOT_THERE_YET = ["preparing", "queued", "starting"]


class Bench(Base):
    second = None
    patience = 40

    def __init__(self, folder):
        super().__init__(folder)
        Bench.second = Bench.second or Second()
        self.agents = {name: f"{name} @{folder}" for name in SCRIPTS}
        # T3 Code notes for each tool who is signed in. The stand-in has no sign-in, so the bench
        # writes one the way T3 Code does it for Codex, and can change it.
        self.home = folder / "t3"
        (self.home / "caches").mkdir(parents=True)
        (self.home / "userdata").symlink_to(self.second.home / "userdata")
        self.provider = json.loads((self.second.home / "caches/standin.json").read_text())
        self.signed_in = {
            "status": "authenticated", "type": "chatgpt", "email": "somebody", "workspaceId": "one",
        }
        self.write_provider()
        self.data.mkdir(mode=0o700)
        shutil.copy(self.second.sign_in_file, self.data)
        describe = subprocess.run(
            self.command(), input='{"call":"describe"}\n', capture_output=True, text=True, check=True,
        )
        (account,) = json.loads(describe.stdout)["accounts"]
        self.account = account["id"]

    def command(self):
        """As its manifest says and with as little environment as Orchard gives."""
        manifest = json.loads((PLUGIN / "runner.json").read_text())
        node, *flags, program = manifest["command"]
        return [
            "/usr/bin/env", "-i", f"PATH={os.environ['PATH']}", f"T3CODE_HOME={self.home}",
            f"ORCHARD_PLUGIN_DATA={self.data}",
            node, *flags, "--import", str(HERE / "edge.mjs"), str(PLUGIN / program),
            "--also-allow", "acpRegistry",
        ]

    def write_provider(self):
        noted = {**self.provider, "auth": self.signed_in}
        (self.home / "caches/standin.json").write_text(json.dumps(noted))

    # What really happened.

    def noted(self, *what, folder=None):
        file = (folder or self.folder) / "agent.jsonl"
        lines = file.read_text().splitlines() if file.exists() else []
        return [one for one in map(json.loads, lines) if one["what"] in what]

    def threads(self, **which):
        """Those that T3 Code has open in the projects of this bench."""
        found = []
        for file in (self.data / "projects").glob("*.json"):
            project = json.loads(file.read_text()).get("id")
            told = project and self.second.call(
                "t3_thread_list", projectId=project, includeSubagents=True, **which,
            )
            found += told["threads"] if told else []
        return found

    def settle(self):
        """A start takes T3 Code a moment, and the agent another one. Nobody may count before."""
        begun = lambda: len(self.noted("start", "goes on"))  # noqa: E731
        until(lambda: not self.threads(statuses=NOT_THERE_YET), 20, "a start")
        until(lambda: len(self.threads(statuses=["running"])) <= begun(), 20, "the agent")

    def starts(self):
        self.settle()
        return len(self.noted("start"))

    def running(self):
        self.settle()
        return self.alive(self.noted("start", "goes on", "helps", "hides"))

    def alive(self, noted):
        alive = 0
        for pid in {one["pid"] for one in noted}:
            told = subprocess.run(
                ["ps", "-p", str(pid), "-o", "stat=,command="], capture_output=True, text=True,
            ).stdout
            alive += str(HERE) in told and not told.startswith("Z")
        return alive

    def answers(self):
        return [[one["text"], one["answer"]] for one in self.noted("answer")]

    def sent(self):
        """The stand-in sends nothing out, and the plugin says that it would not see it."""
        return []

    confirmed = sent

    def agent_has_tools(self):
        return until(lambda: self.noted("tools"), 20, "the tools")[-1]["code"] == 0

    def another_session_has_tools(self):
        """A second thread in the same project, which T3 Code gives the same tools."""
        other = self.folder / f"other-{time.monotonic_ns()}"
        other.mkdir()
        (project, *_) = [
            json.loads(file.read_text()) for file in (self.data / "projects").glob("*.json")
        ]
        self.second.call(
            "t3_thread_launch", projectId=project["id"], title="Another", message=f"finishes @{other}",
            modelSelection={"instanceId": "standin", "model": "tiny"}, runtimeMode="full-access",
        )
        return until(lambda: self.noted("tools", folder=other), 20, "a second thread")[-1]["code"] == 0

    def secret(self):
        return json.loads((self.data / "sign-in.json").read_text())["token"]

    def write(self, text):
        (thread,) = self.threads()
        self.second.call("t3_thread_send", threadId=thread["threadId"], message=text)

    # What the cases do to the runner and to T3 Code.

    def sign_out(self):
        (self.data / "sign-in.json").unlink()

    def change(self, what):
        field = {"who": "email", "pays": "type", "to": "workspaceId"}[what]
        self.signed_in[field] = "apiKey" if what == "pays" else "another"
        self.write_provider()

    def hold(self):
        (self.folder / "hold").touch()

    def release(self):
        (self.folder / "hold").unlink()
        held = self.folder / "held"
        if held.exists():
            params = json.loads(held.read_text())
            self.second.call(params["name"], **params["arguments"])

    def cut(self):
        (self.folder / "away").touch()

    def mend(self):
        (self.folder / "away").unlink()

    def restart_product(self):
        self.settle()  # Otherwise nothing runs yet that it could cut off.
        self.second.end()
        self.second.start()
        time.sleep(2)  # It goes on with what it cut off within a second.

    def relent(self):
        (self.folder / "relent").touch()
        until(lambda: not self.running(), 10, "the end of the helpers")

    def freeze(self):
        (self.folder / "freeze").touch()

    def is_frozen(self):
        return (self.folder / "frozen").exists()

    def thaw(self):
        (self.folder / "frozen").unlink()

    def die_after(self, moments):
        (self.folder / "fuse").write_text(str(moments))
