import { Fragment, useEffect, useId, useReducer, useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, LeftOf, Pace, WhatIsLeft } from "../api/types.ts";
import { PaceSign, paceWords } from "../frame/Glyph.tsx";
import { Inert } from "../text/Text.tsx";
import { choose, useSettings } from "../ui/settings.ts";
import { When } from "../ui/parts.tsx";
import { useHost, useRead, useStatus } from "../ui/use.ts";
import { age, LITTLE, looksAgain, lowest, paceNow, stillLeft } from "./whatIsLeft.ts";

/** A browser's clocks stand still while the computer sleeps, so none of these waits is longer. */
const LOOK = 60_000;

/**
 * What is left of an account's limits, by the Host's clock. Nothing says that a reading gets older or that a limit
 * starts again, so this looks at the clock by itself, and asks the Host once more when the reading is old or a limit started again.
 */
function useLeft(account: Account | undefined) {
  const host = useHost();
  const { online } = useStatus();
  const path = account && paths.read.left(account.id);
  const { value, refusal } = useRead(path);
  const [, look] = useReducer((times: number) => times + 1, 0);
  const askedAfter = useRef<string>(undefined);
  const now = host.time();
  // After each time that something is drawn, so nothing that is drawn meanwhile can put it off for good.
  useEffect(() => {
    const readAt = value?.readAt;
    if (!online || value === undefined || readAt === undefined) return undefined;
    if (now === undefined) {
      const timer = setTimeout(look, 2000);
      return () => clearTimeout(timer);
    }
    // Nobody looks at a page in the background, so it asks no tool.
    const again = askedAfter.current === readAt || document.hidden ? undefined : looksAgain(value);
    const older = LOOK + 50 - (Math.max(0, now - Date.parse(readAt)) % LOOK);
    const timer = setTimeout(() => {
      const at = host.time();
      if (path && again !== undefined && at !== undefined && at >= again) {
        askedAfter.current = readAt;
        void host.again(path);
      }
      look();
    }, Math.max(0, Math.min(older, again === undefined ? older : again - now)));
    return () => clearTimeout(timer);
  });
  return { value, refusal, now };
}

/** The share and when it starts again. */
const Rest = ({ limit: { left, resets, usedUp } }: { limit: LeftOf }) => <>{left === 0 && usedUp === false ? "<1" : left}% left{resets !== undefined && <>, starts again <When at={resets} /></>}</>;

/** The line is where the bar would end with even use. Every bar has the same gray, whatever is left. Only the word for the pace changes its color. */
const Bar = ({ left, fraction, pace, names }: { left: number; fraction: boolean; pace: Pace | undefined; names: string }) => (
  <svg role="meter" aria-labelledby={names} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left}
    aria-valuetext={`${fraction ? "<1" : left}% left${pace ? `, ${paceWords[pace.is].toLowerCase()}. With even use ${pace.even}% would be left` : ""}`}
    width="100%" height="14" className="block overflow-visible">
    <rect x="0" y="3" width="100%" height="8" rx="4" className="fill-muted stroke-input" />
    {left > 0 && <rect x="0" y="3" width={`${left}%`} height="8" rx="4" className="fill-level" />}
    {pace && <line x1={`${pace.even}%`} x2={`${pace.even}%`} y1="0" y2="14" strokeWidth="2" className="stroke-foreground" />}
  </svg>
);

function Amount({ limit }: { limit: LeftOf }) {
  const { used, total, unit } = limit;
  if (unit === "%") return <>{used === undefined ? "Unknown" : <><Inert text={used} />%</>} used{total !== "100" && <> · Total <Inert text={total ?? "Unknown"} /></>}</>;
  if (used === undefined || total === undefined || unit === undefined) return <>Used <Inert text={used ?? "Unknown"} /> · Total <Inert text={total ?? "Unknown"} /> · Unit <Inert text={unit ?? "Unknown"} /></>;
  return <><Inert text={used} /> of <Inert text={total} /> <Inert text={unit} /> used</>;
}

function Meter({ limit, pace, now, hide }: { limit: LeftOf; pace: Pace | undefined; now: number | undefined; hide: () => void }) {
  const id = useId();
  const runsOut = limit.left ? pace?.runsOut : undefined;
  const name = <Inert text={limit.name ?? "Unknown"} />;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <div className="flex items-baseline justify-between gap-x-3">
        <span className="min-w-0">
          {limit.left !== undefined ? (
            <><span id={id}>{limit.of !== undefined && <><Inert text={limit.of} />: </>}{name}</span> <Rest limit={limit} /></>
          ) : (
            <>{name} · <Inert text={limit.of ?? "Unknown"} /> · <Amount limit={limit} />{limit.resets && <> · Starts again <When at={limit.resets} /></>}</>
          )}
        </span>
        {pace && <PaceSign is={pace.is} />}
      </div>
      {limit.left !== undefined && <Bar left={limit.left} fraction={limit.left === 0 && limit.usedUp === false} pace={pace} names={id} />}
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
        {limit.left !== undefined && limit.used !== undefined && <span><Amount limit={limit} /></span>}
        {limit.left !== undefined && !limit.of && <span>Covers · Unknown</span>}
        {!limit.resets && <span>Starts again · Unknown</span>}
        <button type="button" className="link ml-auto mr-1" aria-label={`Hide ${limit.name ?? "Unknown"} · ${limit.of ?? "Unknown"}`} onClick={hide}>Hide</button>
      </div>
      {runsOut !== undefined && <p className="text-sm">{now !== undefined && Date.parse(runsOut) <= now ? "At this speed it may have run out by now." : <>At this speed it runs out <When at={runsOut} />.</>}</p>}
    </li>
  );
}

