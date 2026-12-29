import { useRef } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Artifact, ArtifactSummary, FoundArtifact, Kind, LinkArtifact as LinkBody, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ArrowLeft, ChevronRight } from "../components/icons.tsx";
import { Input } from "../components/input.tsx";
import { plain } from "../text/inert.ts";
import { Inert, Where } from "../text/Text.tsx";
import { ofArtifact } from "../ui/chips.ts";
import { activeAgentRules, asFound, knownForProject, linkMeaning, matchKinds, shortKindName } from "../ui/linkArtifact.ts";
import { Act, Field, More, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";
import { actsChanged, ActsThen, KindIcon } from "./Artifact.tsx";

// One shared panel for linking an artifact: live local kind recognition while typing, a guided choice without
// an address, and a plain statement of what linking actually allows before the tap.

interface Draft {
  text: string;
  /** What Orchard asked the kinds about last. */
  asked?: string;
  /** Which of what they found when more than one kind matched. */
  chosen?: string;
  /** Guided choice step 1: chosen kind ID. */
  guidedKind?: string;
  /** Guided choice step 2: an artifact Orchard already read, chosen by ID. */
  pickedId?: string;
  /** In guided choice, show the address field even when known artifacts exist. */
  typing?: boolean;
  /** What the artifact is for on this task. */
  role?: string;
}

const STATE_TONES = { good: "bg-done-soft text-done", bad: "bg-destructive-soft text-destructive", working: "bg-working-soft text-working" };
const nameOf = ({ kindId, theirs }: FoundArtifact) => `${kindId} ${theirs}`;

export function LinkArtifact({ task, open }: { task: Task; open: (id: string) => void }) {
  const [kept, keep] = useDraft<Draft>(`add-artifact ${task.id}`);
  const draft: Draft = kept ?? { text: "" };
  const { text, asked, guidedKind, pickedId, typing } = draft;
  const kinds = useRead(paths.read.kinds).value;
  const artifacts = useRead(paths.read.artifacts).value;
  const projects = useRead(paths.read.projects).value;
  const projectTasks = useRead(paths.read.tasks(task.projectId)).value;
  const addressRef = useRef<HTMLInputElement>(null);

  const attached = kinds?.attached ?? [];
  const enabled = attached.filter(({ agreedAt }) => agreedAt !== undefined);
  const project = projects?.find((one) => one.id === task.projectId);
  const projectTaskIds = projectTasks ? new Set(projectTasks.map((one) => one.id)) : undefined;
  const wanted = text.trim();
  const matched = wanted ? matchKinds(wanted, attached) : [];
  const selectedKind = guidedKind === undefined ? undefined : attached.find((one) => one.id === guidedKind);
  const picked = pickedId === undefined ? undefined : artifacts?.find((one) => one.id === pickedId);

  const save = (next: Draft | undefined) => keep(next && (next.text || next.guidedKind !== undefined || next.pickedId !== undefined || next.asked !== undefined) ? next : undefined);
  const focusAddress = () => { setTimeout(() => addressRef.current?.focus()); };

  const knownOf = (kindId: string) => (artifacts && projectTaskIds ? knownForProject(artifacts, kindId, task, project, projectTaskIds) : undefined);
  const guidedKnown = selectedKind ? knownOf(selectedKind.id) : undefined;
  const showAddressField = picked === undefined && (!selectedKind || selectedKind.agreedAt !== undefined && (typing === true || wanted.length > 0 || (guidedKnown !== undefined && guidedKnown.available.length === 0)));

  const hintExample = (selectedKind ?? enabled[0])?.finds[0]?.example;
  const detectedBadge = wanted ? (
    matched.length === 1 ? (
      <span data-detected={matched[0]!.id} className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2 py-0.5 text-xs font-semibold", matched[0]!.agreedAt !== undefined ? "bg-accent text-foreground" : "bg-muted text-muted-foreground")}>
        <KindIcon icon={matched[0]!.icon} />
        <Inert text={shortKindName(matched[0]!)} />
      </span>
    ) : matched.length > 1 ? (
      <span data-detected="multiple" className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-accent px-2 py-0.5 text-xs font-semibold text-foreground">
        <KindIcon icon={matched[0]!.icon} />
        <span>{matched.length} types</span>
      </span>
    ) : (
      <span data-detected="none" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
        <span aria-hidden="true">?</span>{" "}
        <span>No match</span>
      </span>
    )
  ) : selectedKind ? (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center text-muted-foreground">
      <KindIcon icon={selectedKind.icon} />
    </span>
  ) : null;

  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4">
      {selectedKind && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <KindIcon icon={selectedKind.icon} />
            <span className="font-semibold"><Inert text={shortKindName(selectedKind)} /></span>
            {selectedKind.title !== shortKindName(selectedKind) && <span className="truncate text-sm text-muted-foreground"><Inert text={selectedKind.title} /></span>}
          </div>
          <Button variant="ghost" size="sm" className="touch:min-h-touch" onClick={() => save(undefined)}>
            <ArrowLeft className="size-4" />All types
          </Button>
        </div>
      )}

      {!selectedKind && !picked && (
        <p className="text-sm text-muted-foreground">Something outside that this task tracks. Paste an address, or choose a type below.</p>
      )}

      {selectedKind && selectedKind.agreedAt === undefined && !wanted && (
        <p className="note">“<Inert text={selectedKind.title} />” waits for your yes before Orchard can read it. <a className="text-primary" href={href(["kinds", selectedKind.id])}>Open artifact types</a></p>
      )}

      {picked && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <LinkCard
            one={asFound(picked)}
            kind={attached.find((one) => one.id === picked.kindId)}
            task={task}
            draft={draft}
            keep={save}
            open={open}
            back={() => save({ text: "", guidedKind: picked.kindId })}
          />
        </div>
      )}

      {selectedKind && selectedKind.agreedAt !== undefined && !picked && !typing && !wanted && (
        <GuidedKnown
          kind={selectedKind}
          known={guidedKnown}
          onPick={(one) => save({ text: "", guidedKind: selectedKind.id, pickedId: one.id })}
          onPaste={() => { save({ text: "", guidedKind: selectedKind.id, typing: true }); focusAddress(); }}
        />
      )}

      {showAddressField && (
        <form className="grid w-full grid-cols-[minmax(0,1fr)] gap-3" onSubmit={(e) => { e.preventDefault(); if (wanted) save({ ...draft, text, asked: wanted }); }}>
          <Field label="Paste a link or a path" hint={!wanted && !selectedKind && hintExample ? <>For example <code className="wrap-anywhere"><Inert text={hintExample} /></code></> : undefined}>
            {(ids) => (
              <div className="flex min-h-touch w-full items-center gap-2 rounded-md border border-input bg-background px-2.5 transition-colors duration-100 focus-within:border-ring focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-ring">
                {detectedBadge}
                <input
                  {...ids}
                  ref={addressRef}
                  type="text"
                  value={text}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-touch min-w-0 flex-1 border-0 bg-transparent py-2 text-base outline-none placeholder:text-muted-foreground touch:text-field"
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next) {
                      const { pickedId: _, ...rest } = draft;
                      save({ ...rest, text: next });
                    } else {
                      save(selectedKind ? { text: "", guidedKind: selectedKind.id, ...(typing && { typing: true }) } : undefined);
                    }
                  }}
                />
              </div>
            )}
          </Field>

          {wanted && (
            <div role="status" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 text-sm">
              {matched.length === 1 && matched[0]!.agreedAt !== undefined && (
                <p className="text-muted-foreground">
                  Recognized as <span className="font-medium text-foreground"><Inert text={shortKindName(matched[0]!)} /></span>
                  {matched[0]!.title !== shortKindName(matched[0]!) && <> (<Inert text={matched[0]!.title} />)</>}.
                </p>
              )}
              {matched.length === 1 && matched[0]!.agreedAt === undefined && asked !== wanted && (
                <p className="note">“<Inert text={matched[0]!.title} />” waits for your yes before Orchard can read it. <a className="text-primary" href={href(["kinds", matched[0]!.id])}>Open artifact types</a></p>
              )}
              {matched.length > 1 && (
                <p className="text-muted-foreground">Could fit <Inert text={list(matched.map((one) => shortKindName(one)))} />.</p>
              )}
              {matched.length === 0 && kinds && attached.length > 0 && (
                <NoMatch kinds={attached} />
              )}
            </div>
          )}

          {selectedKind && !wanted && selectedKind.finds.length > 0 && (
            <KindExamples kind={selectedKind} />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="outline" className="justify-self-start" disabled={!wanted} focusableWhenDisabled>Look what it is</Button>
            {selectedKind && typing && guidedKnown && guidedKnown.available.length > 0 && (
              <Button type="button" variant="ghost" size="sm" className="touch:min-h-touch" onClick={() => save({ text: "", guidedKind: selectedKind.id })}>
                Choose from already read
              </Button>
            )}
          </div>
        </form>
      )}

      {kinds && enabled.length === 0 && !selectedKind && (
        <p className="note">Orchard may not run any artifact type yet, so it knows nothing about links. <a className="text-primary" href={href(["kinds"])}>Open artifact types</a></p>
      )}

      {!wanted && !selectedKind && !picked && kinds && attached.length > 0 && (
        <section aria-label="Choose by type" className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3">
          <p className="text-sm font-semibold">Or choose a type</p>
          <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2 @sm:grid-cols-2">
            {attached.map((kind) => {
              const short = shortKindName(kind);
              const known = kind.agreedAt !== undefined ? knownOf(kind.id) : undefined;
              const detail = kind.agreedAt === undefined
                ? "Not enabled"
                : known && known.available.length > 0
                  ? `${count(known.available.length, "known")} in this project`
                  : kind.title !== short
                    ? kind.title
                    : "Paste an address";
              return (
                <li key={kind.id}>
                  <button
                    type="button"
                    className="flex min-h-touch w-full cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:bg-hover"
                    onClick={() => {
                      const nextKnown = kind.agreedAt !== undefined ? knownOf(kind.id) : undefined;
                      save({ text: "", guidedKind: kind.id });
                      if (kind.agreedAt !== undefined && nextKnown && nextKnown.available.length === 0) focusAddress();
                    }}
                  >
                    <KindIcon icon={kind.icon} />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate font-semibold text-foreground"><Inert text={short} /></span>
                      <span className="truncate text-xs text-muted-foreground"><Inert text={detail} /></span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {asked !== undefined && asked === wanted && !picked && (
        <FoundList key={asked} asked={asked} task={task} kinds={attached} draft={draft} keep={save} open={open} />
      )}
    </div>
  );
}

function NoMatch({ kinds }: { kinds: Kind[] }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <p>This address fits no artifact type here.</p>
      <ul aria-label="Supported artifact types" className="grid list-none divide-y divide-border rounded-lg border border-border bg-background">
        {kinds.map((kind) => {
          const short = shortKindName(kind);
          return (
            <li key={kind.id} className="grid gap-1 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <KindIcon icon={kind.icon} />
                <span className="font-semibold text-foreground"><Inert text={short} /></span>
                {kind.title !== short && <span className="text-xs text-muted-foreground"><Inert text={kind.title} /></span>}
                {kind.agreedAt === undefined && <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Not enabled</span>}
              </div>
              <ul className="grid list-none gap-1 pl-6">
                {kind.finds.map((find, i) => (
                  <li key={i} className="grid gap-0.5">
                    <code className="text-xs wrap-anywhere text-foreground"><Inert text={find.example} /></code>
                    <span className="text-xs text-muted-foreground"><Inert text={find.says} /></span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function KindExamples({ kind }: { kind: Kind }) {
  return (
    <div className="grid gap-1 rounded-lg border border-border bg-hover px-3 py-2 text-xs">
      <p className="font-semibold text-foreground">What its address looks like</p>
      <ul className="grid list-none gap-1">
        {kind.finds.map((find, i) => (
          <li key={i} className="grid gap-0.5">
            <code className="wrap-anywhere text-foreground"><Inert text={find.example} /></code>
            <span className="text-muted-foreground"><Inert text={find.says} /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function GuidedKnown({ kind, known, onPick, onPaste }: {
  kind: Kind;
  known: { available: ArtifactSummary[]; alreadyOnTask: ArtifactSummary[] } | undefined;
  onPick: (one: ArtifactSummary) => void;
  onPaste: () => void;
}) {
  if (!known) return <p className="text-sm text-muted-foreground" role="status" aria-busy="true">Loading what Orchard already read…</p>;
  const { available, alreadyOnTask } = known;
  const short = shortKindName(kind).toLowerCase();
  if (available.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {alreadyOnTask.length > 0
          ? `Every ${short} Orchard read for this project is already on this task. Paste another address below.`
          : `Orchard has not read any ${short} for this project yet. Paste its address below.`}
      </p>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p className="text-sm font-semibold">Already read in this project</p>
      <ul aria-label={`Known ${shortKindName(kind)} in this project`} className="grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
        {available.map((one) => {
          const words = ofArtifact(one);
          const idPart = words.name !== words.thing ? words.name : undefined;
          const sub = one.place ?? one.link?.replace(/^https:\/\//, "");
          return (
            <li key={one.id}>
              <button
                type="button"
                className="flex min-h-touch w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left hover:bg-hover"
                onClick={() => onPick(one)}
              >
                <KindIcon icon={one.icon ?? kind.icon} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    {idPart !== undefined && <span className="text-sm font-semibold text-foreground"><Inert text={idPart} /></span>}
                    {words.state && (
                      <span data-state="" className={cn("inline-block rounded-full px-1.5 py-px text-xs font-semibold", words.state.tone ? STATE_TONES[words.state.tone] : "bg-muted text-muted-foreground")}>
                        <Inert text={words.state.word} />
                      </span>
                    )}
                    <span className="min-w-0 font-medium wrap-anywhere text-foreground"><Inert text={words.title ?? one.title} /></span>
                  </span>
                  {sub && !one.title.includes(sub) && <span className="truncate text-xs text-muted-foreground"><Inert text={sub} /></span>}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      {alreadyOnTask.length > 0 && <p className="text-xs text-muted-foreground">{count(alreadyOnTask.length, "other")} already on this task.</p>}
      <Button type="button" variant="outline" size="sm" className="justify-self-start touch:min-h-touch" onClick={onPaste}>
        Paste another address
      </Button>
    </div>
  );
}

function FoundList({ asked, task, kinds, draft, keep, open }: {
  asked: string; task: Task; kinds: Kind[]; draft: Draft; keep: (next: Draft | undefined) => void; open: (id: string) => void;
}) {
  const found = useRead(paths.read.find(asked));
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3" role="status">
      <Wait of={found} what="what the artifact types say about it">
        {({ found: all, problems, hints }) => {
          const one = all.find((each) => nameOf(each) === draft.chosen) ?? (all.length === 1 ? all[0] : undefined);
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
                      <input type="radio" name={`which ${task.id}`} checked={each === one} onChange={() => keep({ ...draft, chosen: nameOf(each) })} />
                      <span><Inert text={each.title} /> <span className="text-muted-foreground"><Inert text={kinds.find(({ id }) => id === each.kindId)?.title ?? each.kindId} /></span></span>
                    </label>
                  ))}
                </fieldset>
              )}
              {one && <LinkCard one={one} kind={kinds.find(({ id }) => id === one.kindId)} task={task} draft={draft} keep={keep} open={open} />}
              {all.length > 0 && problems.length > 0 && <More title="Not every type could say whether it knows this">{() => problems.map((why) => <p key={why}><Inert text={why} /></p>)}</More>}
            </>
          );
        }}
      </Wait>
    </div>
  );
}

function LinkCard({ one, kind, task, draft, keep, open, back }: {
  one: FoundArtifact; kind: Kind | undefined; task: Task; draft: Draft; keep: (next: Draft | undefined) => void; open: (id: string) => void; back?: () => void;
}) {
  const title = kind?.title ?? one.kindId;
  const role = draft.role ?? `The ${title.toLowerCase()} of this task`;
  const there = task.artifacts.some(({ artifact }) => artifact.id === one.artifactId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-background px-3.5 py-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex shrink-0"><KindIcon icon={kind?.icon} /></span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold wrap-anywhere"><Inert text={one.title} /></p>
          <p className="text-sm text-muted-foreground"><Inert text={title} />, <Where text={one.link?.replace(/^https:\/\//, "") ?? one.theirs} /></p>
        </div>
        {back && <Button type="button" variant="ghost" size="sm" className="shrink-0 touch:min-h-touch" onClick={back}>Change</Button>}
      </div>
      {there ? <Button variant="outline" className="justify-self-start" onClick={() => open(one.artifactId!)}>It is on this task. Open it</Button> : (
        <>
          <Field label="What it is here" hint="An agent reads this too.">{(ids) => <Input {...ids} value={role} onChange={(e) => keep({ ...draft, role: e.target.value })} />}</Field>
          <AddIt one={one} kind={kind} task={task} role={role} open={open} />
        </>
      )}
    </div>
  );
}

/** States what linking actually allows before the tap, and carries the rules that were on screen. */
function AddIt({ one, kind, task, role, open }: { one: FoundArtifact; kind: Kind | undefined; task: Task; role: string; open: (id: string) => void }) {
  const change = useChange();
  const { value, refusal } = useRead(paths.read.would(task.id, one));
  const rules = useRead(paths.read.rules(task.projectId)).value;
  const shown = useShown(value && { kindId: one.kindId, theirs: one.theirs, ...(one.place !== undefined && { place: one.place }), byItself: value.byItself }, { kindId: "its kind", theirs: "what was found", place: "where it is", byItself: actsChanged });
  const agentRules = activeAgentRules(rules, kind, task.id, one.artifactId, one.place);
  const meaning = linkMeaning({ kind, byItself: value?.byItself ?? [], agentRules });
  return (
    <>
      {!value && refusal && <p className="note"><Inert text={refusal.message} /></p>}
      <section className="grid gap-1 rounded-md border border-border bg-hover px-3 py-2 text-sm" aria-label="What linking allows">
        <p className="text-foreground"><Inert text={meaning.summary} /></p>
        {meaning.agentNote && <p className="text-muted-foreground"><Inert text={meaning.agentNote} /></p>}
        <ActsThen of={value?.byItself ?? []} />
      </section>
      <Act change={change} shown={shown} look="go" off={!role.trim() && "Say what it is here."} late="Orchard reads it for the first time…" onAct={(was) => void change.send<Artifact, LinkBody>(paths.artifacts, { ...was, taskId: task.id, role: role.trim(), wants: [] }, {
        say: `“${plain(one.title)}” is on this task`, sent: `add-artifact ${task.id}`, next: ({ id }) => open(id),
      })}>Add it to this task</Act>
    </>
  );
}
