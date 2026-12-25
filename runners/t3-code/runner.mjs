// Runs one agent in T3 Code for Orchard. It speaks the runner contract, format 1.
//
// All it knows about a run is in that run's notes, so it can die at any moment. What it is about
// to do, it writes down first. One process at a time reads the notes, decides, writes and acts.
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { cut, label } from "./clean.mjs";
import { end } from "./leftovers.mjs";
import {
  endOf, isFromNobody, isFromSomebody, isOpen, MOST_READ, permission, question, take,
} from "./log.mjs";
import { alone, Busy, hash, identity, Lasting, Notes, Unfit } from "./notes.mjs";
import manifest from "./runner.json" with { type: "json" };
import {
  Away, Declined, everyThread, Foreign, installation, providers, server, SignedOut, Slow, Strange,
  T3,
} from "./t3.mjs";

// How long a call waits for another one of the same run. A stop waits until a look has closed
// the thread.
const PATIENCE = 300, STOP_PATIENCE = 3000;
const LOOK_AGAIN = 250;
// After its start T3 Code goes on with what it cut off. Until then nobody knows if it will.
const GOES_ON_WITHIN = 15_000;
// How long an archived thread takes at most to end its agent, and how long a stop goes on while no
// thread closes.
const ENDS_WITHIN = 3000;
// How long the last reading of a thread takes at most, and how old this process may be when it begins.
// Orchard waits 10 seconds for a look, and this may not hold up the answer how the run ended.
const READS_WITHIN = 3000, READS_BEFORE = 5000;
// How each agent tool names the effort in T3 Code.
const EFFORT = { codex: "reasoningEffort", antigravity: "thought_level", claudeAgent: "effort" };
// Those that Orchard can ask for. T3 Code has more.
const EFFORTS = ["low", "medium", "high"];
const effortsOf = (model, driver) =>
  model.options?.find((option) => option.id === EFFORT[driver])?.values ?? [];
// What the contract takes as the name of a model, and how many of them.
const A_MODEL = /^(?!-)[!-~]{1,200}$/, MOST_MODELS = 100;
const OFFERED = ["codex", "antigravity", "claudeAgent"];
// Nobody tried yet if the questions of Claude Code arrive as questions and not as permissions.
const ANSWERS = ["codex", "antigravity", "acpRegistry"];
const PAYS = { chatgpt: "chatgpt_plan", "oauth-personal": "google_plan", apiKey: "api_key" };
// Only the thread of this run gets Orchard's tools. A project's tools go to all of its threads.
const LAUNCHER = '[ -n "$0" ] && [ "$T3CODE_THREAD_ID" = "$0" ] && exec "$@"; '
  + 'echo "These tools belong to another thread." >&2; exit 78';
const ABOUT = "It runs in your T3 Code, with your own setup and full access: it is not in a "
  + "sandbox, asks for nothing, and can use your files, your logins and this network. It also "
  + "gets the tools of T3 Code, with which it can start other threads. T3 Code adds its own "
  + "instructions, and saves checkpoints in the Git of the run's folder. After a restart T3 Code "
  + "goes on with a run by itself. A program that hides from its agent can outlive a stop, and "
  + "the owner decides once whether that is fine. What the agent reads goes to ";
const GOES_TO = {
  codex: "OpenAI.", antigravity: "Google.",
  claudeAgent: "Anthropic, or to wherever your own settings of Claude Code send it.",
};

// T3 Code names the plan itself for Claude, such as "Claude Max".
const whoPays = (type) => {
  if (typeof type !== "string") return "unknown";
  if (Object.hasOwn(PAYS, type)) return PAYS[type];
  return /^Claude \w/.test(type) ? "claude_plan" : "unknown";
};

class Runner {
  constructor(alsoOffered) {
    this.lasting = new Lasting();
    this.offered = [...OFFERED, ...alsoOffered];
  }

  async reply(ask) {
    try {
      if (ask.call === "describe") return await this.describe();
      if (ask.call === "models") return await this.models(ask);
      if (ask.call === "look") return await this.waitForNews(ask);
      const patience = ask.call === "stop" ? STOP_PATIENCE : PATIENCE;
      return await alone(ask.files, patience, () => this[ask.call](ask, new Notes(ask)));
    } catch (error) {
      return this.unsure(ask.call, error);
    }
  }

