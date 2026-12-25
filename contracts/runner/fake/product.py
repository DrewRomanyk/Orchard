"""The product behind the fake runner: sessions, agents and their programs, all in one file.

It is the only witness of what really happened. The cases ask it, and never the runner. It can be
out of reach, deliver a start late, start again and go on by itself, and end the runner's own
process before or after any effect, or let it stand still there.
"""
import json
import os
import time
import uuid
from pathlib import Path

# So many ordinary lines, and lines about something that was sent, does it keep.
KEPT, KEPT_SENT = 5, 10
READ = {"for": "permission", "text": "Run: cargo fetch"}
PUBLISH = {"for": "permission", "text": "Run: cargo publish"}
WHICH = {
    "for": "question", "text": "Which one?", "options": ["The left one", "The right one"],
    "free": False,
}
# What each agent waits for at once, and what it wants one by one after that.
WANTS = {
    "asks": ([READ], [PUBLISH]), "asks_both": ([READ, PUBLISH], [PUBLISH]), "wonders": ([WHICH], []),
}

# What each agent says and does before it ends or waits. `sent` marks something it sent out.
SAID = {
    "talks": [("sent: a search", True)] + [(f"Line {n}", False) for n in range(1, 13)],
    "floods": [(f"sent: search {n}", True) for n in range(1, 13)],
}
ENDS = {
    "finishes": {"is": "completed"},
    "talks": {"is": "completed"},
    "leaves": {"is": "completed"},
    "crashes": {"is": "failed", "because": "unknown", "detail": "It ended with code 1."},
    "limited": {
        "is": "failed", "because": "usage_limit", "detail": "Limit reached.", "resets": None,
    },
}


class Away(Exception):
    pass


