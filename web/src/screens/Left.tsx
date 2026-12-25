import { Fragment, useEffect, useReducer } from "react";
import * as paths from "../api/paths.ts";
import type { Account, LeftOf, WhatIsLeft } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { useHost, useRead, useStatus } from "../ui/use.ts";
import { age, lowest, nextReset, stillLeft } from "./whatIsLeft.ts";

/** The Host asks a tool at most once a minute, and gives the last answer until then. */
const AGAIN = 61_000;

/**
 * What is left of an account's limits, by the Host's clock. Nothing says that a reading gets older or that a limit
 * starts again, so this looks at the clock by itself, and has the Host read once more after a limit started again.
 */
function useLeft(account: Account) {
  const host = useHost();
  const { online } = useStatus();
  const path = paths.read.left(account.id);
  const { value, refusal } = useRead(path);
  const [, look] = useReducer((times: number) => times + 1, 0);
  const now = host.time();
  useEffect(() => {
    if (!online || value?.readAt === undefined) return undefined;
    const timer = setTimeout(look, now === undefined ? 2000 : 60_050 - (Math.max(0, now - Date.parse(value.readAt)) % 60_000));
    return () => clearTimeout(timer);
  });
  const next = value && now !== undefined ? nextReset(value, now) : undefined;
  const readAt = value?.readAt;
  useEffect(() => {
    const now = host.time();
    if (next === undefined || readAt === undefined || now === undefined) return undefined;
    const at = Math.max(next + 1000, Date.parse(readAt) + AGAIN);
    // A browser cannot wait longer than this, and a page is not open for so long.
    if (at - now >= 2 ** 31) return undefined;
    const timer = setTimeout(() => void host.again(path), at - now);
    return () => clearTimeout(timer);
  }, [host, path, next, readAt]);
  return { value, refusal, now };
}

/** The share and when it starts again. */
const Share = ({ limit: { name, left, resets } }: { limit: LeftOf }) => (
  <><Inert text={name} /> {left}% left{resets !== undefined && <>, starts again <When at={resets} /></>}</>
);

function Age({ readAt, now }: { readAt: string; now: number | undefined }) {
  if (now === undefined) return <>Read at <When at={readAt} />.</>;
  const { ago, old } = age(readAt, now);
  return old ? <b>Read {ago}, so it can be different now.</b> : <>Read {ago}.</>;
}

/** Why there is no number. Never 0% or 100% for that. */
const Unknown = ({ value }: { value: WhatIsLeft }) => (
  value.limits.length ? <>Its limits started again since Orchard read them.</> : <Inert text={value.why ?? "Nobody knows what is left."} />
);

const MORE = "Its tool says something else about its limits that Orchard does not know.";

/**
 * One line beside Start, which never waits for it. Nothing stands here for an account whose tool was not asked. Start
 * says itself if an account is not ready.
 */
export function LeftOn({ account }: { account: Account }) {
  const { value, now } = useLeft(account);
  if (value?.readAt === undefined) return null;
  const all = stillLeft(value, now ?? Date.parse(value.readAt));
  const name = <b><Inert text={account.name} /></b>;
  return (
    <p className="text-sm text-muted-foreground">
      {all.length ? (
        <>On {name}: {lowest(all).map((one, i) => (
          <Fragment key={one.of ?? ""}>{i > 0 && "; "}{one.of !== undefined && <><Inert text={one.of} />, </>}<Share limit={one} /></Fragment>
        ))}. {value.more && `${MORE} `}</>
      ) : <>What is left on {name} is unknown. <Unknown value={value} /> </>}
      <Age readAt={value.readAt} now={now} />
    </p>
  );
}

/** Every limit, for the page of the accounts. */
export function AllLeft({ account }: { account: Account }) {
  const { value, refusal, now } = useLeft(account);
  if (!value) return refusal ? <Inert text={refusal.message} /> : <span aria-busy="true">Orchard is asking its tool…</span>;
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
      {readAt !== undefined && <span className="text-sm text-muted-foreground"><Age readAt={readAt} now={now} /></span>}
    </>
  );
}
