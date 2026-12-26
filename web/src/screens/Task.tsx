import { useEffect, useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Project, Reopen as ReopenBody, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { SidePanel } from "../components/icons.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/tabs.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, More, OldWords, Place, Quote, WaitPage, When } from "../ui/parts.tsx";
import { arrive } from "../ui/focus.ts";
import { back, go, href, type Params } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead, useWide, useWords } from "../ui/use.ts";
import { accountName, count, isFinished, isRunning, list, modelWord, phaseTone, runWord, short } from "../ui/words.ts";
import { ArtifactPage, PhaseWaits } from "./Artifact.tsx";
import { ArtifactsPart, BesideArtifact } from "./Artifacts.tsx";
import { Belongs } from "./Belongs.tsx";
import { StartsItself } from "./ByItself.tsx";
import { Begin, Stop, Waiting } from "./Begin.tsx";
import { ChangeWaits } from "./ChangeWaits.tsx";
import { Drop, Dropped, opening, OPENS, useOpens } from "./Drop.tsx";
import { approved, designChanged, isHeld, LEFT_OUT, leftOut } from "./facts.ts";
import { Merged } from "./Merged.tsx";
import { begins, stepOf } from "./Next.tsx";
import { Note, takesNotes } from "./Note.tsx";
import { PausedTask } from "./Pause.tsx";
import { Question } from "./Question.tsx";
import type { Reading } from "./DesignView.tsx";
import { LeftOutPart } from "./LeftOut.tsx";
import { ReviewTextPart } from "./ReviewText.tsx";
import { PullRequestPart, StaysSent } from "./PullRequest.tsx";
import { useAccounts } from "./Limit.tsx";
import { OWN_LOGINS } from "./Log.tsx";
import { Beside, Shown, SHOWS, type Show } from "./Shown.tsx";
import { Head, Phases } from "./TaskHead.tsx";
import { TaskSide } from "./TaskSide.tsx";
import { Result } from "./Result.tsx";
import { Reviews } from "./Review.tsx";
import { WaitsFor } from "./Waits.tsx";

export interface TaskView {
  task: Task;
  project: Project | undefined;
  /** Orchard answered, but without the project. */
  projectUnread: boolean;
  accounts: Account[] | undefined;
  /** Opens it beside the task, or as a tab of the page if it is one already or the screen is small. */
  show: (what: Show, more?: Params) => void;
  /** Opens what comes next in this phase, in the overview. */
  open: (phase: Phase) => void;
  /** It stands beside another page, which stays there after a decision. */
  beside?: true;
}

export function TaskPage({ id, params }: { id: string; params: URLSearchParams }) {
  const loaded = useRead(paths.read.task(id));
  const { value: projects, refusal } = useRead(paths.read.projects);
  const accounts = useAccounts().value;
  const artifact = params.get("artifact");
  // Without room beside the task it is a page of its own, at the same address.
  if (!useRoom() && artifact !== null) return <ArtifactPage key={artifact} taskId={id} id={artifact} />;
  return (
    <WaitPage of={loaded} name="task">
      {(task) => (
        <Loaded task={task} project={projects?.find((p) => p.id === task.projectId)} projectUnread={refusal !== undefined && !projects} accounts={accounts} params={params} />
      )}
    </WaitPage>
  );
}

const useRoom = () => useWide("(min-width: 67.5rem)");

/** The phase to open when the address names none: the first one that has not finished. */
function likely(task: Task): Phase | undefined {
  return task.phaseDetails.find((p) => phaseTone[p.status] === "act")
    ?? task.phaseDetails.find((p) => !isFinished(p))
    ?? task.phaseDetails.findLast((p) => p.status === "done");
}

/** What helps most beside this phase. */
function usual(phase: Phase | undefined): Show {
  if (phase?.status === "result") return "changes";
  if (phase?.status === "working" || phase?.status === "stopped") return "log";
  return "design";
}

const OVERVIEW = "overview";
const named = (value: string | null) => (value !== null && Object.hasOwn(SHOWS, value) ? value as Show : undefined);

