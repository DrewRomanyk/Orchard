// Runs one agent in T3 Code for Orchard. It speaks the runner contract, format 1.
//
// All it knows about a run is in that run's notes, so it can die at any moment. What it is about
// to do, it writes down first. One process at a time reads the notes, decides, writes and acts.
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { end } from "./leftovers.mjs";
import { cut, endOf, isOpen, MOST_READ, permission, question, take } from "./log.mjs";
import { alone, Busy, hash, identity, Lasting, Notes, Unfit } from "./notes.mjs";
import manifest from "./runner.json" with { type: "json" };
import { Away, Declined, installation, providers, server, SignedOut, T3 } from "./t3.mjs";

// How long a call waits for another one of the same run. A stop waits until a look has closed
// the thread.
const PATIENCE = 300, STOP_PATIENCE = 3000;
const LOOK_AGAIN = 250;
// After its start T3 Code goes on with what it cut off. Until then nobody knows if it will.
const GOES_ON_WITHIN = 15_000;
// How long an archived thread takes at most to end its agent.
const ENDS_WITHIN = 3000;
// How each agent tool names the effort in T3 Code.
const EFFORT = { codex: "reasoningEffort", antigravity: "thought_level" };
const ALLOWED = ["codex", "antigravity"], NOT_YET = ["claudeAgent"];
const PAYS = { chatgpt: "chatgpt_plan", "oauth-personal": "google_plan", apiKey: "api_key" };
// Only the thread of this run gets Orchard's tools. A project's tools go to all of its threads.
const LAUNCHER = '[ "$T3CODE_THREAD_ID" = "$0" ] && exec "$@"; '
  + 'echo "These tools belong to another thread." >&2; exit 78';
const ABOUT = "It runs in your T3 Code, with your own setup and full access: it is not in a "
  + "sandbox, asks for nothing, and can use your files, your logins and this network. It also "
  + "gets the tools of T3 Code, with which it can start other threads. T3 Code adds its own "
  + "instructions, and saves checkpoints in the Git of the run's folder. After a restart T3 Code "
  + "goes on with a run by itself. A program that hides from its agent can outlive a stop, and "
  + "the owner is asked about that each time. What the agent reads goes to ";
const GOES_TO = { codex: "OpenAI.", antigravity: "Google.", claudeAgent: "Anthropic." };

class Runner {
  constructor(alsoAllowed) {
    this.lasting = new Lasting();
    this.allowed = [...ALLOWED, ...alsoAllowed];
  }

  async reply(ask) {
    try {
      if (ask.call === "describe") return await this.describe();
      if (ask.call === "look") return await this.waitForNews(ask);
      const patience = ask.call === "stop" ? STOP_PATIENCE : PATIENCE;
      return await alone(ask.files, patience, () => this[ask.call](ask, new Notes(ask)));
    } catch (error) {
      return this.unsure(ask.call, error);
    }
  }

  unsure(call, error) {
    const starts = ["prepare", "go"].includes(call);
    const because = error instanceof Away ? "unreachable" : "other";
    let why = error.message;
    if (error instanceof Busy) why = "Another call for this run is still at work.";
    else if (error instanceof Declined) why = `T3 Code refused: ${cut(why, 900) ?? "no reason"}`;
    else if (!(error instanceof Away || error instanceof Unfit)) throw error;
    if (call === "stop") return { left: "unknown", because, why };
    const didNothing = [Unfit, Declined, SignedOut].some((kind) => error instanceof kind);
    if (starts && didNothing) return { is: "refused", why };
    return { is: call === "look" ? "unseen" : "unknown", why };
  }

  /** The sign-in is only ever used for the T3 Code that it was made for. */
  t3(expected) {
    const { token, installation: signedIn, why } = this.lasting.signIn();
    if (why) throw new SignedOut(why);
    if (signedIn !== installation() || (expected && expected !== signedIn)) {
      throw new SignedOut("This is another T3 Code than the one that Orchard is signed in to.");
    }
    this.connection ??= new T3(token);
    return this.connection;
  }

  // Accounts.

