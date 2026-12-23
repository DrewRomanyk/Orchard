// Finds the T3 Code of this computer and calls the tools it offers over MCP.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { isKnown, label } from "./clean.mjs";

const VERSION = "2025-06-18";
// A call that hangs may not hold a run's notes for long.
const PATIENCE = 5000, PATIENCE_IN_ALL = 20_000;
const MOST_BYTES = 64 * 1024 * 1024, MOST_PAGES = 100;

/** T3 Code does not answer, or not to us. This says nothing about an agent. */
export class Away extends Error {}

/** Nothing was done, and nothing will be until the owner signed in again. */
export class SignedOut extends Away {}

/** It answered something that this plugin does not know. So nothing may be done because of it. */
export class Strange extends Away {}

/** What this run made now belongs to somebody else. */
export class Foreign extends Strange {}

/** It answers, but something there takes too long. */
export class Slow extends Away {}

/** It started again meanwhile and does not know this conversation. So it did nothing. */
class Forgotten extends Away {}

/** T3 Code answered that it does not do this. */
export class Declined extends Error {
  constructor({ code, message }) {
    super(typeof message === "string" ? message : "");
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
export const installation = () => label(read("userdata", "environment-id"));

// A clock that was set moves the start of a process, by which ps tells it.
const CLOCK = 60_000;
const CHECKED_FOR = 1000;
let known;

/** After a crash the note stays, and somebody else could listen there and get the sign-in. So the
 * process that wrote it has to be there, and not a later one with the same number. A process of
 * another user fails too. */
function runs(pid, startedAt) {
  try {
    if (!Number.isInteger(pid) || pid < 2 || !process.kill(pid, 0)) return false;
    const began = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8", env: { PATH: process.env.PATH, LC_ALL: "C" },
    });
    return Date.parse(began) <= Date.parse(startedAt) + CLOCK;
  } catch {
    return false;
  }
}

/** True only if nobody but this process listens at the port, whatever the address. The process
 * can still be there while another one took its place. */
function listensAlone(pid, port) {
  try {
    if (process.platform === "darwin") {
      const asked = ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"];
      const told = execFileSync("/usr/sbin/lsof", asked, {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      });
      const found = told.match(/^p\d+$/gm) ?? [];
      return found.length > 0 && found.every((one) => one === `p${pid}`);
    }
    const sockets = ["tcp", "tcp6"].flatMap((name) => {
      const lines = readFileSync(`/proc/net/${name}`, "utf8").trim().split("\n").slice(1);
      return lines.map((line) => line.trim().split(/\s+/))
        .filter(([, here, , state]) => state === "0A" && parseInt(here.split(":")[1], 16) === port)
        .map((fields) => `socket:[${fields[9]}]`);
    });
    const files = readdirSync(`/proc/${pid}/fd`).map((name) => {
      try {
        return readlinkSync(`/proc/${pid}/fd/${name}`);
      } catch {
        return null; // Closed just now.
      }
    });
    return sockets.length > 0 && sockets.every((one) => files.includes(one));
  } catch {
    return false;
  }
}

