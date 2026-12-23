// Finds what an agent left running. T3 Code puts the name of the thread into the environment of
// each agent, and whatever the agent starts inherits it.
//
// Only an entry of the environment counts. Somebody who looks for the thread has its name in an
// argument, and that program is not ours.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Strange } from "./t3.mjs";

const MARK = "T3CODE_THREAD_ID=";
const run = (program, args) => execFileSync(program, args, {
  encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
  env: { LC_ALL: "C" },
});

// ps shows arguments and environment as one text, and Node cannot ask the system itself. The Perl
// of macOS can: KERN_PROCARGS2 has the number of arguments, the program, the arguments and the
// environment, each with a zero behind it. Nothing but this one entry leaves the script.
const ASK_MACOS = `
  my $most = 1 << 20;
  my $room = "\\0" x $most;
  for my $pid (@ARGV) {
    my $size = pack("Q", $most);
    next if syscall(202, pack("i3", 1, 49, $pid), 3, $room, $size, 0, 0) != 0;
    my $told = substr($room, 0, unpack("Q", $size));
    my $arguments = unpack("i", $told);
    (my $rest = substr($told, 4)) =~ s/^([^\\0]*)\\0+//;
    my $program = $1;
    my @parts = split(/\\0/, $rest, -1);
    splice(@parts, 0, $arguments);
    my $thread = "";
    for (@parts) {
      last if $_ eq "";
      if (/^${MARK}(.*)/s) { $thread = $1; last }
    }
    print "$pid\\0$program\\0$thread\\0";
  }`;

function onMacOS() {
  const all = run("/bin/ps", ["-ax", "-o", "pid=", "-o", "ppid=", "-o", "lstart="]).split("\n")
    .map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length > 2)
    .map(([pid, parent, ...started]) => [Number(pid), Number(parent), started.join(" ")]);
  const told = run("/usr/bin/perl", ["-e", ASK_MACOS, "--", ...all.map(([pid]) => String(pid))]);
  const parts = told.split("\0"), known = new Map();
  for (let at = 0; at + 2 < parts.length; at += 3) {
    known.set(Number(parts[at]), { program: basename(parts[at + 1]), thread: parts[at + 2] });
  }
  return all.map(([pid, parent, started]) => ({ pid, parent, started, ...known.get(pid) }));
}

function onLinux() {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      // The name of a program can hold anything, but nothing after it has a bracket.
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const one = { pid: Number(name), parent: Number(fields[1]), started: fields[19] };
      try {
        const entries = readFileSync(`/proc/${name}/environ`, "utf8").split("\0");
        const mark = entries.find((entry) => entry.startsWith(MARK)) ?? MARK;
        const program = basename(readlinkSync(`/proc/${name}/exe`));
        return [{ ...one, thread: mark.slice(MARK.length), program }];
      } catch {
        return [one]; // It belongs to somebody else, or just ended.
      }
    } catch {
      return [];
    }
  });
}

function programs() {
  let all = [];
  try {
    all = process.platform === "darwin" ? onMacOS() : onLinux();
  } catch {}
  // Whoever cannot even see itself sees nothing of others either.
  if (all.find((one) => one.pid === process.pid)?.thread === undefined) {
    throw new Strange("This computer does not tell which programs belong to the run.");
  }
  return all;
}

/** This process, all that it runs in, and T3 Code. */
function untouchable(all, server) {
  const parents = new Map(all.map((one) => [one.pid, one.parent])), found = new Set([server]);
  for (let pid = process.pid; pid && !found.has(pid); pid = parents.get(pid)) found.add(pid);
  return found;
}

/** Ends them, and names those that are still there or came back. macOS hides the environment of
 * its own programs, such as sh or sleep. So an empty list never proves that nothing is left. */
export async function end(threads, server) {
  const find = () => {
    const all = programs(), not = untouchable(all, server);
    return all.filter((one) => one.thread && threads.includes(one.thread))
      .map((one) => ({ ...one, spared: not.has(one.pid) }));
  };
  let left = find();
  for (let round = 0; left.some((one) => !one.spared) && round < 3; round++) {
    // A number can go to another program at any time, so only what is still the same one ends.
    const same = (one) => left.some((old) => old.pid === one.pid && old.started === one.started);
    for (const one of find().filter(same)) {
      try {
        if (!one.spared) process.kill(one.pid, "SIGKILL");
      } catch {}
    }
    await sleep(50);
    left = find();
  }
  return left;
}
