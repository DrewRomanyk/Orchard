import { useEffect, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Becomes, DeclineWish, FinishPullRequest, KindAction, LeavePullRequest, LeftBranch, LetRuleCount, Project, PullRequest, PutWishAway, SaidNo, Sends, SendPullRequest, SentPullRequest, Task, Wish, WishBy, WishToSend } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { seen } from "../text/inert.ts";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, Field, OldWords, Quote, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { heard } from "../ui/points.ts";
import { same, useShown, type Shown } from "../ui/shown.ts";
import { fromWord } from "../ui/kinds.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { actsMore, actsThen, checkWord, count, list, short, withoutOf } from "../ui/words.ts";
import { Rows, type Opens } from "./Artifacts.tsx";
import { delivered } from "./Drop.tsx";
import { Files } from "./Files.tsx";

const HEAD = "pull-request";
const Name = ({ of }: { of: string }) => <code><Inert text={of} /></code>;

interface Looking {
  /** What would be sent is open: "1" for the first one, or the one that it would take the place of. That stands in the address. */
  looking: string | undefined;
  look: (at: string | undefined) => void;
}

/** What the address says for a new one in place of this one. So it opens nothing for the next one that stops halfway. */
const anew = ({ shown }: SentPullRequest) => `${shown.id}.${shown.tries}`;

/** The way of a finished task to GitHub: what would be sent, the tap that sends it, and what became of it. */
export function PullRequestPart({ task, project, chosen, open: openOne, to, ...open }: Looking & Opens & { task: Task; project: Project | undefined }) {
  const result = delivered(task);
  const may = task.stage === "on_its_way" && result !== undefined && !task.plan.merged.includes(result);
  const without = withoutOf(task.phaseDetails);
  const sent = task.pullRequest;
  if (sent) {
    return (
      <Card>
        <Sent task={task} project={project} sent={sent} result={result} may={may} {...open} />
        {sent.notLinked && <p className="text-muted-foreground">Orchard does not follow it under this task yet. It looks for it again by itself.</p>}
        <Rows of={task.artifacts.filter(({ artifact }) => artifact.id === sent.artifactId)} chosen={chosen} open={openOne} to={to} />
        {task.wish && open.looking === undefined && <Asked task={task} wish={task.wish} />}
        {task.saidNo && open.looking === undefined && <No task={task} no={task.saidNo} />}
      </Card>
    );
  }
  const asked = <>{task.wish && <Asked task={task} wish={task.wish} />}{task.saidNo && <No task={task} no={task.saidNo} />}</>;
  if (!may && (task.wish || task.saidNo)) return <Card>{asked}</Card>;
  if (!may || !project) return null;
  if (!project.upstream) {
    return <p id={HEAD} tabIndex={-1} className="text-muted-foreground">To open a pull request for this task from here, name the repository on GitHub in <a className="text-primary" href={href(["projects", project.id, "settings"])}>the settings of the project</a>.</p>;
  }
  if (open.looking) return <Card><Proposal task={task} project={project} look={open.look} /></Card>;
  return (
    <Card>
      {asked}
      <p>{without ? <>This task is accepted<Inert text={without} />.</> : "Everything of this task is accepted."} Orchard can send it to <Name of={project.upstream.repository} /> as one commit on a branch of its own.</p>
      <Button className="justify-self-start" onClick={() => { open.look("1"); focusOn(HEAD); }}>Open a pull request…</Button>
      <p className="text-sm text-muted-foreground">First you see all that would be sent. None of it leaves this computer before you send it.</p>
    </Card>
  );
}

const WHO: Record<Exclude<WishBy, "rule">, string> = { agent: "The agent that worked on this", lead: "The Lead" };

