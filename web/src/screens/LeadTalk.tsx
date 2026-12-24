import { useLayoutEffect, useRef } from "react";
import * as paths from "../api/paths.ts";
import { together } from "../api/host.ts";
import type { Account, Lead, LeadMessage } from "../api/types.ts";
import { Textarea } from "../components/textarea.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { Missing, Title, WaitPage, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useDraft, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { ToLead, waiting } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";

/** The Host sends no more than this at once. */
const MOST = 100;

/** Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing. */
export function LeadTalkPage({ id }: { id: string }) {
  const [projects, talk] = [useRead(paths.read.projects), useRead(paths.read.leadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ projects, talk })} name="project">
      {({ projects, talk }) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        const { lead } = project;
        return (
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            <div className="grid gap-1">
              <p className="text-sm"><a className="text-primary" href={href(["projects", id])}><Inert text={project.name} /></a></p>
              <Title name={`The Lead of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">The Lead of <Inert text={project.name} /></Title>
              {lead && <Now lead={lead} accounts={accounts} project={id} />}
            </div>
            {talk.length === MOST && <p className="text-sm text-muted-foreground">These are the newest {MOST} messages.</p>}
            <Messages talk={talk} accounts={accounts} working={lead?.status === "working"} />
            {lead ? <Write project={id} lead={lead} talk={talk} />
              : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id])}>Choose one on the project’s page</a>, and then you can write to it.</p>}
          </div>
        );
      }}
    </WaitPage>
  );
}

function Now({ lead, accounts, project }: { lead: Lead; accounts: Account[] | undefined; project: string }) {
  return (
    <p className="text-muted-foreground">
      {lead.status === "working" ? <span className="font-semibold text-working">At work</span> : "Not at work"}. Its account is <Inert text={accountName(accounts, lead.accountId)} />.{" "}
      <a className="text-primary" href={href(["projects", project])}>Its log and its settings</a>
    </p>
  );
}

function Messages({ talk, accounts, working }: { talk: LeadMessage[]; accounts: Account[] | undefined; working: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  // The newest is what one comes for. Later ones only move the page if the owner moves it.
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, []);
  return (
    <div role="log" aria-label="What you and the Lead wrote" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {talk.map((one) => one.from === "lead" ? (
        <Said key={one.n} by={`The Lead, with ${accountName(accounts, one.by)}`}>
          <p><Inert text={one.text} /></p>
          <p className="text-sm text-muted-foreground"><When at={one.at} /></p>
        </Said>
      ) : (
        <div key={one.n} role="group" aria-label="You" className="grid max-w-[85%] gap-1.5 justify-self-end rounded-lg border border-border bg-hover px-3.5 py-2.5">
          <p><Inert text={one.text} /></p>
          <p className="text-sm text-muted-foreground"><When at={one.at} />{stateOf(one, working)}</p>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

function stateOf({ state }: LeadMessage, working: boolean): string {
  if (state === "with_lead") return ". The Lead has read it.";
  if (state === "waits") return working ? ". The Lead has not read it yet." : ". It waits until you start the Lead.";
  return "";
}

const FIELD = "to-lead";

function Write({ project, lead, talk }: { project: string; lead: Lead; talk: LeadMessage[] }) {
  const key = `lead ${project}`;
  const [text = "", set] = useDraft<string>(key);
  const waits = lead.status === "working" ? 0 : waiting(talk).length;
  return (
    <section aria-label="Write to the Lead" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-t border-border pt-4">
      <label htmlFor={FIELD} className="font-semibold">Give the Lead work, or ask it something</label>
      <Textarea id={FIELD} rows={3} value={text} onChange={(event) => set(event.target.value || undefined)} />
      {waits > 0 && <p>{waits === 1 ? "Your message above has" : `${waits} of your messages above have`} no answer yet. The Lead gets {waits === 1 ? "it" : "them"} as soon as you start it, also without more words.</p>}
      <ToLead project={project} lead={lead} talk={talk} written={{ text, key }} focus={FIELD} />
    </section>
  );
}
