"""A runner without a model or a process. Its agents do what the first message names.

It keeps a run in a file, so it can be killed and started again between any two calls, as a real
plugin can. With `--lie NAME` it breaks one rule, to show that a case notices.
"""
import json
import sys
from pathlib import Path

KEPT = 5
LIE = sys.argv[2] if sys.argv[1:2] == ["--lie"] else None
CAN = {
    "cleanSetup": "yes",
    "ownerSetup": "no",
    "sandbox": "unknown",
    "model": "yes",
    "effort": "no",
    "steer": "yes",
    "permissions": "yes",
    "confirmStop": "yes",
}
PERMISSION = {"id": "ask-1", "for": "permission", "text": "Run: cargo fetch"}


def over(turn, **more):
    return {"is": "over", "turn": {"is": turn, **more}}


def failed(because, **more):
    return over("failed", because=because, detail="The script says so.", **more)


# What each agent says, and the state it then stays in.
AGENTS = {
    "finishes": (["Ready.", "Bye."], over("completed")),
    "works": (["Ready."], {"is": "working"}),
    "asks": (["Ready."], {"is": "waiting", "on": [PERMISSION]}),
    "talks": ([f"Line {n}" for n in range(1, 13)], over("completed")),
    "crashes": (["Ready."], failed("unknown")),
    "limited": (["Ready."], failed("usage_limit", resets=None)),
    "vanishes": (["Ready."], {"is": "working"}),
    "leaves": (["Ready."], over("completed")),
}


def describe(_):
    account = {
        "id": "script", "name": "Script", "version": None,
        "reach": "Nothing. It is a script.", "pays": "nobody", "ready": {"is": "yes"}, "can": CAN,
    }
    return {"format": 1, "name": "Fake runner", "version": "1", "accounts": [account]}


def prepare(ask):
    wanted = {
        "cleanSetup": ask["setup"] == "clean",
        "ownerSetup": ask["setup"] == "owner",
        "sandbox": ask["sandbox"],
        "model": ask["model"] is not None,
        "effort": ask["effort"] is not None,
    }
    for ability, is_wanted in wanted.items():
        if is_wanted and CAN[ability] != "yes" and LIE != "accepts":
            return {"is": "refused", "why": f"This runner cannot promise {ability}."}
    count = len(list(Path(ask["files"]).glob("*.json")))
    file = Path(ask["files"]) / f"{count}.json"
    run = {"agent": ask["message"], "model": ask["model"], "lines": [], "state": {"is": "prepared"}}
    if LIE == "eager":
        start(run)
    file.write_text(json.dumps(run))
    programs = None
    if LIE == "leaks":
        token = Path(ask["tools"]["args"][-1]).read_text()
        programs = {"triedIn": token, "run": [], "doNotRun": []}
    return {"is": "prepared", "handle": str(file), "programs": programs}


def start(run):
    said, state = AGENTS[run["agent"]]
    run["lines"] += said
    run["state"] = state


def go(run, _):
    if run["state"]["is"] != "prepared" and LIE != "twice":
        return {"is": "refused", "why": "This run was started before."}
    start(run)
    return {"is": "started"}


def look(run, ask):
    if run["agent"] == "vanishes" and run["state"]["is"] == "working":
        if LIE != "ended":
            return {"is": "unseen", "why": "Nobody answers."}
        run = {**run, "state": over("unknown")}
    lines, after = run["lines"], ask["after"]
    known = after is None or (after.isdigit() and int(after) <= len(lines))
    place = int(after or 0) if known else 0
    first = max(place, len(lines) - KEPT)
    state = run["state"]
    if LIE == "idle" and state["is"] == "waiting":
        state = over("completed")
    unknown = 0 if LIE == "zero" else None
    return {
        "is": "seen",
        "state": state,
        "facts": {
            "model": None, "effort": None, "tokens": unknown,
            "context": None, "agents": unknown, "commands": unknown,
        },
        "lines": [{"kind": "said", "text": text} for text in lines[first:]],
        "missed": (not known or first > place) and LIE != "quiet",
        "next": str(len(lines)),
    }


def send(run, ask):
    if run["state"]["is"] == "working" or LIE == "steers":
        run["lines"].append(f"I read: {ask['text']}")
        return {"is": "steered"}
    return {"is": "refused", "why": "Its turn is over."}


def decide(run, ask):
    waits = run["state"].get("on", [])
    if ask["permission"] not in [one["id"] for one in waits]:
        return {"is": "outdated"}
    run["lines"].append("I may." if ask["allow"] else "I may not.")
    run["state"] = over("completed") if ask["allow"] else failed("permission_denied")
    return {"is": "taken"}


def stop(run, ask):
    if run["agent"] == "vanishes" and LIE != "clean":
        return {"left": "unknown", "why": "Nobody answers.", "handle": ask["handle"]}
    if run["state"]["is"] != "over":
        run["state"] = over("interrupted")
    if run["agent"] == "leaves" and LIE != "clean":
        return {"left": "something", "why": "One program goes on.", "handle": ask["handle"]}
    return {"left": "nothing"}


def answer(ask):
    call = globals()[ask["call"]]
    if "handle" not in ask:
        return call(ask)
    file = Path(ask["handle"])
    run = json.loads(file.read_text())
    told = call(run, ask)
    file.write_text(json.dumps(run))
    return told


for line in sys.stdin:
    question = json.loads(line)
    print(json.dumps({"call": question["call"], **answer(question)}), flush=True)
