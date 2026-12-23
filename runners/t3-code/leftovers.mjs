// Finds what an agent left running. T3 Code puts the name of the thread into the environment of
// each agent, and whatever the agent starts inherits it.
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// macOS hides the environment of its own programs, such as sh or sleep. So an empty list never
// proves that nothing is left.
const LIST = process.platform === "darwin" ? "-axEww" : "axeww";

function find(threads) {
  const all = execFileSync("ps", [LIST, "-o", "pid=,command="], {
    encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
  });
  const marks = threads.map((thread) => ` T3CODE_THREAD_ID=${thread} `);
  return all.split("\n").filter((line) => marks.some((mark) => `${line} `.includes(mark)))
    .map((line) => line.trim().split(/\s+/, 2))
    .map(([pid, program]) => ({ pid: Number(pid), program: basename(program) }))
    .filter(({ pid }) => pid !== process.pid);
}

/** Ends them, and names those that are still there or came back. */
export async function end(threads) {
  let left = find(threads);
  for (let round = 0; left.length && round < 3; round++) {
    for (const { pid } of left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    await sleep(50);
    left = find(threads);
  }
  return left;
}
