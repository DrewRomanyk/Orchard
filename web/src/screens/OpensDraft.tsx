import { useState } from "react";
import type { Read } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AllowsDrafts, EndDrafts, KeptForPerson, MayDraft, Task, YesToDrafts } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More, When } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { Why } from "./NeedsPerson.tsx";

interface Chosen { on: boolean; can: YesToDrafts | undefined }

/** For `useShown`. The tick is the owner's own, and other words beside it are news. */
export const draftsChanged = (was: Chosen, now: Chosen) => (now.on && !same(was.can, now.can) ? "what Orchard would open by itself" : undefined);

/** What the tap sends. */
export const yesTo = ({ on, can }: Chosen) => (on && can ? { drafts: can } : {});

/**
 * The right to open a draft without another tap, which the owner gives with the yes to a design. Without a `path` none can come
 * of it. `loads` until GitHub has said who can read it there. If nobody can ask, the design is approved without it.
 */
export function useDrafts(path: Read<MayDraft> | undefined) {
  const { value: may, refusal } = useRead(path);
  const [chosen, choose] = useState<boolean>();
  const can: YesToDrafts | undefined = may?.says !== undefined && may.shown !== undefined ? { says: may.says, shown: may.shown } : undefined;
  // Where Orchard opens each one after the owner's yes anyway, they chose already when that is.
  const on = chosen ?? may?.afterYes !== true;
  return { can, on, choose, kept: may?.kept, why: may?.why ?? refusal?.message, loads: path !== undefined && !may && !refusal, facts: { on, can } satisfies Chosen };
}

/** The right counts, and something that the owner chose for more than this comes before it. */
const OpensNothing = ({ kept }: { kept: KeptForPerson | undefined }) => (kept ? <p className="note"><b>It opens nothing now.</b> <Why text={kept.says} kept={[kept]} /></p> : null);

/** It stands beside the tap that gives it. */
export function OpensDraft({ of: { can, on, choose, kept, why, loads }, busy }: { of: ReturnType<typeof useDrafts>; busy: boolean }) {
  if (loads) return <p role="status" className="text-sm text-muted-foreground">Asking GitHub who can read a pull request there. Nothing is sent.</p>;
  if (!can) return why ? <p className="text-sm text-muted-foreground">No draft opens by itself. <Inert text={why} /></p> : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      <Tick checked={on} disabled={busy} onTick={choose}>Open the work as a draft pull request by itself</Tick>
      {on && <p className="text-sm text-muted-foreground"><Inert text={can.says} /></p>}
      {on && <OpensNothing kept={kept} />}
    </div>
  );
}

/** That the right counts now, and how to end it. */
export function MayStillDraft({ task, of: { number, says, at } }: { task: Task; of: AllowsDrafts }) {
  const change = useChange();
  const shown = useShown({ number }, { number: "what you allowed" });
  return (
    <More title="Opens a draft by itself">{() => (
      <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
        <p className="text-sm"><Inert text={says} /></p>
        <OpensNothing kept={task.kept?.find(({ action }) => action === "push" || action === "open")} />
        <p className="text-sm text-muted-foreground">You said so <When at={at} />. A new version of the design or a pause ends it.</p>
        <Act change={change} shown={shown} onAct={(was) => void change.send<Task, EndDrafts>(`${paths.task(task.id)}/end-drafts`, { number: was.number }, {
          say: "Nothing of it goes to GitHub before you accept it", shows: paths.read.task(task.id), focus: "title",
        })}>Stop this</Act>
      </div>
    )}</More>
  );
}
