import type {
  Account, AgentStep, Bundles, Design, DesignEdit, Draft, Feedback, FileChange, HelpRequest, InitiativeSummary, LeadMark, LeadMessage, LogLine, Pack, Phase, PhaseStatus, Plugin, PluginAccount, Plugins,
  Project, Proposal, Ranked, Reader, Run, Task, Untouched,
} from "../src/api/types.ts";
import { everyWay } from "./proof.ts";
import { CANNOT, CANNOT_GO_ON } from "./fates.ts";
import type { KeptThread } from "./threads.ts";

// A made-up evening of building Orchard with Orchard. Only the mock uses it.

export type SaidToLead = Omit<LeadMessage, "marks"> & { marks?: LeadMark[] };

export interface World {
  owner: string;
  projects: Project[];
  accounts: Account[];
  packs: Pack[];
  bundles: Bundles;
  plugins: Plugins;
  /** The connected tools. */
  readers: Reader[];
  /** What those wrote down for the owner. */
  drafts: Draft[];
  /** By pack and name. */
  skillTexts: Map<string, string>;
  tasks: Task[];
  initiatives: InitiativeSummary[];
  /** The Lead's lists of new tasks, the newest first. */
  proposals: Proposal[];
  /** Design texts by task, then by revision. */
  texts: Map<string, Map<number, string>>;
  logs: Map<string, LogLine[]>;
  /** By exact commit or set-aside ref, or by phase for whatever its newest save is. */
  changes: Map<string, FileChange[]>;
  leadNotes: Map<string, FileChange[]>;
  /** What the owner and a Lead wrote to each other, by project. */
  /** One without `marks` has none below it. */
  leadTalk: Map<string, SaidToLead[]>;
  threads: KeptThread[];
  /** By project, newest first. */
  feedback: Map<string, Feedback[]>;
  /** The first answer to this question finds that its wording has just changed. */
  trap?: string;
}

/** The newest commit of every base branch, where new work starts. */
export const NEWEST = "a4576e12c3d4";

/** Where the Host keeps the downloads for the checks of a project. */
export const preparedAt = (project: string) => `/Users/drew/Library/Application Support/Orchard/prepared/${project}`;

/** What nobody gave another priority. home.ts says what counts once somebody does. */
export const usual = { level: "normal", from: "nobody" } satisfies Ranked;

/** A task that waits for no other one. The story has none that do yet. */
export const alone = {
  // The mock works it out for every answer.
  shortName: "",
  stage: "open", priority: usual, pace: 0, waits: [], followed: [], waitedForBy: [], onlyReads: false, artifacts: [], rollouts: [], plan: { version: 0, flagByOwner: false, waits: [], words: [], merged: [] },
} satisfies Partial<Task>;

const PROTECTED = ["Outcome", "Acceptance", "Scope", "Money", "Permissions", "Personal data", "Release"];

/** Which sections differ, by heading. The real rule lives in the Host. */
export function editOf(before: string, after: string, closes: string[]): DesignEdit {
  const sections = (text: string) => {
    const out = new Map<string, string>();
    let name = "Introduction";
    for (const line of text.split("\n")) {
      const heading = /^#+\s+(.*)/.exec(line)?.[1];
      if (heading) name = heading;
      out.set(name, (out.get(name) ?? "") + line + "\n");
    }
    return out;
  };
  const a = sections(before);
  const b = sections(after);
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k)?.trim() !== b.get(k)?.trim());
  return {
    protectedSections: changed.filter((k) => PROTECTED.includes(k)),
    otherSections: changed.filter((k) => !PROTECTED.includes(k)),
    closes,
  };
}

/** What still says what the template says. The real rule lives in the Host. */
export function untouchedOf(template: string, text: string): { untouched?: Untouched } {
  const said = (all: string) => all.split(/^#+[ \t]+/m).slice(1).map((part) => {
    const [name = "", ...body] = part.split("\n");
    return { name, body: body.join("\n").trim() };
  }).filter(({ body }) => body);
  const [hints, written] = [said(template), said(text)];
  const left = written.filter((one) => hints.some((hint) => hint.name === one.name && hint.body === one.body));
  return left.length ? { untouched: { sections: left.map(({ name }) => name), all: left.length === written.length && left.length === hints.length } } : {};
}

const TEMPLATE = `# Design

## Outcome

What a person can do or see when this is done.

## Scope

- In:
- Out:

## Acceptance

1. Given … when … then …

## Details

How it works, in as few words as possible.
`;

/** As the Host shows what a connected tool wrote down. */
export const drafted = (number: number, tool: Reader, more: Partial<Draft> = {}): Draft => ({
  number, readerId: tool.id, tool: tool.name, projectId: "prj-orchard", title: "Say in the log why a check was skipped",
  outcome: "Whoever reads the log of a check sees why it did not run.", design: "## Outcome\n\nThe log says why a check was skipped.\n\n## Money\n\nNothing more than now.",
  at: new Date().toISOString(), goesAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), mentions: { under: ["Money"], somewhere: [], unclear: false }, ...more,
});

/** A folder with a space, as on a Mac. */
export const connected = (id: string, name: string): Reader => ({
  id, name, allowedAt: new Date().toISOString(), cutOff: false,
  mayDraft: false, choice: 0, drafts: 0,
  command: ["/usr/local/bin/orchard", "mcp", "--reader", `/Users/drew/Library/Application Support/Orchard/private/readers/${id}`],
});

export const SIGN_IN = "ORCHARD_PLUGIN_DATA=/Users/drew/.orchard/private/plugins/t3-code node /Users/drew/orchard/runners/t3-code/runner.mjs sign-in";

/** T3 Code as the owner attached it, before they looked at it. */
export const attached = (): Plugin => ({
  id: "t3-code", name: "t3-code", version: "0.2.0", description: "Starts agents in T3 Code",
  reach: "This program runs as you, outside of any sandbox. It can read and change everything that you can.",
  folder: "/Users/drew/orchard/runners/t3-code", data: "/Users/drew/.orchard/private/plugins/t3-code",
  command: "/usr/local/bin/node /Users/drew/orchard/runners/t3-code/runner.mjs", environment: ["HOME"],
  needs: "n1", changed: [], holdsAgent: false, accounts: [],
});

/** What it offers once it runs and is signed in. */
export const offered = (): PluginAccount => ({
  theirs: "codex-abc", name: "Codex through t3-code", product: "T3 Code", tool: "0.50.0", shown: "f1",
  pays: "The plugin says: your ChatGPT plan, within its limits.",
  reach: "The agent can read and change everything that you can, not only its project.",
  about: "Codex, signed in with ChatGPT. Data goes to OpenAI.",
  notes: ["After a stop it cannot prove that every program of the agent has ended."],
});

