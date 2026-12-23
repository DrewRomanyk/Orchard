# /// script
# requires-python = ">=3.11"
# dependencies = ["jsonschema==4.25.1"]
# ///
"""Says why a bundle does not fit contracts/bundle, in one sentence.

A schema sees one file. The rest here is about how the files fit each other. The rules that count
are in crates/packs/src/bundle.rs, and `orchard check-bundle` uses them. This one needs no build:

    uv run --python 3.13 scripts/bundle_rules.py <folder>
"""
import json
import math
import re
import sys
from datetime import datetime
from pathlib import Path

from jsonschema import Draft202012Validator

CONTRACTS = Path(__file__).resolve().parents[1] / "contracts"
FORMAT = 1
CELLS = {"text": str, "markdown": str, "choice": str, "link": str, "time": str, "yes_no": bool}


# An address whose host is plain to see: no name before an @, no backslash, nothing hidden.
LINK = re.compile(r"https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?([/?#][!-\[\]-~]*)?")
PICTURE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}\.(png|jpg|webp)")


class Misfit(Exception):
    pass


def schema(path):
    return Draft202012Validator(json.loads((CONTRACTS / path).read_text(encoding="utf-8")))


BUNDLE, KIND, CONNECTOR, READ, SEEN = (
    schema(f"bundle/{name}.schema.json") for name in ("bundle", "kind", "connector", "read", "seen")
)
PACK, WORKFLOW = schema("pack/pack.schema.json"), schema("pack/workflow.schema.json")
EXTENSION = schema("extension/extension.schema.json")
ONE_LINE = re.compile(SEEN.schema["$defs"]["text"]["pattern"])


def manifest(folder, path, fits):
    """The format comes first. Otherwise a newer file would be called broken instead of newer."""
    try:
        found = json.loads((folder / path).read_text(encoding="utf-8"))
    except (FileNotFoundError, NotADirectoryError):
        help = " Give the folder that holds it." if path == "bundle.json" else ""
        raise Misfit(f"{path} is missing.{help}") from None
    except ValueError as error:
        raise Misfit(f"{path} cannot be read: {error}.") from None
    if not isinstance(found, dict):
        raise Misfit(f"{path} must be one JSON object.")
    number = found.get("format", FORMAT)
    if type(number) is int and number > FORMAT:
        raise Misfit(
            f"{path} has format {number}, and this Orchard reads format {FORMAT}. "
            "Update Orchard, or go back to an older version of the bundle."
        )
    unknown = [key for key in found if key not in fits.schema["properties"]]
    if unknown:
        raise Misfit(
            f"{path} has the field {unknown[0]!r}, which this Orchard does not know. "
            "It is a mistake, or the bundle needs a newer Orchard."
        )
    error = next(fits.iter_errors(found), None)
    if error:
        place = ".".join(map(str, error.absolute_path))
        raise Misfit(f"{path} does not fit{' at ' + place if place else ''}: {error.message}.")
    return found


def same(path, found, name):
    if found["name"] != name:
        raise Misfit(f"{path} is named {found['name']!r} in a folder named {name!r}.")


def distinct(path, fields):
    ids = [field["id"] for field in fields]
    twice = [name for name in ids if ids.count(name) > 1]
    if twice:
        raise Misfit(f"{path} has the field {twice[0]!r} twice.")
    return ids


def differ(path, names):
    """Nobody should have to tell two names apart by their capitals."""
    seen = set()
    for name in names:
        if name.lower() in seen:
            raise Misfit(f"{path} has {name!r} twice.")
        seen.add(name.lower())


def programs(folder, at, *commands):
    for command in commands:
        for part in command:
            if part.startswith("./") and not (folder / at / part).is_file():
                raise Misfit(f"{at}/{part.removeprefix('./')} is missing.")


