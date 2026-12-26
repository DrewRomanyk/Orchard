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

/** `field` stands below what the worker does, so its place says what it is for. */
export function Note({ phase, task, field = false }: { phase: Phase; task: Task; field?: boolean }) {
  const design = approved(task);
  const outdates = undecided(phase);
  const receiver = worker(phase);
  const key = `note ${phase.id}`;
  const [words, set] = useWords(key, `${design?.number}`);
  const change = useChange(`phase ${phase.id}`, true);
  const shown = useShown(design && { design, receiver, outdates }, { design: designChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  if (!design) return null;
  return (
    <>
      <OldWords words={words} set={set} />
      <Field label={field ? "Tell the worker something" : "Note"} hint={receiver.working ? "The worker gets it the next time it looks for messages." : "The next worker gets it. This starts nothing."}>
        {(ids) => <Textarea {...ids} rows={field ? 1 : 3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {outdates && <Outdates />}
      <Act change={change} shown={shown} off={!words.text.trim() && "Write the note first."} onAct={(was) =>
        void change.send<Task, NoteBody>(paths.phase(phase.id) + "/notes", {
          text: words.text.trim(), publication: was.design.number, ...was.receiver, ...(was.outdates ? { outdates: was.outdates.id } : {}),
        }, {
          say: "Note left for the worker", shows: paths.read.task(task.id), sent: key,
        })}>Leave this note</Act>
    </>
  );
}
