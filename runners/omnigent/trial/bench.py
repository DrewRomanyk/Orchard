"""The bench of the Omnigent plugin. Omnigent is made up, so what really happened is what it noted.

ORCHARD_RUNNER_BENCH=runners/omnigent/trial/bench.py \
  mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
"""
import json
import os
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fake import Computer, Server  # noqa: E402
from runner_cases import Bench as Base  # noqa: E402


class Bench(Computer, Base):
    # Not here: "leaves", because no program outlives its room. "floods", because the plugin never
    # says that something was sent. "wonders", because it cannot tell a question from a permission.
    agents = {name: name for name in ("works", "finishes", "crashes", "limited", "detaches", "talks", "asks")}
    lives_in_a_room = True
    patience = 10
    at_once = 8

    def __init__(self, folder):
        if sys.platform != "linux" or not os.path.exists("/usr/bin/tmux"):
            raise unittest.SkipTest("NOT TRIED: this plugin needs Linux and /usr/bin/tmux")
        Base.__init__(self, folder)
        self.furnish(folder, Server())
        self.rooms = {}
        (folder / "other-plugin").mkdir()
        (account,) = json.loads(self.run_it("command", '{"call": "describe"}\n').stdout)["accounts"]
        self.account = account["id"]

    def command(self):
        # A start without its room is refused after a second here, and an end comes sooner. The plugin's own tests
        # wait as long as Orchard does.
        (node, *more), env = self.start("command", "--ready-within", "1000", "--settles-within", "200")
        variables = [f"{name}={value}" for name, value in env.items()]
        return ["/usr/bin/env", "-i", *variables, node, "--import", str(HERE / "edge.mjs"), *more]

    def write(self, text):
        (session,) = self.server.sessions.values()
        self.server.says(session, "user", text)

    def home(self):
        return self.owner

    def other_plugins(self):
        return [self.folder / "other-plugin"]

    def open_room(self, files):
        # A run gets one room.
        if files not in self.rooms and (files / "home/host").exists():
            self.rooms[files] = (files / "home/host").read_text()
            self.server.hosts.add(self.rooms[files])

    def close_room(self, files):
        self.server.leave(self.rooms.get(files))

    def starts(self):
        return self.server.starts

    def running(self):
        return self.server.running()

    def sent(self):
        return []

    confirmed = sent

    def agent_has_tools(self):
        """The settings of Codex in its room name them."""
        (file,) = self.folder.parent.glob("private/notes/home/.codex/config.toml")
        return "[mcp_servers.orchard]" in file.read_text()

    def another_session_has_tools(self):
        """Nothing outside the room names them. One that somebody opens in the same room finds them,
        and there Orchard itself takes only the first. `journeys/run-in-a-room.rs` tries that."""
        own = [file for place in (self.owner, self.data) for file in place.rglob("*") if file.is_file()]
        return any("mcp_servers" in file.read_text() for file in own)

    def secret(self):
        return self.server.refresh

    def sign_out(self):
        (self.data / "sign-in.json").unlink()

    def change(self, what):
        if what == "who":
            self.sign_in_to_codex(user="user-2")
        elif what == "pays":
            self.sign_in_to_codex(auth_mode="apikey", OPENAI_API_KEY="made-up")
        else:
            self.allow(server=self.server.address.replace("127.0.0.1", "localhost"))

    def hold(self):
        self.server.holds = True

    def release(self):
        self.server.holds = False
        for held in self.server.held:
            self.server.begin(*held)
        self.server.held = []

    def cut(self):
        self.server.is_away = True

    def mend(self):
        self.server.is_away = False

    def restart_product(self):
        """With a real one, the room came back to it by itself, and nothing in there ended or began."""
        self.server.restart()

    def freeze(self):
        (self.folder / "freeze").touch()

    def is_frozen(self):
        return (self.folder / "frozen").exists()

    def thaw(self):
        (self.folder / "frozen").unlink()

    def die_after(self, moments):
        (self.folder / "fuse").write_text(str(moments))