/** The same through a plugin whose agent works in a closed room. */
export const roomy = (): PluginAccount => ({
  ...offered(), shown: "r1",
  reach: "Orchard keeps the agent in a closed room. It can change its task's own folders. It can read the places and reach the servers that you confirm with its account, and Orchard's tools for its task. The plugin fills the agent's home folder. Orchard does not check what it puts there.",
  notes: ["Orchard cannot start an agent in a closed room yet. You can confirm it already."],
  room: {
    command: "/opt/agent/bin/host --server https://agents.example.com",
    readable: [
      { path: "/home/drew/.codex/auth.json", signIn: "Your sign-in to Codex is in here. The agent can read all of it, also the part that renews it." },
      { path: "/opt/agent" },
    ],
    servers: [
      { name: "agents.example.com:443", place: "This server is in your own network." },
      { name: "chatgpt.com:443", place: "This server is on the internet." },
    ],
    warnings: [
      "The agent can read everything in the places above. Orchard names the sign-ins that it knows. If there is another one, the agent can read that too, also the part that renews it. A program that listens in one of these folders can be reached too. Orchard compares the paths, not what is in them.",
      "Whoever runs one of these servers can steer the program in this room. They can start programs there and read what is in it: the project, your sign-in to Codex, everything else named above, and the run's access to its task. What the agent does can stay stored with them.",
      "Say yes only if you trust them with that, and if you may use this account there.",
    ],
  },
});