  async describe() {
    let offers = [], trouble = null;
    try {
      const t3 = this.t3();
      offers = (await t3.call("orchestrator_capabilities")).providers;
      await this.sweep(t3);
    } catch (error) {
      if (!(error instanceof Away || error instanceof Declined)) throw error;
      trouble = { is: error instanceof SignedOut ? "no" : "unknown", why: error.message };
    }
    const accounts = this.accounts().map(({ provider, ...account }) => ({
      ...account, ready: this.ready(provider, offers, trouble),
    }));
    return { format: 1, name: "T3 Code", version: manifest.version, accounts };
  }

  accounts() {
    return providers().filter(({ driver }) => [...this.allowed, ...NOT_YET].includes(driver))
      .map((provider) => {
        const { instanceId, driver, displayName, version, auth = {} } = provider;
        // Whoever is signed in, and who pays, is part of the ID, so a change is a new account.
        const who = [auth.type, auth.email, auth.workspaceId].map((part) => part ?? null);
        return {
          provider, id: `t3-${hash(installation(), instanceId, driver, ...who)}`,
          name: `${cut(displayName, 100)?.trim() ?? driver} in T3 Code`,
          version: cut(version, 100)?.trim() ?? null,
          pays: PAYS[auth.type] ?? "unknown", reach: "own_logins",
          about: ABOUT + (GOES_TO[driver] ?? "nobody that T3 Code names."),
          can: {
            ownTools: "yes", cleanSetup: "no", ownerSetup: "yes", sandbox: "no", model: "yes",
            effort: EFFORT[driver] ? "yes" : "no", seesSent: "no", confirmStop: "no",
            goesOn: "yes",
          },
          calls: ["answer"],
        };
      });
  }

  ready({ instanceId, driver }, offers, trouble) {
    if (NOT_YET.includes(driver)) {
      return { is: "no", why: "The owner has not allowed this one through T3 Code yet." };
    }
    if (trouble) return trouble;
    const offer = offers.find((one) => one.providerInstanceId === instanceId);
    const why = offer ? cut(offer.constraints?.join(" "), 1000) : "T3 Code does not offer it now.";
    return why ? { is: "no", why } : { is: "yes" };
  }

  /** What T3 Code has to be told to get what was asked for. Refuses what it cannot promise. */
  async selection(t3, ask) {
    const account = this.accounts().find((one) => one.id === ask.account);
    if (!account) throw new Unfit("There is no such account now.");
    const { pays, reach, can, provider: { instanceId, driver } } = account;
    if (pays !== ask.pays) throw new Unfit("Somebody else pays than the owner confirmed.");
    if (reach !== ask.reach) throw new Unfit("It reaches more than the owner confirmed.");
    const wanted = {
      cleanSetup: ask.setup === "clean", ownerSetup: ask.setup === "owner",
      sandbox: ask.sandbox, model: ask.model, effort: ask.effort,
    };
    for (const [ability, isWanted] of Object.entries(wanted)) {
      if (isWanted && can[ability] !== "yes") {
        throw new Unfit(`This runner cannot promise ${ability}.`);
      }
    }
    const search = ask.model ? { search: ask.model } : {};
    const offers = (await t3.call("orchestrator_capabilities", search)).providers;
    const ready = this.ready(account.provider, offers, null);
    if (ready.is !== "yes") throw new Unfit(ready.why);
    const { models } = offers.find((one) => one.providerInstanceId === instanceId);
    const model = ask.model ? models.find((one) => one.id === ask.model) : models[0];
    if (!model) throw new Unfit("T3 Code does not offer this model.");
    const efforts = model.options?.find((option) => option.id === EFFORT[driver])?.values;
    if (ask.effort && !efforts?.includes(ask.effort)) {
      throw new Unfit("This model does not have this effort.");
    }
    const options = ask.effort && { options: { [EFFORT[driver]]: ask.effort } };
    return { instanceId, model: model.id, ...options };
  }

  // Starting.

