// Runs one Codex for Orchard, in sight of a shared Omnigent. It speaks the runner contract, format 1.
//
// Orchard builds a closed room for each run and starts Omnigent's host in it. This program fills the
// home folder in there, and talks to the shared server from outside. All it knows about a run is in
// that run's notes, so it can die at any moment. What it is about to do, it writes down first.
import { randomUUID } from "node:crypto";
import { uptime } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import * as codex from "./codex.mjs";
import { fill, isOpen, renew } from "./home.mjs";
import { authorOf, hideAll, hider, isRefused, MOST_LINES, take, words } from "./log.mjs";
import { alone, Busy, hash, Lasting, Notes, Unfit } from "./notes.mjs";
import { LAUNCHER, Missing, omnigent, system } from "./programs.mjs";
import manifest from "./runner.json" with { type: "json" };
import {
  access, Away, Declined, Expired, fewer, Gone, isMessage, Lost, Omnigent, place, refuseAdmin, refuseCommand,
  SignedOut, who, within,
} from "./server.mjs";
import { cut, label } from "./text.mjs";

const ABOUT = "A trial. Its closed room holds two of your sign-ins: Codex's, also the part that renews it, and an "
  + "access to the shared Omnigent. Whoever has that access can act as you there: see your sessions, and "
  + "start programs on your connected computers and in the rooms of other runs. Only Codex's sandbox "
  + "keeps the agent's commands from both. The access lasts an hour, is renewed during a run, and can "
  + "outlive it by an hour. What the agent reads goes to OpenAI, the start of the task also to a second "
  + "model, for a title. The whole history stays in Omnigent, with commands and what they print. Whoever "
  + "uses your account there can open a shell in the room and read both sign-ins, or switch the sandbox "
  + "off. Orchard sees only the second, and then ends the run. So give Orchard its own account there, "
  + "without admin rights or other computers, that nobody else uses. What admins of that server can do in "
  + "the room is not known, so assume everything. Omnigent goes on with a run by itself after a lost "
  + "connection.";
// Orchard waits a second longer for each.
const TIMES = { describe: 29_000, room: 29_000, prepare: 59_000, go: 59_000, look: 9000, stop: 29_000 };
// How long a call waits for another one of the same run.
const PATIENCE = 300, STOP_PATIENCE = 3000;
const LOOK_AGAIN = 250;
// Each time asks the shared server four things, and more once the agent did something.
const WATCH_AGAIN = 1000;
// Orchard gives a start a minute. Omnigent's host needs some seconds, and the session some more.
const READY_WITHIN = 20_000;
// How long the server may need to notice that the room has ended.
const GONE_WITHIN = 3000;
// So many lines about a lost connection say enough.
const MOST_LOSSES = 50;
// A command with `!` is refused at once. If nobody hears of that for so long, it was not.
const ANSWERS_WITHIN = 10_000;
// The access in the room is renewed while it still lasts this long.
const LASTS = 20 * 60 * 1000;
// How long one look reads what the agent did. The rest comes with the next one.
const READS_WITHIN = 3000;
// Orchard looks each second, and one look takes at most ten. After more than this nobody knows what was there.
const PAUSE = 30_000;
// How often the server may fail with the same items before fewer are asked for.
const FAILS = 3;
// Omnigent confirmed that everything has ended which could send it more. This is for what was on its way.
const SETTLES_WITHIN = 2000;
// Places in the log that are no item: after a gap that was told, before anybody knows where it goes on, and
// after one that was told at the very end.
const LOST = "lost", END = "end";

