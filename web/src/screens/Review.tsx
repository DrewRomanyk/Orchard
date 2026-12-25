import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { Account, Incoming, Project, Review, StartReview, Task, TheirFile, Whose } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Doc, Inert, OneName, Said } from "../text/Text.tsx";
import { Fields } from "../ui/form.tsx";
import { Act, Facts, Field, Missing, More, Title, Unsure, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { same, useConfirmed, useNothingShown, useShown, type Shown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useLook, useRead, useStatus, useUnsure, type Change } from "../ui/use.ts";
import { count, list, short } from "../ui/words.ts";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { ChooseAsks, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { accountsChanged, chosenAccount, notReady, pauseChanged, pauseFor, terms, tooOpen, type InThePause, type Terms } from "./facts.ts";
import { Limit, useAccounts } from "./Limit.tsx";
import { Through } from "./Plugins.tsx";

const FOUND = "found";
const Name = ({ of }: { of: string }) => <code><OneName text={of} /></code>;

/** `link` stands in the address, so that Back and a bookmark lead to the same pull request. */
export function ReviewPage({ projectId, link }: { projectId: string; link: string | undefined }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        return project ? <Page project={project} link={link} /> : <Missing title="This project does not exist" />;
      }}
    </WaitPage>
  );
}

function Page({ project, link }: { project: Project; link: string | undefined }) {
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={href(["projects", project.id])}><Inert text={project.name} /></a></p>
        <Title name="Review a pull request" className="font-sans text-xl font-bold tracking-normal">Review a pull request</Title>
      </div>
      {project.upstream ? (
        <>
          <p className="text-muted-foreground">An agent reads what somebody opened at <Name of={project.upstream.repository} /> and tells you what is wrong with it. Nothing goes to GitHub, and nothing is merged.</p>
          <Asked key={link} project={project} link={link} />
        </>
      ) : (
        <p>First name the repository on GitHub in <a className="text-primary" href={href(["projects", project.id, "settings"])}>the settings of the project</a>. Orchard reviews only pull requests that were opened there.</p>
      )}
    </div>
  );
}

/** What the owner wrote into the field, until they look at it. */
const fieldOf = (project: Project) => `review ${project.id}`;

/** The pull request of the address. Orchard asks GitHub for it once, and then again only when the owner wants that. */
function Asked({ project, link }: { project: Project; link: string | undefined }) {
  const host = useHost();
  const path = link === undefined ? undefined : paths.read.incoming(project.id, link);
  const looked = useRead(path);
  const look = useLook(path);
  const again = () => { if (path) void host.again(path); };
  return (
    <>
      <Which project={project} link={link} again={again} busy={look === "asking"} />
      {link !== undefined && <Look project={project} link={link} looked={looked} look={look} again={again} />}
    </>
  );
}

/** `busy` is about the pull request that is on screen. Another one can be asked for meanwhile. */
function Which({ project, link, again, busy }: { project: Project; link: string | undefined; again: () => void; busy: boolean }) {
  const { online } = useStatus();
  const [written, write] = useDraft<string>(fieldOf(project));
  const text = written ?? link ?? "";
  const wanted = text.trim();
  const off = !wanted || wanted === link && (busy || !online);
  const look = () => {
    if (off) return;
    write(undefined);
    if (wanted === link) again();
    else go(href(["projects", project.id, "review"], { link: wanted }));
    focusOn(FOUND);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
      <Field label="Link to the pull request">
        {(ids) => (
          <input {...ids} type="url" value={text} autoComplete="off" placeholder={`https://${project.upstream!.host}/${project.upstream!.repository}/pull/1`}
            onChange={(e) => write(e.target.value === (link ?? "") ? undefined : e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat) look(); }} />
        )}
      </Field>
      <Button variant="outline" aria-disabled={off} onClick={look}>{wanted && wanted === link ? "Look again" : "Look at it"}</Button>
      <p className="text-sm text-muted-foreground">Looking runs none of its code and starts nothing.</p>
    </div>
  );
}

/** What the owner reads of it. Each look has an ID of its own, which says nothing to them. */
type Read = Omit<Incoming, "look" | "readAt">;
const readOf = ({ look: _, readAt: __, ...read }: Incoming): Read => read;

const NAMES: Partial<Record<keyof Read, string>> = {
  title: "its title", text: "its text", textCut: "its text", onto: "the branch it is for", base: "the commit where it left its branch", whose: "whose copy it comes from",
  copy: "whose copy it comes from", author: "who wrote it", files: "the files", more: "the files", steering: "the files", checks: "the checks", keptOut: "the checks", earlier: "what was reviewed before",
};
export function readChanged(was: Read, now: Read): string {
  const commit = was.version === now.version ? [] : [`the commit, from ${short(was.version)} to ${short(now.version)}`];
  const rest = (Object.keys(NAMES) as (keyof Read)[]).filter((name) => !same(was[name], now[name])).map((name) => NAMES[name]!);
  const all = [...new Set([...commit, ...rest])];
  // The design is made of the rest, so alone it changes only with an update of Orchard.
  return all.length ? list(all) : "what the reviewer is told";
}

