import { useEffect, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeInitiative, Initiative, InitiativeSummary, NewInitiative, Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { ProjectName } from "../ui/project.tsx";
import { Day, Fields, HALF_A_DAY, useEdit } from "../ui/form.tsx";
import { Act, Create, Facts, Field, Missing, Title, Unsure, WaitPage } from "../ui/parts.tsx";
import { cameBack, go, href } from "../ui/route.ts";
import { same, useNothingShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useRead, useUnsure } from "../ui/use.ts";
import { dayOf } from "../ui/words.ts";
import { NeedsPersonGroup } from "./NeedsPerson.tsx";

/** What the owner says about an initiative. `wantedBy` is empty without a day. */
interface Aim {
  name: string;
  goal: string;
  reachedWhen: string;
  wantedBy: string;
}

const EMPTY: Aim = { name: "", goal: "", reachedWhen: "", wantedBy: "" };
const aimOf = ({ name, goal, reachedWhen, wantedBy = "" }: InitiativeSummary): Aim => ({ name, goal, reachedWhen, wantedBy });
const trimmed = ({ name, goal, reachedWhen, wantedBy }: Aim): Aim => ({ name: name.trim(), goal: goal.trim(), reachedWhen: reachedWhen.trim(), wantedBy });
const sent = ({ wantedBy, ...aim }: Aim) => ({ ...aim, ...(wantedBy && { wantedBy }) });

/** As in `plans.rs` of the Host, which counts the same way. */
const NAME = 80;
const TEXT = 1200;
const over = (what: string, text: string, most: number) => {
  const long = [...text].length;
  return long > most ? `${what} has ${long} characters. At most ${most} are possible.` : undefined;
};
const missing = ({ name, goal, reachedWhen }: Aim, half: boolean) =>
  !name ? "Give the initiative a name."
  : !goal ? "Write its goal."
  : !reachedWhen ? "Write how one can see that the goal is reached."
  : half ? HALF_A_DAY
  : over("The name", name, NAME) ?? over("The goal", goal, TEXT) ?? over("How one sees that it is reached", reachedWhen, TEXT);

function Page({ to, back, title, name, children }: { to: string; back: ReactNode; title: ReactNode; name: string; children: ReactNode }) {
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={to}>{back}</a></p>
        <Title name={name} className="font-sans text-xl font-bold tracking-normal">{title}</Title>
      </div>
      {children}
    </div>
  );
}

function AimFields({ aim, set, half }: { aim: Aim; set: (next: Partial<Aim>) => void; half: (yes: boolean) => void }) {
  return (
    <>
      <Field label="Name">
        {(ids) => <input {...ids} value={aim.name} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />}
      </Field>
      <Field label="Goal" hint="What will be better once all of it is done.">
        {(ids) => <textarea {...ids} rows={3} value={aim.goal} onChange={(e) => set({ goal: e.target.value })} />}
      </Field>
      <Field label="Reached when" hint="How anybody can see that the goal is reached. Orchard shows it to you when it asks whether the initiative is complete.">
        {(ids) => <textarea {...ids} rows={3} value={aim.reachedWhen} onChange={(e) => set({ reachedWhen: e.target.value })} />}
      </Field>
      <Field label="Wanted by (optional)" hint="Only for you to see. Nothing happens on that day.">
        {(ids) => <Day ids={ids} value={aim.wantedBy} set={(wantedBy) => set({ wantedBy })} half={half} />}
      </Field>
    </>
  );
}

export function NewInitiativePage({ projectId }: { projectId: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        return project ? <NewOne project={project} /> : <Missing title="This project does not exist" />;
      }}
    </WaitPage>
  );
}

const NewOne = ({ project }: { project: Project }) => (
  <Page to={href(["projects", project.id])} back={<ProjectName of={project} />} name="New initiative" title="New initiative">
    <NewInitiativeForm project={project} next={({ id }) => go(href(["initiatives", id]))} />
  </Page>
);

