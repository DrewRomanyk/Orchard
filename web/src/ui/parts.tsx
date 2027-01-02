import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import type { Loaded } from "../api/host.ts";
import type { Check, Command } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { TickMark } from "../components/choice.tsx";
import { ChevronRight } from "../components/icons.tsx";
import { Inert } from "../text/Text.tsx";
import { firstFailure } from "./failure.ts";
import { useCopy } from "./copy.ts";
import { arrive, isUnheard, staysThere } from "./focus.ts";
import { NEEDS_YOU } from "./route.ts";
import { useClock, useSettings } from "./settings.ts";
import { useNothingShown, type Shown } from "./shown.ts";
import { isHeld } from "./keys.ts";
import { beganOn, refuses, UNCLEAR, useMoved } from "./moved.ts";
import { FRAME } from "./trouble.ts";
import { earlierWords, passages, VoiceContext, useHost, useSent, useStatus, type Change, type Words } from "./use.ts";
import { nameWindow } from "./window.ts";
import { exactly, list, shortly } from "./words.ts";
import { cn } from "cn";

/** Of a button that is off and stays focusable, so that its reason can be read. */
export const IS_OFF = "aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:bg-transparent aria-disabled:text-muted-foreground";
const CHANGED = "The page had just changed here, so nothing was sent.";
/** `first` is the answer that somebody suggests. */
const LOOKS = { go: "default", plain: "outline", first: "outline", stop: "destructive" } as const;

/**
 * A button that asks the Host for something, with everything that belongs to it: what changed since
 * the owner read it, why it cannot be used, and what the Host said. It hands over the facts the
 * owner read, and nothing newer. It stays focusable while it cannot be used, so the reason can be
 * read. `off` is that reason. `about` is the ID of a heading
 * that says what it is about, where several buttons have the same name. `sending` is what it says meanwhile, and `late` what it says instead after a
 * few seconds, for something that can take long. `second` is for a button beside another one with the same `shown` and
 * `change`: that one already says what changed and what the Host refused. `hush` keeps the reason for a screen reader, where nobody has to be told, and "all" does so also with what holds for every button.
 */
