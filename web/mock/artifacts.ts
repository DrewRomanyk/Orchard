import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type * as T from "../src/api/types.ts";
import { changesSaid, conditionSaid, counting, holds, ruleSaid, wrong, type Scope } from "../src/ui/kinds.ts";
import { asPanel } from "./panel.ts";

// Stands in for the store, the Host and two kinds with their programs: a pull request and a feature flag.

const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const PULL = "orchard/pull-request";
const FLAG = "orchard/feature-flag";
const HERE = "https://github.example/orchard/orchard/pull/482";

function kinds(): T.Kind[] {
  return [
    {
      id: PULL, title: "Pull request", icon: "pull-request", version: "1.0.0", description: "The checks, reviews and comments of a pull request at GitHub.", own: true,
      folder: "/Users/you/orchard/kinds/pull-request", command: "node ./main.mjs", token: "gh auth token", reaches: ["Reads and writes pull requests at api.github.com, as the account that gh is signed in with."],
      shown: "k-pull-1", hasPanel: true, changed: [], people: [], everyone: false, agreedAt: at(6000), yesAt: at(6000), moments: ["result_accepted"],
      finds: [{ says: "The address of a pull request", example: "https://github.com/you/project/pull/12" }],
      fields: [
        { name: "state", title: "State", type: "choice", closed: true, values: ["open", "draft", "merged", "closed"] }, { name: "checks", title: "Checks", type: "choice", closed: true, values: ["running", "passed", "failed"] },
        { name: "approvals", title: "Approvals", type: "number", closed: true, values: [] }, { name: "open_comments", title: "Open comments", type: "number", closed: true, values: [] },
        { name: "conflicts", title: "Conflicts", type: "yes_no", closed: true, values: [] }, { name: "base", title: "Goes into", type: "text", closed: false, values: [] },
      ],
      entries: [{ name: "comment", title: "Comment" }, { name: "review", title: "Review" }],
      events: [
        { name: "check_failed", says: "A check failed", suggests: "wake" }, { name: "checks_passed", says: "All checks passed", suggests: "batch" }, { name: "pushed", says: "There is a new commit", suggests: "observe" },
        { name: "review_written", says: "Somebody reviewed it", suggests: "wake" }, { name: "comment_written", says: "Somebody commented", suggests: "wake" }, { name: "merged", says: "It was merged", suggests: "observe" },
      ],
      actions: [
        {
          name: "comment", title: "Comment", says: "Writes a comment, or an answer to one.", changes: "Your comment stands below the pull request.", protects: "Nothing. A comment can be written at any time.", seenByOthers: true, canBeUndone: true, suggests: [],
          risk: "Whoever follows the pull request may get a mail at once, also if you delete the comment.",
          input: [{ name: "text", title: "Comment", type: "text", values: [], optional: false }, { name: "answers", title: "Answers the comment", type: "text", values: [], optional: true }],
        },
        {
          name: "merge", title: "Merge", says: "Puts the pull request into its base branch.", changes: "The changes are in the base branch, and the pull request is closed.", protects: "GitHub merges exactly the commit that you looked at, or refuses.", seenByOthers: true, canBeUndone: false,
          suggests: [{ field: "checks", is: "passed" }, { field: "approvals", atLeast: 1 }, { field: "open_comments", atMost: 0 }, { field: "conflicts", is: false }],
          input: [{ name: "method", title: "How", type: "choice", values: ["squash", "merge", "rebase"], optional: false }, { name: "delete_branch", title: "Delete its branch afterwards", type: "yes_no", values: [], optional: true }],
        },
        { name: "rerun", title: "Run the failed checks again", says: "Asks GitHub to run them once more.", changes: "The failed checks run again.", protects: "They run for the commit that you looked at.", seenByOthers: true, canBeUndone: true, suggests: [], input: [] },
      ],
    },
    {
      id: FLAG, title: "Feature flag", icon: "switch", version: "1.0.0", description: "One flag that stands in a JSON file on this computer.", own: true,
      folder: "/Users/you/orchard/kinds/feature-flag", command: "node ./main.mjs", reaches: ["Reads and writes the files that you name, and nothing else. No network."],
      shown: "k-flag-1", hasPanel: true, changed: [], people: [], everyone: false, agreedAt: at(6000), yesAt: at(6000), moments: [],
      finds: [{ says: "The full path of its file", example: "/Users/you/shop/new-menu.flag.json" }],
      fields: [
        { name: "state", title: "State", type: "choice", closed: true, values: ["on", "off"] }, { name: "percent", title: "People who get it", type: "number", closed: true, values: [] },
        { name: "test", title: "Test", type: "choice", closed: true, values: ["running", "passed", "failed"] }, { name: "errors", title: "Errors in 1,000 calls", type: "number", closed: true, values: [] },
      ],
      entries: [], events: [{ name: "changed", says: "The flag was changed", suggests: "batch" }, { name: "test_failed", says: "The test failed", suggests: "wake" }],
      actions: [{
        name: "set_percent", title: "Change how many people get it", says: "Writes the new number into the file.", changes: "{percent} % of the people get it.", protects: "The flag still says what it said when you looked.", seenByOthers: true, canBeUndone: true,
        suggests: [{ field: "test", is: "passed" }, { field: "errors", atMost: 5 }], input: [{ name: "percent", title: "Percent", type: "number", values: [], optional: false, atLeast: 0, atMost: 100 }],
      }],
    },
    {
      id: "acme/ticket", title: "Ticket", icon: "ticket", version: "0.3.1", description: "Tickets of a tracker, with who has them.", own: false,
      folder: "/Users/you/.orchard/kinds/ticket", command: "python3 ./ticket.py", token: "acme token", reaches: ["Reads and moves tickets at tracker.example.com."],
      shown: "k-ticket-1", hasPanel: true, changed: [], people: [], everyone: false, moments: [], finds: [{ says: "The address of a ticket", example: "https://tracker.example.com/T-1204" }],
      fields: [{ name: "column", title: "Column", type: "choice", closed: true, values: ["todo", "doing", "done"] }], entries: [], events: [],
      actions: [{ name: "move", title: "Move it", says: "Puts it into another column.", changes: "It stands under “{column}”.", protects: "Nothing.", seenByOthers: true, canBeUndone: true, suggests: [], input: [{ name: "column", title: "Column", type: "choice", values: ["todo", "doing", "done"], optional: false }] }],
    },
  ];
}

