import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { cn } from "cn";
import type { Artifact, InputValue, Kind } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { answer, begin, hear, input, knowsLink, lookOf, looksNow, refuse, result } from "../ui/panel.ts";
import { alive, forget, wasLeft } from "../ui/stuck.ts";

/** What the owner's answer was, for the panel that suggested it. */
export type Answered = { state: "did" | "refused" | "unsure" | "declined"; says: string };

/** `suggest` and `open` say whether Orchard shows its question. The owner's answer comes later. */
export interface Asks {
  suggest: (action: string, input: InputValue[], proposal: string | undefined, answered: (how: Answered) => void) => string | undefined;
  open: (url: string) => boolean;
  look: () => void;
}

/** A panel has this long to say its first word. */
const PATIENCE = 6000;
/** A panel that is ready has this long to say how high it wants to be. */
const SETTLES = 300;
const LOWEST = 120;
const HIGHEST = 640;
/** More messages than this in a second are no conversation. */
const LOUD = 60;

const CLOSED = {
  left: "This page ended while the panel was open, so Orchard does not open it by itself again.",
  silent: "The panel did not answer.",
  took: "The panel took the keyboard while you were typing somewhere else, so Orchard closed it. What you typed is still there.",
  loud: "The panel sent more messages than anybody can read, so Orchard closed it.",
  closed: "You closed the panel.",
} as const;
type Why = keyof typeof CLOSED;

/**
 * The kind's own page in a closed frame. It gets one artifact and can only ask; whatever it asks is decided outside
 * of it. The panel says how high it wants to be before anybody sees it. After that nothing around it moves because of it.
 */
export function Panel({ artifact, kind, asks }: { artifact: Artifact; kind: Pick<Kind, "id" | "title">; asks: Asks }) {
  const { panel } = artifact;
  const which = `${kind.id} ${panel?.version}`;
  const [closed, close] = useState<Why | undefined>(() => (wasLeft(which) ? "left" : undefined));
  const [large, setLarge] = useState(false);
  const [tries, again] = useState(0);
  if (!panel) return null;
  return (
    <section aria-label={`Panel by ${kind.id}`} tabIndex={-1} className="grid grid-cols-[minmax(0,1fr)] overflow-clip rounded-lg border border-input">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-border bg-muted py-0.5 pr-1 pl-3 text-xs text-muted-foreground">
        <p className="min-w-0 flex-1 py-1">Panel by <b className="font-semibold text-foreground"><Inert text={kind.id} /></b>. It cannot decide anything.</p>
        {!closed && <span className="flex">
          <Button variant="ghost" size="sm" aria-pressed={large} onClick={() => setLarge(!large)}>{large ? "Smaller" : "Larger"}</Button>
          <Button variant="ghost" size="sm" onClick={() => close("closed")}>Close the panel</Button>
        </span>}
      </div>
      {closed ? (
        <div className="grid justify-items-start gap-2.5 px-3 py-3.5">
          <p role="status">{CLOSED[closed]} Everything else on this page works without it.</p>
          <Button variant="outline" onClick={() => { forget(which); again(tries + 1); close(undefined); }}>{closed === "closed" ? "Open the panel" : "Open it all the same"}</Button>
        </div>
      ) : <Frame key={`${artifact.id} ${which} ${tries}`} which={which} name={`Panel by ${kind.id}`} artifact={artifact} asks={asks} large={large} close={close} />}
    </section>
  );
}

/** Whether somebody types into this. */
const isField = (one: Element | null): one is HTMLElement =>
  one instanceof HTMLTextAreaElement || one instanceof HTMLSelectElement || (one instanceof HTMLInputElement && !["radio", "checkbox", "button"].includes(one.type)) || (one instanceof HTMLElement && one.isContentEditable);