  async prepare(ask, file) {
    const notes = file.exist() ? file.read() : null;
    if (notes?.closed) throw new Unfit("This run is closed.");
    if (notes && hash(notes.demands) !== hash(ask)) {
      throw new Unfit("This run was prepared for something else.");
    }
    if (notes?.ready) return { is: "prepared" };
    const t3 = this.t3(notes?.installation);
    const modelSelection = await this.selection(t3, ask);
    const now = notes ?? {};
    const { folder, tools: { program, args } } = ask.place;
    if (!notes) file.add(now, { demands: ask, installation: installation() });
    const title = `Orchard: ${cut(ask.title, 80) ?? "a run"} (${hash(ask.run).slice(0, 6)})`;
    const project = {
      files: ask.files, parent: identity(dirname(ask.files)), folder, title,
      installation: now.installation,
    };
    if (!now.project) {
      this.lasting.keep(ask.run, project);
      file.add(now, { project: await this.project(t3, project) });
    }
    this.lasting.keep(ask.run, { ...project, id: now.project });
    if (!now.thread) {
      // Without a message it starts nothing. A second one, from another sign-in, stays empty.
      const { threadId } = await t3.call("t3_thread_launch", {
        projectId: now.project, title: cut(ask.title, 200) ?? "A run of Orchard", modelSelection,
        runtimeMode: "full-access", clientRequestId: `orchard-${ask.run}`,
      });
      file.add(now, { thread: threadId });
    }
    this.lasting.keep(ask.run, { ...project, id: now.project, thread: now.thread });
    await t3.call("t3_mcp_server_update", {
      projectId: now.project, name: "orchard",
      server: { command: "/bin/sh", args: ["-c", LAUNCHER, now.thread, program, ...args] },
    });
    file.add(now, { ready: true });
    return { is: "prepared" };
  }

  /** T3 Code takes each folder only once, so an earlier try can only be found again. */
  async project(t3, { folder, title }) {
    const { projects } = await t3.call("t3_project_list");
    const known = projects.find((one) => one.workspaceRoot === folder);
    if (known && known.title !== title) {
      throw new Unfit("This folder already belongs to another project in T3 Code.");
    }
    if (known) return known.id;
    return (await t3.call("t3_project_create", { title, workspaceRoot: folder })).id;
  }

  async go(ask, file) {
    const notes = file.read();
    if (notes.went || notes.closed || !notes.ready) {
      throw new Unfit("It cannot start, or not again.");
    }
    const t3 = this.t3(notes.installation);
    await this.selection(t3, notes.demands);
    const now = await this.see(t3, notes);
    if (!now || now.archived || now.last) {
      throw new Unfit("Somebody used or closed its thread in T3 Code before the start.");
    }
    file.add(notes, { went: true });
    try {
      await t3.call("t3_thread_send", {
        threadId: notes.thread, message: notes.demands.message,
        clientRequestId: `orchard-go-${ask.run}`,
      });
    } catch (error) {
      if (error instanceof SignedOut) throw error;
      if (error instanceof Declined && await this.neverRan(t3, notes)) throw error;
      throw new Away(`The start got no clear answer. ${cut(error.message, 900) ?? ""}`);
    }
    return { is: "started" };
  }

  /** Only a thread that is there and has no run proves it. A look that fails proves nothing. */
  async neverRan(t3, notes) {
    try {
      const now = await this.see(t3, notes);
      return Boolean(now) && !now.last;
    } catch {
      return false;
    }
  }

  // Watching.

  /** It holds the run only while it looks, so a stop gets past it. */
  async waitForNews(ask) {
    const until = Date.now() + ask.wait;
    for (let first; ;) {
      const now = await alone(ask.files, PATIENCE, () => this.look(ask, new Notes(ask)));
      const news = JSON.stringify(now);
      first ??= news;
      if (news !== first || now.is !== "seen" || now.lines.length || Date.now() >= until) {
        return now;
      }
      await sleep(Math.min(LOOK_AGAIN, Math.max(1, until - Date.now())));
    }
  }

