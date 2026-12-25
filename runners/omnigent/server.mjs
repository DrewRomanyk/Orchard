// The shared Omnigent, who Orchard is there, and the one session of a run.
import { gzipSync } from "node:zlib";

import { label } from "./text.mjs";

/** It gave no answer that says anything. */
export class Away extends Error {}
/** It answered, and does not take this sign-in. */
export class SignedOut extends Error {}
/** It answered, and did nothing. */
export class Declined extends Error {}

const PATIENCE = 8000, MOST = 1024 * 1024;
const isText = (value) => typeof value === "string" && value !== "";
// These steer a terminal, or turn the direction of a text.
const STEERS = /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** A name or code from the server, as it can be printed. */
export const plain = (text, most) => label(isText(text) ? text.replace(STEERS, " ") : null, most);

/** The address as the owner wrote it, in one form. Without TLS a sign-in would be open to everybody
 * on the way, so that is fine only on this computer. */
export function address(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("This is no address. Write it like https://omnigent.example.com.");
  }
  const isHere = ["127.0.0.1", "localhost"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isHere)) {
    throw new Error("The address has to begin with https://.");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Write only the name of the server, and its port if it has one.");
  }
  return url.origin;
}

/** The name and port, as a room needs it. */
export function place(server) {
  const { hostname, port, protocol } = new URL(server);
  return `${hostname}:${port || (protocol === "https:" ? 443 : 80)}`;
}

