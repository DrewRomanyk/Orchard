"""What the JSON schemas of the runner contract cannot say: how one line fits the others."""
import json
from pathlib import Path, PurePosixPath

from jsonschema import Draft202012Validator

CONTRACT = Path(__file__).resolve().parents[1] / "contracts/runner"


def schema(name):
    return Draft202012Validator(json.loads((CONTRACT / name).read_text(encoding="utf-8")))


REQUEST, ANSWER = schema("request.schema.json"), schema("answer.schema.json")


class Contradiction(AssertionError):
    pass


def ensure(true, why):
    if not true:
        raise Contradiction(why)


def inside(path, folder):
    return PurePosixPath(folder) in PurePosixPath(path).parents


def check_place(request):
    place, files = request["place"], request["files"]
    private = place["private"]
    ensure(inside(files, private), "The notes belong into the private folder")
    tokens = [arg for arg in place["tools"]["args"] if inside(arg, private)]
    ensure(len(tokens) == 1, "One argument has to name the token's file in the private folder")
    ensure(not inside(tokens[0], files) and tokens[0] != files, "The token is no note")
    open_ = [place["folder"], place["scratch"], *place["readable"]]
    for number, path in enumerate(open_):
        others = [private, *open_[:number]]
        apart = all(path != o and not inside(path, o) and not inside(o, path) for o in others)
        ensure(apart, f"{path} overlaps with another folder")


class Talk:
    """Everything said with one runner so far. It raises at the first line that does not fit."""

    def __init__(self):
        self.accounts, self.runs = {}, {}

    def exchange(self, request, answer):
        REQUEST.validate(request)
        ANSWER.validate(answer)
        ensure(request["call"] == answer["call"], "The answer belongs to another call")
        if request["call"] == "describe":
            return self.describe(answer["accounts"])
        run = self.runs.setdefault(request["run"], {
            "files": request["files"], "demands": None, "started": False, "closed": False,
            "over": False, "sent": False, "thread": None, "turn": None, "final": None,
            "wishes": {}, "settled": set(),
        })
        ensure(run["files"] == request["files"], "The notes of a run stay where they are")
        if request["call"] == "prepare":
            check_place(request)
        check = getattr(self, answer.get("is", request["call"]), None)
        if check:
            check(run, request, answer)

    def describe(self, accounts):
        ensure(len({one["id"] for one in accounts}) == len(accounts), "Two accounts share an ID")
        for one in accounts:
            profile = one["pays"], one["reach"]
            same = self.accounts.setdefault(one["id"], profile) == profile
            ensure(same, "An account became another one under the same ID")

    def prepared(self, run, request, _):
        ensure(run["demands"] in (None, request), "One run was prepared for two things")
        wanted = request["pays"], request["reach"]
        known = self.accounts.get(request["account"], wanted)
        ensure(known == wanted, "The account pays or reaches something else")
        run["demands"] = request

    def started(self, run, *_):
        ensure(run["demands"], "It started without being prepared")
        ensure(not run["started"], "It started twice")
        ensure(not run["closed"], "It started after its end")
        run["started"] = True

    def stop(self, run, _, answer):
        ensure(answer["left"] == "nothing" or not run["closed"], "Nothing was left already")
        run["closed"] |= answer["left"] == "nothing"

    def seen(self, run, request, answer):
        state, lines = answer["state"], answer["lines"]
        kind = state["is"]
        ensure(kind != "prepared" or not run["started"] and not lines, "It had started")
        ensure(kind == "over" or not run["over"], "It was over")
        ensure(kind in ("over", "prepared") or not run["closed"], "Nothing was left of it")
        ensure(kind == "over" or not answer["last"], "Its last line came before its end")
        ensure(not lines or answer["next"] != request["after"], "New lines at an old place")
        ensure(answer["missing"] == "sent" or not run["sent"], "A lost line came back")
        ended = answer["next"] if answer["last"] else None
        ensure(run["final"] in (None, ended), "Something came after the last line")
        for name, now in (("thread", answer["thread"]), ("turn", state.get("turn"))):
            ensure(None in (run[name], now) or run[name] == now, f"The run has another {name}")
            run[name] = run[name] or now
        run.update(over=kind == "over", sent=answer["missing"] == "sent", final=ended)
        wishes = state.get("on", [])
        ensure(len({wish["id"] for wish in wishes}) == len(wishes), "Two wishes share an ID")
        for wish in wishes:
            same = run["wishes"].setdefault(wish["id"], (state["turn"], wish))
            ensure(same == (state["turn"], wish), "An ID was used again")

    def taken(self, run, request, _):
        ensure(not run["over"] and not run["closed"], "Its turn was over")
        if request["call"] == "hint":
            return
        kind = "permission" if request["call"] == "decide" else "question"
        turn, wish = run["wishes"].get(request[kind], (None, {}))
        shown = turn, wish.get("for"), wish.get("text")
        ensure(shown == (request["turn"], kind, request["text"]), "Nobody was shown that")
        ensure(request[kind] not in run["settled"], "It counted twice")
        fits = kind == "permission" or wish["free"] or request["answer"] in wish["options"]
        ensure(fits, "The question does not offer this answer")
        run["settled"].add(request[kind])
