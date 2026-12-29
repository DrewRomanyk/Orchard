import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Draft, Project, ThrowAwayDraft } from "../api/types.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { Doc, Inert } from "../text/Text.tsx";
import { Act, Facts, Missing, More, Quote, Title, Wait, When } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href, NEEDS_YOU } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHost, useRead, useStatus } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";
import { WithChips } from "./Chip.tsx";
import { leadPanel } from "./about.ts";

// What a connected tool wrote down for the owner: a new task that is only a text. It is read at the field for a new task
// (Ask.tsx), and goes to a project's Lead only with a tap there, because the tool reads what workers wrote.

export const DAYS = 30;

export const pageOf = ({ projectId, number }: Draft) => href(["projects", projectId, "new"], { draft: String(number) });

const Goes = ({ draft: { goesAt } }: { draft: Draft }) => goesAt !== undefined && <>It is thrown away at <When at={goesAt} />, unless you open it.</>;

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
              <p className="text-sm text-muted-foreground">By <Inert text={draft.tool} />{project && <>, for <ProjectName of={project} /></>}{project?.paused && ", which is paused"}. <Goes draft={draft} /></p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * One draft for as long as the page about it is open. `gone` once it does not wait any more: its words never change, but it can go
 * while the owner writes. That it was opened gives it its days anew. The Host still has one that the owner gave to a Lead.
 */
export function useLeft(number: number): { said: Loaded<Draft>; draft: Draft | undefined; gone: boolean } {
  const host = useHost();
  const said = useRead(paths.read.oneDraft(number));
  const now = said.value;
  const [last, keep] = useState(now);
  if (now && now !== last) keep(now);
  const waits = now !== undefined && now.givenTo === undefined;
  // A page that just loaded reads before it counts as online, and nothing is sent until then.
  const opened = useStatus().online && waits;
  // Nothing depends on the answer: at worst it goes as early as it would have.
  // Once it was sent it is over, or a Host that never answers this would be asked without end.
  const told = useRef<number>(undefined);
  useEffect(() => {
    if (!opened || told.current === number) return;
    void host.change(`${paths.draft(number)}/opened`, {}, paths.read.drafts).then(({ kind }) => { if (kind !== "ignored") told.current = number; });
  }, [host, number, opened]);
  return { said, draft: now ?? last, gone: said.refusal !== undefined || (now !== undefined && !waits) };
}

/** Below the field that it goes to the Lead from: who wrote it, what the owner should know before that, all of it, and the way to throw it away. */
export function AboutDraft({ draft, gone, project, thrown }: { draft: Draft; gone: boolean; project: Project | undefined; /** What the owner wrote beside it is theirs. */ thrown: () => void }) {
  const { under, somewhere, unclear } = draft.mentions;
  return (
    <section aria-label="The draft" className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3">
      <p><Inert text={draft.tool} />, a connected tool, wrote it at <When at={draft.at} />. It also reads what workers wrote, so a worker’s wish can be in here. The Lead reads it, but takes no orders from it.</p>
      {under.length > 0 && <p>It says something under <b>{list(under)}</b>. Look there first. This is only a hint.</p>}
      {somewhere.length > 0 && <p>It speaks of <b>{list(somewhere)}</b>, and where is not certain. This is only a hint.</p>}
      {unclear && <p>Some headings of its design cannot be read for certain.</p>}
      {!project && <p><b>The project that it was for is not here.</b> Choose another one.</p>}
      <More title="Read all of the draft">{() => <WholeDraft draft={draft} />}</More>
      {!gone && <ThrowAway draft={draft} thrown={thrown} />}
    </section>
  );
}

const WholeDraft = ({ draft: { title, outcome, design } }: { draft: Draft }) => (
  <>
    <Facts rows={[["Title", <Inert text={title} />], ["Outcome", <span className="whitespace-pre-wrap"><Inert text={outcome} /></span>], ...(design === undefined ? [["Design", "It wrote none."] as [string, ReactNode]] : [])]} />
    {design !== undefined && <div className="w-full rounded-lg border border-border px-4 py-3.5 sm:px-5"><WithChips><Doc text={design} top={2} /></WithChips></div>}
  </>
);

/** One that the owner gave to a Lead. Its words can still be read, also if the Lead made something else of them. */
export function GivenDraft({ draft }: { draft: Draft }) {
  const project = useRead(paths.read.projects).value?.find(({ id }) => id === draft.givenTo);
  return (
    <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-4 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <Title name="Draft of a task" className="font-sans text-xl font-bold tracking-normal">You gave this draft to a Lead</Title>
      <p><Inert text={draft.tool} />, a connected tool, wrote it at <When at={draft.at} />. {project && <>See what <PanelLink className="text-primary" panel={leadPanel(project.id)}>the Lead of <ProjectName of={project} /></PanelLink> made of it.</>}</p>
      <WholeDraft draft={draft} />
    </div>
  );
}

/** Where a message to the Lead names a draft. One that still waits has its place at the field. */
export function DraftPage({ number }: { number: number }) {
  const said = useRead(paths.read.oneDraft(number));
  const to = said.value && said.value.givenTo === undefined ? pageOf(said.value) : undefined;
  useEffect(() => { if (to !== undefined) go(to, { replace: true }); }, [to]);
  if (said.refusal) return <DraftGone />;
  return <Wait of={said} what="the draft">{(draft) => (draft.givenTo === undefined ? null : <GivenDraft draft={draft} />)}</Wait>;
}

export const DraftGone = ({ children }: { children?: ReactNode }) => (
  <Missing title="This draft is not here any more" why={`You threw it away, you disconnected its tool, or nobody opened it for ${DAYS} days.`}>{children}</Missing>
);

function ThrowAway({ draft: { number }, thrown }: { draft: Draft; thrown: () => void }) {
  const change = useChange();
  const shown = useShown({ number }, { number: "the draft" });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Draft[], ThrowAwayDraft>(`${paths.draft(was.number)}/throw-away`, {}, {
      say: "Thrown away. Nothing was created.", shows: paths.read.drafts, done: thrown, next: () => go(NEEDS_YOU),
    })}>Throw the draft away</Act>
  );
}