type Kept = Omit<T.Artifact, "rules" | "panel" | "asks" | "unseen"> & { seen: number };

const entry = (id: string, sort: string, by: string, minutes: number, text: string, more: Partial<T.ArtifactEntry> = {}): T.ArtifactEntry =>
  ({ id, sort, by, byId: by, at: at(minutes), text, edited: false, ours: false, link: `${HERE}#${id}`, ...more });

function pullRequest(): Kept {
  const long = entry("c1", "Comment", "mira", 40, "Does this still fit with a <b>very</b> long account name? It ran over the button for me at 360 px.");
  const nit = entry("c2", "Comment", "jonas", 31, "Nit: the name says plan, but this holds the account.");
  const review = entry("r1", "Review", "mira", 38, "Reads well now. Two small things inline.");
  return {
    id: "art-pull", kindId: PULL, kind: "Pull request", icon: "pull-request", title: "Show who pays before every start", link: HERE, state: "known", reading: 14, readAt: at(1), version: "9f31c2e7ab04", actsAs: "drew", seen: 3,
    fields: [
      { name: "state", title: "State", type: "choice", value: "open" }, { name: "checks", title: "Checks", type: "choice", value: "running" }, { name: "approvals", title: "Approvals", type: "number", value: 1, tone: "good" },
      { name: "open_comments", title: "Open comments", type: "number", value: 2, tone: "warn" }, { name: "conflicts", title: "Conflicts", type: "yes_no", value: false }, { name: "base", title: "Goes into", type: "text", value: "main" },
    ],
    links: [{ id: "link-pull", taskId: "t-pays", role: "The pull request of this task", wants: [{ event: "check_failed", how: "wake" }, { event: "comment_written", how: "wake" }, { event: "pushed", how: "observe" }], by: "owner", confirmed: true, number: 1 }],
    entries: [nit, review, long, entry("c3", "Comment", "mira", 190, "Could this be a constant?", { olderVersion: "41c0aa2f9d10" })], more: false,
    news: [
      { id: 5, event: "comment_written", says: "Somebody commented", at: at(31), reading: 14, entry: nit },
      { id: 4, event: "review_written", says: "Somebody reviewed it", at: at(38), reading: 13, entry: review },
      { id: 3, event: "pushed", says: "There is a new commit", at: at(55), reading: 11, version: "9f31c2e7ab04" },
      { id: 2, event: "check_failed", says: "A check failed", at: at(180), reading: 8, version: "41c0aa2f9d10", was: "running", is: "failed" },
    ],
    actions: [{
      id: "act-draft", artifactId: "art-pull", artifact: "Show who pays before every start", action: "comment", title: "Comment", state: "asks", by: "agent", taskId: "t-pays", at: at(12), version: "9f31c2e7ab04",
      input: [{ name: "text", value: "Good catch. A long name now wraps, and a test holds it at 360 px. See 9f31c2e." }, { name: "answers", value: "c1" }],
      changes: "Your comment stands below the pull request.", protects: "Nothing. A comment can be written at any time.", risk: "Whoever follows the pull request may get a mail at once, also if you delete the comment.", seenByOthers: true, canBeUndone: true, actsAs: "drew",
      why: "mira asked whether a long account name still fits. The change is in the last commit.",
    }],
    data: JSON.stringify({
      number: 482, repository: "orchard/orchard", branch: "orchard/show-who-pays", author: "drew", added: 214, removed: 38, files: 6, commits: 4,
      checks: [{ name: "Unit tests", state: "passed", seconds: 74 }, { name: "Lint", state: "passed", seconds: 18 }, { name: "Types", state: "passed", seconds: 22 }, { name: "Browser tests", state: "running", seconds: 131 }],
      threads: [
        { id: "c1", path: "web/src/screens/Limit.tsx", line: 48, resolved: false }, { id: "c2", path: "crates/host/src/data.rs", line: 112, resolved: false }, { id: "c3", path: "web/src/screens/Limit.tsx", line: 20, resolved: true },
      ],
    }),
  };
}

