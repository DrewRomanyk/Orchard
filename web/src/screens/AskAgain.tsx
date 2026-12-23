import * as paths from "../api/paths.ts";
import type { Account, AskTool } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

/** Asks an account's tool now whether it is ready. It changes nothing else, so there is nothing to compare. */
export function AskAgain({ account, focus }: { account: Account; focus: string }) {
  const change = useChange();
  const shown = useShown({ id: account.id, name: account.name }, { id: "the account", name: "the name" });
  return (
    <Act change={change} shown={shown} sending={`Asking ${account.name}. This can take half a minute.`} onAct={(was) =>
      void change.send<Account, AskTool>(paths.account(was.id) + "/ask", {}, { say: `${was.name} was asked again`, focus })}>
      Ask <Inert text={account.name} /> again
    </Act>
  );
}

/** What a button says meanwhile if its start asks the tool first. */
export const askingFirst = (account: Account | undefined) =>
  (account?.kept ? { sending: `Asking ${account.name} first. This can take half a minute.` } : {});

/** That an account counts as ready from an older answer, because its tool was only slow since. */
export function Kept({ account: { kept } }: { account: Account }) {
  return kept && (
    <p className="note">
      Ready at <When at={kept.at} />. Since then: <Inert text={kept.why} /> A start asks it once more first, which can take half a minute.
    </p>
  );
}
