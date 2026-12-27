import { Fragment, useEffect, useReducer, useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, LeftOf, WhatIsLeft } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { useHost, useRead, useStatus } from "../ui/use.ts";
import { age, LITTLE, looksAgain, lowest, stillLeft } from "./whatIsLeft.ts";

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
const Share = ({ limit: { name, left, resets } }: { limit: LeftOf }) => (
  <><Inert text={name} /> {left}% left{resets !== undefined && <>, starts again <When at={resets} /></>}</>
);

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
  return { known: all.length > 0, asking: value ? value.reading : !refusal, few: lowest(all).filter(({ left }) => left <= LITTLE), readAt, now };
}

/**
 * One line beside Start, which never waits for it, and only once little is left or nobody knows. Start says itself if an
 * account is not ready, and one that is paid by use has no such limits.
 */
export function LeftOn({ account }: { account: Account }) {
  const { known, asking, few, readAt, now } = useLittle(account);
  if (!known) return !asking && account.available && account.byUse === undefined && <p className="text-sm text-muted-foreground">Orchard does not know what is left on <b><Inert text={account.name} /></b>.</p>;
  return readAt !== undefined && few.length > 0 && (
    <p className="text-sm text-muted-foreground">
      Little is left on <b><Inert text={account.name} /></b>: {few.map((one, i) => (
        <Fragment key={one.of ?? ""}>{i > 0 && "; "}{one.of !== undefined && <><Inert text={one.of} />, </>}<Share limit={one} /></Fragment>
      ))}.{" "}
      <Age readAt={readAt} now={now} />
    </p>
  );
}

/** Every limit, for the page of the accounts. */
export function AllLeft({ account }: { account: Account }) {
  const { value, refusal, now } = useLeft(account);
  if (!value && refusal) return <Inert text={refusal.message} />;
  if (!value || (value.reading && !value.limits.length && value.why === undefined)) return <span aria-busy="true">Orchard is asking its tool…</span>;
  const { readAt } = value;
  const all = readAt === undefined ? [] : stillLeft(value, now ?? Date.parse(readAt));
  return (
    <>
      {all.length ? (
        <ul className="grid list-none grid-cols-[minmax(0,1fr)]">
          {all.map((one, i) => <li key={i}>{one.of !== undefined && <><Inert text={one.of} />: </>}<Share limit={one} /></li>)}
        </ul>
      ) : <>Unknown. <Unknown value={value} /> </>}
      {all.length > 0 && value.more && <p>{MORE}</p>}
      {readAt !== undefined && <Age readAt={readAt} now={now} />}
    </>
  );
}
