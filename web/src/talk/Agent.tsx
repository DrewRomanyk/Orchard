import * as paths from "../api/paths.ts";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { useRead } from "../ui/use.ts";
import { defaultOf, inFull, modelOf, takesDefault, type Knows } from "./models.ts";
import { ToolSign } from "./ToolSign.tsx";

/**
 * An agent, the same everywhere: the sign of its tool, the model and the effort. The account's name is there for a screen
 * reader and as a tooltip, and in sight only if another account has the same tool. `of` is the run or what it is asked for.
 * Without it nobody knows more than the account. `bare` shows only the sign then, where there is no room to say so.
 */
export function Agent({ account, of, bare = false }: { account: Account; of?: Knows | undefined; bare?: boolean }) {
  const accounts = useRead(paths.read.accounts).value;
  const model = of && modelOf(of);
  const simple = account.kind === "stand_in";
  // Only a short name and the default need the tool's list. Asking for it can start the tool. A plugin names no default.
  const asks = model !== undefined ? /^[a-z]+$/.test(model) : of !== undefined && !simple && account.plugin === undefined && takesDefault(of);
  const list = useRead(asks ? paths.read.models(account.id) : undefined).value;
  const twin = accounts?.some(({ id, kind }) => id !== account.id && kind === account.kind) ?? false;
  const named = twin || simple || (!of && !bare);
  const effort = of?.asks?.effort;
  const says = [...(model !== undefined ? [inFull(model, list?.models)] : of && !simple ? [of.keeps ? "Same model" : (asks && defaultOf(list?.models)) || "Default model"] : []), ...(effort ? [effort] : [])].join(" · ");
  return (
    <span title={account.name}>
      <ToolSign kind={account.kind} />{" "}
      <span className={named ? undefined : "sr-only"}><Inert text={account.name} />{says && (named ? " · " : ", ")}</span>
      {says && <Inert text={says} />}
    </span>
  );
}