/** Everything of a task that is open stands in the address: the phase, the tab, and what stands beside it. */
function Loaded({ task, project, projectUnread, accounts, params }: {
  task: Task; project: Project | undefined; projectUnread: boolean; accounts: Account[] | undefined; params: URLSearchParams;
}) {
  // A panel of the frame takes the room beside the task. What stood there comes back when it closes.
  const panel = params.has("panel");
  const wide = useRoom() && !panel;
  const phase = task.phaseDetails.find((p) => p.id === params.get("phase")) ?? likely(task);
  const second = named(params.get("beside"));
  // Without room beside the task, what stood there is a tab like the others.
  const tab = named(params.get("show")) ?? (wide ? undefined : second);
  const artifact = panel ? undefined : params.get("artifact") ?? undefined;
  const beside = wide && !artifact && second !== tab ? second : undefined;
  const aside = beside !== undefined || artifact !== undefined;
  const opener = useRef<HTMLElement | null>(null);
  const reading = useRef<Reading>(undefined);

  const address = (next: Params = {}) => {
    const all: Params = { ...Object.fromEntries(params), ...next };
    const open = [all.show, all.beside];
    if (all.beside === all.show) delete all.beside;
    // One thing stands beside the task.
    if (next.beside) delete all.artifact;
    if (all.artifact) delete all.beside;
    // Which revision and which files only counts as long as they are shown.
    if (!open.includes("design")) delete all.rev;
    if (!open.includes("changes")) delete all.of;
    return href(["tasks", task.id], all);
  };
  const fresh = { design: { rev: undefined }, changes: { of: undefined }, checks: {}, log: {} } satisfies Record<Show, Params>;
  // Back from any tab leads to the overview.
  const moved = wide ? {} : { beside: undefined };
  const open = (what: Show, more: Params = {}) => go(address({ ...moved, show: what, ...fresh[what], ...more }), tab ? { replace: true } : { opened: true });
  const show: TaskView["show"] = (what, more) => {
    // A tap inside of what is open leads further, but Back and Close still lead to where it was opened.
    const at = document.activeElement as HTMLElement | null;
    const inside = at?.closest(".shown") || ((tab || beside) && at === document.body);
    if (!inside) opener.current = at?.closest("[role=tabpanel]") ? at : null;
    if (!wide || what === tab) {
      open(what, more);
      return focusOn("shown");
    }
    go(address({ beside: what, ...fresh[what], ...more }), { replace: true });
    focusOn("beside");
  };
  const toArtifact = (one: string) => address({ artifact: one, panel: undefined });
  const openArtifact = (one: string) => {
    opener.current = document.activeElement as HTMLElement | null;
    go(toArtifact(one), { ...(wide ? { replace: aside } : { opened: true }), closes: true });
    if (wide) focusOn("beside");
  };
  const close = () => {
    go(address({ beside: undefined, artifact: undefined }), { replace: true });
    if (opener.current?.checkVisibility()) opener.current.focus({ preventScroll: true });
    else focusOn("open-beside");
  };
  const last = useRef(tab);
  useEffect(() => {
    // Back returns to the link that opened the tab. Whoever chose the overview in the row stays there.
    // On a window that became wider, the tab only moved beside the task.
    const lost = document.activeElement === document.body;
    if (last.current && !tab && !aside && (lost || opener.current) && !document.activeElement?.matches("[role=tab][aria-selected=true]")) {
      arrive(opener.current?.checkVisibility() ? opener.current : document.getElementById("overview"));
    }
    last.current = tab;
  }, [tab, aside]);

  const view: TaskView = {
    task, project, projectUnread, accounts, show,
    open: (next) => {
      opener.current = null;
      go(address({ ...moved, show: undefined, phase: next.id, question: undefined, correct: undefined, of: undefined }), { replace: true });
      focusOn(stepOf(next));
    },
  };
  const [revision, of] = [Number(params.get("rev")) || undefined, params.get("of") ?? undefined];
  const { publication, edit, latest } = task.design;
  const dropped = task.stage === "dropped";
  const held = phase !== undefined && heldByOthers(phase, task);
  const needsApproval = !dropped && (!publication || edit !== undefined);

  return (
    <div className={`grid sm:min-h-[calc(100dvh-var(--over))] bg-background ${aside ? "grid-cols-[minmax(0,1fr)_minmax(0,clamp(25rem,45%,48rem))]" : "grid-cols-[minmax(0,1fr)]"}`}>
      <div className="task grid min-w-0 font-sans grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 pt-5 pb-16 sm:px-6">
        <Head task={task} accounts={accounts} />
        <Phases task={task} chosen={phase?.id} choose={(id) => go(address({ phase: id, question: undefined, correct: undefined, of: undefined }), { replace: true })} />
        <Tabs value={tab ?? OVERVIEW} onValueChange={(next: Show | typeof OVERVIEW) => {
          if (next === OVERVIEW) return back(address({ ...moved, show: undefined }));
          if (!tab) opener.current = null;
          open(next);
        }}>
          <div className="flex min-h-9.5 items-end gap-2 border-b border-border font-sans">
            <TaskTabs chosen={tab} />
            {wide && !aside && (
              <Button id="open-beside" variant="ghost" size="icon" className="mb-0.5" aria-label="Open something beside the task"
                onClick={() => show(([usual(phase), "design", "changes"] as const).find((one) => one !== tab)!)}><SidePanel /></Button>
            )}
          </div>
          {/* It stays while another tab is open, so that nothing the owner chose or wrote in it is lost. */}
          <TabsContent value={OVERVIEW} keepMounted className={`grid items-start gap-x-6.5 gap-y-5 ${wide && !aside ? "grid-cols-[minmax(0,45rem)_minmax(0,16rem)] justify-between" : "max-w-180 grid-cols-[minmax(0,1fr)]"}`}>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {dropped && <Dropped task={task} />}
            {task.review && <Reviews of={task.review} />}
            <PausedTask task={task} project={project} />
            {needsApproval && (
              <section className={cardVariants({ tone: isHeld(task, project) ? "calm" : "needs" })} aria-labelledby="design-waits">
                <h3 id="design-waits" className="text-lg font-semibold">{publication ? `r${latest.number} of the design needs your approval` : "The design is not approved yet"}</h3>
                <p>{publication ? `Work continues on r${publication.revision} until you approve it.` : "No work can start until you approve a revision."}</p>
                <Button className="justify-self-start" onClick={() => { reading.current = undefined; open("design"); focusOn("shown"); }}>Read r{latest.number}</Button>
              </section>
            )}
            {held && <WaitsFor task={task} first />}
            {phase && <Body key={phase.id} phase={phase} view={view} question={params.get("question")} correct={params.has("correct")} />}
            {phase && !dropped && <PhaseWaits phase={phase} />}
            <ArtifactsPart task={task} chosen={artifact} open={openArtifact} to={toArtifact} />
            <LeftOutPart task={task} />
            <ReviewTextPart task={task} open={params.has("text")} look={(open) => go(address({ text: open ? "1" : undefined }), open ? { opened: true } : { replace: true })} />
            <PullRequestPart task={task} project={project} looking={params.get("send") ?? undefined} look={(send) => go(address({ send }), send ? { opened: true } : { replace: true })} chosen={artifact} open={openArtifact} to={toArtifact} />
            {/* The card that starts a worker says itself what the plan says. */}
            {!held && !(phase && begins(phase)) && <WaitsFor task={task} />}
            <Merged task={task} />
            <StartsItself task={task} project={project} accounts={accounts} />
            {publication && (
              <section className="grid justify-items-start gap-1 border-t border-border pt-4 font-sans text-base" aria-labelledby="design-is">
                <h3 id="design-is" className="font-semibold">Design</h3>
                <p>Design approved at r{publication.revision} <span className="text-muted-foreground">by <Inert text={publication.by} />, <When at={publication.at} /></span></p>
                {beside !== "design" && <Button variant="outline" onClick={() => { reading.current = undefined; show("design", edit ? { rev: publication.revision } : {}); }}>Open r{publication.revision}</Button>}
              </section>
            )}
            {["open", "on_its_way"].includes(task.stage) && <ChangeWaits task={task} />}
            {!dropped && <Belongs task={task} />}
            {["open", "on_its_way"].includes(task.stage) && <More title="What dropping means">{() => <Drop task={task} />}</More>}
            {project && !project.lead && <p className="text-muted-foreground">This project has no Lead, so questions come straight to you.</p>}
            </div>
            {phase && <TaskSide task={task} phase={phase} project={project} />}
          </TabsContent>
          {tab && <TabsContent key={tab} value={tab}><Shown id="shown" reading={reading} view={view} phase={phase} show={tab} revision={revision} of={of} /></TabsContent>}
        </Tabs>
      </div>
      {artifact && <BesideArtifact task={task} id={artifact} close={close} />}
      {beside && (
        <Beside show={beside} about={phase?.id} without={tab} choose={(next) => go(address({ beside: next, ...fresh[next] }), { replace: true })} close={close}>
          <Shown id="beside" reading={reading} view={view} phase={phase} show={beside} revision={revision} of={of} />
        </Beside>
      )}
    </div>
  );
}

