import type { LetRulesAct, RulesRest, RuleWould } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

/**
 * What came back, so that the owner's rules ask before they do anything outside. The yes to one thing stands with that thing, and
 * this is the one that lets them act again. The Host names only tasks for which a rule would do something now.
 */
export function RestingRules({ rests, path, focus }: { rests: readonly RulesRest[]; /** Of the task or initiative. */ path: string; focus: string }) {
  const change = useChange();
  const tasks = rests.map(({ taskId, since, paused, then }) => ({ taskId, since, ...(paused && { paused }), then: then.map(({ id }) => id) }));
  const shown = useShown({ tasks }, { tasks: "what your rules would do" });
  if (rests.length === 0) return null;
  const at = rests.flatMap((rest) => rest.then.map((one) => ({ one, task: rests.length > 1 ? rest.title : undefined })));
  const [now, later] = [at.filter(({ one }) => !one.stillAsks), at.filter(({ one }) => one.stillAsks)];
  // They are all of one project.
  const when = rests[0]!.paused ? "this happens once the project goes on" : "this happens now";
  const why = [...new Set(rests.map(({ because }) => because))];
  return (
    <div role="group" aria-label="Rules that ask first" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      {why.map((one) => <p key={one}><Inert text={one} /></p>)}
      {now.length > 0 && <div className="text-sm"><p>If you let them act again, {when}:</p><Would all={now} /></div>}
      {later.length > 0 && <div className="text-sm"><p>{now.length > 0 ? "This still waits for your yes:" : "Nothing happens at once. This still waits for your yes:"}</p><Would all={later} /></div>}
      <Act change={change} shown={shown} onAct={(was) => void change.send<unknown, LetRulesAct>(`${path}/let-rules-act`, was, {
        say: "Your rules act here again", focus,
      })}>Let my rules act for {rests.length > 1 ? "these tasks" : "this task"} again</Act>
    </div>
  );
}

const Would = ({ all }: { all: { one: RuleWould; task: string | undefined }[] }) => (
  <ul className="pl-4.5">
    {all.map(({ one, task }) => (
      <li key={one.id}><Inert text={one.title} />{one.on !== undefined && <> at “<Inert text={one.on} />”</>}{task !== undefined && <span className="text-muted-foreground"> · <Inert text={task} /></span>}{one.changes !== undefined && <span className="block text-muted-foreground"><Inert text={one.changes} /></span>}</li>
    ))}
  </ul>
);
