import * as paths from "../api/paths.ts";
import type { Artifact, LetRulesAct, RulesRest, RuleWould } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";

/** For which of the tasks that have this artifact. Two projects can have tasks with the same title, so it names the project too if there are several. */
export function ForTask({ id, title, links }: { id: string; /** If it is known already. */ title?: string; links: Artifact["links"] }) {
  const [tasks, projects] = [useRead(paths.read.allTasks).value, useRead(paths.read.projects).value];
  const task = tasks?.find((one) => one.id === id);
  const several = new Set(tasks?.filter((one) => links.some(({ taskId }) => taskId === one.id)).map(({ projectId }) => projectId)).size > 1;
  const project = several ? projects?.find((one) => one.id === task?.projectId) : undefined;
  const says = title ?? task?.title;
  return says === undefined ? null : <>For “<Inert text={says} />”{project && <> in <ProjectName of={project} /></>}</>;
}

/**
 * What came back, so that the owner's rules ask before they do anything outside. The yes to one thing stands with that thing, and
 * this is the one that lets them act again. The Host names only tasks for which a rule would do something now.
 */
export function RestingRules({ rests, path, focus, names = rests.length > 1, links = [] }: {
  rests: readonly RulesRest[]; /** Of the task or initiative. */ path: string; focus: string; /** Whether it says which task it is about: at each line, or once above all if there is one. */ names?: boolean; /** Of the artifact, if it is about one. */ links?: Artifact["links"];
}) {
  const change = useChange();
  const tasks = rests.map(({ taskId, since, then }) => ({ taskId, since, then: then.map(({ id }) => id) }));
  const shown = useShown({ tasks }, { tasks: "what your rules would do" });
  if (rests.length === 0) return null;
  const all = rests.flatMap((rest) => rest.then.map((one) => ({ one, task: names && rests.length > 1 ? rest.title : undefined })));
  // Two tasks can ask the same, and that happens once.
  const at = all.filter(({ one }, i) => all.findIndex((other) => other.one.id === one.id) === i);
  const [now, later] = [at.filter(({ one }) => !one.stillAsks), at.filter(({ one }) => one.stillAsks)];
  const why = [...new Set(rests.map(({ because }) => because))];
  return (
    <div role="group" aria-label="Rules that ask first" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      {names && rests.length === 1 && <p className="font-semibold"><ForTask id={rests[0]!.taskId} title={rests[0]!.title} links={links} /></p>}
      {why.map((one) => <p key={one}><Inert text={one} /></p>)}
      {now.length > 0 && <div className="text-sm"><p>If you let them act again, this happens now:</p><Would all={now} /></div>}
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
