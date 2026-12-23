"""A runner for the fake product. It shows the smallest plugin that keeps the contract.

All it knows about a run is in one file of notes, so it can die at any moment. What it is about to
do, it writes down first.
"""
import json
import sys
from pathlib import Path

from product import Away, Product

CAN = {
    "ownTools": "yes", "cleanSetup": "yes", "ownerSetup": "no", "sandbox": "unknown",
    "model": "yes", "effort": "no", "seesSent": "yes", "confirmStop": "yes",
}


class Runner:
    def __init__(self, product):
        self.product = product

    def notes(self, ask):
        file = Path(ask["files"]) / "notes.json"
        return json.loads(file.read_text()) if file.exists() else None

    def note(self, ask, notes):
        file = Path(ask["files"]) / "notes.json"
        self.product.edge()
        file.with_suffix(".new").write_text(json.dumps(notes))
        file.with_suffix(".new").replace(file)
        self.product.edge()

    def describe(self, _):
        account = {
            "id": "script", "name": "Script", "version": None,
            "pays": self.product.read()["pays"], "reach": "orchard_only",
            "about": "It is a script and sends nothing.", "ready": {"is": "yes"},
            "can": CAN, "calls": ["hint", "decide"],
        }
        return {"format": 1, "name": "Fake", "version": "1", "accounts": [account]}

    def why_not(self, ask):
        (account,) = self.describe(None)["accounts"]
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
        why, notes = self.why_not(ask), self.notes(ask)
        if notes and notes["demands"] != ask:
            why = "This run was prepared for something else."
        if why:
            return {"is": "refused", "why": why}
        if not notes:
            session = self.product.open()
            self.note(ask, {
                "demands": ask, "session": session, "went": False, "closed": False, "seen": [],
            })
        return {"is": "prepared"}

    def go(self, ask):
        notes = self.notes(ask)
        if not notes or notes["went"] or notes["closed"]:
            return {"is": "refused", "why": "It cannot start, or not again."}
        demands = notes["demands"]
        if why := self.why_not(demands):
            return {"is": "refused", "why": why}
        self.note(ask, {**notes, "went": True})
        try:
            self.start(notes["session"], demands)
        except Away:
            return {"is": "unknown", "why": "The product does not answer."}
        return {"is": "started"}

    def start(self, session, demands):
        self.product.start(session, demands["message"], demands["place"]["tools"])

    def look(self, ask):
        notes = self.notes(ask)
        if not notes:
            return {"is": "unseen", "why": "There are no notes about this run."}
        try:
            agent = self.product.get(notes["session"])["agent"]
            if agent:
                return self.picture(ask, notes, agent)
        except Away:
            return {"is": "unseen", "why": "The product does not answer."}
        if notes["closed"]:
            return self.seen({"is": "over", "turn": None, "end": {"is": "interrupted"}}, last=True)
        if notes["went"]:
            return {"is": "unseen", "why": "The start can still be on its way."}
        return self.seen({"is": "prepared"})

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
        )

    def wishes(self, agent):
        return [
            {"id": f"{agent['turn']}-{wish['number']}", "for": wish["for"], "text": wish["text"]}
            for wish in agent["wishes"]
        ]

    def seen(self, state, lines=(), next_="0", missing="nothing", last=False):
        facts = dict.fromkeys(("model", "effort", "tokens", "context", "agents", "commands"))
        lines = [
            {"kind": "said", "text": line["text"], "sent": line["sent"]} for line in lines
        ]
        return {
            "is": "seen", "thread": None, "state": state, "facts": facts,
            "lines": lines, "missing": missing, "next": next_, "last": last,
        }

    def stop(self, ask):
        notes = self.notes(ask)
        if not notes:
            return self.unsure("other", "There are no notes about this run.")
        session = notes["session"]
        self.note(ask, {**notes, "closed": True})
        try:
            self.product.close(session)
            # Written down before anything ends, because afterwards nothing leads to it.
            seen = sorted({*notes["seen"], *self.product.programs(session)})
            self.note(ask, {**notes, "closed": True, "seen": seen})
            for program in seen:
                self.product.kill(session, program)
            left = [one for one in seen if self.product.is_alive(session, one)]
        except Away:
            return self.unsure("unreachable", "The product does not answer.")
        if left:
            return {"left": "something", "why": f"Still running: {', '.join(left)}."}
        return {"left": "nothing"}

    def unsure(self, because, why):
        return {"left": "unknown", "because": because, "why": why}

    def hint(self, ask):
        try:
            taken = self.product.hint(self.notes(ask)["session"], ask["turn"])
        except Away:
            return {"is": "unknown", "why": "The product does not answer."}
        return {"is": "taken" if taken else "outdated"}

    def decide(self, ask):
        session = self.notes(ask)["session"]
        wish = {"id": ask["permission"], "for": "permission", "text": ask["text"]}
        try:
            agent = self.product.get(session)["agent"]
            taken = ask["turn"] == agent["turn"] and wish in self.wishes(agent)
            number = int(ask["permission"].rsplit("-", 1)[-1]) if taken else 0
            taken = taken and self.product.decide(session, number, ask["allow"])
        except Away:
            return {"is": "unknown", "why": "The product does not answer."}
        return {"is": "taken" if taken else "outdated"}


def serve(runner):
    for line in sys.stdin:
        ask = json.loads(line)
        answer = getattr(runner, ask["call"])(ask)
        print(json.dumps({"call": ask["call"], **answer}), flush=True)


if __name__ == "__main__":
    serve(Runner(Product(sys.argv[1], mortal=True)))
