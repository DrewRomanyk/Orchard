import { useMemo, useState, type ReactNode } from "react";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AcceptSetting, Account, OnlyByTap, Pack, Project, SeenSetting, SetAccepts, TakeBackAccepts, WhoAccepts, Workflow, WorkflowChange } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { readAcceptsPanel } from "../ui/flow.ts";
import { toSettings } from "../ui/groups.ts";
import { compare, condense } from "../ui/lines.ts";
import { Act, Missing, More, Place, Title, Wait, WaitPage, When } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useRead } from "../ui/use.ts";
import { accountName, list, needWord, packFrom, quoted, suggestionWords } from "../ui/words.ts";
import { acceptWords, acceptsOf, choiceFor, draftOf, fits, isForLead, placeWords, reviewed, standing, stateOf, suggestedOf, withChoice, type Choice as Chosen, type Draft } from "./acceptDraft.ts";
import { withCopies } from "./workflowDraft.ts";
import { Compared } from "./DesignView.tsx";

const QUIET = "text-sm text-muted-foreground";
const LINK = "text-primary";
const HEAD = "font-sans text-lg font-semibold tracking-normal";
const headingOf = (workflow: string) => `accepts/${workflow}`;
const TITLE = "Who accepts results";
const seenOf = (was: { number: number; endedAt: string | undefined }): SeenSetting => ({ number: was.number, ended: was.endedAt !== undefined });

/** The workflow that is open stands in the address, so that Back and a bookmark find it again. */
export function AcceptsPage({ id, params }: { id: string; params: URLSearchParams }) {
  const all = together({ projects: useRead(paths.read.projects), accepts: useRead(paths.read.accepts(id)), packs: useRead(paths.read.packs), copies: useRead(paths.read.workflowCopies), accounts: useRead(paths.read.accounts) });
  return (
    <WaitPage of={all} name="project">
      {({ projects, ...facts }) => {
        const project = projects.find((one) => one.id === id);
        return project ? <Accepts project={project} {...facts} packs={withCopies(facts.packs, facts.copies, id)} open={params.get("workflow") ?? undefined} /> : <Missing title="This project does not exist" />;
      }}
    </WaitPage>
  );
}

interface Facts {
  project: Project;
  accepts: WhoAccepts;
  accounts: Account[];
}

function Accepts({ project, accepts, packs, accounts, open }: Facts & { packs: Pack[]; open: string | undefined }) {
  const flows = packs.flatMap((pack) => pack.workflows.map((flow) => ({ flow, pack })));
  const { lead } = project;
  const set = standing(accepts.settings, lead);
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-2">
        <Title name={TITLE} className="font-sans text-xl font-bold tracking-normal">{TITLE}</Title>
        {accepts.onlyByTap && lead && <NoneByItself why={accepts.onlyByTap} project={project.id} accounts={accounts} on={lead.accountId} notice={lead.signInNotice} />}
        {!lead && <p className="note"><b>This project has no Lead, so you accept every result.</b> <a className={LINK} href={toSettings(project.id, "lead")}>Choose a Lead</a> first.</p>}
        <p>
          You accept the result of every step, unless you let the Lead of this project do it. The Lead first reads the change and what the checks said.
          Its yes lets the task go on as yours would. When there is a reason for doubt, the result comes to you.
        </p>
        <p className={QUIET}>
          When you approve a task you can also let the checks accept a step. That does not count for a workflow that you choose for here.
          To rule it out for the whole project, say that accepting <a className={LINK} href={toSettings(project.id, "person")}>always needs a person</a>.
        </p>
        {lead && !accepts.onlyByTap && <p className={QUIET}>The Lead works on <Inert text={accountName(accounts, lead.accountId)} />. <a className={LINK} href={toSettings(project.id, "lead")}>Change the Lead</a></p>}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border">
        {flows.map(({ flow, pack }) => (
          <Flow key={flow.id} {...{ project, accepts, accounts, flow, pack }} setting={accepts.settings.find((one) => one.workflow === flow.id)} isOpen={open === flow.id && lead !== undefined}
            open={(yes) => go(href(["projects", project.id, "accepts"], { workflow: yes ? flow.id : undefined }), { replace: true })} />
        ))}
        {set.filter((one) => one.since === "gone").map((one) => <Gone key={one.number} project={project} setting={one} />)}
      </div>
      {set.length > 1 && <TakeBackAll project={project} settings={set} />}
      <Always />
    </div>
  );
}

