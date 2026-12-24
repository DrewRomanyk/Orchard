import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, AskTool, ToolAnswer } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

/**
 * Asks an account's tool now whether it is ready, and says what came of it. It changes nothing else, so
 * there is nothing to compare. Keep it on the page when asking is no use any more: the button goes, and
 * the answer stays to be read. It takes the focus only if the button had it.
 */
export function AskAgain({ account, useful }: { account: Account; useful: boolean }) {
  const change = useChange();
  const shown = useShown({ id: account.id, name: account.name }, { id: "the account", name: "the name" });
  const [asked, setAsked] = useState<ToolAnswer>();
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (!useful && document.activeElement === document.body) line.current?.focus({ preventScroll: true }); }, [useful]);
  return (useful || asked) && (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1.5">
      {useful && (
        <Act change={change} shown={shown} sending={`Asking ${account.name}. This can take half a minute.`} onAct={(was) => {
          setAsked(undefined);
          void change.send<ToolAnswer, AskTool>(paths.account(was.id) + "/ask", {}, { say: came, done: setAsked });
        }}>
          <span>Ask <Inert text={account.name} /> again</span>
        </Act>
      )}
      {asked && <p ref={line} tabIndex={-1} className="text-sm text-muted-foreground">Asked at <When at={asked.at} />: <Inert text={came(asked)} /></p>}
    </div>
  );
}

function came({ answered, account }: ToolAnswer): string {
  if (!answered) return `${account.name} has not answered yet. If it still does, this page shows it.`;
  if (account.kept) return `no clear answer. ${account.kept.why}`;
  return account.available || account.limit ? `${account.name} is ready.` : account.why ?? `${account.name} is not available.`;
}

/** What a button says meanwhile if its start can ask the tool first. The Host does that whenever the last answer is not from a moment ago. */
export const askingFirst = (account: Account | undefined): { sending?: string; late?: string } =>
  !account || account.kind === "stand_in" ? {}
    : account.kept ? { sending: `Asking ${account.name} first. This can take half a minute.` }
    : { late: `Orchard may be asking ${account.name} first. This can take half a minute.` };

/** That Orchard cannot tell for whom a start runs, in the Host's words. It belongs beside who pays. */
export function RunsAs({ account: { runsAs } }: { account: Account }) {
  return runsAs !== undefined && <p className="text-muted-foreground"><Inert text={runsAs} /></p>;
}

/** That an account counts as ready from an older answer, because its tool was only slow since. */
export function Kept({ account: { kept, limit } }: { account: Account }) {
  return kept && (
    <p className="note">
      {limit ? "Last answered" : "Ready"} at <When at={kept.at} />. Since then: <Inert text={kept.why} /> A start asks it once more first, which can take half a minute.
    </p>
  );
}
