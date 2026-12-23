"""What the examples of contracts/bundle need beyond a schema.

It is no check for a bundle. The rules for one are in crates/packs/src/bundle.rs, and
`orchard check-bundle` uses them. Here is only what a connector may print, which no program of
Orchard reads yet. Remove this once the Host starts connectors.
"""
import json
import math
import re
from datetime import datetime
from pathlib import Path

from jsonschema import Draft202012Validator

CONTRACTS = Path(__file__).resolve().parents[1] / "contracts"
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
ONE_LINE = re.compile(SEEN.schema["$defs"]["text"]["pattern"])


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