  unsure(call, error) {
    const starts = ["prepare", "go"].includes(call);
    const answers = error instanceof Strange || error instanceof Slow;
    const isAway = error instanceof Away && !answers;
    const because = isAway ? "unreachable" : "other";
    let why = error.message;
    if (error instanceof Busy) why = "Another call for this run is still at work.";
    else if (error instanceof Declined) why = `T3 Code refused: ${cut(why, 900) ?? "no reason"}`;
    else if (!(error instanceof Away || error instanceof Unfit)) throw error;
    if (call === "stop") return { left: "unknown", because, why };
    const didNothing = [Unfit, Declined, SignedOut, Foreign].some((kind) => error instanceof kind);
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
    return this.connection.begin();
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
    const accounts = this.accounts().slice(0, 50).map(({ provider, ...account }) => ({
      ...account, ready: this.ready(provider, offers, trouble),
    }));
    return { format: 1, name: "T3 Code", version: manifest.version, accounts };
  }

  accounts() {
    return providers().filter(({ driver }) => this.offered.includes(driver))
      .map((provider) => {
        const { instanceId, driver, displayName, version } = provider, auth = provider.auth ?? {};
        // Whoever is signed in, and who pays, is part of the ID, so a change is a new account.
        const who = [auth.type, auth.email, auth.workspaceId].map((part) => part ?? null);
        return {
          provider, id: `t3-${hash(installation(), instanceId, driver, ...who)}`,
          name: `${label(displayName, 100) ?? driver} in T3 Code`,
          version: label(version, 100),
          pays: whoPays(auth.type), reach: "own_logins",
          about: ABOUT + (GOES_TO[driver] ?? "nobody that T3 Code names."),
          can: {
            ownTools: "yes", cleanSetup: "no", ownerSetup: "yes", sandbox: "no", model: "yes",
            effort: EFFORT[driver] ? "yes" : "no", seesSent: "no", confirmStop: "no",
            goesOn: "yes",
          },
          calls: ANSWERS.includes(driver) ? ["models", "answer"] : ["models"],
        };
      });
  }

  ready({ instanceId }, offers, trouble) {
    if (trouble) return trouble;
    const offer = offers.find((one) => one.providerInstanceId === instanceId);
    const why = offer ? cut(offer.constraints?.join(" "), 1000) : "T3 Code does not offer it now.";
    return why ? { is: "no", why } : { is: "yes" };
  }

  account(id) {
    const account = this.accounts().find((one) => one.id === id);
    if (!account) throw new Unfit("There is no such account now.");
    return account;
  }

  /** What T3 Code offers for it now. It leaves out models, also from what it finds. */
  async offer(t3, { provider }, search) {
    const offers = (await t3.call("orchestrator_capabilities", search ? { search } : {})).providers;
    const ready = this.ready(provider, offers, null);
    if (ready.is !== "yes") throw new Unfit(ready.why);
    const offer = offers.find((one) => one.providerInstanceId === provider.instanceId);
    return { ...offer, models: offer.models ?? [] };
  }

  /** Only a help for the owner. They can ask for any other model that T3 Code knows. */
  async models(ask) {
    const account = this.account(ask.account), { driver } = account.provider;
    const { models: found } = await this.offer(this.t3(), account);
    const isFirst = (one, at) => found.findIndex(({ id }) => id === one.id) === at;
    const fit = found.filter((one, at) => A_MODEL.test(one.id) && isFirst(one, at));
    const models = fit.slice(0, MOST_MODELS).map((one) => ({
      name: one.id, title: label(one.label, 80),
      efforts: EFFORTS.filter((effort) => effortsOf(one, driver).includes(effort)),
    }));
    if (!models.length) throw new Unfit("T3 Code names no model for this account.");
    // T3 Code leaves some out, and nothing promises that it always says so.
    return { is: "models", models, all: false };
  }

  /** What T3 Code has to be told to get what was asked for. Refuses what it cannot promise. */
  async selection(t3, ask) {
    const account = this.account(ask.account);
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
    const model = await this.model(t3, account, ask.model);
    if (ask.effort && !effortsOf(model, driver).includes(ask.effort)) {
      throw new Unfit("This model does not have this effort.");
    }
    const options = ask.effort && { options: { [EFFORT[driver]]: ask.effort } };
    return { instanceId, model: model.id, ...options };
  }

