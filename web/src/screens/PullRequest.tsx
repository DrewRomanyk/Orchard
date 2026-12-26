import { useEffect, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Becomes, DeclineWish, FinishPullRequest, LeavePullRequest, LeftBranch, LetRuleCount, Project, PullRequest, PutWishAway, SaidNo, Sends, SendPullRequest, SentPullRequest, Task, Wish, WishBy, WishToSend } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { Input } from "../components/input.tsx";
import { Textarea } from "../components/textarea.tsx";
import { seen } from "../text/inert.ts";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, Field, More, OldWords, Quote, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { heard } from "../ui/points.ts";
import { same, useShown, type Shown } from "../ui/shown.ts";
import { fromWord } from "../ui/kinds.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { actsMore, actsThen, checkWord, count, list, short, withoutOf } from "../ui/words.ts";
import { Rows, type Opens } from "./Artifacts.tsx";
import { delivered } from "./Drop.tsx";
import { prState } from "./pullRequestView.ts";
import { PrBadge } from "./PullState.tsx";
import { Files } from "./Files.tsx";

const HEAD = "pull-request";
const Name = ({ of }: { of: string }) => <code><Inert text={of} /></code>;

interface Looking {
  /** Which replacement form is open ("1" or `<id>.<tries>`), kept in the address. */
  looking: string | undefined;
  look: (at: string | undefined) => void;
}

/** What the address says for a new one in place of this one. So it opens nothing for the next one that stops halfway. */
const anew = ({ shown }: SentPullRequest) => `${shown.id}.${shown.tries}`;

/** The way of a finished task to GitHub: filled-in form, one tap to open, and tracked status after. */
export function PullRequestPart({ task, project, chosen, open: openOne, to, ...open }: Looking & Opens & { task: Task; project: Project | undefined }) {
  const result = delivered(task);
  const may = task.stage === "on_its_way" && result !== undefined && !task.plan.merged.includes(result);
  const sent = task.pullRequest;
  if (sent) {
    return (
      <Card>
        <Sent task={task} project={project} sent={sent} result={result} may={may} {...open} />
        {sent.notLinked && <p className="text-sm text-muted-foreground">Linking pull request to this task…</p>}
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
    return <p id={HEAD} tabIndex={-1} className="text-sm text-muted-foreground">Set a GitHub repository in <a className="text-primary" href={href(["projects", project.id, "settings"])}>project settings</a> to open a pull request.</p>;
  }
  return (
    <Card>
      {task.wish && task.wish.state !== "asks" && <Asked task={task} wish={task.wish} />}
      {task.saidNo && <No task={task} no={task.saidNo} />}
      <Proposal task={task} project={project} look={open.look} />
    </Card>
  );
}

const WHO: Record<Exclude<WishBy, "rule">, string> = { agent: "The worker", lead: "The Lead" };

/** What somebody else wants to open. It only says so. What would leave is in the form, where the owner reads all of it. */
function Asked({ task, wish: { id, by, state, why, problem, allowed, at } }: { task: Task; wish: Wish }) {
  const change = useChange();
  const shown = useShown({ id }, { id: "what is out of date" });
  const old = state === "old";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-b border-border pb-3" role="group" aria-label="Requested pull request">
      <p>
        <b>{by === "rule" ? "Your rule would open a pull request." : `${WHO[by]} ${old ? "requested" : "requests"} a pull request.`}</b>{" "}
        <span className="text-sm text-muted-foreground"><When at={at} /></span>
      </p>
      {why && <p className="text-sm"><Quote text={why} /></p>}
      {problem && <p className="note"><b>{old ? "Out of date." : "Waiting for you."}</b> <Inert text={problem} /></p>}
      {!old && !problem && state === "waits" && (
        <p className="text-sm text-muted-foreground">
          {allowed ? "Opens automatically once the task is accepted." : "Waits for your tap once the task is accepted."}
        </p>
      )}
      {old ? (
        <Act change={change} shown={shown} onAct={(was) => void change.send<Task, PutWishAway>(paths.task(task.id) + "/wish/put-away", { wish: was.id }, {
          say: "Dismissed", shows: paths.read.task(task.id), focus: HEAD,
        })}>Dismiss</Act>
      ) : (
        <Decline task={task} wish={id} />
      )}
    </div>
  );
}

