import type { Task } from "../api/types.ts";
import { textAt, type TextAt } from "../ui/design.ts";
import { useDraft } from "../ui/use.ts";

/** What the owner is writing in a text of a task and did not save yet. */
export interface TextDraft {
  /** The revision of this text that it started from. 0 if there was none. */
  after: number;
  text: string;
  /** The number of the owner's yes to the brief that a design was begun for. */
  accepted?: number | undefined;
}

export const textKey = (task: Pick<Task, "id">, at: TextAt): string => `${at} ${task.id}`;

export const useTextDraft = (task: Pick<Task, "id">, at: TextAt) => useDraft<TextDraft>(textKey(task, at));

/** Goes on with what the owner began, or starts from the newest revision, or from the template where nobody wrote a design yet. */
export function useWriting(task: Task, at: TextAt): () => void {
  const [draft, set] = useTextDraft(task, at);
  const { newest } = textAt(task, at);
  return () => { if (!draft) set({ after: newest?.number ?? 0, text: newest?.text ?? task.designing?.template ?? "", ...(task.designing && at === "design" && { accepted: task.designing.accepted?.number }) }); };
}
