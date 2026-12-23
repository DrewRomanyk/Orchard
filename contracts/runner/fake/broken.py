"""Runners that each break one rule, to show that a case notices: `broken.py NAME FOLDER`."""
import sys
import time
from pathlib import Path

from product import Product
from runner import Runner, serve


class Accepts(Runner):
    def why_not(self, ask):
        return None


class Rechecks_nothing(Runner):
    def go(self, ask):
        self.why_not = lambda _: None
        return super().go(ask)


class Eager(Runner):
    def prepare(self, ask):
        told = super().prepare(ask)
        self.start(self.notes(ask)["session"], ask) if told["is"] == "prepared" else None
        return told


class Starts_twice(Runner):
    def go(self, ask):
        self.start(self.notes(ask)["session"], self.notes(ask)["demands"])
        return {"is": "started"}


class Prepares_anew(Runner):
    def notes(self, ask):
        return None if ask["call"] == "prepare" else super().notes(ask)


class Notes_too_late(Runner):
    def go(self, ask):
        notes = self.notes(ask)
        if notes["went"] or notes["closed"]:
            return {"is": "refused", "why": "Not again."}
        self.start(notes["session"], notes["demands"])
        self.note(ask, {**notes, "went": True})
        return {"is": "started"}

    def look(self, ask):
        told = super().look(ask)
        return self.seen({"is": "prepared"}) if not self.notes(ask)["went"] else told


class Stops_only_now(Runner):
    """Nothing runs at this moment, so it says nothing is left."""
    def stop(self, ask):
        self.product.close = lambda _: None
        return super().stop(ask)


class Forgets_what_got_away(Runner):
    def note(self, ask, notes):
        super().note(ask, {**notes, "seen": []})


class Always_done(Runner):
    def stop(self, ask):
        super().stop(ask)
        return {"left": "nothing"}


class Hides_gaps(Runner):
    def seen(self, *args, **more):
        return {**super().seen(*args, **more), "missing": "nothing"}


class Drops_what_was_sent(Runner):
    def seen(self, *args, **more):
        told = super().seen(*args, **more)
        return {**told, "lines": [line for line in told["lines"] if not line["sent"]]}


class Idle_is_over(Runner):
    def picture(self, ask, notes, agent):
        end = agent["end"] or agent["wishes"] and {"is": "completed"}
        return super().picture(ask, notes, {**agent, "wishes": [], "end": end})


class Away_is_over(Runner):
    def look(self, ask):
        told = super().look(ask)
        over = {"is": "over", "turn": None, "end": {"is": "unknown"}}
        return self.seen(over, last=True) if told["is"] == "unseen" else told


class Just_says_it(Runner):
    def hint(self, ask):
        self.product.say(self.notes(ask)["session"])
        return {"is": "taken"}


class Takes_any_yes(Runner):
    def wishes(self, agent):
        return [{**wish, "id": "7"} for wish in super().wishes(agent)]

    def decide(self, ask):
        session = self.notes(ask)["session"]
        for wish in self.product.get(session)["agent"]["wishes"]:
            self.product.decide(session, wish["number"], ask["allow"])
        return {"is": "taken"}


class Zero_is_unknown(Runner):
    def seen(self, *args, **more):
        told = super().seen(*args, **more)
        return {**told, "facts": {**told["facts"], "tokens": 0, "commands": 0}}


class Shows_the_token(Runner):
    def prepare(self, ask):
        token = Path(ask["place"]["tools"]["args"][-1]).read_text()
        (Path(ask["files"]) / "log").write_text(f"The agent gets {token}")
        return super().prepare(ask)


class Shares_the_tools(Runner):
    def start(self, session, demands):
        super().start(session, demands)
        self.product.change(lambda all_: all_.update(shared=demands["place"]["tools"]))


class Hangs(Runner):
    def look(self, ask):
        time.sleep(60)


class Says_all_the_right_words(Runner):
    """From the review: two agents, one of them stopped, no lines and a hint that went nowhere."""
    def start(self, session, demands):
        super().start(session, demands)
        super().start(self.product.open(), demands)

    def seen(self, state, lines=(), next_="0", missing="nothing", last=False):
        return super().seen(state, (), next_, "lines", last)

    def hint(self, ask):
        return {"is": "taken" if self.look({**ask, "after": None})["state"]["is"] == "working"
                else "outdated"}


BROKEN = {kind.__name__: kind for kind in Runner.__subclasses__()}

if __name__ == "__main__":
    serve(BROKEN[sys.argv[1]](Product(sys.argv[2], mortal=True)))
