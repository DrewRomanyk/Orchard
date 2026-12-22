import * as paths from "../api/paths.ts";
import type { InboxItem, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Title, Wait, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useChange, useRead } from "../ui/use.ts";

const SECTIONS = [
  ["needs_you", "Needs you"],
  ["working", "Working"],
  ["waiting", "Waiting"],
  ["settled", "Settled"],
] as const;

const KIND: Record<InboxItem["kind"], [label: string, verb: string]> = {
  question: ["Question", "Read and answer"],
  result: ["Result ready", "Review the result"],
  stopped: ["Stopped", "See what happened"],
  continue: ["Ready to continue", "Look and continue"],
  approve_design: ["Design to approve", "Read the design"],
  start: ["Ready to start", "Look and start"],
  working: ["Working", ""],
  waiting: ["Waiting", ""],
  lead_answered: ["The Lead answered", ""],
  done: ["Done", ""],
};

function link(item: InboxItem): string {
  return href(["tasks", item.taskId], {
    phase: item.phaseId,
    question: item.requestId,
    show: item.kind === "approve_design" ? "design" : undefined,
  });
}

export function InboxPage() {
  const inbox = useRead(paths.read.inbox);
  const needs = inbox.value?.items.filter((item) => item.section === "needs_you").length;
  return (
    <div className="page">
      <Title name={needs ? `(${needs}) Inbox` : "Inbox"}>
        {needs === undefined ? "Inbox" : needs === 0 ? "Nothing needs you" : needs === 1 ? "One thing needs you" : `${needs} things need you`}
      </Title>
      <Wait of={inbox} what="your Inbox">
        {({ items }) => (
          <>
            {items.length === 0 && (
              <p>Nothing here yet. <a href={href(["projects"])}>Open a project</a> and write its first task.</p>
            )}
            {SECTIONS.map(([key, name]) => {
              const inside = items.filter((item) => item.section === key);
              if (!inside.length) return null;
              return (
                <section key={key} className={`inbox ${key}`} aria-labelledby={`s-${key}`}>
                  <h2 id={`s-${key}`}>{name} <span className="count">{inside.length}</span></h2>
                  <ul className="plain">{inside.map((item) => <Item key={item.id} item={item} />)}</ul>
                </section>
              );
            })}
          </>
        )}
      </Wait>
    </div>
  );
}

function Item({ item }: { item: InboxItem }) {
  const withLead = item.kind === "question" && item.section !== "needs_you";
  const [label, verb] = KIND[item.kind];
  return (
    <li className="item">
      <p className="src">
        <b>{withLead ? "The Lead is looking at it" : label}</b>
        <Inert text={item.project} />
        <When at={item.at} />
      </p>
      <a className="cover" href={link(item)}><Inert text={item.title} /></a>
      {item.kind === "lead_answered" ? <LeadAnswered item={item} /> : <p className="quiet"><Inert text={item.detail} /></p>}
      {withLead && <TakeOver item={item} />}
      {item.section === "needs_you" && verb && <span className="btn verb" aria-hidden="true">{verb}</span>}
    </li>
  );
}

const requestOf = (task: Task | undefined, item: InboxItem) => task?.requests.find((r) => r.id === item.requestId);

/** The answer and what it rests on, because the owner may want to correct it. */
function LeadAnswered({ item }: { item: InboxItem }) {
  const answer = requestOf(useRead(paths.read.task(item.taskId)).value, item)?.answer;
  if (!answer) return <p className="quiet"><Inert text={item.detail} /></p>;
  return (
    <>
      <p><Inert text={answer.label} /></p>
      {answer.basis && <p className="quiet">Based on: <Inert text={answer.basis} /></p>}
      <p className="above"><a href={href(["tasks", item.taskId], { phase: item.phaseId, question: item.requestId, correct: 1 })}>
        Correct this
      </a></p>
    </>
  );
}

function TakeOver({ item }: { item: InboxItem }) {
  const change = useChange();
  const request = requestOf(useRead(paths.read.task(item.taskId)).value, item);
  if (!request || request.with !== "lead" || request.state !== "open") return null;
  return (
    <div className="above">
      <Act change={change} onAct={() => void change.send(paths.request(request.id) + "/take", { version: request.version }, {
        say: "The question is yours now",
        shows: paths.read.task(item.taskId),
        done: () => go(link(item)),
      })}>Answer it myself</Act>
    </div>
  );
}
