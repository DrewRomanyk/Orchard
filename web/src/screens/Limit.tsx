import { useEffect } from "react";
import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { useHost, useRead } from "../ui/use.ts";

/** The longest that a browser can wait. Beyond that it would not wait at all. */
const LONGEST = 2 ** 31 - 1;

/** The accounts. A usage limit ends by the clock and no event says so, so this asks again right after it. */
export function useAccounts(): Loaded<Account[]> {
  const host = useHost();
  const accounts = useRead(paths.read.accounts);
  const ends = accounts.value?.flatMap((a) => (a.limit ? [Date.parse(a.limit.until)] : [])).filter((at) => at > Date.now()) ?? [];
  const next = ends.length ? Math.min(...ends) : undefined;
  useEffect(() => {
    if (next === undefined) return undefined;
    const timer = setTimeout(() => void host.again(paths.read.accounts), Math.min(next - Date.now() + 1000, LONGEST));
    return () => clearTimeout(timer);
  }, [host, next]);
  return accounts;
}

/** That an account is at its usage limit, and until when. Nobody knows for sure, so it never says so. */
export function Limit({ account }: { account: Account }) {
  return account.limit && (
    <p className="note">
      <b><Inert text={account.name} /> is at its usage limit,</b> probably until <When at={account.limit.until} />.
      {account.limit.guessed && " The tool named no time, so this is a guess."}
    </p>
  );
}