  async model(t3, account, name) {
    if (!name) {
      const [first] = (await this.offer(t3, account)).models;
      if (!first) throw new Unfit("T3 Code names no model for this account.");
      return first;
    }
    // A short name is part of many others, and then what is found can lack the model itself.
    for (const search of [name, null]) {
      const { models } = await this.offer(t3, account, search);
      const model = models.find((one) => one.id === name);
      if (model) return model;
    }
    throw new Unfit("T3 Code does not offer this model.");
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
    if (!notes && this.lasting.project(ask.run)) {
      throw new Unfit("This run was prepared before, and its notes are gone.");
    }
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
    const known = (await t3.projects()).find((one) => one.workspaceRoot === folder);
    if (known && known.title !== title) {
      throw new Unfit("This folder already belongs to another project in T3 Code.");
    }
    if (known) return known.id;
    return (await t3.call("t3_project_create", { title, workspaceRoot: folder })).id;
  }

  async go(ask, file) {
    const notes = file.read();
    if ((notes.went && !notes.refused) || notes.closed || !notes.ready) {
      throw new Unfit("It cannot start, or not again.");
    }
    const t3 = this.t3(notes.installation);
    await this.selection(t3, notes.demands);
    const now = await this.see(t3, notes);
    if (!now || now.archived || now.last) {
      throw new Unfit("Somebody used or closed its thread in T3 Code before the start.");
    }
    // A version that did not look who wrote started the others.
    file.add(notes, { went: true, refused: false, looks: true });
    try {
      await t3.call("t3_thread_send", {
        threadId: notes.thread, message: notes.demands.message,
        clientRequestId: `orchard-go-${ask.run}`,
      });
    } catch (error) {
      if (error instanceof SignedOut) throw error;
      if (error instanceof Declined && await this.neverRan(t3, notes)) {
        // It could go again. A stop still promises less than for one that nobody ever tried.
        file.add(notes, { refused: true });
        throw error;
      }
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
      const isNews = news !== first || now.is !== "seen" || now.lines.length || now.last;
      if (isNews || Date.now() >= until) {
        return now;
      }
      await sleep(Math.min(LOOK_AGAIN, Math.max(1, until - Date.now())));
    }
  }

  async look(ask, file) {
    const notes = file.read();
    if ((!notes.went || notes.refused) && !notes.closed) {
      return this.seen(notes, { is: "prepared" });
    }
    if (notes.nothing || !notes.thread) return this.over(notes, { is: "interrupted" });
    const t3 = this.t3(notes.installation);
    let now = await this.see(t3, notes);
    this.doubt(file, notes, now);
    // T3 Code shows the newest runs only, and the first one is the turn for good.
    const turn = now?.runs.find((one) => one.ordinal === 1)?.runId;
    if (turn && !notes.turn) file.add(notes, { turn });
    if (notes.over && this.contradicts(notes.over, now)) {
      throw new Strange("T3 Code shows this run open again, after it was over.");
    }
    if (!notes.over) {
      if (notes.closed) {
        await this.finish(t3, file, notes, now);
        now = await this.see(t3, notes);
        this.doubt(file, notes, now);
      } else if (now) {
        if (!now.last) throw new Away("The start can still be on its way.");
        if (this.mayGoOn(now)) throw new Away("T3 Code was cut off and may still go on with it.");
        let state = now.archived ? null : await this.going(t3, now);
        if (!state) {
          if (!now.archived) this.remember(file, notes, now);
          const refused = now.archived ? null : await this.archive(t3, notes.thread);
          now = await this.ended(t3, notes);
          this.doubt(file, notes, now);
          // It refuses while a helper works, because it wakes the agent after that. Any other
          // refusal does not mean that something works.
          state = now && !now.archived ? await this.going(t3, now) : null;
          if (now && !now.archived && !state) {
            throw refused ?? new Slow("T3 Code did not close the thread.");
          }
        }
        if (state) return this.log(t3, ask, file, notes, now, state);
      }
      file.add(notes, { over: {
        end: this.end(notes, now), until: now?.items.at(-1)?.position ?? -1,
        gone: !now, run: now?.last?.runId ?? null,
      } });
    }
    return now ? this.log(t3, ask, file, notes, now) : this.over(notes, notes.over.end);
  }

  /** Whoever goes on in the thread later starts another run, and that is not ours any more. */
  contradicts(over, now) {
    return now && (over.gone || (now.last && now.last.runId === over.run && isOpen(now.last)));
  }

