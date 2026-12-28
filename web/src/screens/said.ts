import { useEffect, useSyncExternalStore } from "react";
import { ANSWER } from "../api/kept.ts";
import type { HelpRequest, Task } from "../api/types.ts";
import { useHost, withWords, wordsAbout, type Words } from "../ui/use.ts";
import type { Said, wording } from "./answer.ts";

// What the owner chose and wrote for each question so far. One button sends it for several, so it stands apart from the fields.

/** The answer "Something else". */
export const NONE = -1;

export type Wording = NonNullable<HelpRequest["original"]>;

export interface Begun {
  request: HelpRequest;
  /** The words that the owner answers: the newest ones, or with `own` what the worker asked before the Lead reworded it. */
  asked: Wording;
  own: boolean;
  words: Words;
  /** Whether the owner answers in their own words alone. */
  none: boolean;
  /** What is still missing. */
  missing: "choice" | "text" | undefined;
  /** Whether the owner did anything here yet. */
  touched: boolean;
  write: (next: Partial<Words>) => void;
  answerOwn: (own: boolean) => void;
  drop: () => void;
}

/** Every draft of an answer to this question. Each wording has its own, so that no choice moves from one to the other. */
export const draftsOf = (id: string) => ({ newest: `${ANSWER}${id}`, own: `${ANSWER}${id} as asked`, which: `${ANSWER}${id} which` });

/** Drops what the owner began to answer and nobody can answer any more. The question itself may not be on the page then. */
export function useNoneOver({ requests }: Pick<Task, "requests">): void {
  const host = useHost();
  useEffect(() => {
    const over = requests.filter(({ state, answer }) => state === "closed" || answer?.kind === "decision");
    for (const key of over.flatMap(({ id }) => Object.values(draftsOf(id)))) if (host.draft(key) !== undefined) host.setDraft(key, undefined);
  }, [host, requests]);
}

export function useBegun(requests: HelpRequest[]): Begun[] {
  const host = useHost();
  const drafts = requests.map(({ id }) => draftsOf(id));
  const snapshot = () => JSON.stringify(drafts.map((keys) => Object.values(keys).map((key) => host.draft(key) ?? null)));
  useSyncExternalStore(host.subscribe, snapshot, snapshot);
  return requests.map((request, i) => {
    const keys = drafts[i]!;
    const own = request.original !== undefined && (host.draft<boolean>(keys.which) ?? host.draft(keys.own) !== undefined);
    const asked = own ? request.original! : request;
    const key = own ? keys.own : keys.newest;
    const words = wordsAbout(JSON.stringify([request.wordings, asked.ask, asked.situation, asked.options]), host.draft<Words>(key));
    const none = asked.options.length === 0 || words.choice === NONE;
    return {
      request, asked, own, words, none,
      missing: !none && words.choice === undefined ? "choice" : none && !words.text.trim() ? "text" : undefined,
      touched: words.choice !== undefined || words.text.trim() !== "",
      write: (next) => host.setDraft(key, withWords(words, next)),
      answerOwn: (yes) => host.setDraft(keys.which, yes),
      drop: () => { for (const one of Object.values(keys)) host.setDraft(one, undefined); },
    };
  });
}

/** What is sent for it, out of the words of the question that the owner read. Nothing if they do not hold the chosen option. */
export function saidTo({ request: { id }, own, none, words }: Begun, read: Pick<ReturnType<typeof wording>, "options" | "original">): Said | undefined {
  const asked = own && read.original ? read.original : read;
  const option = none ? undefined : asked.options[words.choice!];
  if (!none && !option) return undefined;
  const note = words.text.trim();
  return { id, ...(asked === read ? {} : { wording: 1 }), ...(option ? { responseId: option.responseId } : {}), ...(note ? { note } : {}) };
}