/** Whoever answers could go on for ever. */
async function read(body) {
  const parts = [];
  let size = 0;
  for await (const part of body ?? []) {
    parts.push(part);
    size += part.length;
    if (size > MOST) throw new Error("This is too long.");
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Follows nothing, because a sign-in must not go to another address. */
export async function ask(server, path, { method = "GET", headers = {}, body, patience = PATIENCE } = {}) {
  let answer, text;
  try {
    answer = await fetch(new URL(path, server), {
      method, headers, body, redirect: "manual", signal: AbortSignal.timeout(patience),
    });
    text = await read(answer.body);
  } catch {
    if (answer) throw strange(server, answer.status);
    throw new Away(`${place(server)} does not answer.`);
  }
  let said = null;
  try {
    said = JSON.parse(text);
  } catch {
    // Something in between can answer with a page. Then only the number counts.
  }
  return { status: answer.status, said: said ?? {} };
}

const strange = (server, status) =>
  new Away(`${place(server)} answered in a way that this plugin does not know (HTTP ${status}).`);

/** Ends the lasting sign-in there, and every access that came from it. */
export async function revoke({ server, refresh }) {
  const { status, said } = await ask(server, "/oauth/revoke", {
    method: "POST", body: new URLSearchParams({ refresh_token: refresh }),
  });
  if (status !== 200 || said.revoked !== true) throw strange(server, status);
}

/** An access for an hour, and until when. Omnigent gives a new one each time and leaves `refresh`
 * as it is. */
export async function access({ server, refresh }) {
  const now = Date.now();
  const { status, said } = await ask(server, "/oauth/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }),
  });
  if (status === 200 && isText(said.access_token) && said.expires_in > 0) {
    return { token: said.access_token, until: now + said.expires_in * 1000 };
  }
  if (status === 400 && ["invalid_grant", "expired_token"].includes(said.error)) {
    throw new SignedOut("Omnigent no longer accepts Orchard's sign-in. Sign in again.");
  }
  throw strange(server, status);
}

/** Who this is there, by the server's own word, and whether it calls that person an admin. */
export async function who(server, token) {
  const headers = { authorization: `Bearer ${token}` };
  const { status, said } = await ask(server, "/v1/me", { headers });
  const isName = isText(said.user_id) && plain(said.user_id) === said.user_id;
  if (status === 200 && isName) return { user: said.user_id, isAdmin: said.is_admin };
  if (status === 401) throw new SignedOut("Omnigent does not know Orchard's sign-in.");
  throw strange(server, status);
}

/** What this person may do there, an agent that gets out of its sandbox could do too. This is the only
 * place that says no to an admin. */
export function refuseAdmin({ isAdmin }) {
  if (isAdmin === true) {
    throw new SignedOut("This account is an admin there, and an agent in the room could act as one. "
      + "Make a second account for Orchard.");
  }
  if (isAdmin !== false) throw new Away("Omnigent does not say whether this account is an admin there.");
}

// An agent of Orchard's own. The ones that Omnigent brings have a terminal without a sandbox.
const NONE = ["browser", "scheduled_tasks", "comments", "policies", "agent_discovery", "journal",
  "projects", "user_inbox", "memory", "files", "spaces"];
const AGENT = `name: orchard-run
prompt: You work on one task for Orchard.
executor:
  harness: codex-native
async: false
timers: false
tool_groups: {${NONE.map((one) => `${one}: false`).join(", ")}}
`;

/** One small file as a tar archive, as Omnigent takes an agent. */
function archive(name, text) {
  const body = Buffer.from(text), head = Buffer.alloc(512);
  const octal = (value, size) => value.toString(8).padStart(size - 1, "0");
  head.write(name, 0);
  for (const [at, value] of [[100, 0o600], [108, 0], [116, 0]]) head.write(octal(value, 8), at);
  head.write(octal(body.length, 12), 124);
  head.write(octal(0, 12), 136);
  head.write(" ".repeat(8) + "0", 148);
  head.write("ustar\0" + "00", 257);
  head.write(`${octal(head.reduce((sum, one) => sum + one, 0), 7)}\0 `, 148);
  return gzipSync(Buffer.concat([head, body, Buffer.alloc(1024 + (512 - body.length % 512) % 512)]));
}

// Omnigent waits until its program in the room answers, and with a message until Codex runs there.
const OPENS_WITHIN = 15_000, STARTS_WITHIN = 22_000;

/** What Orchard asks there, as the owner. */
export class Omnigent {
  constructor(server, token) {
    Object.assign(this, { server, token });
  }

  async call(method, path, body, patience) {
    const isForm = body instanceof FormData;
    const { status, said } = await ask(this.server, path, {
      method, patience, body: isForm ? body : body && JSON.stringify(body),
      headers: {
        authorization: `Bearer ${this.token}`,
        // Omnigent would ask a model for a title, and that can cost.
        "x-omnigent-background-session-titles": "off",
        ...body && !isForm ? { "content-type": "application/json" } : {},
      },
    });
    if (status >= 200 && status < 300) return said;
    if (status === 401) throw new SignedOut("Omnigent no longer accepts Orchard's sign-in. Sign in again.");
    if (status === 404) return null;
    if (status >= 400 && status < 500) {
      const why = plain(said.error?.message ?? said.detail, 500);
      throw new Declined(why ? `Omnigent refused: ${why}` : `Omnigent refused (HTTP ${status}).`);
    }
    throw strange(this.server, status);
  }

  /** Whether the room of this run is connected. */
  async isThere(host) {
    const { hosts } = await this.call("GET", "/v1/hosts") ?? {};
    if (!Array.isArray(hosts)) throw strange(this.server, 200);
    return hosts.some((one) => one.host_id === host && one.status === "online");
  }

  /** Omnigent already starts the agent, but without a message it does nothing. */
  async open({ host, title, model, effort, folder }) {
    const form = new FormData();
    form.set("metadata", JSON.stringify({
      title, host_id: host, workspace: folder,
      ...model && { model_override: model }, ...effort && { reasoning_effort: effort },
    }));
    form.set("bundle", new Blob([archive("orchard-run.yaml", AGENT)]), "agent.tar.gz");
    const made = await this.call("POST", "/v1/sessions", form, OPENS_WITHIN);
    const id = made?.session_id ?? made?.id;
    if (!isText(id)) throw strange(this.server, 200);
    return id;
  }

  async say(session, text) {
    const data = { role: "user", content: [{ type: "input_text", text }] };
    await this.event(session, "message", data);
  }

  async event(session, type, data = {}) {
    const done = await this.call("POST", `${path(session)}/events`, { type, data }, STARTS_WITHIN);
    if (!done) throw new Declined("Omnigent no longer has this session.");
  }

  /** The session as it is now, or null if somebody deleted it. */
  async see(session) {
    const now = await this.call("GET", path(session));
    if (now && !isText(now.status)) throw strange(this.server, 200);
    return now;
  }

  /** It leaves the list of open ones there. Its history stays. */
  async close(session) {
    await this.call("PATCH", path(session), { archived: true });
  }
}

const path = (session) => `/v1/sessions/${encodeURIComponent(session)}`;