class Product:
    def __init__(self, folder, mortal=False):
        self.file, self.fuse = Path(folder) / "product.json", Path(folder) / "fuse"
        self.freeze, self.frozen = Path(folder) / "freeze", Path(folder) / "frozen"
        # A runner says here that it begins to wait. Only the cases look at it.
        self.waits = Path(folder) / "waits"
        self.mortal = mortal
        if not self.file.exists():
            self.write({
                "id": uuid.uuid4().hex, "who": "somebody", "pays": "nobody", "to": "nowhere",
                "sessions": {}, "queue": [], "hold": False, "away": False,
                "starts": 0, "hints": 0, "allowed": [], "answers": [], "shared": None,
            })

    def read(self):
        return json.loads(self.file.read_text())

    def write(self, all_):
        new = self.file.with_suffix(".new")
        new.write_text(json.dumps(all_))
        new.replace(self.file)

    def edge(self):
        """One moment at which the runner can die or stand still. The fuse counts them down."""
        if self.mortal and self.freeze.exists():
            self.freeze.replace(self.frozen)
            while self.frozen.exists():
                time.sleep(0.01)
        if self.mortal and self.fuse.exists():
            left = int(self.fuse.read_text()) - 1
            self.fuse.write_text(str(left))
            if left == 0:
                self.fuse.unlink()
                os._exit(9)

    def change(self, act):
        self.edge()
        all_ = self.read()
        if self.mortal and all_["away"]:
            raise Away
        told = act(all_)
        self.write(all_)
        self.edge()
        return told

    def get(self, session):
        all_ = self.read()
        if self.mortal and all_["away"]:
            raise Away
        return all_["sessions"][session]

    # What a runner can ask for.

    def open(self):
        def act(all_):
            name = f"session-{len(all_['sessions']) + 1}"
            all_["sessions"][name] = {"tools": None, "closed": False, "agent": None}
            return name
        return self.change(act)

    def start(self, session, message, tools):
        def act(all_):
            if all_["sessions"][session]["closed"]:
                return
            all_["queue"].append([session, message, tools])
            if not all_["hold"]:
                self.deliver(all_)
        self.change(act)

    def close(self, session):
        """No start of this session comes through from here on, also none that is on its way."""
        def act(all_):
            all_["sessions"][session]["closed"] = True
            all_["queue"] = [start for start in all_["queue"] if start[0] != session]
        self.change(act)

    def programs(self, session):
        """A program that got away is found only while the agent that started it runs."""
        programs = self.get(session)["agent"] and self.get(session)["agent"]["programs"] or {}
        own = programs.get("agent", {}).get("alive")
        return [n for n, one in programs.items() if one["alive"] and (own or n == "agent")]

    def is_alive(self, session, program):
        return self.get(session)["agent"]["programs"][program]["alive"]

    def kill(self, session, program):
        def act(all_):
            agent = all_["sessions"][session]["agent"]
            one = agent["programs"][program]
            one["alive"] = one["stubborn"]
            if program == "agent" and agent["end"] is None:
                agent.update(end={"is": "interrupted"}, wishes=[])
        self.change(act)

    def stored(self, session, place):
        def act(all_):
            agent = all_["sessions"][session]["agent"]
            for line in agent["lines"]:
                line["stored"] = line["stored"] or line["n"] <= place
        self.change(act)

    def hint(self, session, turn):
        def act(all_):
            agent = all_["sessions"][session]["agent"]
            if not agent or agent["end"] or agent["wishes"] or agent["turn"] != turn:
                return False
            all_["hints"] += 1
            return True
        return self.change(act)

    def say(self, session):
        """An ordinary message, as products have it: it answers a question or starts a turn."""
        def act(all_):
            agent = all_["sessions"][session]["agent"]
            all_["hints"] += 1
            agent.update(end=None, wishes=[], turn="turn-2")
            agent["programs"]["agent"]["alive"] = True
        self.change(act)

    def write_as_person(self, text):
        """Somebody writes to the only agent in the product itself, past the runner."""
        def act(all_):
            (agent,) = [one["agent"] for one in all_["sessions"].values() if one["agent"]]
            agent["people"] += 1
            agent["count"] += 1
            line = {"n": agent["count"], "text": f"Somebody wrote: {text}", "sent": False}
            agent["lines"].append({**line, "stored": False})
        self.change(act)

    def decide(self, session, number, text, allow):
        def act(all_):
            taken = self.settle(all_["sessions"][session]["agent"], "permission", number, text)
            if taken and allow:
                all_["allowed"].append(text)
            return bool(taken)
        return self.change(act)

    def answer(self, session, number, text, answer):
        def act(all_):
            taken = self.settle(
                all_["sessions"][session]["agent"], "question", number, text, answer,
            )
            if taken:
                all_["answers"].append([text, answer])
            return bool(taken)
        return self.change(act)

    def settle(self, agent, kind, number, text, answer=None):
        """Looks and takes in one step, so only exactly this open one can be settled, and once."""
        for wish in agent["wishes"] if agent else []:
            if (wish["for"], wish["number"], wish["text"]) == (kind, number, text):
                if answer not in wish.get("options", [None]):
                    return None
                agent["wishes"].remove(wish)
                if agent["then"]:
                    agent["asked"] += 1
                    agent["wishes"].append({"number": agent["asked"], **agent["then"].pop(0)})
                elif not agent["wishes"]:
                    agent["end"] = {"is": "completed"}
                    agent["programs"]["agent"]["alive"] = False
                return wish
        return None

    # What happens by itself.

    def deliver(self, all_):
        for session, message, tools in all_["queue"]:
            all_["starts"] += 1
            all_["sessions"][session].update(tools=tools, agent=self.agent(message))
        all_["queue"] = []

    def restart(self):
        """It goes on with every session that is still open, if something cut its agent off."""
        def act(all_):
            for session in all_["sessions"].values():
                agent = session["agent"]
                if not agent:
                    continue
                cut_off = agent["programs"]["agent"]["alive"] or agent["wishes"]
                limited = (agent["end"] or {}).get("because") == "usage_limit"
                goes_on = not session["closed"] and (cut_off or limited)
                agent["programs"]["agent"]["alive"] = goes_on
                if goes_on:
                    agent["count"] += 1
                    line = {"n": agent["count"], "text": "It was cut off and goes on.", "sent": False}
                    agent["lines"].append({**line, "kind": "problem", "stored": False})
                    agent.update(end=None, wishes=[], then=[])
                elif cut_off:
                    agent.update(end=agent["end"] or {"is": "interrupted"}, wishes=[])
        self.change(act)

    def agent(self, script):
        lines = [
            {"n": n, "text": text, "sent": sent, "stored": False}
            for n, (text, sent) in enumerate(SAID.get(script, [("Ready.", False)]), 1)
        ]
        end = ENDS.get(script)
        lost = sum(line["sent"] for line in lines) > KEPT_SENT
        if lost:
            end = {"is": "failed", "because": "unknown", "detail": "Its log was full."}
        wishes, then = WANTS.get(script, ([], []))
        programs = {"agent": {"alive": end is None, "stubborn": False}}
        if script in ("leaves", "detaches"):
            programs["agent"]["alive"] = True
            programs["helper"] = {"alive": True, "stubborn": script == "leaves"}
        return {
            "turn": "turn-1", "end": end, "programs": programs, "lost": lost,
            "wishes": [{"number": n, **wish} for n, wish in enumerate(wishes, 1)],
            "then": then, "asked": len(wishes), "count": len(lines), "people": 0,
            "lines": [
                line for line in lines
                if line["sent"] and not lost or line["n"] > len(lines) - KEPT
            ],
        }
