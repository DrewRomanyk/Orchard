import { useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Check, Finding, Phase, PhaseResult, Project, ResultDecision, Reviewed, SeenCheck, TakeResult, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Doc, Inert, OneName, Prose, Said } from "../text/Text.tsx";
import { Act, Field, OldWords, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { same, useConfirmed, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useWords } from "../ui/use.ts";
import { accountName, checkWord, count, list, modelWord, short, steeredSays, toolWord, weightWord } from "../ui/words.ts";
import { Delivery } from "./Delivery.tsx";
import { approved, designChanged, isHeld, olderOf, steeredChanged } from "./facts.ts";
import { begins, Next, nextOf } from "./Next.tsx";
import { commandsOf, Unread } from "./OlderChecks.tsx";
import type { TaskView } from "./Task.tsx";
import { Proof } from "./Proof.tsx";
import { TestIt } from "./TestIt.tsx";
import { useTryIt } from "./TryIt.tsx";

/**
 * Every check that counts for this task, on one exact commit. One without a result there counts as not run.
 * The project can have other ones by now, so its own list says nothing about a task.
 */
export const checksFor = (commit: string, phase: Phase): Check[] =>
  phase.checks.map((c) => (c.commit === commit ? c : { name: c.name, state: "waiting", commit, attempt: 0 }));

/** How a check ended. One that ran more than once on this commit says so. */
export const ended = ({ state, attempt }: Pick<Check, "state" | "attempt">) => checkWord[state] + (attempt > 1 ? `, run ${attempt}` : "");

const LOOKS: Partial<Record<Check["state"], string>> = { pass: "text-done", fail: "text-destructive", running: "text-working" };

/** A check and how it ended. The word says it, and the color only helps. */
export function CheckLine({ check }: { check: Check }) {
  return (
    <p className="flex justify-between gap-3">
      <span className="min-w-0"><Inert text={check.name} /></span>{" "}
      <b className={`shrink-0 font-semibold ${LOOKS[check.state] ?? "text-muted-foreground"}`}>{ended(check)}</b>
    </p>
  );
}

/** What the waiting checks of a phase wait for, if that runs elsewhere. The task of a check that runs here says so itself. */
export function WaitsFor({ phase, commit, project }: { phase: Phase; commit: string; project: Project | undefined }) {
  const now = project?.runningCheck;
  const wait = phase.checks.some((c) => c.state === "waiting" && c.commit === commit);
  if (!now || !wait || phase.checks.some((c) => c.startedAt)) return null;
  return (
    <p>
      A project runs one check at a time. These wait for “<Inert text={now.name} />”, which started at <When at={now.startedAt} /> for{" "}
      {now.taskId === phase.taskId ? "another phase of this task" : <a className="text-primary" href={href(["tasks", now.taskId], { show: "checks" })}><Inert text={now.title} /></a>}.
    </p>
  );
}

function doubt(checks: Check[]): string | undefined {
  const named = (states: Check["state"][]) => checks.filter((c) => states.includes(c.state)).map((c) => c.name);
  const parts = [
    [named(["fail"]), "failed"],
    [named(["running"]), "still running"],
    [named(["waiting", "cancelled", "skipped", "unknown"]), "without a result"],
  ] as const;
  const said = parts.filter(([names]) => names.length).map(([names, word]) => `${list(names)} ${word}`);
  return said.length ? list(said) : undefined;
}

export function Result({ result, phase, view }: { result: PhaseResult; phase: Phase; view: TaskView }) {
  const { task } = view;
  const checks = checksFor(result.commit, phase);
  const current = task.design.publication?.number === result.publication;
  const overtaken = ["working", "stopped", "continue", "left_out"].includes(phase.status);
  const claims = phase.evidence.length;
  const old = phase.evidence.filter((e) => !e.current).length;
  const open = !result.decision;
  const [testing, setTesting] = useState(false);
  const waits = open && current && !overtaken && task.stage !== "dropped";
  const withLead = waits && result.offer?.with === "lead";
  const found = result.findings ?? [];
  const heavy = found.some((one) => one.weight !== "small");
  const tryIt = useTryIt({ result, phase, view, waits });
  return (
    <article className={cardVariants({ tone: open && current && !overtaken && !withLead && !isHeld(task, view.project) ? "needs" : "calm" })} aria-labelledby={`r-${phase.id}`}>
      <div className="grid gap-0.5">
        <h4 id={`r-${phase.id}`} tabIndex={-1} className="text-lg font-semibold">Result of <Inert text={phase.name} /></h4>
        <p className="flex flex-wrap gap-x-3.5 text-sm text-muted-foreground">
          <span>Commit <code>{short(result.commit)}</code></span>
          <span>For design r{result.revision}{current ? "" : ", an earlier approval"}</span>
          <When at={result.at} />
          {!overtaken && phase.run && modelWord(phase.run) && <span><Inert text={modelWord(phase.run)!} /></span>}
        </p>
      </div>
      {result.review && <Review review={result.review} phase={phase} accounts={view.accounts} />}
      {result.steered && (
        <p className={result.steered.word === "yes" ? "" : "text-sm text-muted-foreground"}>
          <Inert text={steeredSays(result.steered)} />
          {result.steered.word === "yes" && <>{" "}<Button variant="link" className="h-auto px-0" onClick={() => view.show("log")}>See the log</Button></>}
        </p>
      )}
      <Said by="The worker’s summary"><Doc text={result.summary} top={5} /></Said>
      <Proof evidence={phase.evidence.filter((one) => one.commit === result.commit && (one.current || result.decision))} tryIt={tryIt?.button} />
      {tryIt?.dialog}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <p className="font-semibold">Checks Orchard ran on this commit</p>
        {checks.length ? (
          <ul className="list-none divide-y divide-border border-y border-border">
            {checks.map((c) => <li key={c.name} className="py-1.75"><CheckLine check={c} /></li>)}
          </ul>
        ) : <p className="text-muted-foreground">This task has no checks, so nothing but the worker’s word supports this result.</p>}
        {task.stage !== "dropped" && <WaitsFor phase={phase} commit={result.commit} project={view.project} />}
        {open && view.projectUnread && <Unread />}
        {open && olderOf(task, view.project) && (
          <p><b>The project has other checks now.</b> This task keeps those from its first approval. <Button variant="link" className="h-auto px-0" onClick={() => view.show("checks")}>Compare them</Button></p>
        )}
      </div>
      {/* Right below the checks, because a green one says nothing about these. */}
      {found.length > 0 && <div className={waits && heavy ? "note" : ""}><Findings found={found} /></div>}
      {result.gaps.length ? (
        <div className={waits ? "note grid grid-cols-[minmax(0,1fr)] gap-2" : ""}>
          {waits && !result.review && <p><b>The worker did not show everything.</b> A check above may cover this, or nothing does.</p>}
          <Said by={found.length ? "What the review could not check" : result.review ? "What the review found or could not check" : "Gaps the worker names"}><ul>{result.gaps.map((gap, i) => <li key={i}><Prose text={gap} /></li>)}</ul></Said>
          {waits && result.testIt && (
            <p><Button variant="link" className="h-auto px-0" onClick={() => { setTesting(true); focusOn(`test-${phase.id}`); }}>See how to test it yourself</Button></p>
          )}
        </div>
      ) : <p className="text-muted-foreground">{found.length ? "The review names nothing that it could not check." : "The worker names no gaps."}</p>}
      <p className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => view.show("changes", { of: result.commit })}>See changed files</Button>
        <Button variant="outline" onClick={() => view.show("checks")}>
          Check output and {count(claims, "claim")}{old ? `, ${old} outdated` : ""}
        </Button>
      </p>
      {result.decision ? <Decided result={result} phase={phase} view={view} />
        : task.stage === "dropped" ? <p className="note">You had not decided about this before the task was dropped.</p>
        : phase.status === "left_out" ? <p className="note"><b>Outdated.</b> You went on without this phase, so nobody decides about this any more.</p>
        : current && overtaken ? <p className="note"><b>Outdated.</b> The next worker first handles what you wrote after this was made. Then it proposes a result again.</p>
        : withLead ? <WithLead result={result} phase={phase} task={task} />
        : current ? <Decide result={result} phase={phase} view={view} checks={checks} />
        : <p className="note"><b>Outdated.</b> The design was approved again after this was made, so it cannot be accepted. Continue the work, and the next worker brings it up to date.</p>}
      {waits && result.testIt && <TestIt result={result} how={result.testIt} phase={phase} open={testing} onOpen={setTesting} />}
    </article>
  );
}