  async look(ask, file) {
    const notes = file.read();
    if (!notes.went && !notes.closed) return this.seen(notes, { is: "prepared" });
    if (notes.nothing || !notes.thread) return this.over(notes, { is: "interrupted" });
    const t3 = this.t3(notes.installation);
    let now = await this.see(t3, notes);
    if (!notes.over) {
      if (now && !notes.closed) {
        if (!now.last) throw new Away("The start can still be on its way.");
        if (this.mayGoOn(now)) throw new Away("T3 Code was cut off and may still go on with it.");
        const wishes = await this.wishes(t3, now);
        if (wishes.length) return this.log(t3, ask, notes, now, { is: "waiting", on: wishes });
        if (this.isBusy(now) && !now.archived) {
          return this.log(t3, ask, notes, now, { is: "working" });
        }
      }
      now = await this.shut(t3, file, notes, now);
      if (now && !now.archived) return this.log(t3, ask, notes, now, { is: "working" });
      const end = this.end(notes, now);
      file.add(notes, { over: { end, until: now?.items.at(-1)?.position ?? -1 } });
    }
    return now ? this.log(t3, ask, notes, now) : this.over(notes, notes.over.end);
  }

  /** The thread as it is now, with its newest items. Null if somebody deleted it. */
  async see(t3, { thread: threadId }) {
    let told;
    try {
      told = await t3.call("t3_thread_read", {
        threadId, view: "activity", limit: 100, runLimit: 50, maxCharsPerItem: MOST_READ,
      });
    } catch (error) {
      if (error.code === "thread_not_found") return null;
      throw error;
    }
    const runs = told.recentRuns.toSorted((one, other) => one.ordinal - other.ordinal);
    const items = told.items.toSorted((one, other) => one.position - other.position);
    return { ...told.thread, runs, last: runs.at(-1), items };
  }

  /** T3 Code wakes the agent when a helper or a command in the background is done. So its turn is
   * not over before that, also if it stopped talking. */
  isBusy({ last, pendingBackgroundTasks }) {
    return isOpen(last) || pendingBackgroundTasks?.length > 0;
  }

  /** What T3 Code cut off when it ended, it goes on with soon after its next start, or never. */
  mayGoOn({ last, archived }) {
    if (archived || last.status !== "cancelled") return false;
    const cutOff = Date.parse(last.completedAt) || 0;
    return Date.now() - Math.max(server().since, cutOff) < GOES_ON_WITHIN;
  }

  async wishes(t3, { threadId, items, pendingRequestCount, pendingQuestionRequestIds: ids }) {
    if (!pendingRequestCount) return [];
    const asked = items.filter((item) => item.status === "waiting");
    const wishes = asked.filter((item) => item.type === "approval_request").map(permission);
    for (const { wish } of await this.questions(t3, threadId, ids)) wishes.push(wish);
    if (wishes.length) return wishes.slice(0, 50);
    const text = "T3 Code waits for something that it does not name.";
    return [{ id: hash(asked[0]?.itemId ?? null), for: "permission", text }];
  }

  async questions(t3, threadId, ids = []) {
    const found = [];
    for (const requestId of ids) {
      const request = { action: "read", threadId, requestId };
      found.push({ requestId, ...question(await t3.call("t3_pending_request", request)) });
    }
    return found;
  }

  /** After this T3 Code can never go on with the thread. Returns how it is from then on.
   *
   * It refuses while a helper of the agent still works, because it wakes the agent after that. A
   * run that Orchard did not stop is then not over. In one that it did stop, the helpers end. */
  async shut(t3, file, notes, now) {
    if (now && !now.archived) {
      // Archiving ends an agent that still runs, and T3 Code then calls that a failure.
      const { last } = now, known = last && !this.isBusy(now) && last.status !== "cancelled";
      file.add(notes, { before: known ? { run: last.runId, end: endOf(last, now.items) } : null });
      for (const until = Date.now() + ENDS_WITHIN; ;) {
        const refused = await this.archive(t3, notes.thread);
        now = await this.see(t3, notes);
        if (!now || now.archived || !notes.closed) break;
        if (Date.now() > until) throw refused ?? new Away("T3 Code did not close the thread.");
        await t3.call("t3_thread_interrupt", { threadId: notes.thread, stop: true });
        await sleep(100);
      }
      if (now && !now.archived) return now;
    }
    const until = Date.now() + ENDS_WITHIN;
    const ends = () => now?.last && isOpen(now.last);
    while (ends() && Date.now() < until) {
      await sleep(50);
      now = await this.see(t3, notes);
    }
    if (ends()) throw new Away("T3 Code is still ending the agent.");
    return now;
  }

