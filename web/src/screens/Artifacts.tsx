import { type MouseEvent, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Artifact, ArtifactSummary, FoundArtifact, Kind, LinkArtifact, Task, TaskArtifact } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronRight, Close, Plus } from "../components/icons.tsx";
import { Input } from "../components/input.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Inert } from "../text/Text.tsx";
import { firstFields, whatItIs } from "../ui/kinds.ts";
import { Act, Field, More, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { actsChanged, ActsThen, ArtifactView, FieldValue, KindIcon } from "./Artifact.tsx";
import { Window } from "./TaskBar.tsx";

// The things outside that belong to a task: a pull request, a flag, a ticket. Each opens beside the task.

export interface Opens {
  chosen: string | undefined;
  open: (id: string) => void;
  /** The address that opens one of them. */
  to: (id: string) => string;
}

/** Stands on the task. While somebody works on it, that is one quiet `line`. */
export function ArtifactsPart({ task, line = false, ...opens }: Opens & { task: Task; line?: boolean }) {
  const [adds, add] = useState(false);
  // That one stands with its step.
  const all = task.artifacts.filter(({ artifact }) => artifact.id !== task.pullRequest?.artifactId);
  if (!all.length) return null;
  if (line) {
    return (
      <section aria-label="Linked to this task"><ul className="flex list-none flex-wrap items-center gap-x-5 gap-y-1 font-sans text-sm">
        {all.map(({ linkId, artifact, artifact: { id, icon, asks }, held }) => (
          <li key={linkId} className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <KindIcon icon={icon} />
            <a href={opens.to(id)} onClick={(e) => tapped(e, id, opens.open)} aria-current={id === opens.chosen || undefined} className="min-w-0 truncate text-muted-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center"><Called of={artifact} /></a>
            {asks + held.length > 0 && <span className="shrink-0"><Sign state="action">Needs you</Sign></span>}
          </li>
        ))}
      </ul></section>
    );
  }
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base" aria-labelledby="artifacts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="artifacts" tabIndex={-1} className="text-title font-semibold">Linked to this task</h2>
        {task.stage !== "dropped" && <Button variant="outline" size="sm" onClick={() => add(true)}><Plus />Add</Button>}
      </div>
      <Rows of={all} {...opens} />
      <Window title="Add an artifact" open={adds} close={() => add(false)}>{() => <Add task={task} open={(id) => { add(false); opens.open(id); }} />}</Window>
    </section>
  );
}

/** What a thing is comes before its name, in a word that does not name its tool. */
const Called = ({ of }: { of: Pick<ArtifactSummary, "icon" | "kind" | "link" | "title"> }) => {
  const is = whatItIs(of);
  return <span className="min-w-0 truncate">{is !== undefined && <><span className="font-normal text-muted-foreground"><Inert text={is} /></span>{" "}</>}<Inert text={of.title} /></span>;
};

export function Rows({ of, chosen, open, to }: Opens & { of: TaskArtifact[] }) {
  if (!of.length) return null;
  return (
    <ul className="grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
      {of.map((one) => <Row key={one.linkId} of={one} on={one.artifact.id === chosen} open={open} to={to(one.artifact.id)} />)}
    </ul>
  );
}

function tapped(e: MouseEvent<HTMLElement>, id: string, open: (id: string) => void) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  // Safari gives a tapped link no focus, and the way back leads to where it was.
  e.currentTarget.focus({ preventScroll: true });
  open(id);
}

