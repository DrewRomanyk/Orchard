import { useEffect, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Becomes, FinishPullRequest, KindAction, LeavePullRequest, LeftBranch, Project, PullRequest, Sends, SendPullRequest, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Decide } from "../frame/Bar.tsx";
import { seen } from "../text/inert.ts";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, Field, More, OldWords, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { heard } from "../ui/points.ts";
import { same, useShown, type Names } from "../ui/shown.ts";
import { fromWord } from "../ui/kinds.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { actsMore, actsThen, checkWord, count, list, short, withoutOf } from "../ui/words.ts";
import { delivered } from "./Drop.tsx";
import { Files } from "./Files.tsx";
import { StopIt, Theirs } from "./Wish.tsx";

const HEAD = "pull-request";
const Name = ({ of }: { of: string }) => <code><Inert text={of} /></code>;

interface Looking {
  /** What would be sent next is open: the one that it would take the place of. That stands in the address. */
  looking: string | undefined;
  look: (at: string | undefined) => void;
}

/** What the address says for a new one in place of this one. So it opens nothing for the next one that stops halfway. */
const anew = ({ shown }: SentPullRequest) => `${shown.id}.${shown.tries}`;

/** The way of a finished task to GitHub: what would be sent, the tap that sends it, and what became of it. */
export function PullRequestPart({ task, project, quiet = false, next, ...open }: Looking & {
  /** The page shows already what is there. */
  quiet?: boolean;
  task: Task; project: Project | undefined; next: ReactNode;
}) {
  const result = delivered(task);
  const may = task.stage === "on_its_way" && result !== undefined && !task.plan.merged.includes(result);
  const sent = task.pullRequest;
  const box = (inside: ReactNode) => (
    <section aria-labelledby={HEAD} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id={HEAD} tabIndex={-1} className="sr-only">Pull request</h2>
      {inside}
    </section>
  );
  if (sent) {
    return box(
      <>
        <Sent task={task} project={project} sent={sent} result={result} may={may} next={next} quiet={quiet} {...open} />
        {sent.notLinked && <p className="text-muted-foreground">Orchard does not follow it under this task yet. It looks for it again by itself.</p>}
      </>,
    );
  }
  if (!may || !project) return null;
  if (!project.upstream) {
    return <p id={HEAD} tabIndex={-1} className="text-muted-foreground">To open a pull request for this task from here, name the repository on GitHub in <a className="text-primary" href={href(["projects", project.id, "settings"])}>the settings of the project</a>.</p>;
  }
  return box(<Proposal task={task} project={project} next={next} />);
}

function Branches({ all, now }: { all: LeftBranch[]; now: boolean }) {
  if (!all.length) return null;
  return (
    <div className="note">
      <p><b>{now ? "This may stay at GitHub" : "This may still be at GitHub"}</b> from what you sent before. Orchard removes nothing there, so remove it yourself if nobody should read it:</p>
      <ul className="pl-4.5">{all.map((one) => <li key={`${one.host} ${one.repository} ${one.branch}`}><Name of={one.branch} /> at <Name of={one.repository} /></li>)}</ul>
    </div>
  );
}

const NAMES: Record<keyof Sends, string> = {
  resultId: "the accepted result", host: "the host", repository: "the repository", public: "who can read the repository", internal: "who can read the repository",
  base: "the branch it is for", branch: "the name of its branch", parent: "the commit it starts from", author: "the author", credit: "the last line of the commit",
  programs: "the files that GitHub can run", notPassed: "the checks that had not passed", onto: "the pull request that it goes onto", joined: "what came in from the base branch",
  becomes: "how it is opened and followed, and what happens by itself",
};
/** One action less that can happen by itself is no change to whoever agrees to it. */
const becomesChanged = (was: Sends["becomes"], now: Sends["becomes"]) =>
  !same({ ...was, byItself: [] }, { ...now, byItself: [] }) || actsMore(was?.byItself ?? [], now?.byItself ?? []) ? NAMES.becomes : undefined;
