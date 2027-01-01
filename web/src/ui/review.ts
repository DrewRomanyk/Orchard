import type { ArtifactEntry } from "../api/types.ts";

export type Section = "diff" | "checks" | "reviewers" | "votes" | "discussion" | "targets";
export type Subject = { type: "team" | "person"; id: string };
export type Item = {
  id?: string; version?: string; required?: string; title?: string; result?: string;
  subject?: Subject; requested?: boolean; vote?: string; counts?: string; voter?: string;
  entry?: string; effects?: string[]; summary?: string; application?: string; patch?: string; path?: string;
};
export type Part = { status: "complete" | "partial" | "unknown" | "unsupported" | "denied"; items?: Item[] };
export type Parts = Partial<Record<Section, Part>>;

export function decoded<T>(text: string | undefined): T | undefined {
  if (!text) return undefined;
  try { return JSON.parse(text) as T; } catch { return undefined; }
}

export function partNotice(name: Section, part: Part | undefined) {
  const label = name === "discussion" ? "comments" : name;
  switch (part?.status) {
    case "unsupported": return name === "diff" ? "This source doesn’t report a diff." : undefined;
    case "denied": return `This account can’t read ${label}.`;
    case "partial": return name === "diff" ? "Only part of the diff is shown." : `Only some ${label} are shown.`;
    case "complete": return undefined;
    default: return `Couldn’t read ${label}.`;
  }
}

export function checksOf(items: Item[]) {
  const passed = items.filter((item) => item.result === "passed");
  const visible = items.filter((item) => item.result !== "passed" || passed.length <= 5);
  visible.sort((a, b) => Number(b.result === "failed") - Number(a.result === "failed"));
  return { visible, folded: passed.length > 5 ? passed : [] };
}

export type Review = { name: string; waiting?: boolean | undefined; pending?: Item; votes: Item[]; requests: ArtifactEntry[] };

/** Only a matching source ID joins a request to a vote. Equal display names never do. */
export function reviewsOf(parts: Parts, entries: ArtifactEntry[], names: Map<string, string>, approval = new Map<string, boolean>()) {
  const rows = new Map<string, Review>();
  const row = (subject: Subject | undefined) => {
    const key = subject ? `${subject.type}/${subject.id}` : `unknown/${rows.size}`;
    const found = rows.get(key);
    if (found) return found;
    const name = subject ? names.get(key) ?? subject.id : "Unknown reviewer";
    const made: Review = { name, waiting: approval.get(key), votes: [], requests: [] };
    rows.set(key, made);
    return made;
  };
  for (const item of parts.reviewers?.items ?? []) row(item.subject).pending = item;
  for (const item of parts.votes?.items ?? []) row(item.voter ? { type: "person", id: item.voter } : undefined).votes.push(item);
  for (const entry of entries) {
    if (entry.reviewRequested) row(decoded<Subject>(entry.recipient)).requests.push(entry);
  }
  return [...rows.values()];
}

export function waiting(item: Item | undefined, approval?: boolean) {
  if (approval ?? item?.requested) return "waiting";
  if (item?.required === "yes") return item.requested === false ? "required, not asked yet" : "required";
  return undefined;
}

export function lineCounts(items: Item[]) {
  let added = 0, removed = 0;
  for (const item of items) {
    for (const line of item.patch?.split("\n") ?? []) {
      if (line.startsWith("+")) added++;
      if (line.startsWith("-")) removed++;
    }
  }
  return { added, removed };
}