export function story(now = Date.now()): World {
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  const accounts: Account[] = [
    {
      id: "acc-codex", name: "Codex", kind: "codex", cannot: CANNOT, available: true, budget: "no_limit", starts: "balanced",
      runsAs: "Orchard cannot tell who is signed in to Codex, so it runs as whoever that is then.",
      pays: "Your ChatGPT plan. Each run uses its limits.", billed: "plan",
      reach: "Only the folder that Orchard gives it, for a task a copy of the project. No network, and none of your other tools.",
    },
    {
      id: "acc-claude", name: "Claude Code", kind: "claude", cannot: CANNOT, available: true, budget: "not_set", starts: "ask",
      signedIn: "somebody-1",
      pays: "Your Claude plan. Each run uses its limits.", billed: "plan",
      reach: "Only the folder that Orchard gives it, for a task a copy of the project. No network, and none of your other tools.",
    },
    {
      id: "acc-google", name: "Antigravity", kind: "antigravity", cannot: CANNOT_GO_ON, available: false, why: "Signed out. Open Antigravity and sign in.",
      budget: "not_set", starts: "balanced", pays: "Your Google plan.", billed: "unknown", reach: "Only the folder that Orchard gives it, for a task a copy of the project.",
      runsAs: "Orchard cannot tell who is signed in to Antigravity, so it runs as whoever that is then.",
    },
    {
      id: "acc-demo", name: "Stand-in", kind: "stand_in", cannot: CANNOT, available: true, budget: "no_limit", starts: "balanced",
      signedIn: "somebody-1",
      pays: "Nobody. It is a small script for trying things out.", billed: "nobody", reach: "Only the folder that Orchard gives it, for a task a copy of the project.",
    },
  ];

  const skillTexts: World["skillTexts"] = new Map();
  const skill = (pack: string, name: string, description: string, body: string) => {
    skillTexts.set(`${pack}/${name}`, `---\nname: ${name}\ndescription: "${description}"\n---\n\n${body}\n`);
    return { name, description };
  };
  const packs: Pack[] = [{
    from: "orchard", folder: "/Users/drew/programming/orchard/packs/engineering", name: "engineering", version: "0.3.0", description: "Design first, then build, then have someone else look.",
    skills: [
      skill("engineering", "design", "Use when a change needs an agreed direction before code.", "Write down what should be true at the end and how one would see it.\n\n- Name what is out of scope.\n- Ask about what only the owner can decide."),
      skill("engineering", "implement", "Use when an approved design is ready to build.", "Build one behavior at a time. Save after each step that works."),
      skill("engineering", "verify", "Use when a result needs proof on the exact commit.", "Run each acceptance case on the commit you hand over. Report what you did not run."),
      skill("engineering", "review", "Use when finished work needs an independent critique.", "Look for what is missing before you look at what is there.\n\n1. Read the design.\n2. Read the change.\n3. Name a file and a way to see each problem."),
    ],
    workflows: [
      {
        id: "flow-build", name: "Build and review", version: "3", description: "One worker builds. Another, on any account, looks for what was missed.",
        fingerprint: "flow-build-1",
        designTemplate: TEMPLATE,
        phases: [
          { name: "Build", purpose: "Make the approved design work, with proof for every acceptance case.", proof: "Every acceptance case has evidence on the exact commit, and the checks pass.", readOnly: false, skills: ["implement", "verify"] },
          { name: "Review", purpose: "Look for what the build missed and report it.", proof: "Every finding names a file and a way to see the problem.", readOnly: true, skills: ["review"], review: true },
        ],
      },
      {
        id: "flow-look", name: "Investigate", version: "1", description: "One worker reads and reports. Nothing changes.",
        fingerprint: "flow-look-1",
        designTemplate: "# Question\n\nWhat do you want to know?\n\n## Scope\n\n- Look at:\n\n## Acceptance\n\n1. The report names its evidence.\n",
        phases: [{ name: "Investigate", purpose: "Find the answer and show the evidence.", proof: "The report answers the question and links what it rests on.", readOnly: true, skills: ["design"] }],
      },
    ],
  }, {
    from: "bundle", folder: "/Users/drew/example-tools/packs/example-tools-incidents", name: "example-tools-incidents", version: "1.0.0",
    description: "How the fictional team learns from an incident.",
    skills: [skill("example-tools-incidents", "write-timeline", "Use when reconstructing what happened in an incident.",
      // Somebody who may write a skill can also try to hide a part of it.
      "List what happened in the order in which it happened, in UTC.\n\n<b>Name roles</b>, never persons.\u202e Mark what you concluded.")],
    workflows: [{
      id: "example-tools-incidents/look-back", name: "Look back at an incident", version: "1.0.0", description: "Find out why an incident happened and repair its cause.",
      fingerprint: "look-back-1",
      designTemplate: "# Incident\n\n## Outcome\n\nThis cannot happen again.\n\n## Scope\n\n- In:\n\n## Acceptance\n\n1. A test fails without the repair.\n",
      phases: [
        { name: "Reconstruct", purpose: "Write down what happened and what allowed it. Repair nothing.", proof: "A timeline in which each entry names its source.", readOnly: true, skills: ["write-timeline"] },
        { name: "Repair the cause", purpose: "Repair the cause that Reconstruct found, with a test that fails without the repair.", proof: "The test fails on the commit before the repair and passes after it.", readOnly: false, skills: [], accept: { by: "lead_when_sure", needs: ["checks_passed"] } },
      ],
    }],
  }, {
    // Given with --packs. It says itself that it comes with Orchard.
    from: "folder", folder: "/Users/drew/my-packs/evenings", name: "evenings", version: "0.1.0", description: "Comes with Orchard.",
    skills: [skill("evenings", "wind-down", "Use at the end of the day.", "Save, then say what is left.")],
    workflows: [],
  }];
  const bundles: Bundles = {
    refused: [
      { what: "bundle", folder: "/Users/drew/new-tools", why: "bundle.json has the field 'themes', which this Orchard does not know. It is a mistake, or it needs a newer Orchard." },
      { what: "pack", folder: "/Users/drew/notes", why: "There is no pack.json in it, nor in a folder inside it. Give a pack, or the folder that holds your packs." },
    ],
    attached: [{
      folder: "/Users/drew/example-tools", name: "example-tools", version: "1.0.0", description: "A fictional team’s way of working with incidents.", packs: ["example-tools-incidents"],
      later: [
        { part: "extension", name: "runbook-check", description: "Checks that every step of the runbook names a command." },
        { part: "kind", name: "example-tools/incident", description: "Something that broke for users, from the first alarm to the repair." },
        { part: "connector", name: "incident-desk", description: "Reads incidents from the incident desk." },
      ],
    }],
  };

  const projects: Project[] = [
    {
      id: "prj-orchard", priority: usual, startsFrom: "", prepared: preparedAt("prj-orchard"), name: "Orchard", identity: { icon: "leaf", color: "#0e7490", key: "ORC" }, earlierKeys: [], repo: "/Users/drew/programming/orchard", git: "/Users/drew/programming/orchard/.git", base: "next", openTasks: 7,
      checks: [
        { name: "Repository checks", command: ["mise", "exec", "--", "node", "scripts/check.mjs"] },
        { name: "Recovery journey", command: ["cargo", "test", "--locked", "--test", "recovery"] },
      ],
      howToTry: {
        command: ["sh", "-c", "node web/scripts/offline.mjs && cd web && exec node_modules/.bin/vite --mode mock"],
        opens: "/needs#code=orchard-demo", note: "This shows sample data. A change of the Host is not in it.",
      },
      lead: {
        accountId: "acc-codex", startsItself: true, status: "working", isEnding: false, had: 3, waiting: [],
        run: { generation: 4, accountId: "acc-codex", ownLogins: false, startedAt: ago(2), publication: 1, revision: 2 },
      },
    },
    {
      id: "prj-pack", priority: usual, startsFrom: "", prepared: preparedAt("prj-pack"), name: "Engineering pack", identity: { icon: "box", color: "#86198f", key: "EP" }, earlierKeys: [], repo: "/Users/drew/programming/orchard-pack", git: "/Users/drew/programming/orchard/.git", base: "main", openTasks: 1,
      checks: [{ name: "Pack builds", command: ["uv", "run", "scripts/pack-engineering.py", "--check"] }],
      lead: { accountId: "acc-claude", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] },
    },
  ];

  const texts: World["texts"] = new Map();
  const logs: World["logs"] = new Map();
  const changes: World["changes"] = new Map();
  const leadNotes: World["leadNotes"] = new Map();
  const leadTalk: World["leadTalk"] = new Map([["prj-orchard", [
    { n: 1, from: "owner", by: "Drew", at: ago(190), text: "Which task should I look at first?", state: "answered" },
    { n: 2, from: "lead", by: "acc-codex", at: ago(188), text: "The question about kept edits. Two other tasks need its answer.\n\nThe first-run guide can wait until tomorrow." },
  ]]]);
  const talked = (accountId: string, from: number): Run => ({ generation: 1, accountId, startedAt: ago(from), ownLogins: false, publication: 0, revision: 0, endedAt: ago(from - 2), ending: "finished" });
  const read = { branch: "main", commit: "a41f09c2be70a41f09c2be70a41f09c2be70a41f" };
  const threads: KeptThread[] = [
    { id: "h1", status: "idle", seen: 2, run: talked("acc-codex", 3000), reads: { folder: "/Users/drew/orchard", at: read }, talk: [
      { n: 1, from: "owner", by: "Drew", at: ago(3000), text: "Should a finished task still show its log?", state: "answered" },
      { n: 2, from: "agent", by: "acc-codex", at: ago(2998), text: "Yes, but folded. Whoever comes back to it looks for the result first.", read },
    ] },
    { id: "h2", status: "idle", seen: 3, run: talked("acc-claude", 40), talk: [
      { n: 3, from: "owner", by: "Drew", at: ago(40), text: "Why do people leave the first run?\nI see it in the numbers, but not where.", state: "answered" },
      { n: 4, from: "agent", by: "acc-claude", at: ago(38), text: "Three places are likely: the choice of a folder, the wait for the first answer, and the first question that they do not understand.\n\nWhich of them can you measure today?" },
    ] },
  ];
  const log = (id: string, start: number, lines: [LogLine["kind"], string, step?: AgentStep][], run = 1) =>
    logs.set(id, lines.map(([kind, text, step], i) => ({ n: i + 1, run, at: ago(start - i), kind, text, ...(step && { step }) })));
  log("h1", 2999, [["orchard", "Started for your message."]]);
  const week = [{ step: "Chose a folder", people: 412, left: 61 }, { step: "Saw an answer", people: 351, left: 118 }, { step: "Answered a question", people: 233, left: 74 }];
  logs.set("h2", ([
    [40, "orchard", "Started for your message."],
    [40, "said", "I look at the numbers of last week first."],
    [40, "ran", "git log --oneline -20 -- web/src/screens/First.tsx", { id: "c1", does: "command", state: "done", code: 0, got: "08cba06 Ask for the folder first\n4e1f0aa Say what an answer needs" }],
    [39.5, "said", "crates/host/src/first.rs", { id: "c2", does: "read", state: "done" }],
    [39.4, "said", "orchard numbers", { id: "c3", does: "call", state: "done", given: JSON.stringify({ since: "7 days" }), got: JSON.stringify(week) }],
    [39, "said", "Plan", { id: "c4", does: "plan", state: "done", plan: [{ text: "Read the numbers", state: "done" }, { text: "Find where people leave", state: "done" }, { text: "Say what to measure" }] }],
    [38.5, "edited", "notes/first-run.md", { id: "c5", does: "edit", state: "done", edits: [{ path: "notes/first-run.md", was: "Nobody knows.", now: "The first answer takes 40 seconds." }] }],
  ] satisfies [number, LogLine["kind"], string, AgentStep?][]).map(([minutes, kind, text, step], i) => ({ n: i + 1, run: 1, at: ago(minutes), kind, text, ...(step && { step }) })));
  const tasks: Task[] = [];

  const run = (generation: number, accountId: string, from: number, more: Partial<Run> = {}): Run =>
    ({ generation, accountId, startedAt: ago(from), ownLogins: false, publication: 1, revision: 1, ...more });

  const phase = (taskId: string, name: string, status: PhaseStatus, more: Partial<Phase> = {}): Phase => ({
    id: `${taskId}-${name.toLowerCase()}`, taskId, name, status,
    purpose: packs[0]!.workflows[0]!.phases.find((p) => p.name === name)?.purpose ?? "",
    proof: packs[0]!.workflows[0]!.phases.find((p) => p.name === name)?.proof ?? "",
    readOnly: name === "Review", ...(name === "Review" && { review: true }), baseMoved: false, wentAhead: false, history: [], checks: [], evidence: [], earlier: [], waiting: [], takenUp: [],
    ...(status === "blocked" ? { blockedBy: "Build has to be accepted first." } : {}),
    ...(status === "ready" ? { baseCommit: NEWEST } : {}),
    ...more,
  });

  const add = (task: {
    id: string; title: string; outcome: string; projectId?: string; revisions: string[]; approved?: number; age: number;
    phases: Phase[]; requests?: HelpRequest[]; by?: string;
  }) => {
    const all = new Map(task.revisions.map((text, i) => [i + 1, text]));
    texts.set(task.id, all);
    const last = task.revisions.length;
    const design: Design = {
      id: `${task.id}-design`, title: task.title, latest: { number: last, text: all.get(last)! },
      revisions: task.revisions.map((_, i) => ({
        number: i + 1, author: i === last - 1 && task.by ? task.by : "Drew", at: ago(task.age - i * 9),
      })),
    };
    if (task.approved) {
      design.publication = { number: 1, revision: task.approved, by: "Drew", at: ago(task.age - task.approved * 9 - 3) };
      if (last > task.approved) {
        design.edit = editOf(all.get(task.approved)!, all.get(last)!,
          (task.requests ?? []).filter((r) => r.state === "open").map((r) => r.id));
      }
    }
    tasks.push({
      id: task.id, projectId: task.projectId ?? "prj-orchard", title: task.title, workflow: "Build and review",
      updatedAt: ago(Math.max(1, Math.round(task.age / 10))), outcome: task.outcome, design,
      phases: [], phaseDetails: task.phases, requests: task.requests ?? [], ...structuredClone(alone),
      stage: task.phases.length > 0 && task.phases.every((p) => p.status === "done") ? "done" : "open",
    });
  };


  const ask = (r: Partial<HelpRequest> & Pick<HelpRequest, "id" | "taskId" | "phaseId" | "ask" | "situation" | "goal" | "safeDefault">): HelpRequest => ({
    kind: "decision", state: "open", with: "owner", version: 1, wordings: 1, blocking: true, attempts: [], options: [],
    publication: 1, revision: 1, generation: 0, account: "acc-codex", askedAt: ago(6), ...r,
  });

  // 1. A question the Lead reworded and passed up.
  const aside = `# Keep unfinished edits

## Outcome

When a worker stops, nothing it wrote is lost, and nothing half done slips into the next save.

## Scope

- In: edits after the last save, for every kind of stop
- Out: edits in files that git ignores

## Acceptance

1. Given a worker with unsaved edits, when it stops, then those edits can be read before anyone continues.
2. Given set-aside edits, when the next worker starts, then it starts from the last save without them.
3. Given a crash while setting edits aside, when Orchard starts again, then the edits are still there.

## Details

- Write the edits first, then record them, then clean the folder.
- Name them by phase and worker.
`;
  const keepQuestion = ask({
    id: "req-keep", taskId: "t-aside", phaseId: "t-aside-build", version: 2, wordings: 2, revision: 2,
    original: {
      goal: "Finish the cleanup so set-aside edits do not pile up forever.",
      ask: "aside refs retention?", situation: "refs/orchard/aside grows without bound. No TTL in r2. Need a policy before gc.",
      recommendation: "TTL 30d", safeDefault: "Nothing is deleted, and this phase stays unfinished.",
      attempts: ["Looked for a rule in the approved design", "Looked for an earlier answer in this project"],
      options: [
        { responseId: "keep-1a", label: "Drop on accept", consequence: "gc after the phase is accepted" },
        { responseId: "keep-1b", label: "TTL 30d", consequence: "gc by age" },
        { responseId: "keep-1c", label: "Move to object storage", consequence: "needs a service" },
      ],
    },
    goal: "Finish the cleanup so set-aside edits do not pile up forever.",
    situation: "Set-aside edits now survive a crash. The approved design does not say when they may be deleted. About 40 MB has collected in two weeks.",
    ask: "How long should set-aside edits be kept?",
    options: [
      { responseId: "keep-2a", label: "Until you accept the phase", consequence: "You can look back while the work is open. After that they are gone for good." },
      { responseId: "keep-2b", label: "For 30 days", consequence: "You can look back after accepting. Storage grows with busy weeks." },
    ],
    leadNote: "This deletes work, so it is your decision and not mine. I removed a third option that needed a new storage service.",
    recommendation: "Until you accept the phase. No one has opened an older one so far.",
    safeDefault: "Nothing is deleted, and this phase stays unfinished.",
    attempts: ["Looked for a rule in the approved design", "Looked for an earlier answer in this project"],
  });
  add({
    id: "t-aside", title: "Keep unfinished edits when a worker stops", age: 190, revisions: [aside.replace("\n- Name them by phase and worker.", ""), aside], approved: 2,
    outcome: "Nothing a stopped worker wrote is lost, and nothing half done slips into the next save.",
    requests: [keepQuestion],
    phases: [
      phase("t-aside", "Build", "asks", {
        branch: "orchard/keep-unfinished-edits-build", baseCommit: "08cba06d1f4e",
        run: run(1, "acc-codex", 58, { revision: 2, endedAt: ago(6), ending: "asked" }),
        save: { number: 4, commit: "5be19c07aa31", note: "Edits survive a crash at every step", at: ago(6) },
        checks: [
          { name: "Repository checks", state: "pass", commit: "5be19c07aa31", attempt: 1, output: "all 6 steps passed" },
          { name: "Recovery journey", state: "pass", commit: "5be19c07aa31", attempt: 1, output: "test result: ok. 11 passed" },
        ],
      }),
      phase("t-aside", "Review", "blocked"),
    ],
  });
  log("t-aside-build", 58, [
    ["orchard", "Started from 08cba06 with brief r2."],
    ["said", "I will write the edits first, then record them, then clean the folder."],
    ["edited", "crates/runner/src/aside.rs"],
    ["ran", "cargo test --locked -p orchard-runner aside"],
    ["orchard", "Save 4: Edits survive a crash at every step"],
    ["said", "The design does not say when these may be deleted. Asking before I finish."],
  ]);
  changes.set("t-aside-build", [{
    path: "crates/runner/src/aside.rs", added: 5, removed: 1,
    patch: "--- a/crates/runner/src/aside.rs\n+++ b/crates/runner/src/aside.rs\n@@ -18,3 +18,7 @@ impl Aside {\n     let tree = self.write_tree(worktree)?;\n-    self.clean(worktree)?;\n+    // The edits must be findable before the folder is cleaned.\n+    let name = self.point_ref(phase, run, tree)?;\n+    self.record(phase, run, &name)?;\n+    self.clean(worktree)?;\n+    debug_assert!(self.exists(&name)?);\n     Ok(name)\n",
  }]);

  // 2. A result with a failing check.
  add({
    id: "t-late", title: "Refuse late saves from a stopped worker", age: 260, approved: 1,
    outcome: "A worker that was stopped can no longer change anything, even if its last save arrives late.",
    revisions: ["# Refuse late saves\n\n## Outcome\n\nA stopped worker cannot change anything.\n\n## Scope\n\n- In: saves, questions and results\n- Out: what the worker does with its own logins\n\n## Acceptance\n\n1. Given a stopped worker, when its save arrives late, then it is refused and nothing changes.\n2. Given a repeated save, when it arrives twice, then the second answers like the first.\n\n## Details\n\nEvery save names the worker and the save it builds on.\n"],
    phases: [
      phase("t-late", "Build", "result", {
        branch: "orchard/refuse-late-saves-build", baseCommit: "3934f32c11de", baseMoved: true,
        run: run(2, "acc-codex", 95, { endedAt: ago(14), ending: "finished" }),
        history: [run(1, "acc-codex", 180, { endedAt: ago(121), ending: "lost", detail: "The process ended without a word." })],
        save: { number: 6, commit: "a41f09c2be70", note: "Refuse a save that names an older worker", at: ago(14) },
        checks: [
          { name: "Repository checks", state: "pass", commit: "a41f09c2be70", attempt: 1, output: "all 6 steps passed" },
          {
            name: "Recovery journey", state: "fail", commit: "a41f09c2be70", attempt: 1,
            output: "running 11 tests\ntest late_save_after_restart ... FAILED\n\n---- late_save_after_restart ----\nassertion `left == right` failed\n  left: Refused(Outdated)\n right: Refused(Stopped)\n\ntest result: FAILED. 10 passed; 1 failed",
          },
        ],
        evidence: [
          ...everyWay("a41f09c2be70").slice(0, 2),
          { claim: "A late save changes nothing.", method: "Stopped a worker, then replayed its last save 100 times.", observed: "100 refusals. The save number stayed at 5.", commit: "a41f09c2be70", current: true },
          { claim: "A repeated save answers like the first.", method: "Sent save 5 twice.", observed: "Both returned the same commit.", commit: "77d0e1b4c9aa", current: false },
        ],
        result: {
          id: "res-late", commit: "a41f09c2be70", publication: 1, revision: 1, at: ago(14),
          summary: "Late saves are refused, also after a restart. One recovery test still expects the old wording of the refusal.",
          gaps: ["The refusal says “outdated” after a restart, where the test expects “stopped”.", "Not tried with two Orchards on one computer."],
        },
      }),
      phase("t-late", "Review", "blocked"),
    ],
  });
  log("t-late-build", 95, [
    ["orchard", "Started from save 3 with brief r1."],
    ["said", "The first worker already refuses old saves. The restart case is missing."],
    ["ran", "cargo test --locked --test recovery"],
    ["edited", "crates/store/src/saves.rs"],
    ["problem", "late_save_after_restart fails: it expects another word for the refusal."],
    ["said", "Both words are correct. I leave the test as it is and name this as a gap."],
    ["orchard", "Save 6: Refuse a save that names an older worker"],
  ], 2);
  changes.set("t-late-build", [
    {
      path: "crates/store/src/saves.rs", added: 6, removed: 2,
      patch: "--- a/crates/store/src/saves.rs\n+++ b/crates/store/src/saves.rs\n@@ -41,8 +41,12 @@ impl Store {\n     pub fn save(&mut self, save: &NewSave) -> Result<Receipt> {\n         let tx = self.write()?;\n-        let phase = tx.phase(save.phase)?;\n-        tx.insert_save(save)?;\n+        if let Some(receipt) = tx.receipt(save.id)? {\n+            return Ok(receipt);\n+        }\n+        let phase = tx.phase(save.phase)?;\n+        phase.worker_may_write(save.worker)?;\n+        tx.insert_save(save)?;\n         tx.commit()\n     }\n }\n",
    },
    {
      path: "crates/store/tests/saves.rs", added: 9, removed: 0,
      patch: "--- a/crates/store/tests/saves.rs\n+++ b/crates/store/tests/saves.rs\n@@ -88,0 +89,9 @@\n+#[test]\n+fn a_late_save_is_refused_after_a_restart() {\n+    let mut store = Fixture::with_one_save();\n+    store.stop_worker();\n+    let mut store = store.restart();\n+    let refusal = store.save_as_old_worker().unwrap_err();\n+    assert!(refusal.changed_nothing());\n+    assert_eq!(store.saves(), 1);\n+}\n",
    },
    { path: "docs/img/late-save.png", added: 0, removed: 0 },
  ]);

  // 3. A worker that stopped with unfinished edits.
  add({
    id: "t-drafts", title: "Package skills without their drafts", age: 320, approved: 1,
    outcome: "The skill package holds only finished skills, and building it twice gives the same file.",
    revisions: ["# Package skills without drafts\n\n## Outcome\n\nThe package holds only finished skills.\n\n## Scope\n\n- In: the build script and its check\n- Out: publishing the package\n\n## Acceptance\n\n1. Given a skill marked as a draft, when the package is built, then it is left out and named in the output.\n2. Given the same files, when it is built twice, then both files are equal.\n"],
    phases: [
      phase("t-drafts", "Build", "stopped", {
        branch: "orchard/package-skills-build", baseCommit: "66714c6e02ab", baseMoved: true, newerBase: NEWEST,
        run: run(1, "acc-codex", 80, {
          endedAt: ago(31), ending: "failed", atLimit: true, detail: "Usage limit reached. It resets at 23:40.",
          setAside: { ref: "refs/orchard/aside/t-drafts-build/1", files: 2 },
        }),
        save: { number: 2, commit: "c90d2247f1b8", note: "Leave drafts out and name them", at: ago(44) },
        checks: [
          { name: "Repository checks", state: "pass", commit: "c90d2247f1b8", attempt: 1 },
          { name: "Recovery journey", state: "cancelled", commit: "c90d2247f1b8", attempt: 1 },
        ],
      }),
      phase("t-drafts", "Review", "blocked"),
    ],
  });
  log("t-drafts-build", 80, [
    ["orchard", "Started from 66714c6 with brief r1."],
    ["said", "Drafts have no marker yet. I will read it from the skill’s first lines."],
    ["edited", "scripts/pack-engineering.py"],
    ["ran", "uv run scripts/pack-engineering.py --check"],
    ["orchard", "Save 2: Leave drafts out and name them"],
    ["said", "Now the second build. The dates inside the file still differ."],
    ["edited", "scripts/pack-engineering.py"],
    ["problem", "Usage limit reached. It resets at 23:40."],
    ["orchard", "The worker ended. 2 files changed after save 2 and were set aside."],
  ]);
  changes.set("t-drafts-build", [{
    path: "scripts/pack-engineering.py", added: 4, removed: 1,
    patch: "--- a/scripts/pack-engineering.py\n+++ b/scripts/pack-engineering.py\n@@ -30,3 +30,6 @@ def skills():\n     for path in sorted(root.iterdir()):\n-        yield path\n+        if is_draft(path):\n+            print(f\"left out: {path.name}\")\n+            continue\n+        yield path\n",
  }]);
  changes.set("refs/orchard/aside/t-drafts-build/1", [
    {
      path: "scripts/pack-engineering.py", added: 2, removed: 1,
      patch: "--- a/scripts/pack-engineering.py\n+++ b/scripts/pack-engineering.py\n@@ -52,2 +52,3 @@ def add(archive, path):\n-    info = ZipInfo(path.name)\n+    # TODO same date for every file\n+    info = ZipInfo(path.name, date_time=(1980, 1, 1,\n     archive.writestr(info, path.read_bytes())\n",
    },
    { path: "notes.txt", added: 1, removed: 0, patch: "--- /dev/null\n+++ b/notes.txt\n@@ -0,0 +1 @@\n+check zip order too\n" },
  ]);

  // 4. An approved design that someone edited, with an open question about the old one.
  const journey = "# Replay an approval after a restart\n\n## Outcome\n\nOne approval survives a restart and starts nothing twice.\n\n## Scope\n\n- In: the approval, its receipt and the waiting work\n- Out: anything on a network\n\n## Acceptance\n\n1. Given an approval, when Orchard restarts, then the approval is still there.\n2. Given a repeated tap, when it arrives after the restart, then nothing happens twice.\n\n## Details\n\nThe journey stops the program at five points and starts it again.\n";
  add({
    id: "t-replay", title: "Replay an approval after a restart", age: 150, approved: 3, by: "Sam",
    outcome: "One approval survives a restart and never starts anything twice.",
    revisions: [
      journey.replace("five points", "two points"), journey.replace("five points", "three points"), journey,
      journey.replace("then nothing happens twice.", "then nothing happens twice, and the screen says so within one second.").replace("five points", "six points"),
    ],
    requests: [ask({
      id: "req-point", taskId: "t-replay", phaseId: "t-replay-build", kind: "clarification", askedAt: ago(35), revision: 3,
      goal: "Cover every point where a restart can lose an approval.",
      situation: "The design names five points. The code has a sixth, between the receipt and the message.",
      ask: "Should the journey also stop between the receipt and the message?",
      options: [
        { responseId: "point-1", label: "Yes, stop there too", consequence: "The journey takes a little longer and covers the last gap." },
        { responseId: "point-2", label: "No, five are enough", consequence: "The sixth point stays untested and is named as a gap." },
      ],
      recommendation: "Yes, stop there too.", safeDefault: "The phase waits. Nothing is lost.",
    })],
    phases: [
      phase("t-replay", "Build", "asks", {
        branch: "orchard/replay-approval-build", baseCommit: "97d003d5e6f7",
        run: run(1, "acc-codex", 74, { revision: 3, endedAt: ago(35), ending: "asked" }),
        save: { number: 2, commit: "e2b77a10cd34", note: "Five stops, each with a restart", at: ago(35) },
        checks: [{ name: "Repository checks", state: "pass", commit: "e2b77a10cd34", attempt: 1 }, { name: "Recovery journey", state: "pass", commit: "e2b77a10cd34", attempt: 1 }],
      }),
      phase("t-replay", "Review", "blocked"),
    ],
  });
  log("t-replay-build", 74, [["orchard", "Started from 97d003d with brief r3."], ["said", "Five stops work. There is a sixth point the design does not name."]]);
  changes.set("t-replay-build", []);

  // 5. Ready to start.
  add({
    id: "t-logs", title: "Keep long logs readable", age: 45, approved: 1,
    outcome: "A log with 10,000 lines opens at once and shows the newest lines first.",
    revisions: ["# Keep long logs readable\n\n## Outcome\n\nA long log opens at once.\n\n## Scope\n\n- In: the log beside a task\n- Out: searching in logs\n\n## Acceptance\n\n1. Given 10,000 lines, when the log opens, then the newest 300 show within one second.\n2. Given an open log, when a line arrives, then the page does not jump.\n"],
    phases: [phase("t-logs", "Build", "ready"), phase("t-logs", "Review", "blocked")],
  });

  // 6. A question the Lead is looking at.
  add({
    id: "t-names", title: "Name branches the same way everywhere", age: 70, approved: 1,
    outcome: "Every branch Orchard makes can be traced to its task and phase by its name.",
    revisions: ["# Name branches the same way\n\n## Outcome\n\nA branch name tells you its task and phase.\n\n## Scope\n\n- In: branches Orchard makes\n- Out: your own branches\n\n## Acceptance\n\n1. Given a task and a phase, when work starts, then the branch is `orchard/<task>-<phase>`.\n2. Given a long title, when the name is made, then it has at most 60 characters.\n"],
    requests: [ask({
      id: "req-cut", taskId: "t-names", phaseId: "t-names-build", kind: "clarification", with: "lead", askedAt: ago(2),
      goal: "Make names that stay short and readable.",
      situation: "A long title has to be cut to 60 characters. The design does not say where.",
      ask: "May a long title be cut in the middle of a word?",
      options: [
        { responseId: "cut-1", label: "Cut at the last whole word", consequence: "Names are a little shorter and easy to read." },
        { responseId: "cut-2", label: "Cut at exactly 60", consequence: "Names keep more letters and may end in half a word." },
      ],
      recommendation: "Cut at the last whole word.", safeDefault: "The phase waits.",
    })],
    phases: [
      phase("t-names", "Build", "asks", {
        branch: "orchard/name-branches-build", baseCommit: "08cba06d1f4e",
        run: run(1, "acc-codex", 21, { endedAt: ago(2), ending: "asked" }),
        save: { number: 1, commit: "1f6ac3390d52", note: "Names from task and phase", at: ago(2) },
        checks: [{ name: "Repository checks", state: "running", commit: "1f6ac3390d52", attempt: 1 }],
      }),
      phase("t-names", "Review", "blocked"),
    ],
  });
  log("t-names-build", 21, [["orchard", "Started from 08cba06 with brief r1."], ["said", "Names work. Cutting long titles needs a rule."]]);

  // 7. Working now, with the first phase accepted.
  add({
    id: "t-pays", title: "Show who pays before every start", age: 400, approved: 1,
    outcome: "Nobody starts work without seeing which plan pays for it.",
    revisions: ["# Show who pays\n\n## Outcome\n\nThe plan that pays is on screen before every start.\n\n## Scope\n\n- In: Start and Continue\n- Out: counting what was spent\n\n## Acceptance\n\n1. Given an account, when Start is on screen, then the plan that pays is named beside it.\n"],
    phases: [
      phase("t-pays", "Build", "done", {
        branch: "orchard/show-who-pays-build", baseCommit: "99e3a26b7c10",
        run: run(1, "acc-codex", 300, { endedAt: ago(210), ending: "finished" }),
        save: { number: 3, commit: "d3385f6ab901", note: "Name the plan beside every start", at: ago(210) },
        checks: [{ name: "Repository checks", state: "pass", commit: "d3385f6ab901", attempt: 1 }, { name: "Recovery journey", state: "pass", commit: "d3385f6ab901", attempt: 1 }],
        result: {
          id: "res-pays", commit: "d3385f6ab901", publication: 1, revision: 1, at: ago(210), summary: "Start and Continue name the plan that pays.", gaps: [],
          decision: { kind: "accepted", by: "Drew", at: ago(180), checks: [{ name: "Repository checks", state: "pass", attempt: 1 }, { name: "Recovery journey", state: "waiting", attempt: 0 }] },
        },
      }),
      phase("t-pays", "Review", "working", {
        branch: "orchard/show-who-pays-review", baseCommit: "d3385f6ab901", run: run(1, "acc-claude", 12, { lastSign: ago(8) }),
      }),
    ],
  });
  log("t-pays-build", 300, [["orchard", "Started from 99e3a26 with brief r1."], ["orchard", "Save 3: Name the plan beside every start"]]);
  log("t-pays-review", 12, [
    ["orchard", "Started from d3385f6 with brief r1. This phase only reads."],
    ["said", "I will check every place that can start a worker."],
    ["ran", "rg \"start\" crates/host/src"],
    ["said", "Three places start a worker. Two name the plan. Reading the third."],
  ]);

  // 8. A design nobody approved yet.
  add({
    id: "t-guide", title: "Write the first-run guide", age: 25,
    outcome: "Someone new gets from an empty folder to a first accepted result without help.",
    revisions: ["# First-run guide\n\n## Outcome\n\nSomeone new reaches a first accepted result alone.\n\n## Scope\n\n- In: signing in, adding a project, one task\n- Out: writing packs\n\n## Acceptance\n\n1. Given an empty folder, when a new person follows the guide, then they accept a result within 20 minutes.\n"],
    phases: [phase("t-guide", "Build", "blocked", { blockedBy: "The brief is not approved yet." }), phase("t-guide", "Review", "blocked")],
  });

  // 9. Finished, with a question the Lead settled.
  add({
    id: "t-index", title: "List every journey in one index", age: 900, approved: 1,
    outcome: "You can find and run any recovery journey from one page.",
    revisions: ["# One index for journeys\n\n## Outcome\n\nEvery journey can be found from one page.\n\n## Scope\n\n- In: journeys that run on this computer\n\n## Acceptance\n\n1. Given a journey, when the index opens, then its command is on the page.\n2. Journeys are sorted by name.\n"],
    requests: [ask({
      id: "req-sort", taskId: "t-index", phaseId: "t-index-build", kind: "clarification", state: "answered", with: "lead", askedAt: ago(560),
      goal: "Put the journeys in a useful order.", situation: "Two journeys share a name and differ only in their folder.",
      ask: "Which one comes first when two journeys have the same name?",
      options: [
        { responseId: "sort-1", label: "Sort by folder next", consequence: "The order never changes between runs." },
        { responseId: "sort-2", label: "Keep the order on disk", consequence: "The order may differ between computers." },
      ],
      recommendation: "Sort by folder next.", safeDefault: "The phase waits.",
      answer: {
        kind: "interpretation", wording: 1, responseId: "sort-1", label: "Sort by folder next", by: "Lead", at: ago(556),
        note: "Same order on every computer.", basis: "Design r1, Acceptance 2: “Journeys are sorted by name.”",
      },
    })],
    phases: [
      phase("t-index", "Build", "done", {
        branch: "orchard/journey-index-build", baseCommit: "66714c6e02ab",
        run: run(2, "acc-codex", 550, { endedAt: ago(520), ending: "finished" }), history: [run(1, "acc-codex", 600, { endedAt: ago(560), ending: "asked" })],
        save: { number: 2, commit: "b7c4410e9d2f", note: "Index with commands", at: ago(520) },
        checks: [{ name: "Repository checks", state: "pass", commit: "b7c4410e9d2f", attempt: 1 }, { name: "Recovery journey", state: "pass", commit: "b7c4410e9d2f", attempt: 1 }],
        result: { id: "res-index", commit: "b7c4410e9d2f", publication: 1, revision: 1, at: ago(520), summary: "One page lists all four journeys with their commands.", gaps: [], decision: { kind: "accepted", by: "Drew", at: ago(500) } },
      }),
      phase("t-index", "Review", "done", {
        branch: "orchard/journey-index-review", baseCommit: "b7c4410e9d2f",
        run: run(1, "acc-claude", 490, { endedAt: ago(470), ending: "finished" }),
        save: { number: 1, commit: "b7c4410e9d2f", note: "Findings only", at: ago(470) },
        checks: [{ name: "Repository checks", state: "pass", commit: "b7c4410e9d2f", attempt: 1 }, { name: "Recovery journey", state: "pass", commit: "b7c4410e9d2f", attempt: 1 }],
        result: { id: "res-index-r", commit: "b7c4410e9d2f", publication: 1, revision: 1, at: ago(470), summary: "No problem found. All four commands run as written.", gaps: [], review: { word: "clear", generation: 1 }, decision: { kind: "accepted", by: "Drew", at: ago(450) } },
      }),
    ],
  });
  changes.set("b7c4410e9d2f", [
    { path: "journeys/README.md", added: 4, removed: 1, patch: "--- a/journeys/README.md\n+++ b/journeys/README.md\n@@ -1,3 +1,6 @@\n # Journeys\n-Look into the folders.\n+| Journey | Command |\n+|---|---|\n+| Recovery | `cargo test --test recovery` |\n+| Sign-in | `cargo test --test sign-in` |\n" },
    { path: "scripts/list-journeys.mjs", added: 2, removed: 0, becomes: "program", patch: "--- /dev/null\n+++ b/scripts/list-journeys.mjs\n@@ -0,0 +1,2 @@\n+#!/usr/bin/env node\n+for (const one of await journeys()) console.log(one.name, one.command);\n" },
  ]);
  tasks.at(-1)!.plan.words.push({ number: 1, by: "repository", point: "merged", reached: true, resultId: "res-index-r", at: ago(440), readAt: ago(2), fresh: true, proof: "The base branch contains its commit." });
  log("t-index-build", 550, [["orchard", "Save 2: Index with commands"]], 2);

  // 10. A project whose Lead waits for a tap. Its question changes just as it is answered.
  add({
    id: "t-council", projectId: "prj-pack", title: "Say when a council is worth it", age: 130, approved: 1,
    outcome: "An agent asks for a council only when the decision deserves one.",
    revisions: ["# When a council is worth it\n\n## Outcome\n\nCouncils are rare and useful.\n\n## Scope\n\n- In: the council skill\n\n## Acceptance\n\n1. Given a small fix, when an agent plans it, then it does not ask for a council.\n"],
    requests: [ask({
      id: "req-cost", taskId: "t-council", phaseId: "t-council-build", kind: "clarification", account: "acc-codex", askedAt: ago(17),
      goal: "Give the skill one clear rule.", situation: "The skill says “consequential” without an example. Two trial agents read it differently.",
      ask: "Is a change to a public contract always worth a council?",
      options: [
        { responseId: "cost-1", label: "Yes, always", consequence: "Every contract change costs two more reviews." },
        { responseId: "cost-2", label: "Only when it breaks readers", consequence: "Additions go through a normal review." },
      ],
      ownerBecause: "The Lead may not start by itself on this account.",
      recommendation: "Only when it breaks readers.", safeDefault: "The skill keeps its unclear wording.",
    })],
    phases: [
      phase("t-council", "Build", "asks", {
        branch: "orchard/council-worth-build", baseCommit: "4e1f0aa6b3c2",
        run: run(1, "acc-codex", 40, { endedAt: ago(17), ending: "asked" }),
        save: { number: 1, commit: "9ab03f55e771", note: "Shorter trigger", at: ago(17) },
        checks: [{ name: "Pack builds", state: "pass", commit: "9ab03f55e771", attempt: 1 }],
      }),
      phase("t-council", "Review", "blocked"),
    ],
  });
  log("t-council-build", 40, [["orchard", "Started from 4e1f0aa with brief r1."]]);

  logs.set("lead prj-orchard", [
    { n: 1, run: 3, at: ago(556), kind: "orchard", text: "Took the question about journeys with the same name." },
    { n: 2, run: 3, at: ago(556), kind: "said", text: "The approved design sorts by name. Sorting by folder next keeps that rule and is stable." },
    { n: 3, run: 3, at: ago(5), kind: "said", text: "Deleting kept edits is a decision. Passing it up with clearer words." },
    { n: 4, run: 4, at: ago(2), kind: "orchard", text: "Took the question about cutting long titles." },
  ]);
  leadNotes.set("prj-orchard", [{
    path: "notes/decisions.md", added: 3, removed: 0,
    patch: "--- /dev/null\n+++ b/notes/decisions.md\n@@ -0,0 +1,3 @@\n+Drew prefers a stable order over a fast one.\n+Deleting anything is Drew’s decision.\n+Branch names: orchard/<task>-<phase>.\n",
  }]);

  const feedback: World["feedback"] = new Map([["prj-orchard", [
    {
      id: "fb-2", expected: "The brief names the programs that run here.", observed: "cargo was missing and nothing said so.",
      impact: "Two tries and a workaround.", hypothesis: "The path of the sandbox is shorter than mine.", reproduction: "Run cargo --version as a worker.",
      account: "Codex", at: ago(30), taskId: "t-late", taskTitle: "Refuse late saves", phaseId: "t-late-build", phaseName: "Build",
    },
    { id: "fb-1", expected: "A question names its task.", observed: "It named only the phase.", impact: "I had to look it up.", account: "Codex", at: ago(550) },
  ]]]);

  // Three tasks with one goal. One is done, and the others are not.
  const initiatives: InitiativeSummary[] = [{
    id: "i-handoff", projectId: "prj-orchard", priority: usual, name: "Nothing is lost when a worker stops", version: 1, state: "under_way", running: [],
    goal: "Whatever stops a worker, the next one goes on from what it saved.",
    reachedWhen: "Every recovery journey passes, and no edit was lost for two weeks.",
    wantedBy: "2027-01-30", tasks: ["t-index", "t-aside", "t-late"],
  }];
  for (const task of tasks) if (initiatives[0]!.tasks.includes(task.id)) task.initiativeId = "i-handoff";

  for (const { phaseDetails, requests } of tasks) {
    for (const { run } of phaseDetails) Object.assign(run ?? {}, accounts.flatMap(({ id, signedIn }) => (id === run?.accountId && signedIn !== undefined ? [{ signedIn }] : []))[0]);
    // Each question of the story is from the last run of its phase.
    for (const r of requests) r.generation = phaseDetails.find(({ id }) => id === r.phaseId)?.run?.generation ?? 1;
  }
  return { owner: "Drew", projects, accounts, packs, bundles, plugins: { refused: [], missing: [], attached: [] }, readers: [], drafts: [], skillTexts, tasks, initiatives, proposals: [], texts, logs, changes, leadNotes, leadTalk, threads, feedback, trap: "req-cost" };
}

