import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Read } from "../api/host.ts";
import type { AlwaysNeedsPerson, KeptForPerson, NeedsNoPerson, NeedsPerson, WouldGoOn } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Group, Setting } from "../components/setting.tsx";
import { Inert } from "../text/Text.tsx";
import { toSettings } from "../ui/groups.ts";
import { Act, Place, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown, type Shown } from "../ui/shown.ts";
import { focusOn, useChange, useRead, useStatus } from "../ui/use.ts";

/** Where the owner says that something always needs a person. */
export type At = { space: true } | { project: string } | { initiative: string };

export const NEEDS_PERSON = "Always needs a person";

const idOf = (action: string) => `needs-person-${action}`;

/** The setting itself, to change it there. */
const toKept = ({ level, id, action }: KeptForPerson): string =>
  level === "project" && id !== undefined ? toSettings(id, "person", idOf(action))
  : level === "initiative" && id !== undefined ? href(["initiatives", id, "change"], { at: idOf(action) })
  : href(["settings", "person"], { at: idOf(action) });

/** Why something rests or waits, in the Host's words. If a setting keeps it for a person, the way there stands with it. */
export function Why({ text, kept }: { text: string; kept: KeptForPerson[] | undefined }) {
  const by = kept?.find(({ says }) => text.includes(says));
  return <><Inert text={text} />{by && <> <a className="text-primary" href={toKept(by)}>Change this setting</a></>}</>;
}

const pathOf = (at: At): Read<NeedsPerson[]> => ("project" in at ? paths.read.needsPersonInProject(at.project) : "initiative" in at ? paths.read.needsPersonInInitiative(at.initiative) : paths.read.needsPerson);

const SAYS = "Turn on what Orchard, a Lead or an agent may never do here without your tap. It only takes away: no workflow, task or Lead can give it back.";

/** The same group for the space, a project and an initiative. `named` says that something above it shows its name already. */
export function NeedsPersonGroup({ at, named = false }: { at: At; named?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {named && <p className="text-sm text-muted-foreground">{SAYS}</p>}
      <Group id="needs-person" name={NEEDS_PERSON} says={!named && SAYS} named={named}>
        <Wait of={useRead(pathOf(at))} what="what always needs a person">
          {(all) => all.map((one) => <OneAction key={one.action} at={at} of={one} />)}
        </Wait>
      </Group>
    </div>
  );
}

const WIDER = { space: "On for the whole space.", project: "On for the whole project.", initiative: "On for the initiative." };
const SWITCH = { off: "Off", on: "On" };

function OneAction({ at, of: { action, title, here, above } }: { at: At; of: NeedsPerson }) {
  const id = idOf(action);
  const path = pathOf(at);
  const change = useChange(id);
  const { online } = useStatus();
  const [ending, end] = useState(false);
  if (ending && !here) end(false);
  // This only takes away, so nothing on screen has to be right for it. The other way goes through `Act`.
  const keep = () => {
    if (online && !change.busy) void change.send<NeedsPerson[], AlwaysNeedsPerson>(path, { action }, { say: `${title}: always needs a person`, shows: path });
  };
  const says = [
    action === "flag" && "Turning a flag off after a crossed limit always works by itself.",
    action === "merge" && "Orchard knows words such as /merge or /ship. If others make a bot merge, turn on “Answer on a pull request” too, and for a kind of your own “Change anything else outside Orchard”.",
    action === "start" && "What you tap yourself still starts, and an agent that runs goes on.",
  ].filter((one) => one !== false).join(" ");
  return (
    <Setting id={id} name={title} says={<>
      {says}{says && " "}
      {above ? <>{WIDER[above.level]} <a className="text-primary" href={toKept(above)}>Change it there</a>{here && " It is on here too."}</>
        : here && <>You turned this on <When at={here.at} />.</>}
    </>} end={(!above || here) && (
      <Segmented aria-label={`${title}: ${NEEDS_PERSON.toLowerCase()}`} options={SWITCH} value={here ? "on" : "off"} onValueChange={(to) => {
        if (to === "on") return keep();
        end(true);
        focusOn(`${id}-end`);
      }} />
    )}>
      <Place id={id} />
      <Place id={change.place} />
      {ending && here && <Ends at={at} id={id} title={title} number={here.number} above={above !== undefined} close={() => { end(false); focusOn(id); }} />}
    </Setting>
  );
}

/** Before the owner takes it back: what would go on by itself then, and which of it may. */
function Ends({ at, id, title, number, above, close }: { at: At; id: string; title: string; number: number; above: boolean; close: () => void }) {
  const read = useRead(paths.read.goesOnWithout(number));
  const change = useChange(id);
  const shown = useShown(read.value && { number, then: read.value }, { number: "this setting", then: "what would go on by itself" });
  const path = pathOf(at);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 pb-2">
      <p id={`${id}-end`} tabIndex={-1} className="text-sm">{above ? "It stays on through the wider setting." : "Orchard can do this by itself again where a rule of yours, the Lead or something you approved lets it. Nothing that waits for you goes on by that."}</p>
      <Wait of={read} what="what would go on">{(then) => <Choose key={shown.round} {...{ then, shown, title, change, close }} send={(was, lets) =>
        void change.send<NeedsPerson[], NeedsNoPerson>(`${path}/end`, { number: was.number, shown: was.then.map(sent), lets: lets.map(sent) }, { say: `${title}: no person needed any more`, shows: path, focus: id })} />}</Wait>
    </div>
  );
}

const sent = ({ id, about }: WouldGoOn) => ({ id, about });

interface Was { number: number; then: WouldGoOn[] }

function Choose({ then, shown, title, change, close, send }: { then: WouldGoOn[]; shown: Shown<Was>; title: string; change: ReturnType<typeof useChange>; close: () => void; send: (was: Was, lets: WouldGoOn[]) => void }) {
  const [lets, choose] = useState<ReadonlySet<string>>(new Set());
  const all = lets.size === then.length;
  return (
    <>
      {then.length > 0 && (
        <fieldset className="w-full">
          <legend className="text-sm font-semibold">{then.length === 1 ? "This waits only for that. Shall it go on?" : "These wait only for that. Which of them go on?"}</legend>
          <ul className="list-none">
            {then.map((one) => (
              <li key={`${one.id} ${one.about}`} className="flex flex-wrap items-center gap-x-2">
                <Tick checked={lets.has(one.id)} disabled={shown.changed.length > 0} onTick={(yes) => choose((was) => { const now = new Set(was); if (yes) now.add(one.id); else now.delete(one.id); return now; })}>
                  <Inert text={one.says} />
                </Tick>
                <a className="text-sm text-primary" href={href(["tasks", one.taskId])}><Inert text={one.title} /></a>
              </li>
            ))}
          </ul>
          {!all && <p className="text-sm text-muted-foreground">What you leave out waits for your tap.</p>}
        </fieldset>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <Act size="sm" change={change} shown={shown} second={false} onAct={(was) => send(was, was.then.filter((one) => lets.has(one.id)))}>
          {lets.size === 0 ? "Turn it off" : `Turn it off and let ${lets.size === 1 ? "one" : lets.size} go on`}<span className="sr-only">: {title}</span>
        </Act>
        <Button variant="ghost" size="sm" className="touch:min-h-touch" onClick={close}>Keep it on</Button>
      </div>
    </>
  );
}