  /** Null if it neither works nor waits. */
  async going(t3, now) {
    const wishes = await this.wishes(t3, now);
    if (wishes.length) return { is: "waiting", on: wishes };
    return this.isBusy(now) ? { is: "working" } : null;
  }

  /** The thread as it is now, with its newest items. Null if somebody deleted it. */
  async see(t3, { thread, project }) {
    const told = await t3.thread(thread, project, {
      limit: 100, runLimit: 50, maxCharsPerItem: MOST_READ,
    });
    if (!told) return null;
    const runs = told.recentRuns.toSorted((one, other) => one.ordinal - other.ordinal);
    const items = told.items.toSorted((one, other) => one.position - other.position);
    return { ...told.thread, runs, last: runs.at(-1), items };
  }

  /** T3 Code wakes the agent when a helper or a command in the background is done. So its turn is
   * not over before that, also if it stopped talking. */
  isBusy({ last, pendingBackgroundTasks }) {
    return Boolean(last && isOpen(last)) || pendingBackgroundTasks?.length > 0;
  }

  /** What T3 Code cut off when it ended, it goes on with soon after its next start, or never. */
  mayGoOn({ last, archived }) {
    if (archived || last.status !== "cancelled") return false;
    const cutOff = Date.parse(last.completedAt) || 0;
    return Date.now() - Math.max(server().since, cutOff) < GOES_ON_WITHIN;
  }

  async wishes(t3, { threadId, items, pendingRequestCount, pendingQuestionRequestIds }) {
    if (!pendingRequestCount) return [];
    const ids = pendingQuestionRequestIds?.slice(0, 50);
    const asked = items.filter((item) => item.status === "waiting");
    const wishes = asked.filter((item) => item.type === "approval_request").map(permission);
    for (const { wish } of await this.questions(t3, threadId, ids)) wishes.push(wish);
    if (wishes.length) return wishes.slice(0, 50);
    const text = "T3 Code waits for something that it does not name.";
    return [{ id: hash(asked[0]?.itemId ?? null), for: "permission", text }];
  }

  async questions(t3, threadId, ids) {
    const found = [];
    for (const requestId of ids ?? []) {
      const request = { action: "read", threadId, requestId };
      found.push({ requestId, ...question(await t3.call("t3_pending_request", request)) });
    }
    return found;
  }

  /** Archiving ends an agent that still runs, and T3 Code then calls that a failure. So how it
   * was before is noted. */
  remember(file, notes, now) {
    const { last } = now, known = last && !isOpen(last) && last.status !== "cancelled";
    const end = this.isBusy(now) ? { is: "interrupted" } : known && endOf(last, now.items);
    file.add(notes, { before: known ? { run: last.runId, end } : null });
  }

  /** Closes every thread of the run, after which T3 Code can never go on with one. Returns them.
   *
   * Helpers go first. T3 Code closes no thread while a helper of it works, and wakes its agent
   * when that one is done, so all of them are looked at again until none is open. An agent can
   * start new ones as fast as that. So whenever T3 Code refuses, the programs of the run end.
   * Asking the agent to stop would only make T3 Code wait until it agrees. */
  async finish(t3, file, notes, now) {
    if (now && !now.archived) this.remember(file, notes, now);
    const threads = new Set(notes.helpers);
    let tried = [], until = null;
    if (notes.thread) threads.add(notes.thread);
    this.lasting.saw(notes.run, threads);
    for (let quiet = false; ;) {
      const all = notes.project ? await t3.threads(notes.project, true) : [];
      const open = all.map((one) => one.threadId).filter((one) => one !== notes.thread);
      if (open.some((one) => !threads.has(one))) {
        for (const threadId of open) threads.add(threadId);
        file.add(notes, { helpers: [...threads] });
        this.lasting.saw(notes.run, threads);
      }
      const own = notes.thread && await this.see(t3, notes);
      if (own && !own.archived) open.push(notes.thread);
      if (!open.length) {
        if (quiet) return [...threads];
        // An agent that is just ending can still start a helper, so the list counts after that.
        for (const thread of threads) await this.ended(t3, { ...notes, thread });
        quiet = true;
        continue;
      }
      quiet = false;
      let refused = null;
      for (const threadId of open) refused = await this.archive(t3, threadId) ?? refused;
      if (refused) await end([...threads], server().pid);
      // On a slow computer one round can take longer than that and still close them all. So the time
      // starts after it, and again whenever one closed. T3 has an end for all that is asked.
      const closes = tried.some((one) => !open.includes(one));
      if (!until || closes) until = Date.now() + ENDS_WITHIN;
      else if (Date.now() > until) throw refused ?? new Slow("The agent's own threads do not end.");
      tried = open;
    }
  }