const sendsChanged = (was: Sends, now: Sends) => [...new Set((Object.keys(NAMES) as (keyof Sends)[])
  .filter((name) => (name === "becomes" ? becomesChanged(was[name], now[name]) : !same(was[name], now[name]))).map((name) => NAMES[name]))].join(", ") || undefined;

/** What the owner chose for the kind counts as soon as this is there. So whatever a rule does then is a part of the tap. */
function Counts({ of: { title, byItself }, follows }: { of: Becomes; follows: string }) {
  return (
    <p>
      {follows} What you allowed in this project for “<Inert text={title} />” counts for it at once.
      {byItself.length > 0 && <> <b><Inert text={actsThen(byItself)} /></b></>}
    </p>
  );
}

/** What the owner changed about how its kind opens it, and what they should know of that. */
function Opening({ of: { from, title, says, unsure, risk }, place }: { of: KindAction; place: string }) {
  const own = from.title ?? from.says;
  return (
    <>
      {own && <p><b><Inert text={title} />:</b> <Inert text={says} /> <span className="text-sm text-muted-foreground">{fromWord(own, place)}</span></p>}
      {unsure && <p className="note"><b><Inert text={unsure} /></b></p>}
      {risk && <p className="text-muted-foreground"><Inert text={risk} /></p>}
    </>
  );
}

const readers = (sends: Sends) => (sends.public ? "Everybody can read it." : sends.internal ? "Everybody in the company that owns it can read it." : "It is private.");

/** What the owner wrote for one result. What they left alone is what Orchard proposes. */
interface Written { about: string; title?: string; text?: string; draft?: boolean; oldTitle?: string; old?: string }

/**
 * What would be sent, with what the owner changed about it. With `accepting` it is what this result would send once it is
 * accepted. Nothing is asked while `on` is false. `tested` is what they say that they tried themselves.
 */
export function useProposal(task: Task, project: Project | undefined, { accepting, on = true, tested = "" }: { accepting?: string; on?: boolean; tested?: string } = {}) {
  const host = useHost();
  const path = on ? paths.read.pullRequest(task.id, accepting) : undefined;
  const { value: of, refusal } = useRead(path);
  const [asking, setAsking] = useState(false);
  const again = () => { if (!path || asking) return; setAsking(true); void host.again(path).finally(() => setAsking(false)); };
  // Asking GitHub takes a while, so no event does it. This is all that Orchard itself knows of it. The words of a
  // failure are not in it: the question itself can change them, and would be asked without end.
  const { shown: tried, state, stands, changed } = task.pullRequest ?? {};
  const rests = JSON.stringify([accepting ?? delivered(task), task.wish?.id, tried, state, stands, changed, project?.upstream?.host, project?.upstream?.repository, project?.upstream?.branch]);
  const asked = useRef(rests);
  useEffect(() => {
    if (asked.current === rests) return;
    asked.current = rests;
    if (path) void host.again(path);
  }, [host, path, rests]);
  const key = `send ${task.id}`;
  const [kept, keep] = useDraft<Written>(key);
  if (!of) return { of, refusal, asking, again, key };
  const { sends } = of;
  const written: Written = !kept || kept.about === sends.resultId ? { ...kept, about: sends.resultId }
    : { about: sends.resultId, ...(kept.draft !== undefined && { draft: kept.draft }), oldTitle: kept.title ?? kept.oldTitle ?? "", old: kept.text ?? kept.old ?? "" };
  const place = `${sends.host}/${sends.repository}`;
  // What the owner fixed for this place stands here, whatever was written before.
  const always = (name: string) => (of.create?.fixed.some((one) => one.name === name) ? `It is always this, ${fromWord(of.create.from[`with.${name}`], place)}.` : undefined);
  const withTested = (text: string) => (tested ? `${text.trimEnd()}\n\n**What the owner tested**\n\n${tested}\n` : text);
  const word = (name: "title" | "text", from: Pick<PullRequest, "title" | "text"> = of) =>
    (always(name) ? undefined : written[name]) ?? (name === "text" && !always(name) ? withTested(from.text) : from[name]);
  // The text belongs to the pull request, and with `onto` that is there already.
  const [title, text] = [word("title"), sends.onto ? "" : word("text")];
  const draft = !sends.onto && ((always("draft") ? undefined : written.draft) ?? of.draft ?? false);
  const { wish } = of;
  const problem = title.trim() === of.title ? of.titleProblem : undefined;
  return {
    of, refusal, asking, again, key, written, always, title, text, draft, problem, place,
    write: (next: Partial<Written>) => keep({ ...written, ...next }),
    /** Whether an agent wrote what stands there now. */
    theirs: (name: "title" | "text") => wish !== undefined && wish.gave.includes(name) && word(name) === (name === "text" ? withTested(of.text) : of.title),
    /** Orchard's own proposal in the place of what an agent asked for. */
    takeOwn: () => wish && keep({ ...written, title: wish.ownTitle, ...(!sends.onto && { text: withTested(wish.ownText), draft: wish.ownDraft }) }),
    off: !title.trim() ? "Write a title first." : problem ? "Change the title first." : seen(title) !== title ? "Take the signs that one cannot see out of the title first." : undefined,
    /** What the tap sends, from what was read. */
    body: (was: Read) => ({ sends: was.sends, ...(was.instead && { instead: was.instead }), ...(was.wish !== undefined && { wish: was.wish }), title: word("title", was).trim(), text: was.sends.onto ? "" : word("text", was), ...(draft && { draft }) }),
  };
}
type Prepared = ReturnType<typeof useProposal>;
type Ready = Extract<Prepared, { written: Written }>;
export const isReady = (one: Prepared): one is Ready => one.of !== undefined;

