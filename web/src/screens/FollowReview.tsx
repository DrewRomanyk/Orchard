import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { CheckFollow, EndFollow, FollowOptions, FollowStatus, SetFollow, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Group } from "../components/setting.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Wait, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead } from "../ui/use.ts";

const endings = (names: string[]) => new Intl.ListFormat("en", { type: "disjunction" }).format(names.map((one) => one.replaceAll("_", " ")));

interface Choice { available: string[]; selected: string[]; set: (next: string[]) => void }

function States({ available, selected, set }: Choice) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{available.map((state) => (
    <Tick key={state} checked={selected.includes(state)} onTick={(on) => set(available.filter((name) => name === state ? on : selected.includes(name)))}>
      <Inert text={state.replaceAll("_", " ")} />
    </Tick>
  ))}</div>;
}

export function FollowChoice(props: Choice) {
  const [edit, change] = useState(false);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>{props.selected.length ? <>Follow until <Inert text={endings(props.selected)} /></> : "Review once"}</span>
        <Button size="sm" variant="outline" aria-expanded={edit} onClick={() => change(!edit)}>Change</Button>
      </div>
      {edit && <fieldset className="grid gap-2">
        <legend>End the task when</legend>
        <States {...props} />
        <Tick checked={!props.selected.length} onTick={(on) => props.set(on ? [] : props.available)}>Review once</Tick>
      </fieldset>}
    </div>
  );
}

export function Following({ task, follow, manual = false }: { task: Task; follow: FollowStatus; manual?: boolean }) {
  const change = useChange();
  const shown = useShown({ follow, task: task.id, run: task.phaseDetails[0]?.run?.generation ?? 0, result: task.phaseDetails[0]?.result?.id },
    { follow: "what the review follows", task: "the task", run: "who is working", result: "the findings" });
  const { status, outcome, ended, renew } = follow;
  const word = outcome === "gone" ? "It is gone" : outcome === "manual" ? "Ended by you" : outcome && outcome[0]!.toUpperCase() + outcome.slice(1).replaceAll("_", " ");
  if (manual) return !word && task.stage !== "dropped" && (
    <Act change={change} shown={shown} size="sm" second onAct={(was) => {
      void change.send<Task, EndFollow>(paths.task(was.task) + "/follow/end", { generation: was.run, ...(was.result && { resultId: was.result }) }, { shows: paths.read.task(was.task), say: "Review ended" });
    }}>End now</Act>
  );
  if (word) return <p><b><Inert text={word} /></b>{ended && <> · <When at={ended} /></>}{task.phaseDetails[0]?.result?.decision?.kind !== "accepted" && <> · Unfinished review</>}</p>;
  if (task.stage === "dropped") return null;
  const waiting = status === "unknown" ? "Couldn’t check" : status === "reopened" ? "Reopened · The earlier ending is unclear" : status === "expired" ? "Follow needs your permission" :
    (task.stage === "on_its_way" ? "Waiting until the pull request is " : "Following until ") + endings(follow.endOn);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span><Inert text={waiting} /></span>
      {(status === "unknown" || renew) && <Act change={change} shown={shown} size="sm" onAct={(was) => {
        void change.send<Task, CheckFollow>(paths.task(was.task) + "/follow/check", was.follow.renew ? { renew: was.follow.renew } : {}, { shows: paths.read.task(was.task), say: "Checking again" });
      }}>{renew ? "Follow again" : "Try again"}</Act>}
    </div>
  );
}

export const followDraft = (project: string) => "follow settings " + project;

export function FollowSettings({ project }: { project: string }) {
  const read = useRead(paths.read.reviewFollow(project));
  return <Group id="workflow" name="Workflow" named>
    <Wait of={read} what="review settings">{(options) => options.unavailable ? <p><Inert text={options.unavailable} /></p> : <Settings project={project} options={options} />}</Wait>
  </Group>;
}

type Choices = Pick<FollowOptions, "general" | "workflow">;
function Settings({ project, options }: { project: string; options: FollowOptions }) {
  const [draft, write] = useDraft<{ before: FollowOptions; choices: Choices }>(followDraft(project));
  const change = useChange();
  const shown = useShown({ options }, { options: "the review settings" }, draft && { options: draft.before });
  const { general, workflow } = draft?.choices ?? options;
  const row = (name: keyof Choices, title: string, selected: string[] | undefined) => {
    const set = (next: string[] | undefined) => {
      const choices: Choices = { ...(general && { general }), ...(workflow && { workflow }) };
      if (next === undefined) delete choices[name];
      else choices[name] = next;
      write({ before: draft?.before ?? options, choices });
    };
    return (
      <fieldset className="grid gap-3 py-3">
        <legend className="font-semibold">{title}</legend>
        <Tick checked={selected === undefined} onTick={(on) => set(on ? undefined : options.suggested)}>{name === "workflow" ? "Use project settings" : "Use workflow suggestion"}</Tick>
        {selected !== undefined && <FollowChoice available={options.available} selected={selected} set={set} />}
      </fieldset>
    );
  };
  return <>
    {row("general", "Follow in this project", general)}
    {row("workflow", "Review a pull request", workflow)}
    {draft && <div className="flex flex-wrap gap-2">
      <Act change={change} shown={shown} look="go" means={JSON.stringify(draft.choices)} onAct={({ options }) => {
        const path = paths.read.reviewFollow(project);
        void change.send<FollowOptions, SetFollow>(path, { revision: options.revision, shown: options.shown, ...draft.choices }, { say: "Review settings saved", shows: path, done: () => write(undefined) });
      }}>Save</Act>
      <Button variant="outline" onClick={() => write(undefined)}>Cancel</Button>
    </div>}
  </>;
}
