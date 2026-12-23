import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeProject, CheckCommand, Project, SettingsShown, StopTrial, Trial, TryCheck } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Missing, Summary, Title, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { same, useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useRead } from "../ui/use.ts";
import { checkWord, joinCommand, short, splitCommand } from "../ui/words.ts";

/** A check as the owner types it. */
interface Typed { name: string; line: string; loopback: boolean }
/** What the owner is writing, and the settings it was written for. */
interface Draft { was: SettingsShown; name: string; base: string; checks: Typed[] }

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
const typedOf = (saved: SettingsShown): Draft => ({
  was: saved, name: saved.name, base: saved.base,
  checks: saved.checks.map((c) => ({ name: c.name, line: joinCommand(c.command), loopback: c.loopback ?? false })),
});
const commandOf = ({ name, line, loopback }: Typed): CheckCommand => ({ name: name.trim(), command: splitCommand(line), ...(loopback && { loopback }) });
/** The same command in the same surroundings, whatever it is called. */
const runsAlike = (a: CheckCommand, b: CheckCommand) => same(a.command, b.command) && Boolean(a.loopback) === Boolean(b.loopback);
const alike = (a: CheckCommand[], b: CheckCommand[]) => a.length === b.length && a.every((c, i) => c.name === b[i]!.name && runsAlike(c, b[i]!));
const agree = (a: SettingsShown, b: SettingsShown) => a.name === b.name && a.base === b.base && alike(a.checks, b.checks);

const PART = "grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-4";

