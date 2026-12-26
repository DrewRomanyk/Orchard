import { useEffect, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Answer, HelpRequest, Inbox, InboxItem, LookedAt, Phase, Task } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { Textarea } from "../components/textarea.tsx";
import { ArrowLeft, ArrowRight } from "../components/icons.tsx";
import { Inert } from "../text/Text.tsx";
import { isField, onTop } from "../ui/focus.ts";
import { Act, Title, Wait } from "../ui/parts.tsx";
import { href, NEEDS_YOU } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead, useWords } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { undecided, whyFinal, worker, workerChanged } from "./facts.ts";
import { questionChanged, wording } from "./answer.ts";
import { Outdates } from "./Question.tsx";

// What the Lead answered in place of the owner, one at a time. That they looked at one decides nothing.

export function AnswersPage() {
  const inbox = useRead(paths.read.inbox);
  return <div className="min-h-dvh bg-background"><Wait of={inbox} what="the Lead’s answers">{({ items }) => <Through answered={items.filter(({ kind }) => kind === "lead_answered")} />}</Wait></div>;
}

/** Those that were there when the page opened, because each one leaves the inbox once it was looked at. */
function Through({ answered }: { answered: InboxItem[] }) {
  const [all] = useState(answered);
  const [at, go] = useState(0);
  const [correcting, correct] = useState<string>();
  const item = all[at];
  const others = all.slice(at + 1);
  const left = all.slice(at).flatMap(({ requestId }) => requestId ?? []);
  const step = (to: number) => {
    if (to < 0 || to > all.length) return;
    correct(undefined);
    go(to);
    focusOn("title");
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!item || event.metaKey || event.ctrlKey || event.altKey || event.repeat || isField(document.activeElement) || onTop()) return;
      const act = { f: () => document.getElementById("fine")?.querySelector("button")?.click(), c: () => document.getElementById("correct")?.click(), arrowleft: () => step(at - 1), arrowright: () => step(at + 1) }[event.key.toLowerCase()];
      if (!act) return;
      event.preventDefault();
      act();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
  if (!item) {
    return (
      <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] justify-items-start gap-4 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
        <Title name="The Lead’s answers" className="font-sans text-xl font-bold">{all.length ? "That was all" : "Nothing to look through"}</Title>
        <a href={NEEDS_YOU} className={buttonVariants({ className: "no-underline" })}>Back to Home</a>
      </div>
    );
  }
  return (
    <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-3 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <div className="flex items-center gap-1 text-sm text-muted-foreground">
        <span className="mr-1">{at + 1} of {all.length}</span>
        <Button variant="ghost" size="icon" aria-label="The one before" title="The one before (←)" disabled={at === 0} focusableWhenDisabled onClick={() => step(at - 1)}><ArrowLeft /></Button>
        <Button variant="ghost" size="icon" aria-label="The next one" title="The next one (→)" onClick={() => step(at + 1)}><ArrowRight /></Button>
        <a className="ml-auto truncate text-primary touch:inline-flex touch:min-h-touch touch:items-center" href={href(["tasks", item.taskId], { phase: item.phaseId, question: item.requestId })}>Open task</a>
      </div>
      <Title key={item.id} name="The Lead’s answers" className="font-sans text-xl font-bold tracking-normal"><Inert text={item.title} /></Title>
      <One key={`one ${item.id}`} item={item} correcting={correcting === item.id} correct={(on) => correct(on ? item.id : undefined)} next={() => step(at + 1)}>
        <div id="fine"><Fine look="go" title="F" questions={left.slice(0, 1)} done={() => go((now) => (now === at ? at + 1 : now))}>Fine</Fine></div>
      </One>
      {others.length > 0 && correcting !== item.id && (
        <section aria-labelledby="others" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 pt-8 text-sm">
          <h2 id="others" className="text-sm font-semibold text-muted-foreground">Also answered</h2>
          <ul className="oneline w-full list-none divide-y divide-border border-y border-border pl-0!">{others.map(({ id, title }) => <li key={id} className="py-1.5"><Inert text={title} /></li>)}</ul>
          <Fine key={item.id} questions={left} done={() => go(all.length)}>{`Mark all ${left.length} as fine`}</Fine>
        </section>
      )}
    </div>
  );
}

