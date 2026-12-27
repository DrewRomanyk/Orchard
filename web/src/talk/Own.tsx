import { useId, useState } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import type { Read } from "../api/host.ts";
import type { ChangeWords, Fate, Run } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft } from "../ui/use.ts";
import { howItEnded, tooLong } from "../ui/words.ts";
import { Time } from "./Time.tsx";

// What became of the owner's words to an agent, and what the owner can still do with them. The Host says both.

/** Completes the line that says when the owner wrote it. `run` is the newest one. */
export function Became({ fate, written, run, atWork }: { fate: Fate; written: string; run: Run | undefined; atWork: boolean }) {
  const { state, at } = fate;
  switch (state) {
    case "waits": return atWork ? "Waits in line" : run?.endedAt && run.endedAt > written ? `Not read. The agent ${howItEnded(run)}` : "Not read yet";
    case "got": return <>The agent got it{at && <> at <Time at={at} /></>}</>;
    case "read": return <>Read{at && <> <Time at={at} /></>}</>;
    case "unsure": return <>An agent got it{at && <> at <Time at={at} /></>} and ended. Nobody knows whether it read it, so the next one gets it again</>;
    case "taken_back": return "You took it back";
  }
}

/** Where a change of the owner's words goes, and what the Host answers with. */
export interface Rewords { path: string; shows?: Read<unknown> | undefined }

/** Another wording, or none, for as long as no agent got it. A wording that comes too late stays with the owner. */
export function Reword({ message, text, fate, to: { path, shows } }: { message: string; text: string; fate: Fate; to: Rewords }) {
  const id = useId();
  const [draft, set] = useDraft<string>(`change ${path} ${message}`);
  const [open, turn] = useState(draft !== undefined);
  const change = useChange();
  const shown = useShown({ text }, { text: "your message" });
  const close = () => { turn(false); set(undefined); };
  const send = (was: { text: string }, now?: string) => void change.send<unknown, ChangeWords>(path, { message, was: was.text, ...(now !== undefined && { text: now }) }, {
    say: now === undefined ? "You took your message back" : "Your message has its new words", ...(shows && { shows }), done: close,
  });
  if (open) {
    const says = (draft ?? text).trim();
    return (
      <div className="grid w-full max-w-4/5 grid-cols-[minmax(0,1fr)] gap-1.5">
        <Textarea id={id} rows={2} aria-label="Your message" value={draft ?? text} disabled={change.busy} onChange={(event) => set(event.target.value)} className="max-h-[40dvh]" />
        <div className="flex flex-wrap items-start justify-end gap-1.5">
          <Button variant="outline" size="sm" onClick={close}>Leave it as it was</Button>
          <Act size="sm" look="go" change={change} shown={shown} onAct={(was) => send(was, says)}
            off={!fate.mayChange ? "An agent has the earlier words already. Copy these into a new message." : !says ? "Write something, or take the message back." : says === text ? "These are the same words." : tooLong("The message", says, LONGEST_MESSAGE)}>Change it</Act>
        </div>
      </div>
    );
  }
  return (fate.mayChange || fate.mayTakeBack) && (
    <div className="flex flex-wrap justify-end gap-1.5">
      {fate.mayChange && <Button variant="ghost" size="sm" onClick={() => { turn(true); focusOn(id); }}>Change</Button>}
      {fate.mayTakeBack && <Act size="sm" change={change} shown={shown} onAct={(was) => send(was)}>Take back</Act>}
    </div>
  );
}
