import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Answer, AskLead as Ask, HelpRequest, Lead, Phase, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Doc, Inert, Prose, Said } from "../text/Text.tsx";
import { arrive, writesElsewhere } from "../ui/focus.ts";
import { Act, Field, More, OldWords, Place, Quote, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useWords } from "../ui/use.ts";
import { accountName, askedWord, count, requestWord } from "../ui/words.ts";
import { AgentWords } from "./AgentLine.tsx";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { accountsChanged, BRANCHES_CHANGED, branchesOf, chosenAccount, instructions, isHeld, NO_BRANCHES, notReady, pauseChanged, pauseFor, terms, undecided, whyFinal, worker, workerChanged } from "./facts.ts";
import { leadChanged } from "./LeadRun.tsx";
import { Limit } from "./Limit.tsx";
import { Unread } from "./OlderChecks.tsx";
import { Through } from "./Plugins.tsx";
import { CLEANS_UP, ranAs } from "../talk/Composer.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";

const NONE = -1;

/** Whether the owner decides on this question now, which needs the bar. While `correcting` that is one the Lead answered. */
export const decides = (r: HelpRequest, phase: Phase, task: Task, correcting: boolean): boolean =>
  task.design.publication?.number === r.publication && task.stage !== "dropped" &&
  (r.state === "open" ? r.with === "owner" : r.state === "answered" && r.answer?.kind === "interpretation" && correcting && !whyFinal(r, phase, task));

export function Question({ request: r, phase, view, focus = false, correcting, correct: setCorrecting }: {
  request: HelpRequest; phase: Phase; view: TaskView; focus?: boolean; correcting: boolean; correct: (yes: boolean) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focus) return;
    // It is drawn anew when somebody answers it in another window.
    if (writesElsewhere()) return;
    arrive(heading.current);
    heading.current?.closest("article")?.scrollIntoView({ block: "start" });
  }, [focus]);

  const current = view.task.design.publication?.number === r.publication;
  const byLead = r.answer?.kind === "interpretation";
  const final = r.state === "answered" && byLead ? whyFinal(r, phase, view.task) : undefined;
  const dropped = view.task.stage === "dropped";
  const canAnswer = decides(r, phase, view.task, correcting);
  const reworded = r.original !== undefined;
  const own = r.original ?? r;

  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-4" aria-labelledby={`q-${r.id}`}>
      {(!current || r.state !== "open") && (
        <p className="text-sm text-muted-foreground">
          {(r.state === "open" ? requestWord : askedWord)[r.kind]} <When at={r.askedAt} />, about design{" "}
          <button type="button" className="link" onClick={() => view.show("design", { rev: r.revision })}>r{r.revision}</button>{!current && ", an earlier approval"}
        </p>
      )}
      {r.original && (
        <p className="note">
          <b>The Lead reworded this question.</b> The worker’s own question and options are below. Read both{canAnswer && ", and choose which one you answer"}.
        </p>
      )}
      <Said plain={!reworded} lead={reworded ? canAnswer ? "asks" : "says" : undefined} by={reworded ? "The Lead asks" : "The worker asks"}>
        <h2 id={`q-${r.id}`} ref={heading} tabIndex={-1} className="text-title font-semibold"><Inert text={r.ask} /></h2>
        <p className="text-[.9375rem]/[1.6]"><Inert text={r.situation} /></p>
        {r.requestedScope && <p><b>Asks to be allowed:</b> <Quote text={r.requestedScope} /></p>}
      </Said>
      {r.leadNote && <p><b>The Lead says:</b> <Quote text={r.leadNote} /></p>}
      {r.ownerBecause && r.state === "open" && !dropped && <p className="text-muted-foreground"><b>Why it is with you:</b> <Inert text={r.ownerBecause} /></p>}
      {!canAnswer && <Reading asked={r} byLead={reworded} open={r.state === "open" && !dropped} />}
      {r.original && <Original own={r.original} open={r.state === "open" && !dropped} />}
      <Place id={`question ${r.id}`} />
      {canAnswer && <Form request={r} phase={phase} view={view} replaces={byLead} cancel={() => setCorrecting(false)} />}

      {r.state === "open" && dropped && <p className="note">Nobody had answered this before the task was dropped.</p>}
      {r.state === "open" && !dropped && !current && <p className="note">The design was approved again after this was asked, so it cannot be answered any more.</p>}
      {r.state === "open" && r.with === "lead" && !dropped && <WithLead request={r} />}
      {r.state === "closed" && <p className="note"><b>Closed without an answer.</b> <Inert text={r.closedBecause ?? ""} /></p>}
      {r.answer && <Answered request={r} />}
      {final ? <p className="text-muted-foreground"><Inert text={final} /></p>
        : byLead && !correcting && r.state === "answered" && <Button variant="outline" className="justify-self-start" onClick={() => setCorrecting(true)}>Correct this</Button>}
      <More title="What it tried">{() => (
        <>
          <p className="text-sm text-muted-foreground"><Inert text={accountName(view.accounts, r.account)} /> asked it <When at={r.askedAt} />, about design <button type="button" className="link" onClick={() => view.show("design", { rev: r.revision })}>r{r.revision}</button>.</p>
          <Said by="The worker’s goal"><Doc text={own.goal} top={5} /></Said>
          {own.attempts.length > 0 && <Said by="What the worker says it tried"><ul>{own.attempts.map((a, i) => <li key={i}><Prose text={a} /></li>)}</ul></Said>}
        </>
      )}</More>
    </article>
  );
}