export const SENDS: Names<Read> = {
  sends: sendsChanged, instead: "how far the earlier one came", changes: "the files", leaves: "the branches that stay there",
  title: "the title that is proposed", text: "the text that is proposed", wish: "what somebody asked for", programsUnsure: "whether GitHub takes such files from you", mergedUnsure: "whether what was merged before is still there",
};

/** Why nothing can be sent now, with a way to ask again. */
export function NotNow({ of: { refusal, asking, again }, children }: { of: Prepared; children?: ReactNode }) {
  if (!refusal) return <p className="text-muted-foreground" role="status" aria-busy="true">Asking GitHub what is there. Nothing is sent.</p>;
  return (
    <div className="note grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <p>{children}<Inert text={refusal.message} /></p>
      <Button variant="outline" aria-disabled={asking} onClick={again}>Look again</Button>
      <p className="text-muted-foreground empty:hidden" role="status">{asking && "Asking GitHub…"}</p>
    </div>
  );
}

function Proposal({ task, project, sent, next, leave }: { task: Task; project: Project; sent?: SentPullRequest; next: ReactNode; leave?: () => void }) {
  const one = useProposal(task, project);
  const change = useChange();
  // Up here, so that what the owner read is still known after a refusal in between.
  const shown = useShown<Read>(one.of && factsOf(one.of), SENDS);
  if (!isReady(one)) return <><NotNow of={one} />{leave && <Button variant="outline" className="justify-self-start" onClick={leave}>Not now</Button>}</>;
  const { sends } = one.of;
  return (
    <>
      <WhatGoes task={task} one={one} busy={change.busy} again={sent?.resultId === sends.resultId && !sent.onto && sent.allowedBy === undefined} />
      <Decide next={next}>
        {leave && <Button variant="outline" onClick={leave}>Not now</Button>}
        <Act look="go" change={change} shown={shown} off={one.off} late="Still asking GitHub…" onAct={(was) =>
          void change.send<Task, SendPullRequest>(paths.task(task.id) + "/pull-request", one.body(was), {
            say: "Orchard is sending it", shows: paths.read.task(task.id), sent: one.key, focus: HEAD, ...(leave && { next: leave }),
          })}>{sends.onto ? `Send it to #${sends.onto}` : one.draft ? "Open it as a draft" : "Open the pull request"}</Act>
      </Decide>
    </>
  );
}

