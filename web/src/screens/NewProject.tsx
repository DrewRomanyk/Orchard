import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { HowToTry, NewProject, Project, Repository } from "../api/types.ts";
import { Suggest } from "../components/suggest.tsx";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { ArrowLeft, ChevronRight, Close, Folder } from "../components/icons.tsx";
import { Group, Setting } from "../components/setting.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { Create, Field, Title, Unsure } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href, NEW, promptAt } from "../ui/route.ts";
import { useConfirmed, useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDemo, useDraft, useRead, useSent, useSettled, useUnsure } from "../ui/use.ts";
import { joinCommand } from "../ui/words.ts";
import { BringBack } from "./Archived.tsx";
import { CheckRow } from "./CheckRow.tsx";
import { alike, commandOf, EMPTY, isEmpty, nextId, typed, wrongChecks, type Typed } from "./projectDraft.ts";

const PROJECTS = "/api/projects";
const DRAFT = "new-project";

/** What the owner wrote. The rest is what Orchard found in the folder, and that can still change. */
interface Written {
  repo: string;
  name?: string;
  base?: string;
  checks?: Typed[];
  /** `null` if the owner left it out. */
  howToTry?: HowToTry | null;
}

export function NewProjectPage() {
  return (
    <div className="grow bg-background px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <div className="@container mx-auto grid w-full max-w-(--col-reading) grid-cols-[minmax(0,1fr)] content-start gap-4">
        <Title name="New project" className="font-sans text-xl font-bold tracking-tight">Which repository?</Title>
        <p className="text-muted-foreground">Nothing to start from yet? <a className="text-primary" href={promptAt(NEW)}>Say what you want</a>, and Orchard makes the folder.</p>
        {useDemo() ? (
          <p>
            This is a demo, and it works only in its own projects. To add a repository of yours, stop it and start Orchard
            without <code>--demo</code>.
          </p>
        ) : <ChooseRepository />}
      </div>
    </div>
  );
}

