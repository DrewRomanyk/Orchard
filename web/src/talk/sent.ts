import type { Host } from "../api/host.ts";

// What a tap took of the owner's words for a new task, until its end is known. Every window has these in the same place, so
// beside the tap of one window the words of another can stand, and they were not sent.

/** What the owner chose for a new task beside their words. */
export const startOf = (key: string) => `${key} start`;
/** Their tap that nobody knows the end of, to somebody who is there. */
export const toldOf = (key: string) => `${key} sent`;
/** The same to a Lead that begins with it. */
export const tappedOf = (key: string) => `${key} begun`;

type Drafts = Pick<Host, "draft" | "setDraft">;
/** Every such tap keeps the `start` of then. */
interface Tap { start?: unknown }

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** What the tap at `tap` sent is no longer the owner's to send. What was written or chosen for something else stays. */
export function sentAway(host: Drafts, key: string, tap: string, text = ""): void {
  const start = host.draft<Tap>(tap)?.start;
  if ((host.draft<string>(key) ?? "").trim() === text) host.setDraft(key, undefined);
  if (same(host.draft(startOf(key)), start)) host.setDraft(startOf(key), undefined);
  host.setDraft(tap, undefined);
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it.
 */
export function letGo(host: Drafts, key: string): void {
  const tapped = host.draft<Tap & { body: { project?: { name: string; folder: string } } }>(tappedOf(key));
  const start = host.draft<object>(startOf(key));
  if (tapped?.body.project && same(start, tapped.start)) host.setDraft(startOf(key), { ...start, name: tapped.body.project.name, folder: tapped.body.project.folder });
  host.setDraft(tappedOf(key), undefined);
}