export type Read = Pick<PullRequest, "sends" | "changes" | "leaves" | "title" | "text"> & { instead: PullRequest["instead"]; wish: string | undefined; programsUnsure: boolean; mergedUnsure: boolean };
export const factsOf = ({ sends, instead, wish, changes, leaves, title, text, programsUnsure, mergedUnsure }: PullRequest): Read => ({ sends, instead, wish: wish?.id, changes, leaves, title, text, programsUnsure: programsUnsure === true, mergedUnsure: mergedUnsure === true });

/** Where one reads it, if that is at the host that Orchard sent it to. */
export const addressOf = (sent: SentPullRequest | undefined) => (sent?.address?.startsWith(`https://${sent.host}/`) ? sent.address : undefined);

/** What stands at GitHub and that a later commit does not change. It was written for what was sent before. */
function Stays({ number, says, address }: { number: number; says: { title: string; text: string }; address: string | undefined }) {
  const there = `#${number} on GitHub`;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3" aria-labelledby="stays-there">
      <h3 id="stays-there" className="font-semibold">Title and text of #{number}</h3>
      <p>
        <b>They stay as they are. Look if they still fit what you send now.</b> You can change them
        at {address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{there}</a> : there}.
      </p>
      <Said by="Title now"><p><Inert text={says.title} /></p></Said>
      {says.text.trim() ? <Said by="Text now"><Doc text={says.text} top={5} /></Said> : <p className="text-muted-foreground">It has no text.</p>}
    </section>
  );
}