/** Why the Lead gets no result, whatever is chosen below. The Host says it by the rule that starts a Lead. */
function NoneByItself({ why, project, accounts: all, on, notice }: { why: OnlyByTap; project: string; accounts: Account[]; on: string; notice: string | undefined }) {
  const name = <Inert text={accountName(all, on)} />;
  const lead = <a className={LINK} href={toSettings(project, "lead")}>Change the Lead</a>;
  const accounts = <a className={LINK} href={href(["accounts"])}>Go to Agents and plans</a>;
  const isGone = all.find((one) => one.id === on)?.plugin !== undefined;
  // Nothing can be allowed there any more, so why it does not start now does not matter.
  const [says, then]: [ReactNode, ReactNode] = isGone ? [<>This Lead is on {name}, which ran through a plugin, and Orchard starts nothing there any more.</>, lead] : {
    plan: [<>This Lead is on a Claude plan, so Orchard never starts it by itself.</>, lead] as const,
    check_sign_in: [<>{notice} Check who is signed in before you let questions start the Lead again.</>, <a className={LINK} href={toSettings(project, "lead")}>Allow automatic starts again</a>] as const,
    lead_asks: [<>You did not allow that this Lead starts by itself.</>, lead] as const,
    account_asks: [<>You did not allow that work on {name} starts by itself, and the Lead is on it.</>, accounts] as const,
    no_budget: [<>You chose no budget for {name} yet, so the Lead on it does not start by itself.</>, accounts] as const,
    spent: [<>The budget of {name} is used up, so the Lead on it does not start by itself.</>, accounts] as const,
  }[why] as [ReactNode, ReactNode];
  return <p className="note"><b>{says} Every result comes to you, whatever you choose here.</b> {then}</p>;
}

/** The same for one workflow, beside its page. */
export function AcceptsPanel({ of }: { of: string }) {
  const at = readAcceptsPanel(of);
  return <>
    <PanelTitle name={TITLE}>{TITLE}</PanelTitle>
    {at ? <InPanel key={of} {...at} /> : <p className="p-4 text-muted-foreground">{NOTHING}</p>}
  </>;
}

const NOTHING = "This project or this workflow does not exist any more.";

function InPanel({ project: id, workflow }: { project: string; workflow: string }) {
  const all = together({ projects: useRead(paths.read.projects), accepts: useRead(paths.read.accepts(id)), packs: useRead(paths.read.packs), copies: useRead(paths.read.workflowCopies), accounts: useRead(paths.read.accounts) });
  // Closed first where the text has changed, because then the owner looks at that before they choose.
  const [chosen, choose] = useState<boolean>();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 py-4">
      <Wait of={all} what="who accepts">
        {({ projects, accepts, packs, copies, accounts }) => {
          const project = projects.find((one) => one.id === id);
          const pack = withCopies(packs, copies, id).find(({ workflows }) => workflows.some((one) => one.id === workflow));
          if (!project || !pack) return <p className="text-muted-foreground">{NOTHING}</p>;
          const { lead } = project;
          const setting = accepts.settings.find((one) => one.workflow === workflow);
          const isOpen = lead !== undefined && (chosen ?? stateOf(setting, lead) !== "changed");
          return <>
            <p>In <ProjectName of={project} />. You accept the result of every step, unless you let its Lead do it.</p>
            {accepts.onlyByTap && lead && <NoneByItself why={accepts.onlyByTap} project={id} accounts={accounts} on={lead.accountId} notice={lead.signInNotice} />}
            {!lead && <p className="note"><b>This project has no Lead, so you accept every result.</b> <a className={LINK} href={toSettings(id, "lead")}>Choose a Lead</a> first.</p>}
            <Flow {...{ project, accepts, accounts, pack, setting, isOpen }} flow={pack.workflows.find((one) => one.id === workflow)!} open={choose} />
            <Always />
          </>;
        }}
      </Wait>
    </div>
  );
}

