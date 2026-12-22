import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Phase, RunChecks, SeenCheck, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Quote, Wait, When } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { isRunning, short } from "../ui/words.ts";
import { DesignView } from "./DesignView.tsx";
import { Files } from "./Files.tsx";
import { Log } from "./Log.tsx";
import { NO_PROJECT, checksFor, ended } from "./Result.tsx";
import type { TaskView } from "./Task.tsx";

export type Show = "design" | "changes" | "checks" | "log";

const TABS: [Show, string][] = [["design", "Design"], ["changes", "Changes"], ["checks", "Checks"], ["log", "Log"]];

export function Inspector({ view, phase, show, revision, of, covers, close }: {
  view: TaskView; phase: Phase | undefined; show: Show; revision: number | undefined; of: string | undefined;
  covers: boolean; close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  useEffect(() => {
    if (covers) heading.current?.focus({ preventScroll: true });
  }, [covers]);
  useEffect(() => {
    top.current?.scrollTo(0, 0);
  }, [show, of]);
  const about = show === "design" ? "Design" : `${phase?.name ?? "Phase"}: ${TABS.find(([key]) => key === show)![1].toLowerCase()}`;
  return (
    <aside className={covers ? "inspector covers" : "inspector"} aria-labelledby="inspector" ref={frame}
      onKeyDown={(e) => {
        if (covers && e.key === "Escape") close();
        if (covers && e.key === "Tab") keepInside(frame.current!, e);
      }}>
      <div className="inspector-top">
        {covers && <button type="button" className="btn plain" onClick={close}>Back to the task</button>}
        <h2 id="inspector" ref={heading} tabIndex={-1} className="unseen"><Inert text={about} /></h2>
        <div className="tabs" role="group" aria-label="Show">
          {TABS.map(([key, name]) => (
            <button key={key} type="button" aria-pressed={key === show} onClick={() => view.show(key)}>
              {name}{key === "checks" && <span className="longer"> and evidence</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="inspector-body" ref={top} tabIndex={0} role="region" aria-labelledby="inspector">
        {show === "design" ? <DesignView task={view.task} accounts={view.accounts} revision={revision} show={view.show} />
          : !phase?.run ? <p>No worker has started {phase ? <Inert text={phase.name} /> : "this phase"} yet, so there is nothing here.</p>
          : show === "changes" ? <Changes phase={phase} of={of} show={view.show} />
          : show === "checks" ? <Checks phase={phase} view={view} />
          : <PhaseLog phase={phase} />}
      </div>
    </aside>
  );
}

/** The inspector covers a phone, so the focus goes round inside it instead of to what it hides. */
function keepInside(frame: HTMLElement, event: KeyboardEvent): void {
  const stops = [...frame.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [tabindex='0']")]
    .filter((el) => el.checkVisibility() && !el.matches(":disabled"));
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const leaving = event.shiftKey ? at <= 0 : at === stops.length - 1;
  if (!leaving) return;
  event.preventDefault();
  stops.at(event.shiftKey ? -1 : 0)?.focus();
}

/** Files of one exact commit or set-aside ref. The answer says itself what it compares, and that is what is shown. */
function Changes({ phase, of, show }: { phase: Phase; of: string | undefined; show: TaskView["show"] }) {
  const runs = [phase.run!, ...phase.history].filter((run) => run.setAside);
  const aside = runs.find((run) => run.setAside!.ref === of);
  const newest = phase.save;
  const wanted = of ?? newest?.commit;
  const saved = wanted !== undefined && !aside;
  const changes = useRead(wanted === undefined ? undefined : paths.read.changes(phase.id, wanted));
  return (
    <>
      {runs.length > 0 && (
        <div className="tabs small" role="group" aria-label="Which changes">
          <button type="button" aria-pressed={!aside} onClick={() => show("changes")}>Saved work</button>
          {runs.map((run) => (
            <button key={run.generation} type="button" aria-pressed={run === aside} onClick={() => show("changes", { of: run.setAside!.ref })}>
              Set aside from worker {run.generation}
            </button>
          ))}
        </div>
      )}
      {aside && <p className="note">Unfinished edits from after the last save. They may be half done. They are not part of any save, result or check, and the next worker does not get them.</p>}
      {saved && newest && wanted !== newest.commit && (
        <p className="note" role="status">
          This is not the newest save. <button type="button" className="link" onClick={() => show("changes")}>See save {newest.number}</button>
        </p>
      )}
      {wanted === undefined ? <p>Nothing is saved yet.</p> : (
        <Wait of={changes} what="the changes">
          {(answer) => answer.of !== wanted ? <p className="note bad">Orchard answered about another commit, so its files are not shown here.</p> : (
            <>
              <p className="quiet">
                From <code>{short(answer.from)}</code> to {aside ? "the edits set aside" : <code>{short(answer.to)}</code>}
                {saved && wanted === newest?.commit && <>, save {newest.number}: <Quote text={newest.note} /></>}
              </p>
              {answer.files.length ? <Files changes={answer} /> : <p>No file changed.</p>}
            </>
          )}
        </Wait>
      )}
    </>
  );
}

function Checks({ phase, view }: { phase: Phase; view: TaskView }) {
  const commit = phase.save?.commit;
  const checks = commit ? checksFor(commit, phase, view.project) : [];
  const busy = checks?.some((c) => c.state === "running") ?? false;
  return (
    <>
      <section>
        <h3>Checks {commit && <span className="quiet">on <code>{short(commit)}</code></span>}</h3>
        <p className="quiet">Orchard ran these itself, on a clean copy of the last save.</p>
        {!checks && <p className="note">{NO_PROJECT}</p>}
        {checks?.length === 0 && <p>{commit ? "This project has no checks." : "Nothing is saved yet, so there is nothing to check."}</p>}
        <ul className="plain checks">
          {checks?.map((c) => (
            <li key={c.name} className={c.state}>
              <Inert text={c.name} /> <b>{ended(c)}</b>
              {c.output && (
                <details open={c.state === "fail"}>
                  <summary>Output</summary>
                  <pre><Inert text={c.output} /></pre>
                </details>
              )}
            </li>
          ))}
        </ul>
        {commit && checks && checks.length > 0 && <RunAgain phase={phase} commit={commit} checks={checks.map(({ name, state, attempt }) => ({ name, state, attempt }))} busy={busy} />}
      </section>
      <section>
        <h3>What the worker says it showed</h3>
        <p className="quiet">These are the worker’s own claims. Orchard did not check them.</p>
        {phase.evidence.length === 0 ? <p>{isRunning(phase) ? "No claims yet." : "The worker left no evidence."}</p> : (
          <ul className="plain claims">
            {phase.evidence.map((e, i) => (
              <li key={i} className={e.current ? "" : "old"}>
                <p className="src"><b>{e.current ? "Claim" : "Outdated claim"}</b><span>{e.current ? "For" : e.commit === phase.save?.commit ? "For an earlier result of" : "For the older commit"} <code>{short(e.commit)}</code></span></p>
                <p><Inert text={e.claim} /></p>
                <p className="quiet"><b>How:</b> <Inert text={e.method} /></p>
                <p className="quiet"><b>Seen:</b> <Inert text={e.observed} /></p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function RunAgain({ phase, commit, checks, busy }: { phase: Phase; commit: string; checks: SeenCheck[]; busy: boolean }) {
  const change = useChange();
  // The owner waits for these to end, and however they do, running them again is the same.
  const names = checks.map((c) => c.name);
  const shown = useShown({ commit, names, checks }, { commit: "the newest save", names: "the checks of this project", checks: "how the checks ended" },
    (was, now) => same({ ...was, checks: [] }, { ...now, checks: [] }));
  return (
    <Act change={change} shown={shown} off={busy && "They are running now."} onAct={(was) =>
      void change.send<Task, RunChecks>(paths.phase(phase.id) + "/checks", { commit: was.commit, checks: was.checks }, {
        say: "The checks are running again", shows: paths.read.task(phase.taskId),
      })}>Run the checks again</Act>
  );
}

function PhaseLog({ phase }: { phase: Phase }): ReactNode {
  const run = phase.run!;
  return (
    <>
      <p className="quiet">
        Oldest line first. Worker {run.generation} started <When at={run.startedAt} />.
      </p>
      <Log path={paths.read.log(phase.id)} run={run} />
    </>
  );
}
