// Guards nothing
// node --test scripts/callers.test.mjs
// What callers.mjs says, with a stand-in for rust-analyzer that answers too early, wrongly or never.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SOURCE = "fn bell() {}\nfn ring() { bell(); }\nfn twice() {}\nfn twice() {}\n";
const root = realpathSync(mkdtempSync(join(tmpdir(), "callers-")));
const write = (name, text) => {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
};
after(() => rmSync(root, { recursive: true, force: true }));
write("crates/a/src/lib.rs", SOURCE);
write("journeys/shared.rs", "fn ring() {}\n");
mkdirSync(join(root, "scripts"));
copyFileSync(fileURLToPath(new URL("callers.mjs", import.meta.url)), join(root, "scripts/callers.mjs"));
execFileSync("git", ["init", "--quiet"], { cwd: root });

/** It knows its file once it is ready. Before that it answers with nothing, as the real one does. */
function standIn(how, uri, pid) {
  process.getBuiltinModule("node:fs").writeFileSync(pid, String(process.pid));
  let ready = false, asked = 0, input = "";
  const send = (message) => {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    process.stdout.write(`Content-Length: ${body.length}\r\n\r\n${body}`);
  };
  const says = (quiescent, health = "ok") => {
    ready = quiescent;
    send({ method: "experimental/serverStatus", params: { quiescent, health, message: health === "ok" ? null : "A package is missing." } });
  };
  const at = (line, character) => ({ start: { line, character }, end: { line, character: character + 4 } });
  const names = [["bell", 0], ["ring", 1], ["twice", 2], ["twice", 3]];
  const symbols = names.map(([name, line]) => ({ name, kind: 12, range: at(line, 0), selectionRange: at(line, 3) }));
  const answer = {
    initialize() {
      says(false);
      if (how === "ends") {
        process.stderr.write("first line\nno such toolchain\n");
        setTimeout(() => process.exit(3), 100);
      } else if (!how.startsWith("never")) setTimeout(() => says(true, how === "warns" ? "warning" : "ok"), 300);
      return { capabilities: {} };
    },
    "textDocument/documentSymbol": () => (ready ? symbols : []),
    "textDocument/references"({ position: { line }, context }) {
      asked += 1;
      if (how === "starts again" && asked === 2) {
        says(false);
        setTimeout(() => says(true), 200);
      }
      if (!ready || how === "knows nothing") return [];
      const users = line === 0 ? [{ uri, range: at(1, 12) }] : [];
      return context.includeDeclaration ? [{ uri, range: at(line, 3) }, ...users] : users;
    },
  };
  process.stdin.on("data", (data) => {
    input += data;
    for (let head; (head = input.indexOf("\r\n\r\n")) >= 0;) {
      const length = Number(/\d+/.exec(input)[0]);
      if (input.length < head + 4 + length) return;
      const { id, method, params } = JSON.parse(input.slice(head + 4, head + 4 + length));
      input = input.slice(head + 4 + length);
      if (how === "changes" && method === "textDocument/references" && asked === 0) {
        asked += 1;
        send({ id, error: { code: -32801, message: "content modified" } });
      } else if (id !== undefined) send({ id, result: answer[method](params) });
    }
  });
}

