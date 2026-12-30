import { useState, type MouseEvent } from "react";
import { cn } from "cn";
import type { ArtifactSummary, Task, TaskArtifact } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronRight, Plus } from "../components/icons.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Inert } from "../text/Text.tsx";
import { openableAddress } from "../ui/chips.ts";
import { firstFields, whatItIs } from "../ui/kinds.ts";
import { hasOwnPart } from "../ui/phases.ts";
import { menuOf, MoreAbout } from "../ui/more.tsx";
import { openPanel } from "../ui/route.ts";
import { artifactPanel } from "../ui/tabs.ts";
import { count } from "../ui/words.ts";
import { FieldValue, KindIcon } from "./Artifact.tsx";
import { doPanel } from "./OnTask.tsx";
import { OpenLink, OpenOutside } from "./OpenLink.tsx";

// The things outside that belong to a task: a pull request, a flag, a ticket. Each opens beside the task.

export interface Opens {
  taskId: string;
  chosen: string | undefined;
  open: (id: string) => void;
  /** The address that opens one of them. */
  to: (id: string) => string;
}

/** Whatever is linked to the task and has no part of its own on the page. */
export function ArtifactsPart({ task, ...opens }: Opens & { task: Task }) {
  const all = task.artifacts.filter(({ artifact }) => !hasOwnPart(artifact));
  if (!all.length) return null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base" aria-labelledby="artifacts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="artifacts" tabIndex={-1} className="text-title font-semibold">Linked to this task</h2>
        {task.stage !== "dropped" && <Button variant="outline" size="sm" id="add-artifact" onClick={() => openPanel(doPanel(task.id, "artifact"))}><Plus />Add</Button>}
      </div>
      <Rows of={all} {...opens} />
    </section>
  );
}

/** What a thing is comes before its name, in a word that does not name its tool. */
export const Called = ({ of }: { of: Pick<ArtifactSummary, "icon" | "kind" | "link" | "title"> }) => {
  const is = whatItIs(of);
  return <span className="min-w-0 truncate">{is !== undefined && <><span className="font-normal text-muted-foreground"><Inert text={is} /></span>{" "}</>}<Inert text={of.title} /></span>;
};

export function Rows({ of, taskId, chosen, open, to }: Opens & { of: TaskArtifact[] }) {
  if (!of.length) return null;
  return (
    <ul className="grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
      {of.map((one) => <Row key={one.linkId} of={one} about={artifactPanel(taskId, one.artifact.id)} on={one.artifact.id === chosen} open={open} to={to(one.artifact.id)} />)}
    </ul>
  );
}

export function tapped(e: MouseEvent<HTMLElement>, id: string, open: (id: string) => void) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  // Safari gives a tapped link no focus, and the way back leads to where it was.
  e.currentTarget.focus({ preventScroll: true });
  open(id);
}

function Row({ of: { artifact, held }, about, on, open, to }: { of: TaskArtifact; about: string; on: boolean; open: (id: string) => void; to: string }) {
  const { id, icon, state, asks, unseen, fields } = artifact;
  const [outside, openOutside] = useState<string>();
  const address = openableAddress(artifact.link);
  const waits = asks + held.length > 0;
  const shown = firstFields(fields);
  return (
    <li className={cn("relative flex min-h-touch flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5 hover:bg-hover", on && "bg-accent")}>
      <div className="flex min-w-[min(13rem,100%)] flex-1 items-center gap-3">
        <KindIcon icon={icon} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <a {...menuOf(about)} href={to} onClick={(e) => tapped(e, id, open)} aria-current={on || undefined} className="truncate font-semibold text-foreground no-underline outline-none touch:-my-3 touch:py-3 after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid"><Called of={artifact} /></a>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 text-sm text-muted-foreground">
            {state === "gone" ? <span>It is gone</span> : state === "new" ? <span>Not read yet</span> : (<>
              {state === "unknown" && <span>Cannot be read now</span>}
              {shown.map((field) => (
                <span key={field.name} className="inline-flex min-w-0 items-center gap-1">
                  <span><Inert text={field.title} />:</span>
                  <span className="min-w-0 text-foreground"><FieldValue field={field} /></span>
                </span>
              ))}
            </>)}
          </p>
        </div>
      </div>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {waits ? <span className="shrink-0 text-sm"><Sign state="action">Needs you</Sign></span>
          : unseen > 0 && <span className="shrink-0 rounded-full bg-working-soft px-2 py-0.5 text-xs font-semibold text-working">{count(unseen, "update")}</span>}
        {address !== undefined && <OpenOutside address={address} about={artifact.title} onOpen={openOutside} className="relative z-1" />}
        <MoreAbout about={about} name={artifact.title} className="relative z-1 size-touch" />
        <ChevronRight className="size-4 shrink-0 text-muted-foreground touch:hidden" />
      </span>
      <OpenLink url={outside} close={() => openOutside(undefined)} />
    </li>
  );
}
