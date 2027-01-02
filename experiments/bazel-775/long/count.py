"""Inspect the proposed substitution by line number at df7a8980d2, including braces."""
from pathlib import Path
import os

def count(name, *ranges):
    lines = Path(name).read_text().splitlines()
    return sum(bool(s.strip()) and not s.lstrip().startswith(("//", "/*", "*", "# "))
               for i, s in enumerate(lines, 1) if not ranges or any(a <= i <= b for a, b in ranges))

for name, spans in {
    "what-to-check": [(20, 76), (97, 135), (144, 157), (163, 171)],
    "check": [(92, 92), (94, 94), (451, 459), (467, 470)],
    "rust-files": [(52, 55)],
    "check-repo": [(138, 184)],
    "rust-tests": [], "rust-tests.test": [], "nearest": [], "nearest.test": [], "check.test": [],
}.items():
    path = "scripts/" + name + ".mjs"
    print(name, count(path), "replaceable", count(path, *spans) if spans else 0)
os.chdir(os.environ["S"])
for name in ["BUILD.bazel", "MODULE.bazel", "talk.sh", "isolated.sh", "extra", "long.bzl", "run-long.sh", "assets", "generate.py"]:
    print(name, count(name))