/** What somebody else wants to open. It only says so. What would leave is in the form, where the owner reads all of it. */
function Asked({ task, wish: { id, by, state, why, problem, allowed, at } }: { task: Task; wish: Wish }) {
  const change = useChange();
  const shown = useShown({ id }, { id: "what is out of date" });
  const old = state === "old";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-b border-border pb-3" role="group" aria-label="Asked for">
      <p>
        <b>{by === "rule" ? "By your rule, Orchard would open a pull request for this." : `${WHO[by]} ${old ? "asked" : "asks"} for a pull request.`}</b> <span className="text-sm text-muted-foreground"><When at={at} /></span>
      </p>
      {why && <p>The reason given: <Quote text={why} /></p>}
      {problem && <p className="note"><b>{old ? "It is out of date, so nobody can send it." : "It waits for you, although your rule covers it."}</b> <Inert text={problem} /></p>}
      {!old && !problem && (
        <p className="text-muted-foreground">
          {allowed ? "You allowed this for the project. Orchard opens it as soon as you accepted everything, unless something speaks against it."
            : state === "waits" ? "Nothing leaves this computer. You decide once everything of the task is accepted."
            : "Nothing has left this computer. What it proposes is in the form below, before you send it."}
        </p>
      )}
      {old ? (
        <Act change={change} shown={shown} onAct={(was) => void change.send<Task, PutWishAway>(paths.task(task.id) + "/wish/put-away", { wish: was.id }, {
          say: "It is put away", shows: paths.read.task(task.id), focus: HEAD,
        })}>Put it away</Act>
      ) : (
        <>
          <Decline task={task} wish={id} />
          <p className="text-sm text-muted-foreground">{HOLDS}</p>
        </>
      )}
      {old && <p className="text-sm text-muted-foreground">That only takes it off this page.</p>}
    </div>
  );
}

const HOLDS = "A no holds for this task: no rule of yours opens a pull request for it, whatever comes later, until you send one yourself or let the rule count here again. An agent can ask again once you accepted something new, and that waits for your tap.";

/** The same no for what waits and for what a rule is just sending. */
function Decline({ task, wish }: { task: Task; wish: string }) {
  const change = useChange();
  const shown = useShown({ wish }, { wish: "what was asked for" });
  return <Act change={change} shown={shown} onAct={(was) => void change.send<Task, DeclineWish>(paths.task(task.id) + "/wish/decline", { wish: was.wish }, {
    say: "No rule opens it", shows: paths.read.task(task.id), focus: HEAD,
  })}>No, do not open it</Act>;
}

