import { useEffect, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeProject, CheckCommand, Project, Check, SettingsShown, StopTrial, Trial, TryCheck } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, CommandWords, Field, Missing, Output, Summary, Title, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { joinCommand, short } from "../ui/words.ts";
import { Downloads } from "./Downloads.tsx";
import { HowToTryPart } from "./HowToTry.tsx";
import { ProjectAgentPart } from "./ProjectAgent.tsx";
import { UpstreamPart } from "./Upstream.tsx";
import { added, agree, alike, broughtTo, commandOf, isUntouched, nextId, pastedChecks, runsAlike, settled, typedOf, unsent, wantedOf, type Draft, type Typed } from "./projectDraft.ts";

export function ProjectSettingsPage({ id }: { id: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(all) => {
        const project = all.find((p) => p.id === id);
        return project ? <Form project={project} /> : <Missing title="This project does not exist" />;
      }}
    </WaitPage>
  );
}

const shownOf = ({ name, base, checks }: Project): SettingsShown => ({ name, base, checks });

const PART = "grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-4";

function Form({ project }: { project: Project }) {
  const key = `settings ${project.id}`;
  const saved = shownOf(project);
  const [draft, set] = useDraft<Draft>(key);
  const now = draft ? settled(draft, saved) : typedOf(saved);
  const spare = draft && isUntouched(now, saved);
  useEffect(() => { if (spare) set(undefined); }, [spare, set]);
  const edit = (next: Partial<Draft>) => set({ ...now, ...next });
  const change = useChange();
  const shown = useNothingShown();
  const trials = useRead(paths.read.trials(project.id)).value;
  const host = useHost();
  const wanted = wantedOf(now);
  const names = wanted.checks.map((c) => c.name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  // What was written stays as it is. Only the owner can say whether it still fits.
  const outdated = !agree(now.was, saved);
  const newChecks = !alike(wanted.checks, saved.checks);
  const off = outdated ? "First decide what counts, above."
    : agree(wanted, saved) ? "Nothing is changed."
    : !wanted.name ? "Give the project a name."
    : !wanted.base ? "Enter the branch new work starts from."
    : wanted.checks.some((c) => !c.name || !c.command.length) ? "Every check needs a name and a command. To take one away, remove it."
    : wanted.checks.some(hasEmptyWord) ? "No argument of a check can be empty."
    : twice !== undefined ? "Every check needs a name of its own."
    : undefined;
  const running = trials?.find((t) => t.state === "running");
  const elsewhere = running && !now.checks.some((c) => runsAlike(commandOf(c), running.check) && now.base.trim() === running.base) ? running : undefined;
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={href(["projects", project.id])}><Inert text={project.name} /></a></p>
        <Title name={`Settings of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">Settings of <Inert text={project.name} /></Title>
        <p className="text-sm"><a className="text-primary" href={href(["projects", project.id, "accepts"])}>Who accepts results</a></p>
      </div>
      {outdated && <Newer saved={saved} keep={() => { set(broughtTo(now, saved)); focusOn("save"); }} drop={() => { set(undefined); focusOn("save"); }} />}
      <Field label="Name">
        {(ids) => <input {...ids} value={now.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />}
      </Field>
      <Field label="Branch new work starts from" hint="Work that you let start by itself still does. What has not begun by then starts from the new branch.">
        {(ids) => <input {...ids} value={now.base} spellCheck={false} autoComplete="off" onChange={(e) => edit({ base: e.target.value })} />}
      </Field>
      <section aria-labelledby="checks" className={PART}>
        <h2 id="checks" tabIndex={-1} className="text-lg font-semibold">Checks</h2>
        <p className="text-muted-foreground">
          Orchard runs these on every saved commit, one after the other. Each one is a single program with its arguments.
          For shell signs such as && and |, write <code>sh -c '…'</code>.
        </p>
        <p className="text-muted-foreground">You can try a command first. That saves nothing and counts for no task.</p>
        <Downloads project={project} />
        {elsewhere && (
          <div className="grid justify-items-start gap-1.5">
            <p>This is being tried on <code><Inert text={elsewhere.base} /></code>, {rights(elsewhere.check)}: <code><Inert text={joinCommand(elsewhere.check.command)} /></code></p>
            <StopTry key={elsewhere.id} project={project.id} trial={elsewhere} focus="checks" />
          </div>
        )}
        {project.olderChecks && (
          <details>
            <Summary>{project.olderChecks.length === 1 ? "One task keeps" : `${project.olderChecks.length} tasks keep`} older checks</Summary>
            <p className="pl-5.5">A task has the checks from its first approval. To take the project’s present ones for a task, open it.</p>
            <ul className="pt-1 pb-1 pl-10">
              {project.olderChecks.map((o) => <li key={o.taskId}><a className="text-primary" href={href(["tasks", o.taskId], { show: "checks" })}><Inert text={o.title} /></a></li>)}
            </ul>
          </details>
        )}
        {now.checks.length === 0 && <p>None. Results will have no checks to back them up.</p>}
        <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3">
          {now.checks.map((check, i) => (
            <li key={check.id} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-md border border-border p-3.5">
              <CheckFields n={i + 1} check={check} project={project.id} base={now.base.trim()} trials={trials}
                edit={(next) => edit({ checks: now.checks.map((c) => (c.id === check.id ? { ...c, ...next } : c)) })}
                remove={() => { edit({ checks: now.checks.filter((c) => c.id !== check.id) }); focusOn("checks"); }} />
            </li>
          ))}
        </ul>
        <Button variant="outline" className="justify-self-start" onClick={() => {
          const id = nextId(now.checks);
          edit({ checks: [...now.checks, { id, name: "", line: "", loopback: false }] });
          focusOn(`check-${id}`);
        }}>Add a check</Button>
        <Paste project={project.id} add={(rows) => {
          const more = added(now.checks, rows);
          if (more[0]) {
            edit({ checks: [...now.checks, ...more] });
            focusOn(`check-${more[0].id}`);
          }
          return more.length;
        }} />
      </section>
      <section aria-labelledby="save" className={PART}>
        <h2 id="save" tabIndex={-1} className="text-lg font-semibold">Save</h2>
        {newChecks && (
          <p>The new checks count for every task whose design you approve for the first time from now on. A task that you approved before keeps the checks it has.</p>
        )}
        <Act look="go" change={change} shown={shown} off={off} onAct={() => {
          edit({ sent: { settings: wanted, checks: now.checks } });
          void change.send<Project, ChangeProject>(paths.project(project.id) + "/settings", { ...wanted, was: now.was }, {
            say: "Settings saved", sent: key, focus: "save",
            refused: () => {
              const since = host.draft<Draft>(key);
              if (since) host.setDraft(key, unsent(since));
            },
            done: (answer) => {
              const since = host.draft<Draft>(key);
              if (since) host.setDraft(key, settled(since, shownOf(answer)));
              host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p)));
            },
          });
        }}>Save the settings</Act>
        {draft && !outdated && !agree(wanted, saved) && (
          <Button variant="link" className="justify-self-start px-0" onClick={() => { set(undefined); focusOn("save"); }}>Drop my changes</Button>
        )}
      </section>
      <ProjectAgentPart project={project} className={PART} />
      <HowToTryPart project={project} className={PART} />
      <UpstreamPart project={project} className={PART} />
    </div>
  );
}

/** Fills in the fields of several checks at once. The owner reads them there and saves them like any other. */
function Paste({ project, add }: { project: string; add: (rows: Pick<Typed, "name" | "line">[]) => number }) {
  const [text, set] = useDraft<string>(`pasted checks ${project}`);
  const [said, say] = useState("");
  return (
    <details>
      <Summary>Paste several checks</Summary>
      <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2.5 pb-1 pl-5.5 *:w-full">
        <Field label="Table with a name and a command in each row" hint="Copied from a page or as Markdown. This only fills in the fields above. Nothing is saved yet, and no check may use this computer’s own network until you allow it there.">
          {(ids) => <textarea {...ids} rows={5} value={text ?? ""} spellCheck={false} onChange={(e) => { set(e.target.value || undefined); say(""); }} />}
        </Field>
        <Button variant="outline" className="w-auto!" onClick={() => {
          const found = pastedChecks(text ?? "");
          if ("problem" in found) return say(found.problem);
          const count = add(found.rows);
          set(undefined);
          say(count === 0 ? "All of these are there already." : `${count} added. Read them above, then save.`);
        }}>Fill them in</Button>
        <p role="status" className="empty:hidden">{said}</p>
      </div>
    </details>
  );
}

/** Somebody saved other settings since the owner began to write. */
function Newer({ saved, keep, drop }: { saved: SettingsShown; keep: () => void; drop: () => void }) {
  return (
    <div role="group" aria-label="Changed since you began" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
      <p role="status"><b>These settings changed since you began to write.</b> Saved now are:</p>
      <ul className="grid list-none gap-1 border-l-3 border-input pl-3.5">
        <li>Name: <Inert text={saved.name} /></li>
        <li>Branch: <Inert text={saved.base} /></li>
        {saved.checks.map((c) => <li key={c.name}><CommandLine check={c} /></li>)}
        {saved.checks.length === 0 && <li>No checks</li>}
      </ul>
      <p>If you go on, what you changed stays, and everything else becomes what is saved now.</p>
      <div className="btns">
        <Button variant="outline" onClick={keep}>Go on with what I wrote</Button>
        <Button variant="outline" onClick={drop}>Take the saved ones</Button>
      </div>
    </div>
  );
}

/** A check with its command, as one would type it. */
export function CommandLine({ check }: { check: CheckCommand }) {
  return <><Inert text={check.name} />: <code><Inert text={joinCommand(check.command)} /></code>{check.loopback && ", with this computer’s own network"}</>;
}

const rights = ({ loopback }: CheckCommand) => (loopback ? "with this computer’s own network" : "without a network");
const hasEmptyWord = ({ command }: CheckCommand) => command.some((word) => !word.trim());
/** How a try ended. Never the words or the colors of a check, because it counts for nothing. */
const triedWord: Record<Check["state"], string> = {
  waiting: "it waits", running: "it runs", pass: "it went well", fail: "it failed", cancelled: "it was stopped", skipped: "it was skipped", unknown: "there is no result",
};

function CheckFields({ n, check, project, base, trials, edit, remove }: {
  n: number; check: Typed; project: string; base: string; trials: Trial[] | undefined; edit: (next: Partial<Typed>) => void; remove: () => void;
}) {
  const command = commandOf(check);
  const called: ReactNode = check.name.trim() ? <Inert text={check.name.trim()} /> : `check ${n}`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="field">
          <label htmlFor={`check-${check.id}`}>Name of check {n}</label>
          <input id={`check-${check.id}`} value={check.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
        </div>
        <Field label={`Command of check ${n}`}>
          {(ids) => <input {...ids} value={check.line} spellCheck={false} autoComplete="off" onChange={(e) => edit({ line: e.target.value })} />}
        </Field>
      </div>
      <CommandWords command={command.command} />
      <div>
        <Tick checked={check.loopback} onTick={(loopback) => edit({ loopback })}>May use this computer’s own network</Tick>
        {check.loopback && (
          <p className="pl-7.5 text-sm text-muted-foreground">
            For tests that open a port. If Orchard runs on a Mac, the check can then reach every program that listens on that Mac,
            such as a database, and other computers can reach the check if it listens on all addresses. If Orchard runs on Linux,
            this changes nothing: a check reaches only servers that it starts itself.
          </p>
        )}
      </div>
      <Tried id={`tried-${check.id}`} project={project} base={base} command={command} called={called} trials={trials} />
      <Button variant="link" className="justify-self-start px-0 text-destructive" onClick={remove}><span>Remove {called}</span></Button>
    </>
  );
}

/** Tries exactly the command that is typed here, on the branch that is typed above, and shows how that one ended. */
function Tried({ id, project, base, command, called, trials }: { id: string; project: string; base: string; command: CheckCommand; called: ReactNode; trials: Trial[] | undefined }) {
  const change = useChange();
  const last = trials?.find((t) => runsAlike(t.check, command) && t.base === base);
  const busy = trials?.some((t) => t.state === "running");
  // What is typed goes along as it is. Only what ran last has to be the same as on screen.
  const shown = useShown(trials && { newest: trials[0]?.id }, { newest: () => undefined });
  const off = !command.name || !command.command.length ? "Give it a name and a command first."
    : hasEmptyWord(command) ? "No argument can be empty."
    : !base ? "Enter the branch first."
    : busy && "One command at a time.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <div role="status" id={id} tabIndex={-1} className="empty:hidden">
        {last && (
          <p>
            {last.state === "running" ? "Being tried" : "Tried"} on <code><Inert text={last.base} />{last.commit && ` ${short(last.commit)}`}</code>, {rights(last.check)}
            {last.state === "running" ? ". It ends after 30 minutes at the latest." : <>: <b>{triedWord[last.state]}</b></>}
          </p>
        )}
      </div>
      {last?.output && <Output key={last.id} text={last.output} state={last.state} />}
      {last?.state === "running"
        ? <StopTry key={last.id} project={project} trial={last} focus={id} />
        : (
          <Act change={change} shown={shown} off={off} onAct={({ newest }) =>
            void change.send<Trial[], TryCheck>(paths.project(project) + "/trials", { check: command, base, ...(newest !== undefined && { newest }) }, {
              say: `Trying ${command.name}`, shows: paths.read.trials(project), focus: id,
            })}><span>Try {called}</span></Act>
        )}
    </div>
  );
}

function StopTry({ project, trial, focus }: { project: string; trial: Trial; focus: string }) {
  const change = useChange();
  const shown = useShown({ trialId: trial.id }, { trialId: "what is being tried" });
  return (
    <Act change={change} shown={shown} onAct={({ trialId }) =>
      void change.send<Trial[], StopTrial>(paths.project(project) + "/trials/stop", { trialId }, { say: "Stopping it", shows: paths.read.trials(project), focus })}>
      <span>Stop trying <Inert text={trial.check.name} /></span>
    </Act>
  );
}
