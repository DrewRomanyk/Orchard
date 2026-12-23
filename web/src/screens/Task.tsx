import { useEffect, useRef, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Note as NoteBody, Phase, Project, Reopen as ReopenBody, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Field, More, OldWords, Place, Quote, Title, WaitPage, When } from "../ui/parts.tsx";
import { back, go, href, type Params } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead, useWide, useWords } from "../ui/use.ts";
import { accountName, count, isRunning, list, phaseTone, phaseWord, runWord, short } from "../ui/words.ts";
import { Begin, Stop, Waiting } from "./Begin.tsx";
import { approved, designChanged, undecided, worker, workerChanged } from "./facts.ts";
import { Inspector, type Show } from "./Inspector.tsx";
import { Outdates, Question } from "./Question.tsx";
import { Result } from "./Result.tsx";

export interface TaskView {
  task: Task;
  project: Project | undefined;
  accounts: Account[] | undefined;
  /** Opens the inspector beside the task, or over it on a small screen. */
  show: (what: Show, more?: Params) => void;
}

const SHOWS: Show[] = ["design", "changes", "checks", "log"];

export function TaskPage({ id, params }: { id: string; params: URLSearchParams }) {
  const loaded = useRead(paths.read.task(id));
  const projects = useRead(paths.read.projects).value;
  const accounts = useRead(paths.read.accounts).value;
  return (
    <WaitPage of={loaded} name="task">
      {(task) => (
        <Loaded task={task} project={projects?.find((p) => p.id === task.projectId)} accounts={accounts} params={params} />
      )}
    </WaitPage>
  );
}

/** The phase to open when the address names none: the first one that has not finished. */
function likely(task: Task): Phase | undefined {
  return task.phaseDetails.find((p) => phaseTone[p.status] === "act")
    ?? task.phaseDetails.find((p) => p.status !== "done")
    ?? task.phaseDetails.at(-1);
}

function usual(phase: Phase | undefined): Show {
  if (phase?.status === "result") return "changes";
  if (phase?.status === "working" || phase?.status === "stopped") return "log";
  return "design";
}

function Loaded({ task, project, accounts, params }: {
  task: Task; project: Project | undefined; accounts: Account[] | undefined; params: URLSearchParams;
}) {
  const wide = useWide();
  const phase = task.phaseDetails.find((p) => p.id === params.get("phase")) ?? likely(task);
  const asked = SHOWS.find((s) => s === params.get("show"));
  const showing = asked ?? (wide ? usual(phase) : undefined);
  const opener = useRef<HTMLElement | null>(null);
  const covered = !wide && asked !== undefined;

  const address = (next: Params) => {
    const keep: Params = { phase: params.get("phase") ?? undefined, question: params.get("question") ?? undefined };
    return href(["tasks", task.id], { ...keep, ...next });
  };
  const show: TaskView["show"] = (what, more = {}) => {
    if (!covered) opener.current = document.activeElement as HTMLElement | null;
    go(address({ show: what, ...more }), covered || wide ? { replace: true } : { opened: true });
    if (wide) focusOn("inspector");
  };
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (wasCovered.current && !covered && !wide) opener.current?.focus({ preventScroll: true });
    wasCovered.current = covered;
    // The frame around the task is behind the inspector too.
    const cover = (on: boolean) => {
      document.documentElement.classList.toggle("covered", on);
      for (const part of document.querySelectorAll<HTMLElement>("[data-frame], .skip")) part.inert = on;
    };
    cover(covered);
    return () => cover(false);
  }, [covered, wide]);

  const view: TaskView = { task, project, accounts, show };
  const { publication, edit, latest } = task.design;

  return (
    <div className="task">
      <div className="page" inert={covered}>
        <p className="crumb"><a href={href(["projects", task.projectId])}>{project ? <Inert text={project.name} /> : "Project"}</a></p>
        <Title name={task.title}><Inert text={task.title} /></Title>
        <p className="lede"><Inert text={task.outcome} /></p>
        <div className={!publication || edit ? "design-line needs" : "design-line"}>
          <p>
            {publication ? <><b>Design approved at r{publication.revision}</b> <span className="quiet">by <Inert text={publication.by} />, <When at={publication.at} /></span></> : <b>The design is not approved yet</b>}
            {edit && <><br />r{latest.number} is newer and needs your approval. Work continues on r{publication?.revision}.</>}
            {!publication && <><br />No work can start until you approve a revision.</>}
          </p>
          {!(wide && showing === "design") && (
            <button type="button" className={!publication || edit ? "btn go" : "btn plain"} onClick={() => show("design")}>
              {!publication || edit ? `Read r${latest.number}` : "Open the design"}
            </button>
          )}
        </div>
        <h2 className="unseen">Phases</h2>
        <ol className="phases">
          {task.phaseDetails.map((p) => {
            const open = p.id === phase?.id;
            const status = statusOf(p, task);
            return (
              <li key={p.id} className={`is-${status.tone}${open ? " open" : ""}`}>
                <h3>
                  <button type="button" id={`phase-${p.id}`} aria-expanded={open}
                    onClick={() => go(href(["tasks", task.id], { phase: p.id, show: wide ? undefined : asked }), { replace: true })}>
                    <span className="phase-name"><Inert text={p.name} /></span>
                    <span className="status">{status.word}</span>
                  </button>
                </h3>
                {open && <Body phase={p} view={view} question={params.get("question")} correct={params.has("correct")} />}
              </li>
            );
          })}
        </ol>
        {project && !project.lead && <p className="quiet">This project has no Lead, so questions come straight to you.</p>}
      </div>
      {showing && (
        <Inspector view={view} phase={phase} show={showing} revision={Number(params.get("rev")) || undefined} of={params.get("of") ?? undefined}
          covers={!wide} close={() => back(address({}))} />
      )}
    </div>
  );
}