type Write = ((name: string) => string) | undefined;
/** These sentences stand outside of any frame, so only quotes tell the names of a stranger from them. */
const writes = (pack: Pack): Write => (pack.from === "orchard" ? undefined : quoted);

function Flow({ project, accepts, accounts, flow, pack, setting, isOpen, open: set }: Facts & { flow: Workflow; pack: Pack; setting: AcceptSetting | undefined; isOpen: boolean; open: (yes: boolean) => void }) {
  const { lead } = project;
  const state = stateOf(setting, lead);
  const write = writes(pack);
  const id = headingOf(flow.id);
  const open = (yes: boolean) => {
    set(yes);
    focusOn(id);
  };
  const choose = <Button variant="outline" aria-describedby={id} onClick={() => open(true)}>{state === "changed" ? "Choose again" : "Change"}</Button>;
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-3 py-5">
      <div>
        <h2 id={id} tabIndex={-1} className={HEAD}><Inert text={flow.name} /></h2>
        <p className={QUIET}>{packFrom[pack.from]}{pack.from !== "orchard" && <> · <Inert text={pack.name} /></>}</p>
      </div>
      <Place id={id} />
      {state === "counts" ? !isOpen && (
        <div className="grid gap-1">
          <p><Inert text={acceptWords(setting!.phases, write)} /></p>
          <p className={QUIET}>You chose this <When at={setting!.at} />, for the Lead on <Inert text={accountName(accounts, setting!.leadAccountId!)} />.</p>
        </div>
      ) : state === "changed" ? <Changed {...{ flow, write }} set={setting!} />
        : <>
          {!isOpen && <p>{acceptWords([])}</p>}
          {state === "ended" && <Ended {...{ accounts, lead, isOpen, write }} set={setting!} />}
        </>}
      {isOpen ? <Editor {...{ project, accepts, accounts, flow, setting, write }} close={() => open(false)} /> : lead && (
        <div className="btns">
          {state === "changed" && fits(flow, setting!) && <Again {...{ project, lead, write }} set={setting!}>Allow the same for the new text</Again>}
          {choose}
          {state === "ended" && setting!.since === "same" && fits(flow, setting!) && (
            <Again {...{ project, lead, write }} set={setting!}>{setting!.leadAccountId === lead.accountId ? "Allow the same again" : `Allow the same for ${plain(accountName(accounts, lead.accountId))}`}</Again>
          )}
          {(state === "counts" || state === "changed") && <TakeBack project={project} setting={setting!}>{state === "counts" ? "Take it back" : "Accept everything myself"}</TakeBack>}
        </div>
      )}
    </section>
  );
}

/** The owner chose for another text of the workflow, so it does not count for new tasks. */
function Changed({ flow, set, write }: { flow: Workflow; set: AcceptSetting; write: Write }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p><b className="font-semibold">The workflow has changed since you chose, so you accept every result of new tasks.</b> A task from before keeps the old text, and there the Lead goes on as you chose. Once you choose for the new text, those tasks come to you too.</p>
      <Changes all={set.changes} />
      <p>Before: <Inert text={acceptWords(set.phases, write)} /></p>
      {!fits(flow, set) && <p>What you chose does not fit the new steps, so you cannot allow the same again.</p>}
    </div>
  );
}

/** It ended with a tap: the owner took it back, or gave the project another Lead. It never comes back by itself. */
function Ended({ accounts, lead, set, isOpen, write }: { write: Write; accounts: Account[]; lead: Project["lead"]; set: AcceptSetting; isOpen: boolean }) {
  const moved = lead !== undefined && set.leadAccountId !== lead.accountId;
  return <>
    <p className={QUIET}>
      {moved && "The Lead has another account now. "}
      Before{set.endedAt !== undefined && <> <When at={set.endedAt} /></>}, for the Lead on <Inert text={accountName(accounts, set.leadAccountId ?? "")} />: <Inert text={acceptWords(set.phases, write)} />
    </p>
    {isOpen && set.since === "changed" && <Changes all={set.changes} />}
  </>;
}

