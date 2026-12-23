import type { InboxItem } from "../api/types.ts";
import { plain } from "../text/inert.ts";
import { href, NEEDS_YOU } from "./route.ts";
import { stateWord } from "./words.ts";

// What a notification says, which thing it belongs to and where it leads. frame/Notices.tsx shows them.

/** What a notification may say: everything, or for a shared screen only that something waits. */
export type Notify = "all" | "bare";

export interface Notice {
  title: string;
  body: string;
  /** Its place on the page. */
  to: string;
}

export const needsOf = (items: InboxItem[]): InboxItem[] => items.filter((item) => item.section === "needs_you");

/** Where one can decide about an item. */
export function placeOf(item: InboxItem): string {
  return href(["tasks", item.taskId], {
    phase: item.phaseId,
    question: item.requestId,
    show: item.kind === "approve_design" ? "design" : undefined,
  });
}

/**
 * The same for as long as the same thing waits. The Host's ID stays when a phase needs something else.
 * A second result or stop can take the place of the first while this page hears nothing, so their time counts too.
 */
export function thingOf({ kind, taskId, phaseId, requestId, at }: InboxItem): string {
  return JSON.stringify([kind, taskId, phaseId ?? "", requestId ?? "", kind === "result" || kind === "stopped" ? at : ""]);
}

/** Systems show a few lines, and a text without an end should not fill the screen. */
const LONGEST = 200;

const line = (text: string) => {
  const all = [...plain(text.replace(/\s+/g, " ").trim())];
  return all.length > LONGEST ? `${all.slice(0, LONGEST - 1).join("")}…` : all.join("");
};

/** For what waits: one thing by its name, several as a number. Nothing for nothing. */
export function noticeOf(items: InboxItem[], notify: Notify): Notice | undefined {
  const [item] = items;
  if (!item) return undefined;
  if (items.length > 1) return { title: "Orchard", body: `${items.length} new things need you`, to: NEEDS_YOU };
  const to = placeOf(item);
  if (notify === "bare") return { title: "Orchard", body: "Something needs you", to };
  const title = `${stateWord[item.kind]} · ${line(item.project)}`;
  // The words of a question are a worker's, or the Lead's. They stand in quotes and never in the title.
  return { title, body: item.kind === "question" ? `${line(item.detail)}\nAsked: “${line(item.title)}”` : line(item.title), to };
}
