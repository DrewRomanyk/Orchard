import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { ActsThen as WillAct, Artifact, ArtifactAction, ArtifactEntry, ArtifactField, ArtifactLink, ArtifactNews, ArtifactSummary, ChangeLink, ChoosePerson, ConfirmPlace, HandleNews, How, Kind, Kinds, KindAction, LookAgain, Phase, RuleHere, SeeNews, Task, TaskArtifact, Tone, Unlink } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Again, Build, Chart, MoreHorizontal, Outside, Page, PullRequest, Switch, Thing, Ticket } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { outcomeSaid, requestSaid } from "../ui/asked.ts";
import { allowedBy, howWord, impossible, possible, standing, starts, valueSaid, versionSaid, whoWord } from "../ui/kinds.ts";
import { Act, More, Place, Quote, Title, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, useKeepPlace, useRead, useStatus } from "../ui/use.ts";
import { actsMore, actsThen, isFinished, list } from "../ui/words.ts";
import { AskToAct, Draft, inputSaid, isOpen, keyOf, Unsure, type Question } from "./ActOn.tsx";
import { CameOf } from "./CameOf.tsx";
import { Note, takesNotes } from "./Note.tsx";
import { beginForm } from "./NewTask.tsx";
import { Panel, type Asks } from "./Panel.tsx";
import { activeRules, flagSummary, parsePrData, prNextStep, prState, type PrCheck, type PrData, type PrReview, type PrState } from "./pullRequestView.ts";
import { ChooseWhoMay, StopHere } from "./WhoMay.tsx";

const ICONS: Record<string, typeof Thing> = { "pull-request": PullRequest, pull_request: PullRequest, switch: Switch, flag: Switch, ticket: Ticket, issue: Ticket, page: Page, document: Page, build: Build, check: Build, chart: Chart, metric: Chart };

export function KindIcon({ icon, large = false }: { icon: string | undefined; large?: boolean }) {
  const One = (icon !== undefined && Object.hasOwn(ICONS, icon) ? ICONS[icon] : undefined) ?? Thing;
  return <span className={cn("grid shrink-0 place-content-center rounded-md bg-muted text-muted-foreground", large ? "size-10 [&_svg]:size-5" : "size-7 [&_svg]:size-4")}><One /></span>;
}

const TONES: Record<Tone, string> = { good: "bg-done", warn: "bg-foreground", bad: "bg-destructive" };

/** A field in a few words. The dot repeats what the kind thinks of it, and the word says it. */
export function FieldValue({ field }: { field: ArtifactField }) {
  const { tone, value, valueTitle, type } = field;
  return (
    <span className="inline-flex min-w-0 items-start gap-1.5">
      {tone && <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONES[tone])} />}
      <span className={cn("min-w-0 truncate", tone === "bad" && "text-destructive", value === undefined && "text-muted-foreground")}><Inert text={valueSaid({ type, ...(valueTitle !== undefined && { valueTitles: { [String(value)]: valueTitle } }) }, value)} /></span>
    </span>
  );
}

/** Why what stands here can be old. */
export function Trouble({ of: { state, why, whySince, readAt } }: { of: ArtifactSummary }) {
  if (state === "known") return null;
  return (
    <p className="note" role="status">
      {state === "gone" ? <b>Gone. </b> : state === "new" ? <b>Not read yet. </b> : <><b>Could not refresh{whySince && <> since <When at={whySince} /></>}. </b></>}
      {why && <Inert text={why} />}{state === "unknown" && readAt && <> Showing data from <When at={readAt} />.</>}
    </p>
  );
}

/** One thing outside, on a page of its own. On a wide screen the same stands beside its task. */
export function ArtifactPage({ taskId, id }: { taskId: string; id: string }) {
  const task = useRead(paths.read.task(taskId));
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 pt-3 pb-16 font-sans text-base sm:px-6">
      <p><a href={href(["tasks", taskId])} className="inline-flex min-h-8 items-center font-semibold text-primary touch:min-h-touch"><span className="whitespace-pre">← </span>{task.value ? <Inert text={task.value.title} /> : "Back to the task"}</a></p>
      <WaitPage of={task} name="task">{(now) => <ArtifactView id={id} task={now} page />}</WaitPage>
    </div>
  );
}

export function ArtifactView({ id, task, page = false }: { id: string; task: Task; page?: boolean }) {
  const all = together({ artifact: useRead(paths.read.artifact(id)), kinds: useRead(paths.read.kinds) });
  const shown = ({ artifact, kinds }: { artifact: Artifact; kinds: Kinds }) => <Shown key={artifact.id} artifact={artifact} kind={kinds.attached.find((one) => one.id === artifact.kindId)} task={task} page={page} />;
  return page ? <WaitPage of={all} name="artifact">{shown}</WaitPage> : <Wait of={all} what="the artifact">{shown}</Wait>;
}

const PR_BADGE: Record<PrState, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  open: { label: "Open", className: "bg-working-soft text-working" },
  merged: { label: "Merged", className: "bg-done-soft text-done" },
  closed: { label: "Closed", className: "bg-destructive-soft text-destructive" },
};

function primaryAction(artifact: Artifact, can: KindAction[], isPr: boolean): KindAction | undefined {
  const possibleNow = can.filter((one) => impossible(one, artifact) === undefined);
  if (!possibleNow.length) return undefined;
  if (isPr) {
    const state = prState(artifact);
    if (state === "draft") return possibleNow.find((one) => one.name === "make_ready") ?? possibleNow[0];
    if (state === "open") return possibleNow.find((one) => one.name === "merge");
    return undefined;
  }
  return possibleNow[0];
}

