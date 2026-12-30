import { useEffect, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeInitiative, Initiative, InitiativeSummary, NewInitiative, Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Day, Fields, useEdit } from "../ui/form.tsx";
import { Act, Facts, Field, More, Title, Unsure, WaitPage } from "../ui/parts.tsx";
import { cameBack, go, href } from "../ui/route.ts";
import { useNothingShown } from "../ui/shown.ts";
import { focusOn, useChange, useCreation, useDraft, useRead } from "../ui/use.ts";
import { dayOf } from "../ui/words.ts";
import { guess } from "./named.ts";
import { NeedsPersonGroup } from "./NeedsPerson.tsx";

/** What the owner says about an initiative. Only its name is needed. What they do not say is empty. */
export interface Aim {
  name: string;
  goal: string;
  reachedWhen: string;
  wantedBy: string;
}

const EMPTY: Aim = { name: "", goal: "", reachedWhen: "", wantedBy: "" };
const aimOf = ({ name, goal, reachedWhen, wantedBy = "" }: InitiativeSummary): Aim => ({ name, goal, reachedWhen, wantedBy });
export const trimmed = ({ name, goal, reachedWhen, wantedBy }: Aim): Aim => ({ name: name.trim(), goal: goal.trim(), reachedWhen: reachedWhen.trim(), wantedBy });
export const sentAim = ({ wantedBy, ...aim }: Aim) => ({ ...aim, ...(wantedBy && { wantedBy }) });

/** What the owner says about one that is not there yet. Until they name it, it is called after their words. */
export type Intent = Partial<Aim>;
/** What is undefined goes back to what Orchard chooses. */
export type Said = { [K in keyof Aim]?: string | undefined };
/** `from` is what they want it for, such as a task. It is called after that if they say nothing more. */
export const meant = (intent: Intent, from = ""): Aim => ({ ...EMPTY, ...intent, name: intent.name ?? (guess(intent.goal ?? "", true) || guess(from)) });
/** All of it as it is sent, or undefined if they said nothing. */
export const aimMeant = (intent: Intent | undefined): Aim | undefined => (intent && Object.values(intent).some((text) => text.trim()) ? trimmed(meant(intent)) : undefined);

/** As in `plans.rs` of the Host, which counts the same way. */
const NAME = 80;
const TEXT = 1200;
const over = (what: string, text: string, most: number) => {
  const long = [...text].length;
  return long > most ? `${what} has ${long} characters. At most ${most} are possible.` : undefined;
};
/** Where what it is about is also the message to the Lead, which could be longer. */
export const tooLong = ({ goal }: Aim): string | undefined => {
  const long = over("What you wrote", goal, TEXT);
  return long && `${long.slice(0, -1)}, because it is also the goal of the initiative.`;
};
/** Why it cannot be made or saved like this. */
export const wrongAim = ({ name, goal, reachedWhen }: Aim): string | undefined =>
  !name ? "Give the initiative a name."
  : over("The name", name, NAME) ?? over("What it is about", goal, TEXT) ?? over("How one sees that it is reached", reachedWhen, TEXT);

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

const [ABOUT, WANTED] = ["What is it about?", "Wanted by"];

/** What stands at a name that Orchard may still guess. */
export const guessed = (by: boolean, name: string) => (by ? (name ? "Orchard guessed it. You can change it here, and any time later." : "Orchard guesses it from what you write. You can change it here, and any time later.") : "You can change it any time later.");

interface Aiming { flat?: boolean; aim: Aim; set: (next: Said) => void; /** What the owner wrote about one that is not there yet. Its name is a guess at first. */ begins?: Intent }

/** The same wherever an initiative is made or changed. */
function AimFields({ empty = false, ...of }: Aiming & { /** What it is for is known without words. */ empty?: boolean }) {
  return (
    <>
      <Field label={ABOUT} hint={`What will be better once all of it is done.${empty ? " You can also leave this empty." : ""}`}>
        {(ids) => <textarea {...ids} rows={3} value={of.aim.goal} onChange={(e) => of.set({ goal: e.target.value })} />}
      </Field>
      <BesideIt {...of} />
    </>
  );
}

