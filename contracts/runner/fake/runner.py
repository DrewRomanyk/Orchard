"""A runner for the fake product. It shows the smallest plugin that keeps the contract.

All it knows about a run is in one file of notes, so it can die at any moment. What it is about to
do, it writes down first. One process at a time reads the notes, decides, writes and acts.
"""
import fcntl
import json
import os
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from product import Away, Product

# How long a call waits for another one of the same run, in seconds.
PATIENCE = 0.3
SIGNED_OUT = "Nobody is signed in."
CAN = {
    "ownTools": "yes", "cleanSetup": "yes", "ownerSetup": "no", "sandbox": "unknown",
    "model": "yes", "effort": "no", "seesSent": "yes", "confirmStop": "yes",
    "goesOn": "yes",
}


class Busy(Exception):
    pass


class Unfit(Exception):
    """These notes say nothing about this run, so nothing may be done because of them."""


class Runner:
    def __init__(self, product):
        self.product = product
        self.data = Path(os.environ["ORCHARD_PLUGIN_DATA"])

    def is_signed_in(self):
        """The sign-in lasts longer than a run, so it is in the folder that Orchard keeps for it."""
        return (self.data / "sign-in").exists()

    def reply(self, ask):
        call = ask["call"]
        if call == "describe":
            return self.describe(ask)
        if call == "models":
            return self.models(ask)  # It is about no run, so there are no notes to own.
        try:
            if call == "look":
                return self.wait_for_news(ask)
            with self.alone(ask):
                return getattr(self, call)(ask)
        except Unfit as why:
            if call in ("prepare", "go"):
                return {"is": "refused", "why": str(why)}
            return self.unsure(call, "other", str(why))
        except Busy:
            return self.unsure(call, "other", "Another call for this run is still at work.")
        except Away:
            return self.unsure(call, "unreachable", "The product does not answer.")

    def unsure(self, call, because, why):
        if call == "stop":
            return {"left": "unknown", "because": because, "why": why}
        return {"is": "unseen" if call == "look" else "unknown", "why": why}

    def wait_for_news(self, ask):
        """It holds the run only while it looks, so a stop gets past it."""
        end, first = time.monotonic() + ask["wait"] / 1000, None
        while True:
            with self.alone(ask):
                now = self.look(ask)
            first = first or now
            if now != first or now["is"] != "seen" or now["lines"] or time.monotonic() >= end:
                return now
            self.product.waits.touch()
            self.pause()

    def pause(self):
        """Between two looks. A test can make it longer."""
        time.sleep(0.02)

    @contextmanager
    def alone(self, ask):
        """The system frees the lock when its process ends, and no sooner."""
        end = time.monotonic() + PATIENCE
        with (Path(ask["files"]) / "lock").open("a") as file:
            while True:
                try:
                    fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() > end:
                        raise Busy from None
                    time.sleep(0.01)
            yield

    def notes(self, ask):
        file = Path(ask["files"]) / "notes.json"
        if not file.exists():
            raise Unfit("There are no notes about this run.")
        try:
            notes = json.loads(file.read_text())
            whose = notes["run"], notes["product"]
        except (ValueError, KeyError, TypeError):
            raise Unfit("The notes about this run cannot be read.") from None
        if whose != (ask["run"], self.product.read()["id"]):
            raise Unfit("These notes belong to another run or another product.")
        return notes

    def note(self, ask, notes):
        """It is on the disk before the next step, also if the power fails."""
        file = Path(ask["files"]) / "notes.json"
        self.product.edge()
        with file.with_suffix(".new").open("w") as new:
            json.dump({**notes, "run": ask["run"], "product": self.product.read()["id"]}, new)
            new.flush()
            os.fsync(new.fileno())
        file.with_suffix(".new").replace(file)
        folder = os.open(file.parent, os.O_RDONLY)
        os.fsync(folder)
        os.close(folder)
        self.product.edge()

    def describe(self, _):
        now = self.product.read()
        ready = {"is": "yes"} if self.is_signed_in() else {"is": "no", "why": SIGNED_OUT}
        account = {
            # Whoever signs in, pays or gets the data is part of the ID, so a change is a new one.
            "id": f"script-{now['who']}-{now['pays']}-{now['to']}", "name": "Script",
            "version": None, "pays": now["pays"], "reach": "orchard_only",
            "about": f"It is a script. What it reads goes {now['to']}.", "ready": ready,
            "can": CAN, "calls": ["hint", "decide", "answer", "models"],
        }
        return {"format": 1, "name": "Fake", "version": "1", "accounts": [account]}

    def models(self, ask):
        (account,) = self.describe(None)["accounts"]
        why = None if self.is_signed_in() else SIGNED_OUT
        if ask["account"] != account["id"]:
            why = "There is no such account."
        if why:
            return {"is": "unknown", "why": why}
        # CAN says that it takes no effort. It takes any name, so it cannot say that these are all.
        names = {"script-large": "Large script", "script-small": None}
        models = [{"name": name, "title": title, "efforts": []} for name, title in names.items()]
        return {"is": "models", "models": models, "all": False}

    def why_not(self, ask):
        (account,) = self.describe(None)["accounts"]
        if not self.is_signed_in():
            return SIGNED_OUT
        for field in ("pays", "reach"):
            if ask[field] != account[field]:
                return f"{field} is not what the owner confirmed."
        wanted = {
            "cleanSetup": ask["setup"] == "clean", "ownerSetup": ask["setup"] == "owner",
            "sandbox": ask["sandbox"], "model": ask["model"], "effort": ask["effort"],
        }
        for ability, is_wanted in wanted.items():
            if is_wanted and CAN[ability] != "yes":
                return f"This runner cannot promise {ability}."
        return None if ask["account"] == account["id"] else "There is no such account."

    def prepare(self, ask):
        known = (Path(ask["files"]) / "notes.json").exists()
        why, notes = self.why_not(ask), self.notes(ask) if known else None
        if notes and notes["demands"] != ask:
            why = "This run was prepared for something else."
        if notes and notes["closed"]:
            why = "This run is closed."
        if why:
            return {"is": "refused", "why": why}
        if not notes:
            session = self.product.open()
            self.note(ask, {
                "demands": ask, "session": session, "went": False, "seen": [],
                # Asked to close, so it never starts again. And closed, as the product confirmed.
                "closed": False, "shut": False,
            })
        return {"is": "prepared"}

    def go(self, ask):
        notes = self.notes(ask)
        if notes["went"] or notes["closed"]:
            return {"is": "refused", "why": "It cannot start, or not again."}
        demands = notes["demands"]
        if why := self.why_not(demands):
            return {"is": "refused", "why": why}
        self.note(ask, {**notes, "went": True})
        self.start(notes["session"], demands)
        return {"is": "started"}

    def start(self, session, demands):
        self.product.start(session, demands["message"], demands["place"]["tools"])

    def look(self, ask):
        notes = self.notes(ask)
        agent = self.product.get(notes["session"])["agent"]
        if not notes["shut"] and (notes["closed"] or agent and agent["end"]):
            notes = self.shut(ask, notes)
            agent = self.product.get(notes["session"])["agent"]
        if agent:
            return self.picture(ask, notes, agent)
        if notes["shut"]:
            return self.seen({"is": "over", "turn": None, "end": {"is": "interrupted"}}, last=True)
        if notes["went"]:
            return {"is": "unseen", "why": "The start can still be on its way."}
        return self.seen({"is": "prepared"})

    def shut(self, ask, notes):
        """Before it says over or nothing, because until then its product could still go on."""
        self.note(ask, {**notes, "closed": True})
        self.product.close(notes["session"])
        notes = {**notes, "closed": True, "shut": True}
        self.note(ask, notes)
        return notes

    def picture(self, ask, notes, agent):
        after, count = ask["after"], agent["count"]
        known = after is None or after.isdigit() and int(after) <= count
        place = int(after or 0) if known else 0
        if after and known:
            self.product.stored(notes["session"], place)
        lines = [line for line in agent["lines"] if line["n"] > place]
        missing = "nothing" if known and len(lines) == count - place else "lines"
        state = {"is": "working", "turn": agent["turn"]}
        if agent["wishes"]:
            state.update({"is": "waiting", "on": self.wishes(agent)})
        elif agent["end"]:
            state.update({"is": "over", "end": agent["end"]})
        return self.seen(
            state, lines, str(count), "sent" if agent["lost"] else missing, bool(agent["end"]),
            self.is_steered(agent),
        )

    def is_steered(self, agent):
        """The product knows each message of a person, so no is no guess here."""
        return agent["people"] > 0

    def wishes(self, agent):
        """The product says which kind each one is. If it did not, all would be permissions."""
        return [
            {"id": f"{agent['turn']}-{wish['number']}"}
            | {name: wish[name] for name in wish if name != "number"}
            for wish in agent["wishes"]
        ]

    def seen(self, state, lines=(), next_="0", missing="nothing", last=False, steered=None):
        facts = dict.fromkeys(("model", "effort", "tokens", "context", "agents", "commands"))
        facts["steered"] = steered
        lines = [
            {"kind": line.get("kind", "said"), "text": line["text"], "sent": line["sent"]}
            for line in lines
        ]
        return {
            "is": "seen", "thread": None, "state": state, "facts": facts,
            "lines": lines, "missing": missing, "next": next_, "last": last,
        }

    def stop(self, ask):
        notes = self.shut(ask, self.notes(ask))
        session = notes["session"]
        # Written down before anything ends, because afterwards nothing leads to it.
        seen = sorted({*notes["seen"], *self.product.programs(session)})
        self.note(ask, {**notes, "seen": seen})
        for program in seen:
            self.product.kill(session, program)
        left = [one for one in seen if self.product.is_alive(session, one)]
        if left:
            return {"left": "something", "why": f"Still running: {', '.join(left)}."}
        return {"left": "nothing"}

    def hint(self, ask):
        return self.told(self.product.hint(self.notes(ask)["session"], ask["turn"]))

    def decide(self, ask):
        return self.settle(ask, "permission", self.product.decide, ask["allow"])

    def answer(self, ask):
        return self.settle(ask, "question", self.product.answer, ask["answer"])

    def settle(self, ask, kind, act, how):
        """Only exactly the one that was shown. The product looks again when it takes it."""
        session = self.notes(ask)["session"]
        agent = self.product.get(session)["agent"]
        for wish in self.wishes(agent) if agent and agent["turn"] == ask["turn"] else ():
            if (wish["id"], wish["for"], wish["text"]) == (ask[kind], kind, ask["text"]):
                return self.told(act(session, int(wish["id"].rsplit("-", 1)[-1]), wish["text"], how))
        return self.told(False)

    def told(self, taken):
        return {"is": "taken" if taken else "outdated"}


def serve(runner):
    """One process for each call, so nothing stays in its head."""
    ask = json.loads(sys.stdin.readline())
    print(json.dumps({"call": ask["call"], **runner.reply(ask)}), flush=True)


if __name__ == "__main__":
    # The cases name the folder of the product. A plugin gets it as its manifest says.
    folder = sys.argv[1] if sys.argv[1:] else os.environ["FAKE_PRODUCT"]
    serve(Runner(Product(folder, mortal=True)))
