import type { Host } from "../api/host.ts";
import { startOf } from "../api/kept.ts";

// What a tap took of the owner's words for a new task or initiative, until its end is known. Every window has these in the same place, so
// beside the tap of one window the words of another can stand, and they were not sent.

export { startOf };
/** Their tap that nobody knows the end of, to somebody who is there. */
export const toldOf = (key: string) => `${key} sent`;
/** The same to a Lead that begins with it. */
export const tappedOf = (key: string) => `${key} begun`;

type Drafts = Pick<Host, "draft" | "setDraft" | "wentWith">;

/** What the tap at `tap` sent is no longer the owner's to send. What was written since stays, with what was chosen for it. */
export function sentAway(host: Drafts, key: string, tap: string): void {
  for (const one of [key, startOf(key)]) if (host.wentWith(one, tap)) host.setDraft(one, undefined);
  host.setDraft(tap, undefined);
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it.
 */
export function letGo(host: Drafts, key: string): void {
  const tap = tappedOf(key);
  const project = host.draft<{ body: { project?: { name: string; folder: string } } }>(tap)?.body.project;
  const others = [key, startOf(key)].some((one) => host.draft(one) !== undefined && !host.wentWith(one, tap));
  if (project && !others) host.setDraft(startOf(key), { ...host.draft<object>(startOf(key)), name: project.name, folder: project.folder });
  host.setDraft(tap, undefined);
}
