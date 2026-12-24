import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeInitiative, Initiative, InitiativeSummary, NewInitiative, Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Field, Missing, Title, Unsure, WaitPage } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { same, useNothingShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useRead, useUnsure } from "../ui/use.ts";
import { dayOf } from "../ui/words.ts";

/** What the owner says about an initiative. `wantedBy` is empty without a day. */
interface Aim {
  name: string;
  goal: string;
  reachedWhen: string;
  wantedBy: string;
}
/** What the owner is writing, and what was saved when they began. */
type Draft = Aim & { was: Aim };

const EMPTY: Aim = { name: "", goal: "", reachedWhen: "", wantedBy: "" };
const aimOf = ({ name, goal, reachedWhen, wantedBy = "" }: InitiativeSummary): Aim => ({ name, goal, reachedWhen, wantedBy });
const trimmed = ({ name, goal, reachedWhen, wantedBy }: Aim): Aim => ({ name: name.trim(), goal: goal.trim(), reachedWhen: reachedWhen.trim(), wantedBy });
const sent = ({ wantedBy, ...aim }: Aim) => ({ ...aim, ...(wantedBy && { wantedBy }) });

const missing = ({ name, goal, reachedWhen }: Aim) =>
  !name ? "Give the initiative a name."
  : !goal ? "Write its goal."
  : !reachedWhen ? "Write how one can see that the goal is reached."
  : undefined;

function Page({ to, back, title, name, children }: { to: string; back: string; title: ReactNode; name: string; children: ReactNode }) {
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={to}><Inert text={back} /></a></p>
        <Title name={name} className="font-sans text-xl font-bold tracking-normal">{title}</Title>
      </div>
      {children}
    </div>
  );
}

function Fields({ aim, set }: { aim: Aim; set: (next: Partial<Aim>) => void }) {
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
        {(ids) => <input {...ids} type="date" value={aim.wantedBy} onChange={(e) => set({ wantedBy: e.target.value })} />}
      </Field>
    </>
  );
}

export function NewInitiativePage({ projectId }: { projectId: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        return project ? <Create project={project} /> : <Missing title="This project does not exist" />;
      }}
    </WaitPage>
  );
}

function Create({ project }: { project: Project }) {
  const key = `new-initiative ${project.id}`;
  const path = paths.project(project.id) + "/initiatives";
  const [aim = EMPTY, keep] = useDraft<Aim>(key);
  const change = useChange(undefined, true);
  const unsure = useUnsure(path);
  const set = (part: Partial<Aim>) => {
    const next = { ...aim, ...part };
    keep(same(next, EMPTY) ? undefined : next);
  };
  return (
    <Page to={href(["projects", project.id])} back={project.name} name="New initiative" title="New initiative">
      <p className="text-muted-foreground">An initiative joins several tasks of this project to one goal. Orchard asks you whether it is complete once nothing in it is open.</p>
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-5" disabled={unsure}><Fields aim={aim} set={set} /></fieldset>
      {unsure && <Unsure path={path} what="initiative" where="the project" />}
      <Act look="go" change={change} shown={useNothingShown()} off={missing(trimmed(aim))} onAct={() => void change.send<Initiative, NewInitiative>(path, sent(trimmed(aim)), {
        say: "Initiative created. Nothing has started.", sent: key, next: ({ id }) => go(href(["initiatives", id])),
      })}>Create initiative</Act>
    </Page>
  );
}

export function ChangeInitiativePage({ id }: { id: string }) {
  return <WaitPage of={useRead(paths.read.initiative(id))} name="initiative">{(initiative) => <Change initiative={initiative} />}</WaitPage>;
}

function Change({ initiative }: { initiative: Initiative }) {
  const { id, name, version, state } = initiative;
  const key = `initiative ${id}`;
  const saved = aimOf(initiative);
  const [draft, keep] = useDraft<Draft>(key);
  const aim = draft ?? { ...saved, was: saved };
  const wanted = trimmed(aim);
  const change = useChange();
  const shown = useNothingShown();
  const set = (part: Partial<Draft>) => {
    const next = { ...aim, ...part };
    keep(same(trimmed(next), next.was) && same(next.was, saved) ? undefined : next);
  };
  // What was written stays as it is. Only the owner can say whether it still fits.
  const outdated = !same(aim.was, saved) && !same(wanted, saved);
  const over = state === "completing" || state === "completed";
  return (
    <Page to={href(["initiatives", id])} back={name} name={`Change ${name}`} title={<>Change <Inert text={name} /></>}>
      {over ? <p>This initiative is complete. To change it, <a className="text-primary" href={href(["initiatives", id])}>open it again</a> first.</p> : (
        <>
          {outdated && <Newer saved={saved} keep={() => { set({ was: saved }); focusOn("save"); }} drop={() => { keep(undefined); focusOn("save"); }} />}
          <Fields aim={aim} set={set} />
          <div id="save" tabIndex={-1}>
            <Act look="go" change={change} shown={shown} off={outdated ? "First decide what counts, above." : same(wanted, saved) ? "Nothing is changed." : missing(wanted)}
              onAct={() => void change.send<Initiative, ChangeInitiative>(paths.initiative(id), { version, ...sent(wanted) }, {
                say: "Saved", shows: paths.read.initiative(id), sent: key, next: () => go(href(["initiatives", id])),
              })}>Save</Act>
          </div>
        </>
      )}
    </Page>
  );
}

function Newer({ saved, keep, drop }: { saved: Aim; keep: () => void; drop: () => void }) {
  return (
    <div role="group" aria-label="Changed since you began" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
      <p role="status"><b>This initiative changed since you began to write.</b> Saved now is:</p>
      <Facts rows={[
        ["Name", <Inert text={saved.name} />], ["Goal", <Inert text={saved.goal} />], ["Reached when", <Inert text={saved.reachedWhen} />],
        ["Wanted by", saved.wantedBy ? dayOf(saved.wantedBy) : "No day"],
      ]} />
      <p>If you go on, everything becomes what you wrote below.</p>
      <div className="btns">
        <Button variant="outline" onClick={keep}>Go on with what I wrote</Button>
        <Button variant="outline" onClick={drop}>Take the saved one</Button>
      </div>
    </div>
  );
}