const errors = [3, 2, 3, 2, 2, 1, 2, 2, 1, 2, 2, 2];
function flag(): Kept {
  return {
    id: "art-flag", kindId: FLAG, kind: "Feature flag", icon: "switch", title: "pays.shown", state: "known", reading: 7, readAt: at(1), version: "v7", seen: 9,
    fields: [
      { name: "state", title: "State", type: "choice", value: "on", tone: "good" }, { name: "percent", title: "People who get it", type: "number", value: 10 },
      { name: "test", title: "Test", type: "choice", value: "running" }, { name: "errors", title: "Errors in 1,000 calls", type: "number", value: 2 },
    ],
    links: [{ id: "link-flag", taskId: "t-pays", role: "Turns it on for people", wants: [{ event: "test_failed", how: "wake" }], by: "owner", confirmed: true, number: 1 }],
    entries: [], more: false, news: [{ id: 9, event: "changed", says: "The flag was changed", at: at(130), reading: 7, version: "v7" }],
    actions: [{
      id: "act-flag", artifactId: "art-flag", artifact: "pays.shown", action: "set_percent", title: "Change how many people get it", state: "did", by: "owner", taskId: "t-pays", at: at(131), decidedAt: at(131), decidedBy: "drew", endedAt: at(130), version: "v6",
      input: [{ name: "percent", value: 10 }], changes: "10 % of the people get it.", protects: "", seenByOthers: true, canBeUndone: true, says: "10 % of the people get it now.",
    }],
    data: JSON.stringify({ says: "Shows who pays above every button that starts an agent.", steps: [{ percent: 0, at: at(2880) }, { percent: 1, at: at(1500) }, { percent: 5, at: at(400) }, { percent: 10, at: at(130) }], errors }),
  };
}

const PANELS: Record<string, string> = { [PULL]: "../../kinds/pull-request/panel.html", [FLAG]: "flag-panel.html" };

type Refuse = (error: T.Refusal["error"], message: string) => Error;

export class Artifacts {
  kinds = kinds();
  refused: T.Refused[] = [];
  /** Empty, so that the story of the tests is about its tasks. */
  readonly all = new Map<string, Kept>();
  /** By project. */
  readonly #rules = new Map<string, T.ActionRule[]>();
  #number = 0;
  /** Their open addresses. Nobody can guess one, and each is good for one artifact. */
  readonly #panels = new Map<string, string>();
  /** What the panel of a kind is instead, for a test. */
  readonly files = new Map<string, string>();
  /** How an action ends the next time. */
  ends: { state: "did" | "refused" | "unsure"; says: string } | undefined;
  /** The owner's name. */
  owner = "drew";
  readonly #refuse: Refuse;
  readonly #tell: (change: { tasks: string[]; projects: string[]; artifacts: string[] }) => void;
  readonly #projectOf: (task: string) => string;

