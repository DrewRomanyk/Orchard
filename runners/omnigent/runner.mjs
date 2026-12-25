// Runs one Codex for Orchard, in sight of a shared Omnigent. It speaks the runner contract, format 1.
//
// Orchard builds a closed room for each run and starts Omnigent's host in it. This program fills the
// home folder in there, and talks to the shared server from outside. All it knows about a run is in
// that run's notes, so it can die at any moment. What it is about to do, it writes down first.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import * as codex from "./codex.mjs";
import { fill, isOpen, renew } from "./home.mjs";
import { alone, Busy, hash, Lasting, Notes, Unfit } from "./notes.mjs";
import { LAUNCHER, Missing, omnigent, system } from "./programs.mjs";
import manifest from "./runner.json" with { type: "json" };
import { access, Away, Declined, Omnigent, place, refuseAdmin, SignedOut, who } from "./server.mjs";
import { cut, label } from "./text.mjs";

const ABOUT = "A trial. It runs in a closed room with two of your sign-ins: the one to Codex, also the part "
  + "that renews it, and an access to the shared Omnigent. With that access somebody could act as you "
  + "there: see your sessions, and start programs on your computers that are connected to it and in the "
  + "rooms of other runs. Codex's sandbox keeps the agent's own commands away from both, and nothing "
  + "else does. The access lasts an hour, is renewed during a run, and can outlive it by an hour. What "
  + "the agent reads goes to OpenAI. The whole history of a run stays in Omnigent, with commands and what "
  + "they print. Its admins can read it, and whoever runs that server can start programs in the room, "
  + "also without that sandbox. Omnigent goes on with a run by itself after a lost connection.";
// How long a call waits for another one of the same run.
const PATIENCE = 300, STOP_PATIENCE = 3000;
const LOOK_AGAIN = 250;
// Orchard gives a start a minute. Omnigent's host needs some seconds, and the session some more.
const READY_WITHIN = 20_000;
// How long the server may need to notice that the room has ended.
const GONE_WITHIN = 3000;
// The access in the room is renewed while it still lasts this long.
const LASTS = 20 * 60 * 1000;

class Runner {
  constructor(readyWithin) {
    this.lasting = new Lasting();
    this.readyWithin = readyWithin;
  }

  async reply(ask) {
    try {
      if (ask.call === "describe") return await this.describe();
      if (ask.call === "room") return this.room(ask);
      if (ask.call === "go") return await this.waitForTheRoom(ask);
      if (ask.call === "look") return await this.waitForNews(ask);
      const patience = ask.call === "stop" ? STOP_PATIENCE : PATIENCE;
      return await alone(ask.files, patience, () => this[ask.call](ask, new Notes(ask)));
    } catch (error) {
      return this.unsure(ask.call, error);
    }
  }

  unsure(call, error) {
    const didNothing = [Unfit, Missing, SignedOut, Declined].some((kind) => error instanceof kind);
    if (!didNothing && !(error instanceof Away || error instanceof Busy)) throw error;
    const why = error instanceof Busy ? "Another call for this run is still at work." : error.message;
    if (call === "stop") {
      return { left: "unknown", because: error instanceof Away ? "unreachable" : "other", why };
    }
    if (call === "look") return { is: "unseen", why };
    return { is: didNothing ? "refused" : "unknown", why };
  }

  // Accounts.

  async describe() {
    const { why, ...account } = this.account();
    const ready = why ? { is: "no", why } : await this.ready();
    return { format: 1, name: "Omnigent", version: manifest.version, accounts: [{ ...account, ready }] };
  }

  /** Whoever is signed in, here and there, is part of the ID, so a change is a new account. */
  account() {
    const to = this.lasting.signIn(), its = tried(() => codex.signIn());
    const version = tried(() => codex.program().version).value ?? null;
    const isKnown = to.server && its.value;
    return {
      why: tried(system).why ?? tried(omnigent).why ?? tried(() => codex.program()).why ?? to.why
        ?? its.why ?? its.value.why,
      id: `omnigent-${hash(to.server ?? null, to.user ?? null, its.value?.who ?? null)}`,
      name: to.server ? `Codex in Omnigent at ${place(to.server)}` : "Codex in Omnigent",
      version, pays: isKnown ? "chatgpt_plan" : "unknown", reach: "orchard_only", about: ABOUT,
      can: {
        ownTools: "yes", cleanSetup: "yes", ownerSetup: "no", sandbox: "yes", model: "yes",
        effort: "yes", seesSent: "no", confirmStop: "yes", goesOn: "yes",
      },
      calls: ["room"],
    };
  }

