import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Note as NoteBody, Phase, Task } from "../api/types.ts";
import { Textarea } from "../components/textarea.tsx";
import { Act, Field, OldWords } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useWords } from "../ui/use.ts";
import { approved, designChanged, undecided, worker, workerChanged } from "./facts.ts";
import { Outdates } from "./Question.tsx";

/** Whether a note from the owner still reaches a worker of this phase. */
export const takesNotes = (phase: Phase, task: Task) => task.stage !== "dropped" && ["working", "stopped", "continue", "result"].includes(phase.status);

/** `field` stands below what the worker does, so its place says what it is for. `children` stand in its frame while it is empty. */
export function Note({ phase, task, field = false, children }: { phase: Phase; task: Task; field?: boolean; children?: ReactNode }) {
  const design = approved(task);
  const outdates = undecided(phase);
  const receiver = worker(phase);
  const key = `note ${phase.id}`;
  const [words, set] = useWords(key, `${design?.number}`);
  const change = useChange(`phase ${phase.id}`, true);
  const shown = useShown(design && { design, receiver, outdates }, { design: designChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  if (!design) return null;
  const send = (says: string) => (
    <Act change={change} shown={shown} off={!words.text.trim() && "Write the note first."} onAct={(was) =>
      void change.send<Task, NoteBody>(paths.phase(phase.id) + "/notes", {
        text: words.text.trim(), publication: was.design.number, ...was.receiver, ...(was.outdates ? { outdates: was.outdates.id } : {}),
      }, {
        say: "Note left for the worker", shows: paths.read.task(task.id), sent: key,
      })}>{says}</Act>
  );
  if (field) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-lg border border-input bg-popover p-1.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
        <OldWords words={words} set={set} />
        <Textarea rows={1} aria-label="Tell the worker something" placeholder="Tell the worker something" value={words.text} onChange={(e) => set({ text: e.target.value })} className="max-h-[40dvh] min-h-9 resize-none touch:min-h-touch border-0 bg-transparent px-2 py-1.5 outline-none" />
        <div className="flex flex-wrap justify-end gap-2">{words.text.trim() ? send("Send") : children}</div>
      </div>
    );
  }
  return (
    <>
      <OldWords words={words} set={set} />
      <Field label="Note" hint={receiver.working ? "The worker gets it the next time it looks for messages." : "The next worker gets it. This starts nothing."}>
        {(ids) => <Textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {outdates && <Outdates />}
      {send("Leave this note")}
    </>
  );
}
