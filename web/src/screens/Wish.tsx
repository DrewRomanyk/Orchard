import * as paths from "../api/paths.ts";
import type { DeclineWish, LetRuleCount, PutWishAway, SaidNo, Task, Wish, WishBy, WishToSend } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More, Quote, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { list } from "../ui/words.ts";

const WHO: Record<Exclude<WishBy, "rule">, string> = { agent: "The agent that worked on this", lead: "The Lead" };
/** What stands there whatever becomes of a wish. */
const FOCUS = "title";
const HOLDS = "A no holds for this task: no rule of yours opens a pull request for it, whatever comes later, until you send one yourself or let the rule count here again. An agent can ask again once you accepted something new, and that waits for your tap.";

/** That somebody else wants a pull request, or that the owner said no to one. One line, which opens to the reason and to every way out of it. */
export const Wishes = ({ task }: { task: Task }) => <>{task.wish && <Asked task={task} wish={task.wish} />}{task.saidNo && <No task={task} no={task.saidNo} />}</>;

/** It only says so. What would leave stands where the owner sends it. */
function Asked({ task, wish: { id, by, state, why, problem, allowed, at } }: { task: Task; wish: Wish }) {
  const change = useChange();
  const shown = useShown({ id }, { id: "what is out of date" });
  const old = state === "old";
  const says = <>{by === "rule" ? "By your rule, Orchard would open a pull request for this" : `${WHO[by]} ${old ? "asked" : "asks"} for a pull request`}, <When at={at} /></>;
  const reason = why && <p>The reason given: <Quote text={why} /></p>;
  return (
    <section aria-label="Asked for" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      {problem && <p className="note"><b>{old ? "It is out of date, so nobody can send it." : "It waits for you, although your rule covers it."}</b> <Inert text={problem} /></p>}
      {old ? (
        <>
          <p>{says}</p>
          {reason}
          <Act change={change} shown={shown} onAct={(was) => void change.send<Task, PutWishAway>(paths.task(task.id) + "/wish/put-away", { wish: was.id }, {
            say: "It is put away", shows: paths.read.task(task.id), focus: FOCUS,
          })}>Put it away</Act>
        </>
      ) : (
        <More title={<span className="font-normal">{says}</span>}>{() => (
          <>
            {reason}
            {!problem && (
              <p className="text-muted-foreground">
                {allowed ? "You allowed this for the project. Orchard opens it as soon as you accepted everything, unless something speaks against it."
                  : state === "waits" ? "Nothing leaves this computer before you accepted everything of the task and sent it."
                  : "Nothing has left this computer. What it proposes stands where you send it."}
              </p>
            )}
            <p className="text-sm text-muted-foreground">{HOLDS}</p>
            <div><Decline task={task} wish={id} /></div>
          </>
        )}</More>
      )}
    </section>
  );
}

/** The same no for what waits and for what a rule is just sending. */
function Decline({ task, wish }: { task: Task; wish: string }) {
  const change = useChange();
  const shown = useShown({ wish }, { wish: "what was asked for" });
  return <Act change={change} shown={shown} onAct={(was) => void change.send<Task, DeclineWish>(paths.task(task.id) + "/wish/decline", { wish: was.wish }, {
    say: "No rule opens it", shows: paths.read.task(task.id), focus: FOCUS,
  })}>No, do not open it</Act>;
}

/** A rule is sending it right now. */
export const StopIt = ({ task, wish }: { task: Task; wish: string }) => (
  <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
    <Decline task={task} wish={wish} />
    <p className="text-sm text-muted-foreground">You can still stop it before it is open. Its branch can be at GitHub already, and stays there. {HOLDS}</p>
  </div>
);

/** What the no of the owner still does, and how it ends. */
function No({ task, no: { id, at, rule, says } }: { task: Task; no: SaidNo }) {
  const change = useChange();
  const shown = useShown({ id, rule }, { id: "what you said no to", rule: "your rule" });
  return (
    <section aria-label="Your no">
      <More title={<span className="font-normal">You said no to a pull request for this task, <When at={at} /></span>}>{() => (
        <>
          <p className="text-muted-foreground">{HOLDS}</p>
          {rule !== undefined && says && (
            <>
              <p>The rule of the project: <Inert text={says} /></p>
              <p className="text-sm text-muted-foreground">If it counts here again, it is for what you accept or somebody asks for from then on. What is accepted already still waits for your tap.</p>
              <div><Act change={change} shown={shown} onAct={(was) => void change.send<Task, LetRuleCount>(paths.task(task.id) + "/wish/let-rule-count", { no: was.id, rule: was.rule ?? 0 }, {
                say: "The rule counts here again", shows: paths.read.task(task.id), focus: FOCUS,
              })}>Let the rule count here again</Act></div>
            </>
          )}
        </>
      )}</More>
    </section>
  );
}

/** Whose words would be sent, so that nobody takes them for Orchard’s. */
export function Theirs({ wish: { by, gave }, own, busy }: { wish: WishToSend; own: () => void; busy: boolean }) {
  const words = ["title", "text"].filter((name) => gave.includes(name)).map((name) => `the ${name}`);
  return by !== "rule" && gave.length > 0 && (
    <div className="note grid justify-items-start gap-2">
      <p>
        <b>{WHO[by]} asked for this.</b>{" "}
        {words.length > 0 && <>What stands here as {list(words)} is its own. Read it before you send it.</>}
        {gave.includes("draft") && " It also chose whether this is a draft."}
      </p>
      <Button variant="outline" aria-disabled={busy} onClick={() => { if (!busy) own(); }}>Take Orchard’s proposal instead</Button>
    </div>
  );
}
