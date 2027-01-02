"""Generate declarations only for new dependency-free libraries following Orchard conventions."""
import json
from pathlib import Path
import subprocess

metadata = json.loads(subprocess.check_output([
    "cargo", "metadata", "--offline", "--locked", "--format-version", "1", "--no-deps",
]))
root = Path(metadata["workspace_root"])
for package in metadata["packages"]:
    if package["dependencies"]:
        continue
    name = package["name"].removeprefix("orchard-")
    assert name.isidentifier() and package["name"] == "orchard-" + name
    assert package["edition"] == "2024" and package["version"] == "0.1.0"
    assert len(package["targets"]) == 1
    target, = package["targets"]
    assert target["kind"] == ["lib"] and target["test"]
    assert Path(target["src_path"]) == root / "crates" / name / "src/lib.rs"
    print(f'library("{name}", [])')
    print(f'rust_test(name = "{name}_unit", crate = ":orchard_{name}")')