export function Act<T extends object>({ checked, children, shown, onAct, change, off, about, look = "plain", size, title, also = [], sending = "Sending…", late, second = false, hush = false, className, button: given, beside, means: more, who, retry }: {
  children: ReactNode;
  checked?: boolean;
  shown: Shown<T>;
  onAct: (was: T) => void;
  change: Change;
  /** The page has offered another try even though it may still be reconnecting. */
  retry?: boolean;
  off?: string | false | undefined;
  about?: string | undefined;
  look?: keyof typeof LOOKS;
  size?: "sm" | undefined;
  title?: string | undefined;
  /** More answers to the same question, each with a button of its own beside the first. */
  also?: { name: ReactNode; onAct: (was: T) => void; look?: keyof typeof LOOKS; title?: string }[];
  sending?: string | undefined;
  late?: string | undefined;
  second?: boolean;
  hush?: boolean | "all";
  className?: string;
  button?: RefObject<HTMLButtonElement | null>;
  /** Whom a tap reaches, where the button does not say it. See `useMoved`. */
  who?: string | undefined;
  /** The other half of this button, such as a menu with more ways to do it. It works also while this half is off. */
  beside?: ReactNode;
  /** What a tap can do besides that is not in the facts, such as with a key held. If it changes under a finger, that tap counts for nothing, and so if the key itself goes down or up. */
  means?: string | undefined;
}) {
  const { online } = useStatus();
  const id = useId();
  const own = useId();
  const mine = useRef<HTMLButtonElement>(null);
  const button = given ?? mine;
  const { press, misses, stands } = useMoved(button, who);
  const [missed, miss] = useState<{ why: string; retry: boolean | undefined }>();
  if (missed && missed.retry !== retry) miss(undefined);
  const explain = (why?: string) => {
    const message = retry && why === CHANGED ? "The page had just changed here. The second tap sent nothing."
      : retry ? "The second tap sent nothing." : why;
    if (message) refuses(() => flushSync(() => miss({ why: message, retry })));
  };
  const { facts, changed } = shown;
  const reason = !online ? "Off until Orchard answers again."
    : changed.length ? "Off until you have read what changed."
    : !facts ? "Off until everything has loaded."
    : off;
  const disabled = Boolean(reason) || change.busy;
  const means = (held = false) => (disabled ? undefined : JSON.stringify([facts, more, more !== undefined && held]));
  const all = [{ name: children, onAct, look, title }, ...also];
  const draw = ({ name, onAct, look = "plain", title }: (typeof all)[number], i: number) => (
    <button
      key={i}
      ref={(one) => {
        if (i === 0) button.current = one;
        stands(one, means);
      }}
      id={i === 0 ? own : undefined}
      type="button"
      title={title}
      className={cn(checked !== undefined ? "flex min-h-touch cursor-pointer items-center gap-2 text-sm font-semibold" : buttonVariants({ variant: disabled ? "outline" : LOOKS[look], size }), look === "first" && "border-primary bg-accent text-primary", "font-sans transition-none", IS_OFF, className)}
      role={checked === undefined ? undefined : "checkbox"}
      aria-checked={checked}
      aria-disabled={disabled}
      aria-describedby={[about, reason && id].filter(Boolean).join(" ") || undefined}
      // A key that is still held down was meant for whatever had the focus before.
      onKeyDown={(event) => {
        if (!event.repeat) press(event.currentTarget, "key", means());
        else if (event.key === "Enter") event.preventDefault();
      }}
      onPointerDown={(event) => press(event.currentTarget, "finger", means(isHeld(event)))}
      // The second tap of a double tap was aimed at whatever was here before.
      onClick={(event) => {
        if (disabled || !facts || event.detail > 1) {
          if (retry) explain();
          return;
        }
        // A key on the button does what the button says, whatever else is held.
        const by = event.detail === 0 ? "key" : "finger", held = by === "finger" && isHeld(event);
        const why = misses(event.currentTarget, by, means(held));
        if (why) {
          const changedKey = more !== undefined && by === "finger" && !misses(event.currentTarget, by, means(!held));
          return explain(changedKey ? "The key went down or up during the click, so nothing was sent."
            : why === "changed" ? CHANGED : UNCLEAR);
        }
        miss(undefined);
        onAct(facts);
      }}
    >
      {checked !== undefined && <TickMark checked={checked} />}
      {name}
    </button>
  );
  return (
    <div className="act">
      {!second && <Place id={change.place} />}
      {!second && changed.length > 0 && <Changed shown={shown} then={button} about={own} why={id} />}
      {also.length ? <div className="flex max-w-full flex-wrap gap-1.5">{all.map(draw)}</div>
        : beside ? <div className="flex max-w-full gap-px [&>:first-child]:rounded-r-none">{all.map(draw)}{beside}</div> : all.map(draw)}
      {reason && <span className={hush === "all" || hush && reason === off ? "sr-only" : "hint"} id={id}>{reason}</span>}
      {missed && (!reason || retry) && <span className="hint" role="status">{missed.why}</span>}
      {!second && change.busy && <Sending text={sending} late={late} />}
    </div>
  );
}

export function Sending({ text, late }: { text: string; late: string | undefined }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return <span className="hint" role="status">{long && late ? late : text}</span>;
}

/** Named after the button that it is about, because there can be several. While the page is offline, that button says so, and `why` is where. */
export function Changed({ shown, then, about, why }: { shown: Shown<object>; then: RefObject<HTMLElement | null>; about: string; why: string }) {
  const id = useId();
  const { online } = useStatus();
  const box = useRef<HTMLDivElement>(null);
  // It goes once it was read. The focus does not go with it, but to the button that it was about.
  useLayoutEffect(() => {
    const own = box.current;
    return () => { if (own?.contains(document.activeElement)) then.current?.focus(); };
  }, [then]);
  // The round at the start of the tap. If more changed before it ended, that was not read.
  const pressed = useRef<number>(undefined);
  const press = () => { pressed.current = shown.round; };
  const release = () => { setTimeout(() => (pressed.current = undefined), 300); };
  return (
    <div ref={box} tabIndex={-1} className="changed" role="group" aria-labelledby={`${id} ${about}`}>
      <span id={id} hidden>What changed, for:</span>
      <p role="status"><b>Changed while you were here:</b> <Inert text={list(shown.changed)} />. Nothing was sent.</p>
      {/* After a lost connection the news comes in parts. Only all of it can be read. */}
      <Button variant="outline" disabled={!online} focusableWhenDisabled aria-describedby={online ? undefined : why}
        // The page can come back during a press that began while this was off, and then it counts for what was there at its start.
        onPointerDownCapture={press} onKeyDownCapture={(event) => event.repeat || press()} onPointerUp={release} onPointerCancel={release} onKeyUp={release} onBlur={() => (pressed.current = undefined)}
        onClick={(event) => { if (beganOn(event.currentTarget)) shown.read(pressed.current ?? shown.round); }}>I read what changed</Button>
    </div>
  );
}

