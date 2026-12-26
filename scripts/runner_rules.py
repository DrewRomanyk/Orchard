"""What the JSON schemas of the runner contract cannot say: how a line is written, and how one
fits the others. crates/runner/src/contract has the same rules."""
import json
import os
import re
import stat
from pathlib import Path, PurePosixPath

from jsonschema import Draft202012Validator

CONTRACT = Path(__file__).resolve().parents[1] / "contracts/runner"
LONGEST_LINE = 16 * 1024 * 1024
# What one run may ask, in characters. Each wish counts some more. And how many accounts there are.
MOST_ASKED, EACH_ASKED, MOST_ACCOUNTS = 1_000_000, 100, 1_000


def schema(name):
    return Draft202012Validator(json.loads((CONTRACT / name).read_text(encoding="utf-8")))


REQUEST, ANSWER = schema("request.schema.json"), schema("answer.schema.json")
PATH = re.compile(REQUEST.schema["$defs"]["path"]["pattern"])


class Contradiction(AssertionError):
    pass


def ensure(true, why):
    if not true:
        raise Contradiction(why)


def refuse(what):
    raise Contradiction(f"{what} is not written as the contract says")


def read(line):
    """Reads what every language reads the same way: each key once, and only whole numbers."""
    def once(pairs):
        ensure(len(dict(pairs)) == len(pairs), "A key is there twice")
        return dict(pairs)

    ensure(len(line) <= LONGEST_LINE, "The line is too long")
    try:
        value = json.loads(
            line.decode(), object_pairs_hook=once, parse_float=refuse, parse_constant=refuse,
            parse_int=lambda text: refuse(text) if text == "-0" else int(text),
        )
        json.dumps(value, ensure_ascii=False).encode()  # Half a character is no text.
    except (ValueError, RecursionError) as error:
        raise Contradiction(f"Nobody can read this line: {error}") from None
    return value


def inside(path, folder):
    return PurePosixPath(folder) in PurePosixPath(path).parents


def check_place(request):
    place, files = request["place"], request["files"]
    private = place["private"]
    ensure(inside(files, private), "The notes belong into the private folder")
    paths = [arg for arg in place["tools"]["args"] if arg.startswith("/")]
    ensure(all(PATH.search(path) for path in paths), "An argument is a path in another form")
    tokens = [path for path in paths if path == private or inside(path, private)]
    ensure(len(tokens) == 1, "One argument has to name the token's file in the private folder")
    ensure(tokens[0] != private, "The token is a file of its own")
    apart = tokens[0] != files and not inside(tokens[0], files) and not inside(files, tokens[0])
    ensure(apart, "The token is no note")
    open_ = [place["folder"], place["scratch"], *place["readable"]]
    for number, path in enumerate(open_):
        others = [private, *open_[:number]]
        apart = all(path != o and not inside(path, o) and not inside(o, path) for o in others)
        ensure(apart, f"{path} overlaps with another folder")
    programs = place.get("programs")
    if not programs:
        return
    shown = programs["readable"]
    apart = not any(touches(one, other) for one in shown for other in [private, *open_])
    ensure(apart, "A program overlaps with another folder")
    known = all(any(touches(path, one) for one in shown) for path in programs["path"])
    ensure(known, "A folder for PATH shows no program")
    names = [one["name"] for one in programs["variables"]]
    ensure(len(names) == len(set(names)), "A variable has two values")


# The system as it runs. A service behind a socket there would work for the agent outside its room.
RUNNING = ("/proc", "/sys", "/dev", "/run", "/var/run")
# What every room has of its own, or from the system. Something else there would cover it.
OWN = ("/tmp", "/etc", "/etc/hosts", "/usr")


def touches(one, other):
    return one == other or inside(one, other) or inside(other, one)


