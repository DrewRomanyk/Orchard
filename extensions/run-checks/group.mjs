// Ends everything in a process group, and says so only when nothing of it runs any more.
import { readFileSync, readdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

// Linux finds a group as long as an ended process of it was not collected. In a container the
// first program may never collect any, so look whether anything still runs.
function onlyEnded(id) {
  if (process.platform !== "linux") return false;
  return !readdirSync("/proc").some((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    let stat;
    try {
      stat = readFileSync(`/proc/${pid}/stat`, "latin1");
    } catch (error) {
      // Gone meanwhile, or hidden because it belongs to someone else.
      if (["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) return false;
      throw error;
    }
    // The name before the last bracket can hold anything.
    const facts = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const [state, , group] = facts;
    const threads = Number(facts[17]);
    return Number(group) === id && state !== "X" && !(state === "Z" && threads <= 1);
  });
}

// A test passes its own `ended`.
export async function endGroup(id, ended = onlyEnded) {
  // The list of processes is not read in one moment, and a process of another group can still
  // join this one. So it has to look empty twice in a row, each time after a signal.
  let empty = 0;
  for (let tries = 0; tries < 500; tries += 1) {
    try {
      process.kill(-id, "SIGKILL");
      empty = ended(id) ? empty + 1 : 0;
      if (empty === 2) return;
    } catch (error) {
      if (error.code === "ESRCH") return;
      // On macOS this means that only ended processes are left, waiting to be collected.
      if (error.code !== "EPERM") throw error;
    }
    await sleep(10);
  }
  throw new Error("The check's processes did not end");
}