function Form({ project }: { project: Project }) {
  const key = `settings ${project.id}`;
  const saved = shownOf(project);
  const [draft, set] = useDraft<Draft>(key);
  const now = draft ?? typedOf(saved);
  const edit = (next: Partial<Draft>) => set({ ...now, ...next });
  const change = useChange();
  const shown = useNothingShown();
  const trials = useRead(paths.read.trials(project.id)).value;
  const wanted: SettingsShown = {
    name: now.name.trim(), base: now.base.trim(), checks: now.checks.filter((c) => c.name.trim() || c.line.trim()).map(commandOf),
  };
  const names = wanted.checks.map((c) => c.name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  // What was written stays as it is. Only the owner can say whether it still fits.
  const outdated = !agree(now.was, saved);
  const newChecks = !alike(wanted.checks, saved.checks);
  const off = outdated ? "First decide what counts, above."
    : agree(wanted, saved) ? "Nothing is changed."
    : !wanted.name ? "Give the project a name."
    : !wanted.base ? "Enter the branch new work starts from."
    : wanted.checks.some((c) => !c.name || !c.command.length) ? "Every check needs a name and a command."
    : twice !== undefined ? "Every check needs a name of its own."
    : undefined;
  const running = trials?.find((t) => t.state === "running");
  const elsewhere = running && !now.checks.some((c) => runsAlike(commandOf(c), running.check) && now.base.trim() === running.base) ? running : undefined;
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={href(["projects", project.id])}><Inert text={project.name} /></a></p>
        <Title name={`Settings of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">Settings of <Inert text={project.name} /></Title>
      </div>
      {outdated && <Newer saved={saved} keep={() => { set({ ...now, was: saved }); focusOn("save"); }} drop={() => { set(undefined); focusOn("save"); }} />}
      <Field label="Name">
        {(ids) => <input {...ids} value={now.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />}
      </Field>
      <Field label="Branch new work starts from">
        {(ids) => <input {...ids} value={now.base} spellCheck={false} autoComplete="off" onChange={(e) => edit({ base: e.target.value })} />}
      </Field>
      <section aria-labelledby="checks" className={PART}>
        <h2 id="checks" tabIndex={-1} className="text-lg font-semibold">Checks</h2>
        <p className="text-muted-foreground">
          Orchard runs these on every saved commit, one after the other. Each one is a single program with its arguments.
          For shell signs such as && and |, write <code>sh -c '…'</code>.
        </p>
        <details>
          <Summary>If a check wants to download something</Summary>
          <p className="pb-1 pl-5.5">
            Checks have no network. Put its downloads into the folder <code>prepared/<Inert text={project.id} /></code> of
            Orchard’s data folder once, and again when the project’s lock file changes. How to do that for each tool
            is in <code>docs/prepare-downloads.md</code>.
          </p>
        </details>
        {elsewhere && (
          <div className="grid justify-items-start gap-1.5">
            <p>This is being tried on <code><Inert text={elsewhere.base} /></code>: <code><Inert text={joinCommand(elsewhere.check.command)} /></code></p>
            <StopTry key={elsewhere.id} project={project.id} trial={elsewhere} focus="checks" />
          </div>
        )}
        {project.olderChecks && (
          <div>
            <p>{project.olderChecks.length === 1 ? "This task keeps" : "These tasks keep"} older checks, from the first approval. You can take these for each of them there:</p>
            <ul className="pl-4.5">
              {project.olderChecks.map((o) => <li key={o.taskId}><a className="text-primary" href={href(["tasks", o.taskId], { show: "checks" })}><Inert text={o.title} /></a></li>)}
            </ul>
          </div>
        )}
        {now.checks.length === 0 && <p>None. Results will have no checks to back them up.</p>}
        <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3">
          {now.checks.map((check, i) => (
            <li key={i} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-md border border-border p-3.5">
              <CheckFields n={i + 1} check={check} project={project.id} base={now.base.trim()} trials={trials}
                edit={(next) => edit({ checks: now.checks.map((c, at) => (at === i ? { ...c, ...next } : c)) })}
                remove={() => { edit({ checks: now.checks.filter((_, at) => at !== i) }); focusOn("checks"); }} />
            </li>
          ))}
        </ul>
        <Button variant="outline" className="justify-self-start" onClick={() => {
          edit({ checks: [...now.checks, { name: "", line: "", loopback: false }] });
          focusOn(`check-${now.checks.length + 1}`);
        }}>Add a check</Button>
      </section>
      <section aria-labelledby="save" className={PART}>
        <h2 id="save" tabIndex={-1} className="text-lg font-semibold">Save</h2>
        {newChecks && (
          <p>The new checks count for every task whose design you approve for the first time from now on. A task that you approved before keeps the checks it has.</p>
        )}
        <Act look="go" change={change} shown={shown} off={off} onAct={() =>
          void change.send<Project, ChangeProject>(paths.project(project.id) + "/settings", { ...wanted, was: now.was }, {
            say: "Settings saved", sent: key, focus: "save",
          })}>Save the settings</Act>
        {draft && !outdated && !agree(wanted, saved) && (
          <Button variant="link" className="justify-self-start px-0" onClick={() => { set(undefined); focusOn("save"); }}>Drop my changes</Button>
        )}
      </section>
    </div>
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

function CheckFields({ n, check, project, base, trials, edit, remove }: {
  n: number; check: Typed; project: string; base: string; trials: Trial[] | undefined; edit: (next: Partial<Typed>) => void; remove: () => void;
}) {
  const command = commandOf(check);
  const called: ReactNode = check.name.trim() ? <Inert text={check.name.trim()} /> : `check ${n}`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="field">
          <label htmlFor={`check-${n}`}>Name of check {n}</label>
          <input id={`check-${n}`} value={check.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
        </div>
        <Field label={`Command of check ${n}`}>
          {(ids) => <input {...ids} value={check.line} spellCheck={false} autoComplete="off" onChange={(e) => edit({ line: e.target.value })} />}
        </Field>
      </div>
      {command.command.length > 1 && (
        <p className="text-sm text-muted-foreground">Runs {command.command.map((word, i) => <span key={i}><code><Inert text={word || "(empty)"} /></code> </span>)}</p>
      )}
      <div>
        <Tick checked={check.loopback} onTick={(loopback) => edit({ loopback })}>May use this computer’s own network</Tick>
        {check.loopback && (
          <p className="pl-7.5 text-sm text-muted-foreground">
            For tests that open a port. It can then reach every program that listens on this computer, such as a database. On a Mac,
            other computers can reach the check too if it listens on all addresses.
          </p>
        )}
      </div>
      <Tried n={n} project={project} base={base} command={command} called={called} trials={trials} />
      <Button variant="link" className="justify-self-start px-0 text-destructive" onClick={remove}><span>Remove {called}</span></Button>
    </>
  );
}

/** Tries exactly the command that is typed here, on the branch that is typed above, and shows how that one ended. */
function Tried({ n, project, base, command, called, trials }: { n: number; project: string; base: string; command: CheckCommand; called: ReactNode; trials: Trial[] | undefined }) {
  const change = useChange();
  const last = trials?.find((t) => runsAlike(t.check, command) && t.base === base);
  const busy = trials?.some((t) => t.state === "running");
  // What is typed goes along as it is. Only what ran last has to be the same as on screen.
  const shown = useShown(trials && { newest: trials[0]?.id }, { newest: () => undefined });
  const off = !command.name || !command.command.length ? "Give it a name and a command first."
    : !base ? "Enter the branch first."
    : busy && "One command at a time.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <div role="status" id={`tried-${n}`} tabIndex={-1} className="empty:hidden">
        {last && (
          <p>
            {last.state === "running" ? "Running" : <b className={last.state === "pass" ? "text-done" : last.state === "fail" ? "text-destructive" : ""}>{checkWord[last.state]}</b>} on{" "}
            <code><Inert text={last.base} />{last.commit && ` ${short(last.commit)}`}</code>
          </p>
        )}
      </div>
      {last?.output && (
        <details className="w-full" open={last.state !== "pass"}>
          <Summary>Output</Summary>
          <pre><Inert text={last.output} /></pre>
        </details>
      )}
      {last?.state === "running"
        ? <StopTry key={last.id} project={project} trial={last} focus={`tried-${n}`} />
        : (
          <Act change={change} shown={shown} off={off} onAct={({ newest }) =>
            void change.send<Trial[], TryCheck>(paths.project(project) + "/trials", { check: command, base, ...(newest !== undefined && { newest }) }, {
              say: `Trying ${command.name}`, shows: paths.read.trials(project), focus: `tried-${n}`,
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
