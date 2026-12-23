import { useId, type ReactNode } from "react";
import { Button } from "../components/button.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Inert } from "../text/Text.tsx";
import { Title } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { choose, useSettings } from "../ui/settings.ts";
import { useHost, useStatus } from "../ui/use.ts";
import { clock, usualHours } from "../ui/words.ts";

const SCHEMES = { system: "Like the system", light: "Light", dark: "Dark" };

const THEMES = { orchard: <><Sample theme="orchard" />Orchard</>, lake: <><Sample theme="lake" />Lake</>, stone: <><Sample theme="stone" />Stone</> };

/** A small page in the colors of a theme: the sidebar, a line, some text and a button. */
function Sample({ theme }: { theme: string }) {
  return (
    <span aria-hidden="true" data-theme={theme} className="flex h-6 w-10 overflow-hidden rounded-[4px] border border-input forced-color-adjust-none">
      <span className="w-3 border-r border-border bg-muted" />
      <span className="flex flex-1 flex-col justify-center gap-1 bg-background px-1">
        <span className="h-0.5 rounded-full bg-foreground" />
        <span className="h-1.5 w-3 rounded-[2px] bg-primary" />
      </span>
    </span>
  );
}

/** The two ways, as this browser's language writes them. */
function hourChoices(): Record<"12" | "24", string> {
  const at = new Date(2020, 0, 1, 14, 37);
  return { 12: clock(at, 12, at), 24: clock(at, 24, at) };
}

/** Pages that have no place of their own in the sidebar yet. */
const MORE = [["projects", "Projects"], ["accounts", "Accounts"], ["packs", "Packs and bundles"]] as const;

export function SettingsPage() {
  const host = useHost();
  const { phase } = useStatus();
  const { scheme, theme, hours } = useSettings();
  return (
    <div className="grid max-w-3xl content-start gap-4 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="Settings" className="font-sans text-xl font-bold tracking-normal">Settings</Title>
      <div className="grid divide-y divide-border">
        <Setting name="Light or dark" about="Kept in this browser">
          {(names) => <Segmented {...names} options={SCHEMES} value={scheme ?? "system"} onValueChange={(next) => choose({ scheme: next === "system" ? undefined : next })} />}
        </Setting>
        <Setting name="Theme" about="Colors the whole page. Amber always means: this needs you. Kept in this browser.">
          {(names) => <Segmented {...names} options={THEMES} value={theme ?? "orchard"} onValueChange={(next) => choose({ theme: next === "orchard" ? undefined : next })} />}
        </Setting>
        <Setting name="Time" about="Everywhere in Orchard. Kept in this browser.">
          {(names) => <Segmented {...names} options={hourChoices()} value={`${hours ?? usualHours()}`} onValueChange={(next) => choose({ hours: next === "12" ? 12 : 24 })} />}
        </Setting>
        <section aria-labelledby="more" className="grid gap-0.5 py-3.5">
          <h2 id="more" className="text-base font-semibold">More</h2>
          <ul className="flex list-none flex-wrap gap-x-5">
            {MORE.map(([page, name]) => <li key={page}><a href={href([page])} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch">{name}</a></li>)}
          </ul>
        </section>
        <section aria-labelledby="you" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-3.5">
          <div className="grid gap-0.5">
            <h2 id="you" className="text-base font-semibold">Signed in</h2>
            <p className="text-sm text-muted-foreground">As <Inert text={phase.kind === "signed_in" ? phase.owner : ""} /></p>
          </div>
          <Button variant="outline" onClick={() => void host.signOut()}>Sign out</Button>
        </section>
      </div>
    </div>
  );
}

function Setting({ name, about, children }: {
  name: string;
  about: string;
  children: (names: { "aria-labelledby": string; "aria-describedby": string }) => ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-3.5">
      <div className="grid gap-0.5">
        <h2 id={id} className="text-base font-semibold">{name}</h2>
        <p id={id + "a"} className="text-sm text-muted-foreground">{about}</p>
      </div>
      {children({ "aria-labelledby": id, "aria-describedby": id + "a" })}
    </section>
  );
}