def check_room(room, home, closed, confirmed=None):
    """What Orchard refuses to put into a room, by the names alone. closed are Orchard's own
    folders, also this runner's, and those of the other plugins."""
    for path in (room["program"], *room["readable"]):
        ensure(path != home and not inside(home, path), "It is the home folder, or that is in it")
        reaches = any(touches(path, one) for one in closed)
        ensure(not reaches, "It reaches into a folder of Orchard or of another plugin")
        ensure(not any(touches(path, one) for one in RUNNING), "It reaches into the running system")
        ensure(not any(one == path or inside(one, path) for one in OWN), "Every room has its own there")
    same = confirmed is None or in_any_order(room) == in_any_order(confirmed)
    ensure(same, "The owner confirmed another room")


def in_any_order(room):
    """The arguments keep theirs, because that has a meaning. A plugin from before knows no pinned."""
    orders = {name: sorted(room[name]) for name in ("readable", "servers")}
    return {"pinned": False} | room | orders


def is_or_holds(path, other):
    """The same folder can be mounted with another name, so this asks for the disk and the number on it."""
    above = [other]
    while os.path.dirname(above[-1]) != above[-1]:
        above.append(os.path.dirname(above[-1]))
    return any(os.path.exists(one) and os.path.samefile(path, one) for one in above)


def check_disk(room, home, closed):
    """The same names lead there, to something that a room can hold, and not to a closed folder with
    another name."""
    for path in (room["program"], *room["readable"]):
        ensure(os.path.exists(path), "Something of it is not there")
        ensure(os.path.realpath(path) == path, "It goes through a link")
        kind = os.stat(path).st_mode
        plain = stat.S_ISREG(kind) or stat.S_ISDIR(kind) and path != room["program"]
        ensure(plain, "It is another kind of file")
        ensure(not is_or_holds(path, home), "It is the home folder, or that is in it")
        reaches = any(is_or_holds(path, one) or os.path.exists(one) and is_or_holds(one, path) for one in closed)
        ensure(not reaches, "It reaches into a folder of Orchard or of another plugin")


def is_vague(end):
    return "unknown" in (end["is"], end.get("because"))


def same_end(one, other):
    """An unknown end, or an unknown reason, can become known."""
    if "unknown" in (one["is"], other["is"]):
        return True
    same = one.get("because") == other.get("because") or is_vague(one) or is_vague(other)
    return one["is"] == other["is"] and same