/** Shows a refusal if this is the nearest place to where it happened. */
export function Place({ id }: { id: string }) {
  const { say, troubles } = useContext(VoiceContext);
  useEffect(() => troubles.add(id), [troubles, id]);
  const trouble = useSyncExternalStore(troubles.subscribe, () => troubles.at(id), () => undefined);
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    // At the top of the page it stands only because what the owner tapped has gone. The focus may be somewhere better by then.
    if (!trouble?.focus || id === FRAME && document.activeElement !== document.body) return;
    const seen = box.current;
    arrive(seen);
    // What was refused is loaded again, and may be longer now. The reason stays in sight.
    const follow = new ResizeObserver(() => { if (document.activeElement === seen) seen?.scrollIntoView({ block: "nearest" }); });
    follow.observe(document.body);
    return () => follow.disconnect();
  }, [trouble, id]);
  useEffect(() => {
    const seen = box.current;
    if (!trouble || !seen) return undefined;
    // Behind a dialog or the search, nobody would hear it here.
    if (isUnheard(seen)) say(trouble.text);
    // The page never scrolls while the owner is somewhere else in it.
    const watch = new IntersectionObserver((all) => {
      const there = all.at(-1)!.intersectionRatio >= 0.5 || document.activeElement === seen;
      setAway(!there);
      if (there) watch.disconnect();
    }, { threshold: 0.5 });
    watch.observe(seen);
    return () => {
      watch.disconnect();
      setAway(false);
    };
  }, [trouble, say]);
  if (!trouble) return null;
  const frame = away && document.querySelector(".warning");
  return (
    <>
      {frame && createPortal((
        <div className="note bad trouble">
          <p className="line-clamp-2"><Inert text={trouble.text} /></p>
          <button type="button" className="link" onClick={() => { setAway(false); box.current?.focus(); }}>Show it</button>
        </div>
      ), frame)}
      <div className="note bad trouble" role="alert" tabIndex={-1} ref={box}>
        <p><Inert text={trouble.text} /></p>
        <button type="button" className="link" onClick={() => {
          const next = box.current?.parentElement?.querySelector<HTMLElement>(".act button[id], .btn, [data-slot=button]");
          troubles.set(undefined);
          (next ?? document.getElementById("main"))?.focus({ preventScroll: true });
        }}>Dismiss</button>
      </div>
    </>
  );
}

/** A creation nobody confirmed. The form stays as it was sent until the Host says what happened. */
export function Unsure({ at, what, where, onForget }: { at: string; what: string; where: string; onForget?: () => void }) {
  const host = useHost();
  return (
    <div className="note">
      <p>It is not known whether this {what} was created. Send it again to find out. It will not be created twice.</p>
      <button type="button" className="link" onClick={() => { host.forget(at); onForget?.(); }}>Change it and add another one</button>
      <p className="quiet">Look in {where} first. If it is already there, you would have two.</p>
    </div>
  );
}

/**
 * A creation that can be repeated until this session ends. `send` gets what `make` says, or what was sent before,
 * unchanged, until it is known what became of that. Nothing that the form reads meanwhile can withdraw or change it.
 */
