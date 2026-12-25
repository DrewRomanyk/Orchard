// The shared Omnigent, who Orchard is there, and the one session of a run.
import { gzipSync } from "node:zlib";

import { label } from "./text.mjs";

/** It gave no answer that says anything. */
export class Away extends Error {}
/** Neither it nor the room can be reached now. What runs there can go on. */
export class Lost extends Away {}
/** Its answer is longer than this plugin reads. */
export class TooLong extends Away {}
/** It no longer has this session. */
export class Gone extends Away {}
/** It answered, and does not take this sign-in. */
export class SignedOut extends Error {}
/** It takes the lasting sign-in, but not this access that came from it. */
export class Expired extends SignedOut {}
/** It answered, and did nothing. */
export class Declined extends Error {}

const PATIENCE = 8000, MOST = 1024 * 1024, HISTORY = 16 * MOST;
const HOUR = 3600;
// One process answers one call, and Orchard ends it when its time is up.
let end = Infinity;
export const within = (time) => {
  end = Date.now() + time;
};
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
async function read(body, most) {
  const parts = [];
  let size = 0;
  for await (const part of body ?? []) {
    parts.push(part);
    size += part.length;
    if (size > most) throw new TooLong("Omnigent says more than this plugin reads.");
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Follows nothing, because a sign-in must not go to another address. */
export async function ask(server, path, {
  method = "GET", headers = {}, body, patience = PATIENCE, most = MOST,
} = {}) {
  let answer, text;
  const left = Math.min(patience, end - Date.now());
  if (left < 1) throw new Away(`${place(server)} took too long.`);
  try {
    answer = await fetch(new URL(path, server), {
      method, headers, body, redirect: "manual", signal: AbortSignal.timeout(left),
    });
    text = await read(answer.body, most);
  } catch (error) {
    if (error instanceof TooLong && most === HISTORY) throw error;
    if (answer) throw strange(server, answer.status);
    throw new Lost(`${place(server)} does not answer.`);
  }
  let said = null;
  try {
    said = JSON.parse(text);
  } catch {
    // Something in between can answer with a page. Then only the number counts.
  }
  return { status: answer.status, said: said ?? {} };
}

const strange = (server, status) => Object.assign(
  new Away(`${place(server)} answered in a way that this plugin does not know (HTTP ${status}).`), { status });

// Something in between can answer with these numbers, too.
const isItsOwn = (said) => isText(said.error?.code) || isText(said.login_url) || Array.isArray(said.detail);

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
    if (said.expires_in > HOUR) {
      throw new SignedOut("Omnigent gives an access for longer than an hour, and this trial takes none.");
    }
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
  if (status === 401 && isItsOwn(said)) throw new Expired("Omnigent does not know Orchard's sign-in.");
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
// The most that it lists at once.
const MANY = 1000;
// How much of a history is read at once, and how often. What a command printed can be long.
const PAGE = 50, PAGES = 40;
export const fewer = (limit = PAGE) => Math.ceil(limit / 8);

export const isMessage = ({ type }) => type === "message";

// What this plugin reads of each kind has to be a text, if it is there.
const TEXTS = {
  message: ["role"], function_call: ["name", "arguments"], function_call_output: ["output"],
  terminal_command: ["kind", "input", "stdout"], slash_command: ["name", "arguments"], error: ["message", "level"],
};
const isFit = (one) => {
  if (!isText(one?.id) || label(one.id, 150) !== one.id || !isText(one.type)) return false;
  const names = ["response_id", ...Object.hasOwn(TEXTS, one.type) ? TEXTS[one.type] : []];
  const texts = names.map((name) => one[name]);
  if (isMessage(one) && Array.isArray(one.content)) texts.push(...one.content.map((part) => part?.text));
  return texts.every((text) => (text ?? "") === "" || isText(text));
};

/** Codex runs a message that starts with `!` as a command beside its sandbox. That was tried. One that
 * starts with `/` is an order to its window. What nobody can see before that sign does not count. */
export function refuseCommand(text) {
  if (/^[\s\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]*[!/]/u.test(text)) {
    throw new Declined("What the agent is told may not start with ! or /, because Codex would take that as a "
      + "command.");
  }
}

/** What Orchard asks there, as the owner. */
export class Omnigent {
  constructor(server, token, isAdmin, hide) {
    Object.assign(this, { server, token, isAdmin, hide, until: Infinity });
  }

  /** Whether that time is over. It can end a moment before the clock says so. */
  get isLate() {
    return Date.now() > this.until - 50;
  }

  /** From now on, all questions together have only so long. */
  hurry(time) {
    this.until = Date.now() + time;
  }

  async call(method, path, body, { patience = PATIENCE, most } = {}) {
    const isForm = body instanceof FormData;
    const { status, said } = await ask(this.server, path, {
      method, most, patience: Math.min(patience, this.until - Date.now()),
      body: isForm ? body : body && JSON.stringify(body),
      headers: {
        authorization: `Bearer ${this.token}`,
        // Omnigent would ask a model for a title, and that can cost.
        "x-omnigent-background-session-titles": "off",
        ...body && !isForm ? { "content-type": "application/json" } : {},
      },
    });
    if (status >= 200 && status < 300) return said;
    if (status >= 400 && status < 500 && isItsOwn(said)) {
      if (status === 401) throw new Expired("Omnigent no longer accepts Orchard's sign-in. Sign in again.");
      if (status === 404) return null;
      const why = plain(this.hide(said.error?.message), 500);
      const refusal = new Declined(why ? `Omnigent refused: ${why}` : `Omnigent refused (HTTP ${status}).`);
      throw Object.assign(refusal, { code: said.error?.code });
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
    const made = await this.call("POST", "/v1/sessions", form, { patience: OPENS_WITHIN });
    const id = made?.session_id ?? made?.id;
    if (!isText(id)) throw strange(this.server, 200);
    return id;
  }

  async say(session, text) {
    refuseCommand(text);
    const data = { role: "user", content: [{ type: "input_text", text }] };
    await this.event(session, "message", data);
  }

  async event(session, type, data = {}) {
    const done = await this.call("POST", `${path(session)}/events`, { type, data }, { patience: STARTS_WITHIN });
    if (!done) throw new Declined("Omnigent no longer has this session.");
  }

  /** The session as it is now, or null if somebody deleted it. Its history can be of any length. */
  async see(session) {
    const now = await this.call("GET", `${path(session)}?include_items=false`);
    if (now && !isText(now.status)) throw strange(this.server, 200);
    return now;
  }

  /** One page of its history, without what has a strange form. `isBroken` is that some of that stands before
   * the last one of these, and `isWhole` that nothing at all comes after it. `isStuck` is that all of it has one
   * and more follows. */
  async page(session, which, limit = PAGE) {
    const said = await this.call("GET", `${path(session)}/items?${which}&limit=${limit}`, null, { most: HISTORY });
    if (!said) throw new Gone("Omnigent no longer has this session.");
    if (!Array.isArray(said.data)) throw strange(this.server, 200);
    const data = said.data.filter(isFit), isBroken = said.data.lastIndexOf(data.at(-1)) >= data.length;
    const isWhole = said.has_more === false && data.at(-1) === said.data.at(-1);
    return { data, isBroken, isWhole, isStuck: !data.length && said.has_more !== false };
  }

  /** The same with fewer, as long as they are too long for one answer. If none of these can be read, once more
   * with many. */
  async items(session, which, limit = PAGE) {
    let page;
    try {
      page = await this.page(session, which, limit);
    } catch (error) {
      if (!(error instanceof TooLong) || limit === 1) throw error;
      return this.items(session, which, fewer(limit));
    }
    if (page.isStuck && limit < PAGE) page = await this.page(session, which, PAGE);
    if (page.isStuck) throw new TooLong("Omnigent has too many items that this plugin cannot read.");
    return page;
  }

  /** Which turn answers the first message, which is Orchard's. Undefined until Codex began with it. */
  async turn(session) {
    const { data: [first] } = await this.items(session, "type=message&order=asc", 1);
    return label(first?.response_id) ?? undefined;
  }

  /** The newest first, back to the last message of this turn, or all if it has none. */
  async backTo(session, turn) {
    const all = [];
    for (let page = 0; page < PAGES; page += 1) {
      const { data, isWhole } = await this.items(session, `order=desc${after(all.at(-1)?.id)}`);
      all.push(...data);
      if (isWhole || data.some((one) => isMessage(one) && one.response_id === turn)) return all;
      if (!data.length) throw strange(this.server, 200);
    }
    throw new Away("So much came after the agent's last words that this plugin does not find them. Look in Omnigent.");
  }

  /** What came after one item, the oldest first. Null if that item is gone, or the next one is too long. */
  async since(session, item, limit) {
    try {
      return await this.items(session, `order=asc${after(item)}`, limit);
    } catch (error) {
      if (error instanceof TooLong || isStale(error)) return null;
      throw error;
    }
  }

  /** Its place, or that of an older one if it has a strange form. Empty if there is none at all. */
  async newest(session) {
    const { data, isWhole } = await this.items(session, "order=desc", 1);
    if (!data.length && !isWhole) throw strange(this.server, 200);
    return data[0]?.id ?? "";
  }

  /** What came after one item of the commands that people ran with `!`. Null if nobody can say that for
   * sure. */
  async commands(session, item) {
    try {
      const page = await this.page(session, `type=terminal_command&order=asc${after(item)}`);
      return page.isBroken ? null : page;
    } catch (error) {
      if (error instanceof TooLong || isStale(error)) return null;
      throw error;
    }
  }

  /** The one that this room was asked for, if the answer to that never came. Null if there is none. */
  async find(host) {
    const { data } = await this.call("GET", `/v1/sessions?include_archived=true&limit=${MANY}`, null,
      { most: HISTORY }) ?? {};
    if (!Array.isArray(data)) throw strange(this.server, 200);
    const its = data.find(({ host_id: one }) => one === host);
    if (!its && data.length >= MANY) throw new Away("Omnigent has too many sessions to find the one of this run.");
    return its?.id ?? null;
  }

  /** Whether this room had no other session. After `/clear` Omnigent makes a new one that names no host, only the
   * same runner, and its list leaves out side chats. It begins with the newest, so none is missing once the one of
   * this run is there. */
  async isAlone(session, host, runner) {
    const sides = await this.call("GET", `${path(session)}/side_chats?limit=1`);
    const { data } = await this.call("GET", `/v1/sessions?include_archived=true&kind=any&limit=${MANY}`, null,
      { most: HISTORY }) ?? {};
    if (!Array.isArray(sides?.data) || sides.data.length || !Array.isArray(data)) return false;
    const isElsewhere = (one) => isText(one?.id) && one.host_id !== host && one.runner_id !== runner
      && one.parent_session_id !== session;
    return data.some((one) => one?.id === session) && data.every((one) => one?.id === session || isElsewhere(one));
  }

  /** Ends Codex there. Omnigent answers once its program in the room is gone. */
  async halt(session) {
    await this.event(session, "stop_session");
  }

  /** It leaves the list of open ones there. Its history stays. */
  async close(session) {
    await this.call("PATCH", path(session), { archived: true });
  }
}

const after = (item) => (item ? `&after=${encodeURIComponent(item)}` : "");
const isStale = ({ code }) => code === "stale_cursor";
const path = (session) => `/v1/sessions/${encodeURIComponent(session)}`;
