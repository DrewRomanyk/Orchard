import { madeCommit, Commit } from "../ui/comparison.tsx";
import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Account, ChangeReview, Changes, FindingChoice, Phase, Reopen as ReopenBody, ResultDecision, Reviewed, ReviewScope, Task } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Doc, Inert, Prose, Said } from "../text/Text.tsx";
import { textAt } from "../ui/design.ts";
import { Act, Field, More, Summary, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead } from "../ui/use.ts";
import { accountName, count, isFinished, list, modelWord, toolWord } from "../ui/words.ts";
import { checksChanged, onlyPassed } from "./Accept.tsx";
import { useWhoGoesOn } from "./AgentLine.tsx";
import { continuing, factsToGoOn, goesOn, namesToGoOn, wentOn } from "./answer.ts";
import { approved, designChanged, NO_BRANCHES } from "./facts.ts";
import { Files, type Marks } from "./Files.tsx";
import {
  choicesOf, counted, draftOf, goes, groupOf, groupsOf, inOrder, inShort, members, placed, sendTogether, sentOf, titleOfGaps, wayTo, wentOnSince,
  type Choice, type Draft, type Group, type Numbered, type Placed, type Way,
} from "./findings.ts";
import { begins } from "./Next.tsx";
import { diffSnippet } from "./pullRequestView.ts";
import { ContinueYourself, GoesOnWith } from "./Question.tsx";
import { REOPENS, reopenedAs, stopsFirst, Undoes, useReopening } from "./Reopen.tsx";
import { REVIEW_VIEWS, showReviews, useReviewView, type ReviewView } from "./ReviewView.ts";
import { CodeSnippet, FindingCard, WEIGHT_BADGE } from "./ReviewText.tsx";
import { checksFor } from "./Shown.tsx";
import type { TaskView } from "./Task.tsx";

export { reviewBy } from "./findings.ts";

export function WaitingReviewers({ phase, view }: { phase: Phase; view: TaskView }) {
  const { task } = view;
  const group = task.optional?.find((item) => item.reviewGroup && item.on && item.name === phase.name)?.reviewGroup;
  if (!group || phase.status === "blocked" || phase.status === "left_out") return null;
  const change = task.changes?.find((one) => one.phaseIds.includes(phase.id));
  const ids = task.phaseDetails.filter((step) => step.partOf === group && (!change || change.phaseIds.includes(step.id))).map((step) => step.id);
  if (ids[0] !== phase.id || task.changeReviews?.some((one) => one.reviewerIds?.includes(phase.id))) return null;
  return <Reviewers ids={ids} all={[]} view={view} />;
}

function Reviewers({ ids, all, view: { task, accounts } }: { ids: string[]; all: ChangeReview[]; view: TaskView }) {
  return <ul aria-label="Reviewers" className="grid list-none gap-2">
    {ids.map((id) => {
      const phase = task.phaseDetails.find((step) => step.id === id);
      const result = all.find((one) => one.phaseId === id);
      const run = phase?.run;
      const status = phase?.status === "working" ? "Working" : !result || phase?.status === "stopped" || run && result.generation !== run.generation ? "Missing" : result.word === "clear" ? "Clear" : "Findings";
      const model = run && modelWord(run);
      return <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
        <b><Inert text={phase?.name ?? id} /> · {status}</b>
        {run && <span className="text-sm text-muted-foreground"><Inert text={accountName(accounts, run.accountId)} />{model && <> · <Inert text={model} /></>}</span>}
      </li>;
    })}
  </ul>;
}

const SCOPE: Record<ReviewScope, string> = {
  inside: "It says that the change stayed inside what you approved.",
  outside: "It says that a part of the change is outside what you approved.",
  unknown: "It did not say whether the change stayed inside what you approved.",
};

