import { useContext, useEffect, useEffectEvent, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Note as NoteBody, Phase, Task } from "../api/types.ts";
import { Textarea } from "../components/textarea.tsx";
import { Act, Field, OldWords } from "../ui/parts.tsx";
import { useChosen, useOnlyWaits } from "../talk/Ways.tsx";
import { useNothingShown, useShown, type Shown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, useSending, useSent, useUnsure, useWords, VoiceContext } from "../ui/use.ts";
import { GOES_ON_SOON } from "../ui/words.ts";
import { approved, designChanged, undecided, worker, workerChanged } from "./facts.ts";
import { Outdates } from "./Question.tsx";

/** Whether a note from the owner still reaches a worker of this phase. */
export const takesNotes = (phase: Phase, task: Task) => task.stage !== "dropped" && ["working", "stopped", "continue", "result"].includes(phase.status);

/** Of the words, wherever the owner writes them, and of the way that they chose for them. */
export const noteKey = (phase: Phase) => `note ${phase.id}`;

/** What went out last, and the messages that were here before it. It is `past` once the owner let go of these words while it was on its way. */
interface Told { text: string; publication: number; interrupts: boolean; had: string[]; past?: boolean }

/**
 * The words of a note, what a tap rests on, and the tap. It `reaches` nobody without an approved design. While nobody knows
 * whether it arrived, the same words go out as they did, whoever works there by now: for another worker it would be a second note,
 * or it would interrupt that one too. They are other words under another approval, and once the owner has cleared the field.
 */
export function useNote(phase: Phase, task: Task) {
  const design = approved(task);
  const outdates = undecided(phase);
  const receiver = worker(phase);
  const host = useHost();
  const { troubles } = useContext(VoiceContext);
  const key = noteKey(phase);
  const [words, write] = useWords(key, `${design?.number}`);
  const change = useChange(`phase ${phase.id}`, true);
  const nothing = useNothingShown();
  const now = useShown(design && { design, receiver, outdates }, { design: designChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  const at = `${paths.phase(phase.id)}/notes`;
  const text = words.text.trim();
  const [told, tell] = useDraft<Told>(`${key} sent`);
  const unsure = useUnsure(at);
  const sending = useSending(at);
  const sent = useSent<NoteBody>(at);
  const [chosen, choose] = useChosen(key);
  // Only the page that sent it can repeat the very same tap. For any other one these are new words, and nobody chose to interrupt with them.
  const [isOld] = useState(told !== undefined && !unsure && !sending);
  // The answer to a tap can be lost. Then its words are here already, and a second tap would end another run with them.
  const arrived = told !== undefined && !change.busy && [...phase.waiting, ...phase.takenUp].some(({ id, first = id, text }) => text === told.text && !told.had.includes(first));
  const over = () => tell(undefined);
  // Without a session nobody knows about an earlier try. The next one begins anew, see `anew`.
  const isSent = () => { over(); choose(undefined); };
  // The next tap with the same words is a new one, for whoever is at work then.
  const clear = useEffectEvent(() => { if (told?.past) over(); else { if (text === told?.text) write({ text: "" }); isSent(); } troubles.set(undefined); host.happened(at); });
  useEffect(() => { if (arrived) clear(); }, [arrived]);
  const letGo = () => { if (told?.interrupts) choose(undefined); if (told) over(); };
  const anew = useEffectEvent(letGo);
  useEffect(() => { if (isOld && !arrived) anew(); }, [isOld, arrived]);
  const set: typeof write = (next) => {
    // The first try is among what was `sent` only once its answer is lost.
    const under = sent ?? told;
    const moves = next.text?.trim() === "" || under && under.publication !== design?.number;
    // What is on its way can still arrive, and only what the page remembers of it settles that.
    if (moves && sending) {
      if (told) tell({ ...told, past: true });
    } else if (moves) {
      letGo();
      host.forget(at);
      troubles.drop(at); // It promises that the same words again are no second note.
    }
    write(next);
  };
  /** The same words go out again as the very same tap, whoever is at work by now. Another way for them is another tap. */
  const again = sent?.publication === design?.number && sent?.text === text && Boolean(sent.interrupt) === (chosen?.way === "interrupt") ? sent : undefined;
  const shown: Shown<NonNullable<typeof now.facts> | { again: typeof again & object }> = again ? { ...nothing, facts: { again } } : now;
  const send = (was: NonNullable<typeof shown.facts>, { focus, interrupts = false }: { focus?: string[]; interrupts?: boolean } = {}) => {
    const body = "again" in was ? was.again : {
      text, publication: was.design.number, ...was.receiver, ...(was.outdates ? { outdates: was.outdates.id } : {}), ...(interrupts && { interrupt: true }),
    };
    if ("again" in was && told) tell({ ...told, past: false });
    else tell({ text, publication: body.publication, interrupts: body.interrupt === true, had: [...phase.waiting, ...phase.takenUp].map(({ id, first = id }) => first) });
    void change.send<Task, NoteBody>(at, body, { say: body.interrupt ? `Interrupted. ${GOES_ON_SOON}` : "Note left for the worker", shows: paths.read.task(task.id), sent: key, done: isSent, refused: (why) => { if (why.error !== "signed_out") over(); }, again: "again" in was, ...(focus !== undefined && { focus }) });
  };
  return { words, set, receiver, outdates, change, shown, send, again: again !== undefined, reaches: design !== undefined };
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
