"""Stands for Orchard's tools: it reads the token of its run and has one tool."""
import json
import sys
from pathlib import Path

assert Path(sys.argv[-1]).read_text()
for line in sys.stdin:
    ask = json.loads(line)
    tools = {"tools": [{"name": "get_brief"}]} if ask["method"] == "tools/list" else {}
    print(json.dumps({"jsonrpc": "2.0", "id": ask["id"], "result": tools}), flush=True)