  async ready() {
    try {
      await this.signedIn({ toStart: true });
      return { is: "yes" };
    } catch (error) {
      if (error instanceof SignedOut) return { is: "no", why: error.message };
      if (error instanceof Away) return { is: "unknown", why: error.message };
      throw error;
    }
  }

  /** The server says itself who this is. */
  async signedIn({ toStart = false } = {}) {
    const { server, user } = this.lasting.signIn(), { token } = await this.access();
    const me = await who(server, token);
    if (me.user !== user) throw new SignedOut("Omnigent knows Orchard's sign-in as somebody else.");
    // A run that is there has to end also if its owner became an admin meanwhile.
    if (toStart) refuseAdmin(me);
    return new Omnigent(server, token);
  }

  /** The last one, as long as it lasts. */
  async access() {
    const signIn = this.lasting.signIn();
    if (signIn.why) throw new SignedOut(signIn.why);
    const last = this.lasting.access(signIn);
    if (last?.until - Date.now() > LASTS) return last;
    const fresh = await access(signIn);
    this.lasting.keep(signIn, fresh);
    return fresh;
  }

  /** As Omnigent keeps a sign-in itself, but without what renews it. */
  async inTheRoom(server, user) {
    const { token, until } = await this.access();
    const entry = { token, user_id: user, expires_at: Math.floor(until / 1000) };
    return { until, text: JSON.stringify({ [server]: entry }) };
  }

  /** Also if something else keeps it from starting, so that the owner can read it before. */
  room(ask) {
    if (ask.account !== this.account().id) return { is: "refused", why: "There is no such account now." };
    const { server, why } = this.lasting.signIn();
    if (why) return { is: "refused", why };
    const its = omnigent(), { folder } = codex.program(), { file } = codex.signIn();
    return {
      is: "room", program: LAUNCHER, args: [its.folder, join(folder, "bin"), server],
      readable: [LAUNCHER, ...its.readable, folder, file],
      // Never auth.openai.com. Codex renews its sign-in there and could not keep the new one.
      servers: [...new Set([place(server), "chatgpt.com:443"])],
    };
  }

  // Starting.

  /** It is the same account as the one that the owner confirmed, and nobody else pays. */
  check(ask) {
    const { why, id, pays, reach } = this.account();
    if (ask.account !== id) throw new Unfit("There is no such account now.");
    if (ask.pays !== pays) throw new Unfit("Somebody else pays than the owner confirmed.");
    if (ask.reach !== reach) throw new Unfit("It reaches more than the owner confirmed.");
    if (ask.setup !== "clean") throw new Unfit("It cannot work with the owner's own setup.");
    if (why) throw new Unfit(why);
  }

  async prepare(ask, file) {
    const notes = file.exist() ? file.read() : null;
    if (notes?.closed) throw new Unfit("This run is closed.");
    if (notes && hash(notes.demands) !== hash(ask)) {
      throw new Unfit("This run was prepared for something else.");
    }
    if (notes?.ready) return { is: "prepared" };
    this.check(ask);
    await this.signedIn({ toStart: true });
    const now = notes ?? {}, { server, user } = this.lasting.signIn();
    // Nobody can guess the host, and no other run has it.
    if (!notes) file.add(now, { demands: ask, host: randomUUID().replaceAll("-", ""), server });
    const { until, text } = await this.inTheRoom(server, user);
    fill(join(ask.files, "home"), {
      place: ask.place, host: now.host, codex: codex.program().folder, auth: codex.signIn().file,
      access: text,
    });
    file.add(now, { ready: true, until });
    return { is: "prepared" };
  }