function Frame({ which, name, artifact, asks, large, close }: { which: string; name: string; artifact: Artifact; asks: Asks; large: boolean; close: (why: Why) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Another address for the same file is no reason to begin again.
  const [address] = useState(artifact.panel!.address);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(416);
  const now = useRef({ artifact, asks, ready: false });
  useLayoutEffect(() => { Object.assign(now.current, { artifact, asks }); });

  const tap = useTap(frame);

  const send = useCallback((message: object) => frame.current?.contentWindow?.postMessage(message, "*"), []);
  const box = () => ({ width: frame.current?.clientWidth ?? 0, height: frame.current?.clientHeight ?? 0 });

  useEffect(() => alive(which), [which]);

  // It begins anew with every page that loads in the frame, also one that the panel went to itself.
  const [loads, loaded] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => { if (!now.current.ready) close("silent"); }, PATIENCE);
    return () => clearTimeout(timer);
  }, [loads, close]);

  useEffect(() => {
    const heard: number[] = [];
    let looked = 0;
    let settled = false;
    let settles: ReturnType<typeof setTimeout> | undefined;
    const settle = (): void => { settled = true; setReady(true); };
    const listen = ({ source, data }: MessageEvent) => {
      if (!frame.current || source !== frame.current.contentWindow) return;
      const at = performance.now();
      while (heard.length && heard[0]! < at - 1000) heard.shift();
      if (heard.push(at) > LOUD) return close("loud");
      const asked = hear(data);
      if (!asked) return;
      const { artifact: of, asks: ask } = now.current;
      switch (asked.what) {
        case "start": return send(begin(asked.id, lookOf(), box(), navigator.language));
        case "ready":
          now.current.ready = true;
          settles ??= setTimeout(settle, SETTLES);
          send(input);
          return send(result(of));
        case "size":
          if (!settled) setHeight(Math.round(Math.min(HIGHEST, Math.max(LOWEST, asked.height))));
          return undefined;
        case "ping": return send(answer(asked.id));
        case "look":
          // Whoever looks all the time would run the kind's program all the time.
          if (at - looked < 10_000 && looked) return send(refuse(asked.id, "Orchard looked a moment ago."));
          looked = at;
          ask.look();
          return send(answer(asked.id));
        case "link": {
          if (!knowsLink(of, asked.url) || !tap.fresh()) return send(refuse(asked.id, "Orchard only opens an address that stands in the artifact, and only after a tap in the panel."));
          tap.use();
          tap.over();
          return send(ask.open(asked.url) ? answer(asked.id) : refuse(asked.id, "Orchard is asking something already."));
        }
        case "suggest": {
          const { id } = asked;
          if (!tap.fresh()) return send(refuse(id, "Only after a tap in the panel."));
          tap.use();
          const no = ask.suggest(asked.action, asked.input, asked.proposal, (how) => {
            tap.over();
            send(answer(id, how));
          });
          return no === undefined ? undefined : send(refuse(id, no));
        }
        case "nothing": return asked.id === undefined ? undefined : send(refuse(asked.id, asked.why, asked.code));
      }
    };
    addEventListener("message", listen);
    return () => { removeEventListener("message", listen); clearTimeout(settles); };
  }, [send, close, tap]);

  // Everything it shows can be old now.
  const { reading, version, readAt, state, data, entries, actions } = artifact;
  useEffect(() => { if (now.current.ready) send(result(now.current.artifact)); }, [send, reading, version, readAt, state, data, entries.length, actions.length]);

  useEffect(() => {
    const tell = () => { if (now.current.ready) send(looksNow(lookOf(), box())); };
    const look = new MutationObserver(tell);
    look.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme", "data-theme"] });
    const size = new ResizeObserver(tell);
    size.observe(frame.current!);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", tell);
    return () => { look.disconnect(); size.disconnect(); dark.removeEventListener("change", tell); };
  }, [send]);

  // The policy of the page allows no style in the markup.
  const around = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { around.current!.style.height = `${height}px`; }, [height]);
  const shield = useShield(frame, () => close("took"));
  return (
    <div ref={around} className={cn("relative", large && "h-[82dvh]!")}>
      <iframe
        ref={frame} src={address} title={name} sandbox="allow-scripts" allow="" referrerPolicy="no-referrer" onLoad={() => { now.current.ready = false; loaded((n) => n + 1); }}
        className={cn("block size-full border-0 bg-transparent transition-opacity duration-150", !ready && "opacity-0")}
      />
      <div ref={shield} hidden className="absolute inset-0" data-slot="shield" />
      {!ready && <p className="absolute inset-0 grid place-content-center text-muted-foreground" aria-busy="true">Opening the panel…</p>}
    </div>
  );
}