/** What goes where, as whom, and who can read it there. */
export const Goes = ({ of: { of: { sends }, title } }: { of: Ready }) => (
  <>{sends.onto ? <>A commit onto #{sends.onto}</> : <>“<Inert text={title} />”</>} goes to <Name of={sends.repository} /> as <Inert text={sends.author} />. {readers(sends)}</>
);

/**
 * Whether that line says all there is to know before the tap. It names whatever `WhatGoes` says beside the line, so
 * something new there needs its place here.
 */
export function goesPlainly(task: Task, { of, written, problem, title, text }: Ready): boolean {
  const { sends, leaves } = of;
  return !of.wish && !problem && !leaves.length && !sends.programs.length && !of.programsUnsure && !sends.notPassed.length && !of.mergedUnsure && of.conflicts?.length === 0
    && !sends.becomes?.byItself.length && !(sends.onto && of.stays) && !written.old && !written.oldTitle && !withoutOf(task.phaseDetails) && !(of.instead && task.pullRequest?.state === "half")
    && seen(title) === title && seen(text) === text && !text.includes("<!--");
}

/**
 * Everything that would leave the computer. In front stands where it goes and as whom, what is in the way and what to know
 * before it. Title, text, files and the commit open from one line.
 */
export function WhatGoes({ task, one, busy, again = false }: { task: Task; one: Ready; busy: boolean; again?: boolean }) {
  const { of, written, always, theirs, title, text, draft, problem, place, write } = one;
  const { sends, changes, leaves, instead } = of;
  const { onto, becomes } = sends;
  const without = withoutOf(task.phaseDetails);
  const says = text.includes("**Not done:**");
  const own = of.create?.from["starts.text"];
  const whose = theirs("text") ? "An agent wrote this, and nobody checked it. Orchard took words apart that would do something on GitHub. What you write yourself is sent as it is."
    : again ? `It is what you sent before${of.text.startsWith("It comes after #") ? ", and the first line names the pull request that it comes after" : ""}. It is sent as it is.`
    : own ? `It begins with your own words, ${fromWord(own, place)}. It is sent as it is.`
    : "Orchard took words apart that would do something on GitHub, such as close an issue. What you write yourself is sent as it is.";
  const [locked, lockedText, lockedDraft] = [always("title"), always("text"), always("draft")];
  return (
    <>
      {instead && task.pullRequest?.state === "half" && <p className="note">It takes the place of the one that did not get to the end.</p>}
      {of.wish && <Theirs wish={of.wish} own={one.takeOwn} busy={busy} />}
      {problem && <p className="note bad"><Inert text={problem} /></p>}
      <Branches all={leaves} now />
      {(sends.programs.length > 0 || of.programsUnsure) && (
        <div className="note">
          {sends.programs.length > 0 && (
            <>
              <p><b>GitHub can run {sends.programs.length === 1 ? "this file" : "these files"} as soon as {sends.programs.length === 1 ? "it is" : "they are"} there,</b> before anybody merges:</p>
              <ul className="pl-4.5">{sends.programs.map((name) => <li key={name}><Name of={name} /></li>)}</ul>
            </>
          )}
          {of.programsUnsure && <p>This changes workflow files. GitHub takes those only from some sign-ins, and did not say whether from yours. If not, it refuses the branch.</p>}
        </div>
      )}
      {without && <p className="note"><b>You accepted it<Inert text={without} />.</b>{!onto && ` The text ${says ? "says so" : "does not say so"}.`}</p>}
      {sends.notPassed.length > 0 && <p className="note"><b>{count(sends.notPassed.length, "check")} had not passed when you accepted it:</b> <Inert text={list(sends.notPassed.map((c) => `${c.name} (${checkWord[c.state].toLowerCase()})`))} />.</p>}
      {of.mergedUnsure && <p className="note"><b>Orchard cannot tell whether everything that was merged before is still in <Name of={sends.base} />.</b> Others changed the same lines since.</p>}
      {of.conflicts?.length !== 0 && <Conflicts of={of} />}
      <Unseen title={title} text={text} clear={() => write({ title: seen(title), text: seen(text) })} />
      {becomes && becomes.byItself.length > 0 && <Counts of={becomes} follows={onto ? "Orchard follows it under this task." : "From then on Orchard follows it under this task."} />}
      {written.oldTitle && <OldWords words={{ about: written.about, text: written.title ?? "", old: written.oldTitle }} set={({ text }) => write({ ...(text !== undefined && { title: text.replaceAll("\n", " ") }), oldTitle: "" })} />}
      {!onto && written.old && <OldWords words={{ about: written.about, text: written.text ?? "", old: written.old }} set={({ text, old }) => write({ ...(text !== undefined && { text }), old: old ?? "" })} />}
      {onto && of.stays && <Stays number={onto} says={of.stays} address={addressOf(task.pullRequest)} />}
      <More title={(
        <span className="font-normal"><Goes of={one} /></span>
      )}>{() => (
        <>
          <Field label={onto ? "First line of the commit" : "Title"} hint={`${theirs("title") ? "An agent wrote this. " : ""}${locked ?? (onto ? theirs("title") ? "Say in it what changed." : "It starts with what a worker wrote about its result. Say in it what changed." : "It is also the first line of the commit.")}`}>
            {(ids) => <input {...ids} value={title} readOnly={busy || locked !== undefined} autoComplete="off" onChange={(e) => write({ title: e.target.value })} />}
          </Field>
          {!onto && <Field label="Text" hint={lockedText ?? whose}>
            {(ids) => <Textarea {...ids} rows={9} value={text} readOnly={busy || lockedText !== undefined} onChange={(e) => write({ text: e.target.value })} />}
          </Field>}
          {!onto && of.textDoes && text === of.text && <p className="note"><Inert text={of.textDoes} /></p>}
          {!onto && (
            <div>
              <Tick checked={draft} disabled={busy || lockedDraft !== undefined} onTick={(is) => write({ draft: is })}>As a draft</Tick>
              <p className="text-sm text-muted-foreground">GitHub merges no draft. You can say there later that it is ready. {lockedDraft}</p>
            </div>
          )}
          <Facts rows={[
            ["Goes to", <><Name of={sends.repository} /> at <Inert text={sends.host} /></>],
            ["For", <Name of={sends.base} />],
            [onto ? "Branch" : "New branch", <Name of={sends.branch} />],
            ["Author", <><Inert text={sends.author} /> <span className="text-muted-foreground">as your git says{sends.public ? ", for everybody to read" : ""}</span></>],
            ["Last line", <Inert text={sends.credit} />],
            [onto ? "On top of" : "Starts from", <code>{short(sends.parent)}</code>],
            ...(sends.joined ? [["Brings in", <><Name of={sends.base} /> up to <code>{short(sends.joined)}</code>. The files below are all that this task changes on top of that.</>] as [string, ReactNode]] : []),
          ]} />
          <Files changes={changes} closed />
          {of.conflicts?.length === 0 && <Conflicts of={of} />}
          {becomes && becomes.byItself.length === 0 && <Counts of={becomes} follows={onto ? "Orchard follows it under this task." : "From then on Orchard follows it under this task."} />}
          {of.create && <Opening of={of.create} place={place} />}
          <p className="text-muted-foreground">It goes as one commit, as you on GitHub{becomes?.opens && <>, and its kind “<Inert text={becomes.title} />” opens the pull request</>}. That may start programs there with the secrets of the repository, before anybody merges. Orchard cannot take it back, and neither the mails about it.{becomes ? "" : " Orchard merges nothing."}</p>
        </>
      )}</More>
    </>
  );
}

const MOST = 5;

/** What GitHub would say only after the tap. It holds nothing back, so it is none of the facts that the tap compares. */
function Conflicts({ of: { sends, conflicts, baseReadAt } }: { of: PullRequest }) {
  if (conflicts?.length === 0) {
    return <p className="text-sm text-muted-foreground">No file conflicts with <Name of={sends.base} />, which Orchard read last: <When at={baseReadAt} />. That does not prove that both work together.</p>;
  }
  const one = conflicts?.length === 1;
  return (
    <div className="note">
      {conflicts ? (
        <>
          <p><b>{sends.onto ? <><Name of={sends.base} /> has</> : <>Since this task started, <Name of={sends.base} /> got</>} other changes that do not fit together with it,</b> in {one ? "this file" : "these files"}:</p>
          <ul className="pl-4.5">{conflicts.slice(0, MOST).map((name) => <li key={name}><Name of={name} /></li>)}</ul>
          {conflicts.length > MOST && <p>And in {count(conflicts.length - MOST, "more file")}.</p>}
          <p>You can still send it{sends.onto ? "" : ": GitHub opens the pull request"}, but nobody can merge {sends.onto ? <>#{sends.onto}</> : "it"} there until somebody has decided what should become of {one ? "it" : "them"}. GitHub calls that a conflict.</p>
        </>
      ) : <p><b>Nobody knows whether this fits together with <Name of={sends.base} />,</b> because git could not tell. You can still send it. If it does not fit, GitHub says so, and somebody has to solve that before the merge.</p>}
      <p className="text-sm text-muted-foreground">Orchard last read <Name of={sends.base} />: <When at={baseReadAt} />.</p>
    </div>
  );
}

/** An agent wrote the first text. A field shows neither signs without a width nor what GitHub leaves out. */
export function Unseen({ title, text, clear }: { title: string; text: string; clear: () => void }) {
  const lines = [title, ...text.split("\n")].filter((line) => seen(line) !== line);
  return (
    <>
      {lines.length > 0 && (
        <div className="note bad">
          <p><b>It has signs that one cannot see.</b> {seen(title) !== title ? "Orchard sends no title with them." : "They would go out too."} Here they are marked:</p>
          <ul className="pl-4.5">{lines.slice(0, MOST).map((line, i) => <li key={i}><Inert text={line} /></li>)}</ul>
          {lines.length > MOST && <p>And in {count(lines.length - MOST, "more line")}.</p>}
          <Button variant="outline" className="mt-2" onClick={clear}>Take them out</Button>
        </div>
      )}
      {text.includes("<!--") && <p className="note bad"><b>GitHub does not show what stands behind <code>{"<!--"}</code>.</b> It goes out all the same, and whoever can read the repository can get it.</p>}
    </>
  );
}

function Sent({ task, project, sent, result, may, next: coming, quiet, looking, look }: Looking & { next: ReactNode; quiet: boolean; task: Task; project: Project | undefined; sent: SentPullRequest; result: string | undefined; may: boolean }) {
  // The Host puts it together from the place. Nothing else of an answer becomes a link.
  const address = addressOf(sent);
  const problem = sent.problem && <p className={sent.state === "half" ? "note bad" : "note"}><Inert text={sent.problem} /></p>;
  const own = result === sent.resultId;
  // An open one has what was accepted then. A closed one can be followed by another one for the same result.
  const next = may && sent.state === "opened" && (!own || sent.stands === "closed");
  if ((next || (sent.state === "half" && may)) && looking === anew(sent) && project) return <>{problem}<Proposal task={task} project={project} sent={sent} next={coming} leave={() => { look(undefined); focusOn(HEAD); }} /></>;
  const merged = task.plan.merged.includes(sent.resultId);
  // Somebody says so, and a no of somebody else holds. The part for the merge names both, for the result of now.
  const against = heard(task.plan.words, { resultId: sent.resultId, flag: task.plan.flag }, "merged").some((word) => word.reached);
  const into = project && project.base !== sent.base ? "the base branch of the project" : <Name of={sent.base} />;
  const named = <>#{sent.number} at <Inert text={sent.repository} /></>;
  const link = address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{named}</a> : named;
  return (
    <>
      {sent.state === "sending" && <p role="status">Orchard is sending it to <Name of={sent.repository} />. This page says how it went.</p>}
      {sent.state === "half" && <p><b>It did not get to the end.</b>{sent.onto && <> It is a later commit for {link}.</>}{sent.letBe && " You left it as it is."}</p>}
      {sent.state === "opened" && !quiet && (
        <p><b>{sent.stands === "merged" ? "Merged on GitHub:" : sent.stands === "closed" ? "Closed:" : "Opened:"}</b> {link}</p>
      )}
      {problem}
      {merged ? <p><b>{own ? "Your work" : "What you sent"} is in {into}.</b></p>
        : sent.state === "opened" && (
          <p className="text-muted-foreground empty:hidden">
            {against ? <>It is said to be in {into}, but somebody said no to that, and a no holds.{own && " Below stands who said what."}</>
              : sent.stands === "merged" ? <>GitHub says so, but Orchard has not found your work in <Name of={sent.base} />. That can take a minute. It cannot tell if somebody changed the pull request first, or merged it somewhere else.{own && " If your work is in, say so below, under “Say it by hand”."}</>
              : sent.stands === "closed" ? "It was closed without a merge."
              : may && own && (sent.changed
                ? "If you merge it on GitHub, choose “Create a merge commit”. Orchard sees no other kind once somebody changed the pull request."
                : "Merge it on GitHub, in whichever way you like. Orchard sees it by itself.")}
          </p>
        )}
      {(!merged || !own) && sent.state !== "sending" && <Since task={task} sent={sent} result={result} />}
      <More title="What was sent" open={!quiet && sent.state !== "half"}>{() => <Facts rows={[
        [sent.onto ? "Last commit" : "Title", <Inert text={sent.title} />],
        ["Branch", <><Name of={sent.branch} /> for <Name of={sent.base} /></>],
        ["Commit", <code>{short(sent.commit)}</code>],
        [sent.allowedBy ? "Sent" : "You sent it", <><When at={sent.sentAt} />{sent.draft && ", as a draft"}</>],
      ]} />}</More>
      {sent.allowedBy && <p className="text-muted-foreground"><b>Orchard sent it without your tap.</b> You allowed that for this project: <Inert text={sent.allowedBy} /></p>}
      {sent.wish && <StopIt task={task} wish={sent.wish} />}
      <Branches all={sent.left} now={false} />
      {next && project && (
        <Decide next={coming}>
          <Button onClick={() => { look(anew(sent)); focusOn(HEAD); }}>{sent.stands === "open" ? "Send the later result…" : "Open another pull request…"}</Button>
        </Decide>
      )}
      {sent.state === "half" && may && <Finish task={task} sent={sent} own={own} anew={() => { look(anew(sent)); focusOn(HEAD); }} />}
    </>
  );
}

/** What reopening leaves at GitHub, for the owner to read before that tap. */
export function StaysSent({ task, sent }: { task: Task; sent: SentPullRequest }) {
  const address = addressOf(sent);
  const named = <>#{sent.number} at <Inert text={sent.repository} /></>;
  const link = address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{named}</a> : named;
  if (task.plan.merged.includes(sent.resultId) || sent.stands === "merged") {
    return <p className="note"><b>What was merged with {link} stays in <Name of={sent.base} />.</b> What you accept next needs another pull request.</p>;
  }
  if (sent.state === "sending") {
    return <p className="note"><b>Orchard is sending what you accepted to <Name of={sent.repository} /> right now.</b> Reopening does not stop that. What you accept next can be sent after it.</p>;
  }
  if (sent.state === "half") {
    return <p className="note"><b>The pull request did not get to the end, and “Finish” ends with this.</b> What is at GitHub already stays there. What you accept next can be sent in its place.</p>;
  }
  if (sent.stands === "closed") return <p className="note"><b>The pull request {link} stays closed.</b> What you accept next can go into another one.</p>;
  return (
    <p className="note">
      <b>The pull request {link} stays open with what you sent.</b> Somebody can still merge it.{" "}
      {sent.changed ? "What you accept next cannot go onto it, because somebody changed it. Close it on GitHub first. Then Orchard can open another one." : "What you accept next can go onto it."}
    </p>
  );
}

/** What happened to the task since, if it matters for what was sent. */
function Since({ task, sent, result }: { task: Task; sent: SentPullRequest; result: string | undefined }) {
  const half = sent.state === "half";
  if (task.stage === "dropped") {
    return <p>This task is dropped. {half ? "Orchard sends nothing more of it." : sent.stands === "open" && "The pull request was open when Orchard looked last. Close it on GitHub if nobody should merge it."}</p>;
  }
  if (result === undefined) return <p>The work on this task goes on. {half ? "What is accepted next can be sent then." : "The pull request has what was accepted before."}</p>;
  if (result !== sent.resultId) return <p>A later result is accepted since. {half ? "So this one goes no further."
    : sent.stands !== "open" ? "The pull request had the older one."
    : sent.changed ? "Orchard does not send it there, because somebody changed the pull request. Close that on GitHub first. Then Orchard can open another one."
    : "The pull request has the older one."}</p>;
  return null;
}

function Finish({ task, sent, own, anew }: { task: Task; sent: SentPullRequest; own: boolean; anew: () => void }) {
  const change = useChange();
  const { shown: which, problem, becomes } = sent;
  const shown = useShown({ which, problem, becomes }, { which: "the pull request", problem: "how far it came", becomes: becomesChanged });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {own && <p>Finish looks at GitHub first and sends only what is missing, with the title and text {sent.allowedBy ? "that it began with" : "you agreed to"}.</p>}
      {own && becomes && <Counts of={becomes} follows="Orchard follows it under this task once it is there." />}
      <Decide>
        {!sent.letBe && <Act change={change} shown={shown} second={own} onAct={(was) =>
          void change.send<Task, LeavePullRequest>(paths.task(task.id) + "/pull-request/leave", { shown: was.which, problem: was.problem ?? "" }, {
            say: "It does not wait for you any more", shows: paths.read.task(task.id), focus: HEAD,
          })}>Leave it</Act>}
        <Button variant={own ? "outline" : "default"} onClick={anew}>Send it anew…</Button>
        {own && <Act look="go" change={change} shown={shown} late="Still asking GitHub…" onAct={(was) =>
          void change.send<Task, FinishPullRequest>(paths.task(task.id) + "/pull-request/finish", { shown: was.which, byItself: was.becomes?.byItself ?? [] }, {
            say: "Orchard goes on with it", shows: paths.read.task(task.id), focus: HEAD,
          })}>Finish</Act>}
      </Decide>
      {!sent.letBe && <p className="text-sm text-muted-foreground">If you leave it, it does not wait for you any more. What is at GitHub stays there{own && ", and you can still finish it"}.</p>}
    </div>
  );
}