type Asked = NonNullable<HelpRequest["original"]>;

/** What the worker wrote before the Lead put other words in its place. Never folded away. */
function Original({ own, open }: { own: Asked; open: boolean }) {
  return (
    <Said by="The worker asked it like this">
      <p><b><Inert text={own.ask} /></b></p>
      <p><Inert text={own.situation} /></p>
      <Reading asked={own} byLead={false} open={open} />
    </Said>
  );
}

const suggests = (byLead: boolean) => (byLead ? "The Lead suggests:" : "The worker suggests:");

function Reading({ asked, byLead, open }: { asked: Asked; byLead: boolean; open: boolean }) {
  return (
    <>
      {asked.options.length > 0 && (
        <ul className="w-full list-none divide-y divide-border rounded-md border border-border pl-0!">
          {asked.options.map((o) => (
            <li key={o.responseId} className="px-3 py-2"><b className="block font-semibold"><Inert text={o.label} /></b><span className="block text-sm text-muted-foreground"><Inert text={o.consequence} /></span></li>
          ))}
        </ul>
      )}
      {asked.recommendation && <p className="text-muted-foreground"><b>{suggests(byLead)}</b> <Quote text={asked.recommendation} /></p>}
      {open && <p className="text-muted-foreground"><b>If nobody answers:</b> <Quote text={asked.safeDefault} /></p>}
    </>
  );
}

/** What was answered, with what the chosen option said would follow. `none` says that none of the options was it. */
function Chosen({ answer: a, none = false }: { answer: NonNullable<HelpRequest["answer"]>; none?: boolean }) {
  return (
    <>
      <p>{none && a.responseId === undefined && <><b>None of the options.</b> </>}<Quote text={a.label} /></p>
      {a.consequence && <p className="text-muted-foreground"><b>What that means:</b> <Quote text={a.consequence} /></p>}
    </>
  );
}