  /** An archived thread still needs a moment to end its agent. */
  async ended(t3, notes) {
    for (const until = Date.now() + ENDS_WITHIN; ; await sleep(50)) {
      const now = await this.see(t3, notes);
      if (!now?.archived || !now.last || !isOpen(now.last)) return now;
      if (Date.now() > until) throw new Slow("T3 Code is still ending the agent.");
    }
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

  end({ before, closed }, now) {
    if (!now) return { is: "unknown" };
    if (before && before.run === now.last?.runId) return before.end;
    // Somebody closed it in T3 Code, which also calls that a failure.
    if (before === undefined && !closed && now.last?.status === "failed") return { is: "unknown" };
    return { is: now.last?.status === "completed" ? "completed" : "interrupted" };
  }

  async log(t3, ask, file, notes, now, working) {
    const { after } = ask, { over } = notes, newest = now.items.at(-1)?.position ?? -1;
    const place = /^(-1|\d{1,15})$/.test(after ?? "-1") ? Number(after ?? -1) : null;
    const known = place !== null && place <= (over?.until ?? newest);
    const { items } = await t3.call("t3_thread_read", {
      threadId: notes.thread, view: "activity", afterPosition: known ? place : -1, limit: 100,
      maxCharsPerItem: MOST_READ,
    });
    const first = notes.turn;
    const news = items.filter((item) => item.position <= (over?.until ?? Infinity));
    if (!notes.steered && news.some(isFromSomebody)) file.add(notes, { steered: true });
    const taken = take(news, first, Boolean(over));
    const told = {
      lines: taken.lines, missing: known ? "nothing" : "lines",
      next: String(taken.place ?? (known ? place : -1)),
    };
    const turn = first ?? null;
    if (!over) return this.seen(notes, { ...working, turn }, told, now);
    const last = Number(told.next) === over.until;
    const steered = notes.steered ?? (last && await this.isFromNobody(t3, notes, now) ? false : null);
    const state = { is: "over", turn, end: over.end };
    return this.seen({ ...notes, steered }, state, { ...told, last }, now);
  }

  /** Somebody can answer what waits, or write to a helper, and later nothing may show it. */
  doubt(file, notes, now) {
    const helps = now?.pendingBackgroundTasks?.some((task) => task.kind === "subagent");
    if (!notes.unclear && (now?.pendingRequestCount || helps)) file.add(notes, { unclear: true });
  }

  /** Only a whole and understood thread shows that nobody wrote to the agent. So it is read once more
   * from its start, also past the end that was noted. Positions count what T3 Code shows, without a
   * hole. Whoever goes back hides a part, and then no first turn is there. More turns than one can be
   * from T3 Code or from somebody. Another thread in the project can be a helper that somebody
   * wrote to. */
  async isFromNobody(t3, { looks, turn, unclear, helpers, thread, project, over }, { runs }) {
    const isOne = runs.length === 1 && runs[0].runId === turn && runs[0].status !== "rolled_back";
    if (!looks || !isOne || unclear || helpers?.length) return false;
    if (performance.now() > READS_BEFORE) return false;
    t3.begin(READS_WITHIN);
    try {
      if (everyThread(project)?.length !== 1) return false;
      for (let place = -1; ;) {
        const { items, hasMore } = await t3.call("t3_thread_read", {
          threadId: thread, view: "activity", afterPosition: place, limit: 100, maxCharsPerItem: 1,
        });
        if (!items.every((item) => item.position === ++place && isFromNobody(item))) return false;
        if (hasMore === false) return place >= Math.max(over.until, 0);
        if (!items.length) return false;
      }
    } catch {
      return false; // How the run ended is known all the same.
    }
  }

  /** The end of a run without a thread to read. */
  over(notes, end) {
    const until = String(notes.over?.until ?? -1);
    const told = { missing: until === "-1" ? "nothing" : "lines", next: until, last: true };
    return this.seen(notes, { is: "over", turn: notes.turn ?? null, end }, told);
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
      facts: {
        model: label(now?.last?.executedModel), asked: label(now?.last?.model),
        steered: notes.steered ?? null, ...facts,
      },
      lines: [], missing: "nothing", next: "-1", last: false, ...told,
    };
  }

