import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";

/** That an account is at its usage limit, and until when. Nobody knows for sure, so it never says so. */
export function Limit({ account }: { account: Account }) {
  return account.limit && (
    <p className="note">
      <b><Inert text={account.name} /> is at its usage limit,</b> probably until <When at={account.limit.until} />.
      {account.limit.guessed && " The tool named no time, so this is a guess."}
    </p>
  );
}