function Answered({ request: r }: { request: HelpRequest }) {
  const a = r.answer!;
  const lead = a.kind === "interpretation";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 " id={`a-${r.id}`} tabIndex={-1}>
      <p>
        <b>{lead ? "The Lead answered" : `Your decision for r${r.revision}`}</b>{" "}
        <span className="text-muted-foreground"><When at={a.at} /></span>
      </p>
      {r.original && <p className="text-muted-foreground">{a.wording === 1 ? "This answers what the worker asked in its own words." : "This answers the Lead’s wording."}</p>}
      <Chosen answer={a} none={(a.wording === 1 ? (r.original ?? r) : r).options.length > 0} />
      {a.note && <Said by={lead ? "Its note" : "Your note"}><Doc text={a.note} top={5} /></Said>}
      {lead && <p className="text-muted-foreground"><b>Based on:</b> {a.basis ? <Quote text={a.basis} /> : "It did not say."}</p>}
      {lead && <p className="text-muted-foreground">This is the Lead’s reading of what you approved. You did not decide it.</p>}
      {r.corrected && (
        <p className="text-muted-foreground">
          <b>Replaced the Lead’s answer:</b> <s><Quote text={r.corrected.label} /></s>{r.corrected.note && <> <s><Quote text={r.corrected.note} /></s></>} <When at={r.corrected.at} />
        </p>
      )}
    </div>
  );
}

/** Everything of a question that an answer, or giving it to someone else, rests on. */
export const wording = (r: HelpRequest) => ({
  version: r.version, publication: r.publication, revision: r.revision, state: r.state, with: r.with,
  ask: r.ask, situation: r.situation, scope: r.requestedScope, note: r.leadNote, because: r.ownerBecause, suggestion: r.recommendation, otherwise: r.safeDefault,
  options: r.options, original: r.original, answer: r.answer?.at,
});
type Wording = ReturnType<typeof wording>;

/** The version goes up with every change, so say which one it was. */
export function questionChanged(was: Wording, now: Wording): string {
  const same = (...keys: (keyof Wording)[]) => keys.every((key) => JSON.stringify(was[key]) === JSON.stringify(now[key]));
  return !same("ask", "situation", "scope", "note", "because", "otherwise", "options", "original") ? "the words of the question"
    : !same("suggestion") ? "what is suggested"
    : !same("with", "state") ? "who the question is with"
    : "the question";
}

function WithLead({ request: r }: { request: HelpRequest }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 border-t border-border pt-3">
      <p><b>The Lead is looking at it.</b> It answers, or passes it to you.</p>
      <TakeOver request={r} focus={`q-${r.id}`} />
    </div>
  );
}

function TakeOver({ request: r, focus }: { request: HelpRequest; focus: string }) {
  const change = useChange(`question ${r.id}`);
  const shown = useShown({ question: wording(r) }, { question: questionChanged });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Task, { requestId: string; version: number }>(paths.request(r.id) + "/take", { version: was.question.version }, {
      say: "The question is yours now", shows: paths.read.task(r.taskId), focus,
    })}>Answer it myself</Act>
  );
}

const bare = (text: string) => text.trim().replace(/\.$/, "");

/** The one option that the recommendation begins with. Else its words stand below, and none is marked. */
function suggestedOf({ options, recommendation }: Asked): number {
  const says = recommendation?.trim().toLowerCase() ?? "";
  const all = options.flatMap(({ label }, i) => { const own = label.trim().toLowerCase(); return own && says.startsWith(own) && !/^[\p{L}\p{N}]/u.test(says.slice(own.length)) ? [i] : []; });
  return all.length === 1 ? all[0]! : NONE;
}

