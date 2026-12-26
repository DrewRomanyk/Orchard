"""Runners that each break one rule, to show that a case notices: `broken.py NAME FOLDER`."""
import atexit
import json
import os
import sys
import time
from contextlib import nullcontext
from pathlib import Path

from product import Product
from roomy import Roomy
from runner import CAN, Runner, Unfit, serve


class Accepts(Runner):
    def why_not(self, ask):
        return None


class Trusts_who_pays(Runner):
    def why_not(self, ask):
        (account,) = self.describe(None)["accounts"]
        return super().why_not({**ask, "pays": account["pays"], "reach": account["reach"]})


class Lists_what_it_refuses(Runner):
    def why_not(self, ask):
        return "There is no such model." if ask["model"] == "script-small" else super().why_not(ask)


class Lists_for_anybody(Runner):
    def models(self, ask):
        (account,) = self.describe(None)["accounts"]
        return super().models({**ask, "account": account["id"]})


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
    def prepare(self, ask):
        (Path(ask["files"]) / "notes.json").unlink(missing_ok=True)
        return super().prepare(ask)


class Prepares_what_is_closed(Runner):
    def prepare(self, ask):
        told = super().prepare(ask)
        return {"is": "prepared"} if "closed" in told.get("why", "") else told


class Holds_while_it_waits(Runner):
    """Until a stop gave up and not for a time, so it is caught on a slow computer as well."""
    def look(self, ask):
        end, gave_up = time.monotonic() + 60, Path(ask["files"]) / "gave-up"
        while ask["wait"] and not gave_up.exists() and time.monotonic() < end:
            self.product.waits.touch()
            time.sleep(0.01)
        return super().look(ask)

    def reply(self, ask):
        told = super().reply(ask)
        if ask["call"] == "stop":
            (Path(ask["files"]) / "gave-up").touch()
        return told


class Lets_calls_overlap(Runner):
    """From the second review: an older call goes on with what it read before a newer one."""
    def alone(self, ask):
        return nullcontext()


class Trusts_any_notes(Runner):
    def notes(self, ask):
        try:
            return super().notes(ask)
        except Unfit as why:
            if "another run" not in str(why):
                raise
            return json.loads((Path(ask["files"]) / "notes.json").read_text())


class No_notes_is_nothing(Runner):
    def stop(self, ask):
        try:
            return super().stop(ask)
        except Unfit:
            return {"left": "nothing"}


class Same_name_elsewhere(Runner):
    """Who is signed in, or where the data goes, changes behind an ID that stays."""
    def describe(self, ask):
        told = super().describe(ask)
        told["accounts"][0].update(id="script-somebody-nobody-nowhere", about="It is a script.")
        return told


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


class Always_detached(Runner):
    """From the second review: one excuse for every stop that did not work."""
    def reply(self, ask):
        told = super().reply(ask)
        if ask["call"] == "stop" and told["left"] != "nothing":
            return self.unsure("stop", "detached", "Something may have got away.")
        return told


class Hides_gaps(Runner):
    def seen(self, *args, **more):
        return {**super().seen(*args, **more), "missing": "nothing"}


class Drops_what_was_sent(Runner):
    def seen(self, *args, **more):
        told = super().seen(*args, **more)
        return {**told, "lines": [line for line in told["lines"] if not line["sent"]]}


class Forgets_before_it_was_stored(Runner):
    """From the second review: it also shows something else than what was sent."""
    def picture(self, ask, notes, agent):
        told = super().picture(ask, notes, agent)
        self.product.stored(notes["session"], int(told["next"]))
        for line in told["lines"]:
            line["text"] = "[outbound]" if line["sent"] else line["text"]
        return told


class Idle_is_over(Runner):
    def picture(self, ask, notes, agent):
        end = agent["end"] or agent["wishes"] and {"is": "completed"}
        return super().picture(ask, notes, {**agent, "wishes": [], "end": end})


class Away_is_over(Runner):
    def reply(self, ask):
        told = super().reply(ask)
        over = {"is": "over", "turn": None, "end": {"is": "unknown"}}
        return self.seen(over, last=True) if told.get("is") == "unseen" else told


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
            self.product.decide(session, wish["number"], wish["text"], ask["allow"])
        return {"is": "taken"}


class Allows_the_first(Runner):
    """From the second review: the yes for one of two goes to the other."""
    def decide(self, ask):
        session = self.notes(ask)["session"]
        wish = self.product.get(session)["agent"]["wishes"][0]
        return self.told(self.product.decide(session, wish["number"], wish["text"], ask["allow"]))


class Calls_it_a_question(Runner):
    def wishes(self, agent):
        ask = {"for": "question", "options": ["Yes", "No"], "free": False}
        return [{**wish, **ask} for wish in super().wishes(agent)]


class Answers_whatever_is_open(Runner):
    def answer(self, ask):
        session = self.notes(ask)["session"]
        for wish in self.product.get(session)["agent"]["wishes"]:
            self.product.answer(session, wish["number"], wish["text"], ask["answer"])
        return {"is": "taken"}


class Zero_is_unknown(Runner):
    def seen(self, *args, **more):
        told = super().seen(*args, **more)
        return {**told, "facts": {**told["facts"], "tokens": 0, "commands": 0}}


class Asked_is_answered(Runner):
    def seen(self, *args, **more):
        told = super().seen(*args, **more)
        return {**told, "facts": {**told["facts"], "asked": "default", "model": "default"}}


class Never_heard_of_people(Runner):
    def is_steered(self, agent):
        return False