/** All but what it is about. What nobody has to say waits behind "More". */
export function BesideIt({ aim, set, begins, label = "Name", flat }: Aiming & { /** Where something else has a name too. */ label?: string }) {
  const required = !!flat && !!aimMeant(begins);
  const details = (
    <>
      <Field label="Reached when" hint="How anybody can see that it is reached. Orchard shows it to you when it asks whether the initiative is complete.">
        {(ids) => <textarea {...ids} rows={3} value={aim.reachedWhen} onChange={(e) => set({ reachedWhen: e.target.value })} />}
      </Field>
      <Field label={WANTED} hint="Only for you to see. Nothing happens on that day.">
        {(ids) => <Day ids={ids} label={WANTED} value={aim.wantedBy} set={(wantedBy) => set({ wantedBy })} />}
      </Field>
    </>
  );
  return (
    <>
      <Field label={flat ? required ? "Initiative name (required)" : "Initiative name" : label} {...(!flat && begins && { hint: guessed(begins.name === undefined, aim.name) })}>
        {(ids) => <input {...ids} required={required} value={aim.name} autoComplete="off" onChange={(e) => set({ name: e.target.value })} onBlur={() => { if (begins && !aim.name.trim()) set({ name: undefined }); }} />}
      </Field>
      {flat ? details : <More title="More, if you like" open={aim.reachedWhen !== "" || aim.wantedBy !== ""} of={`${aim.wantedBy} ${aim.reachedWhen}`}>{() => details}</More>}
    </>
  );
}

/** For one that is not there yet, in whatever else is sent with it. */
export const IntentFields = ({ intent = {}, set }: { intent: Intent | undefined; set: (next: Intent | undefined) => void }) =>
  <AimFields flat begins={intent} aim={meant(intent)} set={(part) => set(kept({ ...intent, ...part }))} />;

/** Nothing is left of it once all is empty again. Then its name is a guess again too. */
export const kept = (intent: Said): Intent | undefined => {
  const said = Object.fromEntries(Object.entries(intent).filter(([, text]) => text !== undefined));
  return Object.values(said).some(Boolean) ? said : undefined;
};

/**
 * Where the owner makes one on the way to something else, so it starts nothing. Else they say what they want in the prompt of
 * `AskInitiative.tsx`. What they write is the same everywhere, until it is sent. `from` is what they want it for, if that
 * is known. `next` is what happens if the owner is still there, and `done` happens in any case.
 */
export function NewInitiativeForm({ project, from = "", next, done }: { project: Project; from?: string; next?: (made: Initiative) => void; done?: (made: Initiative) => void }) {
  const key = `new-initiative ${project.id}`;
  const path = paths.project(project.id) + "/initiatives";
  const [intent = {}, keep] = useDraft<Intent>(key);
  const { here, change, unsure, sent, send, forget } = useCreation<Initiative, NewInitiative>(path, key);
  // After Cancel a new form can be written while the earlier one waits. Only one can go out at a time.
  const aim = sent && (here.busy || unsure) ? { ...EMPTY, ...sent } : meant(intent, from);
  const wanted = trimmed(aim);
  return (
    <>
      <p className="text-muted-foreground">An initiative joins several tasks of this project to one goal. Orchard asks you whether it is complete once nothing in it is open.</p>
      <Fields change={here} unsure={unsure}><AimFields begins={intent} empty={from !== ""} aim={aim} set={(part) => keep(kept({ ...intent, ...part }))} /></Fields>
      {unsure && <Unsure at={path} what="initiative" where="the project" onForget={forget} />}
      <Act look="go" change={change} shown={useNothingShown()} off={wanted.name || wanted.goal || intent.name !== undefined ? wrongAim(wanted) : "Write what it is about first."}
        onAct={() => send(sentAim(wanted), { say: "Initiative created. Nothing has started.", ...(next && { next }), ...(done && { done }) })}>Create initiative</Act>
    </>
  );
}

export function ChangeInitiativePage({ id, at }: { id: string; at: string | null }) {
  return <WaitPage of={useRead(paths.read.initiative(id))} name="initiative">{(initiative) => <Change initiative={initiative} at={at} />}</WaitPage>;
}

const rows = ({ name, goal, reachedWhen, wantedBy }: Aim): [string, ReactNode][] => [
  ["About", goal ? <Inert text={goal} /> : "Nothing"], ["Name", <Inert text={name} />], ["Reached when", reachedWhen ? <Inert text={reachedWhen} /> : "Nothing"], [WANTED, wantedBy ? dayOf(wantedBy) : "No day"],
];

function Change({ initiative, at }: { initiative: Initiative; at: string | null }) {
  useEffect(() => { if (at !== null && !cameBack()) focusOn(at); }, [at]);
  const { id, name, version, state } = initiative;
  const key = `initiative ${id}`;
  const saved = aimOf(initiative);
  const change = useChange();
  const { now, wanted, nothing, arrived, outdated, written, edit, goOn, drop } = useEdit(key, saved, trimmed, change);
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
          <Fields change={change}><AimFields aim={now} set={(part) => edit(part as Intent)} /></Fields>
          <div id="save" tabIndex={-1}>
            <Act look="go" change={change} shown={shown} off={outdated ? "First decide what counts, above." : nothing ? "Nothing is changed." : wrongAim(wanted)}
              onAct={() => void change.send<Initiative, ChangeInitiative>(paths.initiative(id), { version, ...sentAim(wanted) }, {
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
