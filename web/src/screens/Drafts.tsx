import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Draft, Project, ThrowAwayDraft } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Button } from "../components/button.tsx";
import { Act, Quote, When } from "../ui/parts.tsx";
import { go, href, NEEDS_YOU } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHost, useRead, useStatus } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";
import { Line } from "./Needs.tsx";

// What a connected tool wrote down for the owner: a new task that is only a text. It is read and changed in the form for a
// new task (NewTask.tsx). Nothing creates a task from a list, because the tool reads what workers wrote.

export const DAYS = 30;

const pageOf = ({ projectId, number }: Draft) => href(["projects", projectId, "new"], { draft: String(number) });

/** One under "Needs you". Until it is read, only its number is known. */
export function DraftWaits({ number, draft, project }: { number: number; draft: Draft | undefined; project: Project | undefined }) {
  return (
    <Line id={`d-${number}`} to={draft ? pageOf(draft) : NEEDS_YOU} where={project?.name} name="New task" state="approve_design" {...(draft && { at: draft.at })}
      title={draft ? <>Read a draft by <Inert text={draft.tool} /></> : "Read a draft"}>
      {draft && <>
        <p className="text-sm text-muted-foreground">The tool says: <Quote text={draft.title} /></p>
        <p className="text-sm text-muted-foreground"><Goes draft={draft} /></p>
      </>}
    </Line>
  );
}

const Goes = ({ draft: { goesAt } }: { draft: Draft }) => <>It is thrown away at <When at={goesAt} />, unless you open it.</>;

/** All that wait, also those of paused projects, where nothing else asks for them. */
export function Drafts({ projects }: { projects: Project[] | undefined }) {
  const drafts = useRead(paths.read.drafts).value;
  if (!drafts?.length) return null;
  return (
    <section aria-labelledby="drafts" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id="drafts" className="text-lg font-semibold">{count(drafts.length, "draft")} for you</h2>
      <p>A draft that you don’t open for {DAYS} days is thrown away. Opening it starts that time again.</p>
      <ul className="list-none divide-y divide-border border-y border-border">
        {drafts.map((draft) => {
          const project = projects?.find(({ id }) => id === draft.projectId);
          return (
            <li key={draft.number} className="grid gap-1 py-2.5">
              <a href={pageOf(draft)} className="py-1 font-semibold text-primary touch:py-3"><Quote text={draft.title} /></a>
              <p className="text-sm text-muted-foreground">By <Inert text={draft.tool} />{project && <>, for <Inert text={project.name} /></>}{project?.paused && ", which is paused"}. <Goes draft={draft} /></p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * One draft for as long as the page about it is open, and whether it still waits. Its words never change, but it can go
 * while the owner writes. That it was opened gives it its days anew.
 */
export function useLeft(number: number): { drafts: Loaded<Draft[]>; draft: Draft | undefined; gone: boolean } {
  const host = useHost();
  const drafts = useRead(paths.read.drafts);
  const now = drafts.value?.find((one) => one.number === number);
  const [last, keep] = useState(now);
  if (now && now !== last) keep(now);
  const here = now !== undefined;
  // A page that just loaded reads before it counts as online, and nothing is sent until then.
  const opened = useStatus().online && here;
  // Nothing depends on the answer: at worst it goes as early as it would have.
  // Once it was sent it is over, or a Host that never answers this would be asked without end.
  const told = useRef<number>(undefined);
  useEffect(() => {
    if (!opened || told.current === number) return;
    void host.change(`${paths.draft(number)}/opened`, {}, paths.read.drafts).then(({ kind }) => { if (kind !== "ignored") told.current = number; });
  }, [host, number, opened]);
  return { drafts, draft: now ?? last, gone: drafts.value !== undefined && !here };
}

/** Who wrote it, and what the owner should know before they read it. */
export function AboutDraft({ draft, project, others }: { draft: Draft; project: Project | undefined; others: boolean }) {
  const { under, somewhere, unclear } = draft.mentions;
  const pick = others ? " You can also pick another project." : "";
  return (
    <div className="note">
      <p><b>Written by <Inert text={draft.tool} />, a connected tool,</b> at <When at={draft.at} />. It is no task yet, and no worker and no Lead has read it.</p>
      <p>This tool also reads what workers wrote, so a worker’s wish can be in here. Read all of it, change what you want, then create the task or throw the draft away.</p>
      {under.length > 0 && <p>It says something under <b>{list(under)}</b>. Look there first. This is only a hint.</p>}
      {somewhere.length > 0 && <p>It speaks of <b>{list(somewhere)}</b>, and where is not certain. This is only a hint.</p>}
      {unclear && <p>Some headings of its design cannot be read for certain.</p>}
      {!project ? <p><b>The project that it was for is not here.</b> Pick another one.</p>
        : project.paused && <p><b><Inert text={project.name} /> is paused.</b> Until it goes on, only your own taps start something there.{pick}</p>}
    </div>
  );
}

/** Before the owner's own words go, one tap asks for another. `children` is what then does it. */
export function AsksFirst({ asks, what, says, children }: { asks: boolean; what: string; says: string; children: ReactNode }) {
  const [asked, ask] = useState(false);
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asked) keep.current?.focus({ preventScroll: true }); }, [asked]);
  if (!asks && asked) ask(false);
  if (!asks) return children;
  if (!asked) return <div className="act"><Button id={id} variant="outline" onClick={() => ask(true)}>{what}</Button></div>;
  return (
    <div className="note">
      <p>{says}</p>
      <div className="btns mt-2.5">
        <Button ref={keep} variant="outline" onClick={() => { ask(false); focusOn(id); }}>Keep my changes</Button>
        {children}
      </div>
    </div>
  );
}

export function ThrowAway({ draft: { number }, words }: { draft: Draft; words: string }) {
  const change = useChange();
  const shown = useShown({ number }, { number: "the draft" });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Draft[], ThrowAwayDraft>(`${paths.draft(was.number)}/throw-away`, {}, {
      say: "Thrown away. Nothing was created.", shows: paths.read.drafts, sent: words, next: () => go(NEEDS_YOU),
    })}>Throw away</Act>
  );
}
