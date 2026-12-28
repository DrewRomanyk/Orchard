"""Run the recorded protocol, then exercise filesystem behavior cases cannot express."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from unittest.mock import patch

import file
import main

kind = json.loads(Path("kind.json").read_text())


def events(old, result):
    if "gone" in result:
        return ["gone"]
    if "reading" not in result:
        return []
    reading = result["reading"]
    new = dict(reading["fields"], version=reading["version"])
    fired = []
    for event in kind["events"]:
        rule = event["when"]
        a, b = old.get(rule["field"]), new[rule["field"]]
        if a is None or b is None or a == b:
            continue
        if ("changes" in rule or rule.get("becomes") == b
                or "risesTo" in rule and a < rule["risesTo"] <= b):
            fired.append(event["name"])
    old.update((k, v) for k, v in new.items() if v is not None)
    return fired


def replay(path, folder):
    known = {}
    for step in json.loads(path.read_text().replace("{folder}", str(folder)))["steps"]:
        for name, contents in step.get("files", {}).items():
            if contents is None:
                (folder / name).unlink()
            else:
                (folder / name).write_text(contents)
        question = dict(format=1, **step["ask"])
        raw = subprocess.check_output(kind["command"], input=json.dumps(question) + "\n", text=True)
        answers = list(map(json.loads, raw.splitlines()))
        assert answers == step["answers"] + [{"done": True}], (path, answers)
        if question["question"] == "look":
            fired = [event for a in answers[:-1] for event in events(known.setdefault(a["id"], {}), a)]
            assert fired == step["events"], (path, fired)
        for name, contents in step.get("filesAfter", {}).items():
            assert (folder / name).read_bytes() == contents.encode()
    print(path)


def mac_exchange():
    with patch("file.sys.platform", "darwin"), patch("file.ctypes.CDLL") as library:
        rename = library.return_value.renameatx_np
        rename.return_value = 0
        file.exchange(7, "one", "two")
        rename.assert_called_once_with(7, b"one", 7, b"two", 2)
        rename.return_value = -1
        try:
            file.exchange(7, "one", "two")
        except OSError:
            return
        raise AssertionError("macOS exchange failure went unnoticed")


def filesystem(folder):
    path = folder / "a#b.json"
    alias = folder / "alias"
    alias.symlink_to(path)
    source = Path("example.json").read_bytes().replace(b"\n", b"\r\n")
    path.write_bytes(source)
    path.chmod(0o640)
    identity = main.answer(dict(question="find", text=f"{alias}#menu"))[0]["found"]["id"]
    assert identity == f"{path}#menu"
    artifact = dict(id=identity, version=main.look(identity)["reading"]["version"])
    request = dict(artifact=artifact, action="switch", input={"state": "off"})
    assert "did" in main.act(request)
    assert alias.is_symlink() and path.stat().st_mode & 0o777 == 0o640
    assert path.read_bytes() == source.replace(b"ENABLED", b"DISABLED")
    moved = path.rename(folder / "moved")
    assert "gone" in main.look(identity)
    path.symlink_to(moved)
    assert "unknown" in main.look(identity)
    path.unlink()
    moved.rename(path)
    alias.unlink()
    os.link(path, alias)
    assert "unknown" in main.look(identity)
    alias.unlink()
    path.write_bytes(source)
    with patch("file.exchange", side_effect=OSError()), patch("file.os.fsync") as sync:
        result = main.answer(dict(question="act", **request))[0]
        assert "Nothing was saved" in result["refused"]
        sync.assert_not_called()
    assert path.read_bytes() == source and not list(folder.glob(".orchard-*"))
    other = source + b" "
    real_snapshot = file.snapshot

    def concurrent(fd, name):
        observed = real_snapshot(fd, name)
        path.write_bytes(other)
        return observed

    with patch("file.snapshot", concurrent):
        result = main.act(request)
    assert "unsure" in result
    assert next(folder.glob(".orchard-*")).read_bytes() == other
    print("links, moves, mode, CRLF and concurrent replacement")


def neighbors(folder):
    """Nothing refuses the edit of one flag because of another one. A save still loses nobody's edit of that one."""
    path = folder / "flags.json"
    path.write_bytes(Path("example.json").read_bytes())
    artifact = dict(id=f"{path}#menu", version=main.look(f"{path}#menu")["reading"]["version"])
    real_snapshot = file.snapshot
    edited = path.read_bytes().replace(b'"Mint"', b'"Rose"')
    assert edited != path.read_bytes()
    left = [edited]

    def once(fd, name):
        observed = real_snapshot(fd, name)
        if left:
            path.write_bytes(left.pop())
        return observed

    request = dict(question="act", artifact=artifact, action="switch", input={"state": "off"})
    with patch("main.snapshot", once):
        assert main.answer(request) == [{"refused": "The file changed during this edit."}]
    assert path.read_bytes() == edited and not list(folder.glob(".orchard-*"))
    assert "did" in main.answer(request)[0], "and again it counts"
    assert path.read_bytes() == edited.replace(b"ENABLED", b"DISABLED", 1)
    print("another flag that changes during a save")