function statusOf(phase: Phase, task: Task): { word: string; tone: string } {
  const tone = phaseTone[phase.status];
  if (phase.status !== "asks") return { word: phaseWord[phase.status], tone };
  const open = task.requests.filter((r) => r.phaseId === phase.id && r.state === "open");
  return open.length && open.every((r) => r.with === "lead") ? { word: "Asking the Lead", tone: "live" } : { word: "Asks you", tone };
}

function Body({ phase, view, question, correct }: { phase: Phase; view: TaskView; question: string | null; correct: boolean }) {
  const { task, accounts } = view;
  const mine = task.requests.filter((r) => r.phaseId === phase.id);
  const open = mine.filter((r) => r.state === "open");
  const named = mine.find((r) => r.id === question && r.state !== "open");
  const older = mine.filter((r) => r.state !== "open" && r !== named).reverse();
  const begins = ["ready", "stopped", "continue"].includes(phase.status);
  const runs = phase.run ? [phase.run, ...phase.history] : phase.history;
  return (
    <div className="body">
      <Place id={`phase ${phase.id}`} />
      {phase.status === "blocked" && <p className="note">{phase.blockedBy ? <Inert text={phase.blockedBy} /> : "Something before it is not finished."}</p>}

      {open.map((r) => <Question key={r.id} request={r} phase={phase} view={view} focus={r.id === question} />)}
      {named && <Question key={named.id} request={named} phase={phase} view={view} focus correct={correct} />}
      {phase.result && <Result result={phase.result} phase={phase} view={view} />}

      {!begins && <Waiting phase={phase} title={isRunning(phase) ? "On its way to the worker"
        : phase.status === "done" ? "Only if you reopen this phase, its next worker gets this" : "Waiting for the next worker"} />}

      {begins && <Begin phase={phase} view={view} />}
      {isRunning(phase) && <Stop phase={phase} view={view} />}

      {phase.branch && (
        <Facts rows={[
          ["Branch", <code><Inert text={phase.branch} /></code>],
          ...(phase.baseCommit ? [["Started from", <>
            <code>{short(phase.baseCommit)}</code>
            {phase.baseMoved
              ? <span className="warn"> {view.project ? <code><Inert text={view.project.base} /></code> : "The base branch"} has newer commits since. This work does not include them.</span>
              : ", still the newest"}
          </>] as [string, ReactNode]] : []),
          ...(phase.save ? [["Last save", <>
            <code>{short(phase.save.commit)}</code> <When at={phase.save.at} />, <Quote text={phase.save.note} />
          </>] as [string, ReactNode]] : []),
        ]} />
      )}
      {phase.run && (
        <p className="links">
          <button type="button" className="link" onClick={() => view.show("changes")}>Changes</button>
          <button type="button" className="link" onClick={() => view.show("checks")}>Checks and evidence</button>
          <button type="button" className="link" onClick={() => view.show("log")}>Log</button>
        </p>
      )}

      <More title={phase.run ? "What the worker was told" : "What the worker will be told"}>{() => (
        <p><Inert text={phase.purpose} />{phase.readOnly && " It reads and reports. It changes no files."} <b>Done when:</b> <Inert text={phase.proof} /></p>
      )}</More>
      {["working", "stopped", "continue", "result"].includes(phase.status) && <More title="Leave a note for the worker">{() => <Note phase={phase} task={task} />}</More>}
      {phase.status === "done" && phase.result && <More title="Reopen this phase">{() => <Reopen phase={phase} task={task} resultId={phase.result!.id} />}</More>}
      {older.length > 0 && (
        <More title={count(older.length, "earlier question")}>{() => (
          older.map((r) => <Question key={r.id} request={r} phase={phase} view={view} />)
        )}</More>
      )}
      {runs.length > 1 && (
        <More title={count(runs.length, "worker") + " so far"}>{() => (
          <ol className="plain runs">
            {runs.map((run) => (
              <li key={run.generation}>
                <b>Worker {run.generation}</b> on <Inert text={accountName(accounts, run.accountId)} />, from design r{run.revision}. {runWord(run)}{run.endedAt && <> <When at={run.endedAt} /></>}.
                {run.detail && <> <Inert text={run.detail} /></>}
              </li>
            ))}
          </ol>
        )}</More>
      )}
    </div>
  );
}