function Row({ of: { artifact, held }, on, open, to }: { of: TaskArtifact; on: boolean; open: (id: string) => void; to: string }) {
  const { id, icon, state, asks, unseen, fields } = artifact;
  const waits = asks + held.length > 0;
  const shown = firstFields(fields);
  return (
    <li className={cn("relative flex min-h-touch items-center gap-3 px-3.5 py-2.5 hover:bg-hover", on && "bg-accent")}>
      <KindIcon icon={icon} />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <a href={to} onClick={(e) => tapped(e, id, open)} aria-current={on || undefined} className="truncate font-semibold text-foreground no-underline outline-none touch:-my-3 touch:py-3 after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid"><Called of={artifact} /></a>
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
      {waits ? <span className="shrink-0 text-sm"><Sign state="action">Needs you</Sign></span>
        : unseen > 0 && <span className="shrink-0 rounded-full bg-working-soft px-2 py-0.5 text-xs font-semibold text-working">{count(unseen, "update")}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </li>
  );
}

/** Beside the task, styled to match the frame's side panel. */
export function BesideArtifact({ task, id, close }: { task: Task; id: string; close: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.scrollTo(0, 0); }, [id]);
  return (
    <aside aria-labelledby="beside" className="sticky top-(--over,0px) flex h-[calc(100dvh-var(--over,0px))] min-w-0 flex-col border-l border-border bg-background font-sans">
      <div className="flex min-h-(--bar) items-center justify-between gap-2 border-b border-border pr-3 pl-5">
        <h2 id="beside" tabIndex={-1} className="text-base font-semibold">Artifact</h2>
        <Button variant="ghost" size="icon" aria-label="Close what is beside the task" onClick={close}><Close /></Button>
      </div>
      <div ref={top} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-14"><ArtifactView key={id} id={id} task={task} /></div>
    </aside>
  );
}

interface Pasted {
  text: string;
  /** What Orchard asked the kinds about last. */
  asked?: string;
  /** Which of what they found, and what it is for. */
  chosen?: string;
  role?: string;
}

const nameOf = ({ kindId, theirs }: FoundArtifact) => `${kindId} ${theirs}`;

export function Add({ task, open }: { task: Task; open: (id: string) => void }) {
  const [kept, keep] = useDraft<Pasted>(`add-artifact ${task.id}`);
  const { text, asked } = kept ?? { text: "" };
  const kinds = useRead(paths.read.kinds).value;
  const known = kinds?.attached.filter(({ agreedAt }) => agreedAt !== undefined) ?? [];
  const wanted = text.trim();
  return (
    <>
      <p className="text-sm text-muted-foreground">Something outside that this task tracks. Orchard checks it and shows updates here.</p>
      <form className="grid w-full grid-cols-[minmax(0,1fr)] gap-3" onSubmit={(e) => { e.preventDefault(); if (wanted) keep({ text, asked: wanted }); }}>
        <Field label="Paste a link or a path" hint={known.length > 0 && <>For example <code className="wrap-anywhere"><Inert text={known[0]!.finds[0]?.example ?? ""} /></code></>}>
          {(ids) => <Input {...ids} value={text} autoComplete="off" spellCheck={false} onChange={(e) => keep(e.target.value ? { text: e.target.value, ...(asked !== undefined && { asked }) } : undefined)} />}
        </Field>
        <Button type="submit" variant="outline" className="justify-self-start" disabled={!wanted} focusableWhenDisabled>Look what it is</Button>
      </form>
      {kinds && known.length === 0 && <p className="note">Orchard may not run any artifact type yet, so it knows nothing about links. <a href={href(["kinds"])}>Open artifact types</a></p>}
      {asked !== undefined && asked === wanted && <Known key={asked} asked={asked} task={task} kinds={kinds?.attached ?? []} pasted={kept!} keep={keep} open={open} />}
    </>
  );
}

