"""A nonzero exit alone is not evidence that a selected test saw the fault."""
from pathlib import Path
import re

logs = Path("logs")
checks = {
    "bad-web-cold": "the newest five steps are in sight",
    "bad-web-warm": "the newest five steps are in sight",
    "both-1": "an agent that wanted to end before it read a message",
    "bad-contract-1": "an agent that wanted to end before it read a message",
    "scan-1": "host/types::extra_use",
    "bad-migration-1": "no such column: missing_column",
    "delete-1": "contracts/waits/cases.json",
}
for case, diagnostic in checks.items():
    for mode in ("current", "select", "bazel"):
        path = logs / f"{mode}-{case}"
        text = path.read_text()
        assert diagnostic in text, path
        assert "Command exited with non-zero status" in path.with_suffix(".time").read_text(), path
        if case.startswith(("bad-web", "both", "bad-contract")):
            assert re.search("not ok [0-9]+ - " + diagnostic, text), path
    print(case, "detected across the slice")
miss = (logs / "changed-scan-miss").read_text()
assert "1 passed" in miss and "every_use_of_a_repair" not in miss
print("Host-only --changed projection missed the store scanner")

assert not (logs / "changed-redbase-miss").read_text()
for case in ("bad-web-1", "bad-contract-1", "both-1", "bad-migration-1", "delete-1"):
    text = (logs / f"changed-{case}").read_text()
    assert ({"bad-web-1": checks["bad-web-warm"], "delete-1": "could not compile `orchard-core`"}.get(case) or checks[case]) in text

def failures(mode):
    text = (logs / f"{mode}-bad-migration-1").read_text()
    if mode == "bazel":
        return set(re.findall(r"^test (\S+) \.\.\. FAILED", text, re.M))
    return set(re.findall(r"^Failed just now: orchard_store (\S+)", text, re.M))

expected = failures("current")
assert expected
for mode in ("changed", "bazel", "select"):
    assert expected == failures(mode), (mode, expected ^ failures(mode))
print(len(expected), "matching migration failures")