def home(folder):
    path = folder / "home.json"
    path.write_bytes(Path("example.json").read_bytes())
    with patch.dict(os.environ, HOME=str(folder)):
        found = main.answer(dict(question="find", text="~/home.json#menu"))[0]
    assert found["found"]["id"] == f"{path}#menu", found
    print("a path from the home folder")


def values():
    many = {f"text-{n}": "Good evening, and welcome to our kitchen. " * 9 for n in range(4)}
    said = main.told(many)
    assert len(said) <= 500 and all(name in said for name in many), said
    assert main.told({"old": "Hi", "new": {"a": 1}}) == 'old: "Hi", new: {"a": 1}'
    print("the values of all variants")


def targeting():
    variants = {"blue": 1, "red": 2, "green": 3}
    for rule in [
        {"if": [True, {"fractional": [["blue"], ["red"]]}, "green"]},
        {"fractional": [["red", {"var": "weight"}], ["blue"]]},
        {"fractional": [["blue"], ["blue"]]},
        {"fractional": [["blue", 0], ["red", 0]]},
        {"fractional": [["missing"], ["blue"]]},
        {"fractional": [{"fractional": [["red"], ["blue"]]}, ["blue"]]},
        {"$ref": "shared"},
    ]:
        assert not main.distribution(rule, variants)
    assert main.weights_for([["red"], ["blue"], ["green", 3]], "red", 20) == [20, 20, 60]
    text = '{"flags":[{"key":"k","state":"ENABLED","variants":{"red":1,"blue":2},' \
           '"targeting":{"fractional":[{"var":"email"},["red"],["blue"]]}}]}'
    args = main.read(text, "k")
    assert args[2]["fields"]["percent"] == 50
    for inputs in [dict(variant="blue", percent=55), dict(variant="red", percent=40)]:
        try:
            main.change(*args, "advance", inputs)
        except file.Refusal:
            continue
        raise AssertionError("unsafe step")
    edited = file.patch(text, main.change(*args, "advance", dict(variant="red", percent=100)))
    finished = file.patch(edited, main.change(*main.read(edited, "k"), "finish_rollout", dict(variant="red")))
    assert main.read(finished, "k")[1] == dict(key="k", state="ENABLED", variants={"red": 1, "blue": 2}, defaultVariant="red")
    print("dynamic rules, omitted weights, array flags, step guards and absent default")


def versions():
    def version(rules, flag={"$ref": "one"}, key="k", first=()):
        flags = [*first, {"key": key, "state": "ENABLED", "variants": {"a": 1}, "targeting": flag}]
        return main.read(json.dumps({"$evaluators": rules, "flags": flags}), key)[2]["version"]

    rules = {"one": {"!": [{"$ref": "two"}]}, "two": {"var": "x"}, "three": {"var": "y"}}
    known = version(rules)
    other = {"key": "other", "state": "DISABLED", "variants": {"b": 2}}
    assert known == version(dict(rules, three={"var": "z"})) == version(rules, first=[other])
    assert known == version(dict(reversed(rules.items())))
    text = '{"flags": {"k": {%s, "targeting": {}}}}'
    one, two = '"state": "ENABLED"', '"variants": {"a": 1, "b": 2}'
    assert len({main.read(text % f"{a},{b}", "k")[2]["version"] for a, b in [(one, two), (two, one)]}) == 1
    # Through one another, also in a ring, and one that is absent until somebody adds it.
    assert known != version(dict(rules, two={"var": "z"}))
    ring = dict(rules, two={"$ref": "one"})
    assert version(ring) == version(dict(ring)) != known
    absent = {"one": rules["one"]}
    assert version(absent) != known
    for wrong in (None, [], "one"):
        assert version(wrong) == version({})
    print("a version of one flag, with the shared rules that it uses")


if __name__ == "__main__":
    mac_exchange()
    targeting()
    versions()
    values()
    for case in sorted(Path("cases").glob("*.json")):
        with tempfile.TemporaryDirectory() as root:
            replay(case, Path(root).resolve())
    with tempfile.TemporaryDirectory() as root:
        filesystem(Path(root).resolve())
    with tempfile.TemporaryDirectory() as root:
        home(Path(root).resolve())
    with tempfile.TemporaryDirectory() as root:
        neighbors(Path(root).resolve())
