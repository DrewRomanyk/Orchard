"""Build a reproducible skills archive without modifying an agent profile."""

import argparse
import hashlib
import json
import posixpath
import re
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / "packs/engineering/skills"


def build(destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w") as archive:
        for directory in sorted(SKILLS.iterdir()):
            if directory.name.startswith("."):
                continue
            source = directory / "SKILL.md"
            if source.is_symlink() or directory.is_symlink() or list(directory.iterdir()) != [source]:
                raise ValueError(f"Expected only a regular SKILL.md in {directory}")
            name = "orchard-review" if directory.name == "review" else directory.name
            body = source.read_text(encoding="utf-8")
            body = body.replace("name: review\n", "name: orchard-review\n", 1)
            body = body.replace("`review`", "`orchard-review`")
            body = body.replace("Use review for an open-ended critique.", "Use orchard-review for an open-ended critique.")
            entry = ZipInfo(f"skills/{name}/SKILL.md")
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            if entry.filename in archive.namelist():
                raise ValueError(f"Conflicting packaged name {name}")
            archive.writestr(entry, body)


def check_references(entry, text, names, files):
    for target in re.findall(r"`([a-z][a-z0-9-]*)`", text):
        if target not in names:
            raise ValueError(f"Unknown skill handoff in {entry}: {target}")
    for link in re.findall(r"\]\(([^)#\s]+)", text):
        if "://" in link:
            continue
        target = posixpath.normpath(posixpath.join(posixpath.dirname(entry), link))
        if target not in files:
            raise ValueError(f"Missing packaged link in {entry}: {link}")


def check():
    cases = json.loads((SKILLS.parent / "routing.json").read_text(encoding="utf-8"))
    names = (set(cases) - {"review"}) | {"orchard-review"}
    with tempfile.TemporaryDirectory() as tmp:
        first, second = Path(tmp) / "first.zip", Path(tmp) / "second.zip"
        build(first)
        build(second)
        if first.read_bytes() != second.read_bytes():
            raise ValueError("Pack output is not reproducible")
        with ZipFile(first) as archive:
            files = set(archive.namelist())
            if files != {f"skills/{name}/SKILL.md" for name in names}:
                raise ValueError("Unexpected archive contents")
            for name in names:
                entry = f"skills/{name}/SKILL.md"
                text = archive.read(entry).decode()
                if text.splitlines()[1] != f"name: {name}" or "`review`" in text:
                    raise ValueError(f"Check packaged name and handoffs in {name}")
                check_references(entry, text, names, files)
    print(f"Verified {len(names)} skills and reproducible archive")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate in a temporary directory")
    if parser.parse_args().check:
        check()
    else:
        output = ROOT / "dist/orchard-engineering.zip"
        build(output)
        print(hashlib.sha256(output.read_bytes()).hexdigest(), output)