export function Create<T extends object, B extends Command>({ at, shown, off, make, send, ...button }: {
  at: string; shown: Shown<T>; off?: string | undefined; make: (was: T) => Omit<B, "requestId"> | undefined; send: (body: Omit<B, "requestId">) => void; change: Change; children: ReactNode;
}) {
  const sent = useSent<B>(at);
  const nothing = useNothingShown();
  const all = { look: "go", ...button } as const;
  if (sent) return <Act key="create" {...all} shown={nothing} onAct={() => send(sent)} />;
  return <Act key="create" {...all} shown={shown} off={off} onAct={(was) => {
    const body = make(was);
    if (body) send(body);
  }} />;
}

/** Words written for something that has changed since. */
export function OldWords({ words, set }: { words: Words; set: (next: Partial<Words>) => void }) {
  const all = passages(words);
  return all.map((text, index) => {
    const rest = () => earlierWords(all.filter((_, i) => i !== index));
    return (
      <div key={index} className="grid w-full grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
        <p>You wrote this for something that changed since. It is not sent unless you use it again:</p>
        <blockquote className="border-l-3 border-input pl-3.5"><Inert text={text} /></blockquote>
        <div className="btns">
          <Button variant="outline" onClick={() => set({ text: [words.text, text].filter(Boolean).join("\n"), ...rest() })}>Use it here</Button>
          <Button variant="outline" onClick={() => set(rest())}>Throw it away</Button>
        </div>
      </div>
    );
  });
}

/** Someone else's words inside one of Orchard's sentences. */
export function Quote({ text }: { text: string }) {
  return <span className="oneline">“<Inert text={text} />”</span>;
}

export function When({ at }: { at: string }) {
  const clock = useClock();
  return <time dateTime={at}>{clock(at)}</time>;
}

/** The same where there is little room. The tooltip has the whole of it. */
export function Shortly({ at }: { at: string }) {
  const { hours } = useSettings();
  return <time dateTime={at} title={exactly(at, hours)}>{shortly(at, hours)}</time>;
}

/** The page's own heading. It takes the focus when the page opens, unless the owner writes beside it, and names the tab. */
export function Title({ children, name, focus = true, className }: { children: ReactNode; name: string; focus?: boolean; className?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus && !staysThere()) arrive(heading.current);
  }, [focus]);
  useEffect(() => nameWindow(name), [name]);
  // Only the page that is seen has it. One that stays unseen behind a panel has no effects, but still its elements.
  useLayoutEffect(() => {
    const own = heading.current!;
    own.id = "title";
    return () => own.removeAttribute("id");
  }, []);
  return <h1 ref={heading} tabIndex={-1} className={className}>{children}</h1>;
}

export function Wait<T>({ of, children, what }: { of: Loaded<T>; what: string; children: (value: T) => ReactNode }) {
  if (of.value !== undefined) return children(of.value);
  if (of.refusal) return <p className="note"><Inert text={of.refusal.message} /></p>;
  return <p className="quiet" aria-busy="true">Loading {what}…</p>;
}

/** A page about one thing. If that cannot be shown, the page says so in its heading and has a way back. */
export function WaitPage<T>({ of, name, children }: { of: Loaded<T>; name: "task" | "project" | "initiative" | "thread" | "artifact" | "workflow"; children: (value: T) => ReactNode }) {
  if (of.value === undefined && of.refusal) {
    const { error, message } = of.refusal;
    return error === "not_found" ? <Missing title={`This ${name} does not exist`} /> : <Missing title={`This ${name} cannot be shown`} why={message} />;
  }
  return <Wait of={of} what={`the ${name}`}>{children}</Wait>;
}

/** Stands where a page would be that is not there. */
export function Missing({ title, why, children }: { title: string; why?: string | undefined; children?: ReactNode }) {
  return (
    <div className="page">
      <Title name="Not found">{title}</Title>
      {why && <p><Inert text={why} /></p>}
      {children}
      <p><a href={NEEDS_YOU}>Go to Home</a></p>
    </div>
  );
}

/** What one taps to unfold a `details`. The browser opens and closes it, and a screen reader says which. */
export function Summary({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <summary id={id} className={cn("flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-sm font-sans text-base font-semibold hover:underline touch:min-h-touch [&::-webkit-details-marker]:hidden", className)}>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-100 [[open]>summary>&]:rotate-90" />
      <span className="min-w-0">{children}</span>
    </summary>
  );
}