interface Tapped { look: string; read: Read; pause: InThePause | undefined; accounts: Terms[] }

/** A start as it was sent, and what the owner read on its button. */
interface Sent { start: Omit<StartReview, "requestId">; name: string; draft: string }

function Look({ project, link, looked: { value, refusal }, look, again }: { project: Project; link: string; looked: Loaded<Incoming>; look: ReturnType<typeof useLook>; again: () => void }) {
  const accounts = useAccounts().value;
  const [chosen, choose] = useState<string>();
  const path = paths.project(project.id) + "/reviews";
  const change = useChange();
  const unsure = useUnsure(path);
  const [sent, setSent] = useState<Sent>();
  const [repeats, setRepeats] = useState(false);
  const send = (one: Sent, repeated: boolean) => {
    setSent(one);
    setRepeats(repeated);
    void change.send<Task, StartReview>(path, one.start, {
      say: `${one.name} is reviewing #${one.start.id.name}`, sent: one.draft, next: (task) => go(href(["tasks", task.id])),
      // It can be that the Host has another look by now, or that the pull request is another one.
      refused: again,
    });
  };
  // Nobody knows whether it arrived, whatever GitHub says since. Only the very same can be sent again: another one would be a second review.
  const lost = sent && (unsure || repeats && change.busy) ? sent : undefined;
  // Up here, so that what the owner read is still known after a refusal in between.
  const shown = useShown<Tapped>(value && accounts && { look: value.look, read: readOf(value), pause: pauseFor(project), accounts: accounts.map(terms) }, {
    look: () => undefined, read: readChanged, pause: pauseChanged, accounts: (was, now) => accountsChanged(was, now, chosen ?? ""),
  });
  return (
    <section aria-labelledby={FOUND} className={cardVariants()}>
      <h2 id={FOUND} tabIndex={-1} className="scroll-mt-16 text-lg font-semibold">{value ? <>Pull request #<Inert text={value.id.name} /></> : "Pull request"}</h2>
      {(value || refusal) && look === "asking" && <p className="text-muted-foreground" role="status" aria-busy="true">Asking GitHub again. This can take a minute.</p>}
      {(value || refusal) && look === "unanswered" && <p className="note" role="status">No new answer came from GitHub.{value ? <> This is from <When at={value.readAt} />.</> : " This is from before."}</p>}
      {value ? <Found project={project} link={link} of={value} accounts={accounts} shown={shown} chosen={chosen} choose={choose} asking={look === "asking"} change={change} lost={lost !== undefined} send={(one) => send(one, false)} />
        : refusal ? <p className="note" role="alert"><Inert text={refusal.message} /></p>
        : <p className="text-muted-foreground" role="status" aria-busy="true">Asking GitHub for it. This can take a minute.</p>}
      {lost && <Lost path={path} sent={lost} change={change} send={() => send(lost, true)} />}
    </section>
  );
}

function Lost({ path, sent: { start, name }, change, send }: { path: string; sent: Sent; change: Change; send: () => void }) {
  const shown = useNothingShown();
  return (
    <>
      <Unsure at={path} what="review" where="the project" />
      <Act look="go" change={change} shown={shown} onAct={send}><span>Start the review of #<OneName text={start.id.name} /> with <Inert text={name} /></span></Act>
      <OneCommit version={start.version} />
    </>
  );
}

const OneCommit = ({ version }: { version: string }) => <p className="text-muted-foreground">It is about commit <code>{short(version)}</code> only. Whatever is pushed later needs another review.</p>;

function Found({ project, link, of, accounts, shown, chosen, choose, asking: again, change, lost, send }: {
  project: Project; link: string; of: Incoming; accounts: Account[] | undefined; shown: Shown<Tapped>; chosen: string | undefined; choose: (account: string) => void;
  asking: boolean; change: Change; lost: boolean; send: (one: Sent) => void;
}) {
  const others = of.whose === "others_copy";
  const written = useDraft<string>(fieldOf(project))[0]?.trim();
  // Somebody else's code runs only if the owner says so for what is on screen now.
  const [allowed, allow] = useConfirmed(shown);
  const [without, setWithout] = useState(false);
  const runs = of.checks.length > 0 && (others ? allowed : !without);
  const account = accounts?.find((a) => a.id === chosen);
  const choosing = useAsks(`review ${project.id}`);
  const asking = choosing.of(chosen);
  const whyNot = (a: Account) => tooOpen(a, of.whose) ?? notReady(a);
  const off =
    written && written !== link ? "The field above holds another link. Look at that one, or clear the field."
    : again ? "Off until GitHub has answered."
    : !account ? "Choose an agent first."
    : whyNot(account) ? whyNot(account)
    : account.budget === "spent" ? "This account’s budget is used up."
    : notNamed(asking);
  return (
    <>
      <About of={of} />
      <Fields change={change} unsure={lost}>
        <TheirChecks of={of} runs={runs} set={(yes) => (others ? allow(yes) : setWithout(!yes))} off={shown.changed.length > 0} />
        <fieldset>
          <legend className="font-semibold">Which agent reviews it?</legend>
          <Wait of={accounts ? { value: accounts } : {}} what="accounts">
            {(all) => (all.length === 0 ? <p className="text-muted-foreground">No agent tool was found. Look at <a className="text-primary" href={href(["accounts"])}>Accounts</a>.</p> : (
              <Choices>
                {all.map((a) => (
                  <Choice key={a.id} group="reviewer" checked={a.id === chosen} disabled={whyNot(a) !== undefined} onChoose={() => choose(a.id)} title={<Inert text={a.name} />}>
                    {tooOpen(a, of.whose) ?? <>{a.available && "Who pays: "}<Inert text={a.available ? a.pays : (a.why ?? "Not available")} /></>}
                  </Choice>
                ))}
              </Choices>
            ))}
          </Wait>
        </fieldset>
      </Fields>
      {accounts?.map((a) => <AskAgain key={a.id} account={a} useful={Boolean(a.asking) && !a.needsRestart} />)}
      {account && (
        <>
          <Facts rows={[["Who pays", <Inert text={account.pays} />], ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />] as [string, ReactNode]] : [])]} />
          <RunsAs account={account} />
          <Limit account={account} />
          <Kept account={account} />
          <Through account={account} who="worker" />
          <ChooseAsks group="reviewer" account={account} asking={asking} onAsk={(next) => choosing.ask(account.id, next)} />
        </>
      )}
      {project.paused && <p className="note"><b><Inert text={project.name} /> is paused.</b> With this tap the review starts, and everything else stays paused.</p>}
      <More title="What the reviewer is told">{() => (
        <>
          <p className="text-muted-foreground">With the tap below you approve this. The words of the author stand at its end, marked as theirs.</p>
          <Doc text={of.design} top={3} />
        </>
      )}</More>
      {!lost && <><Act look={account?.limit ? "plain" : "go"} change={change} shown={shown} off={off} {...askingFirst(account)} onAct={(was) => {
        const on = was.accounts.find((a) => a.id === chosen);
        if (!on) return;
        const { read } = was;
        const start = {
          look: was.look, id: read.id, version: read.version, design: read.design, checks: runs ? read.checks : [],
          ...chosenAccount(on), ...sentAsks(asking), ...was.pause,
        };
        send({ start, name: on.name, draft: choosing.draft });
      }}>
        <span>{account?.limit ? "Try the review anyway, of" : "Start the review of"} #<OneName text={of.id.name} />{account && <> with <Inert text={account.name} /></>}</span>
      </Act>
      <OneCommit version={of.version} /></>}
    </>
  );
}