/** Wherever the owner makes one. What they write is the same everywhere, until it is sent. */
/** `next` is what happens if the owner is still there, and `done` happens in any case. */
export function NewInitiativeForm({ project, next, done }: { project: Project; next?: (made: Initiative) => void; done?: (made: Initiative) => void }) {
  const key = `new-initiative ${project.id}`;
  const path = paths.project(project.id) + "/initiatives";
  const [aim = EMPTY, keep] = useDraft<Aim>(key);
  const change = useChange(undefined, true);
  const unsure = useUnsure(path);
  const [half, setHalf] = useState(false);
  const set = (part: Partial<Aim>) => {
    const next = { ...aim, ...part };
    keep(same(next, EMPTY) ? undefined : next);
  };
  return (
    <>
      <p className="text-muted-foreground">An initiative joins several tasks of this project to one goal. Orchard asks you whether it is complete once nothing in it is open.</p>
      <Fields change={change} unsure={unsure}><AimFields aim={aim} set={set} half={setHalf} /></Fields>
      {unsure && <Unsure at={path} what="initiative" where="the project" />}
      <Create<object, NewInitiative> at={path} change={change} shown={useNothingShown()} off={missing(trimmed(aim), half)} make={() => sent(trimmed(aim))}
        send={(body) => void change.send<Initiative, NewInitiative>(path, body, { say: "Initiative created. Nothing has started.", sent: key, ...(next && { next }), ...(done && { done }) })}>Create initiative</Create>
    </>
  );
}

export function ChangeInitiativePage({ id, at }: { id: string; at: string | null }) {
  return <WaitPage of={useRead(paths.read.initiative(id))} name="initiative">{(initiative) => <Change initiative={initiative} at={at} />}</WaitPage>;
}

const rows = ({ name, goal, reachedWhen, wantedBy }: Aim): [string, ReactNode][] => [
  ["Name", <Inert text={name} />], ["Goal", <Inert text={goal} />], ["Reached when", <Inert text={reachedWhen} />], ["Wanted by", wantedBy ? dayOf(wantedBy) : "No day"],
];

function Change({ initiative, at }: { initiative: Initiative; at: string | null }) {
  useEffect(() => { if (at !== null && !cameBack()) focusOn(at); }, [at]);
  const { id, name, version, state } = initiative;
  const key = `initiative ${id}`;
  const saved = aimOf(initiative);
  const change = useChange();
  const { now, wanted, nothing, arrived, outdated, written, edit, goOn, drop } = useEdit(key, saved, trimmed, change);
  const [half, setHalf] = useState(false);
  const shown = useNothingShown();
  const complete = state === "completing" || state === "completed";
  return (
    <Page to={href(["initiatives", id])} back={name} name={`Change ${name}`} title={<>Change <Inert text={name} /></>}>
      {complete ? (
        <>
          <p>This initiative is complete. To change it, <a className="text-primary" href={href(["initiatives", id])}>open it again</a> first.</p>
          {written && (
            <section aria-labelledby="yours" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-t border-border pt-3">
              <h2 id="yours" className="text-lg font-semibold">What you wrote is not saved</h2>
              <p>It stays here, and you can go on with it once the initiative is open again.</p>
              <Facts rows={rows(now)} />
            </section>
          )}
        </>
      ) : (
        <>
          {arrived && <p role="status" className="note">What you wrote is saved.</p>}
          {outdated && <Newer saved={saved} keep={() => { goOn(); focusOn("save"); }} drop={() => { drop(); focusOn("save"); }} />}
          <Fields change={change}><AimFields aim={now} set={edit} half={setHalf} /></Fields>
          <div id="save" tabIndex={-1}>
            <Act look="go" change={change} shown={shown} off={outdated ? "First decide what counts, above." : half ? HALF_A_DAY : nothing ? "Nothing is changed." : missing(wanted, half)}
              onAct={() => void change.send<Initiative, ChangeInitiative>(paths.initiative(id), { version, ...sent(wanted) }, {
                say: "Saved", shows: paths.read.initiative(id), sent: key, next: () => go(href(["initiatives", id])),
              })}>Save</Act>
          </div>
          <NeedsPersonGroup at={{ initiative: id }} />
        </>
      )}
    </Page>
  );
}

function Newer({ saved, keep, drop }: { saved: Aim; keep: () => void; drop: () => void }) {
  return (
    <div role="group" aria-label="Changed since you began" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
      <p role="status"><b>This initiative changed since you began to write.</b> Saved now is:</p>
      <Facts rows={rows(saved)} />
      <p>If you go on, everything becomes what you wrote below.</p>
      <div className="btns">
        <Button variant="outline" onClick={keep}>Go on with what I wrote</Button>
        <Button variant="outline" onClick={drop}>Take the saved one</Button>
      </div>
    </div>
  );
}
