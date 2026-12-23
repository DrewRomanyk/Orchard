import { setTimeout as sleep } from "node:timers/promises";

// Ends everything in a process group, and says so only when nothing of it runs any more.
// `onlyEnded` looks whether all that is left of it has ended.
export async function endGroup(id, onlyEnded) {
  // The list of processes is not read in one moment, and a process of another group can still
  // join this one. So it has to look empty twice in a row, each time after a signal.
  let empty = 0;
  for (let tries = 0; tries < 500; tries += 1) {
    try {
      process.kill(-id, "SIGKILL");
      empty = onlyEnded(id) ? empty + 1 : 0;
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
