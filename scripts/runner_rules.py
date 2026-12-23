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
    ensure(
        sum(inside(arg, private) for arg in place["tools"]["args"] if arg.startswith("/")) == 1,
        "One argument has to name the token's file in the private folder",
    )
    open_ = [place["folder"], place["scratch"], *place["readable"]]
    for number, path in enumerate(open_):
        others = [private, *open_[:number]]
        apart = all(path != o and not inside(path, o) and not inside(o, path) for o in others)
        ensure(apart, f"{path} overlaps with another folder")


class Talk:
    """Everything said with one runner so far. It raises at the first line that does not fit."""

    def __init__(self):
        self.runs = {}

    def exchange(self, request, answer):
        REQUEST.validate(request)
        ANSWER.validate(answer)
        ensure(request["call"] == answer["call"], "The answer belongs to another call")
        if request["call"] == "describe":
            ids = [account["id"] for account in answer["accounts"]]
            return ensure(len(ids) == len(set(ids)), "Two accounts have the same ID")
        if request["call"] == "prepare":
            check_place(request)
        run = self.runs.setdefault(request["run"], {
            "demands": None, "started": False, "closed": False, "over": False, "sent": False,
            "wishes": {},
        })
        check = getattr(self, answer.get("is", request["call"]), None)
        if check:
            check(run, request, answer)

    def prepared(self, run, request, _):
        ensure(run["demands"] in (None, request), "One run was prepared for two things")
        run["demands"] = request

    def started(self, run, *_):
        ensure(run["demands"], "It started without being prepared")
        ensure(not run["started"], "It started twice")
        ensure(not run["closed"], "It started after its end")
        run["started"] = True

    def stop(self, run, _, answer):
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
        run["over"], run["sent"] = kind == "over", answer["missing"] == "sent"
        wishes = state.get("on", [])
        ensure(len({wish["id"] for wish in wishes}) == len(wishes), "Two wishes share an ID")
        for wish in wishes:
            same = run["wishes"].setdefault(wish["id"], (state["turn"], wish))
            ensure(same == (state["turn"], wish), "An ID was used again")
