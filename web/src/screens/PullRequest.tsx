import { useEffect, useRef, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { FinishPullRequest, LeftBranch, Project, PullRequest, Sends, SendPullRequest, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Field, OldWords, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { checkWord, count, list, short } from "../ui/words.ts";
import { delivered } from "./Drop.tsx";
import { Files } from "./Files.tsx";

const HEAD = "pull-request";
const Name = ({ of }: { of: string }) => <code><Inert text={of} /></code>;

interface Looking {
  /** Whether what would be sent is open. That stands in the address. */
  looking: boolean;
  look: (yes: boolean) => void;
}

/** The way of a finished task to GitHub: what would be sent, the tap that sends it, and what became of it. */
export function PullRequestPart({ task, project, ...open }: Looking & { task: Task; project: Project | undefined }) {
  const result = delivered(task);
  const merged = task.plan.words.some((w) => w.point === "merged" && w.reached && w.resultId === result);
  const may = task.stage === "on_its_way" && result !== undefined && !merged;
  const sent = task.pullRequest;
  if (sent) return <Card><Sent task={task} project={project} sent={sent} merged={merged} may={may} {...open} /></Card>;
  if (!may || !project) return null;
  if (!project.upstream) {
    return <p className="text-muted-foreground">To open a pull request for this task from here, name the repository on GitHub in <a className="text-primary" href={href(["projects", project.id, "settings"])}>the settings of the project</a>.</p>;
  }
  if (open.looking) return <Card><Proposal key={result} task={task} project={project} look={open.look} /></Card>;
  return (
    <Card>
      <p>Everything of this task is accepted. Orchard can send it to <Name of={project.upstream.repository} /> as one commit on a branch of its own.</p>
      <Button className="justify-self-start" onClick={() => { open.look(true); focusOn(HEAD); }}>Open a pull request…</Button>
      <p className="text-sm text-muted-foreground">First you see all that would be sent. None of it leaves this computer before you send it.</p>
    </Card>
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
  resultId: "the accepted result", host: "the host", repository: "the repository", public: "who can read the repository", base: "the branch it is for", branch: "the name of its branch",
  parent: "the commit it starts from", author: "the author", credit: "the last line of the commit", programs: "the files that GitHub can run", notPassed: "the checks that had not passed",
};

/** What the owner wrote for one result. What they left alone is what Orchard proposes. */
interface Written { about: string; title?: string; text?: string; old?: string }

function Proposal({ task, project, look }: { task: Task; project: Project; look: Looking["look"] }) {
  const host = useHost();
  const path = paths.read.pullRequest(task.id);
  const { value, refusal } = useRead(path);
  // Asking GitHub takes a while, so no event does it. This is all that Orchard itself knows of it.
  const rests = JSON.stringify([delivered(task), task.pullRequest, project.upstream?.host, project.upstream?.repository, project.upstream?.branch]);
  const asked = useRef(rests);
  useEffect(() => {
    if (asked.current === rests) return;
    asked.current = rests;
    host.again(path);
  }, [host, path, rests]);
  const leave = () => { look(false); focusOn(HEAD); };
  if (value) return <Proposed task={task} of={value} leave={leave} />;
  if (!refusal) return <p className="text-muted-foreground" role="status" aria-busy="true">Asking GitHub what is there. Nothing is sent.</p>;
  return (
    <>
      <p className="note"><Inert text={refusal.message} /></p>
      <div className="btns">
        <Button variant="outline" onClick={() => host.again(path)}>Look again</Button>
        <Button variant="outline" onClick={leave}>Not now</Button>
      </div>
    </>
  );
}

function Proposed({ task, of, leave }: { task: Task; of: PullRequest; leave: () => void }) {
  const { sends, changes, leaves, instead } = of;
  const key = `send ${task.id}`;
  const [kept, keep] = useDraft<Written>(key);
  const written: Written = !kept || kept.about === sends.resultId ? { ...kept, about: sends.resultId } : { about: sends.resultId, old: kept.text ?? kept.old ?? "" };
  const [title, text] = [written.title ?? of.title, written.text ?? of.text];
  const write = (next: Partial<Written>) => keep({ ...written, ...next });
  const change = useChange();
  const shown = useShown({ sends, instead, changes, leaves, title: of.title, text: of.text }, {
    sends: (was, now) => list((Object.keys(NAMES) as (keyof Sends)[]).filter((name) => !same(was[name], now[name])).map((name) => NAMES[name])),
    instead: "how far the earlier one came", changes: "the files", leaves: "the branches that stay there", title: "the title that Orchard proposes", text: "the text that Orchard proposes",
  });
  const problem = title === of.title ? of.titleProblem : undefined;
  return (
    <>
      <Facts rows={[
        ["Goes to", <><Name of={sends.repository} /> at <Inert text={sends.host} />. <b>{sends.public ? "Everybody can read it." : "It is private."}</b></>],
        ["For", <Name of={sends.base} />],
        ["New branch", <Name of={sends.branch} />],
      ]} />
      {instead && <p className="note">It takes the place of the one that did not get to the end.</p>}
      <Branches all={leaves} now />
      {written.old && <OldWords words={{ about: written.about, text: written.text ?? "", old: written.old }} set={({ text, old }) => write({ ...(text !== undefined && { text }), old: old ?? "" })} />}
      <Field label="Title" hint="It is also the first line of the commit.">
        {(ids) => <input {...ids} value={title} autoComplete="off" onChange={(e) => write({ title: e.target.value })} />}
      </Field>
      {problem && <p className="note bad"><Inert text={problem} /></p>}
      <Field label="Text" hint="Orchard took words apart that would do something on GitHub, such as close an issue. What you write yourself is sent as it is.">
        {(ids) => <Textarea {...ids} rows={9} value={text} onChange={(e) => write({ text: e.target.value })} />}
      </Field>
      <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-t border-border pt-3" aria-labelledby="one-commit">
        <h4 id="one-commit" className="font-semibold">One commit</h4>
        <Facts rows={[
          ["Author", <><Inert text={sends.author} /> <span className="text-muted-foreground">as your git says{sends.public ? ", for everybody to read" : ""}</span></>],
          ["Last line", <Inert text={sends.credit} />],
          ["Starts from", <code>{short(sends.parent)}</code>],
        ]} />
        <Files changes={changes} closed />
      </section>
      {sends.programs.length > 0 && (
        <div className="note">
          <p><b>GitHub can run {sends.programs.length === 1 ? "this file" : "these files"} as soon as {sends.programs.length === 1 ? "it is" : "they are"} there,</b> before anybody merges:</p>
          <ul className="pl-4.5">{sends.programs.map((name) => <li key={name}><Name of={name} /></li>)}</ul>
          {of.programsUnsure && <p>GitHub takes such files only from some sign-ins, and did not say whether from yours. If not, it refuses the branch.</p>}
        </div>
      )}
      {sends.notPassed.length > 0 && <p className="note"><b>You accepted it without {count(sends.notPassed.length, "check")}:</b> <Inert text={list(sends.notPassed.map((c) => `${c.name} (${checkWord[c.state].toLowerCase()})`))} />.</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
        <p><b>With this tap it leaves your computer.</b> Orchard sends the branch and opens the pull request, as you on GitHub. Orchard cannot take it back, and it merges nothing.{!sends.programs.length && " GitHub may run the repository’s own checks on it."}</p>
        <div className="btns">
          <Act look="go" change={change} shown={shown} off={!title.trim() ? "Write a title first." : problem && "Change the title first."} late="Still asking GitHub…" onAct={(was) =>
            void change.send<Task, SendPullRequest>(paths.task(task.id) + "/pull-request", { sends: was.sends, ...(was.instead && { instead: was.instead }), title: written.title ?? was.title, text: written.text ?? was.text }, {
              say: "Orchard is sending it", shows: paths.read.task(task.id), sent: key, next: leave,
            })}><span>Send it to <Inert text={sends.repository} /></span></Act>
          <Button variant="outline" onClick={leave}>Not now</Button>
        </div>
      </div>
    </>
  );
}

function Sent({ task, project, sent, merged, may, looking, look }: Looking & { task: Task; project: Project | undefined; sent: SentPullRequest; merged: boolean; may: boolean }) {
  // The Host puts it together from the place. Nothing else of an answer becomes a link.
  const address = sent.address?.startsWith(`https://${sent.host}/`) ? sent.address : undefined;
  const problem = sent.problem && <p className={sent.state === "half" ? "note bad" : "note"}><Inert text={sent.problem} /></p>;
  if (sent.state === "half" && may && looking && project) return <>{problem}<Proposal task={task} project={project} look={look} /></>;
  return (
    <>
      {sent.state === "sending" && <p role="status">Orchard is sending it to <Name of={sent.repository} />. This page says how it went.</p>}
      {sent.state === "half" && <p><b>It did not get to the end.</b></p>}
      {sent.state === "opened" && (
        <p><b>{merged ? "Merged:" : "Opened:"}</b> {address ? <a className="text-primary" href={address} target="_blank" rel="noreferrer">#{sent.number} at <Inert text={sent.repository} /></a> : <>#{sent.number} at <Inert text={sent.repository} /></>}</p>
      )}
      {problem}
      {sent.state === "opened" && (merged
        ? <p>Orchard found it in <Name of={sent.base} />.</p>
        : <p className="text-muted-foreground">Merge it on GitHub. Orchard sees a merge commit by itself. After a squash or a rebase it cannot tell yet, and this task stays on its way.</p>)}
      <Facts rows={[
        ["Title", <Inert text={sent.title} />],
        ["Branch", <><Name of={sent.branch} /> for <Name of={sent.base} /></>],
        ["Commit", <code>{short(sent.commit)}</code>],
        ["You sent it", <When at={sent.sentAt} />],
      ]} />
      <Branches all={sent.left} now={false} />
      {sent.state === "half" && may && <Finish task={task} sent={sent} anew={() => { look(true); focusOn(HEAD); }} />}
    </>
  );
}

function Finish({ task, sent, anew }: { task: Task; sent: SentPullRequest; anew: () => void }) {
  const change = useChange();
  const { shown: which, problem } = sent;
  const shown = useShown({ which, problem }, { which: "the pull request", problem: "how far it came" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      <p>Finish looks at GitHub first and sends only what is missing, with the title and text you agreed to.</p>
      <div className="btns">
        <Act look="go" change={change} shown={shown} late="Still asking GitHub…" onAct={(was) =>
          void change.send<Task, FinishPullRequest>(paths.task(task.id) + "/pull-request/finish", { shown: was.which }, {
            say: "Orchard goes on with it", shows: paths.read.task(task.id), focus: HEAD,
          })}>Finish</Act>
        <Button variant="outline" onClick={anew}>Send it anew…</Button>
      </div>
    </div>
  );
}