  constructor(refuse: Refuse, tell: (change: { tasks: string[]; projects: string[]; artifacts: string[] }) => void, projectOf: (task: string) => string) {
    this.#refuse = refuse;
    this.#tell = tell;
    this.#projectOf = projectOf;
  }

  /** A pull request and a flag at one task. */
  fill(): this {
    for (const one of [pullRequest(), flag()]) this.all.set(one.id, one);
    return this;
  }

  /** What of it needs the owner. */
  inbox(): Omit<T.InboxItem, "id" | "project">[] {
    return [...this.all.values()].flatMap((one) => [
      ...one.actions.filter(({ state, taskId }) => (state === "asks" || state === "unsure") && taskId !== undefined).map((action) => ({
        section: "needs_you" as const, kind: "action" as const, title: `${action.title}: ${one.title}`, detail: action.why ?? action.changes, taskId: action.taskId!, artifactId: one.id, actionId: action.id, at: action.at,
      })),
      ...one.links.flatMap(({ taskId, id }) => this.of(taskId).filter(({ linkId, held }) => linkId === id && held.length > 0).map(({ held }) => ({
        section: "needs_you" as const, kind: "news" as const, title: one.title, detail: `${held.length === 1 ? held[0]!.says : `${held.length} news`} at “${one.title}”`, taskId, artifactId: one.id, at: held[0]!.at,
      }))),
    ]);
  }

  get(id: string): Kept {
    return this.#found(this.all.get(id));
  }