function Note({ phase, task }: { phase: Phase; task: Task }) {
  const design = approved(task);
  const outdates = undecided(phase);
  const receiver = worker(phase);
  const key = `note ${phase.id}`;
  const [words, set] = useWords(key, `${design?.number}`);
  const change = useChange(`phase ${phase.id}`, true);
  const shown = useShown(design && { design, receiver, outdates }, { design: designChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  if (!design) return null;
  return (
    <>
      <OldWords words={words} set={set} />
      <Field label="Note" hint={receiver.working ? "The worker gets it the next time it looks for messages." : "The next worker gets it. This starts nothing."}>
        {(ids) => <textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {outdates && <Outdates />}
      <Act change={change} shown={shown} off={!words.text.trim() && "Write the note first."} onAct={(was) =>
        void change.send<Task, NoteBody>(paths.phase(phase.id) + "/notes", {
          text: words.text.trim(), publication: was.design.number, ...was.receiver, ...(was.outdates ? { outdates: was.outdates.id } : {}),
        }, {
          say: "Note left for the worker", shows: paths.read.task(task.id), sent: key,
        })}>Leave this note</Act>
    </>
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
  const shown = useShown(
    { design: approved(task), undoes, closes, saves, resultId, commit: phase.result?.commit, later: later.map((p) => ({ name: p.name, running: isRunning(p) })) },
    {
      design: designChanged, undoes: "what this undoes", closes: "the open questions that this closes", saves: "the saves that no longer count",
      resultId: "the accepted result", commit: "the accepted commit", later: "what the later phases are doing",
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
      {closes.length > 0 && (
        <>
          <p>It closes {count(closes.length, "open question")} without an answer:</p>
          <ul>{closes.map((r) => <li key={r.id}><Quote text={r.ask} /></li>)}</ul>
        </>
      )}
      {saves.length > 0 && <p className="note">What <Inert text={list(saves.map((s) => `${s.name} saved up to save ${s.number}`))} /> no longer counts. It started from the commit you are reopening.</p>}
      <OldWords words={words} set={set} />
      <Field label="What should change?" hint="The next worker gets this note. Reopening starts nothing.">
        {(ids) => <textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      <Act change={change} shown={shown} off={!words.text.trim() && "Write the note first."} onAct={(was) =>
        void change.send<Task, ReopenBody>(paths.phase(phase.id) + "/reopen", { resultId: was.resultId, publication: was.design?.number ?? 0, undoes: was.undoes.map((r) => r.id), closes: was.closes.map(({ id, version }) => ({ id, version })), saves: was.saves.map(({ phaseId, number }) => ({ phaseId, number })), note: words.text.trim() }, {
          say: `${phase.name} is open again. Nothing has started.`, shows: paths.read.task(task.id), sent: key, focus: `phase-${phase.id}`,
        })}>Reopen <Inert text={phase.name} /></Act>
    </>
  );
}
