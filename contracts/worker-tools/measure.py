"""Run from the root with mise exec -- uv run --no-project --with tiktoken==0.12.0 contracts/worker-tools/measure.py."""

import json
import re
import subprocess

import tiktoken


def sample():
    command = "cargo test --locked -p orchard-host --lib --test what-is-told measure_agent_input -- --ignored --nocapture"
    output = subprocess.run(command.split(), stdout=subprocess.PIPE, text=True)
    if output.returncode:
        raise SystemExit(output.stdout)
    roles = {}
    for line in output.stdout.splitlines():
        if line.startswith("INPUT "):
            role, key, value = json.loads(line[6:])
            roles.setdefault(role, {})[key] = value
    return roles


def fields(schema):
    for name, field in schema.get("properties", {}).items():
        yield name in schema.get("required", [])
        yield from fields(field.get("items", field))


def words(text):
    return re.findall(r"\w+(?:['’‐-]\w+)*", text.lower().replace(r"\n", " "))


def repeated(parts):
    # Words covered by a verbatim eight-word match in a previous component.
    seen = set()
    total = 0
    for part in parts:
        tokens = words(part)
        spans = [tuple(tokens[i:i+8]) for i in range(len(tokens)-7)]
        total += len({i+j for i, span in enumerate(spans) if span in seen for j in range(8)})
        seen.update(spans)
    return total


encoding = tiktoken.get_encoding("o200k_base")
runs = sample()
print("role      tools fields required  words tokens repeats   before calls (words/tokens)   prompt server tools brief messages (tokens)")
for role in ("worker", "lead", "thread"):
    run = runs[role]
    tools = run["tools"]
    params = [required for tool in tools for required in fields(tool["inputSchema"])]
    listed = json.dumps(tools, ensure_ascii=False, separators=(",", ":"))
    parts = [run["prompt"], run["server"], listed, run["get_brief"], run["take_messages"]]
    counts = [len(encoding.encode_ordinary(s)) for s in parts]
    lengths = [len(words(s)) for s in parts]
    print(f"{role:8} {len(tools):6} {len(params):6} {sum(params):8} {sum(lengths):6}"
          f" {sum(counts):6} {repeated(parts):7}"
          f" {sum(lengths[:3]):15} {sum(counts[:3]):10}   ", *(f"{n:5}" for n in counts))


# Paper walkthroughs. Count repeated calls but each input path only once per tool.
def case(role, label, steps):
    catalog = {t["name"]: t["inputSchema"] for t in runs[role]["tools"]}
    calls = ["get_brief", "take_messages", *steps]
    used = set()
    names = set()
    for call in calls:
        name, *paths = call.split()
        names.add(name)
        tool = catalog[name]
        for path in paths:
            schema = tool
            prefix = name
            for component in path.split("."):
                schema = schema.get("items", schema)["properties"][component]
                prefix += "." + component
                used.add(prefix)
    print(f"{label:16} {len(calls)} calls {len(names)} tools {len(used):2} fields")


case("worker", "build", ["save_progress note", "take_messages",
     "attach_evidence claim method observed", "finish_phase summary gaps"])
case("worker", "decision", ["request_help kind goal situation ask blocking safeDefault "
     "subjectRevision recommendation options.label options.consequence"])
case("worker", "PR checks", ["read_artifact artifact look",
     "wait_for note on.artifact on.reading on.events"])
case("thread", "thread", ["reply_to_owner answers text", "take_messages", "finish note"])
case("lead", "three drafts", ["read_plan",
     "propose_tasks message why tasks.key tasks.title tasks.outcome tasks.workflow "
     "tasks.design.text tasks.design.accept tasks.waits.onNew tasks.waits.why",
     "reply_to_owner answers text", "take_messages", "finish note"])