/** Gives the same as a new right. What it is for is the text that the shown changes lead to. */
function Again({ project, lead, set, write, children }: { write: Write; project: Project; lead: NonNullable<Project["lead"]>; set: AcceptSetting; children: string }) {
  const id = headingOf(set.workflow);
  const change = useChange(id);
  const shown = useShown({ fingerprint: set.fingerprint, was: { number: set.number, endedAt: set.endedAt }, lead: lead.accountId }, { fingerprint: "the workflow", was: "who accepts its results", lead: "the account of the Lead" });
  return (
    <Act look={set.endedAt === undefined ? "go" : "plain"} about={id} change={change} shown={shown} onAct={(was) => void change.send<WhoAccepts, SetAccepts>(`${paths.project(project.id)}/accepts`, {
      workflow: set.workflow, fingerprint: was.fingerprint!, phases: set.phases, was: seenOf(was.was), leadAccountId: was.lead,
    }, { say: `Saved. ${acceptWords(set.phases, write)}`, shows: paths.read.accepts(project.id), focus: id })}>{children}</Act>
  );
}

/** So many lines stand there at once. More of them unfold. */
const FEW = 12;

export function Changes({ all }: { all: WorkflowChange[] }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <h3 className="font-semibold">What changed</h3>
      {all.map((one) => <OneChange key={one.place.join("/")} change={one} />)}
    </div>
  );
}

function OneChange({ change }: { change: WorkflowChange }) {
  const { was, now } = change;
  const rows = useMemo(() => {
    const whole = (text: string, kind: "added" | "removed") => text.split("\n").map((line) => ({ kind: "line" as const, line: { kind, text: line } }));
    return was === undefined ? whole(now ?? "", "added") : now === undefined ? whole(was, "removed") : condense(compare(was, now), 1);
  }, [was, now]);
  const where = <Inert text={placeWords(change)} />;
  return rows.length > FEW ? <More title={where}>{() => <Compared rows={rows} />}</More>
    : <div className="grid grid-cols-[minmax(0,1fr)] gap-1"><p className={QUIET}>{where}</p><Compared rows={rows} /></div>;
}

function Gone({ project, setting }: { project: Project; setting: AcceptSetting }) {
  const id = headingOf(setting.workflow);
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-3 py-5">
      <h2 id={id} tabIndex={-1} className={HEAD}><Inert text={setting.workflow} /></h2>
      <Place id={id} />
      <p>No pack has this workflow any more. What you chose still counts for tasks from before: <Inert text={acceptWords(setting.phases, quoted)} /></p>
      <div className="btns"><TakeBack project={project} setting={setting}>Take it back</TakeBack></div>
    </section>
  );
}

const STAYS = "What the Lead accepted before stays, and you can reopen it.";

function TakeBack({ project, setting, children }: { project: Project; setting: AcceptSetting; children: string }) {
  const near = headingOf(setting.workflow);
  const change = useChange(near);
  const shown = useShown({ number: setting.number }, { number: "who accepts its results" });
  return (
    <Act about={near} change={change} shown={shown} onAct={({ number }) => void change.send<WhoAccepts, TakeBackAccepts>(`${paths.project(project.id)}/accepts/take-back`, { numbers: [number] }, {
      say: `Taken back. You accept every result of this workflow, unless a later yes of yours lets the checks accept a step. ${STAYS}`, shows: paths.read.accepts(project.id), focus: [near, "title"],
    })}>{children}</Act>
  );
}

function TakeBackAll({ project, settings }: { project: Project; settings: AcceptSetting[] }) {
  const change = useChange();
  const shown = useShown({ numbers: settings.map((one) => one.number) }, { numbers: "who accepts results in this project" });
  return (
    <div className="btns">
      <Act change={change} shown={shown} onAct={({ numbers }) => void change.send<WhoAccepts, TakeBackAccepts>(`${paths.project(project.id)}/accepts/take-back`, { numbers }, {
        say: `Taken back. You accept every result in this project, unless your yes to a task lets the checks accept a step. ${STAYS}`, shows: paths.read.accepts(project.id), focus: "title",
      })}>Take back everything in this project</Act>
    </div>
  );
}

/** What the owner chooses, and for which text, which setting and which Lead they began to. */
interface Kept {
  about: string;
  draft: Draft;
}

