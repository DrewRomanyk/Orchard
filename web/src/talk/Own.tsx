import { useId } from "react";
import type { Read } from "../api/host.ts";
import type { ChangeNote, ChangeWords, Fate, Run } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Textarea } from "../components/textarea.tsx";
import { type Approved, designChanged } from "../screens/facts.ts";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft } from "../ui/use.ts";
import { howItEnded, tooLong } from "../ui/words.ts";
import { Time } from "./Time.tsx";

// What became of the owner's words to an agent, and what the owner can still do with them. The Host says both.

/** Completes the line that says when the owner wrote it. `run` is the newest one. `over`: nobody gets it again, because the step is done. */
export function Became({ fate, written, run, atWork, over = false }: { fate: Fate; written: string; run: Run | undefined; atWork: boolean; over?: boolean | undefined }) {
  const { state, at } = fate;
  switch (state) {
    case "waits": return atWork ? "Waits in line" : run?.endedAt && run.endedAt > written ? `Not read. The agent ${howItEnded(run)}` : "Not read yet";
    case "got": return <>The agent got it{at && <> at <Time at={at} /></>}</>;
    case "read": return <>Read{at && <> <Time at={at} /></>}</>;
    case "unsure": case "may_work": return <>An agent got it{at && <> at <Time at={at} /></>}. {over ? "Nobody knows whether it read it, and this step is done"
      : state === "unsure" ? "Nobody knows whether it read it, so the next one gets it again" : "It is not certain yet that this one has ended, and nobody else gets it before that"}</>;
    case "unknown": return `Nobody knows whether an agent got it, ${over ? "and this step is done" : "so the next one gets it in any case"}`;
    case "taken_back": return "You took it back";
  }
}

/** Beside a note from before the current design. Agents read the same. */
export const OUTDATED = "Said before the current approval, or before earlier work was reopened. Where it differs, the approved design counts.";

/** Where a change of the owner's words goes, and what the Host answers with. */
export interface Rewords { path: string; shows?: Read<unknown> | undefined; over?: boolean; /** The words count under the one that the owner saw. */ design?: Approved | undefined; /** The Host takes no longer words there. */ longest?: number }

/** `first` is the ID that the message had before it got other words, if those gave it another one. */
interface Mine { message: string; first?: string | undefined; text: string; fate: Fate; to: Rewords }

/** What the owner is writing in place of one message, by the first ID of that. There is one at a time for each address, so it is found again whatever becomes of the message. */
interface Draft { message: string; was: string; text: string; design?: Approved | undefined }
const useRewording = ({ path }: Rewords) => useDraft<Draft>(`change ${path}`);

/** A note to a phase counts under the approval on screen, and other messages have none. */
const under = (design: Approved | undefined) => design && { publication: design.number };

/** Another wording, or none, for as long as no agent got it. */
export function Reword(mine: Mine) {
  const { message, first = message, text, fate, to } = mine;
  const id = useId();
  const [draft, set] = useRewording(to);
  if (draft?.message === first) return <Editor id={id} message={message} draft={draft} set={set} text={text} to={to} late={!fate.mayChange && (draft.text.trim() === text ? HAS_THEM : TOO_LATE)} />;
  return (fate.mayChange || fate.mayTakeBack) && (
    <div className="flex flex-wrap justify-end gap-1.5">
      {/* What the owner began to write elsewhere is not thrown away for this. */}
      {fate.mayChange && !draft && <Button variant="outline" size="sm" onClick={() => { set({ message: first, was: text, text, design: to.design }); focusOn(id); }}>Change</Button>}
      {fate.mayTakeBack && <TakeBack {...mine} />}
    </div>
  );
}

const TOO_LATE = "An agent has the earlier words already. Copy these into a new message.";
/** The change arrived and only its answer was lost. Nobody may be told to send the words again. */
const HAS_THEM = "Your message has these words already.";
const AWAY = "The message that you were changing does not wait any more. Look whether an agent got these words before you copy them into a new one.";

/** A new wording whose message is not `here` any more, because it was handled or taken back meanwhile. `handled` are those that the page still knows. */
export function LateWording({ to, here, handled = [] }: { to: Rewords; here: string[]; handled?: { id: string; first?: string; text: string }[] }) {
  const id = useId();
  const [draft, set] = useRewording(to);
  const hasThem = draft && handled.some(({ id, first = id, text }) => first === draft.message && text === draft.text.trim());
  return draft && !here.includes(draft.message) && <Editor id={id} message={draft.message} draft={draft} set={set} text={draft.was} to={to} late={hasThem ? HAS_THEM : AWAY} />;
}

function TakeBack({ message, text, to: { path, shows, design } }: Mine) {
  const change = useChange();
  // The words stand right above it. Those that the owner just gave them come a moment later and must not stop it.
  const shown = useShown({ text, design }, { text: () => undefined, design: () => undefined });
  return (
    <Act size="sm" change={change} shown={shown} onAct={(was) =>
      void change.send<unknown, ChangeWords | ChangeNote>(path, { message, was: was.text, ...under(was.design) }, { say: "You took your message back", ...(shows && { shows }) })}>Take back</Act>
  );
}

/** `late` is why these words cannot take the place of the others any more. They stay until the owner lets go of them. */
function Editor({ id, message, draft, set, text, to: { path, shows, design, longest = Infinity }, late }: { id: string; message: string; draft: Draft; set: (draft: Draft | undefined) => void; text: string; to: Rewords; late: string | false }) {
  const change = useChange();
  const shown = useShown({ text, design }, { text: "your message", design: designChanged }, { text: draft.was, design: draft.design });
  // Nothing can be sent then, so there is nothing to read first either.
  const tooLate = useShown({ text, design }, { text: () => undefined, design: () => undefined });
  const says = draft.text.trim();
  const off = late || (!says ? "Write something, or take the message back." : says === text ? "These are the same words." : tooLong("The message", says, longest));
  return (
    <div className="ml-auto grid w-full max-w-4/5 grid-cols-[minmax(0,1fr)] gap-1.5">
      <Textarea id={id} rows={2} aria-label="Your message" value={draft.text} disabled={change.busy} onChange={(event) => set({ ...draft, text: event.target.value })} className="max-h-[40dvh]" />
      <div className="flex flex-wrap items-start justify-end gap-1.5">
        <Button variant="outline" size="sm" focusableWhenDisabled disabled={change.busy} onClick={() => set(undefined)}>{late ? "Throw these away" : "Leave it as it was"}</Button>
        <Act size="sm" look="go" change={change} shown={late ? tooLate : shown} off={off} onAct={(was) =>
          void change.send<unknown, ChangeWords | ChangeNote>(path, { message, was: was.text, text: says, ...under(was.design) }, { say: "Your message has its new words", sent: `change ${path}`, ...(shows && { shows }) })}>Change it</Act>
      </div>
    </div>
  );
}