def load(folder):
    """The bundle and its kinds by their full names. It fits as a whole or not at all."""
    bundle = manifest(folder, "bundle.json", BUNDLE)
    own = bundle["name"]
    for name in bundle.get("packs", []):
        path = f"packs/{name}/pack.json"
        pack = manifest(folder, path, PACK)
        same(path, pack, name)
        if name != own and not name.startswith(own + "-"):
            raise Misfit(f"{path} must be named {own!r} or start with {own + '-'!r}.")
        for recipe in pack["workflows"]:
            manifest(folder, f"packs/{name}/workflows/{recipe}/workflow.json", WORKFLOW)
    for name in bundle.get("extensions", []):
        path = f"extensions/{name}/extension.json"
        extension = manifest(folder, path, EXTENSION)
        same(path, extension, name)
        programs(folder, f"extensions/{name}", extension["command"])
    kinds = {}
    for name in bundle.get("kinds", []):
        path = f"kinds/{name}.json"
        kind = kinds[f"{own}/{name}"] = manifest(folder, path, KIND)
        ids = distinct(path, kind["fields"])
        for field in kind["fields"]:
            distinct(path, field.get("columns", []))
            differ(path, field.get("options", []))
        differ(path, kind.get("stages", []))
        missing = [name for name in kind.get("card", []) if name not in ids]
        if missing:
            raise Misfit(f"{path} puts {missing[0]!r} on the card, which is not one of its fields.")
    claimed = set()
    for name in bundle.get("connectors", []):
        path = f"connectors/{name}/connector.json"
        connector = manifest(folder, path, CONNECTOR)
        same(path, connector, name)
        tokens = [command[:1] for command in connector.get("token", {}).values()]
        programs(folder, f"connectors/{name}", connector["command"], *tokens)
        for reads in connector["reads"]:
            if "/" in reads["kind"] and reads["kind"] not in kinds:
                raise Misfit(f"{path} reads {reads['kind']!r}, which this bundle does not list.")
            for link in reads["links"]:
                if link in claimed:
                    raise Misfit(f"{path} reads {link}, which is claimed already.")
                claimed.add(link)
    if bundle.get("runners"):
        raise Misfit("bundle.json lists a runner, and this Orchard cannot attach runners yet.")
    return bundle, kinds


def problem(folder):
    try:
        load(Path(folder))
    except Misfit as misfit:
        return str(misfit)
    return None


def is_line(text, most):
    return isinstance(text, str) and len(text) <= most and bool(ONE_LINE.search(text))


def is_markdown(text):
    """The same characters as in one line, and line breaks and tabs."""
    lines = re.split(r"[\n\t]", text)
    return bool(text.strip()) and len(text) <= 20_000 and all(
        ONE_LINE.search(f"|{line}|") for line in lines
    )


def is_time(text):
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", text, re.ASCII):
        return False
    try:
        return bool(datetime.fromisoformat(text))
    except ValueError:
        return False


def check_value(field, value):
    """One value against the type its field has."""
    of, place = field["type"], field["id"]
    if of == "number":
        fits = type(value) in (int, float) and math.isfinite(value)
    elif of == "table":
        fits = isinstance(value, list) and len(value) <= 200
        columns = {column["id"]: column for column in field["columns"]}
        for row in value if fits else []:
            check_fields(columns, row)
    elif of == "image":
        fits = isinstance(value, dict) and value.keys() == {"file", "says"} and (
            is_line(value["file"], 105) and bool(PICTURE.fullmatch(value["file"]))
        ) and is_line(value["says"], 300)
    else:
        fits = type(value) is CELLS[of]
    if fits and of == "choice":
        fits = value in field["options"]
    if fits and of == "link":
        fits = bool(LINK.fullmatch(value)) and len(value) <= 2000
    if fits and of == "time":
        fits = is_time(value)
    if fits and of == "text":
        fits = is_line(value, 500)
    if fits and of == "markdown":
        fits = is_markdown(value)
    if not fits:
        raise Misfit(f"{place!r} is no {of}.")


def check_fields(known, found):
    if not isinstance(found, dict):
        raise Misfit("Fields must be an object.")
    for name, value in found.items():
        if name not in known:
            raise Misfit(f"The kind has no field {name!r}.")
        check_value(known[name], value)


def holds(found, token):
    """Looks at the texts themselves. Written as JSON, a quote in the token would look different."""
    if isinstance(found, dict):
        return any(holds(part, token) for pair in found.items() for part in pair)
    if isinstance(found, list):
        return any(holds(part, token) for part in found)
    return isinstance(found, str) and token in found


def check_seen(request, lines, kinds):
    """What a connector printed for one request. It gives all its answers or none."""
    kind_of = {item["name"]: kinds[item["kind"]] for item in request["items"]}
    if not lines or lines[-1] != {"done": True}:
        raise Misfit("It did not say that it is done.")
    for line in lines[:-1]:
        if "token" in request and holds(line, request["token"]):
            raise Misfit("A line holds the token.")
        if not SEEN.is_valid(line) or "done" in line:
            raise Misfit("A line does not fit.")
        if line["about"] not in kind_of:
            raise Misfit(f"{line['about']!r} was not asked for, or was told twice.")
        kind = kind_of.pop(line["about"])
        if "stage" in line and line["stage"] not in kind.get("stages", []):
            raise Misfit(f"The kind has no stage {line['stage']!r}.")
        check_fields({field["id"]: field for field in kind["fields"]}, line.get("fields", {}))
    if kind_of:
        raise Misfit(f"Nothing was said about {next(iter(kind_of))!r}.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Say which folder.")
    why = problem(sys.argv[1])
    if why:
        sys.exit(f"This bundle does not fit. {why}")
    print("This bundle fits.")