/** What the no of the owner still does, and how it ends. */
function No({ task, no: { id, at, rule, says } }: { task: Task; no: SaidNo }) {
  const change = useChange();
  const shown = useShown({ id, rule }, { id: "what you said no to", rule: "your rule" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-b border-border pb-3" role="group" aria-label="Your no">
      <p><b>You said no to a pull request for this task.</b> <span className="text-sm text-muted-foreground"><When at={at} /></span></p>
      <p className="text-muted-foreground">{HOLDS}</p>
      {rule !== undefined && says && (
        <>
          <p>The rule of the project: <Inert text={says} /></p>
          <Act change={change} shown={shown} onAct={(was) => void change.send<Task, LetRuleCount>(paths.task(task.id) + "/wish/let-rule-count", { no: was.id, rule: was.rule ?? 0 }, {
            say: "The rule counts here again", shows: paths.read.task(task.id), focus: HEAD,
          })}>Let the rule count here again</Act>
          <p className="text-sm text-muted-foreground">Then it is for what you accept or somebody asks for from then on. What is accepted already still waits for your tap.</p>
        </>
      )}
    </div>
  );
}

/** Whose words stand in the form, so that nobody takes them for Orchard’s. */
function Theirs({ wish: { by, gave, why, problem }, own, busy }: { wish: WishToSend; own: () => void; busy: boolean }) {
  const words = ["title", "text"].filter((name) => gave.includes(name)).map((name) => `the ${name}`);
  if (by === "rule") return problem ? <p className="note"><b>Your rule covers this, and it waits for you:</b> <Inert text={problem} /></p> : null;
  return (
    <div className="note grid justify-items-start gap-2">
      <p>
        <b>{WHO[by]} asked for this.</b>{" "}
        {words.length > 0 ? <>What stands here as {list(words)} is its own. Read it before you send it.</> : "The words below are not its own."}
        {gave.includes("draft") && " It also chose whether this is a draft."}
      </p>
      {why && <p>The reason given: <Quote text={why} /></p>}
      {problem && <p><b>Your rule covers this, and it waits for you:</b> <Inert text={problem} /></p>}
      {gave.length > 0 && <Button variant="outline" aria-disabled={busy} onClick={() => { if (!busy) own(); }}>Take Orchard’s proposal instead</Button>}
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <section className={cardVariants()} aria-labelledby={HEAD}>
      <h3 id={HEAD} tabIndex={-1} className="text-lg font-semibold">Pull request</h3>
      {children}
    </section>
  );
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

function Proposal({ task, project, look, sent }: { task: Task; project: Project; look: Looking["look"]; sent?: SentPullRequest }) {
  const host = useHost();
  const path = paths.read.pullRequest(task.id);
  const { value, refusal } = useRead(path);
  const [asking, setAsking] = useState(false);
  const again = () => { setAsking(true); void host.again(path).finally(() => setAsking(false)); };
  // Asking GitHub takes a while, so no event does it. This is all that Orchard itself knows of it. The words of a
  // failure are not in it: the question itself can change them, and would be asked without end.
  const { shown: tried, state, stands, changed } = sent ?? {};
  const rests = JSON.stringify([delivered(task), tried, state, stands, changed, project.upstream?.host, project.upstream?.repository, project.upstream?.branch]);
  const asked = useRef(rests);
  useEffect(() => {
    if (asked.current === rests) return;
    asked.current = rests;
    void host.again(path);
  }, [host, path, rests]);
  // Up here, so that what the owner read is still known after a refusal in between.
  const shown = useShown<Read>(value && factsOf(value), {
    sends: sendsChanged, instead: "how far the earlier one came", changes: "the files", leaves: "the branches that stay there",
    title: "the title that is proposed", text: "the text that is proposed", wish: "what somebody asked for", programsUnsure: "whether GitHub takes such files from you", mergedUnsure: "whether what was merged before is still there",
  });
  const leave = () => { look(undefined); focusOn(HEAD); };
  if (value) return <Proposed task={task} of={value} shown={shown} again={sent?.resultId === value.sends.resultId && !sent.onto && sent.allowedBy === undefined} leave={leave} />;
  if (!refusal) return <p className="text-muted-foreground" role="status" aria-busy="true">Asking GitHub what is there. Nothing is sent.</p>;
  return (
    <>
      <p className="note"><Inert text={refusal.message} /></p>
      <div className="btns">
        <Button variant="outline" aria-disabled={asking} onClick={() => { if (!asking) again(); }}>Look again</Button>
        <Button variant="outline" onClick={leave}>Not now</Button>
      </div>
      <p className="text-muted-foreground empty:hidden" role="status">{asking && "Asking GitHub…"}</p>
    </>
  );
}

type Read = Pick<PullRequest, "sends" | "changes" | "leaves" | "title" | "text"> & { instead: PullRequest["instead"]; wish: string | undefined; programsUnsure: boolean; mergedUnsure: boolean };
const factsOf = ({ sends, instead, wish, changes, leaves, title, text, programsUnsure, mergedUnsure }: PullRequest): Read => ({ sends, instead, wish: wish?.id, changes, leaves, title, text, programsUnsure: programsUnsure === true, mergedUnsure: mergedUnsure === true });

/** Where one reads it, if that is at the host that Orchard sent it to. */
const addressOf = (sent: SentPullRequest | undefined) => (sent?.address?.startsWith(`https://${sent.host}/`) ? sent.address : undefined);

/** What stands at GitHub and that a later commit does not change. It was written for what was sent before. */
function Stays({ number, says, address }: { number: number; says: { title: string; text: string }; address: string | undefined }) {
  const there = `#${number} on GitHub`;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3" aria-labelledby="stays-there">
      <h4 id="stays-there" className="font-semibold">Title and text of #{number}</h4>
      <p>
        <b>They stay as they are. Look if they still fit what you send now.</b> You can change them
        at {address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{there}</a> : there}.
      </p>
      <Said by="Title now"><p><Inert text={says.title} /></p></Said>
      {says.text.trim() ? <Said by="Text now"><Doc text={says.text} top={5} /></Said> : <p className="text-muted-foreground">It has no text.</p>}
    </section>
  );
}

function Proposed({ task, of, shown, again, leave }: { task: Task; of: PullRequest; shown: Shown<Read>; again: boolean; leave: () => void }) {
  const { sends, changes, leaves, instead, wish } = of;
  const { onto, becomes } = sends;
  const key = `send ${task.id}`;
  const [kept, keep] = useDraft<Written>(key);
  const written: Written = !kept || kept.about === sends.resultId ? { ...kept, about: sends.resultId }
    : { about: sends.resultId, ...(kept.draft !== undefined && { draft: kept.draft }), oldTitle: kept.title ?? kept.oldTitle ?? "", old: kept.text ?? kept.old ?? "" };
  // The text belongs to the pull request, and that is there already.
  const place = `${sends.host}/${sends.repository}`;
  // What the owner fixed for this place stands here, whatever was written before.
  const always = (name: string) => (of.create?.fixed.some((one) => one.name === name) ? ` It is always this, ${fromWord(of.create.from[`with.${name}`], place)}.` : undefined);
  const word = (name: "title" | "text", from: Pick<PullRequest, "title" | "text"> = of) => (always(name) ? undefined : written[name]) ?? from[name];
  const [title, text] = [word("title"), onto ? "" : word("text")];
  const draft = !onto && ((always("draft") ? undefined : written.draft) ?? of.draft ?? false);
  const write = (next: Partial<Written>) => keep({ ...written, ...next });
  const change = useChange();
  const problem = title.trim() === of.title ? of.titleProblem : undefined;
  const without = withoutOf(task.phaseDetails);
  const says = text.includes("**Not done:**");
  const own = of.create?.from["starts.text"];
  const theirs = (name: "title" | "text") => wish?.gave.includes(name) && word(name) === of[name];
  const takeOwn = () => {
    if (!wish) return;
    const { ownTitle: title, ownText: text, ownDraft: draft } = wish;
    write({ title, ...(!onto && { text, draft }) });
  };
  const whose = theirs("text") ? "An agent wrote this, and nobody checked it. Orchard took words apart that would do something on GitHub. What you write yourself is sent as it is."
    : again ? `It is what you sent before${of.text.startsWith("It comes after #") ? ", and the first line names the pull request that it comes after" : ""}. It is sent as it is.`
    : own ? `It begins with your own words, ${fromWord(own, place)}. It is sent as it is.`
    : "Orchard took words apart that would do something on GitHub, such as close an issue. What you write yourself is sent as it is.";
  return (
    <>
      <Facts rows={[
        ["Goes to", <><Name of={sends.repository} /> at <Inert text={sends.host} />. <b>{readers(sends)}</b></>],
        ["For", <Name of={sends.base} />],
        ...(onto ? [["Goes onto", <>pull request #{onto}, on top of what you sent before</>] as [string, ReactNode]] : []),
        [onto ? "Branch" : "New branch", <Name of={sends.branch} />],
      ]} />
      {instead && task.pullRequest?.state === "half" && <p className="note">It takes the place of the one that did not get to the end.</p>}
      <Branches all={leaves} now />
      {wish && <Theirs wish={wish} own={takeOwn} busy={change.busy} />}
      {written.oldTitle && <OldWords words={{ about: written.about, text: written.title ?? "", old: written.oldTitle }} set={({ text }) => write({ ...(text !== undefined && { title: text.replaceAll("\n", " ") }), oldTitle: "" })} />}
      <Field label={onto ? "First line of the commit" : "Title"} hint={`${theirs("title") ? "An agent wrote this. " : ""}${onto ? theirs("title") ? "Say in it what changed." : "It starts with what a worker wrote about its result. Say in it what changed." : "It is also the first line of the commit."}${always("title") ?? ""}`}>
        {(ids) => <input {...ids} value={title} readOnly={change.busy || always("title") !== undefined} autoComplete="off" onChange={(e) => write({ title: e.target.value })} />}
      </Field>
      {problem && <p className="note bad"><Inert text={problem} /></p>}
      {onto && of.stays && <Stays number={onto} says={of.stays} address={addressOf(task.pullRequest)} />}
      {!onto && written.old && <OldWords words={{ about: written.about, text: written.text ?? "", old: written.old }} set={({ text, old }) => write({ ...(text !== undefined && { text }), old: old ?? "" })} />}
      {!onto && <Field label="Text" hint={always("text")?.trim() ?? whose}>
        {(ids) => <Textarea {...ids} rows={9} value={text} readOnly={change.busy || always("text") !== undefined} onChange={(e) => write({ text: e.target.value })} />}
      </Field>}
      {!onto && of.textDoes && text === of.text && <p className="note"><Inert text={of.textDoes} /></p>}
      <Unseen title={title} text={text} clear={() => write({ title: seen(title), text: seen(text) })} />
      {!onto && (
        <div>
          <Tick checked={draft} disabled={change.busy || always("draft") !== undefined} onTick={(is) => write({ draft: is })}>As a draft</Tick>
          <p className="text-sm text-muted-foreground">GitHub merges no draft. You can say there later that it is ready.{always("draft")}</p>
        </div>
      )}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-t border-border pt-3" aria-labelledby="one-commit">
        <h4 id="one-commit" className="font-semibold">One commit</h4>
        <Facts rows={[
          ["Author", <><Inert text={sends.author} /> <span className="text-muted-foreground">as your git says{sends.public ? ", for everybody to read" : ""}</span></>],
          ["Last line", <Inert text={sends.credit} />],
          [onto ? "On top of" : "Starts from", <code>{short(sends.parent)}</code>],
          ...(sends.joined ? [["Brings in", <><Name of={sends.base} /> up to <code>{short(sends.joined)}</code>. The files below are all that this task changes on top of that.</>] as [string, ReactNode]] : []),
        ]} />
        <Files changes={changes} closed />
      </section>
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
      <Conflicts of={of} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
        <p><b>With this tap it leaves your computer.</b> Orchard {onto ? `adds the commit to the branch of #${onto}` : becomes?.opens ? <>sends the branch, and its kind “<Inert text={becomes.title} />” opens the pull request</> : "sends the branch and opens the pull request"}, as you on GitHub. That may start programs there with the secrets of the repository, before anybody merges. Orchard cannot take it back, and it merges nothing{becomes ? " with this tap" : ""}.</p>
        {becomes && <Counts of={becomes} follows={onto ? "Orchard follows it under this task." : "From then on Orchard follows it under this task."} />}
        {of.create && <Opening of={of.create} place={place} />}
        {!of.create?.risk && <p className="text-muted-foreground">Mails about it cannot be taken back.</p>}
        <div className="btns">
          <Act look="go" change={change} shown={shown} off={!title.trim() ? "Write a title first." : problem ? "Change the title first." : seen(title) !== title && "Take the signs that one cannot see out of the title first."} late="Still asking GitHub…" onAct={(was) =>
            void change.send<Task, SendPullRequest>(paths.task(task.id) + "/pull-request", { sends: was.sends, ...(was.instead && { instead: was.instead }), ...(was.wish !== undefined && { wish: was.wish }), title: word("title", was).trim(), text: was.sends.onto ? "" : word("text", was), ...(draft && { draft }) }, {
              say: "Orchard is sending it", shows: paths.read.task(task.id), sent: key, next: leave,
            })}><span>Send it to <Inert text={sends.repository} /></span></Act>
          <Button variant="outline" onClick={leave}>Not now</Button>
        </div>
      </div>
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

function Sent({ task, project, sent, result, may, looking, look }: Looking & { task: Task; project: Project | undefined; sent: SentPullRequest; result: string | undefined; may: boolean }) {
  // The Host puts it together from the place. Nothing else of an answer becomes a link.
  const address = addressOf(sent);
  const problem = sent.problem && <p className={sent.state === "half" ? "note bad" : "note"}><Inert text={sent.problem} /></p>;
  const own = result === sent.resultId;
  // An open one has what was accepted then. A closed one can be followed by another one for the same result.
  const next = may && sent.state === "opened" && (!own || sent.stands === "closed");
  if ((next || (sent.state === "half" && may)) && looking === anew(sent) && project) return <>{problem}<Proposal task={task} project={project} look={look} sent={sent} /></>;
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
      {sent.state === "opened" && (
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
      <Facts rows={[
        [sent.onto ? "Last commit" : "Title", <Inert text={sent.title} />],
        ["Branch", <><Name of={sent.branch} /> for <Name of={sent.base} /></>],
        ["Commit", <code>{short(sent.commit)}</code>],
        [sent.allowedBy ? "Sent" : "You sent it", <><When at={sent.sentAt} />{sent.draft && ", as a draft"}</>],
      ]} />
      {sent.allowedBy && <p className="text-muted-foreground"><b>Orchard sent it without your tap.</b> You allowed that for this project: <Inert text={sent.allowedBy} /></p>}
      {sent.wish && (
        <div className="grid justify-items-start gap-2">
          <Decline task={task} wish={sent.wish} />
          <p className="text-sm text-muted-foreground">You can still stop it before it is open. Its branch can be at GitHub already, and stays there. {HOLDS}</p>
        </div>
      )}
      <Branches all={sent.left} now={false} />
      {next && project && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
          <Button className="justify-self-start" onClick={() => { look(anew(sent)); focusOn(HEAD); }}>{sent.stands === "open" ? "Send the later result…" : "Open another pull request…"}</Button>
          <p className="text-sm text-muted-foreground">First you see all that would be sent. None of it leaves this computer before you send it.</p>
        </div>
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
  const leave = () => {
    if (change.busy) return;
    void change.send<Task, LeavePullRequest>(paths.task(task.id) + "/pull-request/leave", { shown: which, problem: problem ?? "" }, {
      say: "It does not wait for you any more", shows: paths.read.task(task.id), focus: HEAD,
    });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      {own && <p>Finish looks at GitHub first and sends only what is missing, with the title and text {sent.allowedBy ? "that it began with" : "you agreed to"}.</p>}
      {own && becomes && <Counts of={becomes} follows="Orchard follows it under this task once it is there." />}
      <div className="btns">
        {own && <Act look="go" change={change} shown={shown} late="Still asking GitHub…" onAct={(was) =>
          void change.send<Task, FinishPullRequest>(paths.task(task.id) + "/pull-request/finish", { shown: was.which, byItself: was.becomes?.byItself ?? [] }, {
            say: "Orchard goes on with it", shows: paths.read.task(task.id), focus: HEAD,
          })}>Finish</Act>}
        <Button variant="outline" onClick={anew}>Send it anew…</Button>
        {!sent.letBe && <Button variant="outline" aria-disabled={change.busy} onClick={leave}>Leave it</Button>}
      </div>
      {!sent.letBe && <p className="text-sm text-muted-foreground">If you leave it, it does not wait for you any more. What is at GitHub stays there{own && ", and you can still finish it"}.</p>}
    </div>
  );
}