/** With large text or on a small phone the row is wider than the page. The chosen tab is in sight all the same. */
function TaskTabs({ chosen }: { chosen: Show | undefined }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = row.current!;
    const one = list.querySelector<HTMLElement>("[aria-selected=true]");
    if (!one) return;
    const [around, inside] = [list.getBoundingClientRect(), one.getBoundingClientRect()];
    list.scrollLeft += Math.min(0, inside.left - around.left) + Math.max(0, inside.right - around.right);
  }, [chosen]);
  return (
    <TabsList ref={row} aria-label="About this task" className="min-w-0 flex-1 border-0">
      <TabsTrigger id="overview" value={OVERVIEW}>Overview</TabsTrigger>
      {Object.entries(SHOWS).map(([key, name]) => <TabsTrigger key={key} value={key}>{name}</TabsTrigger>)}
    </TabsList>
  );
}

/** Other tasks hold this phase back. Then the list of them stands above it instead of one sentence. */
const heldByOthers = (phase: Phase, task: Task) => phase.status === "blocked" && task.plan.waits.length > 0 && phase.blockedBy !== undefined && phase.blockedBy === task.plan.says;

/** All that the owner reads and decides in one phase. */
export function Body({ phase, view, question, correct }: { phase: Phase; view: TaskView; question: string | null; correct: boolean }) {
  const { task, accounts } = view;
  const mine = task.requests.filter((r) => r.phaseId === phase.id);
  // Nobody can decide anything about a dropped task. The card above says so.
  const dropped = task.stage === "dropped";
  const open = mine.filter((r) => r.state === "open");
  const named = mine.find((r) => r.id === question && r.state !== "open");
  const older = mine.filter((r) => r.state !== "open" && r !== named).reverse();
  const runs = phase.run ? [phase.run, ...phase.history] : phase.history;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" id="phase">
      <h3 className="sr-only"><Inert text={phase.name} /></h3>
      <Place id={`phase ${phase.id}`} />
      {/* Before the first approval that is the only reason there is, and the card above says it. */}
      {phase.status === "blocked" && task.design.publication && !dropped && !heldByOthers(phase, task) && <p className="note">{phase.blockedBy ? <Inert text={phase.blockedBy} /> : "Something before it is not finished."}</p>}

      {open.map((r) => <Question key={r.id} request={r} phase={phase} view={view} focus={r.id === question} />)}
      {named && <Question key={named.id} request={named} phase={phase} view={view} focus correct={correct} />}
      {phase.result && <Result result={phase.result} phase={phase} view={view} />}

      {!dropped && !begins(phase) && <Waiting phase={phase} title={isRunning(phase) ? "On its way to the worker"
        : phase.status === "done" ? "Only if you reopen this phase, its next worker gets this"
        : phase.status === "left_out" ? "Only if this phase comes back, its next worker gets this" : "Waiting for the next worker"} />}

      {!dropped && begins(phase) && <Begin phase={phase} view={view} />}
      {isRunning(phase) && !dropped && <Stop phase={phase} view={view} />}

      <More title={phase.run ? "What the worker was told" : "What the worker will be told"}>{() => (
        <p><Inert text={phase.purpose} />{phase.readOnly && " It reads and reports. It changes no files."} <b>Done when:</b> <Inert text={phase.proof} /></p>
      )}</More>
      {takesNotes(phase, task) && <More title="Leave a note for the worker">{() => <Note phase={phase} task={task} />}</More>}
      {!dropped && phase.status === "done" && phase.result && <More title="Reopen this phase">{() => <Reopen phase={phase} task={task} resultId={phase.result!.id} />}</More>}
      {older.length > 0 && (
        <More title={count(older.length, "earlier question")}>{() => (
          older.map((r) => <Question key={r.id} request={r} phase={phase} view={view} />)
        )}</More>
      )}
      {(runs.length > 1 || (!isRunning(phase) && runs[0] && (modelWord(runs[0]) || runs[0].ownLogins))) && (
        <More title={count(runs.length, "worker") + " so far"}>{() => (
          <ol className="grid list-none gap-2">
            {runs.map((run) => (
              <li key={run.generation}>
                <b>Worker {run.generation}</b> on <Inert text={accountName(accounts, run.accountId)} />, from design r{run.revision}. {runWord(run)}{run.endedAt && <> <When at={run.endedAt} /></>}.
                {modelWord(run) && <> <Inert text={modelWord(run)!} />.</>}
                {run.detail && <> <Inert text={run.detail} /></>}
                {run.ownLogins && ` ${OWN_LOGINS}`}
              </li>
            ))}
          </ol>
        )}</More>
      )}
    </div>
  );
}