/** The parts that a reviewer calls outside the design, with who says so. It is only their claim. */
export function OutsideDesign({ parts, by }: { parts: string[]; by: ReactNode }) {
  return (
    <div className="note grid grid-cols-[minmax(0,1fr)] gap-1">
      <p className="font-semibold">Outside what you approved, as {by} says</p>
      <ul className="pl-4.5">{parts.map((part, i) => <li key={i}><Prose text={part} /></li>)}</ul>
      <p className="text-sm text-muted-foreground">Orchard did not check this.</p>
    </div>
  );
}

/** What one worker says. It has no color, because it must not look like a check that passed. */
export function ReviewSays({ task, review, commit, phase, accounts }: { task: Task; review: Reviewed; commit: string; phase: Phase; accounts: Account[] | undefined }) {
  const run = [phase.run, ...phase.history].find((one) => one?.generation === review.generation);
  const account = accounts?.find((one) => one.id === run?.accountId);
  const model = run && modelWord(run);
  return (
    <p>
      <b>{review.word === "findings" ? "Review complete. See findings."
        : review.scope === "outside" || review.scope === "unknown" ? "The review says: clear."
        : "Review complete. No repairs needed."}</b>{" "}
      {review.scope && <>{SCOPE[review.scope]}{" "}</>}
      <span className="text-muted-foreground">
        {account && !account.plugin ? toolWord[account.kind] : run ? <Inert text={accountName(accounts, run.accountId)} /> : "A worker"} said this.{" "}
        {model ? <><Inert text={model} />.</> : "Nobody said which model."} This review does not count as a test. It looked at commit <Commit task={task} phase={phase} commit={commit} />.
      </span>
    </p>
  );
}

const CHOICES: Record<FindingChoice, string> = { follow: "Follow", set_aside: "Set aside", ask: "Ask" };
const GROUPS: Record<Group, string> = { open: "Open", notFollowed: "Not followed", aside: "Set aside", repaired: "Repaired" };

/** The same choices and words wherever they are drawn. */
function useChoices(task: Task, review: ChangeReview) {
  const [draft = {}, keep] = useDraft<Draft>(draftOf(review, wayTo(task, review)));
  return {
    choices: choicesOf(review, draft),
    choose: (number: number, more: Draft[number]) => keep({ ...draft, [number]: { ...draft[number], ...more } }),
  };
}

const pinId = (review: ChangeReview, number: number) => `pin-${review.resultId}-${number}`;
const cardId = (review: ChangeReview, number: number) => `finding-${review.resultId}-${number}`;

/**
 * What somebody who did not write the change found in it, with the code that it is about. The owner chooses for each finding, in
 * one of two arrangements of the same parts. `bar`: the tap that sends stands at the bottom of the page.
 */
