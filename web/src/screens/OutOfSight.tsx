import * as paths from "../api/paths.ts";
import type { InboxItem, Phase, Task, TaskSummary } from "../api/types.ts";
import { inWords, unseenIn, type State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";

// A plugin runs the worker and cannot say how it is. The Host says since when, and later that it needs the owner.

export const CannotSee = ({ what = "it", since }: { what?: string; since: string }) => <>, but Orchard cannot see <Inert text={what} /> since <When at={since} /></>;

/** What a task is at, and since when nobody can tell. */
export function AtNow({ task, state, about }: { task: TaskSummary; state: State; about: InboxItem[] }) {
  const { of, unseen } = unseenIn(task, state, about);
  const since = unseen.map((phase) => phase.unseen!.since).sort()[0];
  return (
    <>
      <Inert text={inWords(task, state, about)} />
      {since !== undefined && <CannotSee since={since} what={of.length === 1 ? "it" : of.length === unseen.length ? "them" : list(unseen.map(({ name }) => name))} />}
    </>
  );
}

/** The same behind the word for one phase. */
export const PhaseUnseen = ({ phase: { unseen } }: { phase: TaskSummary["phases"][number] }) => unseen && <CannotSee since={unseen.since} />;

/** What the owner can do about it, on the card of the worker. */
export function Unseen({ phase, task }: { phase: Phase; task: Task }) {
  const unseen = task.phases.find(({ id }) => id === phase.id)?.unseen;
  return unseen && (
    <p>Not seen since <When at={unseen.since} />. <Inert text={unseen.why} /> That does not end it, and what it hands in counts. Stop it if this stays so.</p>
  );
}

/** Whether the Host says that the owner has to look at it. */
export const useAsksAboutUnseen = (phase: Phase) =>
  useRead(paths.read.inbox).value?.items.some(({ kind, section, phaseId }) => kind === "unseen" && section === "needs_you" && phaseId === phase.id) ?? false;
