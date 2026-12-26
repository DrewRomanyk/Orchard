import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeProject, CheckCommand, Project, Check, SettingsShown, StopTrial, Trial, TryCheck } from "../api/types.ts";
import { cn } from "cn";
import { Button, buttonVariants } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Close } from "../components/icons.tsx";
import { Fold, Group, Setting } from "../components/setting.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Act, CommandWords, Facts, Field, Missing, More, Output, Summary, Title, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHandsOver, useHost, useRead } from "../ui/use.ts";
import { joinCommand, list, short } from "../ui/words.ts";
import { Downloads } from "./Downloads.tsx";
import { FeedbackArea } from "./Feedback.tsx";
import { HowToTryPart } from "./HowToTry.tsx";
import { LeadArea } from "./Lead.tsx";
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

const SAVE = "save";
/** Once there is nothing to save any more. */
const AFTER_SAVING = [SAVE, "main"] as const;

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
    : !wanted.name ? "Give the project a name."
    : !wanted.base ? "Enter the branch new work starts from."
    : wanted.checks.some((c) => !c.name || !c.command.length) ? "Every check needs a name and a command. To take one away, remove it."
    : wanted.checks.some(hasEmptyWord) ? "No argument of a check can be empty."
    : twice !== undefined ? "Every check needs a name of its own."
    : undefined;
  const running = trials?.find((t) => t.state === "running");
  const nothing = !outdated && agree(wanted, saved);
  const elsewhere = running && !now.checks.some((c) => runsAlike(commandOf(c), running.check) && now.base.trim() === running.base) ? running : undefined;
  return (
    <div className="min-h-[calc(100dvh-var(--bar))] bg-background px-4 pt-5 pb-16 font-sans text-base sm:px-8 sm:pt-8">
      <div className="mx-auto grid max-w-216 grid-cols-[minmax(0,1fr)] content-start gap-9">
        <Title name={`Settings of ${project.name}`} className="sr-only">Settings of <Inert text={project.name} /></Title>
        {outdated && <Newer saved={saved} keep={() => { set(broughtTo(now, saved)); focusOn(AFTER_SAVING); }} drop={() => { set(undefined); focusOn("main"); }} />}
        <Group id="workflow" name="Workflow">
          <Setting id="accepts" name="Who accepts results" says="You, or the Lead where you let it"
            end={<a className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground no-underline touch:min-h-touch")} href={href(["projects", project.id, "accepts"])} aria-label="Change who accepts results">Change</a>} />
        </Group>
        <Group id="checks" name="Checks" says="Orchard runs these on every saved commit, one after the other.">
          {project.unseenChecks && <p className="py-3">Nobody has seen yet whether <Inert text={project.unseenChecks.length > 3 ? `${project.unseenChecks.length} checks` : list(project.unseenChecks)} /> can pass here. They run in a closed room without the internet, so try {project.unseenChecks.length === 1 ? "it" : "them"} before a worker’s result needs {project.unseenChecks.length === 1 ? "it" : "them"}.</p>}
          {elsewhere && (
            <div className="grid justify-items-start gap-1.5 py-3">
              <p>This is being tried on <code><Inert text={elsewhere.base} /></code>, {rights(elsewhere.check)}: <code><Inert text={joinCommand(elsewhere.check.command)} /></code></p>
              <StopTry key={elsewhere.id} project={project.id} trial={elsewhere} focus="checks" />
            </div>
          )}
          {now.checks.length === 0 ? <p className="py-3">None. Results will have no checks to back them up.</p> : (
            <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border">
              {now.checks.map((check, i) => (
                <li key={check.id}>
                  <CheckRow n={i + 1} check={check} project={project.id} base={now.base.trim()} trials={trials}
                    written={!saved.checks.some((one) => alike([one], [commandOf(check)]))}
                    edit={(next) => edit({ checks: now.checks.map((c) => (c.id === check.id ? { ...c, ...next } : c)) })}
                    remove={() => { edit({ checks: now.checks.filter((c) => c.id !== check.id) }); focusOn("checks"); }} />
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1 py-3">
            <Button variant="outline" size="sm" className="mb-1 justify-self-start touch:min-h-touch" onClick={() => {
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
            <Downloads project={project} />
            {project.olderChecks && (
              <details>
                <Summary>{project.olderChecks.length === 1 ? "One task keeps" : `${project.olderChecks.length} tasks keep`} older checks</Summary>
                <p className="pl-5.5">A task has the checks from its first approval. To take the project’s present ones for a task, open it.</p>
                <ul className="pt-1 pb-1 pl-10">
                  {project.olderChecks.map((o) => <li key={o.taskId}><a className="text-primary" href={href(["tasks", o.taskId], { show: "checks" })}><Inert text={o.title} /></a></li>)}
                </ul>
              </details>
            )}
          </div>
        </Group>
        <Group id="agents" name="Agents">
          <LeadArea project={project} />
          <OwnTools />
          <FeedbackArea project={project.id} />
        </Group>
        <Group id="repository" name="Repository">
          <Setting id="folder" name="Folder" says={<><Inert text={project.repo} />{!isInside(project) && <>, which belongs to the repository <Inert text={project.git} /></>}</>} />
          <Typed name="Work starts from" label="Branch new work starts from" says="What has not begun by then starts from the new branch." value={now.base} onChange={(base) => edit({ base })} />
          <UpstreamPart project={project} />
          <HowToTryPart project={project} />
        </Group>
        <Group id="project" name="Project">
          <Typed name="Name" label="Name" value={now.name} onChange={(name) => edit({ name })} />
        </Group>
      </div>
      {!nothing && (
        <SaveBar>
            {newChecks && <p className="flex-[1_1_16rem] text-sm text-muted-foreground">The new checks count for every task whose design you approve for the first time from now on.</p>}
            {!outdated && <Button variant="ghost" onClick={() => { set(undefined); focusOn("main"); }}>Drop my changes</Button>}
            <Act look="go" change={change} shown={shown} off={off} onAct={() => {
              edit({ sent: { settings: wanted, checks: now.checks } });
              void change.send<Project, ChangeProject>(paths.project(project.id) + "/settings", { ...wanted, was: now.was }, {
                say: "Settings saved", sent: key, focus: AFTER_SAVING,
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
        </SaveBar>
      )}
    </div>
  );
}

/** There only while something is not saved. */
function SaveBar({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, "main");
  return (
    <div ref={box} id={SAVE} role="group" aria-label="Save" tabIndex={-1} className="sticky bottom-0 z-2 mt-9 border-t border-border bg-background py-3">
      <div className="mx-auto flex max-w-216 flex-wrap items-center justify-end gap-x-4 gap-y-2">{children}</div>
    </div>
  );
}

const isInside = ({ repo, git }: Project) => git === repo || git.startsWith(`${repo}/`);

/** A setting that is one line of words. */
function Typed({ name, label, says, value, onChange }: { name: string; label: string; says?: string; value: string; onChange: (next: string) => void }) {
  const id = useId();
  return <Setting id={id} name={name} says={says} end={<input aria-label={label} className="min-h-9! w-full! py-1.5! sm:w-72!" value={value} spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)} />} />;
}

/** A choice comes once the Host can let them in (issue 4). Until then this says what its runner does, as in crates/runner/README.md. */
const OwnTools = () => (
  <Setting id="own" name="Your own tools" says="Agents get Orchard’s tools and skills, not the skills and MCP servers you use in the terminal.">
    <More title="What each still takes from you">{() => (
      <Facts rows={[
        ["Claude Code", "Only settings that an organization manages. It does not load your own CLAUDE.md."],
        ["Codex", "Your own AGENTS.md."],
        ["Antigravity", "Your own rules and skills. It cannot leave out plugins, hooks, settings that allow actions, or MCP servers, not even disabled ones, so Orchard does not start it while you have any there."],
      ]} />
    )}</More>
  </Setting>
);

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

function CheckRow({ n, check, project, base, trials, written, edit, remove }: {
  n: number; check: Typed; project: string; base: string; trials: Trial[] | undefined; written: boolean; edit: (next: Partial<Typed>) => void; remove: () => void;
}) {
  const command = commandOf(check);
  const name = plain(check.name.trim()) || `check ${n}`;
  const called: ReactNode = check.name.trim() ? <Inert text={check.name.trim()} /> : `check ${n}`;
  return (
    <Fold id={`row-${check.id}`} name={check.name.trim() ? called : "New check"} says={check.line.trim() && <><code><Inert text={check.line} /></code>{check.loopback && ", with this computer’s own network"}</>} called={name} written={written}
      also={<Button variant="ghost" size="icon" aria-label={`Remove ${name}`} title="Remove" onClick={remove}><Close /></Button>}>
      {() => (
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
          {command.command.length > 0 ? <CommandWords command={command.command} /> : <p className="text-sm text-muted-foreground">One program with its arguments. For shell signs such as && and |, write <code>sh -c '…'</code>.</p>}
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
        </>
      )}
    </Fold>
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
