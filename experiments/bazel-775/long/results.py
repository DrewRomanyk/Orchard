"""Read the local measurements, aborting if a required test did not actually pass."""
import json
import os
from pathlib import Path
from statistics import median

logs = Path(os.environ["D"]) / "logs"
cases = ["repo", "agents", "restart", "desktop"]
rounds = [1, 2, 3]

def elapsed(label):
    return float((logs / (label + ".time")).read_text())

def events(label):
    with (logs / (label + ".jsonl")).open() as log:
        for line in log:
            yield json.loads(line)

def verify(label, expected):
    observed = []
    for e in events(label):
        if "testResult" in e:
            result = e["testResult"]
            assert result["status"] == "PASSED", label
            assert result["executionInfo"]["strategy"] == "linux-sandbox", label
            assert not result.get("cachedLocally"), label
            observed.append(e["id"]["testResult"]["label"].removeprefix("//:"))
    assert sorted(observed) == sorted(expected), (label, observed)

def builds(label):
    metrics, = [e["buildMetrics"] for e in events(label) if "buildMetrics" in e]
    counts = {d["name"]: d.get("count", 0) for d in metrics["actionSummary"]["runnerCount"]}
    assert set(counts) <= {"total", "internal", "disk cache hit", "linux-sandbox"}, counts
    hits = counts.get("disk cache hit", 0)
    return hits, hits + counts.get("linux-sandbox", 0)

def report(label, values):
    print(label, f"{median(values):.2f}", values)

for case in cases:
    for n in rounds:
        verify(f"warm-{case}-{n}", [case])
        assert "1 passed" in (logs / f"current-{case}-{n}").read_text()
    for tool in ["current", "warm"]:
        report(f"{tool}-{case}", [elapsed(f"{tool}-{case}-{n}") for n in rounds])

for slot in ["first", "second", "third"]:
    for n in rounds:
        verify(f"test-{slot}-{n}", cases)
    for cmd in ["build", "test"]:
        report(f"{cmd}-{slot}", [elapsed(f"{cmd}-{slot}-{n}") for n in rounds])
    print(slot, [builds(f"build-{slot}-{n}") for n in rounds])
for change in ["path", "environment", "rust"]:
    report(change, [elapsed(f"{change}-{n}") for n in rounds])
    print(change, [builds(f"{change}-{n}") for n in rounds])
verify("growth", ["growth_unit", "growth_journey", "growth_desktop"])
verify("restored", cases + ["talk", "scan", "core", "store"])

def contains(label, *strings):
    content = (logs / label).read_text()
    for string in strings:
        assert string in content, (label, string)

contains("missing", "4 fail locally", "lacks packs/engineering/pack.json", "lacks packs/orchard/pack.json",
         '"state":"unknown"', 'left: 422', "web/tests/host/proxy.ts")
contains("bad-web", "4 tests pass and 1 fails", "not ok 11 -")
contains("bad-web-again", "not ok 11 -")
contains("bad-contract", "not ok 8 -")
contains("both", "not ok 8 -")
contains("scan", "host/types::extra_use")
contains("delete", "missing input file '//:contracts/waits/cases.json'")
assert (logs / "bad-migration").read_text().count("no such column: missing_column") == 32