/** The browsers count a tap for five seconds at most. */
const COUNTS = 5000;

/**
 * Whether the owner tapped in the panel a moment ago. The browser only says that they tapped somewhere on the page, and a
 * panel can take the keyboard after a tap that was meant for something else. So the keyboard has to have gone into the frame
 * since their last tap outside of it, and with the mouse on it or with the Tab key. A touch screen has no such trace, so there
 * the last tap outside has to be over. Each tap is good for one question, and no other one comes right after an answer.
 */
function useTap(frame: RefObject<HTMLIFrameElement | null>) {
  const [tap] = useState(() => {
    const now = { inside: false, outside: -Infinity, tabbed: false, answered: false };
    const over = () => performance.now() - now.outside > COUNTS;
    const came = () => now.tabbed || (matchMedia("(hover: hover)").matches ? frame.current?.matches(":hover") === true : over());
    return {
      now,
      fresh: () => now.inside && document.activeElement === frame.current && (navigator.userActivation?.isActive ?? false) && came() && (!now.answered || now.tabbed || over()),
      // The question gives the keyboard back to where it was. That must not look like a tap in the panel.
      use: () => { now.inside = now.answered = false; frame.current?.closest("section")?.focus({ preventScroll: true }); },
      over: () => { now.answered = true; },
    };
  });
  useEffect(() => {
    const { now } = tap;
    const outside = (e: Event) => Object.assign(now, { inside: false, outside: performance.now(), tabbed: e instanceof KeyboardEvent && e.key === "Tab" });
    const left = () => { now.inside = document.activeElement === frame.current; };
    addEventListener("blur", left);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", outside, true);
    return () => {
      removeEventListener("blur", left);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", outside, true);
    };
  }, [tap, frame]);
  return tap;
}

/**
 * Once somebody tapped in a panel, no browser keeps it from taking the keyboard later, and what the owner types
 * somewhere else would go to it. So while they type, an invisible pane lies over the panel. Moving the mouse onto it, or a
 * tap, takes it away. If the keyboard goes into the panel although it is there, the panel took it.
 */
function useShield(frame: RefObject<HTMLIFrameElement | null>, took: () => void) {
  const pane = useRef<HTMLDivElement>(null);
  const taken = useRef(took);
  useLayoutEffect(() => { taken.current = took; });
  useEffect(() => {
    let field: HTMLElement | undefined;
    const up = (one: Element | null) => {
      if (!isField(one)) return;
      field = one;
      pane.current!.hidden = false;
    };
    const down = () => {
      field = undefined;
      if (pane.current) pane.current.hidden = true;
    };
    const focus = ({ target }: FocusEvent) => (target instanceof Element && isField(target) ? up(target) : down());
    const key = ({ key: which, target }: KeyboardEvent) => (which === "Tab" ? down() : up(target as Element));
    const move = ({ pointerType, movementX, movementY }: PointerEvent) => { if (pointerType === "mouse" && (movementX || movementY)) down(); };
    const press = () => { (document.activeElement as HTMLElement | null)?.blur(); down(); };
    const lost = () => {
      if (!field || document.activeElement !== frame.current) return;
      const back = field;
      down();
      back.focus({ preventScroll: true });
      taken.current();
    };
    up(document.activeElement);
    const own = pane.current!;
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", key, true);
    own.addEventListener("pointermove", move);
    own.addEventListener("pointerdown", press);
    addEventListener("blur", lost);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", key, true);
      own.removeEventListener("pointermove", move);
      own.removeEventListener("pointerdown", press);
      removeEventListener("blur", lost);
    };
  }, [frame]);
  return pane;
}
