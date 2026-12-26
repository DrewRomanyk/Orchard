import { useId, useMemo, useState, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { InboxItem, Project, TaskSummary } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ArrowLeft, ChevronRight } from "../components/icons.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { useWork } from "../frame/Sidebar.tsx";
import { inWords, isQuiet, needing, phaseColor, type State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { Summary, Title, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { choose, useSettings } from "../ui/settings.ts";
import { askToNotify, sendTest, usePermission } from "../ui/teller.ts";
import { useHost, useRead, useStatus, useWide } from "../ui/use.ts";
import { clock, stateWord, usualHours } from "../ui/words.ts";
import { ConnectedToolsSection } from "./ConnectedTools.tsx";

export type Section = "appearance" | "notifications" | "connected-tools" | "projects";

const SECTION_TITLE: Record<Section, string> = {
  appearance: "Appearance",
  notifications: "Notifications",
  "connected-tools": "Connected tools",
  projects: "Projects",
};

interface NavItem {
  label: string;
  to: string;
  section?: Section;
  outside?: boolean;
}

const SECTIONS: NavItem[] = [
  { label: "Appearance", to: href(["settings", "appearance"]), section: "appearance" },
  { label: "Notifications", to: href(["settings", "notifications"]), section: "notifications" },
  { label: "Agents and plans", to: href(["accounts"]), outside: true },
  { label: "Connected tools", to: href(["connected-tools"]), section: "connected-tools" },
  { label: "Workflows", to: href(["packs"]), outside: true },
  { label: "Artifact types", to: href(["kinds"]), outside: true },
  { label: "Projects", to: href(["settings", "projects"]), section: "projects" },
];

const SCHEMES = { system: "System", light: "Light", dark: "Dark" };
const TEXT_SIZES = { small: "Small", default: "Default", large: "Large" };
const MOTIONS = { system: "System", reduce: "Reduce" };

const THEMES = [
  ["orchard", "Orchard"],
  ["lake", "Lake"],
  ["stone", "Stone"],
] as const;

interface PreviewWork {
  title: string;
  where: string;
  status: string;
  state: State;
  phases: TaskSummary["phases"];
  needs: Set<string | undefined>;
  action: string;
}

const FALLBACK_WORK: PreviewWork = {
  title: "Review checkout fix",
  where: "Orchard",
  status: stateWord.result,
  state: "result",
  phases: [
    { id: "p1", name: "Design", status: "done" },
    { id: "p2", name: "Build", status: "result" },
    { id: "p3", name: "Merge", status: "blocked" },
  ],
  needs: new Set(["p2"]),
  action: "Review",
};

function actionFor(state: State): string {
  if (state === "result") return "Review";
  if (state === "question") return "Answer";
  if (state === "approve_design") return "Read";
  return "Open";
}

/** One real row of work from the owner's workspace, so all three themes compare side by side. */
function usePreviewWork(): PreviewWork {
  const { projects, tasks, inbox, states } = useWork();
  return useMemo(() => {
    if (!tasks?.length || !states) return FALLBACK_WORK;
    const picked =
      tasks.find((task) => {
        const state = states.get(task.id);
        return state === "result" || state === "question";
      }) ??
      tasks.find((task) => !isQuiet(states.get(task.id)!)) ??
      tasks[0]!;
    const state = states.get(picked.id) ?? "result";
    const about: InboxItem[] = inbox?.items.filter((item) => item.taskId === picked.id) ?? [];
    const project = projects?.find((one) => one.id === picked.projectId)?.name ?? "Orchard";
    return {
      title: picked.title,
      where: project,
      status: inWords(picked, state, about),
      state,
      phases: picked.phases.length ? picked.phases : FALLBACK_WORK.phases,
      needs: needing(about),
      action: actionFor(state),
    };
  }, [projects, tasks, inbox, states]);
}

function ThemePicker({ id }: { id: string }) {
  const { theme } = useSettings();
  const group = useId();
  const active = theme ?? "orchard";
  const sample = usePreviewWork();
  return (
    <div role="radiogroup" aria-labelledby={id} className="grid gap-2.5">
      {THEMES.map(([key, label]) => {
        const chosen = active === key;
        return (
          <label
            key={key}
            data-theme={key}
            className="relative block cursor-pointer overflow-hidden rounded-lg border border-border bg-background font-normal transition-[border-color] duration-100 select-none hover:border-input has-checked:border-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring forced-colors:has-checked:border-[SelectedItem]"
          >
            <input
              type="radio"
              name={group}
              value={key}
              checked={chosen}
              onChange={() => choose({ theme: key === "orchard" ? undefined : key })}
              className="absolute inset-0 m-0 size-full cursor-pointer appearance-none border-0 bg-transparent outline-none before:hidden"
            />
            <span className="flex items-center gap-2 border-b border-border bg-muted px-3.5 py-2 text-sm font-semibold text-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                  chosen ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background",
                )}
              >
                {chosen && <span className="size-1.5 rounded-full bg-primary-foreground" />}
              </span>
              {label}
            </span>
            <span aria-hidden="true" className="flex items-center gap-3 bg-background px-3.5 py-2.5">
              <Glyph state={sample.state} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground [&_.inert]:whitespace-nowrap">
                  <Inert text={sample.title} />
                </span>
                <span className="block truncate text-xs font-normal text-muted-foreground [&_.inert]:whitespace-nowrap">
                  <Inert text={sample.where} /> · <Inert text={sample.status} />
                </span>
              </span>
              <span className="hidden w-14 shrink-0 items-center gap-0.5 sm:flex forced-color-adjust-none">
                {sample.phases.map((phase) => (
                  <span key={phase.id} className={cn("h-1.25 flex-1 rounded-[1px]", phaseColor(phase, sample.needs))} />
                ))}
              </span>
              <span className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
                {sample.action}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** The two ways, as this browser's language writes them. */
function hourChoices(): Record<"12" | "24", string> {
  const at = new Date(2020, 0, 1, 14, 37);
  return { 12: clock(at, 12, at), 24: clock(at, 24, at) };
}

function Heading({ level, id, className, children }: { level: "h2" | "h3"; id?: string; className?: string; children: ReactNode }) {
  return level === "h2" ? <h2 id={id} className={className}>{children}</h2> : <h3 id={id} className={className}>{children}</h3>;
}

function SettingRow({ name, level, children }: {
  name: string;
  level: "h2" | "h3";
  children: (names: { "aria-labelledby": string }) => ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-4 first:pt-0">
      <Heading level={level} id={id} className="text-sm font-semibold text-foreground">{name}</Heading>
      {children({ "aria-labelledby": id })}
    </section>
  );
}

function Appearance({ level }: { level: "h2" | "h3" }) {
  const { scheme, text, motion, hours } = useSettings();
  const themeId = useId();
  return (
    <div className="grid divide-y divide-border">
      <SettingRow name="Light or dark" level={level}>
        {(names) => (
          <Segmented
            {...names}
            options={SCHEMES}
            value={scheme ?? "system"}
            onValueChange={(next) => choose({ scheme: next === "system" ? undefined : next })}
          />
        )}
      </SettingRow>
      <section aria-labelledby={themeId} className="grid gap-3 py-4">
        <Heading level={level} id={themeId} className="text-sm font-semibold text-foreground">Theme</Heading>
        <ThemePicker id={themeId} />
      </section>
      <SettingRow name="Text size" level={level}>
        {(names) => (
          <Segmented
            {...names}
            options={TEXT_SIZES}
            value={text ?? "default"}
            onValueChange={(next) => choose({ text: next === "default" ? undefined : next })}
          />
        )}
      </SettingRow>
      <SettingRow name="Reduced motion" level={level}>
        {(names) => (
          <Segmented
            {...names}
            options={MOTIONS}
            value={motion ?? "system"}
            onValueChange={(next) => choose({ motion: next === "system" ? undefined : next })}
          />
        )}
      </SettingRow>
      <SettingRow name="Time" level={level}>
        {(names) => (
          <Segmented
            {...names}
            options={hourChoices()}
            value={`${hours ?? usualHours()}`}
            onValueChange={(next) => choose({ hours: next === "12" ? 12 : 24 })}
          />
        )}
      </SettingRow>
    </div>
  );
}

type NotifyChoice = "off" | "bare" | "all";

const NOTIFY_OPTIONS: {
  key: NotifyChoice;
  label: string;
  about: string;
  preview: string | undefined;
}[] = [
  { key: "off", label: "Off", about: "No desktop notifications.", preview: undefined },
  { key: "bare", label: "Private", about: "Hides project and task names.", preview: "Something needs you" },
  { key: "all", label: "Show details", about: "Shows what needs you.", preview: "Review: refunds go back to the card" },
];

/** Off until the owner chooses otherwise here. Then the browser asks them, and its answer counts. */
function Notifications() {
  const { notify } = useSettings();
  const allowed = usePermission();
  const group = useId();
  const [unanswered, setUnanswered] = useState(false);
  const [testState, setTestState] = useState<"idle" | "sent" | "failed">("idle");
  const value: NotifyChoice = allowed === "granted" ? notify ?? "off" : "off";

  const test = () => sendTest().then(
    () => setTestState("sent"),
    () => setTestState("failed"),
  );

  const pick = async (next: NotifyChoice) => {
    if (next === "off") {
      setUnanswered(false);
      setTestState("idle");
      return choose({ notify: undefined });
    }
    const answer = await askToNotify();
    setUnanswered(answer === "default");
    if (answer !== "granted") return;
    choose({ notify: next });
    if (value === "off") await test();
  };

  const hint = allowed === "missing"
    ? "This browser cannot show notifications for Orchard."
    : allowed === "denied"
      ? "This browser refuses them. Allow notifications for Orchard in your browser’s site settings, then choose again."
      : value !== "off"
        ? testState === "failed"
          ? "Could not send a test notification. Allow notifications for this browser in your browser and system settings, check Do Not Disturb, and try again."
          : testState === "sent"
            ? "Test notification sent. Nothing appeared? Allow this browser in your system’s notification settings and check Do Not Disturb."
            : "Nothing appears? Allow this browser in your system’s notification settings and check Do Not Disturb."
        : unanswered
          ? "No answer from the browser yet. Choose again and allow notifications when it asks."
          : undefined;

  return (
    <div className="grid gap-5">
      <p className="text-sm text-muted-foreground">
        Requires an open, connected Orchard tab.
      </p>
      {allowed !== "missing" && (
        <div role="radiogroup" aria-label="Notifications" className="grid gap-2.5">
          {NOTIFY_OPTIONS.map(({ key, label, about, preview }) => {
            const chosen = value === key;
            return (
              <label
                key={key}
                className="relative grid cursor-pointer grid-cols-[minmax(0,1fr)] items-center gap-3 rounded-lg border border-border bg-background p-3.5 font-normal transition-[border-color] duration-100 select-none hover:border-input has-checked:border-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring sm:grid-cols-[minmax(0,1fr)_16.5rem] forced-colors:has-checked:border-[SelectedItem]"
              >
                <input
                  type="radio"
                  name={group}
                  value={key}
                  checked={chosen}
                  onChange={() => void pick(key)}
                  className="absolute inset-0 m-0 size-full cursor-pointer appearance-none border-0 bg-transparent outline-none before:hidden"
                />
                <span className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                      chosen ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background",
                    )}
                  >
                    {chosen && <span className="size-1.5 rounded-full bg-primary-foreground" />}
                  </span>
                  <span className="grid gap-0.5">
                    <span className="text-sm font-semibold text-foreground">{label}</span>
                    <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">{about}</span>
                  </span>
                </span>
                <span aria-hidden="true" className="block">
                  {preview ? (
                    <span className="block rounded-md border border-border bg-popover px-3 py-2">
                      <span className="flex items-center gap-1.5">
                        <Glyph state="result" />
                        <span className="text-xs font-semibold text-foreground">Orchard</span>
                        <span className="ml-auto text-xs font-normal text-muted-foreground">now</span>
                      </span>
                      <span className="mt-1 block truncate text-xs font-normal text-foreground">{preview}</span>
                    </span>
                  ) : (
                    <span className="flex min-h-11 items-center justify-center rounded-md border border-border bg-muted px-3 py-2 text-xs font-normal text-muted-foreground">
                      No notifications
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      )}
      {(hint || value !== "off") && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted px-4 py-3">
          <p role="status" className="min-w-0 flex-1 text-sm text-foreground">{hint}</p>
          {value !== "off" && (
            <Button variant="outline" size="sm" onClick={() => void test()}>Send a test</Button>
          )}
        </div>
      )}
      <details className="border-t border-border pt-3">
        <Summary className="text-sm font-medium text-muted-foreground">Details</Summary>
        <div className="grid gap-2 pt-2 text-sm text-muted-foreground">
          <p>Sent only while you are looking away from Orchard. Clicking a notification opens the decision.</p>
          <p>A sign-in lasts 12 hours, or until Orchard starts again. If Orchard stops answering for a few minutes, one notification says so.</p>
        </div>
      </details>
    </div>
  );
}

function ProjectsSettingsSection() {
  const projects = useRead(paths.read.projects);
  return (
    <div className="grid gap-4">
      <Wait of={projects} what="projects">
        {(all: Project[]) => all.length === 0 ? (
          <p className="text-sm text-muted-foreground">No projects yet.</p>
        ) : (
          <ul className="list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
            {all.map((project) => (
              <li key={project.id}>
                <a
                  href={href(["projects", project.id, "settings"])}
                  className="flex min-h-touch items-center justify-between gap-4 px-4 py-3 text-foreground no-underline transition-colors hover:bg-hover"
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="truncate"><Inert text={project.name} /></span>
                      {project.paused && <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Paused</span>}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      <Inert text={project.upstream?.repository ?? project.base} />
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    Settings
                    <ChevronRight className="size-4" />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Wait>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <a href={href(["projects"])} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch">All projects</a>
        <a href={href(["projects", "new"])} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch">Add a project</a>
      </div>
    </div>
  );
}

function AccountFooter({ owner, onSignOut }: { owner: string; onSignOut: () => void }) {
  return (
    <div className="grid gap-2.5 border-t border-border px-2.5 pt-4">
      <p className="text-xs text-muted-foreground">
        Signed in as <span className="font-semibold text-foreground"><Inert text={owner} /></span>
      </p>
      <Button variant="outline" size="sm" className="w-fit border-border font-medium text-muted-foreground hover:text-foreground" onClick={onSignOut}>Sign out</Button>
    </div>
  );
}

export function SettingsPage({ section }: { section?: Section }) {
  const host = useHost();
  const { phase } = useStatus();
  const wide = useWide("(min-width: 56rem)");
  const owner = phase.kind === "signed_in" ? phase.owner : "";
  const signOut = () => void host.signOut();

  if (!wide) {
    if (section === undefined) {
      return (
        <div className="grid max-w-2xl content-start gap-5 px-4 pt-5 pb-16 font-sans text-base">
          <Title name="Settings" className="font-sans text-xl font-bold tracking-tight">Settings</Title>
          <nav aria-label="Settings">
            <ul className="list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
              {SECTIONS.map((item) => (
                <li key={item.label}>
                  <a
                    href={item.to}
                    className="flex min-h-touch items-center justify-between gap-3 px-4 py-3 font-medium text-foreground no-underline transition-colors hover:bg-hover"
                  >
                    <span>{item.label}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-background px-4 py-3">
            <div className="grid gap-0.5">
              <p className="text-sm font-semibold text-foreground">Signed in</p>
              <p className="text-xs text-muted-foreground"><Inert text={owner} /></p>
            </div>
            <Button variant="outline" onClick={signOut}>Sign out</Button>
          </div>
        </div>
      );
    }

    return (
      <div className="grid max-w-2xl content-start gap-5 px-4 pt-3 pb-16 font-sans text-base">
        <a
          href={href(["settings"])}
          className="inline-flex min-h-touch w-fit items-center gap-1 text-sm font-medium text-muted-foreground no-underline hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Settings
        </a>
        <Title name={SECTION_TITLE[section]} className="font-sans text-xl font-bold tracking-tight">
          {SECTION_TITLE[section]}
        </Title>
        <SectionBody section={section} level="h2" />
      </div>
    );
  }

  const active: Section = section ?? "appearance";
  return (
    <div className="grid max-w-5xl grid-cols-[minmax(0,1fr)] items-start gap-8 px-4 pt-5 pb-20 font-sans text-base min-[56rem]:grid-cols-[13rem_minmax(0,1fr)] min-[56rem]:gap-10 min-[56rem]:px-7 min-[56rem]:pt-7 lg:gap-12 lg:px-10">
      <div className="hidden min-[56rem]:sticky min-[56rem]:top-7 min-[56rem]:grid min-[56rem]:gap-5">
        {section === undefined ? (
          <Title name="Settings" className="px-2.5 font-sans text-xl font-bold tracking-tight">Settings</Title>
        ) : (
          <p className="px-2.5 font-sans text-xl font-bold tracking-tight text-foreground">Settings</p>
        )}
        <nav aria-label="Settings" className="grid gap-0.5">
          {SECTIONS.map((item) => {
            const current = item.section === active;
            return (
              <a
                key={item.label}
                href={item.to}
                aria-current={current ? "page" : undefined}
                className="flex min-h-8.5 items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-1.5 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-hover hover:text-foreground aria-[current=page]:border-border aria-[current=page]:bg-hover aria-[current=page]:font-semibold aria-[current=page]:text-foreground touch:min-h-touch"
              >
                <span>{item.label}</span>
                {item.outside && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
              </a>
            );
          })}
        </nav>
        <AccountFooter owner={owner} onSignOut={signOut} />
      </div>
      <div className="grid min-w-0 max-w-2xl content-start gap-6">
        {section === undefined ? (
          <h2 className="font-sans text-xl font-bold tracking-tight text-foreground">Appearance</h2>
        ) : (
          <Title name={SECTION_TITLE[section]} className="font-sans text-xl font-bold tracking-tight">
            {SECTION_TITLE[section]}
          </Title>
        )}
        <SectionBody section={active} level={section === undefined ? "h3" : "h2"} />
      </div>
    </div>
  );
}

function SectionBody({ section, level }: { section: Section; level: "h2" | "h3" }) {
  if (section === "appearance") return <Appearance level={level} />;
  if (section === "notifications") return <Notifications />;
  if (section === "connected-tools") return <ConnectedToolsSection />;
  return <ProjectsSettingsSection />;
}
