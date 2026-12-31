import type * as T from "../src/api/types.ts";
import { COLORS, isColor, isEmoji, isKey, taskName } from "../src/ui/identity.ts";

const ICONS: T.ProjectIcon[] = ["box", "rocket", "globe", "bolt", "shield", "mountain", "card", "flask"];

type Named = Pick<T.Project, "id" | "name" | "identity" | "earlierKeys">;
type Refuse = (error: "invalid" | "blocked" | "outdated", message: string) => Error;

/** The icons, colors and keys of projects, and the numbers of tasks, as crates/store/src/identities.rs gives them. */
export class Names {
  readonly #numbers = new Map<string, number>();
  readonly #last = new Map<string, number>();
  /** The keys of deleted projects. */
  readonly #gone = new Set<string>();
  readonly #refuse: Refuse;

  constructor(refuse: Refuse) {
    this.#refuse = refuse;
  }

  suggest(name: string, all: Named[]): Pick<T.Project, "identity" | "earlierKeys"> {
    const words = name.toUpperCase().split(/[^A-Z0-9]+/).map((word) => word.replace(/^\d+/, "")).filter(Boolean);
    const whole = words.join("") || "PRJ";
    const likely = [words.map((word) => word[0]).join("").slice(0, 4), whole.slice(0, 3), whole.slice(0, 4), whole.slice(0, 2)];
    const taken = new Set([...this.#gone, ...all.flatMap((one) => [one.identity.key, ...one.earlierKeys])]);
    const isFree = (key: string) => isKey(key) && !taken.has(key);
    let key = likely.find(isFree);
    for (let n = 2; key === undefined; n++) if (isFree(whole[0]! + n)) key = whole[0]! + n;
    const colors = Object.keys(COLORS);
    return { identity: { icon: ICONS[all.length % ICONS.length]!, color: colors[all.length % colors.length]!, key }, earlierKeys: [] };
  }

  /** `tasks` are all there are, in the order in which they were made. */
  shortName({ id, projectId }: Pick<T.Task, "id" | "projectId">, tasks: Pick<T.Task, "id" | "projectId">[], project: Named | undefined): string {
    for (const task of [...tasks, { id, projectId }]) {
      if (this.#numbers.has(task.id)) continue;
      const number = (this.#last.get(task.projectId) ?? 0) + 1;
      this.#last.set(task.projectId, number);
      this.#numbers.set(task.id, number);
    }
    return `${project?.identity.key ?? "GONE"}-${this.#numbers.get(id)}`;
  }

  find(name: string, tasks: Pick<T.Task, "id" | "projectId">[], all: Named[]): string | undefined {
    const typed = taskName(name);
    const project = typed && all.find((one) => one.identity.key === typed.key || one.earlierKeys.includes(typed.key));
    return project && tasks.find((task) => task.projectId === project.id && this.shortName(task, tasks, project) === `${project.identity.key}-${typed.number}`)?.id;
  }

  set(project: Named, { identity, was }: T.SetIdentity, all: Named[]): void {
    const now = project.identity;
    const mark = identity.icon !== was.icon || identity.emoji !== was.emoji;
    const { icon, emoji } = mark ? identity : now;
    const color = identity.color !== was.color ? identity.color : now.color;
    const key = (identity.key === was.key ? now.key : identity.key).trim().toUpperCase();
    if (!isKey(key)) throw this.#refuse("invalid", "A key has 2 to 4 characters: a letter from A to Z, and then more letters or digits.");
    if (!isColor(color)) throw this.#refuse("invalid", "A color is a # and six digits from 0 to f, such as #4338ca.");
    if (emoji !== undefined && !isEmoji(emoji)) throw this.#refuse("invalid", "Choose exactly one emoji, and no other text.");
    const facts = (one: T.ProjectIdentity) => [one.icon, one.emoji, one.color, one.key].join(" ");
    if ((mark && (now.icon !== was.icon || now.emoji !== was.emoji)) ||
      (identity.color !== was.color && now.color !== was.color) || (identity.key !== was.key && now.key !== was.key) ||
      (facts(identity) === facts(was) && facts(now) !== facts(was))) throw this.#refuse("outdated", "This has changed since the page showed it.");
    const others = all.filter((one) => one.id !== project.id);
    const has = others.find((one) => one.identity.key === key);
    const had = others.find((one) => one.earlierKeys.includes(key));
    if (has) throw this.#refuse("blocked", `“${has.name}” has the key ${key}. Choose another one.`);
    if (had) throw this.#refuse("blocked", `“${had.name}” had the key ${key} before, and its old links still use it. Choose another one.`);
    if (this.#gone.has(key)) throw this.#refuse("blocked", `A project that you deleted had the key ${key}. An old link must not lead to another task, so choose another one.`);
    const old = project.identity.key;
    project.earlierKeys = [...project.earlierKeys, ...(old === key ? [] : [old])].filter((one) => one !== key);
    project.identity = { icon, ...(emoji !== undefined && { emoji: emoji.trim() }), color: color.toLowerCase(), key };
  }

  forget({ identity, earlierKeys }: Named): void {
    for (const key of [identity.key, ...earlierKeys]) this.#gone.add(key);
  }
}
