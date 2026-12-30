import * as paths from "../api/paths.ts";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { useRead } from "../ui/use.ts";
import { defaultOf, inFull, modelOf, needsList, realName, takesDefault, type Knows } from "./models.ts";
import { ToolSign } from "./ToolSign.tsx";

interface Of { of?: Knows | undefined; bare?: boolean; listed?: boolean; exact?: boolean; inSentence?: boolean }

/** What `Agent` says of it. A tap that reaches it rests on the very same words. */
export function useAgentSays(account: Account | undefined, { of, bare = false, listed = false, exact = false, inSentence = false }: Of): { says: string; unnamed: boolean; named: boolean } {
  const accounts = useRead(paths.read.accounts).value;
  const model = of && modelOf(of);
  const simple = account?.kind === "stand_in";
  const byItself = of !== undefined && !simple && model === undefined && !of.keeps;
  const asks = account !== undefined && (model === undefined ? byItself && takesDefault(of) && needsList(account, model) : listed || needsList(account, model));
  const list = useRead(asks ? paths.read.models(account.id) : undefined).value?.models;
  const twin = accounts?.some(({ id, kind }) => id !== account?.id && kind === account?.kind) ?? false;
  const usual = byItself && asks ? defaultOf(list) : undefined;
  // What is at work took the default just now. What starts later can still get another one.
  const unnamed = byItself && !(usual && (exact || !of.next));
  const named = !unnamed && (twin || simple || (!of && !bare));
  const effort = of?.asks?.effort;
  const says = [
    ...(model !== undefined ? [inFull(model, list)] : of?.keeps && !simple ? ["Same model"] : unnamed ? [`${account?.name}${inSentence ? ", which" : ""} ${of.next ? "chooses" : "chose"} the model${usual ? ` (now ${realName(usual, list!)})` : ""}`] : usual ? [realName(usual, list!)] : []),
    ...(effort ? [effort] : []),
  ].join(" · ");
  return { says, unnamed, named };
}

/**
 * An agent, the same everywhere: the sign of its tool, the model and the effort. The account's name is there for a screen
 * reader and as a tooltip, and in sight before a start or if another account has the same tool. `of` is the run or what it is asked for.
 * Without it nobody knows more than the account. `bare` shows only the sign then, where there is no room to say so.
 * `inSentence` reads well after "with". `listed` asks the tool for its list, so that the name is the one that a list beside it shows.
 * `exact` says that a tap sends the name of the model that the tool takes by itself, if its list has it. Elsewhere the tool still
 * chooses once it starts, so the name only stands beside that.
 */
export function Agent({ account, ...how }: { account: Account } & Of) {
  const { says, unnamed, named } = useAgentSays(account, how);
  return (
    <span title={account.name}>
      <ToolSign kind={account.kind} />{" "}
      {!unnamed && <span className={named || how.of?.next ? undefined : "sr-only"}><Inert text={account.name} />{says && (named ? " · " : ", ")}</span>}
      {says && <Inert text={says} />}
    </span>
  );
}
