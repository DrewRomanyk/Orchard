import { useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, SetKeeps } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Fold, Setting } from "../components/setting.tsx";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

const NAME = "Keep some for yourself";
const PERCENT = [10, 20, 30, 50];

/** How much of the account's limit the owner keeps. Only the Host reads what is left and holds a start back. */
export function Keeps({ account }: { account: Account }) {
  const { id, name, keeps } = account;
  if (!keeps) return null;
  const area = `keeps-${id}`;
  if (keeps.locked !== undefined) return <Setting id={area} name={NAME} says={<>Not possible here. <Inert text={keeps.locked} /></>} />;
  const says = keeps.percent === undefined ? "Off. You keep nothing." : `Nothing new starts by itself once less than ${keeps.percent}% is left.`;
  return (
    <Fold id={area} name={NAME} called={`how much you keep of the limit of ${name}`} says={says}>
      {() => <Choosing key={keeps.percent ?? 0} account={account} now={keeps.percent} />}
    </Fold>
  );
}

function Choosing({ account, now }: { account: Account; now: number | undefined }) {
  const group = useId();
  const change = useChange();
  const [percent, choose] = useState(now);
  const shown = useShown({ now }, { now: "how much you keep" });
  // Another client can have chosen another number.
  const all = now === undefined || PERCENT.includes(now) ? PERCENT : [...PERCENT, now].sort((a, b) => a - b);
  return (
    <>
      <fieldset>
        <legend className="mb-1.5">How much of the limit of <Inert text={account.name} /> do you keep for yourself?</legend>
        <Choices>
          <Choice group={group} checked={percent === undefined} onChoose={() => choose(undefined)} title="Nothing" />
          {all.map((one) => <Choice key={one} group={group} checked={percent === one} onChoose={() => choose(one)} title={`${one}%`} />)}
        </Choices>
      </fieldset>
      <p className="note">
        Once less than that is left, nothing new starts by itself, also not what you approved beforehand or a project’s Lead. What runs goes on, and your own taps still work.
        {" "}The limit with the least left counts. If the tool does not say how much that is, nothing starts by itself. Only a lighter model that you chose for a reached limit still does.
      </p>
      <Act change={change} shown={shown} off={percent === now && "This holds now."} onAct={(was) => void change.send<Account, SetKeeps>(paths.account(account.id) + "/keeps", {
        ...(percent !== undefined && { percent }), ...(was.now !== undefined && { was: was.now }),
      }, { say: percent === undefined ? "You keep nothing" : `You keep ${percent}%`, focus: `keeps-${account.id}` })}>{percent === undefined ? "Keep nothing" : `Keep ${percent}%`}</Act>
    </>
  );
}
