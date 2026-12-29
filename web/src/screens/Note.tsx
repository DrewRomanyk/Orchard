import { useContext } from "react";
import * as paths from "../api/paths.ts";
import type { Note as NoteBody, Phase, Task } from "../api/types.ts";
import { Textarea } from "../components/textarea.tsx";
import { Act, Field, OldWords } from "../ui/parts.tsx";
import { useOnlyWaits } from "../talk/Ways.tsx";
import { useNothingShown, useShown, type Shown } from "../ui/shown.ts";
import { useChange, useHost, useSent, useWords, VoiceContext } from "../ui/use.ts";
import { approved, designChanged, undecided, worker, workerChanged } from "./facts.ts";
import { Outdates } from "./Question.tsx";

/** Whether a note from the owner still reaches a worker of this phase. */
export const takesNotes = (phase: Phase, task: Task) => task.stage !== "dropped" && ["working", "stopped", "continue", "result"].includes(phase.status);

/** Of the words, wherever the owner writes them, and of the way that they chose for them. */
export const noteKey = (phase: Phase) => `note ${phase.id}`;

/**
 * The words of a note, what a tap rests on, and the tap. It `reaches` nobody without an approved design. While nobody knows
 * whether it arrived, the same words go out as they did, whoever works there by now: for another worker it would be a second note.
 * They are other words under another approval, and once the owner has cleared the field.
 */
export function useNote(phase: Phase, task: Task) {
  const design = approved(task);
  const outdates = undecided(phase);
  const receiver = worker(phase);
  const key = noteKey(phase);
  const [words, write] = useWords(key, `${design?.number}`);
  const change = useChange(`phase ${phase.id}`, true);
  const path = `${paths.phase(phase.id)}/notes`;
  const sent = useSent<NoteBody>(path);
  const again = sent?.publication === design?.number && sent?.text === words.text.trim() ? sent : undefined;
  const host = useHost();
  const { troubles } = useContext(VoiceContext);
  const set: typeof write = (next) => {
    if (next.text?.trim() === "" || sent && sent.publication !== design?.number) {
      host.forget(path);
      troubles.drop(path); // It promises that the same words again are no second note.
    }
    write(next);
  };
  const nothing = useNothingShown();
  const now = useShown(design && { design, receiver, outdates }, { design: designChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  const shown: Shown<NonNullable<typeof now.facts> | { again: typeof again & object }> = again ? { ...nothing, facts: { again } } : now;
  const send = (was: NonNullable<typeof shown.facts>, focus?: string) => void change.send<Task, NoteBody>(path, "again" in was ? was.again : {
    text: words.text.trim(), publication: was.design.number, ...was.receiver, ...(was.outdates ? { outdates: was.outdates.id } : {}),
  }, { say: "Note left for the worker", shows: paths.read.task(task.id), sent: key, ...(focus !== undefined && { focus }) });
  return { words, set, receiver, outdates, change, shown, send, reaches: design !== undefined };
}

export function Note({ phase, task }: { phase: Phase; task: Task }) {
  const { words, set, receiver, outdates, change, shown, send, reaches } = useNote(phase, task);
  const { off, ways } = useOnlyWaits(noteKey(phase));
  if (!reaches) return null;
  return (
    <>
      <OldWords words={words} set={set} />
      <Field label="Note" hint={receiver.working ? "The worker gets it the next time it looks for messages." : "The next worker gets it. This starts nothing."}>
        {(ids) => <Textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {outdates && <Outdates />}
      {ways}
      <Act change={change} shown={shown} off={words.text.trim() ? off : "Write the note first."} onAct={(was) => send(was)}>Leave this note</Act>
    </>
  );
}
