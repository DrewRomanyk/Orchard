// Plays the cases against the program, until `orchard check-kind` does it. Then this file can go.
// node kinds/pull-request/cases/play.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const cases = import.meta.dirname;
const folder = join(cases, "..");
const kind = JSON.parse(readFileSync(join(folder, "kind.json"), "utf8"));
const home = mkdtempSync(join(tmpdir(), "kind-"));

/** Asks the program once. Each request takes the first answer that is recorded for it and not used yet. */
async function ask(question, outside = []) {
  const left = [...outside];
  const strange = [];
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const part of request) text += part;
    const body = text ? JSON.parse(text) : undefined;
    const url = request.url.slice(1);
    const at = left.findIndex((one) => one.url === url && (one.method ?? "GET") === request.method && (!("sends" in one) || isDeepStrictEqual(one.sends, body)));
    if (at < 0) {
      strange.push(`${request.method} ${url} ${text}`);
      return response.writeHead(500).end();
    }
    const [{ status, headers, body: said }] = left.splice(at, 1);
    response.writeHead(status, headers).end(typeof said === "string" ? said : JSON.stringify(said));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const child = spawn(kind.command[0], kind.command.slice(1), {
    cwd: folder,
    env: { PATH: join(cases, "bin") + delimiter + process.env.PATH, HOME: home, TMPDIR: home, LANG: "C.UTF-8", ORCHARD_TOKEN: "of-a-case", ORCHARD_OUTSIDE: `http://127.0.0.1:${server.address().port}` },
    stdio: ["pipe", "pipe", "inherit"],
  });
  child.stdin.end(`${JSON.stringify({ format: 1, ...question })}\n`);
  let text = "";
  for await (const part of child.stdout) text += part;
  const code = child.exitCode ?? (await new Promise((resolve) => child.once("exit", resolve)));
  server.close();
  const lines = text.trim().split("\n").map((line) => JSON.parse(line));
  const wrong = strange.map((one) => `not recorded: ${one}`);
  if (left.length) wrong.push(`not sent: ${left.map(({ method = "GET", url }) => `${method} ${url}`).join(", ")}`);
  if (code !== 0 || !isDeepStrictEqual(lines.pop(), { done: true })) wrong.push("it did not end well");
  return { lines, wrong };
}

/** What Orchard remembers of an artifact, and the events that it makes of the next reading. */
function news(before, { version, fields, entries = [] }) {
  const last = { ...before?.last };
  if (before && last.version !== version) for (const { name, perVersion } of kind.fields) if (perVersion) delete last[name];
  const now = { version, ...fields };
  const texts = new Map(before?.texts);
  const written = entries.filter(({ id, text }) => texts.get(id) !== text).map(({ type }) => type);
  const fires = ({ field, changes, becomes, risesTo, fallsTo, entry }) => {
    if (entry) return written.filter((type) => type === entry).length;
    const [was, is] = [last[field], now[field]];
    if (is === null || is === undefined) return 0;
    if (changes) return Number(was !== undefined && was !== is);
    const fits = (value) => (becomes !== undefined ? value === becomes : risesTo !== undefined ? value >= risesTo : value <= fallsTo);
    return Number(fits(is) && (was === undefined || !fits(was)));
  };
  const events = before ? kind.events.flatMap(({ name, when }) => Array(fires(when)).fill(name)) : [];
  for (const [name, value] of Object.entries(now)) if (value !== null) last[name] = value;
  for (const { id, text } of entries) texts.set(id, text);
  return { events, memory: { last, texts } };
}

const sorted = (lines) => lines.map((line) => JSON.stringify(line)).sort();
const seen = new Set();
let failed = 0;

for (const file of readdirSync(cases).filter((name) => name.endsWith(".json")).sort()) {
  const { why, steps } = JSON.parse(readFileSync(join(cases, file), "utf8"));
  const memory = new Map();
  const wrong = [];
  for (const [index, step] of steps.entries()) {
    const said = await ask(step.ask, step.outside);
    const problems = [...said.wrong];
    if (!isDeepStrictEqual(said.lines.length, step.answers.length) || !step.answers.every((answer) => said.lines.some((line) => isDeepStrictEqual(line, answer)))) {
      problems.push(`it said\n      ${sorted(said.lines).join("\n      ")}\n    and not\n      ${sorted(step.answers).join("\n      ")}`);
    }
    const events = [];
    for (const { id, reading } of said.lines) {
      if (!reading) continue;
      const next = news(memory.get(id), reading);
      memory.set(id, next.memory);
      events.push(...next.events);
      seen.add("reading");
    }
    if (step.events && !isDeepStrictEqual([...events].sort(), [...step.events].sort())) problems.push(`events are ${events.join(", ") || "none"} and not ${step.events.join(", ") || "none"}`);
    for (const event of events) seen.add(event);
    for (const line of said.lines) seen.add(step.ask.question === "act" ? `${step.ask.action} ${Object.keys(line)[0]}` : line.unknown ? "unknown" : line.found ? "find" : "");
    wrong.push(...problems.map((problem) => `  step ${index + 1}: ${problem}`));
  }
  failed += wrong.length;
  console.log(`${wrong.length ? "FAILS" : "fits "} ${file}: ${why}${wrong.length ? `\n${wrong.join("\n")}` : ""}`);
}

const needed = ["find", "reading", "unknown", ...kind.events.map(({ name }) => name), ...kind.actions.flatMap(({ name }) => [`${name} did`, `${name} refused`])];
const missing = needed.filter((one) => !seen.has(one));
if (missing.length) console.log(`No case has: ${missing.join(", ")}`);
rmSync(home, { recursive: true });
process.exitCode = failed || missing.length ? 1 : 0;