  async answer(ask, file) {
    const notes = file.read(), t3 = this.t3(notes.installation);
    const now = notes.closed || notes.over ? null : await this.see(t3, notes);
    if (now?.pendingRequestCount && notes.turn && notes.turn === ask.turn) {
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
    const settled = () => {
      file.add(notes, { nothing: true });
      return { left: "nothing" };
    };
    // Going is written down before it is tried, so without that note no start is on its way.
    if (!notes.went) {
      const made = this.lasting.project(notes.run), project = made && await this.find(t3, made);
      // If it is gone before this deletes it, somebody could have used it, and nobody knows.
      if (!project && (notes.undoing || !notes.project)) return settled();
      if (project && !notes.project) file.add(notes, { project: project.id });
    }
    const now = notes.thread ? await this.see(t3, notes) : null;
    const threads = await this.finish(t3, file, notes, now);
    const left = await end(threads, server().pid);
    if (notes.project && (await t3.threads(notes.project, true)).length) {
      throw new Slow("Something of the run started another thread while it was closed.");
    }
    if (left.length) {
      const names = left.map(({ pid, program }) => `${program} (${pid})`).join(", ");
      return { left: "something", why: cut(`Still running: ${names}`, 1000) };
    }
    if (!notes.went && await this.neverUsed(t3, file, notes)) return settled();
    return {
      left: "unknown", because: "detached",
      why: "T3 Code closed the thread for good, and nothing of it is in sight. A program that "
        + "hid from its agent would not be seen.",
    };
  }

  /** True if nothing ever ran in the project, and nothing can any more. A closed project stays
   * until the run's notes are gone, because T3 Code deletes one with threads only by force. */
  async neverUsed(t3, file, notes) {
    const all = everyThread(notes.project);
    if (!all?.length) return !notes.thread && all !== null && this.undo(t3, file, notes);
    // An older copy of the data does not show the closing.
    if (notes.thread && !all.some((one) => one.thread === notes.thread)) return false;
    for (const { thread, archived } of all) {
      const now = archived && await this.see(t3, { ...notes, thread });
      if (!now?.archived || now.last) return false;
    }
    return JSON.stringify(everyThread(notes.project)) === JSON.stringify(all);
  }

  /** Without force T3 Code itself refuses if there is a thread after all. */
  async undo(t3, file, notes) {
    file.add(notes, { undoing: true });
    try {
      await t3.call("t3_project_delete", { projectId: notes.project });
    } catch (error) {
      if (!(error instanceof Declined)) throw error;
      file.add(notes, { undoing: false });
      return false;
    }
    return !await t3.project(notes.project);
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
        // One that T3 Code refuses, or shows in a new way, keeps no account from being offered.
        if (!(error instanceof Declined || error instanceof Strange)) throw error;
      }
    }
  }

  /** What is not closed yet is only closed, and the project then goes at the next start. It stays
   * for good if somebody else used it: if a closed thread is in it that this plugin never saw. */
  async tidy(t3, made) {
    const project = await this.find(t3, made);
    if (project) {
      const own = { thread: made.thread, project: project.id };
      const now = made.thread ? await this.see(t3, own) : null;
      const open = (await t3.threads(project.id)).map((one) => one.threadId);
      if (open.length) this.lasting.saw(made.run, open);
      for (const threadId of open) await this.archive(t3, threadId);
      if (open.length || (now && (!now.archived || (now.last && isOpen(now.last))))) return;
      const all = everyThread(project.id)?.filter((one) => !one.deleted);
      const isShown = !now || all?.some((one) => one.thread === made.thread);
      if (!isShown || !all?.every((one) => one.archived)) return;
      const ours = [made.thread, ...made.closed ?? []];
      if (all.every((one) => ours.includes(one.thread))) {
        await t3.call("t3_project_delete", { projectId: project.id, force: all.length > 0 });
      }
    }
    this.lasting.forget(made.run);
  }

  /** Only what this plugin made. If its ID was not noted in time, the title tells. */
  async find(t3, { folder, title, id }) {
    if (!id) {
      const all = await t3.projects();
      return all.find((one) => one.workspaceRoot === folder && one.title === title) ?? null;
    }
    const project = await t3.project(id);
    return project?.workspaceRoot === folder ? project : null;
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
