// Finds the T3 Code of this computer and calls the tools it offers over MCP.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const VERSION = "2025-06-18";
// A call that hangs may not hold a run's notes for long.
const PATIENCE = 5000;

/** T3 Code does not answer, or not to us. This says nothing about an agent. */
export class Away extends Error {}

/** Nothing was done, and nothing will be until the owner signed in again. */
export class SignedOut extends Away {}

/** It started again meanwhile and does not know this conversation. So it did nothing. */
class Forgotten extends Away {}

/** T3 Code answered that it does not do this. */
export class Declined extends Error {
  constructor({ code, message }) {
    super(message);
    this.code = code;
  }
}

const home = () => process.env.T3CODE_HOME || join(homedir(), ".t3");

function read(...names) {
  try {
    return readFileSync(join(home(), ...names), "utf8");
  } catch {
    return null;
  }
}

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The name of this installation's data. A thread and a sign-in belong to one of them. */
export const installation = () => read("userdata", "environment-id")?.trim() || null;

// A clock that was set moves the start of a process, by which ps tells it.
const CLOCK = 60_000;
let known;

/** After a crash the note stays, and somebody else could listen there and get the sign-in. So the
 * process that wrote it has to be there, and not a later one with the same number. A process of
 * another user fails too. */
function runs(pid, startedAt) {
  try {
    if (!Number.isInteger(pid) || pid < 2 || !process.kill(pid, 0)) return false;
    if (known === `${pid} ${startedAt}`) return true;
    const began = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8", env: { PATH: process.env.PATH, LC_ALL: "C" },
    });
    if (!(Date.parse(began) <= Date.parse(startedAt) + CLOCK)) return false;
    known = `${pid} ${startedAt}`;
    return true;
  } catch {
    return false;
  }
}

/** Where it listens and since when, as it wrote down at its start. */
export function server() {
  const { origin, startedAt, pid } = json(read("userdata", "server-runtime.json")) ?? {};
  const here = ["127.0.0.1", "localhost", "[::1]"].includes(URL.parse(origin)?.hostname);
  if (!here || !runs(pid, startedAt)) throw new Away("T3 Code does not run on this computer now.");
  return { origin, since: Date.parse(startedAt) || 0 };
}

/** What it noted about each agent tool: who is signed in, how, and its version. The tools of MCP
 * do not tell this, so these files are the only source. */
export function providers() {
  let names = [];
  try {
    names = readdirSync(join(home(), "caches")).sort();
  } catch {}
  return names.map((name) => json(name.endsWith(".json") ? read("caches", name) : null))
    .filter((one) => typeof one?.instanceId === "string" && typeof one.driver === "string");
}

export class T3 {
  #token;
  #open = false;
  #session;
  #count = 0;

  constructor(token) {
    this.#token = token;
  }

  async call(name, args = {}) {
    if (!this.#open) await this.#hello();
    let told;
    try {
      told = await this.#ask("tools/call", { name, arguments: args });
    } catch (error) {
      if (!(error instanceof Forgotten)) throw error;
      await this.#hello();
      told = await this.#ask("tools/call", { name, arguments: args });
    }
    const { result, error } = told;
    if (error) throw new Declined(error);
    const text = result.content?.map((one) => one.text ?? "").join("\n");
    const said = result.structuredContent ?? json(text) ?? { message: text };
    if (result.isError) throw new Declined(said);
    return said;
  }

  async #hello() {
    this.#session = undefined;
    const clientInfo = { name: "orchard", version: "1" };
    await this.#ask("initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo });
    await this.#send({ method: "notifications/initialized" });
    this.#open = true;
  }

  async #ask(method, params) {
    const id = ++this.#count;
    const answer = (await this.#send({ id, method, params })).find((one) => one?.id === id);
    if (!answer) throw new Away("T3 Code gave no answer that can be read.");
    return answer;
  }

  async #send(message) {
    const headers = {
      authorization: `Bearer ${this.#token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": VERSION,
      ...(this.#session && { "mcp-session-id": this.#session }),
    };
    const { origin } = server();
    let answer, text;
    try {
      answer = await fetch(`${origin}/mcp`, {
        method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(PATIENCE),
        body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      });
      text = await answer.text();
    } catch {
      throw new Away("T3 Code does not answer. It may be closed.");
    }
    if (answer.status === 401) {
      throw new SignedOut("T3 Code no longer accepts Orchard's sign-in.");
    }
    if (answer.status === 404 && this.#session) {
      throw new Forgotten("T3 Code started again just now.");
    }
    if (!answer.ok) throw new Away(`T3 Code answered with HTTP ${answer.status}.`);
    this.#session = answer.headers.get("mcp-session-id") ?? this.#session;
    const streams = answer.headers.get("content-type")?.includes("event-stream");
    const parts = streams ? text.split("\n").filter((line) => line.startsWith("data:")) : [text];
    return parts.map((part) => json(streams ? part.slice(5) : part));
  }
}