/** Where its branch is, in words that say whose it is. */
function From({ whose, copy }: { whose: Whose; copy: string | undefined }) {
  if (whose === "place") return <>A branch in the repository itself</>;
  if (whose === "own_copy") return <>{copy === undefined ? "A copy" : <Name of={copy} />}, a copy of the same owner</>;
  return <><b>Somebody else’s copy</b>{copy === undefined ? ", which was removed since" : <>, <Name of={copy} /></>}</>;
}

const Author = ({ author }: { author?: string | undefined }) => (author === undefined ? <>Somebody whose account was removed</> : <Inert text={author} />);

/** The Host made it from the number. Anything else would be somebody's words. */
export const Link = ({ host, link }: { host: string; link: string }) => (link.startsWith(`https://${host}/`)
  ? <a className="break-all text-primary" href={link} target="_blank" rel="noreferrer">{link}</a> : <Inert text={link} />);

function About({ of }: { of: Incoming }) {
  const { earlier } = of;
  return (
    <>
      <Facts rows={[
        ["Link", <><Link host={of.host} link={of.link} />, read at <When at={of.readAt} /></>],
        ["Written by", <Author author={of.author} />],
        ["Comes from", <From whose={of.whose} copy={of.copy} />],
        ["For", <Name of={of.onto} />],
        ["Commit", <><code>{short(of.version)}</code>, compared with <code>{short(of.base)}</code></>],
      ]} />
      {earlier && (
        <p className="note">
          {earlier.version === of.version ? "This very commit has a review already: " : <>An earlier commit of it, <code>{short(earlier.version)}</code>, has a review: </>}
          <a className="text-primary" href={href(["tasks", earlier.taskId])}><Inert text={earlier.title} /></a>. This makes a new task.
        </p>
      )}
      <Said by="Its title, in the author’s words"><p><Inert text={of.title} /></p></Said>
      {of.text.trim() ? (
        <More title="Its text">{() => <Said by="In the author’s words"><Doc text={of.text} top={3} />{of.textCut && <p className="text-muted-foreground">It goes on at GitHub.</p>}</Said>}</More>
      ) : <p className="text-muted-foreground">It has no text.</p>}
      <TheirFiles of={of} />
    </>
  );
}

