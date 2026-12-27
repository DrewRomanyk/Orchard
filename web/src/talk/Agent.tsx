import * as paths from "../api/paths.ts";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { useRead } from "../ui/use.ts";
import { defaultOf, inFull, isShort, modelOf, realName, takesDefault, type Knows } from "./models.ts";
import { ToolSign } from "./ToolSign.tsx";

/**
 * An agent, the same everywhere: the sign of its tool, the model and the effort. The account's name is there for a screen
 * reader and as a tooltip, and in sight only if another account has the same tool. `of` is the run or what it is asked for.
 * Without it nobody knows more than the account. `bare` shows only the sign then, where there is no room to say so.
 * `inSentence` reads well after "with". `listed` asks the tool for its list, so that the name is the one that a list beside it shows.
 * `unasked` never asks the tool, for a page that opens all the time. So a short name stays one there.
 * `exact` says that a tap sends the name of the model that the tool takes by itself, if its list has it. Elsewhere the tool still
 * chooses once it starts, so the name only stands beside that.
 */
export function Agent({ account, of, bare = false, listed = false, unasked = false, exact = false, inSentence = false }: { account: Account; of?: Knows | undefined; bare?: boolean; listed?: boolean; unasked?: boolean; exact?: boolean; inSentence?: boolean }) {
  const accounts = useRead(paths.read.accounts).value;
  const model = of && modelOf(of);
  const simple = account.kind === "stand_in";
  // Only a short name and the default need the tool's list. Asking for it can start the tool. A plugin names no default.
  const byItself = of !== undefined && !simple && model === undefined && !of.keeps;
  const asks = !unasked && (byItself ? account.plugin === undefined && takesDefault(of) : model !== undefined && (listed || isShort(model)));
  const list = useRead(asks ? paths.read.models(account.id) : undefined).value?.models;
  const twin = accounts?.some(({ id, kind }) => id !== account.id && kind === account.kind) ?? false;
  const usual = byItself && asks ? defaultOf(list) : undefined;
  // What is at work took the default just now. What starts later can still get another one.
  const unnamed = byItself && !(usual && (exact || !of.next));
  const named = !unnamed && (twin || simple || (!of && !bare));
  const effort = of?.asks?.effort;
  const says = [
    ...(model !== undefined ? [inFull(model, list)] : of?.keeps && !simple ? ["Same model"] : unnamed ? [`${account.name}${inSentence ? ", which" : ""} ${of.next ? "chooses" : "chose"} the model${usual ? ` (now ${realName(usual, list!)})` : ""}`] : usual ? [realName(usual, list!)] : []),
    ...(effort ? [effort] : []),
  ].join(" · ");
  return (
    <span title={account.name}>
      <ToolSign kind={account.kind} />{" "}
      {!unnamed && <span className={named ? undefined : "sr-only"}><Inert text={account.name} />{says && (named ? " · " : ", ")}</span>}
      {says && <Inert text={says} />}
    </span>
  );
}
