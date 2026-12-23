"""What the stand-in agent leaves running: a helper, or a program that hides and starts one."""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

role, folder, *thread = sys.argv[1:]
FOLDER = Path(folder)
with (FOLDER / "agent.jsonl").open("a") as file:
    file.write(json.dumps({"what": role, "pid": os.getpid()}) + "\n")
if role == "helps":
    (FOLDER / "helped").touch()
END = time.monotonic() + 600
while FOLDER.exists() and not (FOLDER / "relent").exists() and time.monotonic() < END:
    if role == "hides":
        env = {"PATH": os.environ["PATH"], "T3CODE_THREAD_ID": thread[0]}
        subprocess.run([sys.executable, __file__, "helps", folder], env=env)
    time.sleep(0.02)
