"""Summarize elapsed seconds, excluding lock wait, setup, fault probes and resets."""
from pathlib import Path
from statistics import median
import re

logs = Path("logs")
cases = ["clean", "unchanged", "contract", "web", "migration"]
for mode in ["current", "changed", "bazel", "select", "nextest", "sccache"]:
    total = 0
    for case in cases:
        if mode == "changed" and case == "clean":
            continue
        if (mode == "nextest" and case != "unchanged") or (mode == "sccache" and case not in cases[:2]):
            continue
        times, hits = [], []
        for n in range(1, 4):
            path = logs / f"{mode}-{case}-{n}"
            text = path.read_text()
            lines = path.with_suffix(".time").read_text().splitlines()
            assert len(lines) == 1, path
            times.append(float(lines[0].split()[0]))
            if mode == "bazel":
                assert "Build completed successfully" in text, path
                hits.append(sorted(re.findall(r"^//:(\w+)\s+\(cached\) PASSED", text, re.M)))
            elif mode == "sccache":
                stats = path.with_suffix(".hits").read_text()
                hits.append(int(re.search(r"^Cache hits\s+(\d+)", stats, re.M)[1]))
            if mode == "nextest":
                assert "337 passed" in text, path
            if mode in ["current", "sccache"] or (mode == "select" and case == "clean"):
                assert "337 passed" in text and "# pass 20" in text, path
        print(mode, case, times, "median", median(times), "hits", hits)
        total += sum(times)
    print(mode, "measured runner minutes", round(total / 60, 2))