  /** It holds the run only while it looks, so a stop gets past it. */
  async waitForTheRoom(ask) {
    const end = Date.now() + this.readyWithin;
    for (; ; await sleep(LOOK_AGAIN)) {
      const started = await alone(ask.files, PATIENCE, () => this.go(ask, new Notes(ask)));
      if (started) return started;
      if (Date.now() > end) throw new Unfit("Omnigent did not see the closed room of this run.");
    }
  }

  /** Null if the room is not there yet. */
  async go(ask, file) {
    const notes = file.read(), { demands } = notes;
    if (notes.went || notes.closed || !notes.ready) throw new Unfit("It cannot start, or not again.");
    this.check(demands);
    const there = await this.signedIn({ toStart: true });
    if (isOpen(join(ask.files, "home"))) {
      throw new Unfit("Codex's sandbox does not work in the closed room, so nothing started.");
    }
    if (!await there.isThere(notes.host)) return null;
    file.add(notes, { went: true });
    const title = `Orchard: ${cut(demands.title, 80) ?? "a run"}`;
    const { model, effort, place: { folder }, message } = demands;
    try {
      const session = await there.open({ host: notes.host, title, model, effort, folder });
      file.add(notes, { session });
      await there.say(session, message);
      file.add(notes, { said: true });
    } catch (error) {
      if (error instanceof Declined) file.add(notes, { refused: true });
      if (error instanceof Declined || error instanceof SignedOut) throw error;
      throw new Away(`The start got no clear answer. ${cut(error.message, 900) ?? ""}`);
    }
    return { is: "started" };
  }

  // Watching.

  async waitForNews(ask) {
    const until = Date.now() + ask.wait;
    for (let first; ;) {
      const now = await alone(ask.files, PATIENCE, () => this.look(ask, new Notes(ask)));
      const news = JSON.stringify(now);
      first ??= news;
      const isNews = news !== first || now.is !== "seen" || now.lines.length || now.last;
      if (isNews || Date.now() >= until) return now;
      await sleep(Math.min(LOOK_AGAIN, Math.max(1, until - Date.now())));
    }
  }

  async look(ask, file) {
    const notes = file.read();
    if ((!notes.went || notes.refused) && !notes.closed) return this.seen(ask, notes, { is: "prepared" });
    if (!notes.over && (notes.nothing || !notes.went)) {
      file.add(notes, { over: { is: "interrupted" } });
    }
    if (notes.over) return this.seen(ask, notes, this.over(notes));
    if (!notes.session) throw new Away("The start can still be on its way.");
    await this.keepTheAccess(ask, file, notes);
    const there = await this.signedIn(), now = await there.see(notes.session);
    if (!now) {
      file.add(notes, { over: { is: "unknown" } });
      return this.seen(ask, notes, this.over(notes));
    }
    if (!isAsSet(now.terminal_launch_args)) {
      const detail = "Somebody changed in Omnigent what Codex may do there, so this run ended.";
      file.add(notes, { over: { is: "failed", because: "unknown", detail } });
      return this.seen(ask, notes, this.over(notes));
    }
    const model = label(Object.keys(now.usage_by_model ?? {}).at(-1));
    if (model && model !== notes.model) file.add(notes, { model });
    const wishes = now.pending_elicitations ?? [], isGone = now.host_online === false;
    if (wishes.length && !isGone) {
      return this.seen(ask, notes, { is: "waiting", turn: null, on: wishes.slice(0, 50).map(wish) });
    }
    // Orchard ended the room before its stop, also if that stop never got here.
    const end = isIdle(now) && endOf(now) || isGone && notes.closed && { is: "interrupted" };
    if (end) {
      file.add(notes, { over: end });
      return this.seen(ask, notes, this.over(notes));
    }
    // Omnigent goes on saying "running" for a session whose room is gone.
    if (isGone) throw new Away("Omnigent has no connection to the room.");
    if (isIdle(now)) throw new Away("The start can still be on its way.");
    return this.seen(ask, notes, { is: "working", turn: null });
  }

  over({ over }) {
    return { is: "over", turn: null, end: over };
  }

  /** Omnigent reads it again whenever it connects, and an access lasts only an hour. */
  async keepTheAccess(ask, file, notes) {
    if (notes.until - Date.now() > LASTS) return;
    const { server, user } = this.lasting.signIn(), { until, text } = await this.inTheRoom(server, user);
    renew(join(ask.files, "home"), text);
    file.add(notes, { until });
  }