class Runner {
  constructor(readyWithin, settlesWithin) {
    this.lasting = new Lasting();
    // Read once. The owner can sign in to another server between two questions.
    this.to = this.lasting.signIn();
    Object.assign(this, { readyWithin, settlesWithin });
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
    const { to } = this, its = tried(() => codex.signIn());
    const version = tried(() => codex.program().version).value ?? null;
    const isKnown = to.server && its.value;
    return {
      why: tried(system).why ?? tried(omnigent).why ?? tried(() => codex.program()).why ?? to.why
        ?? its.why ?? its.value.why,
      id: `omnigent-${hash(to.server ?? null, to.user ?? null, its.value?.who ?? null)}`,
      name: label(to.server ? `Codex in Omnigent at ${place(to.server)}` : "Codex in Omnigent"),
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

  /** The server says itself who this is. A run belongs to the sign-in that it began with. */
  async signedIn({ toStart = false, notes } = {}) {
    const { why, server, user } = this.to;
    if (notes && !why && (notes.server !== server || notes.user !== user)) {
      throw new SignedOut(`This run is at ${place(notes.server)}, and Orchard is signed in there as ${notes.user} `
        + "no longer. Sign in there again. Until then Orchard neither sees its session nor closes it.");
    }
    const { token } = await this.access();
    let me;
    try {
      me = await who(server, token);
    } catch (error) {
      if (!(error instanceof Expired)) throw error;
      // The clock here may be wrong, or somebody ended that access. The lasting sign-in can still count.
      this.lasting.drop();
      me = await who(server, (await this.access()).token);
    }
    if (me.user !== user) throw new SignedOut("Omnigent knows Orchard's sign-in as somebody else.");
    // A run that is there has to end also if its owner became an admin meanwhile.
    if (toStart) refuseAdmin(me);
    return new Omnigent(server, (await this.access()).token, me.isAdmin, this.hide(notes));
  }

  /** The last one, as long as it lasts. */
  async access() {
    const signIn = this.to;
    if (signIn.why) throw new SignedOut(signIn.why);
    const last = this.lasting.access(signIn);
    if (last?.until - Date.now() > LASTS) return last;
    const fresh = await access(signIn);
    this.lasting.keep(signIn, fresh);
    return fresh;
  }

  /** As Omnigent keeps a sign-in itself, but without what renews it. */
  async inTheRoom() {
    const { server, user } = this.to, { token, until } = await this.access();
    const entry = { token, user_id: user, expires_at: Math.floor(until / 1000) };
    return { is: hash(token), text: JSON.stringify({ [server]: entry }) };
  }

  /** Also if something else keeps it from starting, so that the owner can read it before. */
  room(ask) {
    if (ask.account !== this.account().id) return { is: "refused", why: "There is no such account now." };
    const { server, why } = this.to;
    if (why) return { is: "refused", why };
    const its = omnigent(), { folder } = codex.program(), { file } = codex.signIn();
    return {
      is: "room", program: LAUNCHER, args: [its.folder, join(folder, "bin"), server],
      readable: [LAUNCHER, ...its.readable, folder, file],
      // Never auth.openai.com. Codex renews its sign-in there and could not keep the new one.
      servers: [...new Set([place(server), "chatgpt.com:443"])],
      pinned: true,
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
    refuseCommand(ask.message);
    await this.signedIn({ toStart: true, notes });
    const now = notes ?? {}, { server, user } = this.to;
    // Nobody can guess the host, and no other run has it.
    if (!notes) file.add(now, { demands: ask, host: randomUUID().replaceAll("-", ""), server, user });
    const { is: access, text } = await this.inTheRoom();
    fill(join(ask.files, "home"), {
      place: ask.place, host: now.host, codex: codex.program().folder, auth: codex.signIn().file,
      access: text,
    });
    file.add(now, { ready: true, access, codex: hash(codex.signIn().secrets) });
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
    const there = await this.signedIn({ toStart: true, notes });
    const home = join(ask.files, "home");
    if (isOpen(home, "sandbox")) {
      throw new Unfit("Codex's sandbox does not work in the closed room, so nothing started.");
    }
    if (isOpen(home, "shell")) {
      throw new Unfit("Commands with ! would run beside Codex's sandbox in the closed room, because this plugin "
        + "cannot stop them in your shell. So nothing started.");
    }
    if (!await there.isThere(notes.host)) return null;
    file.add(notes, { went: true });
    const { model, effort, place: { folder }, message } = demands, title = titled(demands);
    try {
      const session = await there.open({ host: notes.host, title, model, effort, folder });
      file.add(notes, { session });
      await there.say(session, message);
      // Before that, the agent had nothing to ask about.
      file.add(notes, { said: true, looked: clocks() });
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
      // Meanwhile nobody holds the run, so a stop gets past it.
      if (now.settles) {
        await sleep(now.settles);
        continue;
      }
      const news = JSON.stringify(now);
      first ??= news;
      const isNews = news !== first || now.is !== "seen" || now.lines.length || now.last;
      if (isNews || Date.now() >= until) return now;
      await sleep(Math.min(WATCH_AGAIN, Math.max(1, until - Date.now())));
    }
  }

  async look(ask, file) {
    const notes = file.read(), { session, nothing } = notes;
    if ((!notes.went || notes.refused) && !notes.closed) return this.seen(ask, notes, { is: "prepared" });
    // The clock was set back. Then the two seconds after the end begin again, and not much later.
    if (notes.ended > Date.now()) file.add(notes, { ended: Date.now() });
    // How the agent ended counts only after a last look at the commands of people.
    const isUnchecked = session && notes.ending && !notes.isForced;
    if (!notes.over && !isUnchecked && (nothing || !notes.went)) {
      this.finish(file, notes, notes.ending ?? { is: "interrupted" });
    }
    if (notes.over) return this.seen(ask, notes, this.over(notes), await this.rest(ask, file, notes));
    if (!session) throw new Away("The start can still be on its way.");
    try {
      return await this.lookThere(ask, file, notes);
    } catch (error) {
      if (error instanceof Lost && !notes.isLost) file.add(notes, { isLost: true });
      throw error;
    }
  }

  /** First how the run is. The log comes last and has only what is left of the time. Or only how long to wait
   * until the end can be told. */
  async lookThere(ask, file, notes) {
    const there = await this.signedIn({ notes }), now = await there.see(notes.session);
    if (!now) {
      // Omnigent deletes a session also if it could not end its agent.
      if (!notes.closed) {
        throw new Away("Omnigent no longer has this session, and does not say if its agent ended.");
      }
      this.finish(file, notes, notes.isForced ? notes.ending : { is: "unknown" });
      return this.seen(ask, notes, this.over(notes), this.gone(file, notes));
    }
    this.watch(file, notes, now);
    if (notes.isLost && now.host_online !== false) {
      file.add(notes, { isLost: false, losses: Math.min((notes.losses ?? 0) + 1, MOST_LOSSES) });
    }
    // Only what Codex is set to. Omnigent never passes on which one answered.
    const model = label(now.model_override ?? Object.keys(now.usage_by_model ?? {}).at(-1));
    if (model && model !== notes.model) file.add(notes, { model });
    if (!notes.ending) {
      const state = await this.now(ask, there, file, notes, now);
      if (state) return this.seen(ask, notes, state, await this.read(ask, file, notes, there));
    }
    await this.close(there, file, notes, now);
    if (!notes.isForced) {
      // Twice, because a command or its answer can still have been on its way when the agent ended.
      const isSettled = this.isSettled(notes), are = await this.commands(there, file, notes);
      if (are !== "open" && !isSettled) {
        return { settles: Math.max(1, notes.ended + this.settlesWithin - Date.now()) };
      }
      if (are !== "refused") file.add(notes, { ending: OPENED, isForced: true });
    }
    this.finish(file, notes, notes.ending);
    const read = await this.read(ask, file, notes, there);
    await this.people(file, notes, there);
    return this.seen(ask, notes, this.over(notes), read);
  }

  /** How it is, or null once the notes have its ending. */
  async now(ask, there, file, notes, now) {
    const forced = forbidden(there, now) ?? (await this.commands(there, file, notes) === "open" ? OPENED : null);
    if (forced) {
      file.add(notes, { ending: forced, isForced: true });
      return null;
    }
    await this.keepTheAccess(ask, file, notes);
    const state = await this.state(there, file, notes, now);
    if (state.is) return state;
    // The end of the turn does not get ahead of a command that nobody refused yet.
    if (notes.commands.since.length) return { is: "working", turn: null };
    file.add(notes, { ending: state.ending });
    return null;
  }

  /** Whether each command that a person ran with `!` was refused. "waits" is that one has no answer yet, and
   * "open" that nobody can say it any more. Apart from the log, because that can be far behind. */
  async commands(there, file, notes) {
    let { item = null, since = [] } = notes.commands ?? {};
    for (let page; !page?.isWhole;) {
      page = await there.commands(notes.session, item);
      if (!page || (!page.isWhole && !page.data.length)) return "open";
      for (const one of page.data) {
        if (one.kind !== "output") since = [...since, Date.now()];
        else if (!isRefused(one)) {
          file.add(notes, { steered: true });
          return "open";
        }
        // Nothing says to which one it belongs. So the oldest one goes on waiting.
        else since = since.slice(0, -1);
      }
      item = page.data.at(-1)?.id ?? item;
    }
    if (hash(notes.commands) !== hash({ item, since })) file.add(notes, { commands: { item, since } });
    if (!since.length) return "refused";
    return Date.now() - since[0] > ANSWERS_WITHIN ? "open" : "waits";
  }

  finish(file, notes, over) {
    file.add(notes, { over, ended: notes.ended ?? Date.now() });
  }

  /** What it does now, or how it ended. */
  async state(there, file, notes, now) {
    const isGone = now.host_online === false;
    const wishes = [now.pending_elicitations].flat().filter((one) => one && typeof one === "object").slice(0, 50);
    if (wishes.length && !isGone) return { is: "waiting", turn: null, on: this.wishes(file, notes, wishes) };
    if (isIdle(now)) {
      if (!notes.turn) file.add(notes, { turn: await there.turn(notes.session) });
      const { session, turn } = notes;
      const ending = turn && endOf(now, turn, await there.backTo(session, turn), this.hide(notes));
      if (ending) return { ending };
    }
    // Orchard ended the room before its stop, also if that stop never got here.
    if (isGone && notes.closed) return { ending: { is: "interrupted" } };
    // Omnigent goes on saying "running" for a session whose room is gone.
    if (isGone) throw new Lost("Omnigent has no connection to the room.");
    if (!isIdle(now)) return { is: "working", turn: null };
    if (now.status === "failed") {
      throw new Away("Something failed, and Omnigent does not say if it was this run. Look there.");
    }
    throw new Away(notes.turn ? "Omnigent does not say how the agent's turn ended. Look there."
      : "The start can still be on its way.");
  }

  /** Each keeps the text that it had first, also if other words of it have to be hidden later. */
  wishes(file, notes, all) {
    const now = all.map((one) => wish(one, this.hide(notes)));
    const wishes = { ...Object.fromEntries(now.map(({ id, text }) => [id, text])), ...notes.wishes };
    if (hash(wishes) !== hash(notes.wishes)) file.add(notes, { wishes });
    return now.map((one) => ({ ...one, text: wishes[one.id] }));
  }

  /** Something could wake the agent again, or somebody write to it. So it is over only once Omnigent
   * ended its program in the room, or Orchard the room. A lost connection ends nothing: after a restart
   * of the server everything seems to be gone, and comes back. */
  async close(there, file, notes, now) {
    const { session, closed, ended } = notes;
    // Omnigent confirmed it before, and nobody began anything since.
    if (ended && now.runner_online === false) return;
    if (closed) return file.add(notes, { ended: Date.now() });
    if (now.host_online === false) {
      throw new Lost("Omnigent has no connection to the room, so it cannot end the agent.");
    }
    await there.halt(session);
    now = await there.see(session);
    if (now?.host_online !== true || now.runner_online !== false) {
      throw new Away("Omnigent has not ended this agent yet.");
    }
    file.add(notes, { ended: Date.now(), isConfirmed: true });
  }

  over({ over }) {
    return { is: "over", turn: null, end: over };
  }

  /** The room has the one that Orchard uses itself. Omnigent reads it again whenever it connects. */
  async keepTheAccess(ask, file, notes) {
    const { is: access, text } = await this.inTheRoom();
    if (notes.access === access) return;
    renew(join(ask.files, "home"), text);
    file.add(notes, { access });
  }

  /** The place is of which run it is, how many lines of its own this plugin told, and the last item of Omnigent.
   * One that this run never had is a gap. */
  place({ after }, notes) {
    const own = [this.start(notes), ...Array(notes.losses ?? 0).fill(LOSS)], run = hash(notes.run).slice(0, 8);
    const at = (item) => `${run}.${own.length}.${item}`;
    if ((after ?? "0") === "0") return { own, at, told: 0, item: "", isGap: false };
    const [, its, told, item] = /^(\w+)\.(\d+)\.(.*)$/.exec(after) ?? [];
    const isKnown = its === run && Number(told) <= own.length;
    return { own, at, told: isKnown ? Number(told) : 0, item: isKnown ? item : LOST, isGap: !isKnown };
  }

  /** Whether no line follows this place. If Omnigent never confirmed the end, a gap comes before that. */
  isLast(item, { final, isConfirmed, session }) {
    return item === END || (item === final && Boolean(isConfirmed || !session));
  }

  /** What Omnigent has after that place, as far as it fits into one answer and into the time. What does not come
   * now comes at the next look. The state of the run is known before and waits for none of it. */
  async read(ask, file, notes, there) {
    const { own, told, item, isGap } = this.place(ask, notes), { demands, session } = notes;
    const how = { folder: demands.place.folder, message: demands.message, hide: this.hide(notes) };
    const read = { lines: [], item, isGap };
    there.hurry(READS_WITHIN);
    try {
      for (let isEnd = false; !isEnd && read.item !== notes.final;) {
        const isSettled = this.isSettled(notes);
        const page = read.item === LOST ? null : await there.since(session, read.item, notes.page);
        // What is gone is gone before the first line of an answer.
        if ((!page || page.isBroken) && read.lines.length) break;
        // Some cannot be read, so it goes on from the newest. Never from the beginning again.
        if (!page) {
          read.isGap ||= read.item !== LOST;
          read.item = LOST;
          read.item = notes.final ?? await there.newest(session);
          break;
        }
        read.isGap ||= page.isBroken;
        const end = page.data.findIndex(({ id }) => id === notes.final) + 1 || page.data.length;
        const room = MOST_LINES - (own.length - told) - read.lines.length;
        const items = page.data.slice(0, end), taken = take(items, room, how);
        const isOfPerson = (one) => authorOf(one, how.message) === "person";
        if (!notes.steered && items.some(isOfPerson)) file.add(notes, { steered: true });
        read.lines.push(...taken.lines);
        read.item = taken.place ?? read.item;
        isEnd = taken.isFull || page.isWhole || !page.data.length;
        // What Orchard once heard to be the end has to stay it.
        if (isSettled && !taken.isFull && page.isWhole && notes.final === undefined) {
          file.add(notes, { final: read.item });
        }
        if (page.isWhole && notes.page) file.add(notes, { page: undefined });
      }
    } catch (error) {
      if (error instanceof Gone) return this.gone(file, notes);
      if (!isNoAnswer(error)) throw error;
      // So many at once may never come in time, or one of them makes the server fail each time. If a single one
      // does that, it is like one that is too long.
      if (read.item === item && item !== LOST && (there.isLate || this.failsAgain(file, notes, item, error))) {
        if (notes.page === 1) Object.assign(read, { item: LOST, isGap: true });
        file.add(notes, { page: notes.page === 1 ? undefined : fewer(notes.page) });
      }
    }
    const isUnsure = read.item === notes.final && !read.lines.length && !this.isLast(read.item, notes);
    return isUnsure ? NO_MORE : read;
  }

  /** Whether the server failed often enough at this place. One failure can be over a moment later. */
  failsAgain(file, notes, at, { status }) {
    if (status !== 500) return false;
    const times = notes.fails?.at === at ? notes.fails.times + 1 : 1;
    file.add(notes, { fails: { at, times } });
    return times % FAILS === 0;
  }

  /** What only this look can see. Omnigent keeps most of it in its memory, and never who answered a question. So
   * after any of it, or a time in which nobody looked, no person can be ruled out any more. */
  watch(file, notes, now) {
    const at = clocks(), since = at.map((one, n) => one - notes.looked?.[n]), { runner_id: runner } = now;
    const isPause = !since.every((one) => one >= 0 && one <= PAUSE);
    // After `/clear` this session has none any more.
    const isOther = notes.runner && notes.runner !== runner && !notes.ended;
    if (!notes.isUnsure && (isPause || isOther || !isQuiet(now, notes))) file.add(notes, { isUnsure: true });
    if (!notes.runner && label(runner) === runner) file.add(notes, { runner });
    // Not at each look, because it goes to the disk.
    if (!(since[0] >= 0 && since[0] < PAUSE / 6)) file.add(notes, { looked: at });
  }

  /** Whether a person wrote to this agent in Omnigent. The log can say yes at any time. No is a claim, so it needs
   * all items once more from the beginning, after the end, and each of them has to be understood. Whatever is not
   * sure leaves it unknown. */
  async people(file, notes, there) {
    if (notes.steered !== undefined || !notes.isConfirmed || !this.isSettled(notes)) return;
    const { session, host, runner, isUnsure, demands: { message } } = notes;
    try {
      const isRefused = await this.commands(there, file, notes) === "refused";
      const now = isRefused && !isUnsure && runner && await there.see(session);
      let isClear = now && isQuiet(now, notes) && !now.pending_inputs.length
        && await there.isAlone(session, host, runner);
      let own = 0;
      for (let page; !notes.steered && !page?.isWhole;) {
        page = await there.since(session, page?.data.at(-1).id);
        if (!page?.data.length) return;
        const authors = page.data.map((one) => authorOf(one, message));
        if (authors.includes("person")) file.add(notes, { steered: true });
        isClear &&= !page.isBroken && !authors.includes(null);
        own += authors.filter((one) => one === "orchard").length;
      }
      if (!notes.steered && isClear && own === 1) file.add(notes, { steered: false });
    } catch (error) {
      if (!isNoAnswer(error)) throw error;
    }
  }

  /** Ask this before a question to Omnigent, never after its answer. That can take long, and what came meanwhile is
   * not in it. */
  isSettled({ ended }) {
    return Date.now() - ended >= this.settlesWithin;
  }

  /** Omnigent has no lines any more. */
  gone(file, notes) {
    if (notes.over && notes.final === undefined) file.add(notes, { final: END });
    return NO_MORE;
  }

  /** The last lines. The end that is known does not wait for them, and Orchard asks again for a while. */
  async rest(ask, file, notes) {
    const { item, isGap } = this.place(ask, notes), nothing = { lines: [], item, isGap };
    if (!notes.session && notes.final === undefined) file.add(notes, { final: "" });
    if (!notes.session) return { ...nothing, item: "" };
    const isLast = this.isLast(item, notes);
    if (isLast && (notes.steered !== undefined || !notes.isConfirmed)) return nothing;
    try {
      const there = await this.signedIn({ notes });
      there.hurry(READS_WITHIN);
      const read = isLast ? nothing : await this.read(ask, file, notes, there);
      await this.people(file, notes, there);
      return read;
    } catch (error) {
      if (!isNoAnswer(error)) throw error;
      return nothing;
    }
  }

  /** Before anything is cut, or a half of one could get by. What the room holds is from the start of the run. If
   * Codex is signed in anew since then, nobody knows any more what to hide. */
  hide(notes) {
    const { to } = this, its = tried(() => codex.signIn()).value?.secrets ?? [];
    if (notes && notes.codex !== hash(its)) return hideAll;
    return hider([to.refresh, this.lasting.access(to)?.token, ...its].filter(Boolean));
  }

  start({ session, server, demands }) {
    const text = session ? `This run is "${titled(demands)}" in Omnigent: ${server}/c/${encodeURIComponent(session)}`
      : "Omnigent never named a session for this run.";
    return { kind: "orchard", sent: false, text };
  }

  seen(ask, notes, state, read) {
    const { own, at, told } = this.place(ask, notes), isStarted = state.is !== "prepared";
    // Orchard takes no null here.
    const asked = notes.model ?? label(notes.demands?.model);
    return {
      is: "seen", thread: notes.session ?? null, state,
      facts: {
        model: null, ...isStarted && asked && { asked }, effort: null, tokens: null,
        context: null, agents: null, commands: null, steered: notes.steered ?? null,
      },
      lines: isStarted ? [...own.slice(told), ...read.lines] : [],
      missing: read?.isGap ? "lines" : "nothing",
      next: isStarted ? at(read.item) : "0",
      last: state.is === "over" && this.isLast(read.item, notes),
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
      const there = await this.signedIn({ notes });
      for (const end = Date.now() + GONE_WITHIN; await there.isThere(notes.host); await sleep(LOOK_AGAIN)) {
        if (Date.now() > end) throw new Unfit("Omnigent still sees the room of this run.");
      }
      // The answer with its number can be lost. The room's own number finds it then.
      const session = notes.session ?? await there.find(notes.host);
      if (session) await there.close(session);
    }
    file.add(notes, { nothing: true });
    return { left: "nothing" };
  }
}

const isNoAnswer = (error) => [Away, SignedOut, Declined].some((kind) => error instanceof kind);

// Some lines can be missing, and no other comes.
const NO_MORE = { lines: [], item: END, isGap: true };

const LOSS = {
  kind: "problem", sent: false,
  text: "Omnigent had lost the room of this run and has it again. The agent can have gone on meanwhile.",
};

// How Omnigent tells what Codex may do now. Whoever has the session open there can change it.
const AS_SET = JSON.stringify([
  'default_permissions="orchard"', 'approval_policy="never"', 'approvals_reviewer="user"',
].flatMap((one) => ["-c", one]));
const isAsSet = (args) => !args?.length || JSON.stringify(args) === AS_SET;

const titled = ({ title }) => `Orchard: ${cut(title, 80) ?? "a run"}`;

const failed = (detail) => ({ is: "failed", because: "unknown", detail });
const OPENED = failed("Somebody ran a command with ! in Omnigent, and nothing shows that it was refused. It ran beside "
  + "Codex's sandbox and could read both sign-ins in the room, so this run ended.");

/** What no run may go on with. */
function forbidden(there, now) {
  if (!isAsSet(now.terminal_launch_args)) {
    return failed("Somebody changed in Omnigent what Codex may do there, so this run ended.");
  }
  try {
    refuseAdmin(there);
  } catch (error) {
    if (error instanceof SignedOut) return failed(`This run ended. ${error.message}`);
    throw error;
  }
  return null;
}

/** The clock of the computer, which can be set, and the time since it started. */
const clocks = () => [Date.now(), Math.round(uptime() * 1000)];

/** Whether nothing waits for a person, and nothing of one waits or got lost. Orchard's own message can wait. */
const isQuiet = (now, { demands: { message } }) => {
  const { status, pending_inputs: said } = now;
  const rest = [now.pending_elicitations, now.dropped_pending_inputs, now.failed_inputs];
  return status !== "waiting" && JSON.stringify(rest) === "[[],0,[]]"
    && Array.isArray(said) && said.length < 2 && said.every((one) => words({ content: one?.content }) === message);
};

const isIdle = ({ status, background_task_count: tasks, background_work_running: works, pending_inputs: said }) =>
  ["idle", "failed"].includes(status) && !tasks && !works && !said?.length;

// Codex's own turns have such a number. What Omnigent adds itself has another one.
const isOfATurn = (one) => isMessage(one) || one.response_id?.startsWith("codex_");

/** Of the turn that answers Orchard's message, by its own last words. Somebody can have written more in
 * Omnigent since. Null if that says nothing clear. */
function endOf({ status, last_task_error: error }, turn, items, hide) {
  const its = items.filter(({ response_id: one }) => one === turn);
  const at = its.findIndex(isMessage), last = its[at]?.role === "assistant" ? its[at] : null;
  // Codex marks its answer as the last one. An older model may not, and then nothing may follow it.
  if (last?.interrupted) return { is: "interrupted" };
  if (last?.phase === "final_answer") return { is: "completed" };
  // Omnigent does not say which turn failed. It was this one only if nothing of another came after it.
  if ((error || status === "failed") && items.find(isOfATurn)?.response_id === turn) return failure(error, its, hide);
  // At the end of a turn Omnigent adds what changed in the folder.
  const isDone = its.slice(0, at).every(({ type, name }) => type !== "function_call" || name === "turn_diff");
  return last && !last.phase && isDone ? { is: "completed" } : null;
}

function failure(error, its, hide) {
  // It can say that something failed a moment before it says why there.
  const said = error ?? its.find(({ type }) => type === "error");
  const text = said?.message, detail = cut(hide(text), 1000) ?? "Omnigent names no reason.";
  // Codex's own words, before anything of them is hidden. Omnigent hands on no kind, and no time.
  if (typeof text === "string" && /usage limit/i.test(text)) {
    return { is: "failed", because: "usage_limit", resets: null, detail };
  }
  return { is: "failed", because: "unknown", detail };
}

/** Omnigent has questions, too. As long as this plugin cannot tell them apart, the owner decides. */
function wish(one, hide) {
  const { elicitation_id: id = null, params } = one, said = params?.message ?? one.message ?? null;
  return {
    // Two without a number are the same only if they say the same.
    id: id === null ? hash(id, said) : hash(id), for: "permission",
    text: cut(hide(said)) ?? "Omnigent waits for a decision and does not say for which.",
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

// Only the trials name other times.
const { values } = parseArgs({ options: { "ready-within": { type: "string" }, "settles-within": { type: "string" } } });
const time = (name, usual) => Number(values[name] ?? usual);
// One process answers one call, so whatever a later one needs is in the notes.
const line = await new Promise((done) => createInterface({ input: process.stdin }).once("line", done));
const ask = JSON.parse(line);
within(TIMES[ask.call] ?? TIMES.look);
const runner = new Runner(time("ready-within", READY_WITHIN), time("settles-within", SETTLES_WITHIN));
const reply = await runner.reply(ask);
await new Promise((done) => process.stdout.write(`${JSON.stringify({ call: ask.call, ...reply })}\n`, done));
// An idle connection would keep the process.
process.exit();
