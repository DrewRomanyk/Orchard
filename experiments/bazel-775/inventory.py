"""Compare the names from the Linux Cargo and Bazel test binaries."""
from pathlib import Path
from subprocess import check_output
import re

def tests(path):
    text = check_output([str(path), "--list", "--format", "terse"], text=True)
    return set(re.findall(r"^(.*): test$", text, re.M))

for crate in ("core", "store"):
    bazel = tests(Path(f"bz/bazel-bin/{crate}_bin"))
    for root in ("target", "small-target", "cache-target"):
        binary, = [p for p in Path(root, "debug/deps").glob(f"orchard_{crate}-*") if not p.suffix]
        cargo = tests(binary)
        assert cargo == bazel, (root, crate, cargo ^ bazel)
    print(crate, len(bazel))