  /** What the agent does stands in Omnigent. Here is only what this plugin has to say itself. */
  seen({ after }, notes, state) {
    const all = [HISTORY], isKnown = after === null || Number(after) <= all.length;
    const from = isKnown ? Number(after ?? 0) : 0, isStarted = state.is !== "prepared";
    const lines = isStarted ? all.slice(from) : [];
    // Orchard takes no null here.
    const asked = label(notes.demands?.model);
    return {
      is: "seen", thread: notes.session ?? null, state,
      facts: {
        model: notes.model ?? null, ...isStarted && asked && { asked }, effort: null, tokens: null,
        context: null, agents: null, commands: null,
      },
      lines, missing: isKnown && from === all.length || !isStarted ? "nothing" : "lines",
      next: String(from + lines.length), last: state.is === "over",
    };
  }

  // Ending.

  /** Orchard ended the room before. So nothing runs once the server says that this host is gone, and
   * nothing can begin again there: only this room had its number. */
  async stop(ask, file) {
    const notes = file.read();
    if (notes.nothing) return { left: "nothing" };
    if (!notes.closed) file.add(notes, { closed: true });
    // Going is written down before it is tried, so without that note no session was ever asked for.
    if (notes.went) {
      const there = await this.signedIn();
      for (const end = Date.now() + GONE_WITHIN; await there.isThere(notes.host); await sleep(LOOK_AGAIN)) {
        if (Date.now() > end) throw new Unfit("Omnigent still sees the room of this run.");
      }
      if (notes.session) await there.close(notes.session);
    }
    file.add(notes, { nothing: true });
    return { left: "nothing" };
  }
}

const HISTORY = {
  kind: "problem", sent: false,
  text: "This version of the plugin does not show what the agent does. It stands in the shared Omnigent.",
};

// How Omnigent tells what Codex may do now. Whoever has the session open there can change it.
const AS_SET = JSON.stringify([
  'default_permissions="orchard"', 'approval_policy="never"', 'approvals_reviewer="user"',
].flatMap((one) => ["-c", one]));
const isAsSet = (args) => !args?.length || JSON.stringify(args) === AS_SET;

const isIdle = ({ status, background_task_count: tasks, background_work_running: works }) =>
  ["idle", "failed"].includes(status) && !tasks && !works;

/** Null if the agent never began. */
function endOf({ status, last_task_error: error, items }) {
  if (error || status === "failed") {
    // It can say that something failed a moment before it says why there.
    const its = error ?? items?.findLast(({ type }) => type === "error")?.data;
    const detail = cut(its?.message, 1000) ?? "Omnigent names no reason.";
    // Codex's own words. Omnigent hands on no kind, and no time.
    if (/usage limit/i.test(detail)) return { is: "failed", because: "usage_limit", resets: null, detail };
    return { is: "failed", because: "unknown", detail };
  }
  const isHis = ({ type, data }) => type !== "resource_event" && type !== "error" && data?.role !== "user";
  return (items ?? []).some(isHis) ? { is: "completed" } : null;
}

/** Omnigent has questions, too. As long as this plugin cannot tell them apart, the owner decides. */
function wish(one) {
  const { elicitation_id: id = null, params } = one;
  return {
    id: hash(id), for: "permission",
    text: cut(params?.message ?? one.message) ?? "Omnigent waits for a decision and does not say for which.",
  };
}

function tried(find) {
  try {
    return { value: find() };
  } catch (error) {
    if (error instanceof Missing) return { why: error.message };
    throw error;
  }
}

const { values } = parseArgs({ options: { "ready-within": { type: "string" } } });
// One process answers one call, so whatever a later one needs is in the notes.
const line = await new Promise((done) => createInterface({ input: process.stdin }).once("line", done));
const ask = JSON.parse(line);
const reply = await new Runner(Number(values["ready-within"] ?? READY_WITHIN)).reply(ask);
await new Promise((done) => process.stdout.write(`${JSON.stringify({ call: ask.call, ...reply })}\n`, done));
// An idle connection would keep the process.
process.exit();