  /** Somebody else may have been faster, so a refusal means nothing by itself. */
  async archive(t3, threadId) {
    try {
      await t3.call("t3_thread_organize", { threadId, action: "archive" });
      return null;
    } catch (error) {
      if (error instanceof Declined) return error;
      throw error;
    }
  }

  end({ before }, now) {
    if (!now) return { is: "unknown" };
    if (before && before.run === now.last?.runId) return before.end;
    return { is: now.last?.status === "completed" ? "completed" : "interrupted" };
  }

  async log(t3, ask, notes, now, state) {
    const { after } = ask, { over } = notes, newest = now.items.at(-1)?.position ?? -1;
    const place = /^(-1|\d{1,15})$/.test(after ?? "-1") ? Number(after ?? -1) : null;
    const known = place !== null && place <= (over?.until ?? newest);
    const { items } = await t3.call("t3_thread_read", {
      threadId: notes.thread, view: "activity", afterPosition: known ? place : -1, limit: 100,
      maxCharsPerItem: MOST_READ,
    });
    const first = now.runs[0]?.runId;
    const news = items.filter((item) => item.position <= (over?.until ?? Infinity));
    const taken = take(news, first, Boolean(over));
    const told = {
      lines: taken.lines, missing: known ? "nothing" : "lines",
      next: String(taken.place ?? (known ? place : -1)),
    };
    const turn = first ?? null;
    if (!over) return this.seen(notes, { ...state, turn }, told, now);
    return this.seen(notes, { is: "over", turn, end: over.end }, {
      ...told, last: Number(told.next) === over.until,
    }, now);
  }

  /** The end of a run without a thread to read. */
  over(notes, end) {
    const until = String(notes.over?.until ?? -1);
    const told = { missing: until === "-1" ? "nothing" : "lines", next: until, last: true };
    return this.seen(notes, { is: "over", turn: null, end }, told);
  }

  seen(notes, state, told, now) {
    const tasks = now?.pendingBackgroundTasks, helps = (task) => task.kind === "subagent";
    const facts = {
      effort: null, tokens: null, context: null,
      agents: tasks?.filter(helps).length ?? null,
      commands: tasks?.filter((task) => !helps(task)).length ?? null,
    };
    return {
      is: "seen", thread: notes.thread ?? null, state,
      facts: { model: now?.last?.executedModel ?? null, ...facts },
      lines: [], missing: "nothing", next: "-1", last: false, ...told,
    };
  }

  async answer(ask, file) {
    const notes = file.read(), t3 = this.t3(notes.installation);
    const now = notes.closed || notes.over ? null : await this.see(t3, notes);
    if (now?.pendingRequestCount && now.runs[0]?.runId === ask.turn) {
      const open = await this.questions(t3, notes.thread, now.pendingQuestionRequestIds);
      const asked = open.find(({ wish }) => wish.id === ask.question && wish.text === ask.text);
      // T3 Code also takes what a question does not offer, and the agent then hears nothing.
      const answers = asked?.answers?.(ask.answer);
      if (answers) {
        try {
          const { requestId } = asked;
          const request = { action: "respond", threadId: notes.thread, requestId, answers };
          await t3.call("t3_pending_request", request);
          return { is: "taken" };
        } catch (error) {
          if (!(error instanceof Declined)) throw error;
        }
      }
    }
    return { is: "outdated" };
  }

  // Ending.

  async stop(ask, file) {
    const notes = file.read();
    if (notes.nothing) return { left: "nothing" };
    if (!notes.closed) file.add(notes, { closed: true });
    const t3 = this.t3(notes.installation);
    // Going is written down before it is tried, so without that note no start is on its way.
    if (!notes.went && await this.undo(t3, file, notes)) {
      file.add(notes, { nothing: true });
      return { left: "nothing" };
    }
    if (notes.thread) await this.shut(t3, file, notes, await this.see(t3, notes));
    const threads = await this.helpers(t3, file, notes);
    const left = await end([notes.thread, ...threads].filter(Boolean));
    if (left.length) {
      const names = left.map(({ pid, program }) => `${program} (${pid})`).join(", ");
      return { left: "something", why: cut(`Still running: ${names}`, 1000) };
    }
    return {
      left: "unknown", because: "detached",
      why: "T3 Code closed the thread for good, and nothing of it is in sight. A program that "
        + "hid from its agent would not be seen.",
    };
  }