/** What is inside only exists while it is open, so it always starts from the newest state. It also unfolds when `open` turns true later, or when `of` changes, which is what stands in it. */
export function More({ title, summaryClassName = "", open: begins = false, of = String(begins), hidden, children }: { title: ReactNode; summaryClassName?: string; open?: boolean; of?: string; hidden?: boolean; children: () => ReactNode }) {
  const [open, setOpen] = useState(begins);
  const [was, now] = useState(of);
  if (was !== of) {
    now(of);
    if (begins) setOpen(true);
  }
  if (hidden) return null;
  return (
    <details open={open} onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open); }}>
      <Summary className={summaryClassName}>{title}</Summary>
      <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 pt-1 pb-3 pl-5.5 *:max-w-full">{open && children()}</div>
    </details>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid w-full grid-cols-[minmax(0,1fr)] gap-y-2 font-sans text-base sm:gap-y-1.5">
      {rows.map(([name, value]) => (
        <div key={name} className="grid grid-cols-[minmax(0,1fr)] sm:grid-cols-[7.25rem_minmax(0,1fr)] sm:gap-x-3.5">
          <dt className="font-normal text-muted-foreground">{name}</dt>
          <dd className="min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The words of a command that is being typed, as Orchard will run them. */
export function CommandWords({ command }: { command: string[] }) {
  return (
    <>
      {command.length > 0 && (
        <p className="text-sm text-muted-foreground">Runs {command.map((word, i) => <span key={i}><code><Inert text={word || "(empty)"} /></code> </span>)}</p>
      )}
      {command.length === 1 && /\s/.test(command[0]!) && (
        <p>This looks for one program whose name has spaces in it. For a program with arguments, take the quotes away.</p>
      )}
    </>
  );
}

/** Something for another program, with a button that copies it. Where a browser does not allow that, the button selects it. */
export function ToCopy({ text, what }: { text: string; what: string }) {
  const box = useRef<HTMLElement>(null);
  const [said, copy] = useCopy(() => { if (box.current) getSelection()?.selectAllChildren(box.current); });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <code ref={box}><Inert text={text} /></code>
      <Button variant="outline" size="sm" onClick={() => void copy(text)}>Copy {what}</Button>
      <span className="text-sm text-muted-foreground" role="status">{said}</span>
    </div>
  );
}

/**
 * What a check or a program printed. The Host keeps the last 8,000 characters. One that failed opens at the first line that says
 * so, or else at its end like one that passed. Without a result it begins with why, so then it opens at its start.
 * `live` is what a program printed that still runs. It is open and follows its end, unless the owner reads further up.
 */
export function Output({ text, state, live = false }: { text: string; state: Check["state"]; live?: boolean }) {
  const box = useRef<HTMLPreElement>(null);
  const follows = useRef(true);
  const ended = state === "pass" || state === "fail";
  const failure = useRef<HTMLSpanElement>(null);
  const from = state === "fail" ? firstFailure(text) : undefined;
  const toPlace = () => {
    const [pre, line] = [box.current, failure.current?.getClientRects()[0]];
    if (pre && line) pre.scrollTop += line.top - pre.getBoundingClientRect().top - 2 * line.height;
    else toEnd();
  };
  const toEnd = () => { if ((ended || (live && follows.current)) && box.current) box.current.scrollTop = box.current.scrollHeight; };
  useEffect(toPlace, [text, ended, live]);
  return (
    <details className="w-full" open={live || ["fail", "cancelled", "unknown"].includes(state)} onToggle={toPlace}>
      <Summary>{(ended || live) && text.length > 7000 ? "The end of its output" : "Output"}</Summary>
      <pre ref={box} onScroll={({ currentTarget: at }) => { follows.current = at.scrollTop + at.clientHeight >= at.scrollHeight - 8; }}>{from === undefined ? <Inert text={text} /> : <><Inert text={text.slice(0, from)} /><span ref={failure}><Inert text={text.slice(from)} /></span></>}</pre>
    </details>
  );
}

export function Field({ label, hint, children }: {
  label: ReactNode;
  hint?: ReactNode;
  children: (ids: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="quiet" id={id + "h"}>{hint}</p>}
      {children(hint ? { id, "aria-describedby": id + "h" } : { id })}
    </div>
  );
}
