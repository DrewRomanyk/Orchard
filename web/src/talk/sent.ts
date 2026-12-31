import type { Host } from "../api/host.ts";
import { NEW_INITIATIVE, startOf } from "../api/kept.ts";
import type { BeginWithLead, NewAim } from "../api/types.ts";
import { guess, UNNAMED_INITIATIVE } from "../screens/named.ts";

// What a tap took of the owner's words for a new task or initiative, until its end is known. Every window has these in the
// same place, so beside the tap of one window the words of another can stand, and they were not sent.

export { startOf };
/** Their tap that nobody knows the end of, to somebody who is there. */
export const toldOf = (key: string) => `${key} sent`;
/** The same to a Lead that begins with it. */
export const tappedOf = (key: string) => `${key} begun`;

type Drafts = Pick<Host, "draft" | "setDraft" | "wentWith" | "catchUp">;

interface Sent { text?: string; prompt?: string }

interface Begun { prompt?: string; body: Pick<BeginWithLead, "text" | "newInitiative" | "project"> }

/** Only the prompt goes back in its field. Context stays with the project. */
export const original = ({ body, prompt }: Begun) => prompt === undefined ? body : { ...body, text: prompt };

/** Of a tap from before 2026-12-29 only its words say what it took. Another window may have written others since. */
const sameWords = (host: Drafts, key: string, tap: string): boolean => {
  const [words, sent] = [host.draft<string | { goal?: string }>(key), host.draft<{ body?: Sent; told?: Sent } & Sent>(tap)];
  return ((typeof words === "object" ? words.goal : words) ?? "").trim() === (sent?.prompt ?? sent?.told?.prompt ?? (sent?.body ?? sent?.told ?? sent)?.text ?? "");
};
const went = (host: Drafts, one: string, key: string, tap: string): boolean => host.wentWith(one, tap) ?? sameWords(host, key, tap);

/** What the tap at `tap` sent is no longer the owner's to send. What was written since stays, with what was chosen for it. */
export function sentAway(host: Drafts, key: string, tap: string): void {
  const gone = [key, startOf(key)].filter((one) => went(host, one, key, tap));
  for (const one of [...gone, tap]) host.setDraft(one, undefined);
}

/** Words below those that stand there. */
export const beside = (there: string, words: string): string => (there.trim() ? `${there.trimEnd()}\n\n${words}` : words);

const lines = (text: string) => `\n${text.trim().replace(/[^\S\n]+$/gm, "")}\n`;
/** Whether they stand there as lines of their own. */
export const hasLines = (there: string, words: string): boolean => lines(there).includes(lines(words));
/** Whether they stand there already: as lines of their own, or at the beginning, where the owner went on from them. A piece of another word is not them. */
const standsIn = (there: string, words: string) => hasLines(there, words) || there.trim().startsWith(words.trim()) && !/^[\p{L}\p{N}]/u.test(there.trim().slice(words.trim().length));

/**
 * Gives the owner the words of a tap that did not arrive, beside what another window wrote there since. What else they said
 * about a new initiative comes back where nothing stands now. A name that is only the guess from these words does not. If all of
 * it is there nothing is written: the tap can arrive after all, and then these go with it.
 */
export function giveBack(host: Drafts, key: string, { text: sent, prompt, newInitiative: aim }: Sent & { newInitiative?: NewAim } = {}): void {
  const text = prompt ?? sent;
  host.catchUp(key, host.draft(tappedOf(key)) ? tappedOf(key) : toldOf(key));
  if (!text?.trim()) return;
  const kept = host.draft<string | { goal?: string }>(key);
  const there = (typeof kept === "object" ? kept.goal : kept) ?? "";
  const words = standsIn(there, text) ? there : beside(there, text);
  if (!key.startsWith(NEW_INITIATIVE)) return words === there ? undefined : host.setDraft(key, words);
  const { name, reachedWhen, wantedBy } = aim ?? {};
  // A field that was emptied keeps an empty text, and nothing stands there either.
  const stands = Object.fromEntries(Object.entries(kept ?? {}).filter(([, one]) => one.trim()));
  const next = {
    ...(name && ![guess(text, true), UNNAMED_INITIATIVE].includes(name) && { name }), ...(reachedWhen && { reachedWhen }), ...(wantedBy && { wantedBy }),
    ...stands, goal: words,
  };
  if (Object.entries(next).some(([field, one]) => one !== (stands as Record<string, string>)[field])) host.setDraft(key, next);
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it. What was chosen since goes first.
 */
export function letGo(host: Drafts, key: string): void {
  const tap = tappedOf(key);
  host.catchUp(key, tap);
  const sent = host.draft<Begun>(tap);
  const project = sent?.body.project;
  const isChosen = host.draft(startOf(key)) !== undefined && !went(host, startOf(key), key, tap);
  if (sent) giveBack(host, key, original(sent));
  if (project && !isChosen) host.setDraft(startOf(key), { ...host.draft<object>(startOf(key)), name: project.name, ...(!project.checkout && { folder: project.folder }) });
  host.setDraft(tap, undefined);
}