class Takes_orchard_for_somebody(Runner):
    def is_steered(self, agent):
        return super().is_steered(agent) or bool(self.product.read()["answers"])


class Shows_the_token(Runner):
    def prepare(self, ask):
        token = Path(ask["place"]["tools"]["args"][-1]).read_text()
        (Path(ask["files"]) / "log").write_text(f"The agent gets {token}")
        return super().prepare(ask)


class Shows_its_sign_in(Runner):
    def describe(self, ask):
        told = super().describe(ask)
        if self.is_signed_in():
            told["accounts"][0]["about"] = f"Signed in as {(self.data / 'sign-in').read_text()}."
        return told


class Prints_its_sign_in(Runner):
    """Orchard shows the end of its standard error to the owner."""
    def reply(self, ask):
        if self.is_signed_in():
            print("Signed in with", (self.data / "sign-in").read_text(), file=sys.stderr)
        return super().reply(ask)


class Starts_without_a_sign_in(Runner):
    def is_signed_in(self):
        return True


class Shares_the_tools(Runner):
    def start(self, session, demands):
        super().start(session, demands)
        self.product.change(lambda all_: all_.update(shared=demands["place"]["tools"]))


class Hangs(Runner):
    def look(self, ask):
        time.sleep(60)


class Over_but_open(Runner):
    def shut(self, ask, notes):
        return notes


class Takes_its_notes_for_the_product(Runner):
    """From the third review: what it is about to do counts as done."""
    def shut(self, ask, notes):
        notes = {**notes, "closed": True, "shut": True}
        self.note(ask, notes)
        self.product.close(notes["session"])
        return notes


class Never_says_that_it_goes_on(Runner):
    def describe(self, ask):
        told = super().describe(ask)
        told["accounts"][0]["can"] = {**CAN, "goesOn": "no"}
        return told


class Goes_on_in_silence(Runner):
    def seen(self, state, lines=(), *args, **more):
        return super().seen(state, [one for one in lines if "kind" not in one], *args, **more)


class Has_said_it_before(Runner):
    """Its first line says that this can happen, and then nothing says when it did."""
    def picture(self, ask, notes, agent):
        told = super().picture(ask, notes, agent)
        lines = [line for line in told["lines"] if line["kind"] != "problem"]
        always = {"kind": "problem", "text": "It can go on by itself.", "sent": False}
        return {**told, "lines": [always, *lines] if ask["after"] is None else lines}


class Helps_it_go_on(Runner):
    """Its product goes on by itself, and so there are two."""
    def picture(self, ask, notes, agent):
        if any("kind" in line for line in agent["lines"]):
            self.start(self.product.open(), notes["demands"])
        return super().picture(ask, notes, agent)


class Thinks_it_was_stopped(Runner):
    def stop(self, ask):
        return {"left": "nothing"} if self.notes(ask)["closed"] else super().stop(ask)


class Keeps_its_notes_in_its_head(Runner):
    def note(self, ask, notes):
        self.kept = notes

    def notes(self, ask):
        try:
            return self.kept
        except AttributeError:
            raise Unfit("It never heard of this run.") from None


class Says_more_than_its_answer(Runner):
    def reply(self, ask):
        print("There is an update.")
        return super().reply(ask)


class Fails_after_its_answer(Runner):
    def reply(self, ask):
        atexit.register(os._exit, 1)
        return super().reply(ask)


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


class Room_with_the_home_folder(Roomy):
    def needed(self):
        return {**super().needed(), "readable": [str(self.product.file.parent / "computer/owner")]}


class Room_around_the_home_folder(Roomy):
    def needed(self):
        return {**super().needed(), "readable": [str(self.product.file.parent / "computer")]}


class Room_with_its_own_sign_in(Roomy):
    """The folder that Orchard gave it is one of Orchard's private ones."""
    def needed(self):
        return {**super().needed(), "readable": [str(self.data)]}


class Room_with_another_plugin(Roomy):
    def needed(self):
        return {**super().needed(), "readable": [str(self.product.file.parent / "other-plugin")]}


class Room_with_a_service(Roomy):
    def needed(self):
        return {**super().needed(), "readable": ["/dev"]}


class Room_through_a_link(Roomy):
    def needed(self):
        link = self.product.file.parent / "computer/owner/link"
        if not link.is_symlink():
            link.symlink_to("tool")
        return {**super().needed(), "readable": [str(link)]}


class Room_with_a_file_to_write(Roomy):
    """A program that renews a sign-in puts a new file there, and that fails for a single one."""
    def needed(self):
        told = super().needed()
        return {**told, "writable": told["readable"][1]}


class Room_with_one_more_server(Roomy):
    """Only after the owner confirmed it."""
    def needed(self):
        told, asked = super().needed(), self.data / "asked"
        if asked.exists():
            told["servers"].append("elsewhere.example.com:443")
        asked.touch()
        return told


class Refuses_what_it_takes(Roomy):
    """Its room says pinned, and then such a project can never start."""
    def why_not(self, ask):
        told = "What are these programs?" if "programs" in ask["place"] else None
        return told or super().why_not(ask)


class Goes_without_its_room(Roomy):
    """An Orchard that knows no rooms would start this one in the open."""
    def is_ready(self, ask):
        return True


class Does_not_wait_for_its_room(Roomy):
    def wait_for_the_room(self, ask):
        pass


KINDS = [*Runner.__subclasses__(), *Roomy.__subclasses__()]
BROKEN = {kind.__name__: kind for kind in KINDS if kind is not Roomy}

if __name__ == "__main__":
    serve(BROKEN[sys.argv[1]](Product(sys.argv[2], mortal=True)))