/** Where it listens and since when, as it wrote down at its start. */
export function server() {
  const { origin, startedAt, pid } = json(read("userdata", "server-runtime.json")) ?? {};
  const place = URL.parse(origin), what = `${origin} ${pid} ${startedAt}`;
  if (known?.what !== what || Date.now() - known.at > CHECKED_FOR) {
    const here = ["127.0.0.1", "localhost", "[::1]"].includes(place?.hostname);
    if (!here || !runs(pid, startedAt)) {
      throw new Away("T3 Code does not run on this computer now.");
    }
    // This name can lead to two addresses, and so to two programs.
    if (place.hostname === "localhost" || !listensAlone(pid, Number(place.port))) {
      throw new Away("T3 Code cannot be reached for sure. Another program may have its address.");
    }
    known = { what, at: Date.now() };
  }
  return { origin, pid, since: Date.parse(startedAt) || 0 };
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

/** Where T3 Code itself notes its threads, archived and deleted ones too. Its tools leave those
 * out, so this is the only source. Null if it cannot be told. */
function noted(field, value) {
  let data;
  try {
    data = new DatabaseSync(join(home(), "userdata/statev2.sqlite"), {
      readOnly: true, timeout: 1000,
    });
    return data.prepare("SELECT thread_id AS thread, deleted_at AS deleted FROM "
      + `orchestration_v2_projection_threads WHERE ${field} = ?`).all(value);
  } catch {
    return null;
  } finally {
    data?.close();
  }
}

export const everyThread = (projectId) =>
  noted("project_id", projectId)?.map((one) => one.thread) ?? null;

const isDeleted = (threadId) => Boolean(noted("thread_id", threadId)?.[0]?.deleted);

async function whole(answer) {
  const parts = [];
  let size = 0;
  for await (const part of answer.body ?? []) {
    size += part.length;
    if (size > MOST_BYTES) throw new Strange("T3 Code answered more than this plugin takes.");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export class T3 {
  #token;
  #open = false;
  #session;
  #count = 0;
  #until;

  constructor(token) {
    this.#token = token;
    this.begin();
  }

  /** All that is asked from now on has this long together, however many pages there are. */
  begin() {
    this.#until = Date.now() + PATIENCE_IN_ALL;
    return this;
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
    const parts = Array.isArray(result?.content) ? result.content : [];
    const text = parts.map((one) => one?.text ?? "").join("\n");
    const said = result?.structuredContent ?? json(text) ?? { message: text };
    if (result?.isError) throw new Declined(said);
    if (!result || !isKnown(name, said)) {
      throw new Strange(`T3 Code answered ${name} in a form that this plugin does not know.`);
    }
    return said;
  }

  /** Every page of a list. They shift if somebody adds or deletes something meanwhile, so more
   * than one page counts only if two rounds agree. Who asks again anyway needs no second one. */
  async all(name, key, args = {}, again = false) {
    for (let round = 0, before; round < 5; round++) {
      const found = [];
      let cursor = 0, pages = 0;
      while (cursor !== null) {
        const told = await this.call(name, { ...args, limit: 100, cursor });
        const next = told.nextCursor;
        if (next !== null && next <= cursor) throw new Strange("T3 Code repeats its pages.");
        found.push(...told[key]);
        cursor = next;
        if (++pages > MOST_PAGES) throw new Strange("T3 Code has more than this plugin reads.");
      }
      const now = JSON.stringify(found.map((one) => one.threadId ?? one.id));
      if (again || pages === 1 || now === before) return found;
      before = now;
    }
    throw new Slow("The list in T3 Code changes faster than it can be read.");
  }

  projects() {
    return this.all("t3_project_list", "projects");
  }

  /** The threads of a project that are not archived. */
  async threads(projectId, again) {
    let threads;
    try {
      const which = { projectId, includeSubagents: true };
      threads = await this.all("t3_thread_list", "threads", which, again);
    } catch (error) {
      // Only a project that is gone has none. Any other refusal says nothing about them.
      if (error instanceof Declined && !await this.project(projectId)) return [];
      throw error;
    }
    // The owner's own threads live here too, and whatever is in this list gets closed.
    if (threads.some((one) => one.projectId !== projectId)) {
      throw new Strange("T3 Code named threads of another project, so nothing was touched.");
    }
    return threads;
  }

  /** Null if it was deleted. One answer that it was not found does not prove that. */
  async thread(threadId, project, args) {
    let told;
    try {
      told = await this.call("t3_thread_read", { threadId, view: "activity", ...args });
    } catch (error) {
      if (error.code !== "thread_not_found") throw error;
      if (isDeleted(threadId)) return null;
      throw new Strange("T3 Code did not find the thread, and does not note that it was deleted.");
    }
    if (told.thread.threadId !== threadId) {
      throw new Strange("T3 Code showed another thread than the one that was asked for.");
    }
    if (told.thread.projectId !== project) {
      throw new Foreign("A thread of this run belongs to another project in T3 Code now, so it "
        + "was left alone. Its agent may still run.");
    }
    return told;
  }

  /** Null if it is gone. */
  async project(projectId) {
    try {
      const told = await this.call("t3_project_read", { projectId });
      if (told.id === projectId) return told;
    } catch (error) {
      if (!(error instanceof Declined)) throw error;
      if (!(await this.projects()).some((one) => one.id === projectId)) return null;
      throw error;
    }
    throw new Strange("T3 Code showed another project than the one that was asked for.");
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
    const { origin } = server(), left = this.#until - Date.now();
    if (left <= 0) throw new Slow("T3 Code takes too long for all that has to be asked.");
    let answer, text;
    try {
      answer = await fetch(`${origin}/mcp`, {
        method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(Math.min(PATIENCE, left)),
        body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      });
      text = await whole(answer);
    } catch (error) {
      if (error instanceof Strange) throw error;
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