export function ReviewOfChange({ review, view, bar }: { review: ChangeReview; view: TaskView; bar: boolean }) {
  const { task, accounts } = view;
  const id = useId();
  const as = useReviewView();
  const phase = task.phaseDetails.find((one) => one.id === review.phaseId)!;
  const since = wentOnSince(task, review.phaseId, review.commit);
  const groups = groupsOf(review);
  const needs = groups.open.length + groups.notFollowed.length;
  const way = wayTo(task, review);
  const [at, setAt] = useState<number>();
  // Beside the code, without room for both.
  const [seen, see] = useState<"findings" | "code">("findings");
  const [jump, setJump] = useState<{ to: string }>();
  useLayoutEffect(() => {
    const to = jump && document.getElementById(jump.to);
    if (!to) return;
    for (let fold = to.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
    to.scrollIntoView({ block: "nearest" });
    to.focus({ preventScroll: true });
  }, [jump]);
  const leadTo = (number: number, what: "findings" | "code") => {
    setAt(number);
    see(what);
    setJump({ to: (what === "code" ? pinId : cardId)(review, number) });
  };
  const has = review.findings.length > 0;
  return (
    <section aria-labelledby={id} className="@container grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5">
          <h3 id={id} tabIndex={-1} className="font-semibold">Review of <Commit task={task} phase={phase} commit={review.commit} /></h3>
          {needs > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{needs} open</span>}
        </div>
        {has && <Segmented aria-label="Where the findings stand" options={REVIEW_VIEWS} value={as} onValueChange={showReviews} />}
      </div>
      {review.reviewerIds ? <Reviewers ids={review.reviewerIds} all={members(task, review)} view={view} /> : <ReviewSays task={task} review={review} commit={review.commit} phase={phase} accounts={accounts} />}
      <p className="text-sm text-muted-foreground"><When at={review.at} />. It approves nothing.{has && <> {inShort(review)}</>}</p>
      {review.outside.length > 0 && <OutsideDesign parts={review.outside} by={review.reviewerIds ? "the reviewers" : "the reviewer"} />}
      {since && <Since task={task} review={review} phase={phase} since={since} />}
      {review.findings.length > 1 && (
        <ul aria-label="Findings" className="flex list-none flex-wrap gap-1.5">
          {inOrder(groups).map(({ number, finding }) => {
            const group = groupOf(finding);
            return (
              <li key={number}>
                <Button variant="outline" size="sm" className={cn("gap-1.5 rounded-full touch:min-h-touch", at === number && "border-primary bg-accent")} onClick={() => leadTo(number, "findings")}>
                  #{number} <span className="font-normal">{group === "open" ? WEIGHT_BADGE[finding.found.weight].label : GROUPS[group]}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {has ? <Arranged maker={madeCommit(task, phase, review.commit)} review={review} view={view} as={as} since={since} groups={groups} way={way} at={at} seen={seen} see={see} leadTo={leadTo} />
        : review.complete === false ? <p>Wait for every reviewer of this commit.</p> : <p className="rounded-lg border border-border bg-muted px-4 py-3">{review.word === "clear" ? <><b>Nothing to repair.</b> The reviewer named no finding.</> : <><b>No finding to choose.</b> What the review found or could not check stands below.</>}</p>}
      {review.gaps.length > 0 && <div className="note"><p className="font-semibold">{titleOfGaps(review.word, review.findings)}</p><ul className="pl-4.5">{review.gaps.map((gap, i) => <li key={i}><Prose text={gap} /></li>)}</ul></div>}
      <More title={review.reviewerIds ? "What the reviewers say" : "What the reviewer says"}>{() => members(task, review).map((one) => <Said key={one.resultId} plain by={review.reviewerIds ? task.phaseDetails.find((step) => step.id === one.phaseId)?.name ?? "Reviewer" : "Its own words"}><Doc text={one.summary} top={4} /></Said>)}</More>
      {!bar && has && way.is !== "off" && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
          <BeforeSending review={review} view={view} />
          <div className="flex flex-wrap items-center justify-between gap-2"><Counted review={review} task={task} /><SendFindings review={review} view={view} focus={id} /></div>
        </div>
      )}
      {way.is === "off" && inOrder(groups).some(({ finding }) => groupOf(finding) !== "repaired") && <p className="text-sm text-muted-foreground"><Inert text={way.why} /> {way.to !== undefined && "You can send findings after that."}</p>}
    </section>
  );
}

/** A review says nothing about what came after it, and what was repaired is only the word of whoever repaired it. */
function Since({ task, review, phase, since }: { task: Task; review: ChangeReview; phase: Phase; since: NonNullable<Arrangement["since"]> }) {
  const before = task.phaseDetails.slice(0, task.phaseDetails.indexOf(phase)).filter((one) => !isFinished(one));
  return (
    <div className="note flex flex-wrap items-center justify-between gap-2">
      <p><b><Commit task={task} phase={since} commit={since.save.commit} /> came after this review.</b> Nobody has reviewed it yet.{task.stage !== "dropped" && before.length > 0 && <> You can have it reviewed after <Inert text={list(before.map(({ name }) => name))} />.</>}</p>
      {task.stage !== "dropped" && before.length === 0 && begins(phase) && <a className={cn(buttonVariants({ variant: "outline" }), "text-foreground no-underline touch:min-h-touch")} href={href(["tasks", task.id], { phase: review.phaseId })}>Review again</a>}
    </div>
  );
}

interface Arrangement {
  maker: Phase | undefined;
  review: ChangeReview; view: TaskView; as: ReviewView; since: ReturnType<typeof wentOnSince>; groups: Record<Group, Numbered[]>; way: Way;
  at: number | undefined; seen: "findings" | "code"; see: (what: "findings" | "code") => void; leadTo: (number: number, what: "findings" | "code") => void;
}

function Arranged(of: Arrangement) {
  const { review, since, maker } = of;
  // Under its own step there is nothing to see, because whoever reviews changes nothing.
  const by = maker?.id ?? review.phaseId;
  const latest = since && (maker?.save ?? since.save).commit;
  const reviewed = useRead(paths.read.changes(by, review.commit));
  const newest = useRead(latest && paths.read.changes(by, latest));
  const between = useRead(latest && paths.read.changes(by, latest, review.commit));
  const now = since ? newest : reviewed;
  // Without the code there is still everything to decide about.
  const known = now.value !== undefined && (!since || between.value !== undefined || between.refusal !== undefined);
  if (!known && !now.refusal) return <Wait of={{ ...now, value: undefined }} what="the code">{() => null}</Wait>;
  const all = placed(inOrder(of.groups), now.value, since && { read: between.value });
  return (
    <>
      {now.refusal && !now.value && <p className="note"><Inert text={now.refusal.message} /></p>}
      {of.as === "inside" ? <Inside {...of} all={all} changes={now.value} reviewed={reviewed.value} /> : <Beside {...of} all={all} changes={now.value} reviewed={reviewed.value} />}
    </>
  );
}

type Drawn = Arrangement & { all: Placed[]; changes: Changes | undefined; reviewed: Changes | undefined };

const byLine = (all: Placed[]): Map<string, Map<number, Placed[]>> => {
  const files = new Map<string, Map<number, Placed[]>>();
  for (const one of all) {
    if (one.file === undefined || one.line === undefined) continue;
    const lines = files.get(one.file) ?? new Map<number, Placed[]>();
    lines.set(one.line, [...(lines.get(one.line) ?? []), one]);
    files.set(one.file, lines);
  }
  return files;
};

/** The findings in the order in which they need the owner, each tied to its line. */
function Beside(of: Drawn) {
  const { review, groups, all, changes, reviewed, at, seen, see, leadTo } = of;
  const files = changes ? changes.files.length + changes.more.length : 0;
  const marks = new Map([...byLine(all)].map(([file, lines]): [string, Marks] => [file, {
    lines: new Map([...lines].map(([line, found]) => [line, { chosen: found.some(({ number }) => number === at), pins: found.map((one) => <Pin key={one.number} of={one} review={review} chosen={one.number === at} go={() => leadTo(one.number, "findings")} />) }])),
  }]));
  const cards = (group: Group) => (
    <ul aria-label={GROUPS[group]} className="grid list-none grid-cols-[minmax(0,1fr)] gap-2.5">
      {all.filter(({ finding }) => groupOf(finding) === group).map((one) => {
        const code = <Code of={one} reviewed={reviewed} />;
        return <Finding key={one.number} {...of} one={one} code={one.line === undefined ? code : <div className="@3xl:hidden">{code}</div>} />;
      })}
    </ul>
  );
  return (
    <>
      {changes && <Segmented className="grid grid-cols-2 *:justify-center @3xl:hidden" aria-label="What to see" options={{ findings: `Review (${review.findings.length})`, code: `Diff (${count(files, "file")})` }} value={seen} onValueChange={see} />}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-3.5", changes && "@3xl:grid-cols-[minmax(0,1.15fr)_minmax(21rem,.85fr)]")}>
        {changes && (
          <div role="region" aria-label="The code" tabIndex={0} className={cn("@3xl:sticky @3xl:top-16 @3xl:block @3xl:max-h-[calc(100dvh-13rem)] @3xl:overflow-y-auto", seen === "findings" && "hidden")}>
            <Files changes={changes} at={of.maker && { phase: of.maker }} marks={marks} />
          </div>
        )}
        <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-3 @3xl:grid", changes && seen === "code" && "hidden")}>
          {(["open", "notFollowed"] as const).map((group) => groups[group].length > 0 && (
            <div key={group} className="grid grid-cols-[minmax(0,1fr)] gap-2"><h4 className="text-sm font-semibold text-muted-foreground">{GROUPS[group]} ({groups[group].length})</h4>{cards(group)}</div>
          ))}
          {(["aside", "repaired"] as const).map((group) => groups[group].length > 0 && <Fold key={group} title={`${GROUPS[group]} (${groups[group].length})`}>{cards(group)}</Fold>)}
        </div>
      </div>
    </>
  );
}

/** Each finding right below its line. What has no line there stands above its file, or above all of them. */
function Inside(of: Drawn) {
  const { review, all, changes, reviewed, at, leadTo } = of;
  const cards = (some: Placed[], where?: string) => some.length > 0 && (
    <ul aria-label={where ?? "At no line of this change"} className="grid list-none grid-cols-[minmax(0,1fr)] gap-2.5">
      {some.map((one) => {
        const { finding, number } = one;
        const group = groupOf(finding);
        const card = <Finding key={number} {...of} one={one} as="inside" code={one.line === undefined ? <Code of={one} reviewed={reviewed} /> : <></>} />;
        if (group === "open" || group === "notFollowed") return card;
        return <li key={number}><Fold title={<>#{number} {GROUPS[group]}{group === "repaired" && <> in <Commit task={of.view.task} phase={of.maker} commit={finding.answer!.commit} /></>}</>}><ul className="list-none">{card}</ul></Fold></li>;
      })}
    </ul>
  );
  const lines = byLine(all);
  const marks = new Map<string, Marks>();
  for (const { path } of changes?.files ?? []) {
    const loose = all.filter((one) => one.file === path && one.line === undefined);
    const there = lines.get(path);
    if (loose.length === 0 && !there) continue;
    marks.set(path, {
      lines: new Map([...(there ?? [])].map(([line, found]) => [line, {
        chosen: found.some(({ number }) => number === at), under: cards(found, `At line ${line}`),
        pins: found.map((one) => <Pin key={one.number} of={one} review={review} chosen={one.number === at} go={() => leadTo(one.number, "findings")} />),
      }])),
      ...(loose.length > 0 && { top: <div className="border-t border-border bg-muted p-2 sm:p-3">{cards(loose, "About this file")}</div> }),
    });
  }
  return <>{cards(all.filter((one) => one.file === undefined))}{changes && <Files changes={changes} at={of.maker && { phase: of.maker }} marks={marks} />}</>;
}

/** What is in it can be led to while it is closed. */
function Fold({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <details className="rounded-lg border border-border bg-background px-3 py-1"><Summary>{title}</Summary><div className="pt-1 pb-2">{children}</div></details>;
}

function Pin({ of: { number, finding }, review, chosen, go }: { of: Numbered; review: ChangeReview; chosen: boolean; go: () => void }) {
  const look = groupOf(finding) === "repaired" ? "bg-done-soft text-done" : WEIGHT_BADGE[finding.found.weight].className;
  return <button type="button" id={pinId(review, number)} aria-label={`Finding ${number}`} aria-current={chosen || undefined} onClick={go} className={cn("scroll-my-24 cursor-pointer rounded-full border border-input px-1.5 font-sans text-xs font-semibold touch:min-h-touch touch:min-w-touch", look)}>#{number}</button>;
}

/** The lines that a finding was about, as the reviewer saw them. */
function Code({ of: { finding: { found: { place } }, gone }, reviewed }: { of: Placed; reviewed: Changes | undefined }) {
  const lines = place?.line === undefined ? undefined : diffSnippet(reviewed, place.file, place.line);
  return (
    <>
      {gone && <p className="border-b border-border px-3 py-1.5 text-sm text-muted-foreground">This line has changed since. The reviewer saw this:</p>}
      {lines && <CodeSnippet lines={lines} path={place!.file} />}
    </>
  );
}

/** One finding with what became of it and what the owner wants of it. Both arrangements draw this one. */
function Finding({ one: { number, finding, line }, review, view, way, at, code, as, leadTo, maker, reviewed }: Drawn & { one: Placed; code: ReactNode }) {
  const { choices, choose } = useChoices(view.task, review);
  const choice = choices.find((one) => one.number === number);
  const { found, chosen, answer } = finding;
  const source = review.reviewerIds && members(view.task, review).find((one) => one.findings.includes(finding));
  const reviewer = source && view.task.phaseDetails.find((step) => step.id === source.phaseId);
  // It has them, and said nothing yet.
  const waits = chosen !== undefined && !answer && goes(chosen) && way.is === "off";
  const agent = way.to ?? "The agent";
  const receipt = answer && <Commit task={view.task} phase={maker} commit={answer.commit} />;
  return (
    <li id={cardId(review, number)} tabIndex={-1} aria-label={`Finding ${number}`} className="scroll-my-24">
      {reviewer && <p className="mb-1 text-sm font-semibold"><Inert text={reviewer.name} /></p>}
      <FindingCard finding={found} phase={maker} changes={reviewed?.of === review.commit ? reviewed : undefined} code={code} chosen={at === number}
        lead={as === "beside" && line !== undefined ? <button type="button" className="link font-semibold touch:min-h-touch touch:min-w-touch" title="Show its line" onClick={() => leadTo(number, "code")}>#{number}</button> : <b>#{number}</b>}>
        {chosen && chosen.words && <Said by={chosen.choice === "ask" ? "What you asked" : "What you wrote"}><p><Inert text={chosen.words} /></p></Said>}
        {answer && (
          <Said by={answer.became === "repaired" ? <>{agent} says that {receipt} repairs it</> : answer.became === "not_followed" ? <>Why {agent} did not follow it in {receipt}</> : `What ${agent} answers`}><p><Prose text={answer.why} /></p></Said>
        )}
        {waits ? <p className="text-sm text-muted-foreground">You sent it: {CHOICES[chosen.choice]}.</p>
          : choice && way.is !== "off" && <Chooses number={number} of={choice} choose={(more) => choose(number, more)} />}
      </FindingCard>
    </li>
  );
}

function Chooses({ number, of: { choice, words }, choose }: { number: number; of: Choice; choose: (more: Draft[number]) => void }) {
  const [writes, setWrites] = useState(false);
  const field = choice === "ask" || choice === "follow" && (writes || words !== "");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 pt-1">
      <Segmented<FindingChoice | ""> aria-label={`What to do with finding ${number}`} className="grid grid-cols-3 *:justify-center" options={CHOICES} value={choice ?? ""} onValueChange={(next) => next && choose({ choice: next })} />
      {field ? (
        <Field label={choice === "ask" ? "Your question" : "Your words"}>
          {(ids) => <Textarea {...ids} rows={2} value={words} onChange={(e) => choose({ choice: choice!, words: e.target.value })} />}
        </Field>
      ) : choice === "follow" && <Button variant="link" className="h-auto justify-self-start px-0 text-sm touch:min-h-touch" onClick={() => setWrites(true)}>Add your words</Button>}
    </div>
  );
}

export function Counted({ review, task }: { review: ChangeReview; task: Task }) {
  return <span className="text-sm">{counted(useChoices(task, review).choices)}</span>;
}

/** How many findings the tap would send now. While there are any, that is what comes next. */
export function useToSend(task: Task, review: ChangeReview | undefined): number {
  const [draft] = useDraft<Draft>(review ? draftOf(review, wayTo(task, review)) : "answer review");
  return review && wayTo(task, review).is !== "off" ? choicesOf(review, draft).filter(goes).length : 0;
}

/** What the tap takes back, and who goes on after it. */
export function BeforeSending({ review, view }: { review: ChangeReview; view: TaskView }) {
  const way = wayTo(view.task, review);
  return way.is === "off" ? null : (
    <>
      <Before way={way} view={view} />
      {review.reviewerIds && <p>{review.round === undefined
        ? "Start the next review yourself after the repair."
        : <>Sending uses one try. Once the repair is accepted, {count(review.reviewerIds.length, "reviewer")} {review.reviewerIds.length === 1 ? "starts" : "start"} again.</>}</p>}
    </>
  );
}

function Before({ way: { is, phase, result }, view }: { way: Exclude<Way, { is: "off" }>; view: TaskView }) {
  const { task, project, accounts } = view;
  const of = useReopening(task, phase, result.id);
  const account = accounts?.find(({ id }) => id === phase.run?.accountId);
  const follows = goesOn(phase.run?.generation ?? 0, phase, account, accounts !== undefined && project !== undefined);
  return (
    <>
      {is === "again" && of && <Undoes of={of} task={task} designs={false} />}
      {follows === "asks" && <ContinueYourself phase={phase} account={account} when="when it made this" />}
      {follows === "continues" && account && <GoesOnWith account={account} phase={phase} view={view} />}
    </>
  );
}

/** The one tap that sends what the owner chose to the agent that made the change. */
export function SendFindings({ review, view, focus }: { review: ChangeReview; view: TaskView; focus: string }) {
  const way = wayTo(view.task, review);
  return way.is === "off" ? null : <Send way={way} review={review} view={view} focus={focus} />;
}

function Send({ way: { is, phase, result, to }, review, view, focus }: { way: Exclude<Way, { is: "off" }>; review: ChangeReview; view: TaskView; focus: string }) {
  const { task, project, accounts } = view;
  const { choices } = useChoices(task, review);
  const change = useChange("task");
  const again = useReopening(task, phase, result.id);
  const account = accounts?.find(({ id }) => id === phase.run?.accountId);
  const follows = goesOn(phase.run?.generation ?? 0, phase, account, accounts !== undefined && project !== undefined);
  const who = useWhoGoesOn({ task, phase, project }, follows, account);
  const checks = checksFor(result.commit, phase).map(({ name, state, attempt }) => ({ name, state, attempt }));
  const results = members(task, review).map((one) => ({ id: one.resultId, size: one.findings.length }));
  const facts = { review: { results, round: review.round, findings: review.findings, commit: review.commit }, back: is === "back", publication: result.publication, approved: approved(task), checks, ...factsToGoOn(phase, task, project, accounts) };
  const shown = useShown(again && { ...again, ...facts }, {
    ...REOPENS, review: "the review", back: "whether its work is accepted", publication: "the result", approved: designChanged,
    checks: (was, now) => (onlyPassed(was, now) ? undefined : checksChanged(was, now)), ...namesToGoOn(follows === "continues", textAt(task, "design").word),
  });
  const n = choices.filter(goes).length;
  const unasked = choices.find((one) => one.choice === "ask" && !one.words.trim());
  const off = follows === "loads" ? (view.projectUnread ? NO_BRANCHES : "Off until its account has loaded.")
    : n === 0 ? "Choose Follow or Ask for a finding first." : unasked && `Write your question for finding ${unasked.number}.`;
  return (
    <Act who={who} look="go" change={change} shown={shown} off={off || is === "again" && again && stopsFirst(again)} onAct={(was) => {
      const { findings, note } = sendTogether(was.review, was.review.commit, sentOf(choices));
      const more = { note, findings, ...(follows === "continues" && continuing(was)) };
      const then = {
        say: (now: Task) => `${count(n, "finding")} sent to ${to}. ${follows === "continues" ? wentOn(now, phase) : ""}`.trim(),
        shows: paths.read.task(task.id), sent: draftOf(review, wayTo(task, review)), focus,
      };
      if (was.back) void change.send<Task, ResultDecision>(`${paths.phase(phase.id)}/result`, { resultId: was.resultId, commit: result.commit, publication: was.publication, checks: was.checks, decision: "send_back", ...more }, then);
      else void change.send<Task, ReopenBody>(`${paths.phase(phase.id)}/reopen`, { ...reopenedAs(was), ...more }, then);
    }}>Send {n} to <Inert text={to} /></Act>
  );
}