function Known({ asked, task, kinds, pasted, keep, open }: { asked: string; task: Task; kinds: Kind[]; pasted: Pasted; keep: (next: Pasted | undefined) => void; open: (id: string) => void }) {
  const found = useRead(paths.read.find(asked));
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3" role="status">
      <Wait of={found} what="what the artifact types say about it">
        {({ found: all, problems, hints }) => {
          const one = all.find((each) => nameOf(each) === pasted.chosen) ?? (all.length === 1 ? all[0] : undefined);
          return (
            <>
              {all.length === 0 && problems.map((why) => <p key={why} className="note"><Inert text={why} /></p>)}
              {all.length === 0 && problems.length === 0 && <p className="text-sm">No artifact type knows this. <a className="text-primary" href={href(["kinds"])}>See what each type takes</a></p>}
              {all.length === 0 && hints.map((why) => <p key={why} className="note"><Inert text={why} /></p>)}
              {all.length > 1 && (
                <fieldset className="grid gap-1.5">
                  <legend className="mb-1 font-semibold">More than one type knows it. Which one is it?</legend>
                  {all.map((each) => (
                    <label key={nameOf(each)} className="flex min-h-8 items-center gap-2 touch:min-h-touch">
                      <input type="radio" name={`which ${task.id}`} checked={each === one} onChange={() => keep({ ...pasted, chosen: nameOf(each) })} />
                      <span><Inert text={each.title} /> <span className="text-muted-foreground"><Inert text={kinds.find(({ id }) => id === each.kindId)?.title ?? each.kindId} /></span></span>
                    </label>
                  ))}
                </fieldset>
              )}
              {one && <Link one={one} kind={kinds.find(({ id }) => id === one.kindId)} task={task} pasted={pasted} keep={keep} open={open} />}
              {all.length > 0 && problems.length > 0 && <More title="Not every type could say whether it knows this">{() => problems.map((why) => <p key={why}><Inert text={why} /></p>)}</More>}
            </>
          );
        }}
      </Wait>
    </div>
  );
}

function Link({ one, kind, task, pasted, keep, open }: { one: FoundArtifact; kind: Kind | undefined; task: Task; pasted: Pasted; keep: (next: Pasted | undefined) => void; open: (id: string) => void }) {
  const title = kind?.title ?? one.kindId;
  const role = pasted.role ?? `The ${title.toLowerCase()} of this task`;
  const there = task.artifacts.some(({ artifact }) => artifact.id === one.artifactId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-background px-3.5 py-3">
      <div className="flex items-center gap-3">
        <KindIcon icon={kind?.icon} />
        <div className="min-w-0"><p className="truncate font-semibold"><Inert text={one.title} /></p><p className="truncate text-sm text-muted-foreground"><Inert text={title} />, <Inert text={one.link?.replace(/^https:\/\//, "") ?? one.theirs} /></p></div>
      </div>
      {there ? <Button variant="outline" className="justify-self-start" onClick={() => open(one.artifactId!)}>It is on this task. Open it</Button> : (
        <>
          <Field label="What it is here" hint="An agent reads this too.">{(ids) => <Input {...ids} value={role} onChange={(e) => keep({ ...pasted, role: e.target.value })} />}</Field>
          <AddIt one={one} task={task} role={role} open={open} />
        </>
      )}
    </div>
  );
}

/** The rules of the owner count for it at once. So the tap is also a yes to what they let happen. */
function AddIt({ one, task, role, open }: { one: FoundArtifact; task: Task; role: string; open: (id: string) => void }) {
  const change = useChange();
  const { value, refusal } = useRead(paths.read.would(task.id, one));
  const shown = useShown(value && { kindId: one.kindId, theirs: one.theirs, ...(one.place !== undefined && { place: one.place }), byItself: value.byItself }, { kindId: "its kind", theirs: "what was found", place: "where it is", byItself: actsChanged });
  return (
    <>
      {!value && refusal && <p className="note"><Inert text={refusal.message} /></p>}
      <ActsThen of={value?.byItself ?? []} />
      <Act change={change} shown={shown} look="go" off={!role.trim() && "Say what it is here."} late="Orchard reads it for the first time…" onAct={(was) => void change.send<Artifact, LinkArtifact>(paths.artifacts, { ...was, taskId: task.id, role: role.trim(), wants: [] }, {
        say: `“${one.title}” is on this task`, sent: `add-artifact ${task.id}`, next: ({ id }) => { open(id); focusOn("beside"); },
      })}>Add it to this task</Act>
    </>
  );
}
