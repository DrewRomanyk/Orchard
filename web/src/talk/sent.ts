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
/** Every such tap keeps the `start` of then, or null. One from before 2026-12-29 does not say it, and counts as the only one there. */
export interface Tap { start?: unknown }

/** What to keep with a tap. */
export const startNow = (host: Drafts, key: string): object | null => host.draft<object>(startOf(key)) ?? null;
const isItsOwn = (host: Drafts, key: string, tap: Tap | undefined) => tap?.start === undefined || JSON.stringify(startNow(host, key)) === JSON.stringify(tap.start);

/** What the tap at `tap` sent is no longer the owner's to send. What was written for something else stays, with what was chosen for it. */
export function sentAway(host: Drafts, key: string, tap: string, text = ""): void {
  const words = (host.draft<string>(key) ?? "").trim();
  const isIts = (words === "" || words === text) && isItsOwn(host, key, host.draft<Tap>(tap));
  if (words === text) host.setDraft(key, undefined);
  if (isIts) host.setDraft(startOf(key), undefined);
  host.setDraft(tap, undefined);
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it.
 */
export function letGo(host: Drafts, key: string): void {
  const tapped = host.draft<Tap & { body: { project?: { name: string; folder: string } } }>(tappedOf(key));
  if (tapped?.body.project && isItsOwn(host, key, tapped)) host.setDraft(startOf(key), { ...startNow(host, key), name: tapped.body.project.name, folder: tapped.body.project.folder });
  host.setDraft(tappedOf(key), undefined);
}