function Reopen({ phase, task, resultId }: { phase: Phase; task: Task; resultId: string }) {
  const key = `reopen ${phase.id}`;
  const [words, set] = useWords(key, resultId);
  const change = useChange(`phase ${phase.id}`);
  const later = task.phaseDetails.slice(task.phaseDetails.findIndex((p) => p.id === phase.id) + 1);
  const running = later.filter(isRunning);
  const undoes = later.flatMap((p) => (p.result?.decision?.kind === "accepted" ? [{ id: p.result.id, name: p.name, commit: p.result.commit }] : []));
  const closes = task.requests.filter((r) => r.state === "open" && later.some((p) => p.id === r.phaseId)).map((r) => ({ id: r.id, version: r.version, ask: r.ask }));
  const saves = later.flatMap((p) => (p.save ? [{ phaseId: p.id, name: p.name, number: p.save.number }] : []));
  const { known, opens } = useOpens(task);
  const left = leftOut(task);
  const { pullRequest: sent } = task;
  const pull = sent && { state: sent.state, stands: sent.stands, changed: sent.changed, number: sent.number, merged: task.plan.merged.includes(sent.resultId) };
  const shown = useShown(
    known ? { design: approved(task), undoes, closes, saves, resultId, commit: phase.result?.commit, later: later.map((p) => ({ name: p.name, running: isRunning(p) })), opens, leftOut: left, pull } : undefined,
    {
      design: designChanged, undoes: "what this undoes", closes: "the open questions that this closes", saves: "the saves that no longer count",
      resultId: "the accepted result", commit: "the accepted commit", later: "what the later phases are doing", opens: OPENS, leftOut: LEFT_OUT,
      pull: "how the pull request stands",
    },
  );
  return (
    <>
      {later.length > 0 && (
        <p className="note">
          <Inert text={list(later.map((p) => p.name))} /> will wait until you accept this phase again, and then work from the new commit.
          {running.length > 0 && <> Stop <Inert text={list(running.map((p) => p.name))} /> first.</>}
        </p>
      )}
      {undoes.length > 0 && (
        <p className="note"><b>This undoes what you accepted:</b> <Inert text={list(undoes.map((r) => `${r.name} at ${short(r.commit)}`))} />.</p>
      )}
      {left && <p className="note">You went on without <Inert text={list(left.phases)} />. That was for the work you accepted, so reopening brings {left.phases.length === 1 ? "it" : "them"} back.</p>}
      {closes.length > 0 && (
        <>
          <p>It closes {count(closes.length, "open question")} without an answer:</p>
          <ul className="pl-4.5">{closes.map((r) => <li key={r.id}><Quote text={r.ask} /></li>)}</ul>
        </>
      )}
      {saves.length > 0 && <p className="note">What <Inert text={list(saves.map((s) => `${s.name} saved up to save ${s.number}`))} /> no longer counts. It started from the commit you are reopening.</p>}
      {opens && <p className="note">Its initiative <Inert text={opens.name} /> is complete. Reopening this phase opens it again.</p>}
      {sent && <StaysSent task={task} sent={sent} />}
      <OldWords words={words} set={set} />
      <Field label="What should change?" hint="The next worker gets this note. Reopening starts nothing.">
        {(ids) => <Textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      <Act change={change} shown={shown} off={!words.text.trim() && "Write the note first."} onAct={(was) =>
        void change.send<Task, ReopenBody>(paths.phase(phase.id) + "/reopen", { resultId: was.resultId, publication: was.design?.number ?? 0, undoes: was.undoes.map((r) => r.id), closes: was.closes.map(({ id, version }) => ({ id, version })), saves: was.saves.map(({ phaseId, number }) => ({ phaseId, number })), ...opening(was.opens), ...(was.leftOut && { leftOut: was.leftOut.id }), note: words.text.trim() }, {
          say: `${phase.name} is open again. Nothing has started.`, shows: paths.read.task(task.id), sent: key, focus: `phase-${phase.id}`,
        })}>Reopen <Inert text={phase.name} /></Act>
    </>
  );
}
