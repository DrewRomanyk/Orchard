import * as paths from "../api/paths.ts";
import type { InboxItem, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Place, Quote, Title, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";
import { NotDelivered } from "./Delivery.tsx";
import { whyFinal } from "./facts.ts";
import { Chosen, TakeOver } from "./Question.tsx";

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
  branch: ["Not in your repository", ""],
};

function link(item: InboxItem): string {
  return href(["tasks", item.taskId], {
    phase: item.phaseId,
    question: item.requestId,
    show: item.kind === "approve_design" ? "design" : undefined,
  });
}

/** What stops work until the owner has read and decided. Everything else can wait for a good moment. */
const FIRST: InboxItem["kind"][] = ["question", "result"];
const isFirst = (item: InboxItem) => FIRST.includes(item.kind);

/** The items of one task stay together. Tasks with a question or a result come first, else the Host's order holds. */
function byTask(items: InboxItem[]): InboxItem[][] {
  const groups = new Map<string, InboxItem[]>();
  for (const item of items) groups.set(item.taskId, [...(groups.get(item.taskId) ?? []), item]);
  const sorted = [...groups.values()].map((group) => [...group.filter(isFirst), ...group.filter((item) => !isFirst(item))]);
  return [...sorted.filter((group) => group.some(isFirst)), ...sorted.filter((group) => !group.some(isFirst))];
}

export function InboxPage() {
  const inbox = useRead(paths.read.inbox);
  const needs = inbox.value?.items.filter((item) => item.section === "needs_you");
  const n = needs?.length;
  const of = (kind: InboxItem["kind"]) => needs?.filter((item) => item.kind === kind).length ?? 0;
  const first = [of("question") && count(of("question"), "question"), of("result") && count(of("result"), "result")].filter((x) => x !== 0);
  return (
    <div className="page">
      <Title name={n ? `(${n}) Inbox` : "Inbox"}>
        {n === undefined ? "Inbox" : n === 0 ? "Nothing needs you" : n === 1 ? "One thing needs you" : `${n} things need you`}
      </Title>
      {n ? (
        <p className="lede">
          {of("branch") > 0 && `${of("branch") === 1 ? "An accepted commit is" : `${of("branch")} accepted commits are`} not in your repository yet. `}
          {first.length ? `${list(first)} ${of("question") + of("result") === 1 ? "holds" : "hold"} up work. The rest can wait for a good moment.`
            : !of("branch") ? "Nothing is held up. These can wait for a good moment." : n > of("branch") && "The rest can wait for a good moment."}
        </p>
      ) : null}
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
                  <ul className="plain">
                    {key !== "needs_you" ? inside.map((item) => <li key={item.id} className="item"><Item item={item} /></li>)
                      : byTask(inside).map((group) => <Group key={group[0]!.taskId} items={group} />)}
                  </ul>
                </section>
              );
            })}
          </>
        )}
      </Wait>
    </div>
  );
}

function Group({ items }: { items: InboxItem[] }) {
  const [only] = items;
  if (items.length === 1) return <li className={isFirst(only!) ? "item first" : "item"}><Item item={only!} /></li>;
  return <li className={items.some(isFirst) ? "group first" : "group"}><OneTask id={only!.taskId} items={items} /></li>;
}

function OneTask({ id, items }: { id: string; items: InboxItem[] }) {
  const title = useRead(paths.read.task(id)).value?.title ?? "One task";
  return (
    <>
      <h3><Inert text={title} /></h3>
      {items.map((item) => <div key={item.id} className="item"><Item item={item} under={title} /></div>)}
    </>
  );
}

/** `under` is the task's name if it already stands above. */
function Item({ item, under }: { item: InboxItem; under?: string }) {
  const withLead = item.kind === "question" && item.section !== "needs_you";
  const [label, verb] = KIND[item.kind];
  // Under its task's own name, a line that only repeats the name says what is new instead.
  const bare = under !== undefined && item.kind === "approve_design";
  return (
    <>
      <p className="src">
        <b>{withLead ? "The Lead is looking at it" : label}</b>
        <Inert text={item.project} />
        <When at={item.at} />
      </p>
      <a className="cover oneline" href={link(item)}><Inert text={bare ? item.detail : item.title} /></a>
      {item.kind === "lead_answered" ? <LeadAnswered item={item} />
        : item.kind === "branch" ? <BranchMissing item={item} />
        : item.kind === "result" ? <p className="quiet">The worker says: <Quote text={item.detail} /></p>
        : !bare && item.detail !== under && <p className="quiet oneline"><Inert text={item.detail} /></p>}
      {withLead && <Take item={item} />}
      {item.section === "needs_you" && verb && <span className="btn verb" aria-hidden="true">{verb}</span>}
    </>
  );
}

const requestOf = (task: Task | undefined, item: InboxItem) => task?.requests.find((r) => r.id === item.requestId);

/** The answer and what it rests on, because the owner may want to correct it. */
function LeadAnswered({ item }: { item: InboxItem }) {
  const task = useRead(paths.read.task(item.taskId)).value;
  const request = requestOf(task, item);
  const phase = task?.phaseDetails.find((p) => p.id === item.phaseId);
  const answer = request?.answer;
  if (!task || !phase || !answer) return <p className="quiet"><Inert text={item.detail} /></p>;
  const final = whyFinal(request, phase, task);
  return (
    <>
      <Chosen answer={answer} />
      {answer.note && <p>Its note: <Quote text={answer.note} /></p>}
      {answer.basis && <p className="quiet">Based on: <Quote text={answer.basis} /></p>}
      {final ? <p className="quiet"><Inert text={final} /></p>
        : <p className="above"><a href={href(["tasks", item.taskId], { phase: item.phaseId, question: item.requestId, correct: 1 })}>
          Correct this
        </a></p>}
    </>
  );
}

/** Orchard's own problem, so the reason is never shown as something a worker said. */
function BranchMissing({ item }: { item: InboxItem }) {
  const phase = useRead(paths.read.task(item.taskId)).value?.phaseDetails.find((p) => p.id === item.phaseId);
  if (phase?.delivery?.state !== "failed") return null;
  return <div className="above"><Place id={`phase ${phase.id}`} /><NotDelivered phase={phase} /></div>;
}

function Take({ item }: { item: InboxItem }) {
  const request = requestOf(useRead(paths.read.task(item.taskId)).value, item);
  if (!request || request.with !== "lead" || request.state !== "open") return null;
  return <div className="above"><TakeOver request={request} to={link(item)} /></div>;
}