function Editor({ project, accepts, accounts, flow, setting, write: names, close }: Facts & { write: Write; flow: Workflow; setting: AcceptSetting | undefined; close: () => void }) {
  const { lead } = project;
  const set = setting && standing([setting], lead)[0];
  const key = `accepts ${project.id} ${flow.id}`;
  // Ending it keeps the number, and what was chosen before that, or for another Lead, is not a choice for now.
  const was = setting && { number: setting.number, endedAt: setting.endedAt };
  const about = JSON.stringify([flow.fingerprint, was, lead?.accountId]);
  const [kept, keep] = useDraft<Kept>(key);
  const draft = kept?.about === about ? kept.draft : set && fits(flow, set) ? draftOf(set.phases) : [];
  const write = (next: Draft) => keep({ about, draft: next });
  const change = useChange(headingOf(flow.id));
  const hasChecks = project.checks.length > 0;
  const shown = useShown({
    fingerprint: flow.fingerprint, was, lead: lead?.accountId, hasChecks, onlyByTap: accepts.onlyByTap,
  }, { fingerprint: "the workflow", was: "who accepts its results", lead: "the account of the Lead", hasChecks: "whether this project has checks", onlyByTap: "whether the Lead starts by itself" });
  const phases = acceptsOf(flow, draft, hasChecks);
  const any = phases.some(isForLead);
  const can = reviewed(flow.phases);
  const off = !any && !set ? "You accept every result already." : set && stateOf(set, lead) === "counts" && same(phases, set.phases) ? "Nothing is changed." : undefined;
  const account = lead && accountName(accounts, lead.accountId);
  return (
    <div className={cardVariants()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Who accepts the result of each step?</h3>
        {flow.phases.some((phase) => phase.accept) && <Button variant="outline" onClick={() => write(suggestedOf(flow))}>Fill in what the workflow suggests</Button>}
      </div>
      {flow.phases.some((phase) => phase.designs) && <p className={QUIET}>In <Inert text={list(flow.phases.filter((phase) => phase.designs).map(({ name }) => name))} /> an agent works out the design. Nobody accepts a result there: you approve the design, and the Lead never does.</p>}
      <ol className="grid list-none grid-cols-[minmax(0,1fr)] gap-5">
        {flow.phases.map((phase, i) => !phase.designs && (
          <li key={phase.name}>
            <PhaseChoice {...{ phase, hasChecks }} group={`${key} ${i}`} name={names ? names(phase.name) : phase.name} settings={toSettings(project.id, "work", "checks")} canReview={can[i]!}
              chosen={choiceFor(draft, phase.name)} choose={(next) => write(withChoice(draft, next))} />
          </li>
        ))}
      </ol>
      <div className="grid gap-1.5 border-t border-border pt-3">
        <p className="font-semibold"><Inert text={acceptWords(phases, names)} /></p>
        {any && account !== undefined && <>
          <p className={QUIET}>Only in this project, for exactly this text of the workflow, and for the Lead on <Inert text={account} />. It reads the change on that account. It counts from the next result on.</p>
          <p className={QUIET}>Such a result can start the Lead by itself, as a question can, and both count towards the same limit: 10 times without an action from you.</p>
          <p className={QUIET}>A text in a result can talk the Lead into a yes, and conditions only make that harder. <button type="button" className="link" onClick={() => { document.getElementById(ALWAYS)?.scrollIntoView(); focusOn(ALWAYS); }}>What still always comes to you</button></p>
        </>}
      </div>
      <div className="btns">
        <Act look="go" change={change} shown={shown} off={off} onAct={(was) => {
          const phases = acceptsOf(flow, draft, was.hasChecks);
          const then = { say: `Saved. ${acceptWords(phases, names)}`, shows: paths.read.accepts(project.id), sent: key, next: close };
          if (!phases.some(isForLead)) return void change.send<WhoAccepts, TakeBackAccepts>(`${paths.project(project.id)}/accepts/take-back`, { numbers: [was.was!.number] }, then);
          void change.send<WhoAccepts, SetAccepts>(`${paths.project(project.id)}/accepts`, {
            workflow: flow.id, fingerprint: was.fingerprint, phases, ...(was.lead !== undefined && { leadAccountId: was.lead }), ...(was.was && { was: seenOf(was.was) }),
          }, then);
        }}>{any || !set ? "Let the Lead accept this" : "Accept everything myself"}</Act>
        <Button variant="outline" onClick={() => { keep(undefined); close(); }}>Cancel</Button>
      </div>
    </div>
  );
}

function PhaseChoice({ phase, name, group, settings, canReview, hasChecks, chosen, choose }: {
  phase: Workflow["phases"][number]; name: string; group: string; settings: string; canReview: boolean; hasChecks: boolean; chosen: Chosen; choose: (next: Chosen) => void;
}) {
  const { lead, review, untried } = chosen;
  const nothingTried = untried && !hasChecks;
  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <legend className="pb-1">
        <b className="font-semibold"><Inert text={phase.name} /></b>
        {phase.readOnly && <span className={`${QUIET} font-normal`}> {phase.review ? "independent review, changes no files" : "reads only, changes no files"}</span>}
        {phase.optional && <span className={`${QUIET} font-normal`}>{phase.readOnly && ","} only if you switched it on for the task</span>}
      </legend>
      <p className={QUIET}><Inert text={phase.purpose} /></p>
      <Choices>
        <Choice group={group} checked={!lead} onChoose={() => choose({ ...chosen, lead: false })} title="You" />
        <Choice group={group} checked={lead} onChoose={() => choose({ ...chosen, lead: true, review: canReview, untried: false })} title="The Lead, and you when it is unsure">
          {hasChecks && "Only if every check passed."}
        </Choice>
      </Choices>
      {lead && !hasChecks && <>
        <p>This project has no checks, so nothing tries a result. {nothingTried ? "The Lead then goes by what it reads." : <>So every result of <Inert text={name} /> still comes to you.</>} <a className={LINK} href={settings}>Add a check</a></p>
        <Tick checked={untried} onTick={(yes) => choose({ ...chosen, untried: yes })}>The Lead may accept it although nothing was tried</Tick>
      </>}
      {lead && canReview && !nothingTried && <Tick checked={review} onTick={(yes) => choose({ ...chosen, review: yes })}>Only if {needWord.independent_review}</Tick>}
      {phase.accept && <p className={QUIET}>The workflow suggests: {suggestionWords(phase.accept)} That counts only if you choose it.{phase.accept.by === "lead" && " Here the Lead always leaves a doubt to you."}</p>}
    </fieldset>
  );
}

