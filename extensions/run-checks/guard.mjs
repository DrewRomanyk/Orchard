// Runs one check in a process group of its own and says how it ended. It stays alive until
// the whole group is ended, so that no other process can get the group's ID in between. If
// run-checks goes away for any reason, the connection closes and the guard ends the group.
import { spawn } from "node:child_process";

if (!process.send) throw new Error("run-checks starts this");
process.on("disconnect", () => process.kill(0, "SIGKILL"));
// A script that ends its own group politely must not end the guard.
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) process.on(signal, () => {});

const [program, ...args] = process.argv.slice(2);
const check = spawn(program, args, { stdio: ["ignore", 1, 4] });
check.on("error", ({ code, message }) => process.send({
  message: `Could not run. ${code === "ENOENT" ? `There is no program with this name: ${program}` : message}`,
}));
check.on("exit", (code) => process.send({ code }));
