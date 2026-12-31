import { useId } from "react";
import * as paths from "../api/paths.ts";
import type { Project, ProjectIcon, ProjectIdentity, SetIdentity } from "../api/types.ts";
import { Check } from "../components/icons.tsx";
import { Fold } from "../components/setting.tsx";
import { asKey, COLORS, isColor, isEmoji, isKey } from "../ui/identity.ts";
import { Act, Field } from "../ui/parts.tsx";
import { ICONS, ProjectLine, ProjectMark, TaskName } from "../ui/project.tsx";
import { usePreference } from "./Preference.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost } from "../ui/use.ts";

const TILE = "relative grid size-10 cursor-pointer place-items-center rounded-md border border-transparent hover:bg-hover has-checked:border-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring forced-colors:has-checked:border-[Highlight] touch:size-touch";
const RADIO = "absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-md border-0 bg-transparent outline-none before:hidden";

export const identityDraft = (project: string) => `identity ${project}`;

/** How a project looks everywhere, and what its tasks are called. Orchard has suggested all of it already. */
export function IdentityPart({ project }: { project: Project }) {
  const host = useHost();
  const change = useChange();
  const group = useId();
  const { identity, earlierKeys } = project;
  const [draft, set] = useDraft<string>(identityDraft(project.id));
  const withoutEmoji = ({ emoji: _, ...rest }: ProjectIdentity) => rest;
  const mark = usePreference<Pick<ProjectIdentity, "icon" | "emoji">>(project, "icon", {
    path: "identity", read: ({ identity: { icon, emoji } }) => ({ icon, ...(emoji && { emoji }) }),
    apply: (one, value) => ({ ...one, identity: { ...withoutEmoji(one.identity), ...value } }),
    body: (value, was) => ({ identity: { ...withoutEmoji(identity), ...value }, was: { ...withoutEmoji(identity), ...was } }),
    // The Host adds variation selectors for the full emoji.
    equal: (a, b) => a.icon === b.icon && a.emoji?.replaceAll("\uFE0F", "") === b.emoji?.replaceAll("\uFE0F", ""),
    describe: (one) => one.emoji ?? ICONS[one.icon].name,
    invalid: (one) => one.emoji && !isEmoji(one.emoji) ? "Enter exactly one emoji, or none." : undefined,
  });
  const colorChoice = usePreference(project, "color", {
    path: "identity", read: (one) => one.identity.color,
    apply: (one, color) => ({ ...one, identity: { ...one.identity, color } }),
    body: (color, was) => ({ identity: { ...identity, color }, was: { ...identity, color: was } }), describe: String,
  });
  const now = { ...withoutEmoji(identity), ...mark.value, key: draft ?? identity.key, color: colorChoice.value };
  const typeEmoji = (typed: string) => mark.edit({ icon: now.icon, ...(typed.trim() && { emoji: typed.trim() }) }, 450);
  const shown = useShown({ key: identity.key }, { key: "the key of this project" });
  const emojiFits = now.emoji === undefined || isEmoji(now.emoji);
  // While it is no emoji yet, the icon is what everybody sees.
  const drawn = emojiFits ? now : withoutEmoji(now);
  const own = !Object.hasOwn(COLORS, now.color);
  const off = !isKey(now.key) && "A key has 2 to 4 characters and begins with a letter.";
  return (
    <Fold id="identity" name="Icon, color and key" called="the icon, color and key" written={draft !== undefined || mark.written || colorChoice.written}
      says={<span className="inline-flex max-w-full flex-wrap items-center gap-x-2"><ProjectMark of={identity} />Tasks are called {identity.key}-1, {identity.key}-2 and so on</span>}>{() => (
      <>
        <div aria-hidden="true" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
          {(["light", "dark"] as const).map((scheme) => (
            <span key={scheme} data-scheme={scheme} data-slot="identity-sample" className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2.5 font-semibold text-foreground">
              <ProjectLine of={{ name: project.name, identity: drawn }} /><TaskName of={{ shortName: `${now.key || "…"}-14` }} />
            </span>
          ))}
        </div>
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className="mb-1.5 font-semibold">Icon{mark.progress}</legend>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(ICONS) as ProjectIcon[]).map((icon) => (
              <label key={icon} title={ICONS[icon].name} className={TILE}>
                <input type="radio" name={`${group} icon`} aria-label={ICONS[icon].name} checked={now.emoji === undefined && now.icon === icon} onChange={() => mark.edit({ icon })} className={RADIO} />
                <ProjectMark of={{ icon, color: now.color }} className="pointer-events-none size-7" />
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Or any emoji">
          {(ids) => <input {...ids} className="w-24!" value={now.emoji ?? ""} spellCheck={false} autoComplete="off" onBlur={mark.flush} onChange={(e) => typeEmoji(e.target.value)} />}
        </Field>
        {mark.status}
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className="mb-1.5 font-semibold">Color{colorChoice.progress}</legend>
          <div className="flex flex-wrap items-center gap-1">
            {Object.entries(COLORS).map(([color, name]) => (
              <label key={color} title={name} className={TILE}>
                <input type="radio" name={`${group} color`} aria-label={name} checked={now.color === color} onChange={() => colorChoice.edit(color)} className={RADIO} />
                <Swatch color={color} on={now.color === color} />
              </label>
            ))}
          </div>
          <label className="flex min-h-touch w-fit cursor-pointer items-center gap-2.5">
            <input type="color" value={isColor(now.color) ? now.color : "#52606d"} onBlur={colorChoice.flush} onChange={(e) => colorChoice.edit(e.target.value.toLowerCase(), 300)} className="size-9! min-h-0! cursor-pointer rounded-md border border-input bg-background p-1!" />
            <span>Your own color{own && <span className="text-muted-foreground">, {now.color}</span>}</span>
          </label>
        </fieldset>
        {colorChoice.status}
        <Field label="Key" hint={<>2 to 4 letters or digits. Every task is called by it, such as {now.key || "RGW"}-14. An old key still finds its tasks.{earlierKeys.length > 0 && ` This project also had ${earlierKeys.join(", ")}.`}</>}>
          {(ids) => <input {...ids} className="w-24! font-mono uppercase" value={now.key} spellCheck={false} autoComplete="off" autoCapitalize="characters" onChange={(e) => set(asKey(e.target.value) === identity.key ? undefined : asKey(e.target.value))} />}
        </Field>
        {draft !== undefined && <Act change={change} shown={shown} off={off} onAct={(was) => void change.send<Project, SetIdentity>(paths.project(project.id) + "/identity", { identity: { ...identity, key: draft }, was: { ...identity, key: was.key } }, {
          say: "Key saved.", sent: identityDraft(project.id), focus: "identity",
          done: () => { void host.again(paths.read.projects); },
        })}>Change key</Act>}
      </>
    )}</Fold>
  );
}

/** White can be seen on each of these colors, whatever the theme is. */
const Swatch = ({ color, on }: { color: string; on: boolean }) => (
  <span className="pointer-events-none grid size-7 place-items-center [&>*]:col-start-1 [&>*]:row-start-1">
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-7"><circle cx="12" cy="12" r="11" fill={color} /></svg>
    {on && <Check stroke="#ffffff" className="size-4" strokeWidth="2.4" />}
  </span>
);