const words = (path: string) => {
  const name = path.replace(/\/+$/, "").split("/").at(-1)!.replace(/[-_]+/g, " ").trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** Somewhere else than on its page, the owner goes on there with `pick`, also with a project that they had already. */
export function ChooseRepository({ pick }: { pick?: (project: Project) => void }) {
  const [draft = { repo: "" }, set] = useDraft<Written>(DRAFT);
  const change = useChange(undefined, true);
  const unsure = useUnsure(PROJECTS);
  const projects = useRead(paths.read.projects).value ?? [];
  const repo = draft.repo.trim();
  const settled = useSettled(repo);
  const found = useRead(settled === repo && repo.startsWith("/") ? paths.read.repository(repo) : undefined);
  const { value } = found;
  const archived = useRead(paths.read.archived).value?.filter((one) => value && one.repo === repo) ?? [];
  const same = value && projects.filter((one) => one.git === value.git);
  // The folder can be gone by the time that the answer to the first tap is lost. What was sent goes out again all the same.
  const sent = useSent<NewProject>(PROJECTS);
  const nothing = useNothingShown();
  const add: Add = {
    at: PROJECTS, change, children: "Add project",
    send: (body) => void change.send<Project, NewProject>(PROJECTS, body, { say: "Project added", sent: DRAFT, next: pick ?? (({ id }) => go(href(["projects", id]))) }),
  };
  return (
    <>
      {unsure && <Unsure at={PROJECTS} what="project" where="Projects" />}
      <fieldset className="contents" disabled={change.busy || unsure}>
        <Field label="Repository folder">
          {(ids) => <input {...ids} value={draft.repo} placeholder="Search, or paste a path" spellCheck={false} autoComplete="off" autoCapitalize="off" className="w-full!"
            onChange={(e) => set({ ...draft, repo: e.target.value })} />}
        </Field>
        {!value && !sent && <Folders path={repo} found={found} projects={projects} pick={pick} choose={(path) => { set({ ...draft, repo: path }); focusOn("folders"); }} />}
        {same?.map((one) => <p key={one.id}>Added already: <Known project={one} pick={pick} className="link text-primary">{pick ? "take" : "open"} <ProjectName of={one} /></Known></p>)}
        {archived.map((one) => <div key={one.id} className="flex flex-wrap items-center gap-3"><p>You archived this as <ProjectName of={one} />.</p><BringBack project={one} quiet /></div>)}
        </fieldset>
      {value && <Found key={repo} value={value} draft={draft} set={set} add={add} taken={[...same ?? [], ...archived]} unsure={unsure} />}
      {!value && sent && <Create<object, NewProject> {...add} shown={nothing} make={() => undefined} />}
    </>
  );
}

/** Leads to a project that is there already, or takes it. */
const Known = ({ project, pick, className, children }: { project: Project; pick: ((project: Project) => void) | undefined; className: string; children: ReactNode }) => (pick
  ? <button type="button" className={className} onClick={() => pick(project)}>{children}</button>
  : <a className={className} href={href(["projects", project.id])}>{children}</a>);

const ROW = "flex min-h-13 w-full cursor-pointer items-center gap-3 px-1.5 py-1.5 text-left text-foreground no-underline hover:bg-hover";

/** Those in the folder that the path names, by what stands after its last slash. */
function Folders({ path, found, projects, pick, choose }: { path: string; found: Loaded<Repository>; projects: Project[]; pick: ((project: Project) => void) | undefined; choose: (path: string) => void }) {
  const cut = path.startsWith("/") ? path.lastIndexOf("/") + 1 : 0;
  const word = path.slice(cut).toLowerCase();
  const all = useRead(paths.read.folders(useSettled(path.slice(0, cut))));
  const rows = all.value?.folders.filter(({ name }) => name.toLowerCase().includes(word)) ?? [];
  const refusal = found.refusal ?? all.refusal;
  // While somebody still writes a path, the folders that fit say more than that there is none yet.
  const says = refusal && (!rows.length || (!word && refusal.error === "invalid")) ? <Inert text={refusal.message} />
    : all.value && !rows.length ? word ? "Nothing here is called that. You can also paste the full path." : "There is no other folder in here."
    : undefined;
  const line = (icon: ReactNode, name: string, more: ReactNode) => <>{icon}<span className="grid min-w-0 flex-1"><OneLine text={name} className="font-semibold" />{more && <span className="text-sm text-muted-foreground">{more}</span>}</span><ChevronRight className="size-4 shrink-0 text-muted-foreground" /></>;
  const icon = <Folder className="size-4 shrink-0 text-muted-foreground" />;
  return (
    <section id="folders" tabIndex={-1} aria-label="Folders" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {all.value && (
        <div className="flex min-h-9 items-center gap-1 text-sm text-muted-foreground">
          {all.value.up !== undefined && <Button variant="ghost" size="icon" aria-label="One folder up" title="One folder up" onClick={() => choose(all.value!.up!.replace(/\/?$/, "/"))}><ArrowLeft /></Button>}
          <OneLine text={all.value.at} />
        </div>
      )}
      {says && <p role={refusal ? "alert" : "status"}>{says}</p>}
      {rows.length > 0 && (
        <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border">
          {rows.map((one) => {
            const known = projects.find((project) => project.repo === one.path);
            return (
              <li key={one.path}>
                {known
                  ? <Known project={known} pick={pick} className={ROW}>{line(icon, one.name, <>Added already as <ProjectName of={known} /></>)}</Known>
                  : <button type="button" className={ROW} onClick={() => choose(one.isRepository ? one.path : `${one.path}/`)}>{line(icon, one.name, one.isRepository && "Git repository")}</button>}
              </li>
            );
          })}
        </ul>
      )}
      {all.value && all.value.more > 0 && <p className="text-sm text-muted-foreground">And {all.value.more} more. Paste the path of one.</p>}
    </section>
  );
}

/** How a project is added, wherever its button stands. */
type Add = Pick<Parameters<typeof Create<object, NewProject>>[0], "at" | "change" | "children" | "send">;

/** Adds the project, for exactly the repository that is on screen. */
function Found({ value, draft, set, add, taken, unsure }: { value: Repository; draft: Written; set: (next: Written) => void; add: Add; taken: { base: string }[]; unsure: boolean }) {
  const { git, inside, branch } = value;
  const shown = useShown({
    git, inside,
    branch: draft.base === undefined ? branch : undefined,
    checks: draft.checks ? undefined : value.checks,
    howToTry: draft.howToTry === undefined ? value.howToTry : undefined,
  }, {
    git: (_, now) => `the folder belongs to the repository at ${now}`,
    inside: "whether the repository is inside the folder",
    branch: (was, now) => (was !== undefined && now !== undefined ? "the branch the folder stands on" : undefined),
    checks: (was, now) => (was && now ? "the checks that were found" : undefined),
    howToTry: (was, now) => (was && now ? "how a result can be tried" : undefined),
  });
  const [confirmed, setConfirmed] = useConfirmed(shown);
  const name = draft.name ?? words(draft.repo.trim());
  const base = draft.base ?? branch ?? "";
  const checks = draft.checks ?? value.checks.map(typed);
  const howToTry = draft.howToTry === undefined ? value.howToTry : draft.howToTry;
  const write = (checks: Typed[]) => set({ ...draft, checks });
  const wanted = checks.filter((one) => !isEmpty(one)).map(commandOf);
  const already = taken.find((one) => one.base === base.trim());
  const off = !inside && !confirmed ? "First confirm which repository this is."
    : !name.trim() ? "Give the project a name."
    : !base.trim() ? "Enter the branch new work starts from."
    : already ? "There is a project for this branch already. Use that, or enter another branch."
    : wrongChecks(wanted);
  const make = (git: string) => {
    const body = { name: name.trim(), repo: draft.repo.trim(), git, base: base.trim(), checks: wanted, ...(howToTry && { howToTry }) };
    // If the answer gets lost, the same is asked again, whatever the folder holds by then.
    set({ repo: draft.repo, name, base: body.base, checks, howToTry: howToTry ?? null });
    return body;
  };
  return (
    <>
      <fieldset className="contents" disabled={add.change.busy || unsure}>
        {!inside && (
          <div role="group" aria-label="Another repository" className="grid gap-2 border-y border-border py-3">
            <p><b>This folder belongs to a repository somewhere else:</b> <code><Inert text={git} /></code></p>
            <p>
              Orchard would read the branches there and add accepted work there. That is right for a second folder made
              with <code>git worktree</code>. If you got this folder from someone else, do not connect it.
            </p>
            <Tick checked={confirmed} disabled={shown.changed.length > 0} onTick={setConfirmed}>Connect the repository at <Inert text={git} /></Tick>
          </div>
        )}
        <div className="grid items-end gap-4 @lg:grid-cols-2">
          <Field label="Name">
            {(ids) => <input {...ids} value={name} autoComplete="off" onChange={(e) => set({ ...draft, name: e.target.value })} />}
          </Field>
          <Field label="Branch new work starts from" hint={branch === undefined ? "Orchard cannot tell which branch this folder stands on, so enter one." : <>This folder stands on <code><Inert text={branch} /></code>.</>}>
            {(ids) => <Suggest {...ids} called="Branches" all={value.branches} value={base} onChange={(base) => set({ ...draft, base })} />}
          </Field>
        </div>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-9">
          <Group id="checks" name="Checks" says={value.checks.length ? "Found in the repository. You can change all of this later." : "Orchard runs these on every saved commit. It found none here, and without one nothing backs up a result."}>
            {checks.map((check, i) => (
              <CheckRow key={check.id} n={i + 1} check={check} written={!value.checks.some((one) => alike([one], [commandOf(check)]))}
                edit={(next) => write(checks.map((one) => (one.id === check.id ? { ...one, ...next } : one)))}
                remove={() => { write(checks.filter((one) => one.id !== check.id)); focusOn("checks"); }} />
            ))}
            <div className="py-3">
              <Button variant="outline" size="sm" className="touch:min-h-touch" onClick={() => {
                const id = nextId(checks);
                write([...checks, { ...EMPTY, id }]);
                focusOn(`check-${id}`);
              }}>Add a check</Button>
            </div>
          </Group>
          {howToTry && (
            <Group id="try" name="Trying a result">
              <Setting id="serves" name="Program that serves the page" says={<code><Inert text={joinCommand(howToTry.command)} /></code>}
                end={<Button variant="ghost" size="icon" aria-label="Leave it out" title="Leave it out" onClick={() => { set({ ...draft, howToTry: null }); focusOn("checks"); }}><Close /></Button>} />
            </Group>
          )}
        </div>
      </fieldset>
      <div className="sticky bottom-0 z-2 mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-background py-3">
        <p className="text-sm text-muted-foreground">Orchard works in its own copy of it.</p>
        <Create<{ git: string }, NewProject> {...add} shown={shown} off={off} make={(was) => make(was.git)} />
      </div>
    </>
  );
}