  #found<X>(value: X | undefined): X {
    if (value === undefined) throw this.#refuse("not_found", "This is not here any more.");
    return value;
  }

  kind(id: string): T.Kind {
    return this.#found(this.kinds.find((one) => one.id === id));
  }

  changed(one: Kept): void {
    const tasks = one.links.map(({ taskId }) => taskId);
    this.#tell({ tasks, projects: tasks.map(this.#projectOf), artifacts: [one.id] });
  }

  #summary(one: Kept): T.ArtifactSummary {
    const { entries: _, more: _m, news, actions, data: _d, beganAgainAt: _b, seen, ...rest } = one;
    return { ...rest, asks: actions.filter(({ state }) => state === "asks" || state === "unsure").length, unseen: news.filter(({ id }) => id > seen).length };
  }

  list = (): T.ArtifactSummary[] => [...this.all.values()].map((one) => this.#summary(one));

  /** News that holds words of others waits for the owner. The rest goes to the next agent. */
  of(taskId: string): T.TaskArtifact[] {
    return [...this.all.values()].flatMap((one) => one.links.filter((link) => link.taskId === taskId).map((link) => {
      const fresh = one.news.filter(({ id }) => !this.settled.has(`${link.id} ${id}`) && id > one.seen).reverse();
      const kind = this.kind(one.kindId);
      const passes = (news: T.ArtifactNews) => !news.entry || kind.everyone || kind.people.some(({ id }) => id === news.entry!.byId) || this.settled.has(`${link.id} sent ${news.id}`);
      return { linkId: link.id, artifact: this.#summary(one), held: fresh.filter((news) => !passes(news)), waiting: fresh.filter(passes), asksAgain: false };
    }));
  }
  /** News that nobody needs any more, or that the owner sent. */
  readonly settled = new Set<string>();

  rules = (project: string): T.Rules => ({ rules: this.#rules.get(project) ?? [] });

  shown(id: string): T.Artifact {
    const one = this.get(id);
    const kind = this.kind(one.kindId);
    const task = one.links[0]?.taskId;
    const project = task === undefined ? undefined : this.#projectOf(task);
    const rules = project === undefined ? [] : kind.actions.flatMap(({ name }): T.RuleHere[] => {
      const found = counting(this.rules(project).rules, { action: name, kindId: kind.id, artifactId: id, taskId: task });
      if (!found) return [];
      const { rule } = found;
      return [{ projectId: project, number: rule.number, action: name, who: rule.who, says: rule.says, ...(rule.rests !== undefined && { rests: rule.rests }), conditions: rule.conditions.map((each) => {
        const now = one.state === "known" ? holds(one.fields, each) : undefined;
        return { says: conditionSaid(kind.fields, each), ...(now !== undefined && { holds: now }) };
      }) }];
    });
    const { seen: _, ...rest } = one;
    const { asks, unseen } = this.#summary(one);
    const panel = kind.hasPanel && kind.agreedAt !== undefined && this.#panelOf(kind.id) !== undefined;
    let address = [...this.#panels].find(([, of]) => of === id)?.[0];
    if (panel && address === undefined) this.#panels.set((address = `/panels/${randomUUID()}`), id);
    return { ...rest, asks, unseen, rules, ...(panel && { panel: { address: address!, version: kind.shown } }) };
  }

  #panelOf = (kind: string): string | undefined => this.files.get(kind) ?? (PANELS[kind] === undefined ? undefined : file(PANELS[kind]));

  panel(address: string): ReturnType<typeof asPanel> | undefined {
    const id = this.#panels.get(address);
    const text = id === undefined ? undefined : this.#panelOf(this.get(id).kindId);
    return text === undefined ? undefined : asPanel(text);
  }

  find(text: string): T.Found {
    const pull = /^https:\/\/[\w.-]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(text.trim());
    const named = /^\/.*?([\w.-]+)\.flag\.json$/.exec(text.trim());
    if (/^https:\/\/tracker\.example\.com\//.test(text.trim())) return { found: [], problems: ["“Ticket” may know this. It waits for your yes in Settings, under Kinds."] };
    const [kindId, theirs, title] = pull ? [PULL, `${pull[1]}#${pull[2]}`, `${pull[1]} #${pull[2]}`] : named ? [FLAG, text.trim(), named[1]!] : [];
    if (kindId === undefined) return { found: [], problems: [] };
    if (!this.kind(kindId).agreedAt) return { found: [], problems: [`“${this.kind(kindId).title}” may know this. It waits for your yes in Settings, under Kinds.`] };
    const there = [...this.all.values()].find((one) => one.kindId === kindId && (one.id === `art ${theirs}` || one.link === text.trim()));
    return { found: [{ kindId, theirs: theirs!, title: there?.title ?? title!, ...(pull && { link: text.trim() }), ...(there && { artifactId: there.id }) }], problems: [] };
  }

  link(body: T.LinkArtifact): string {
    const there = [...this.all.values()].find((one) => one.kindId === body.kindId && (one.id === `art ${body.theirs}` || one.link?.replace("/pull/", "#").endsWith(`/${body.theirs}`)));
    const base = body.kindId === PULL ? pullRequest() : flag();
    const one: Kept = there ?? { ...base, id: `art ${body.theirs}`, title: body.kindId === PULL ? body.theirs : base.title, news: [], actions: [], entries: [], links: [], seen: 0 };
    if (one.links.some(({ taskId }) => taskId === body.taskId)) throw this.#refuse("blocked", "It is linked to this task already.");
    one.links.push({ id: `link-${randomUUID()}`, taskId: body.taskId, role: body.role, wants: body.wants, by: "owner", confirmed: true, number: 1, ...(body.phaseId !== undefined && { phaseId: body.phaseId }) });
    this.all.set(one.id, one);
    this.changed(one);
    return one.id;
  }

  /** Something happens outside, and the next look finds it. */
  happens(id: string, event: string, fields: Record<string, string | number | boolean> = {}, more: { entry?: T.ArtifactEntry; data?: object; version?: string } = {}): void {
    const one = this.get(id);
    const says = this.kind(one.kindId).events.find(({ name }) => name === event)?.says ?? event;
    one.fields = one.fields.map(({ tone, ...field }) => {
      const value = fields[field.name];
      if (value === undefined) return { ...field, ...(tone && { tone }) };
      const next = value === "passed" || value === "merged" ? "good" as const : value === "failed" ? "bad" as const : undefined;
      return { ...field, value, ...(next && { tone: next }) };
    });
    if (more.entry) one.entries.unshift(more.entry);
    if (more.data) one.data = JSON.stringify({ ...JSON.parse(one.data) as object, ...more.data });
    if (more.version) one.version = more.version;
    one.reading += 1;
    one.readAt = at(0);
    one.news.unshift({ id: Math.max(0, one.seen, ...one.news.map((each) => each.id)) + 1, event, says, at: at(0), reading: one.reading, ...(more.entry && { entry: more.entry }) });
    this.changed(one);
    this.#fire(one);
  }

  /** What the owner let happen by itself, once every condition holds. */
  #fire(one: Kept): void {
    for (const here of this.shown(one.id).rules) {
      if (here.who !== "by_itself" || here.rests || here.conditions.some((each) => each.holds !== true)) continue;
      if (one.actions.some((each) => each.by === "rule" && each.action === here.action && each.version === one.version)) continue;
      const rule = this.rules(here.projectId).rules.find(({ number }) => number === here.number)!;
      const input = rule.input.flatMap(({ name, is, from, step, atMost }) => {
        const now = one.fields.find((each) => each.name === from)?.value;
        const value = is ?? (typeof now === "number" ? Math.min(now + Number(step), Number(atMost ?? Infinity)) : undefined);
        return value === undefined ? [] : [{ name, value }];
      });
      this.#does(one, here.action, input, "rule", { rule: here.says });
    }
  }

  #does(one: Kept, name: string, input: T.InputValue[], by: T.ActionBy, more: Partial<T.ArtifactAction> = {}): T.ArtifactAction {
    const action = this.#found(this.kind(one.kindId).actions.find((each) => each.name === name));
    const get = (key: string) => input.find((each) => each.name === key)?.value;
    const { state, says } = this.ends ?? { state: "did" as const, says: "" };
    this.ends = undefined;
    const done: T.ArtifactAction = {
      id: `act-${randomUUID()}`, artifactId: one.id, artifact: one.title, action: name, title: action.title, input, changes: changesSaid(action.changes, input, action.input), protects: action.protects, version: one.version ?? "", state, by, at: at(0), decidedAt: at(0), endedAt: at(0),
      ...(by === "owner" && { decidedBy: this.owner }), seenByOthers: action.seenByOthers, canBeUndone: action.canBeUndone, ...(one.actsAs && { actsAs: one.actsAs }), ...(action.risk && { risk: action.risk }), says, ...(one.links[0] && { taskId: one.links[0].taskId }), ...more,
    };
    if (state === "did") {
      const set = (fields: Record<string, string | number>) => { one.fields = one.fields.map((field) => (fields[field.name] === undefined ? field : { ...field, value: fields[field.name]!, ...(field.name === "state" && { tone: "good" as const }) })); };
      if (name === "set_percent") {
        const percent = Number(get("percent"));
        const data = JSON.parse(one.data) as { steps: object[] };
        set({ percent, state: percent ? "on" : "off" });
        one.data = JSON.stringify({ ...data, steps: [...data.steps, { percent, at: at(0) }] });
        one.version = `v${Number((one.version ?? "v0").slice(1)) + 1}`;
        done.says = `${percent} % of the people get it now.`;
      } else if (name === "merge") {
        set({ state: "merged" });
        done.says = `Merged ${one.version?.slice(0, 7)} into main.`;
      } else if (name === "comment") {
        one.entries.unshift(entry(`c${randomUUID().slice(0, 6)}`, "Comment", "drew", 0, String(get("text")), { ours: true }));
        done.says = "The comment stands below the pull request.";
      } else done.says ||= action.changes;
      one.reading += 1;
    }
    one.readAt = at(0);
    one.actions.unshift(done);
    this.changed(one);
    return done;
  }

  change([kind, id = "", part, more]: string[], body: never, project?: string): unknown {
    if (kind === "kinds") {
      const one = this.kind(id);
      if (part === "agree") {
        if (one.shown !== (body as T.AgreeToKind).shown) throw this.#refuse("outdated", "Its files changed since the page showed them.");
        Object.assign(one, { agreedAt: at(0), yesAt: at(0), changed: [] });
      } else if (part === "take-back") {
        delete one.agreedAt;
        delete one.yesAt;
      } else {
        const { person, name = "", choose } = body as T.ChoosePerson;
        if (person === undefined) one.everyone = choose;
        else one.people = one.people.filter((each) => each.id !== person).concat(choose ? { id: person, name } : []);
      }
      const its = [...this.all.values()].filter((each) => each.kindId === id);
      if (its.length) its.forEach((each) => this.changed(each));
      else this.#tell({ tasks: [], projects: [], artifacts: [] });
      return this.allKinds();
    }
    if (kind === "projects") {
      const rules = this.rules(project!).rules;
      if (part === "rules" && more === "end") this.#rules.set(project!, []);
      else {
        const { requestId: _, kindId, action: name, taskId, artifactId, who, conditions, input, everyHours, number, shown } = body as T.SetRule;
        const mine = (rule: T.ActionRule) => rule.kindId === kindId && rule.action === name && rule.taskId === taskId && rule.artifactId === artifactId;
        const before = rules.find(mine);
        if ((before?.number ?? 0) !== number) throw this.#refuse("outdated", "This rule has changed since the page showed it.");
        const of = this.kind(kindId);
        if (of.shown !== shown) throw this.#refuse("outdated", "The files of its kind changed since the page showed them.");
        const next = rules.filter((rule) => !mine(rule));
        const action = this.#found(of.actions.find((each) => each.name === name));
        const scope: Scope = artifactId !== undefined ? "one" : taskId !== undefined ? "task" : "project";
        if (who === "by_itself" && !conditions.length) throw this.#refuse("invalid", "Choose at least one condition.");
        if (who) next.push({ kindId, action: name, title: action.title, who, conditions, input, says: ruleSaid(of, action, { who, conditions, input, everyHours, scope }), by: this.owner, at: at(0), number: ++this.#number, ...(taskId !== undefined && { taskId }), ...(artifactId !== undefined && { artifactId }), ...(everyHours !== undefined && { everyHours }) });
        this.#rules.set(project!, next);
      }
      for (const one of this.all.values()) {
        this.changed(one);
        this.#fire(one);
      }
      return this.rules(project!);
    }
    if (kind === "links") {
      const one = this.#found([...this.all.values()].find((each) => each.links.some((link) => link.id === id)));
      const link = one.links.find((each) => each.id === id)!;
      if (part === "news") {
        const { news, send } = body as T.HandleNews;
        for (const n of news) this.settled.add(send ? `${id} sent ${n}` : `${id} ${n}`);
      } else {
        const { number, ...next } = body as T.ChangeLink;
        if (number !== link.number) throw this.#refuse("outdated", "This has changed since the page showed it.");
        if (part === "unlink") one.links = one.links.filter((each) => each !== link);
        else Object.assign(link, { role: next.role, wants: next.wants, confirmed: true, number: number + 1, phaseId: next.phaseId });
      }
      this.changed(one);
      this.#tell({ tasks: [link.taskId], projects: [], artifacts: [one.id] });
      return this.shown(one.id);
    }
    if (kind === "actions") {
      const one = this.#found([...this.all.values()].find((each) => each.actions.some((action) => action.id === id)));
      const action = one.actions.find((each) => each.id === id)!;
      if (part === "decline") Object.assign(action, { state: "declined", decidedAt: at(0), decidedBy: this.owner });
      else action.state = (body as T.SettleAction).happened ? "did" : "did_not";
      this.changed(one);
      return action;
    }
    const one = this.get(id);
    if (part === "act") {
      const { action, input, version, shown, proposal } = body as T.ActOnArtifact;
      const of = this.kind(one.kindId);
      if (version !== (one.version ?? "")) throw this.#refuse("outdated", "It has changed outside since you read this. Look at it again.");
      if (shown !== of.shown || !of.agreedAt) throw this.#refuse("outdated", "The files of its kind changed since the page showed them.");
      const no = wrong(this.#found(of.actions.find(({ name }) => name === action)).input, input);
      if (no) throw this.#refuse("invalid", no);
      const draft = proposal === undefined ? undefined : one.actions.find((each) => each.id === proposal);
      if (proposal !== undefined && draft?.state !== "asks") throw this.#refuse("outdated", "This draft was answered already.");
      if (draft) one.actions = one.actions.filter((each) => each !== draft);
      return this.#does(one, action, input, draft?.by ?? "owner", { decidedBy: this.owner, ...(draft?.why !== undefined && { why: draft.why }) });
    }
    if (part === "seen") one.seen = Math.max(one.seen, (body as T.SeeNews).newest);
    else if (part === "look") one.readAt = at(0);
    else throw this.#refuse("not_found", "There is nothing at this address.");
    this.changed(one);
    return this.shown(id);
  }

  allKinds = (): T.Kinds => ({ refused: this.refused, missing: [], attached: this.kinds, folder: "/Users/you/.orchard/kinds" });
}