/** `how` is what the stand-in does. Without it there is none. */
function start(how, names, { file = "crates/a/src/lib.rs", limit = 20 } = {}) {
  const bin = join(root, "bin", (how ?? "none").replaceAll(" ", "-"));
  const pid = join(bin, "pid");
  mkdirSync(bin, { recursive: true });
  // From an earlier test. Whoever waits for this one would take it for the new process.
  rmSync(pid, { force: true });
  if (how !== undefined) {
    const given = [how, pathToFileURL(join(root, "crates/a/src/lib.rs")).href, pid].map(text => JSON.stringify(text));
    const program = join(bin, "rust-analyzer");
    writeFileSync(program, `#!${process.execPath}\n(${standIn})(${given.join(", ")});\n`);
    chmodSync(program, 0o755);
  }
  // Without a stand-in nothing else may be found either, such as a real one.
  const PATH = how === undefined ? bin : [bin, process.env.PATH].join(delimiter);
  const child = spawn(process.execPath, ["scripts/callers.mjs", file, ...names], {
    cwd: root, env: { ...process.env, PATH, CALLERS_LIMIT: String(limit) }, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "", error = "";
  child.stdout.on("data", data => out += data);
  child.stderr.on("data", data => error += data);
  const ended = new Promise(done => child.on("close", code => done({ code, out, error, pid })));
  return { child, ended, pid };
}
const ask = (...given) => start(...given).ended;

const runs = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const FOUND = "bell:\n  crates/a/src/lib.rs:2: fn ring() { bell(); }\n";

for (const how of ["answers too early", "starts again", "changes"]) {
  test(`a server that ${how} is asked until it is sure`, async () => {
    const { code, out, error, pid } = await ask(how, ["bell"]);
    assert.deepEqual([code, out, error], [0, FOUND, ""]);
    assert(!runs(Number(readFileSync(pid, "utf8"))), "the server still runs");
  });
}

for (const [how, why, limit] of [
  ["never", "rust-analyzer was not ready after 1 seconds.", 1],
  ["ends", "rust-analyzer ended before it answered. no such toolchain"],
  ["warns", "rust-analyzer could not read the whole project. A package is missing."],
  ["knows nothing", "rust-analyzer does not find bell itself, so its answer says nothing."],
  [undefined, "rust-analyzer is not installed on this computer."],
]) {
  test(`nobody hears "no callers" if it ${how ?? "is not there"}`, async () => {
    const { code, out, error, pid } = await ask(how, ["bell"], { limit });
    assert.deepEqual([code, out, error], [1, "", `Not sure: ${why}\n`]);
    assert(!existsSync(pid) || !runs(Number(readFileSync(pid, "utf8"))), "the server still runs");
  });
}

test("each name gets its own answer, and one that is not sure counts for all", async () => {
  const { code, out, error } = await ask("answers", ["twice", "bell", "lost"]);
  assert.deepEqual([code, out], [1, FOUND]);
  assert.equal(error, "Not sure: twice is defined 2 times in crates/a/src/lib.rs, in the lines 3, 4. This cannot tell which one you mean.\n"
    + "Not sure: lost is not defined in crates/a/src/lib.rs.\n");
});

test("nobody uses a name only if it also stands nowhere else", async () => {
  const lonely = await ask("answers alone", ["ring"]);
  assert.equal(lonely.code, 1);
  assert.match(lonely.error, /^Not sure: The server finds nobody who uses ring, but the name also stands in journeys\/shared\.rs\./);
  rmSync(join(root, "journeys/shared.rs"));
  const { code, out, error } = await ask("answers alone", ["ring"]);
  write("journeys/shared.rs", "fn ring() {}\n");
  assert.deepEqual([code, out, error], [0, "ring: no callers\n", ""]);
});

test("a file that several programs can share is refused", async () => {
  const { code, out, error } = await ask("answers shared", ["ring"], { file: "journeys/shared.rs" });
  assert.deepEqual([code, out], [1, ""]);
  assert.match(error, /^Not sure: journeys\/shared\.rs is not in the src folder of a crate/);
});

test("whoever interrupts it ends its own server and no other", async () => {
  const other = start("never ready", ["bell"]);
  const { child, ended, pid } = start("never", ["bell"]);
  for (const file of [pid, other.pid]) while (!existsSync(file) || !readFileSync(file, "utf8")) await new Promise(done => setTimeout(done, 20));
  const [own, others] = [pid, other.pid].map(file => Number(readFileSync(file, "utf8")));
  child.kill("SIGTERM");
  assert.equal((await ended).code, 143);
  assert.deepEqual([runs(own), runs(others)], [false, true]);
  other.child.kill("SIGINT");
  assert.equal((await other.ended).code, 130);
  assert(!runs(others));
});