/** Only an old reading says its age. While nobody knows the time, it can be old, so it says when it was. */
function Age({ readAt, now }: { readAt: string; now: number | undefined }) {
  const ago = now === undefined ? <>at <When at={readAt} /></> : age(readAt, now);
  return ago !== undefined && <span className="text-sm text-muted-foreground">Read {ago}.</span>;
}

/** Why there is no number. Never 0% or 100% for that. */
const Unknown = ({ value }: { value: WhatIsLeft }) => (
  value.limits.length ? <>Its limits started again since Orchard read them.</> : <Inert text={value.why ?? "Nobody knows what is left."} />
);

const MORE = "Its tool says something else about its limits that Orchard does not know.";

/** What is known of an account's limits, and those of which little is left. */
export function useLittle(account: Account | undefined) {
  const { value, refusal, now } = useLeft(account);
  const readAt = value?.readAt;
  const all = value && readAt !== undefined ? stillLeft(value, now ?? Date.parse(readAt)) : [];
  const shares = lowest(all);
  return { known: shares.length > 0, asking: value ? value.reading : !refusal, few: shares.filter(({ left }) => left <= LITTLE), readAt, now };
}

const paceWord = (limit: LeftOf, readAt: string, now: number | undefined) => {
  const pace = paceNow(limit, readAt, now);
  return pace && `, ${paceWords[pace.is].toLowerCase()}`;
};

/**
 * One line beside Start, which never waits for it, and only once little is left or nobody knows. Start says itself if an
 * account is not ready, and one that is paid by use has no such limits.
 */
export function LeftOn({ account }: { account: Account }) {
  const { known, asking, few, readAt, now } = useLittle(account);
  if (!known) return !asking && account.available && account.billed === "plan" && <p className="text-sm text-muted-foreground">Orchard does not know what is left on <b><Inert text={account.name} /></b>.</p>;
  return readAt !== undefined && few.length > 0 && (
    <p className="text-sm text-muted-foreground">
      Little is left on <b><Inert text={account.name} /></b>: {few.map((one, i) => (
        <Fragment key={one.of ?? ""}>{i > 0 && "; "}{one.of !== undefined && <><Inert text={one.of} />, </>}<Inert text={one.name ?? "Unknown"} /> <Rest limit={one} />{paceWord(one, readAt, now)}</Fragment>
      ))}.{" "}
      <Age readAt={readAt} now={now} />
    </p>
  );
}

/** Every limit with its bar, for the page of the accounts. */
export function AllLeft({ account }: { account: Account }) {
  const { value, refusal, now } = useLeft(account);
  const { hiddenLimits = [] } = useSettings();
  if (!value && refusal) return <Inert text={refusal.message} />;
  if (!value || (value.reading && !value.limits.length && value.why === undefined)) return <span aria-busy="true">Orchard is asking its tool…</span>;
  const { readAt } = value;
  const all = readAt === undefined ? [] : stillLeft(value, now ?? Date.parse(readAt)).map((limit) => ({
    limit, pace: paceNow(limit, readAt, now), key: JSON.stringify([account.id, account.kind, limit.key ?? [limit.of, limit.name]]),
  }));
  const hidden = new Set(hiddenLimits);
  const visible = all.filter(({ key }) => !hidden.has(key));
  const folded = all.filter(({ key }) => hidden.has(key));
  return (
    <>
      {all.length ? (
        <>
          {visible.length > 0 && <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3">
            {visible.map(({ key, limit, pace }) => <Meter key={key} limit={limit} pace={pace} now={now} hide={() => choose({ hiddenLimits: [...hidden, key] })} />)}
          </ul>}
          {folded.length > 0 && <details>
            <summary className="min-h-11 cursor-pointer py-3 text-sm">{folded.length} hidden</summary>
            {folded.map(({ key, limit }) => <div key={key} className="flex min-h-11 items-center justify-between gap-2">
              <span className="min-w-0"><Inert text={limit.name ?? "Unknown"} /> · <Inert text={limit.of ?? "Unknown"} /></span>
              <button type="button" className="link mr-1" aria-label={`Show ${limit.name ?? "Unknown"} · ${limit.of ?? "Unknown"}`} onClick={() => choose({ hiddenLimits: hiddenLimits.filter((one) => one !== key) })}>Show</button>
            </div>)}
          </details>}
          {visible.some(({ pace }) => pace) && <p className="pt-1 text-sm text-muted-foreground">The line in a bar shows where it would end if you used the plan evenly until it starts again.</p>}
        </>
      ) : <>Unknown. <Unknown value={value} /> </>}
      {all.length > 0 && value.more && <p>{MORE}</p>}
      {readAt !== undefined && <Age readAt={readAt} now={now} />}
    </>
  );
}