function Shown({ artifact, kind, task, page }: { artifact: Artifact; kind: Kind | undefined; task: Task; page: boolean }) {
  const host = useHost();
  const [question, ask] = useState<Question>();
  const [link, open] = useState<string>();
  const [choosing, choose] = useState<KindAction>();
  const [came, setCame] = useState<Came>();
  const [noteOpen, setNoteOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useKeepPlace(box, () => true, () => box.current, [paths.read.artifact(artifact.id)]);
  const look = useChange("artifact");
  const { title, fields, actions } = artifact;
  const can = artifact.can.map((one) => possible(one, fields));
  const here = artifact.links.find(({ taskId }) => taskId === task.id);
  const mine = task.artifacts.find((one) => one.artifact.id === artifact.id);
  const newest = useSeen(artifact);
  const lookAgain = () => void look.send<Artifact, LookAgain>(`${paths.artifact(artifact.id)}/look`, {}, { say: "Refreshed", shows: paths.read.artifact(artifact.id) });
  const busy = question !== undefined || link !== undefined || choosing !== undefined;
  const of = (name: string) => can.find((one) => one.name === name);
  const asks: Asks = {
    look: lookAgain,
    open: (url) => { if (busy) return false; open(url); return true; },
    named: (name) => of(name)?.title,
    suggest: (name, input, proposal, answered) => {
      const action = of(name);
      if (!action) return "This kind has no such action.";
      const no = impossible(action, artifact);
      if (no !== undefined) return `Not possible now: ${no}`;
      if (busy) return "Orchard is asking something already.";
      const draft = proposal === undefined ? undefined : actions.find((one) => one.id === proposal && one.state === "asks" && one.action === name);
      if (proposal !== undefined && !draft) return "This draft was answered already.";
      const next: Question = { action, input: starts(action, artifact.fields, draft ? draft.input : input), from: draft ?? "panel", answered };
      if (!draft) host.setDraft(keyOf(artifact, next), undefined);
      ask(next);
      return undefined;
    },
  };
  const drafts = actions.filter(({ state }) => state === "asks");
  const unsure = actions.filter(isOpen);
  const notes = task.phaseDetails.find((phase) => takesNotes(phase, task) && !isFinished(phase));
  const beginTask = () => {
    beginForm(host, task.projectId, `About ${[`“${title}”`, artifact.link].filter((one) => one !== undefined).map((one) => plain(one.replace(/\s+/g, " ").trim()).slice(0, 300)).join(", ")}:\n`);
    go(href(["projects", task.projectId, "write"]));
  };
  const isPr = artifact.kindId === "orchard/pull-request";
  const isFlag = artifact.kindId === "orchard/flag-file";
  const prData = isPr ? parsePrData(artifact.data) : undefined;
  const state = isPr ? prState(artifact) : undefined;
  const nextLine = isPr ? prNextStep(artifact, prData) : isFlag ? flagSummary(artifact) : undefined;
  const mainAction = primaryAction(artifact, can, isPr);
  const otherPossible = can.filter((one) => one !== mainAction && impossible(one, artifact) === undefined);
  const blockedActions = can.filter((one) => impossible(one, artifact) !== undefined);
  const rulesNow = activeRules(artifact.rules).filter((rule) => rule.projectId === task.projectId);
  const actionsOff = kind?.agreedAt === undefined || artifact.state === "gone";
  const openAction = (action: KindAction) => ask({ action, input: starts(action, artifact.fields), from: "you" });
  const Heading = page ? Title : null;
  const name = <Inert text={title} />;
  const badge = state ? PR_BADGE[state] : undefined;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 font-sans text-base" id="artifact" tabIndex={-1} ref={box}>
      <header className="grid gap-2">
        <div className="flex items-start gap-3">
          <KindIcon icon={artifact.icon} large />
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex flex-wrap items-center gap-2">
              {badge && <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", badge.className)}>{badge.label}</span>}
              {Heading ? <Heading name={title} className="font-sans text-xl font-bold tracking-normal">{name}</Heading> : <h3 className="text-xl font-bold">{name}</h3>}
            </div>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              {!isPr && <Inert text={artifact.kind} />}
              {artifact.place && !artifact.title.includes(artifact.place) && <span className="wrap-anywhere"><Inert text={artifact.place} /></span>}
              {artifact.readAt && <span>read <When at={artifact.readAt} /></span>}
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-1">
            {mainAction && (
              <Button size="sm" disabled={actionsOff} focusableWhenDisabled onClick={() => openAction(mainAction)}>
                <Inert text={mainAction.title} />
              </Button>
            )}
            <Button variant="ghost" size="icon" aria-label="Refresh" disabled={look.busy || kind?.agreedAt === undefined} focusableWhenDisabled onClick={lookAgain}>
              <Again className={look.busy ? "animate-spin motion-reduce:animate-none" : ""} />
            </Button>
            {artifact.link && (
              <Button variant="ghost" size="icon" aria-label="Open outside" onClick={() => open(artifact.link)}>
                <Outside />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More actions" render={<Button variant="ghost" size="icon" />}><MoreHorizontal /></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {otherPossible.map((action) => (
                  <DropdownMenuItem key={action.name} disabled={actionsOff} onClick={() => openAction(action)}>
                    <Inert text={action.title} />
                  </DropdownMenuItem>
                ))}
                {otherPossible.length > 0 && kind && can.length > 0 && <DropdownMenuSeparator />}
                {kind && can.length > 0 && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>Permissions</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {can.map((action) => (
                        <DropdownMenuItem key={action.name} onClick={() => choose(action)}>
                          <Inert text={action.title} />
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                {(otherPossible.length > 0 || (kind && can.length > 0)) && <DropdownMenuSeparator />}
                {notes && <DropdownMenuItem onClick={() => setNoteOpen(true)}>Note for <Inert text={notes.name} /></DropdownMenuItem>}
                <DropdownMenuItem onClick={beginTask}>Begin another task</DropdownMenuItem>
                {here && <DropdownMenuItem variant="destructive" onClick={() => setLeaveOpen(true)}>Remove from task</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        </div>
        {nextLine && <p className="text-base font-medium" role="status"><Inert text={nextLine} /></p>}
      </header>

      <Place id="artifact" />
      {page && <h2 className="sr-only">Pull request details</h2>}
      <Trouble of={artifact} />
      {kind?.agreedAt === undefined && <KindRests kind={kind} name={artifact.kind} />}
      {artifact.placeBefore !== undefined && artifact.place !== undefined && <Moved artifact={artifact} place={artifact.place} was={artifact.placeBefore} />}
      {here && !here.confirmed && <Confirm link={here} artifact={artifact} />}
      {unsure.map((one) => <Unsure key={one.id} action={one} of={of(one.action)} kind={kind} ask={ask} open={open} />)}
      {drafts.map((one) => <Draft key={one.id} draft={one} artifact={artifact} kind={kind} action={of(one.action)} ask={ask} tell={(says) => setCame({ key: says + Date.now(), at: "happened", says })} />)}
      {mine && mine.held.length > 0 && <Held at={mine} artifact={artifact} task={task} />}

      {isPr && prData && prData.checks.length > 0 && <ChecksList checks={prData.checks} open={open} />}
      {isPr && prData && (prData.reviews.length > 0 || prData.awaited.length > 0) && <ReviewersList data={prData} open={open} />}
      {!isPr && !isFlag && fields.length > 0 && <Fields of={fields} />}

      {kind && rulesNow.length > 0 && (
        <ActiveRules rules={rulesNow} artifact={artifact} kind={kind} projectId={task.projectId} taskId={task.id} of={of} choose={choose} />
      )}

      <Happened artifact={artifact} kind={kind} open={open} newest={newest} of={of} again={actionsOff ? undefined : ask} />

      {kind && artifact.panel && <Panel artifact={artifact} kind={kind} asks={asks} />}

      <More title="Details">{() => (
        <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-4">
          {artifact.version && <p className="text-sm text-muted-foreground">Version <code>{versionSaid(artifact.version)}</code></p>}
          {(isPr || isFlag) && fields.length > 0 && <Fields of={fields} />}
          {here?.confirmed && kind && <Wants link={here} kind={kind} artifact={artifact} task={task} />}
          {artifact.entries.length > 0 && (
            <More title={<>Comments <span className="font-normal text-muted-foreground">({artifact.entries.length}{artifact.more && "+"})</span></>}>{() => (
              <ul className="grid w-full list-none gap-3">{artifact.entries.map((one) => <li key={one.id}><Entry entry={one} open={open} /></li>)}</ul>
            )}</More>
          )}
          {blockedActions.length > 0 && (
            <div className="grid gap-1 text-sm text-muted-foreground">
              <p className="font-semibold text-foreground">Unavailable now</p>
              <ul className="grid list-none gap-1">
                {blockedActions.map((action) => (
                  <li key={action.name}><Inert text={action.title} /> — <Inert text={impossible(action, artifact)!} /></li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}</More>

      {notes && noteOpen && (
        <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
          <DialogContent>
            <DialogHeader><DialogTitle>Note for <Inert text={notes.name} /></DialogTitle></DialogHeader>
            <Note phase={notes} task={task} />
          </DialogContent>
        </Dialog>
      )}
      {here && (
        <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove from this task?</DialogTitle>
              <DialogDescription render={<p />}>Nothing changes outside Orchard.</DialogDescription>
            </DialogHeader>
            <Leave link={here} artifact={artifact} task={task} done={() => setLeaveOpen(false)} />
          </DialogContent>
        </Dialog>
      )}
      {kind && <AskToAct artifact={artifact} kind={kind} question={question && { ...question, action: of(question.action.name) ?? question.action }} close={() => ask(undefined)} tell={(says) => setCame({ key: says + Date.now(), at: "happened", says })} />}
      {kind && <ChooseWhoMay about={choosing && { artifact, kind, action: of(choosing.name) ?? choosing, projectId: task.projectId, taskId: task.id }} close={() => choose(undefined)} />}
      <OpenLink url={link} close={() => open(undefined)} />
      <OutOfSight came={came} asks={[
        ...unsure.map(({ id }) => ({ key: id, at: `unsure-${id}` })),
        ...drafts.map(({ id }) => ({ key: id, at: `draft-${id}` })),
        ...(mine?.held ?? []).map(({ id }) => ({ key: `news ${id}`, at: `held-${mine!.linkId}` })),
      ]} />
    </div>
  );
}

const CHECK_SIGN: Record<PrCheck["state"], { glyph: string; label: string; className: string }> = {
  passed: { glyph: "✓", label: "Passed", className: "text-done" },
  failed: { glyph: "✕", label: "Failed", className: "text-destructive" },
  running: { glyph: "◌", label: "Running", className: "text-working" },
  missing: { glyph: "–", label: "Pending", className: "text-muted-foreground" },
  skipped: { glyph: "–", label: "Skipped", className: "text-muted-foreground" },
};

function ChecksList({ checks, open }: { checks: PrCheck[]; open: (url: string) => void }) {
  return (
    <section aria-label="Checks" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h4 className="text-sm font-semibold">Checks</h4>
      <ul className="grid list-none divide-y divide-border rounded-lg border border-border">
        {checks.map((check, i) => {
          const sign = CHECK_SIGN[check.state] ?? CHECK_SIGN.missing;
          const note = check.state === "failed"
            ? `${check.required ? "Required" : "Optional"} · failed`
            : check.state === "running"
            ? `${check.required ? "Required · " : ""}running`
            : check.state === "skipped" ? "Skipped"
            : check.state === "missing" ? "Pending"
            : "Passed";
          return (
            <li key={`${check.workflow ?? ""}-${check.name}-${i}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={cn("w-3.5 shrink-0 text-center font-bold", sign.className)}>{sign.glyph}</span>
                <span className="sr-only">{sign.label}: </span>
                {check.link ? (
                  <button type="button" className="link truncate text-left font-medium text-foreground" onClick={() => open(check.link!)}><Inert text={check.name} /></button>
                ) : (
                  <span className="truncate font-medium"><Inert text={check.name} /></span>
                )}
              </span>
              <span className={cn("shrink-0 text-xs", check.state === "failed" ? "font-semibold text-destructive" : check.state === "running" ? "text-working" : "text-muted-foreground")}>
                {note}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function reviewSign(review: PrReview, unapproved: string[]): { glyph: string; label: string; status: string; className: string } {
  if (review.state === "approved" && review.current) return { glyph: "✓", label: "Approved", status: "Approved", className: "text-done" };
  if (review.state === "approved") return { glyph: "○", label: "Approved earlier", status: "Approved earlier commit", className: "text-muted-foreground" };
  if (review.state === "changes_requested") return { glyph: "✕", label: "Changes requested", status: "Changes requested", className: "text-destructive" };
  if (review.state === "dismissed") return { glyph: "–", label: "Dismissed", status: "Dismissed", className: "text-muted-foreground" };
  const waiting = unapproved.includes(review.by);
  return { glyph: "○", label: "Commented", status: waiting ? "Commented · approval needed" : "Commented", className: "text-muted-foreground" };
}

function ReviewersList({ data, open }: { data: PrData; open: (url: string) => void }) {
  return (
    <section aria-label="Reviewers" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h4 className="text-sm font-semibold">Reviewers</h4>
      <ul className="grid list-none divide-y divide-border rounded-lg border border-border">
        {data.reviews.map((review) => {
          const sign = reviewSign(review, data.unapproved);
          return (
            <li key={review.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={cn("w-3.5 shrink-0 text-center font-bold", sign.className)}>{sign.glyph}</span>
                <span className="sr-only">{sign.label}: </span>
                {review.link ? (
                  <button type="button" className="link truncate text-left font-medium text-foreground" onClick={() => open(review.link!)}>
                    <Inert text={review.by} />{review.app && " (app)"}
                  </button>
                ) : (
                  <span className="truncate font-medium"><Inert text={review.by} />{review.app && " (app)"}</span>
                )}
              </span>
              <span className={cn("shrink-0 text-xs", review.state === "changes_requested" ? "font-semibold text-destructive" : "text-muted-foreground")}>
                {sign.status}
              </span>
            </li>
          );
        })}
        {data.awaited.map((person) => (
          <li key={`awaited-${person.name}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold text-muted-foreground">○</span>
              <span className="sr-only">Waiting: </span>
              <span className="truncate font-medium"><Inert text={person.name} /></span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">Waiting for review</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Active non-owner permissions shown concisely with Stop and Edit controls. */
function ActiveRules({ rules, artifact, kind, projectId, taskId, of, choose }: {
  rules: RuleHere[]; artifact: Artifact; kind: Kind; projectId: string; taskId: string; of: (name: string) => KindAction | undefined; choose: (action: KindAction) => void;
}) {
  return (
    <ul className="grid list-none gap-2" aria-label="Active rules">
      {rules.map((rule) => {
        const action = of(rule.action);
        if (!action) return null;
        const unmet = standing(rule).filter((c) => !c.holds);
        return (
          <li key={rule.action} className="grid gap-1.5 rounded-lg border border-border px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold"><Inert text={action.title} /></span>
                <span className="text-muted-foreground"> · {whoWord[rule.who]}</span>
                {rule.rests ? <span className="text-muted-foreground"> · paused</span>
                  : unmet.length > 0 ? <span className="text-muted-foreground"> · waiting on {unmet.length} {unmet.length === 1 ? "condition" : "conditions"}</span>
                  : rule.who === "by_itself" ? <span className="text-done"> · ready</span> : null}
              </div>
              <div className="flex items-center gap-2">
                <StopHere here={rule} artifact={artifact} kind={kind} action={action} projectId={projectId} taskId={taskId} />
                <button type="button" className="link text-sm touch:min-h-touch" onClick={() => choose(action)}>Edit</button>
              </div>
            </div>
            <More title={<span className="text-xs font-normal text-muted-foreground">Rule details</span>}>{() => (
              <div className="grid gap-1 text-sm text-muted-foreground">
                <p><Inert text={rule.says} /></p>
                {rule.rests && <p>Paused: <Inert text={rule.rests} /></p>}
                {standing(rule).length > 0 && (
                  <ul className="grid list-none gap-0.5">
                    {standing(rule).map(({ says, holds: does, now }) => (
                      <li key={says} className={does ? "text-muted-foreground" : "text-foreground"}>
                        <span aria-hidden="true">{does ? "✓" : does === undefined ? "?" : "○"} </span>
                        <Inert text={says} />{now !== undefined && <> (now: <Inert text={now} />)</>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}</More>
          </li>
        );
      })}
    </ul>
  );
}

/** Something that came while the owner was on this page. `at` is the heading where it stands. */
interface Came { key: string; at: string; says?: string }

/** Leads to what came in a part of the page that is out of sight, so the page never has to move by itself. A question goes before what became of an action. */
function OutOfSight({ asks, came }: { asks: Came[]; came: Came | undefined }) {
  const [seen, setSeen] = useState(() => new Set(asks.map(({ key }) => key)));
  const [hidden, setHidden] = useState<{ key: string; title: string }>();
  const next = [...asks, ...(came ? [came] : [])].find(({ key }) => !seen.has(key));
  const { key, at } = next ?? {};
  useEffect(() => {
    const heading = at === undefined ? null : document.getElementById(at);
    if (key === undefined || !heading) return undefined;
    const watch = new IntersectionObserver((all) => {
      if (all.at(-1)!.isIntersecting) setSeen((before) => new Set(before).add(key));
      else setHidden({ key, title: heading.textContent });
    });
    watch.observe(heading);
    return () => watch.disconnect();
  }, [key, at]);
  const now = next && hidden?.key === key ? { ...next, title: next.says ?? hidden!.title } : undefined;
  // It can go by itself, as after an answer in another window. A finger on its way must not reach what is beneath it.
  const [line, setLine] = useState(now);
  if (now && !line) setLine(now);
  const over = line !== undefined && line.key !== now?.key;
  useEffect(() => {
    if (!over) return undefined;
    const timer = setTimeout(() => setLine(undefined), 700);
    return () => clearTimeout(timer);
  }, [over]);
  if (!line) return null;
  return (
    <div role="status" className={cn(cardVariants({ tone: line.says === undefined ? "needs" : "calm" }), "sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 shadow-pop")}>
      <p className="line-clamp-2 min-w-0 wrap-anywhere"><Inert text={line.title} /></p>
      <Button variant="outline" disabled={over} focusableWhenDisabled onClick={() => document.getElementById(line.at)?.focus()}>{line.says === undefined ? "Show the question" : "Show what happened"}</Button>
    </div>
  );
}

/** What the owner lets happen at one place could be forbidden at the other one. */
function Moved({ artifact, place, was }: { artifact: Artifact; place: string; was: string }) {
  const change = useChange();
  const shown = useShown({ place, byItself: artifact.byItself ?? [] }, { place: "where it is", byItself: actsChanged });
  return (
    <section className={cardVariants({ tone: "needs" })} aria-label="Moved to another place">
      <p><b className="font-semibold">Moved from <Inert text={was} /> to <Inert text={place} />.</b> Confirm before automatic rules apply here.</p>
      <ActsThen of={artifact.byItself ?? []} />
      <Act change={change} shown={shown} onAct={({ place: seen, byItself }) => void change.send<Artifact, ConfirmPlace>(`${paths.artifact(artifact.id)}/place`, { place: seen, byItself }, { say: "Confirmed", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>Confirm</Act>
    </section>
  );
}

/** So many fields are in sight. A kind puts what matters first. */
const FACTS = 6;

/** Generic fields fallback for non-PR artifacts and inside Details. */
function Fields({ of }: { of: ArtifactField[] }) {
  const [all, setAll] = useState(of.length <= FACTS + 2);
  return (
    <div className="grid justify-items-start gap-1">
      <dl className="grid w-full grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] overflow-clip rounded-lg border border-border" aria-label="Fields">
        {(all ? of : of.slice(0, FACTS)).map((field) => (
          <div key={field.name} className="-mr-px -mb-px grid content-start gap-0.5 border-r border-b border-border px-3 py-2">
            <dt className="text-xs font-normal text-muted-foreground"><Inert text={field.title} /></dt>
            <dd className="grid font-semibold"><FieldValue field={field} /></dd>
          </div>
        ))}
      </dl>
      {of.length > FACTS + 2 && <Button variant="link" className="px-0" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${of.length}`}</Button>}
    </div>
  );
}

/** The program of this kind does not run, so nothing here gets newer. */
function KindRests({ kind, name }: { kind: Kind | undefined; name: string }) {
  return (
    <p className="note"><b>{kind ? <>“<Inert text={name} />” is paused awaiting your approval.</> : <>“<Inert text={name} />” is no longer installed.</>}</b> {kind && <a className="text-primary" href={href(["kinds"])}>Open artifact types</a>}</p>
  );
}

/** Every address outside is a stranger's. The owner reads the whole of it and opens it themselves. */
function OpenLink({ url, close }: { url: string | undefined; close: () => void }) {
  return (
    <Dialog open={url !== undefined} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Open outside Orchard?</DialogTitle>
          <DialogDescription render={<p />}>Opens in a new tab.</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted px-3 py-2.5 font-mono text-sm wrap-anywhere"><Inert text={url ?? ""} /></p>
        {url !== undefined && /^https?:\/\//.test(url) && <DialogFooter className="justify-start"><a href={url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), "no-underline")} onClick={() => setTimeout(close)}>Open</a></DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/** What can happen without another tap as soon as rules of the owner count for it. The tap that links it is a yes to that. */
export function ActsThen({ of }: { of: WillAct[] }) {
  if (!of.length) return null;
  return <p><b className="font-semibold"><Inert text={actsThen(of)} /></b></p>;
}

export const actsChanged = (was: WillAct[], now: WillAct[]) => (actsMore(was, now) ? "what your rules do by themselves" : undefined);

/** An agent linked it, or Orchard did for one that the owner opened or that an action made. Until the owner says yes, no rule counts for it. */
function Confirm({ link, artifact }: { link: ArtifactLink; artifact: Artifact }) {
  const from = link.madeBy;
  const change = useChange();
  const shown = useShown({ number: link.number, role: link.role, wants: link.wants, phaseId: link.phaseId, byItself: link.byItself ?? [] }, { number: "how it is linked", role: "its role", wants: "what the task hears", phaseId: "the phase", byItself: actsChanged });
  return (
    <section className={cardVariants()} aria-label="Unconfirmed link">
      <p>{from ? <><b className="font-semibold"><Quote text={from.action} /> created this</b> from <a className="text-primary" href={href(["tasks", link.taskId], { artifact: from.artifactId })}><Inert text={from.artifact} /></a>.</> : <><b className="font-semibold">{link.by === "owner" ? "Orchard" : link.by === "lead" ? "The Lead" : "A worker"} linked this</b> as <Quote text={link.role} />.</>} Confirm so rules apply.</p>
      <ActsThen of={link.byItself ?? []} />
      <Act change={change} shown={shown} onAct={({ number, role, wants, phaseId, byItself }) => void change.send<Artifact, ChangeLink>(paths.link(link.id), { number, role, wants, byItself, ...(phaseId !== undefined && { phaseId }) }, { say: "Link confirmed", shows: paths.read.artifact(artifact.id) })}>Confirm link</Act>
    </section>
  );
}

/** Tells the Host once what stood on this page, and keeps for this visit what was new when it opened. */
function useSeen({ id, unseen, news }: Artifact): number {
  const host = useHost();
  const { online } = useStatus();
  const newest = news[0]?.id;
  // What came of an action through Orchard is never unseen.
  const [before] = useState(() => (unseen === 0 ? newest ?? 0 : news.filter(({ actionId }) => actionId === undefined)[unseen]?.id ?? 0));
  const said = useRef(0);
  useEffect(() => {
    if (!unseen || !online || newest === undefined || newest <= said.current) return undefined;
    const tell = () => {
      if (document.hidden) return;
      said.current = newest;
      void host.change<Artifact, SeeNews>(`${paths.artifact(id)}/seen`, { newest }, paths.read.artifact(id)).then(({ kind }) => { if (kind === "ignored" || kind === "unknown") said.current = 0; });
    };
    // Whoever only passes by has read nothing.
    const timer = setTimeout(tell, 1200);
    document.addEventListener("visibilitychange", tell);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", tell); };
  }, [host, id, unseen, online, newest]);
  return before;
}

export function Entry({ entry: { by, byId, text, place, at, sort, link, edited, ours, olderVersion }, open }: { entry: ArtifactEntry; open?: (url: string) => void }) {
  return (
    <div className="grid gap-1 border-l-3 border-input pl-3">
      <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
        <b className="font-semibold text-foreground">{by ? <Inert text={by} /> : "Someone"}</b>{by && byId && by !== byId && <span>(<Inert text={byId} />)</span>}<Inert text={sort} />{place && <code className="wrap-anywhere"><Inert text={place} /></code>}{at && <When at={at} />}{edited && <span>edited</span>}{ours && <span>via Orchard</span>}{olderVersion && <span>on <code>{versionSaid(olderVersion)}</code></span>}
      </p>
      <p className="whitespace-pre-wrap wrap-anywhere"><Inert text={text} /></p>
      {link && open && <button type="button" className="link min-h-6 justify-self-start text-sm touch:min-h-touch" onClick={() => open(link)}>Open there<span className="sr-only">: <Inert text={by ?? sort} /></span></button>}
    </div>
  );
}

const ofVersion = ({ is, version }: ArtifactNews) => is !== undefined && is === version;

const changed = (news: ArtifactNews) => {
  const { was, is } = news;
  if (was === undefined || is === undefined) return undefined;
  const said = (one: string | number | boolean) => (ofVersion(news) ? versionSaid(String(one)) : valueSaid(undefined, one));
  return `${said(was)} → ${said(is)}`;
};

type Line = { key: string; at: string; news: ArtifactNews[]; action?: ArtifactAction };
const AT_FIRST = 4;
/** An action that ends goes up to where it ended, and is news there. */
const stands = ({ key, at }: Line) => `${key} ${at}`;

/** One change is one line: an action with what came of it, or else what one reading found. What somebody wrote stands alone. */
function linesOf({ news, actions }: Artifact): Line[] {
  const lines = new Map<string, Line>(actions.filter(({ state }) => state !== "asks").map((action) => [action.id, { key: action.id, at: action.endedAt ?? action.decidedAt ?? action.at, action, news: [] }]));
  for (const one of news) {
    const key = one.actionId ?? (one.entry ? `n${one.id}` : `r${one.reading}`);
    const line = lines.get(key);
    if (line) line.news.push(one);
    else lines.set(key, { key, at: one.at, news: [one] });
  }
  return [...lines.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/** Events from outside, bots, flags, and Orchard actions. */
function Happened({ artifact, kind, open, newest, of, again }: { artifact: Artifact; kind: Kind | undefined; open: (url: string) => void; newest: number; of: (name: string) => KindAction | undefined; again: ((question: Question) => void) | undefined }) {
  const lines = linesOf(artifact);
  // A line that was shown stays while the page is open. The browser holds the page still by a line in sight, and lets go if that one goes.
  const [folded, setFolded] = useState(() => new Set(lines.slice(AT_FIRST).map(stands)));
  const earlier = lines.filter((line) => folded.has(stands(line)));
  const last = lines.find(({ action }) => action)?.action;
  if (lines.length === 0) return null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h4 id="happened" tabIndex={-1} className="text-sm font-semibold">Activity</h4>
      {artifact.beganAgainAt && <p className="text-xs text-muted-foreground">Type updated <When at={artifact.beganAgainAt} />.</p>}
      <ol className="grid list-none gap-2.5">
        {lines.filter((line) => !earlier.includes(line)).map(({ key, at, news, action }) => {
          const fresh = news.some(({ id, actionId }) => actionId === undefined && id > newest);
          const versions = news.filter(ofVersion);
          // How a request ended stands in its own line already.
          const others = news.filter((one) => !ofVersion(one) && !(action && one.request));
          const said = others.length || action ? others : versions;
          return (
            <li key={key} className="grid grid-cols-[.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 text-sm">
              <span aria-hidden="true" className={cn("size-2 rounded-full", action ? toneOf(action) : fresh ? "bg-working" : "bg-border")} />
              <div className="grid min-w-0 gap-1">
                {action && <Did action={action} of={of(action.action)} artifact={artifact} kind={kind} open={open} again={action === last ? again : undefined} />}
                {said.map((one, i) => (
                  <p key={one.id} className={action ? "text-muted-foreground" : undefined}>
                    <span className={action ? undefined : "font-medium"}><Inert text={one.says} /></span>
                    {fresh && i === 0 && <span className="ml-2 rounded-full bg-working-soft px-1.75 text-xs font-semibold text-working">New</span>}
                    {one.request?.outcome !== undefined && <span className="text-muted-foreground"> · <Inert text={outcomeSaid(one.request.outcome, kind)} /></span>}
                    {!ofVersion(one) && changed(one) && <span className="text-muted-foreground"> · <Inert text={changed(one)!} /></span>}
                  </p>
                ))}
                {news.map(({ id, entry }) => entry && <p key={id} className="line-clamp-2 text-muted-foreground">{entry.by && <><Inert text={entry.by} />: </>}<Quote text={entry.text} /></p>)}
                {versions.some(changed) && <More title={<span className="text-xs font-normal text-muted-foreground">Version</span>}>{() => versions.map((one) => <p key={one.id} className="text-xs"><Inert text={one.says} />: <code><Inert text={changed(one)!} /></code></p>)}</More>}
              </div>
              <span className="text-xs text-muted-foreground"><When at={at} /></span>
            </li>
          );
        })}
      </ol>
      {earlier.length > 0 && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setFolded(new Set(earlier.slice(20).map(stands)))}>Show {Math.min(20, earlier.length)} earlier</Button>}
    </section>
  );
}

const ENDED: Record<Exclude<ArtifactAction["state"], "asks">, string> = {
  running: "running", asked: "requested", did: "", refused: "refused", unsure: "uncertain", did_not: "did not happen", declined: "dismissed", outdated: "outdated",
};

/** Blue as long as somebody is at work on it, and green only for what happened. */
const toneOf = ({ state, request }: ArtifactAction): string => (state === "did" || request?.state === "happened" ? "bg-done" : state === "asked" && (request?.state === "asked" || request?.state === "running") ? "bg-working" : "bg-destructive");

function Did({ action, of, artifact, kind, open, again }: { action: ArtifactAction; of: KindAction | undefined; artifact: Artifact; kind: Kind | undefined; open: (url: string) => void; again: ((question: Question) => void) | undefined }) {
  const { state, title, says, why } = action;
  const request = state === "asked" ? action.request : undefined;
  const by = state === "did" || state === "asked" || state === "unsure" || state === "running" ? allowedBy(action) : "";
  const input = inputSaid(action.input, of, artifact);
  const statusWord = request ? requestSaid(request) : ENDED[state as keyof typeof ENDED];
  return (
    <>
      <p>
        <b className="font-semibold"><Inert text={title} /></b>
        {statusWord && <> · <Inert text={statusWord} /></>}
        {by && <span className="text-muted-foreground"> ({by})</span>}
        {state === "running" && <span className="text-working"> …</span>}
      </p>
      {says && <p className="text-muted-foreground"><Inert text={says} /></p>}
      {request && <CameOf request={request} kind={kind} version={action.version} open={open} />}
      {(state === "outdated" || state === "refused") && why && <p className="text-muted-foreground"><Inert text={why} /></p>}
      {input && state !== "did" && <p className="line-clamp-2 text-xs text-muted-foreground"><Inert text={input} /></p>}
      {action.rule && <More title={<span className="text-xs font-normal text-muted-foreground">Rule</span>}>{() => <p className="text-xs text-muted-foreground"><Inert text={action.rule!} /></p>}</More>}
      {/* Often only the version was another one. What the owner wrote for it is not lost. */}
      {of && again && !action.rule && impossible(of, artifact) === undefined && (state === "refused" || state === "outdated" || state === "did_not" || (request?.state === "failed" && !isOpen(action))) && (
        <button type="button" className="link min-h-6 justify-self-start text-xs touch:min-h-touch" onClick={() => again({ action: of, input: action.input, from: "you", after: action.id })}>Try again…</button>
      )}
    </>
  );
}

/** Words of others go to no agent before the owner read them. */
function Held({ at: { linkId, held, asksAgain }, artifact, task }: { at: TaskArtifact; artifact: Artifact; task: Task }) {
  const change = useChange();
  const ids = held.map(({ id }) => id);
  const shown = useShown({ ids }, { ids: "what somebody wrote there" });
  const over = task.phaseDetails.every(isFinished);
  const people = [...new Map(held.flatMap(({ entry }) => (entry?.byId ? [[entry.byId, entry.by ?? entry.byId] as const] : [])))];
  const handle = (send: boolean) => ({ ids: news }: { ids: number[] }) => void change.send<Artifact, HandleNews>(`${paths.link(linkId)}/news`, { news, send }, { say: send ? "Forwarded to next worker" : "Dismissed", shows: paths.read.artifact(artifact.id), focus: "artifact" });
  return (
    <section className={cardVariants({ tone: "needs" })} aria-labelledby={`held-${linkId}`}>
      <div className="grid gap-0.5">
        <h3 id={`held-${linkId}`} tabIndex={-1} className="text-lg font-semibold">{over ? "New comments" : "Forward comments to worker?"}</h3>
        {asksAgain && <p className="text-sm text-muted-foreground">Paused after 10 automatic actions.</p>}
      </div>
      <ul className="grid list-none gap-3">{held.map((news) => <li key={news.id}>{news.entry ? <Entry entry={news.entry} /> : <p><Inert text={news.says} /></p>}</li>)}</ul>
      <div className="flex flex-wrap items-start gap-2.5">
        {!over && <Act change={change} shown={shown} look="go" onAct={handle(true)}>Send to worker</Act>}
        <Act change={change} shown={shown} onAct={handle(false)}>{over ? "Mark read" : "Dismiss"}</Act>
      </div>
      {!over && people.length > 0 && <More title="Always allow sender">{() => people.map(([id, name]) => <Trust key={id} kindId={artifact.kindId} person={id} name={name} />)}</More>}
    </section>
  );
}

export function Trust({ kindId, person, name, chosen = false }: { kindId: string; person: string | undefined; name: string; chosen?: boolean }) {
  const change = useChange();
  const shown = useShown({ person }, { person: "who it is" });
  // Anybody can choose the name of somebody else, but not their account.
  const who = person !== undefined && person !== name && <span className="font-normal text-muted-foreground"> (<Inert text={person} />)</span>;
  return (
    <Act change={change} shown={shown} onAct={() => void change.send<Kinds, ChoosePerson>(`${paths.kind(kindId)}/people`, { ...(person !== undefined && { person, name }), choose: !chosen }, { say: chosen ? `Ask again for ${name}` : `Always forward comments from ${name}`, shows: paths.read.kinds })}>
      {chosen ? "Ask again for" : "Always forward from"} <Inert text={name} />{who}
    </Act>
  );
}

const HOWS: How[] = ["wake", "batch", "observe"];

/** What the task hears of it. */
function Wants({ link, kind, artifact, task }: { link: ArtifactLink; kind: Kind; artifact: Artifact; task: Task }) {
  const now = Object.fromEntries(kind.events.map(({ name, suggests }) => [name, link.wants.find((one) => one.event === name)?.how ?? suggests])) as Record<string, How>;
  const key = `wants ${link.id}`;
  const [kept, keep] = useDraft<Record<string, How>>(key);
  const chosen = kept ?? now;
  const change = useChange();
  const shown = useShown({ number: link.number, role: link.role, phaseId: link.phaseId }, { number: "what the task hears", role: "its role", phaseId: "the phase" });
  const phase = task.phaseDetails.find(({ id }) => id === link.phaseId);
  const wakes = kind.events.filter(({ name }) => now[name] === "wake").map(({ says }) => says);
  if (!kind.events.length) return null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h4 className="text-sm font-semibold">Events for this task</h4>
      <p className="text-sm text-muted-foreground">{waitsNow(task, artifact.id) ?? (wakes.length ? <>Wakes on: <Inert text={list([...wakes.slice(0, 3), ...(wakes.length > 3 ? [`${wakes.length - 3} more`] : [])])} />.</> : "No events wake a worker.")} {phase && <>Only <Inert text={phase.name} />.</>}</p>
      <More title="Edit events">{() => (
        <>
          <ul className="grid w-full list-none divide-y divide-border">
            {kind.events.map(({ name, says }) => (
              <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5 text-sm">
                <span><Inert text={says} /></span>
                <select aria-label={says} className="w-auto" value={chosen[name]} onChange={(e) => keep({ ...chosen, [name]: e.target.value as How })}>{HOWS.map((how) => <option key={how} value={how}>{howWord[how]}</option>)}</select>
              </li>
            ))}
          </ul>
          {!same(chosen, now) && <Act change={change} shown={shown} onAct={({ number, role, phaseId }) => void change.send<Artifact, ChangeLink>(paths.link(link.id), {
            number, role, wants: kind.events.map(({ name }) => ({ event: name, how: chosen[name]! })), ...(phaseId !== undefined && { phaseId }),
          }, { say: "Saved", shows: paths.read.artifact(artifact.id), sent: key })}>Save</Act>}
        </>
      )}</More>
    </section>
  );
}

function waitsNow(task: Task, id: string): ReactNode {
  const phase = task.phaseDetails.find((one) => one.waitsFor && !one.waitsFor.ended && one.waitsFor.on.some(({ artifactId }) => artifactId === id));
  if (!phase?.waitsFor) return undefined;
  return <><b className="font-semibold text-foreground"><Inert text={phase.name} /> waits for this</b> until <When at={phase.waitsFor.until} />.</>;
}

/** What a phase waits for, in the overview of its task. */
export function PhaseWaits({ phase }: { phase: Phase }) {
  const { waitsFor } = phase;
  if (!waitsFor) return null;
  const { on, until, endsAt, ended, needsTap } = waitsFor;
  return (
    <div className="note" role="status">
      <p>{ended ? <Inert text={ended} /> : <><b><Inert text={phase.name} /> waits for {list(on.map(({ title }) => `“${title}”`))}.</b> {endsAt ? <>Resumes <When at={endsAt} />.</> : <>Until <When at={until} />.</>}</>}</p>
      {needsTap && <p><Inert text={needsTap} /></p>}
    </div>
  );
}

function Leave({ link, artifact, task, done }: { link: ArtifactLink; artifact: Artifact; task: Task; done: () => void }) {
  const change = useChange();
  const shown = useShown({ number: link.number }, { number: "how it is linked" });
  return (
    <DialogFooter className="justify-start">
      <Act change={change} shown={shown} look="stop" onAct={({ number }) => void change.send<Artifact, Unlink>(`${paths.link(link.id)}/unlink`, { number }, {
        say: `Removed “${artifact.title}”`, done, next: () => { location.hash = href(["tasks", task.id]).slice(1); }, focus: "artifacts",
      })}>Remove</Act>
    </DialogFooter>
  );
}