function Form({ request: r, phase, view, replaces, cancel }: {
  request: HelpRequest; phase: Phase; view: TaskView; replaces: boolean; cancel: () => void;
}) {
  // Each wording has its own draft, so that no choice moves from one to the other.
  const ownKey = `answer ${r.id} as asked`;
  const [ownDraft] = useDraft(ownKey);
  const [own, setOwn] = useState(ownDraft !== undefined);
  const asked = own && r.original ? r.original : r;
  const key = asked === r ? `answer ${r.id}` : ownKey;
  const [words, set, drop] = useWords(key, JSON.stringify([r.wordings, asked.ask, asked.situation, asked.options]));
  const change = useChange(`question ${r.id}`);
  const outdates = replaces ? undecided(phase) : undefined;
  const { run } = phase;
  const account = view.accounts?.find((a) => a.id === run?.accountId);
  const receives = worker(phase).working || !run;
  // Before the project is there, nobody knows whether a pause holds it or which branches it goes on from.
  const loaded = view.accounts !== undefined && view.project !== undefined;
  const next = goesOn(r.generation, phase, account, loaded);
  const shown = useShown({
    question: wording(r), receiver: worker(phase), outdates, plan: view.task.plan.version, newest: view.task.design.latest.number, without: phase.startsWithout?.says,
    run: run && { accountId: run.accountId, ...(run.asks && { asks: run.asks }) }, account: account && terms(account), pause: loaded ? { now: pauseFor(view.project, view.task) } : undefined, from: loaded ? branchesOf(view.project) : undefined,
  }, {
    question: questionChanged, receiver: workerChanged, outdates: "the result that waits for you", run: "the last worker",
    // One at work gets the answer, whatever it costs and waits for.
    plan: (_, now) => (receives ? undefined : now === undefined ? undefined : "what this task waits for"),
    newest: () => (next === "continues" ? "the newest revision of the design" : undefined),
    without: (_, now) => (receives || now === undefined ? undefined : "which merged code it may not get"),
    pause: (was, now) => (next !== "continues" || !was || !now ? undefined : pauseChanged(was.now, now.now)),
    from: (was, now) => (next === "continues" && was && now ? BRANCHES_CHANGED : undefined),
    account: (was, now) => (receives || !was || !now ? undefined : accountsChanged([was], [now])),
  });
  const free = asked.options.length === 0;
  const none = free || words.choice === NONE;
  const suggested = suggestedOf(asked);
  const lead = view.project?.lead;
  const passedUp = r.leadNote !== undefined || r.original !== undefined;
  // It can be the words of somebody else, so the Host keeps it from every Lead.
  const strangers = view.task.review?.whose === "others_copy";
  const canAskLead = r.state === "open" && lead !== undefined && !passedUp && !strangers;
  const off =
    !free && words.choice === undefined ? "Choose an answer first."
    : none && !words.text.trim() ? "Write your answer first."
    : undefined;
  const text = (label: string, rows: number) => (
    <Field label={label}>
      {(ids) => <Textarea {...ids} rows={rows} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
    </Field>
  );
  return (
    <>
      {r.original && (
        <fieldset>
          <legend className="font-semibold">Which one you answer</legend>
          <Choices>
            {([[false, "What the Lead made of it", r.ask], [true, "What the worker asked", r.original.ask]] as const).map(([which, name, ask]) => (
              <Choice key={name} group={`${r.id} wording`} checked={own === which} onChoose={() => setOwn(which)} title={name}><Quote text={ask} /></Choice>
            ))}
          </Choices>
        </fieldset>
      )}
      {!free && (
        <fieldset>
          <legend className={replaces ? "font-semibold" : "sr-only"}>{replaces ? "Your answer instead" : "Your answer"}</legend>
          <Choices cards>
            {asked.options.map((o, i) => (
              <Choice key={i} group={r.id} checked={words.choice === i} onChoose={() => set({ choice: i })} title={<><Inert text={o.label} />{i === suggested && <span className="ml-2 rounded-sm bg-accent px-1.75 py-0.5 text-sm text-primary">Suggested</span>}</>}><Inert text={o.consequence} /></Choice>
            ))}
            <Choice group={r.id} checked={words.choice === NONE} onChoose={() => set({ choice: NONE })} title="Something else" />
          </Choices>
        </fieldset>
      )}
      {asked.recommendation && !(suggested >= 0 && bare(asked.recommendation) === bare(asked.options[suggested]!.label)) && <p className="max-w-184 text-muted-foreground"><b>{suggests(r.original !== undefined && asked === r)}</b> <Quote text={asked.recommendation} /></p>}
      {!replaces && <p className="max-w-184 text-muted-foreground"><b>If you do nothing:</b> <Quote text={asked.safeDefault} /></p>}
      <OldWords words={words} set={set} />
      {/* It stays while the owner writes in it, also if other options took their choice away. */}
      {none ? text("Your answer in your own words", 2) : (words.choice !== undefined || words.old !== undefined || words.text !== "") && text("Add a note (optional)", 1)}
      {next === "loads" && view.projectUnread && <Unread />}
      <Decide next={<Follows view={view} />}>
        {replaces && <Button variant="outline" onClick={() => { drop(); cancel(); }}>Keep the Lead’s answer</Button>}
        {next === "loads" && <Act look="go" change={change} shown={shown} off={view.projectUnread ? NO_BRANCHES : "Off until its account has loaded."} onAct={() => undefined}>Answer and continue</Act>}
        <Act look={next === "loads" ? "plain" : "go"} second={next === "loads"} change={change} shown={shown} off={off} onAct={({ question: was, receiver, outdates, run, plan, newest, without, account, pause, from }) => {
          const note = words.text.trim();
          const wasAsked = own && was.original ? was.original : was;
          const option = none ? undefined : wasAsked.options[words.choice!];
          if (!none && !option) return;
          void change.send<Task, Answer>(paths.request(r.id) + "/answer", {
            version: was.version, publication: was.publication, ...(wasAsked === was ? {} : { wording: 1 }), ...(option ? { responseId: option.responseId } : {}), ...(note ? { note } : {}),
            ...receiver, ...(outdates ? { outdates: outdates.id } : {}),
            ...(next === "continues" && run && account && from && { continues: { ...run, ...chosenAccount(account), plan, newest, ...(without !== undefined && { without }), ...pause?.now, ...from } }),
          }, {
            say: (now) => {
              if (receiver.working) return "Answer sent to the worker.";
              return `Answer recorded. ${next === "continues" ? wentOn(now, phase) : ""}`.trim();
            }, shows: paths.read.task(view.task.id), sent: key, focus: `a-${r.id}`,
            ...(!view.beside && { next: () => go(href(["tasks", view.task.id], { phase: phase.id, question: r.id }), { replace: true }) }),
          });
        }}>{next === "continues" ? "Answer and continue" : "Answer"}</Act>
      </Decide>
      {outdates && <Outdates />}
      {receives && <p className="text-muted-foreground">The worker is at work and gets your answer.</p>}
      {next === "older" && !receives && <p className="text-muted-foreground">Another worker went on since this was asked. The next one gets your answer.</p>}
      {next === "asks" && <ContinueYourself phase={phase} account={account} when="when it asked" />}
      {next === "continues" && account && <GoesOnWith account={account} phase={phase} held={isHeld(view.task, view.project)} />}
      {canAskLead && <More title="Ask the Lead instead">{() => <AskLead request={r} view={view} lead={lead} />}</More>}
    </>
  );
}

/**
 * What follows an answer, or a result that is sent back. It `continues` only the run that this is from, for whomever that
 * worked. `older` is for another one, `asks` leaves the next start to the owner, and until everything `loads`, nobody knows
 * who would pay.
 */
export function goesOn(from: number, { run, status }: Phase, account: Account | undefined, loaded: boolean): "continues" | "loads" | "older" | "asks" {
  if (!run || status === "working" || run.generation !== from) return "older";
  if (!loaded) return "loads";
  if (!account) return "asks";
  // A tool that names nobody at the moment is asked again before the start. One that never does says so.
  const same = account.signedIn === undefined ? run.signedIn !== undefined || account.runsAs !== undefined : run.signedIn === account.signedIn;
  return same ? "continues" : "asks";
}

/** What became of the phase that the tap let go on. */
export function wentOn(now: Task, { id, name }: Phase): string {
  const goes = now.phaseDetails.find((p) => p.id === id)?.goesOn;
  return goes?.stuck ? `${name} waits: ${goes.stuck}` : goes && !goes.holds ? goes.says : `${name} goes on.`;
}

/** Why the next start is the owner's own. */
export const ContinueYourself = ({ phase, account, when }: { phase: Phase; account: Account | undefined; when: string }) => (
  <p className="text-muted-foreground">Then you continue <Inert text={phase.name} /> yourself, because {account ? <><Inert text={account.name} /> may work for somebody else now than {when}</> : "its account is not here any more"}.</p>
);

/** Who goes on after the tap, and what is in the way. */
export function GoesOnWith({ account, phase, held }: { account: Account; phase: Phase; held: boolean }) {
  const why = notReady(account);
  return (
    <>
      <p className="text-muted-foreground"><Inert text={phase.name} /> goes on{held && " once the project does"} with <AgentWords account={account} asks={phase.run?.asks} />.</p>
      <RunsAs account={account} />
      <Through account={account} who="worker" />
      {why !== undefined && <p className="note">It waits until this is solved: <Inert text={why} /></p>}
      {account.budget === "spent" && <p className="note"><Inert text={account.name} /> has used up what you allowed. It waits until you <a href={href(["accounts"])}>allow it more</a>.</p>}
      <Limit account={account} />
      <Kept account={account} />
      {phase.startsWithout && <p className="note"><Inert text={phase.startsWithout.says} /></p>}
    </>
  );
}

/** Said before the owner writes to a worker whose result they have not decided on. */
export function Outdates() {
  return <p className="note">This makes the result that waits for you outdated. The next worker handles your words first, and then proposes a result again.</p>;
}

function AskLead({ request: r, view, lead }: { request: HelpRequest; view: TaskView; lead: Lead }) {
  const change = useChange(`question ${r.id}`);
  const account = view.accounts?.find((a) => a.id === lead.accountId);
  const { run } = lead;
  const starts = lead.status !== "working";
  const shown = useShown(account && {
    question: wording(r), lead: terms(account), working: lead.status === "working", waiting: instructions(lead.waiting),
    run: ranAs(run), pause: pauseFor(view.project),
  }, {
    question: questionChanged,
    // If it is at work, asking starts nothing, so what a start costs changes nothing here. Another account is another reader.
    lead: (was, now) => (!starts && was.id === now.id ? undefined : leadChanged(was, now)),
    working: "whether the Lead is at work", waiting: "the other questions that the Lead gets",
    run: "the last run of the Lead",
    // One at work gets it, whatever is paused.
    pause: (was, now) => (starts ? pauseChanged(was, now) : undefined),
  });
  const off = starts && lead.isEnding ? CLEANS_UP : account && notReady(account);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
      <p className="text-muted-foreground">
        {starts
          ? <>Asking starts it with <Inert text={account?.name ?? lead.accountId} />.</>
          : "It is at work now and gets this question too. Nothing else starts."} {account && <>Who pays: <Inert text={account.pays} /></>}
      </p>
      {lead.waiting.length > 0 && (
        <>
          <p className="text-muted-foreground">It also has {count(lead.waiting.length, "other question")} that {lead.waiting.length === 1 ? "waits" : "wait"}:</p>
          <ul className="pl-4.5">{lead.waiting.map((m) => <li key={m.id}><Quote text={m.text} /></li>)}</ul>
        </>
      )}
      {starts && account && <Limit account={account} />}
      {starts && account && <Kept account={account} />}
      {starts && account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
      {starts && account && <Through account={account} who="Lead" />}
      <Act change={change} shown={shown} off={off} {...(starts && askingFirst(account))} onAct={(was) =>
        void change.send<Task, Ask>(paths.request(r.id) + "/ask-lead", {
          version: was.question.version, ...chosenAccount(was.lead), generation: was.run?.generation ?? 0,
          working: was.working, waiting: was.waiting.map((m) => m.id), ...was.pause,
        }, {
          say: "The Lead is looking at it", shows: paths.read.task(view.task.id), focus: `phase-${r.phaseId}`,
        })}>{starts && account?.limit ? <>Try anyway with <Inert text={account.name} /></> : "Ask the Lead"}</Act>
    </div>
  );
}