/** The Host sorts them and has looked at each place. What stands there is the reviewer's word. */
function Findings({ found }: { found: Finding[] }) {
  const id = useId();
  const weights = [...new Set(found.map((one) => one.weight))];
  return (
    <Said by="What the review found">
      {weights.map((weight) => (
        <div key={weight} className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <p id={`${id}-${weight}`} className="font-semibold">{weightWord[weight]}</p>
          <ul aria-labelledby={`${id}-${weight}`} className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {found.filter((one) => one.weight === weight).map(({ place, text, evidence }, i) => (
              <li key={i}>
                {place && <p className="wrap-anywhere"><code><OneName text={place.file} /></code>{place.line !== undefined && `, line ${place.line}`}</p>}
                <p><Prose text={text} /></p>
                <p className="text-sm text-muted-foreground">How it knows: <Prose text={evidence} /></p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Said>
  );
}

/** What one worker says. It has no color, because it must not look like a check that passed. */
function Review({ review, phase, accounts }: { review: Reviewed; phase: Phase; accounts: Account[] | undefined }) {
  const run = [phase.run, ...phase.history].find((one) => one?.generation === review.generation);
  const account = accounts?.find((one) => one.id === run?.accountId);
  const model = run && modelWord(run);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <p>{review.word === "clear"
        ? <><b>The review says: clear.</b> It says that nothing has to be repaired before going on.</>
        : <><b>The review says: findings.</b> It says that something has to be repaired or could not be checked. That stands below.</>}</p>
      <p className="text-sm text-muted-foreground">
        {account && !account.plugin ? toolWord[account.kind] : run ? <Inert text={accountName(accounts, run.accountId)} /> : "A worker"} said this.{" "}
        {model ? <><Inert text={model} />.</> : "Nobody said which model."} It is no check of Orchard.
      </p>
    </div>
  );
}

/** The owner lets the Lead accept such a result. It needs nothing from them now, and they can still have it. */
function WithLead({ result, phase, task }: { result: PhaseResult; phase: Phase; task: Task }) {
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown({ result: result.id }, { result: "the result" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-t border-border pt-3">
      <p><b>The Lead is looking at this.</b> You let it accept such a result. It accepts this one, or leaves it to you and says why.</p>
      <Act change={change} shown={shown} onAct={(was) => void change.send<Task, TakeResult>(paths.phase(phase.id) + "/result/take", { resultId: was.result }, {
        say: "This result is yours to decide", shows: paths.read.task(task.id), focus: `r-${phase.id}`,
      })}>Decide it myself</Act>
    </div>
  );
}

/** Why a result that the Lead could have accepted waits for the owner. The Lead's words are only its own. While `returning`, those for the worker stand in the field. */
function WhyYours({ offer, returning }: { offer: PhaseResult["offer"]; returning: boolean }) {
  if (!offer?.because) return null;
  return (
    <div className="note grid grid-cols-[minmax(0,1fr)] gap-2">
      <p><b>Why you have this, and not the Lead:</b> <Inert text={offer.because} /></p>
      {offer.note && <Said lead="asks" by="What the Lead wrote"><Doc text={offer.note} top={5} /></Said>}
      {offer.repair && !returning && <Said by="What the Lead would ask the worker to change"><Doc text={offer.repair} top={5} /></Said>}
    </div>
  );
}

function Decided({ result, phase, view: { task, open, accounts } }: { result: PhaseResult; phase: Phase; view: TaskView }) {
  const d = result.decision!;
  const repair = result.offer?.repair;
  const next = nextOf(task);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 border-t border-border pt-3">
      <p><b>{d.kind === "accepted" ? "Accepted" : "Sent back"}</b> <span className="text-muted-foreground">by {d.leadSaid === undefined ? <Inert text={d.by} /> : <>the Lead on <Inert text={accountName(accounts, d.by)} /></>}, <When at={d.at} /></span></p>
      {d.leadSaid !== undefined && <Said lead="says" by="Why the Lead accepted it"><Doc text={d.leadSaid} top={5} /></Said>}
      {d.checks && <ChecksThen then={d.checks} now={checksFor(result.commit, phase)} />}
      {/* Until the next worker takes it, the note stands below with whatever else that one gets first. */}
      {d.note && (task.stage !== "dropped" && phase.waiting.some((m) => m.text === d.note) ? <p>The note stands below.</p> : <Said by={d.kind === "accepted" ? "What the owner tested" : d.note === repair ? "With the note, in the Lead’s words" : "With the note"}><Doc text={d.note} top={5} /></Said>)}
      {repair && d.note !== repair && <Said by="What the Lead would have asked the worker to change"><Doc text={repair} top={5} /></Said>}
      {d.kind === "accepted" && phase.delivery && <Delivery phase={phase} dropped={task.stage === "dropped"} />}
      {/* What a worker of this phase does now stands right below. */}
      {next && (next.id !== phase.id || begins(next)) && <Next id={`next-${phase.id}`} task={task} phase={next} open={open} />}
    </div>
  );
}

/** Only if they are not the ones that stand above. */
function ChecksThen({ then, now }: { then: SeenCheck[]; now: Check[] }) {
  const stands = (was: SeenCheck) => now.some((c) => c.name === was.name && c.state === was.state && c.attempt === was.attempt);
  if (then.length === now.length && then.every(stands)) return null;
  const said = then.map((c) => `${c.name} (${ended(c).toLowerCase()})`);
  return <p className="text-sm text-muted-foreground">{then.length ? <>The checks at that moment: <Inert text={list(said)} />.</> : "This task had no checks at that moment."}</p>;
}

type States = SeenCheck[];

export function checksChanged(was: States, now: States): string {
  const names = [...new Set([...was, ...now].map((c) => c.name))];
  const find = (checks: States, name: string) => checks.find((c) => c.name === name);
  const word = (check: States[number] | undefined) => (check ? checkWord[check.state].toLowerCase() : "not needed");
  return list(names.flatMap((name) => {
    const [a, b] = [find(was, name), find(now, name)];
    return a?.state !== b?.state ? [`${name} (${word(a)}, now ${word(b)})`] : a?.attempt !== b?.attempt ? [`${name} (ran again, ${word(b)})`] : [];
  })) || "the order of the checks";
}

/** Whether checks only went on or passed. One that still waits, now with its number, went on. Any other end is news, and so is a check that ran again. */
export function onlyPassed(was: States, now: States): boolean {
  return was.length === now.length && was.every((a, n) => {
    const b = now[n]!;
    const goesOn = a.state === "waiting" ? b.attempt - a.attempt <= 1 : a.state === "running" && b.attempt === a.attempt;
    return same(a, b) || (a.name === b.name && goesOn && (b.state === "running" || b.state === "pass" || b.state === a.state));
  });
}

const PART = "grid grid-cols-[minmax(0,1fr)] gap-3";

function Decide(props: { result: PhaseResult; phase: Phase; view: TaskView; checks: Check[] }) {
  const id = useId();
  const [returning, setReturning] = useState<string>();
  const back = returning === props.result.id;
  return (
    <section aria-labelledby={id} className={`${PART} border-t border-border pt-3`}>
      <h5 id={id} className="font-semibold">Accept it or send it back</h5>
      <WhyYours offer={props.result.offer} returning={back} />
      <Decision {...props} back={back} onBack={(now) => setReturning(now ? props.result.id : undefined)} />
    </section>
  );
}

function Decision({ result, phase, view, checks, back, onBack }: Parameters<typeof Decide>[0] & { back: boolean; onBack: (now: boolean) => void }) {
  const { task } = view;
  const commands = commandsOf(view);
  const key = `back ${phase.id}`;
  const [words, set] = useWords(key, result.id);
  // The Lead's words are for this result only, so they are no draft. What the owner makes of them is one.
  const repair = result.offer?.repair ?? "";
  const [changed, setChanged] = useState<string>();
  const note = words.text || (changed === result.id ? "" : repair);
  const testedKey = `tested ${phase.id}`;
  const [tested, setTested] = useWords(testedKey, result.id);
  const [tells, setTells] = useState(false);
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown(commands && {
    result: { id: result.id, commit: result.commit, publication: result.publication, summary: result.summary, gaps: result.gaps, findings: result.findings },
    design: approved(task),
    checks: checks.map(({ name, state, attempt }) => ({ name, state, attempt })),
    claims: phase.evidence.map(({ claim, observed, commit, current, point, file, before, chart }) => ({ claim, observed, commit, current, point, chart, files: [file?.id, before?.id] })),
    steered: result.steered, branch: phase.branch, ...commands,
  }, {
    result: (was, now) => (was.id === now.id ? "the words of the result" : `the result, from commit ${short(was.commit)} to ${short(now.commit)}`),
    design: designChanged, checks: (was, now) => (onlyPassed(was, now) ? undefined : checksChanged(was, now)), claims: "the worker’s claims", steered: steeredChanged, branch: "the branch",
    commands: "the checks that count for this task", present: "the checks of the project",
  });
  // Looking at the failed checks counts for exactly these states. A note counts for exactly this result.
  const [despite, setDespite] = useConfirmed(shown);
  const problem = doubt(checks);
  const commit = short(result.commit);
  // An older pull request may still be on the page, so it is the next step only if no phase is.
  const focus = (now: Task) => {
    const next = nextOf(now);
    return next ? [`next-${phase.id}`, `begin-${next.id}`, `phase-${phase.id}`] : ["pull-request", `phase-${phase.id}`];
  };
  const send = (was: NonNullable<typeof shown.facts>, body: Pick<ResultDecision, "decision" | "note" | "despiteChecks">, say: string) =>
    void change.send<Task, ResultDecision>(paths.phase(phase.id) + "/result", {
      resultId: was.result.id, commit: was.result.commit, publication: was.result.publication, checks: was.checks, ...body,
    }, { say, shows: paths.read.task(task.id), focus, ...(body.note === undefined ? {} : { sent: body.decision === "accept" ? testedKey : key }) });
  const own = tested.text.trim();
  const accept = (was: NonNullable<typeof shown.facts>, more: Pick<ResultDecision, "despiteChecks"> = {}) =>
    send(was, { decision: "accept", ...more, ...(own && { note: own }) }, `Accepted commit ${short(was.result.commit)}. Nothing has started.`);
  const leave = () => {
    setDespite(false);
    onBack(false);
    focusOn(`r-${phase.id}`);
  };
  if (back) {
    return (
      <div className={PART}>
        <p id={`d-${phase.id}`} tabIndex={-1}><b>Send it back with a note.</b> The next worker gets the note. Nothing starts until you continue.</p>
        <OldWords words={words} set={set} />
        <Field label="What should change?" hint={!repair ? undefined : note === repair ? "The Lead wrote this. You can change it. The worker gets what stands here when you send it." : "The worker gets your words. Those of the Lead stay with the result."}>
          {(ids) => <Textarea {...ids} rows={repair ? 6 : 4} value={note} onChange={(e) => { setChanged(result.id); set({ text: e.target.value }); }} />}
        </Field>
        <div className="btns">
          <Act look="go" change={change} shown={shown} off={!note.trim() && "Write the note first."}
            onAct={(was) => send(was, { decision: "send_back", note: note.trim() }, "Sent back. Nothing has started.")}>Send back</Act>
          <Button variant="outline" onClick={leave}>Go back</Button>
        </div>
      </div>
    );
  }
  if (despite && problem) {
    return (
      <div className={PART}>
        <p id={`d-${phase.id}`} tabIndex={-1}>
          <b>The checks do not support this commit.</b> <Inert text={problem} />. If you accept it anyway, the phase is done with that on record.
        </p>
        {own && <Said by="What you tested yourself"><Doc text={own} top={5} /></Said>}
        <div className="btns">
          <Act look="stop" change={change} shown={shown} onAct={(was) => accept(was, { despiteChecks: true })}>
            Accept {commit} despite the checks
          </Act>
          <Button variant="outline" onClick={leave}>Go back</Button>
        </div>
      </div>
    );
  }
  const telling = tells || Boolean(tested.text || tested.old);
  return (
    <div className={PART}>
      {telling && (
        <>
          <OldWords words={tested} set={setTested} />
          <Field label="What did you test yourself?" hint={`You can leave it empty. It stays with the result${task.onlyReads ? "" : ", and Orchard puts it into the text that it proposes for a pull request"}.`}>
            {(ids) => <Textarea {...ids} autoFocus={tells} rows={3} value={tested.text} onChange={(e) => { setTells(true); setTested({ text: e.target.value }); }} />}
          </Field>
        </>
      )}
      <div className="btns">
        <Act look="go" change={change} shown={shown} onAct={(was) => {
          if (was.checks.every((c) => c.state === "pass")) return accept(was);
          setDespite(true);
          focusOn(`d-${phase.id}`);
        }}>
          Accept commit {commit}{problem ? "…" : ""}
        </Act>
        <Button variant="outline" onClick={() => { onBack(true); focusOn(`d-${phase.id}`); }}>Send back…</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {phase.readOnly ? "Accepting finishes this phase." : <>Accepting adds the branch <code><Inert text={phase.branch ?? "for this phase"} /></code> to your repository.</>}{" "}
        It merges nothing and starts nothing.
      </p>
      {!telling && <p><Button variant="link" className="h-auto px-0" onClick={() => setTells(true)}>Say what you tested yourself</Button></p>}
    </div>
  );
}