/** That the owner looked at these answers. It decides nothing. */
function Fine({ questions, done, children, ...looks }: { questions: string[]; done: () => void; children: string; look?: "go"; title?: string }) {
  const change = useChange();
  const shown = useShown({ questions }, { questions: "the list" });
  return (
    <Act change={change} shown={shown} {...looks} onAct={(was) => void change.send<Inbox, LookedAt>(`${paths.read.inbox}/looked-at`, was, {
      say: was.questions.length === 1 ? "Fine" : `${count(was.questions.length, "answer")} are fine`, shows: paths.read.inbox, done, focus: "title",
    })}>{children}</Act>
  );
}

function One({ item, correcting, correct, next, children }: { item: InboxItem; correcting: boolean; correct: (on: boolean) => void; next: () => void; children: ReactNode }) {
  const loaded = useRead(paths.read.task(item.taskId));
  return (
    <Wait of={loaded} what="the answer">
      {(task) => {
        const request = task.requests.find(({ id }) => id === item.requestId);
        const phase = task.phaseDetails.find(({ id }) => id === item.phaseId);
        const answer = request?.answer;
        if (!request || !phase || !answer) return <p>It has no answer any more.</p>;
        const final = whyFinal(request, phase, task);
        return (
          <>
            <p className="text-[1.0625rem] leading-normal"><Inert text={answer.label} /></p>
            {answer.note && answer.note !== answer.label && <p><Inert text={answer.note} /></p>}
            {answer.consequence && <p className="text-muted-foreground"><Inert text={answer.consequence} /></p>}
            <p className="text-muted-foreground">{answer.basis ? <>Based on: <Inert text={answer.basis} /></> : "It did not say what it rests on."}</p>
            {answer.kind !== "interpretation" ? <p className="font-semibold text-done">Corrected</p>
              : correcting && !final ? <Correct request={request} phase={phase} task={task} close={() => correct(false)} next={next} />
              : (
                <div className="flex flex-wrap items-start gap-2 pt-5">
                  {!final && <Button id="correct" variant="outline" title="C" aria-keyshortcuts="C" onClick={() => correct(true)}>Correct…</Button>}
                  {children}
                </div>
              )}
            {final && <p className="text-sm text-muted-foreground"><Inert text={final} /></p>}
          </>
        );
      }}
    </Wait>
  );
}

/** The owner's own words take the place of the Lead's answer, and the worker gets them. */
function Correct({ request, phase, task, close, next }: { request: HelpRequest; phase: Phase; task: Task; close: () => void; next: () => void }) {
  const key = `answer ${request.id}`;
  const [words, set, drop] = useWords(key, JSON.stringify([request.wordings, request.ask, request.situation, request.options]));
  const change = useChange();
  const outdates = undecided(phase);
  const shown = useShown({ question: wording(request), receiver: worker(phase), outdates }, { question: questionChanged, receiver: workerChanged, outdates: "the result that waits for you" });
  const note = words.text.trim();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 pt-3">
      <label htmlFor="right" className="font-semibold">What is right?</label>
      <Textarea id="right" autoFocus rows={2} value={words.text} onChange={(event) => set({ text: event.target.value })} />
      {outdates && <Outdates />}
      <div className="flex flex-wrap items-start gap-2">
        <Button variant="outline" onClick={() => { drop(); close(); }}>Keep the Lead’s answer</Button>
        <Act look="go" change={change} shown={shown} off={!note && "Write your answer first."} onAct={({ question, receiver, outdates }) => void change.send<Task, Answer>(`${paths.request(request.id)}/answer`, {
          version: question.version, publication: question.publication, note, ...receiver, ...(outdates && { outdates: outdates.id }),
        }, { say: "Corrected", shows: paths.read.task(task.id), sent: key, done: next })}>Correct it</Act>
      </div>
    </div>
  );
}