/** The same no for what waits and for what a rule is just sending. */
function Decline({ task, wish }: { task: Task; wish: string }) {
  const change = useChange();
  const shown = useShown({ wish }, { wish: "what was asked for" });
  return <Act change={change} shown={shown} onAct={(was) => void change.send<Task, DeclineWish>(paths.task(task.id) + "/wish/decline", { wish: was.wish }, {
    say: "Declined. Automatic rules will not open it.", shows: paths.read.task(task.id), focus: HEAD,
  })}>Decline</Act>;
}

/** What the no of the owner still does, and how it ends. */
function No({ task, no: { id, at, rule, says } }: { task: Task; no: SaidNo }) {
  const change = useChange();
  const shown = useShown({ id, rule }, { id: "what you said no to", rule: "your rule" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-b border-border pb-3" role="group" aria-label="Declined pull request">
      <p><b>You declined automatic pull requests for this task.</b> <span className="text-sm text-muted-foreground"><When at={at} /></span></p>
      {rule !== undefined && says && (
        <>
          <p className="text-sm text-muted-foreground">Project rule: <Inert text={says} /></p>
          <Act change={change} shown={shown} onAct={(was) => void change.send<Task, LetRuleCount>(paths.task(task.id) + "/wish/let-rule-count", { no: was.id, rule: was.rule ?? 0 }, {
            say: "Project rule enabled for this task again", shows: paths.read.task(task.id), focus: HEAD,
          })}>Re-enable project rule</Act>
        </>
      )}
    </div>
  );
}

/** Whose words stand in the form, so that nobody takes them for Orchard’s. */
function Theirs({ task, wish: { id, by, gave, why, problem }, own, busy }: { task: Task; wish: WishToSend; own: () => void; busy: boolean }) {
  const words = ["title", "text"].filter((name) => gave.includes(name));
  const decline = task.wish?.id === id && <Decline task={task} wish={id} />;
  if (by === "rule") {
    return (
      <div className="note grid justify-items-start gap-2" role="group" aria-label="Requested pull request">
        <p><b>{problem ? "Project rule waiting for you:" : "Your rule would open a pull request."}</b> {problem && <Inert text={problem} />}</p>
        {decline}
      </div>
    );
  }
  return (
    <div className="note grid justify-items-start gap-2" role="group" aria-label="Requested pull request">
      <p>
        <b>{WHO[by]} proposed this pull request.</b>{" "}
        {words.length > 0 && <>Its {list(words)} {words.length === 1 ? "is" : "are"} filled in below.</>}
        {gave.includes("draft") && " Draft setting is its own."}
      </p>
      {why && <p className="text-sm"><Quote text={why} /></p>}
      {problem && <p className="text-sm"><b>Project rule waiting for you:</b> <Inert text={problem} /></p>}
      <div className="flex flex-wrap items-center gap-2">
        {gave.length > 0 && <Button variant="outline" size="sm" aria-disabled={busy} onClick={() => { if (!busy) own(); }}>Use Orchard’s wording</Button>}
        {decline}
      </div>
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
      <p><b>{now ? "Earlier branch may stay on GitHub" : "Earlier branch may still be on GitHub"}</b> — remove it there if unneeded:</p>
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

/** Only warns if rules will trigger automatically right after opening. */
function AutoRules({ of }: { of: Becomes | undefined }) {
  if (!of || of.byItself.length === 0) return null;
  return <p className="note"><b><Inert text={actsThen(of.byItself)} /></b></p>;
}

const visibilityOf = (sends: Sends) => (sends.public ? "Public" : sends.internal ? "Internal" : "Private");

/** What the owner wrote for one result. What they left alone is what Orchard proposes. */
interface Written { about: string; title?: string; text?: string; draft?: boolean; oldTitle?: string; old?: string }

function Proposal({ task, project, look, sent }: { task: Task; project: Project; look: Looking["look"]; sent?: SentPullRequest }) {
  const host = useHost();
  const path = paths.read.pullRequest(task.id);
  const { value, refusal } = useRead(path);
  const [asking, setAsking] = useState(false);
  const again = () => { setAsking(true); void host.again(path).finally(() => setAsking(false)); };
  // Asking GitHub takes a while, so no event does it. This is all that Orchard itself knows of it.
  const { shown: tried, state, stands, changed } = sent ?? {};
  const rests = JSON.stringify([delivered(task), task.wish?.id, task.wish?.problem, tried, state, stands, changed, project.upstream?.host, project.upstream?.repository, project.upstream?.branch]);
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
  if (value) return <Proposed task={task} of={value} shown={shown} leave={leave} canCancel={sent !== undefined} />;
  // The form has it otherwise. Whatever GitHub says, the owner can read it and say no.
  const wish = task.wish?.state === "asks" ? <Asked task={task} wish={task.wish} /> : null;
  if (!refusal) return <>{wish}<p className="text-sm text-muted-foreground" role="status" aria-busy="true">Checking GitHub…</p></>;
  return (
    <>
      {wish}
      <p className="note"><Inert text={refusal.message} /></p>
      <div className="btns">
        <Button variant="outline" aria-disabled={asking} onClick={() => { if (!asking) again(); }}>Try again</Button>
        {sent !== undefined && <Button variant="outline" onClick={leave}>Cancel</Button>}
      </div>
      <p className="text-sm text-muted-foreground empty:hidden" role="status">{asking && "Checking GitHub…"}</p>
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
      <h4 id="stays-there" className="text-sm font-semibold">Current text of #{number}</h4>
      <p className="text-sm text-muted-foreground">
        Title and description stay unchanged — edit at {address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{there}</a> : there}.
      </p>
      <Said by="Title now"><p><Inert text={says.title} /></p></Said>
      {says.text.trim() && <Said by="Text now"><Doc text={says.text} top={5} /></Said>}
    </section>
  );
}

function Proposed({ task, of, shown, leave, canCancel }: { task: Task; of: PullRequest; shown: Shown<Read>; leave: () => void; canCancel: boolean }) {
  const { sends, changes, leaves, instead, wish } = of;
  const { onto, becomes } = sends;
  const key = `send ${task.id}`;
  const [kept, keep] = useDraft<Written>(key);
  const written: Written = !kept || kept.about === sends.resultId ? { ...kept, about: sends.resultId }
    : { about: sends.resultId, ...(kept.draft !== undefined && { draft: kept.draft }), oldTitle: kept.title ?? kept.oldTitle ?? "", old: kept.text ?? kept.old ?? "" };
  const place = `${sends.host}/${sends.repository}`;
  // What the owner fixed for this place stands here, whatever was written before.
  const always = (name: string) => (of.create?.fixed.some((one) => one.name === name) ? `Fixed (${fromWord(of.create.from[`with.${name}`], place)}).` : undefined);
  const word = (name: "title" | "text", from: Pick<PullRequest, "title" | "text"> = of) => (always(name) ? undefined : written[name]) ?? from[name];
  const [title, text] = [word("title"), onto ? "" : word("text")];
  const draft = !onto && ((always("draft") ? undefined : written.draft) ?? of.draft ?? false);
  const write = (next: Partial<Written>) => keep({ ...written, ...next });
  const change = useChange();
  const problem = title.trim() === of.title ? of.titleProblem : undefined;
  const without = withoutOf(task.phaseDetails);
  const says = text.includes("**Not done:**");
  const theirs = (name: "title" | "text") => wish?.gave.includes(name) && word(name) === of[name];
  const takeOwn = () => {
    if (!wish) return;
    const { ownTitle: nextTitle, ownText: nextText, ownDraft: nextDraft } = wish;
    write({ title: nextTitle, ...(!onto && { text: nextText, draft: nextDraft }) });
  };
  const titleHint = [theirs("title") && "Written by the agent.", always("title")].filter(Boolean).join(" ") || undefined;
  const textHint = [theirs("text") && "Written by the agent — read before opening.", always("text")].filter(Boolean).join(" ") || undefined;
  const fileCount = changes.files.length + changes.more.length;
  const customOpen = of.create && (of.create.from.title ?? of.create.from.says);
  const actionLabel = onto ? <>Add commit to #{onto}</> : draft ? "Open draft" : "Open pull request";

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {onto ? <>Onto <b className="font-semibold text-foreground">#{onto}</b> in </> : null}
        <Name of={sends.repository} />
        {sends.host !== "github.com" && <> on <Inert text={sends.host} /></>}
        {" · "}{visibilityOf(sends)}{" · "}<Inert text={sends.author} />
      </p>
      {sends.public && <p className="note"><b>Everybody can read this,</b> with your name and address.</p>}
      {sends.internal && !sends.public && <p className="note"><b>Everybody in the company that owns it can read this.</b></p>}
      {instead && task.pullRequest?.state === "half" && <p className="note">Replaces the incomplete pull request.</p>}
      <Branches all={leaves} now />
      {wish && <Theirs task={task} wish={wish} own={takeOwn} busy={change.busy} />}
      {written.oldTitle && <OldWords words={{ about: written.about, text: written.title ?? "", old: written.oldTitle }} set={({ text: next }) => write({ ...(next !== undefined && { title: next.replaceAll("\n", " ") }), oldTitle: "" })} />}
      <Field label={onto ? "Commit title" : "Title"} hint={titleHint}>
        {(ids) => <Input {...ids} value={title} readOnly={change.busy || always("title") !== undefined} autoComplete="off" onChange={(e) => write({ title: e.target.value })} />}
      </Field>
      {problem && <p className="note bad"><Inert text={problem} /></p>}
      {onto && of.stays && <Stays number={onto} says={of.stays} address={addressOf(task.pullRequest)} />}
      {!onto && written.old && <OldWords words={{ about: written.about, text: written.text ?? "", old: written.old }} set={({ text: next, old }) => write({ ...(next !== undefined && { text: next }), old: old ?? "" })} />}
      {!onto && (
        <Field label="Text" hint={textHint}>
          {(ids) => <Textarea {...ids} rows={8} value={text} readOnly={change.busy || always("text") !== undefined} onChange={(e) => write({ text: e.target.value })} />}
        </Field>
      )}
      {!onto && of.textDoes && text === of.text && <p className="note"><Inert text={of.textDoes} /></p>}
      <Unseen title={title} text={text} clear={() => write({ title: seen(title), text: seen(text) })} />
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="min-w-40 flex-1 sm:max-w-60">
          <Field label="Base">
            {(ids) => <Input {...ids} value={sends.base} readOnly />}
          </Field>
        </div>
        {!onto && (
          <div className="grid gap-1 pb-1">
            <Tick checked={draft} disabled={change.busy || always("draft") !== undefined} onTick={(is) => write({ draft: is })}>Draft</Tick>
            {always("draft") && <p className="text-xs text-muted-foreground">{always("draft")}</p>}
          </div>
        )}
      </div>

      {(sends.programs.length > 0 || of.programsUnsure) && (
        <div className="note">
          {sends.programs.length > 0 && (
            <>
              <p><b>GitHub can run {sends.programs.length === 1 ? "this workflow file" : "these workflow files"} immediately:</b></p>
              <ul className="pl-4.5">{sends.programs.map((name) => <li key={name}><Name of={name} /></li>)}</ul>
            </>
          )}
          {of.programsUnsure && <p>GitHub may refuse workflow file changes for this sign-in.</p>}
        </div>
      )}
      {without && <p className="note"><b>Accepted<Inert text={without} />.</b>{!onto && !says && " Not noted in the text."}</p>}
      {sends.notPassed.length > 0 && <p className="note"><b>{count(sends.notPassed.length, "check")} had not passed at acceptance:</b> <Inert text={list(sends.notPassed.map((c) => `${c.name} (${checkWord[c.state].toLowerCase()})`))} />.</p>}
      {of.mergedUnsure && <p className="note"><b>Base branch <Name of={sends.base} /> changed lines merged earlier.</b></p>}
      <Conflicts of={of} />
      <AutoRules of={becomes} />
      {of.create?.unsure && <p className="note"><b><Inert text={of.create.unsure} /></b></p>}
      {customOpen && of.create && <p className="text-sm"><b><Inert text={of.create.title} />:</b> <Inert text={of.create.says} /> <span className="text-muted-foreground">({fromWord(customOpen, place)})</span></p>}

      <div className="flex flex-wrap items-start gap-2.5 pt-1">
        <Act look="go" change={change} shown={shown} off={!title.trim() ? "Write a title first." : problem ? "Change the title first." : seen(title) !== title && "Remove invisible characters from the title first."} late="Still contacting GitHub…" onAct={(was) =>
          void change.send<Task, SendPullRequest>(paths.task(task.id) + "/pull-request", { sends: was.sends, ...(was.instead && { instead: was.instead }), ...(was.wish !== undefined && { wish: was.wish }), title: word("title", was).trim(), text: was.sends.onto ? "" : word("text", was), ...(draft && { draft }) }, {
            say: onto ? `Adding commit to #${onto}` : draft ? "Opening draft" : "Opening pull request", shows: paths.read.task(task.id), sent: key, next: leave,
          })}><span>{actionLabel}</span></Act>
        {canCancel && <Button variant="outline" onClick={leave}>Cancel</Button>}
      </div>
      <p className="text-sm text-muted-foreground">Goes out as you on GitHub, where it can start programs with the repository’s secrets. {of.create?.risk ? <Inert text={of.create.risk} /> : "Mails about it cannot be taken back."}</p>

      <More title={`Details · ${count(fileCount, "file")}`}>{() => (
        <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
          <Facts rows={[
            [onto ? "Branch" : "New branch", <><Name of={sends.branch} /> → <Name of={sends.base} /></>],
            [onto ? "On top of" : "Starts from", <code>{short(sends.parent)}</code>],
            ...(sends.joined ? [["Merged base", <><Name of={sends.base} /> at <code>{short(sends.joined)}</code></>] as [string, ReactNode]] : []),
            ["Credit", <Inert text={sends.credit} />],
            ["Opened by", becomes?.opens ? <Inert text={becomes.title} /> : "GitHub’s program gh"],
          ]} />
          <Files changes={changes} closed />
        </div>
      )}</More>
    </>
  );
}

const MOST = 5;

/** Shown only when conflicts exist or could not be checked. */
function Conflicts({ of: { sends, conflicts, baseReadAt } }: { of: PullRequest }) {
  if (conflicts?.length === 0) return null;
  const one = conflicts?.length === 1;
  return (
    <div className="note">
      {conflicts ? (
        <>
          <p><b>Conflicts with <Name of={sends.base} /></b> in {one ? "1 file" : `${conflicts.length} files`}:</p>
          <ul className="pl-4.5">{conflicts.slice(0, MOST).map((name) => <li key={name}><Name of={name} /></li>)}</ul>
          {conflicts.length > MOST && <p>And {count(conflicts.length - MOST, "more file")}.</p>}
        </>
      ) : <p><b>Could not check for conflicts with <Name of={sends.base} />.</b></p>}
      <p className="text-xs text-muted-foreground">Checked <When at={baseReadAt} />.</p>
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
          <p><b>Invisible characters found.</b> {seen(title) !== title ? "Remove them from the title before opening." : "They would be included in the text."}</p>
          <ul className="pl-4.5">{lines.slice(0, MOST).map((line, i) => <li key={i}><Inert text={line} /></li>)}</ul>
          {lines.length > MOST && <p>And {count(lines.length - MOST, "more line")}.</p>}
          <Button variant="outline" size="sm" className="mt-2" onClick={clear}>Remove them</Button>
        </div>
      )}
      {text.includes("<!--") && <p className="note bad"><b>Hidden HTML comment (<code>{"<!--"}</code>).</b> GitHub hides it in the rendered view, but anyone with access can read it.</p>}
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
  const against = heard(task.plan.words, { resultId: sent.resultId, flag: task.plan.flag }, "merged").some((word) => word.reached);
  const into = project && project.base !== sent.base ? "the project’s base branch" : <Name of={sent.base} />;
  const named = <>#{sent.number} at <Inert text={sent.repository} /></>;
  const link = address ? <a className="inline-flex min-h-6 items-center gap-1 font-semibold text-primary touch:min-h-touch" href={address} target="_blank" rel="noreferrer">{named}</a> : <span className="font-semibold">{named}</span>;
  // What stands there now is the artifact's. Without one, a draft is what was sent, and somebody can have made it ready since.
  const linked = task.artifacts.find(({ artifact }) => artifact.id === sent.artifactId)?.artifact;
  const state = sent.stands === "merged" || sent.stands === "closed" ? sent.stands : (linked && prState(linked)) ?? (sent.draft ? "draft" : sent.stands);

  return (
    <>
      {sent.state === "sending" && <p role="status" className="text-muted-foreground">Opening on <Name of={sent.repository} />…</p>}
      {sent.state === "half" && <p><b>Did not finish.</b>{sent.onto && <> Commit for {link}.</>}{sent.letBe && " Dismissed."}</p>}
      {sent.state === "opened" && (
        <div className="flex flex-wrap items-center gap-2">
          {state && <PrBadge state={state} />}
          {link}
          <span className="text-sm text-muted-foreground">· <When at={sent.sentAt} />{sent.allowedBy && " · by rule"}</span>
        </div>
      )}
      {problem}
      {merged ? <p className="text-sm font-medium text-done">{own ? "Merged into " : "Earlier work merged into "}{into}.</p>
        : sent.state === "opened" && (
          <p className="text-sm text-muted-foreground empty:hidden">
            {against ? <>Marked as not merged in {into}{own && ", see below"}.</>
              : sent.stands === "merged" ? <>GitHub says so, but Orchard has not found this work in <Name of={sent.base} /> yet.{own && " If it is in, say so below."}</>
              : sent.stands === "closed" ? "Closed without merging."
              : may && own && sent.changed ? "Updated on GitHub — merge with a merge commit so Orchard detects it." : null}
          </p>
        )}
      {(!merged || !own) && sent.state !== "sending" && <Since task={task} sent={sent} result={result} />}
      {sent.wish && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Decline task={task} wish={sent.wish} />
          <p className="text-sm text-muted-foreground">Stops it before it is open. Its branch can stay on GitHub.</p>
        </div>
      )}
      <Branches all={sent.left} now={false} />
      {next && project && (
        <div className="pt-1">
          <Button className="justify-self-start" onClick={() => { look(anew(sent)); focusOn(HEAD); }}>{sent.stands === "open" ? "Add latest commit" : "Open another pull request"}</Button>
        </div>
      )}
      {sent.state === "half" && may && <Finish task={task} sent={sent} own={own} anew={() => { look(anew(sent)); focusOn(HEAD); }} />}
      <More title="Details">{() => (
        <Facts rows={[
          [sent.onto ? "Last commit" : "Title", <Inert text={sent.title} />],
          ["Branch", <><Name of={sent.branch} /> → <Name of={sent.base} /></>],
          ["Commit", <code>{short(sent.commit)}</code>],
          [sent.allowedBy ? "Opened" : "Opened by you", <><When at={sent.sentAt} />{sent.draft && " (draft)"}</>],
          ...(sent.allowedBy ? [["Rule", <Inert text={sent.allowedBy} />] as [string, ReactNode]] : []),
        ]} />
      )}</More>
    </>
  );
}

/** What reopening leaves at GitHub, for the owner to read before that tap. */
export function StaysSent({ task, sent }: { task: Task; sent: SentPullRequest }) {
  const address = addressOf(sent);
  const named = <>#{sent.number} at <Inert text={sent.repository} /></>;
  const link = address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">{named}</a> : named;
  if (task.plan.merged.includes(sent.resultId) || sent.stands === "merged") {
    return <p className="note"><b>{link} stays merged in <Name of={sent.base} />.</b> New work will need another pull request.</p>;
  }
  if (sent.state === "sending") {
    return <p className="note"><b>Orchard is opening this on <Name of={sent.repository} /> now.</b> Reopening does not stop it.</p>;
  }
  if (sent.state === "half") {
    return <p className="note"><b>Incomplete pull request stays on GitHub.</b> Reopening ends Finish for this attempt.</p>;
  }
  if (sent.stands === "closed") return <p className="note"><b>{link} stays closed.</b> New work can go into another pull request.</p>;
  return (
    <p className="note">
      <b>{link} stays open on GitHub.</b>{" "}
      {sent.changed ? "Because it was changed on GitHub, close it there before opening another." : "New work can be added onto it."}
    </p>
  );
}

/** What happened to the task since, if it matters for what was sent. */
function Since({ task, sent, result }: { task: Task; sent: SentPullRequest; result: string | undefined }) {
  const half = sent.state === "half";
  if (task.stage === "dropped") {
    return <p className="text-sm text-muted-foreground">Task dropped. {half ? "Nothing further will be sent." : sent.stands === "open" && "Close it on GitHub if it should not be merged."}</p>;
  }
  if (result === undefined) return <p className="text-sm text-muted-foreground">Work continues. {half ? "What is accepted next can be sent then." : "This pull request holds the earlier result."}</p>;
  if (result !== sent.resultId) return <p className="text-sm text-muted-foreground">Newer result accepted.{half ? " This attempt will not continue."
    : sent.stands === "open" && sent.changed ? " Close this pull request on GitHub before opening a new one." : ""}</p>;
  return null;
}

function Finish({ task, sent, own, anew }: { task: Task; sent: SentPullRequest; own: boolean; anew: () => void }) {
  const change = useChange();
  const { shown: which, problem, becomes } = sent;
  const shown = useShown({ which, problem, becomes }, { which: "the pull request", problem: "how far it came", becomes: becomesChanged });
  const leave = () => {
    if (change.busy) return;
    void change.send<Task, LeavePullRequest>(paths.task(task.id) + "/pull-request/leave", { shown: which, problem: problem ?? "" }, {
      say: "Dismissed", shows: paths.read.task(task.id), focus: HEAD,
    });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      {own && <AutoRules of={becomes} />}
      <div className="btns">
        {own && <Act look="go" change={change} shown={shown} late="Still checking GitHub…" onAct={(was) =>
          void change.send<Task, FinishPullRequest>(paths.task(task.id) + "/pull-request/finish", { shown: was.which, byItself: was.becomes?.byItself ?? [] }, {
            say: "Finishing pull request", shows: paths.read.task(task.id), focus: HEAD,
          })}>Finish</Act>}
        <Button variant="outline" onClick={anew}>Try anew</Button>
        {!sent.letBe && <Button variant="outline" aria-disabled={change.busy} onClick={leave}>Dismiss</Button>}
      </div>
    </div>
  );
}