const ALWAYS = "always";

function Always() {
  return (
    <section aria-labelledby={ALWAYS} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id={ALWAYS} tabIndex={-1} className={HEAD}>What still always comes to you</h2>
      <h3 className="font-semibold">Never the Lead’s</h3>
      <ul className="grid list-disc gap-1 pl-5">
        <li>Every brief and every design. No task begins without your yes to it.</li>
        <li>Going on without a step, and reopening a result.</li>
        <li>Sending a pull request, merging and releasing. An accepted result is a branch here and nothing more.</li>
        <li>This page. No agent can change what it may accept.</li>
      </ul>
      <h3 className="font-semibold">A result, as soon as one of these is so</h3>
      <ul className="grid list-disc gap-1 pl-5">
        <li>It reviews a pull request. Whoever wrote that can steer what the reviewer says.</li>
        <li>A check failed or still runs.</li>
        <li>A review of it found something, or the worker names a gap.</li>
        <li>You made the independent review a condition, and it gave no clear word.</li>
        <li>The Lead answered a question of this step itself. It would accept its own reading.</li>
        <li>The brief says something under Money, Permissions, Personal data or Release.</li>
        <li>A heading of the brief cannot be read for certain: it holds a hidden character, a letter that is not a plain one, such as an umlaut, or marks that hide one of these words.</li>
        <li>The change touches a file that a check names in its command, or one that agents follow, such as AGENTS.md.</li>
        <li>The Lead cannot read all of the change, because it is too long or not a text. Or Orchard cannot tell what changed.</li>
        <li>You let the step start by itself. So a step has either a start by itself or a yes of the Lead, not both.</li>
        <li>The project is paused.</li>
        <li>The Lead is unsure, cannot run, or did not decide within 15 minutes.</li>
      </ul>
      <p className="text-muted-foreground">These are signs and no proof. A worker can leave out a gap or write a weak test. Where that must not happen, choose “You”.</p>
    </section>
  );
}