  /** Takes back what was prepared. True if nothing ever ran in it and all of it is gone. If
   * something is gone before this deletes it, somebody could have used it, and nobody knows. */
  async undo(t3, file, notes) {
    const made = this.lasting.project(notes.run);
    const project = made && await this.find(t3, made);
    if (notes.undoing && !project) return true;
    if (notes.project && !project) return false;
    if (notes.thread) {
      let now = await this.see(t3, notes);
      if (now && !now.last && !now.archived) {
        await this.archive(t3, notes.thread);
        now = await this.see(t3, notes);
      }
      if (!now?.archived || now.last) return false;
    }
    if (!project) return true;
    if ((await this.open(t3, project.id)).some((one) => one.latestRunId)) return false;
    file.add(notes, { undoing: true });
    await t3.call("t3_project_delete", { projectId: project.id, force: true });
    return !await this.find(t3, made);
  }

  /** An agent can start threads of its own next to its own one. They belong to the run. */
  async helpers(t3, file, notes) {
    const threads = new Set(notes.helpers);
    if (!notes.project) return [];
    for (const until = Date.now() + ENDS_WITHIN; ;) {
      const open = (await this.open(t3, notes.project)).map((one) => one.threadId);
      if (!open.length) return [...threads];
      for (const threadId of open) threads.add(threadId);
      file.add(notes, { helpers: [...threads] });
      let refused;
      for (const threadId of open) refused = await this.archive(t3, threadId) ?? refused;
      // An agent could start new ones faster than they end.
      if (Date.now() > until) throw refused ?? new Away("The agent's own threads do not end.");
      if (refused) await sleep(100);
    }
  }

  /** The threads of a project that are not archived. */
  async open(t3, projectId) {
    try {
      const which = { projectId, includeSubagents: true, limit: 100 };
      return (await t3.call("t3_thread_list", which)).threads;
    } catch (error) {
      // Only a project that is gone has none. Any other refusal says nothing about them.
      const { projects } = await t3.call("t3_project_list");
      if (error instanceof Declined && !projects.some((one) => one.id === projectId)) return [];
      throw error;
    }
  }

  // Tidying up.

  /** The files of a run are gone, so nobody can follow or stop it any more. */
  async sweep(t3) {
    const here = installation();
    const orphans = this.lasting.orphans().filter((made) => made.installation === here);
    for (const made of orphans.slice(0, 5)) {
      try {
        await this.tidy(t3, made);
      } catch (error) {
        // One that T3 Code refuses keeps no account from being offered.
        if (!(error instanceof Declined)) throw error;
      }
    }
  }

  /** What is not closed yet is only closed. The project then goes at the next start. */
  async tidy(t3, made) {
    const project = await this.find(t3, made);
    if (project) {
      const open = await this.open(t3, project.id);
      for (const { threadId } of open) {
        if (await this.archive(t3, threadId)) {
          await t3.call("t3_thread_interrupt", { threadId, stop: true });
        }
      }
      const now = made.thread && !open.length ? await this.see(t3, made) : null;
      if (open.length || (now && (!now.archived || (now.last && isOpen(now.last))))) return;
      await t3.call("t3_project_delete", { projectId: project.id, force: true });
    }
    this.lasting.forget(made.run);
  }

  /** Only what this plugin made. If its ID was not noted in time, the title tells. */
  async find(t3, { folder, title, id }) {
    const { projects } = await t3.call("t3_project_list");
    return projects.find((one) => one.workspaceRoot === folder
      && (id ? one.id === id : one.title === title));
  }
}

const { values } = parseArgs({
  options: { "also-allow": { type: "string", multiple: true } },
});
// One process answers one call, so whatever a later one needs is in the notes.
const line = await new Promise((done) => createInterface({ input: process.stdin }).once("line", done));
const ask = JSON.parse(line);
const reply = await new Runner(values["also-allow"] ?? []).reply(ask);
const answer = JSON.stringify({ call: ask.call, ...reply });
await new Promise((done) => process.stdout.write(answer + "\n", done));
// An idle connection to T3 Code would keep the process.
process.exit();