const WAS: Record<TheirFile["was"], string> = { added: "new", changed: "changed", removed: "removed" };
const HOLDS: Record<TheirFile["holds"], string | undefined> = { ordinary: undefined, program: "can be run", link: "a link", submodule: "another repository" };
const MOST = 8;

function TheirFiles({ of: { files, more, steering } }: { of: Incoming }) {
  const all = files.length + more;
  const rest = files.slice(MOST);
  const lines = (some: TheirFile[]) => some.map((file) => (
    <li key={file.path}>
      <Name of={file.path} /> <span className="text-sm text-muted-foreground">{[WAS[file.was], HOLDS[file.holds]].filter(Boolean).join(", ")}</span>
      {file.steers && <b className="text-sm"> tells agents what to do</b>}
    </li>
  ));
  return (
    <section aria-labelledby="their-files" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h3 id="their-files" className="font-semibold">{all === 0 ? "It changes no file" : `${count(all, "file")} changed`}</h3>
      {steering > 0 && (
        <p>
          <b>{steering === 1 ? "One of them tells" : `${steering} of them tell`} agents what to do.</b> The reviewer’s own folder keeps {steering === 1 ? "it" : "them"} as
          before this pull request. It sees the new {steering === 1 ? "one" : "ones"} only as a difference.
        </p>
      )}
      <ul className="grid list-none gap-0.5">{lines(files.slice(0, MOST))}</ul>
      {rest.length > 0 && <More title={count(rest.length, "more file")}>{() => <ul className="grid list-none gap-0.5">{lines(rest)}</ul>}</More>}
      {more > 0 && <p className="text-muted-foreground">And {count(more, "more file")}, which you can see at GitHub.</p>}
    </section>
  );
}

function TheirChecks({ of: { checks, keptOut, whose }, runs, set, off }: { of: Incoming; runs: boolean; set: (yes: boolean) => void; off: boolean }) {
  return (
    <section aria-labelledby="their-checks" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h3 id="their-checks" className="font-semibold">Checks</h3>
      {checks.length > 0 ? (
        <>
          <Tick checked={runs} disabled={off} onTick={set}>Run the project’s checks on it</Tick>
          <p><Inert text={list(checks)} />. <b>{checks.length === 1 ? "It runs" : "They run"} the code of this pull request on this computer,</b> in the closed room that every check has.{whose === "others_copy" && " This one comes from somebody else, so nothing of it runs before you say so."} The review works without {checks.length === 1 ? "it" : "them"} too.</p>
        </>
      ) : <p>{keptOut.length > 0 ? "None runs here." : "This project has none."} The reviewer only reads.</p>}
      {keptOut.length > 0 && <p className="text-muted-foreground"><Inert text={list(keptOut)} /> never {keptOut.length === 1 ? "runs" : "run"} on a pull request, because {keptOut.length === 1 ? "it opens" : "they open"} this computer’s own network.</p>}
    </section>
  );
}

/** On the task of a review: what it is about. All of it was fixed by the tap. */
export function Reviews({ of }: { of: Review }) {
  return (
    <section className={cardVariants()} aria-labelledby="reviews">
      <h3 id="reviews" className="text-lg font-semibold">What is reviewed</h3>
      <Facts rows={[
        ["Pull request", <Link host={of.host} link={of.link} />],
        ["Written by", <Author author={of.author} />],
        ["Comes from", <From whose={of.whose} copy={of.copy} />],
        ["Commit", <><code>{short(of.version)}</code>, read at <When at={of.readAt} /></>],
        ["Checks", of.checks.length ? <><Inert text={list(of.checks)} />, on the author’s code</> : "None runs the author’s code"],
        ...(of.follows === undefined ? [] : [["Before", <a className="text-primary" href={href(["tasks", of.follows])}>The review of an earlier look</a>] as [string, ReactNode]]),
      ]} />
      <p className="text-muted-foreground">What the reviewer says is an opinion. Accepting it ends this task, and merges and sends nothing.</p>
    </section>
  );
}