/** The Lead's list of new tasks. It suggests an agent for one line, one belongs to an initiative, and one is a draft that waits for another line and for a task. */
export function newTasks(project: Project, pack: Pack): Proposal {
  const flow = pack.workflows[0]!;
  const workflow = { id: flow.id, name: flow.name, pack: pack.name, packFrom: pack.from, phases: flow.phases };
  return {
    number: 4, projectId: project.id, accountId: "acc-codex", at: new Date().toISOString(), state: "open",
    why: "You asked for a way to take a month of work out of Orchard. The button comes last, because it calls the other two.",
    checks: project.checks, base: project.base, flags: [], drafts: [],
    tasks: [
      {
        key: "format", title: "Write a month as CSV", outcome: "A month can be written to a file that a spreadsheet opens.", workflow, approves: true, waits: [],
        design: "## Outcome\n\nA month becomes one CSV file.\n\n## Acceptance\n\n1. A spreadsheet opens it, with one line for each day.\n",
        starts: { accountId: "acc-codex", phases: ["Build", "Review"] },
      },
      {
        key: "kept", title: "Name the kept edits in the export", outcome: "The file says which edits no worker has used.", workflow, approves: true, waits: [], initiativeId: "i-handoff",
        design: "## Outcome\n\nEach line names the edits that were set aside.\n\n## Acceptance\n\n1. A day with kept edits names them.\n",
      },
      {
        key: "button", title: "Export button", outcome: "Somebody can export the month that they look at.", workflow, approves: false, flag: "export",
        design: "## Outcome\n\nOne button exports the month on screen.\n\n## Acceptance\n\n1. The file has the month on screen.\n\nNot known: where the button goes on a phone.\n",
        waits: [
          { onNew: "format", says: "Build waits until “Write a month as CSV” is merged.", why: "It calls the code that writes the file.", reached: false, until: "merged" },
          { on: "t-late", says: "Build waits until “Refuse late saves from a stopped worker” is merged.", why: "Both change the same screen.", reached: false, until: "merged" },
        ],
      },
    ],
  };
}
