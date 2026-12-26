import type * as T from "../src/api/types.ts";
import type { World } from "./story.ts";

// What the Host's `priority.rs` and `home.rs` say, as far as the page can see it.

const LEVELS: T.Priority[] = ["low", "normal", "high", "urgent"];

/** What the owner said about priorities and the order, and which answers of a Lead they looked at. */
export class Home {
  readonly own = new Map<string, T.Priority>();
  readonly lookedAt = new Set<string>();
  /** What the worker of a phase said or did last. */
  readonly steps = new Map<string, T.LatestStep>();
  sorted: T.Sorted = "blocking";

  private readonly world: World;
  constructor(world: World) { this.world = world; }

  /** The nearest that says one counts. */
  #ranked(own: string, ...above: [T.PriorityFrom, string | undefined][]): T.Ranked {
    for (const [from, id] of [["own", own], ...above] as [T.PriorityFrom, string | undefined][]) {
      const level = id === undefined ? undefined : this.own.get(id);
      if (level) return { level, from };
    }
    return { level: "normal", from: "nobody" };
  }
  ofProject = (id: string) => this.#ranked(id);
  ofInitiative = ({ id, projectId }: Pick<T.InitiativeSummary, "id" | "projectId">) => this.#ranked(id, ["project", projectId]);
  ofTask = ({ id, initiativeId, projectId }: Pick<T.Task, "id" | "initiativeId" | "projectId">) => this.#ranked(id, ["initiative", initiativeId], ["project", projectId]);

  /** How many open tasks stand still behind it. */
  #holdsUp(id: string): number {
    const behind = new Set<string>();
    const add = (on: string) => {
      for (const task of this.world.tasks) {
        if (behind.has(task.id) || task.id === id || task.stage !== "open" || !task.waits.some((wait) => wait.on === on)) continue;
        behind.add(task.id);
        add(task.id);
      }
    };
    add(id);
    return behind.size;
  }

  lines(inbox: Pick<T.Inbox, "items" | "asks" | "leads" | "proposals" | "drafts" | "threads">, threads: T.Thread[]): T.InboxLine[] {
    const project = (id: string) => this.ofProject(id).level;
    const lines: T.InboxLine[] = [
      ...inbox.items.filter(({ section }) => section === "needs_you").map((item): T.InboxLine => {
        const task = this.world.tasks.find(({ id }) => id === item.taskId)!;
        return { of: "item", id: item.id, priority: this.ofTask(task).level, holdsUp: this.#holdsUp(task.id), since: item.at };
      }),
      ...inbox.asks.map((id): T.InboxLine => ({ of: "initiative", id, priority: this.ofInitiative(this.world.initiatives.find((one) => one.id === id)!).level, holdsUp: 0 })),
      ...inbox.leads.map((id): T.InboxLine => ({ of: "lead", id, priority: project(id), holdsUp: 0, ...since(this.world.leadTalk.get(id)?.find(({ state }) => state === "waits")?.at) })),
      ...inbox.proposals.map(({ projectId, message }): T.InboxLine => ({ of: "list", id: projectId, ...(message !== undefined && { message }), priority: project(projectId), holdsUp: 0,
        ...since(this.world.proposals.find((one) => one.projectId === projectId && one.state === "open" && one.message?.n === message)?.at) })),
      ...inbox.threads.map((id): T.InboxLine => ({ of: "thread", id, priority: "normal", holdsUp: 0, ...since(threads.find((one) => one.id === id)?.waits) })),
      ...inbox.drafts.map((number): T.InboxLine => {
        const draft = this.world.drafts.find((one) => one.number === number)!;
        return { of: "draft", id: String(number), priority: project(draft.projectId), holdsUp: 0, since: draft.at };
      }),
    ];
    const [blocks, ranks] = [(a: T.InboxLine, b: T.InboxLine) => b.holdsUp - a.holdsUp, (a: T.InboxLine, b: T.InboxLine) => LEVELS.indexOf(b.priority) - LEVELS.indexOf(a.priority)];
    const first = { blocking: [blocks, ranks], priority: [ranks, blocks], oldest: [] }[this.sorted];
    return lines.sort((a, b) => first.reduce((sum, by) => sum || by(a, b), 0) || ((a.since ?? "~") < (b.since ?? "~") ? -1 : 1));
  }
}

const since = (at: string | undefined) => (at === undefined ? {} : { since: at });
