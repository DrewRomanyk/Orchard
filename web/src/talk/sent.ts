import type { Host } from "../api/host.ts";
import { startOf } from "../api/kept.ts";

// What a tap took of the owner's words for a new task or initiative, until its end is known. Every window has these in the
// same place, so beside the tap of one window the words of another can stand, and they were not sent.

export { startOf };
/** Their tap that nobody knows the end of, to somebody who is there. */
export const toldOf = (key: string) => `${key} sent`;
/** The same to a Lead that begins with it. */
export const tappedOf = (key: string) => `${key} begun`;

type Drafts = Pick<Host, "draft" | "setDraft" | "wentWith">;

interface Sent { text?: string }

/** Of a tap from before 2026-12-29 only its words say what it took. Another window may have written others since. */
const sameWords = (host: Drafts, key: string, tap: string): boolean => {
  const [words, sent] = [host.draft<string | { goal?: string }>(key), host.draft<{ body?: Sent; told?: Sent } & Sent>(tap)];
  return ((typeof words === "object" ? words.goal : words) ?? "").trim() === ((sent?.body ?? sent?.told ?? sent)?.text ?? "");
};
const went = (host: Drafts, one: string, key: string, tap: string): boolean => host.wentWith(one, tap) ?? sameWords(host, key, tap);

/** What the tap at `tap` sent is no longer the owner's to send. What was written since stays, with what was chosen for it. */
export function sentAway(host: Drafts, key: string, tap: string): void {
  const gone = [key, startOf(key)].filter((one) => went(host, one, key, tap));
  for (const one of [...gone, tap]) host.setDraft(one, undefined);
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it.
 */
export function letGo(host: Drafts, key: string): void {
  const tap = tappedOf(key);
  const project = host.draft<{ body: { project?: { name: string; folder: string } } }>(tap)?.body.project;
  const others = [key, startOf(key)].some((one) => host.draft(one) !== undefined && !went(host, one, key, tap));
  if (project && !others) host.setDraft(startOf(key), { ...host.draft<object>(startOf(key)), name: project.name, folder: project.folder });
  host.setDraft(tap, undefined);
}