class Talk:
    """Everything said with one runner so far. It raises at the first line that does not fit.

    Calls can overlap: a stop gets past a look that waits. So an answer may be older than what is
    known when it arrives. It only has to fit what was known when its request was sent."""

    def __init__(self):
        self.accounts, self.runs, self.heard = {}, {}, 0

    def now(self):
        """Take this before a request is sent."""
        return self.heard

    def exchange(self, request, answer, sent=None):
        REQUEST.validate(request)
        ANSWER.validate(answer)
        ensure(request["call"] == answer["call"], "The answer belongs to another call")
        sent = self.heard if sent is None else sent
        self.heard += 1
        if request["call"] == "describe":
            return self.describe(answer["accounts"])
        if request["call"] == "room":
            return None
        if request["call"] == "models":
            names = [one["name"] for one in answer.get("models", [])]
            return ensure(len(set(names)) == len(names), "Two models share a name")
        run = self.runs.setdefault(request["run"], {
            "files": request["files"], "demands": None, "thread": None, "turn": None,
            "end": None, "wishes": {}, "unnamed": set(), "settled": set(), "asked": 0, "next": None,
        })
        ensure(run["files"] == request["files"], "The notes of a run stay where they are")
        if request["call"] == "prepare":
            check_place(request)
        check = getattr(self, answer.get("is", request["call"]), None)
        if check:
            check(run, request, answer, lambda fact: run.get(fact, sent + 1) <= sent)

    def describe(self, accounts):
        ensure(len({one["id"] for one in accounts}) == len(accounts), "Two accounts share an ID")
        for one in accounts:
            profile = one["pays"], one["reach"]
            same = self.accounts.setdefault(one["id"], profile) == profile
            ensure(same, "An account became another one under the same ID")
        ensure(len(self.accounts) <= MOST_ACCOUNTS, "There were too many accounts")

    def prepared(self, run, request, _, knew):
        ensure(run["demands"] in (None, request), "One run was prepared for two things")
        ensure(not knew("closed"), "A closed run was prepared again")
        wanted = request["pays"], request["reach"]
        known = self.accounts.get(request["account"], wanted)
        ensure(known == wanted, "The account pays or reaches something else")
        run["demands"] = request

    def started(self, run, _, __, knew):
        ensure(run["demands"], "It started without being prepared")
        ensure("started" not in run, "It started twice")
        ensure(not knew("ran"), "It ran already")
        ensure(not knew("over"), "It started after its turn was over")
        ensure(not knew("closed"), "It started after its end")
        run["started"] = self.heard

    def stop(self, run, _, answer, knew):
        nothing = answer["left"] == "nothing"
        ensure(nothing or not knew("closed"), "Nothing was left already")
        if nothing:
            run.setdefault("closed", self.heard)

    def seen(self, run, request, answer, knew):
        state, lines = answer["state"], answer["lines"]
        kind, over = state["is"], state["is"] == "over"
        runs = kind in ("working", "waiting")
        ensure(kind != "prepared" or not lines, "It said something before it started")
        ensure(kind != "prepared" or not knew("started") and not knew("ran"), "It had started")
        ensure(over or not knew("over"), "It was over")
        ensure(not runs or not knew("closed"), "Nothing was left of it")
        ensure(over or not answer["last"], "Its last line came before its end")
        ensure(not lines or answer["next"] != request["after"], "New lines at an old place")
        ensure(answer["missing"] == "sent" or not knew("sent"), "A lost line came back")
        if answer["last"] or knew("last"):
            fits = answer["last"] and run["next"] in (None, answer["next"])
            ensure(fits, "Something came after the last line")
        for name, now in (("thread", answer["thread"]), ("turn", state.get("turn"))):
            ensure(None in (run[name], now) or run[name] == now, f"The run has another {name}")
            run[name] = run[name] or now
        if over:
            old, end = run["end"], state["end"]
            ensure(old is None or same_end(old, end), "It ended in another way")
            if (old is None or is_vague(old)) and end["is"] != "unknown":
                run["end"] = end
        self.wishes(run, state)
        facts = {
            "ran": runs, "over": over, "sent": answer["missing"] == "sent", "last": answer["last"],
        }
        for fact in (name for name, true in facts.items() if true):
            run.setdefault(fact, self.heard)
        run["next"] = answer["next"] if answer["last"] else run["next"]

    def wishes(self, run, state):
        wishes = state.get("on", [])
        ensure(len({wish["id"] for wish in wishes}) == len(wishes), "Two wishes share an ID")
        for wish in wishes:
            if wish["id"] not in run["wishes"]:
                texts = wish["id"], wish["text"], *wish.get("options", [])
                run["asked"] += EACH_ASKED + sum(map(len, texts))
            ensure(run["wishes"].setdefault(wish["id"], wish) == wish, "An ID was used again")
            if state["turn"] is None:
                run["unnamed"].add(wish["id"])
        ensure(run["asked"] <= MOST_ASKED, "It asked for more than Orchard remembers")

    def taken(self, run, request, _, knew):
        ensure(not knew("over") and not knew("closed"), "Its turn was over")
        turn = request["turn"]
        if request["call"] == "hint":
            return ensure(turn == run["turn"], "The hint reached another turn")
        kind = "permission" if request["call"] == "decide" else "question"
        name = request[kind]
        wish = run["wishes"].get(name, {})
        as_shown = turn == run["turn"] if turn else name in run["unnamed"]
        shown = wish.get("for") == kind and wish.get("text") == request["text"] and as_shown
        ensure(shown, "Nobody was shown that")
        ensure(name not in run["settled"], "It counted twice")
        fits = kind == "permission" or wish["free"] or request["answer"] in wish["options"]
        ensure(fits, "The question does not offer this answer")
        run["settled"].add(name)
