import { useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { CreateFolder, FreshProject, HowToTry, NewProject, Project, Repository } from "../api/types.ts";
import { Suggest } from "../components/suggest.tsx";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { ArrowLeft, ChevronRight, Close, Folder } from "../components/icons.tsx";
import { Group, Setting } from "../components/setting.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { Act, Field, Summary, Unsure } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { focusOn, useCreation, useDemo, useDraft, useHost, useRead, useSettled } from "../ui/use.ts";
import { joinCommand } from "../ui/words.ts";
import { BringBack } from "./Archived.tsx";
import { CheckRow } from "./CheckRow.tsx";
import { alike, commandOf, EMPTY, isEmpty, nextId, typed, wrongChecks, type Typed } from "./projectDraft.ts";
import { aimMeant, IntentFields, wrongAim, type Intent } from "./InitiativeForm.tsx";

interface Local {
  repo: string;
  base?: string;
  checks?: Typed[];
  howToTry?: HowToTry | null;
}

export interface ProjectDraft {
  name?: string;
  folder?: string;
  takes?: boolean;
  local?: Local;
  aim?: Intent;
  context?: string;
}

type Edit = (more: { [K in keyof ProjectDraft]?: ProjectDraft[K] | undefined }) => void;
const Required = ({ children }: { children: ReactNode }) => <>{children}<span aria-hidden="true" className="ml-2 text-sm font-normal text-muted-foreground">Required</span></>;
const GRID = "grid w-full grid-cols-[minmax(0,1fr)] gap-4";

/** The project on screen, whether the owner creates it alone or starts a Lead in the same tap. */
export function useProjectForm(key: string, fresh: boolean, start: ProjectDraft, set: Edit, sent: FreshProject | undefined, locked: boolean, take: ((id: string) => void) | undefined) {
  const demo = useDemo();
  const host = useHost();
  const at = `project ${key}`;
  const tap = `${key} sent`;
  const [pending] = useDraft<{ body: Omit<NewProject, "requestId"> | Omit<CreateFolder, "requestId"> }>(tap);
  const saved = pending?.body;
  const existing = saved ? "repo" in saved : start.takes;
  const only = useCreation<Project, NewProject | CreateFolder>(existing ? "/api/projects" : "/api/new-folder", key, at);
  const retry: FreshProject | undefined = sent ?? (saved && ("repo" in saved ? { name: saved.name, folder: saved.repo, checkout: saved } : saved));
  const busy = only.change.busy || !!saved;
  const disabled = locked || busy;
  const name = retry?.name ?? start.name ?? "";
  const takes = fresh && (retry ? !!retry.checkout : !!start.takes);
  const local = start.local ?? { repo: "" };
  const repo = takes ? retry?.folder ?? local.repo.trim() : "";
  const settled = useSettled(takes ? repo : name.trim());
  const own = !!start.folder?.trim();
  const free = useRead(fresh && !takes && !own && settled && settled === name.trim() ? paths.read.newFolder(settled) : undefined);
  const folder = retry?.folder ?? (takes ? repo : own ? start.folder!.trim() : free.value?.path);
  const found = useRead(fresh && takes && !demo && settled === repo && repo.startsWith("/") ? paths.read.repository(repo) : undefined);
  const projects = useRead(fresh && takes ? paths.read.projects : undefined).value ?? [];
  const archived = useRead(fresh && takes ? paths.read.archived : undefined).value?.filter((one) => found.value && one.repo === repo) ?? [];
  const value = found.value;
  const same = projects.filter((one) => one.git === value?.git);
  const base = retry?.checkout?.base ?? local.base ?? value?.branch ?? "";
  const checks = retry?.checkout?.checks.map(typed) ?? local.checks ?? value?.checks.map(typed) ?? [];
  const wanted = checks.filter((one) => !isEmpty(one)).map(commandOf);
  const howToTry = retry?.checkout ? retry.checkout.howToTry : local.howToTry === undefined ? value?.howToTry : local.howToTry;
  const checkout = retry?.checkout ?? (value && { git: value.git, base: base.trim(), checks: wanted, ...(howToTry && { howToTry }) });
  const target = fresh && folder && (!takes || checkout) ? { name: name.trim(), folder, ...(checkout && { checkout }) } : undefined;
  const shown = useShown({
    target, suggested: !own && !takes && folder ? { name, folder } : undefined,
    git: value?.git, inside: value?.inside,
    branch: local.base === undefined ? value?.branch : undefined,
    checks: local.checks ? undefined : value?.checks,
    howToTry: local.howToTry === undefined ? value?.howToTry : undefined,
  }, {
    target: () => undefined,
    suggested: (was, now) => was && now && was.name === now.name && was.folder !== now.folder ? "the folder of the new project" : undefined,
    git: (was, now) => was && now ? `the folder belongs to the repository at ${now}` : undefined,
    inside: (was, now) => was !== undefined && now !== undefined ? "whether the repository is inside the folder" : undefined,
    branch: (was, now) => was !== undefined && now !== undefined ? "the branch the folder stands on" : undefined,
    checks: (was, now) => was && now ? "the checks that were found" : undefined,
    howToTry: (was, now) => was && now ? "how a result can be tried" : undefined,
  });
  const [confirmed, setConfirmed] = useConfirmed(shown);
  // Losing the preview breaks the chain of changes that useShown compares.
  if (confirmed && !value) setConfirmed(false);
  const [open, expand] = useState(!!(takes || start.folder || start.aim || start.context || sent));
  const details = useRef<HTMLDetailsElement>(null);
  const reveal = () => expand(true);
  const editDetails = () => {
    const field = details.current?.querySelector<HTMLElement>('[aria-invalid="true"], input:invalid') ?? details.current?.querySelector("textarea, input");
    reveal();
    if (field?.id) focusOn(field.id);
  };
  const pick = take && ((project: Project) => take(project.id));
  const changeRepo = (repo: string) => { setConfirmed(false); set({ local: { repo } }); };
  const write = (part: Partial<Local>) => set({ local: { ...local, ...part } });
  const update = (checks: Typed[]) => write({ checks });
  const { git = "", inside, branch } = value ?? {};
  const already = [...same, ...archived].some((one) => one.base === base.trim());
  const nameError = !name.trim() ? "Give the project a name."
    : [...name.trim()].length > 100 ? "Use at most 100 characters for the project name."
    : undefined;
  const detailsError = !takes ? !folder ? free.refusal?.message ?? "Off until a free folder is found."
      : !folder.startsWith("/") ? "Enter the full path of the folder, starting with “/”." : undefined
    : !value ? "Choose a local Git repository."
    : !inside && !confirmed ? "First confirm which repository this is."
    : !base.trim() ? "Enter the branch new work starts from."
    : already ? "There is a project for this branch already. Use that, or enter another branch."
    : wrongChecks(wanted);
  const off = nameError ?? detailsError;
  const aim = aimMeant(start.aim);
  const invalid = (takes || own) && detailsError || aim && wrongAim(aim);
  const repeat = useShown({ target: retry }, { target: () => undefined });
  const restore = (folder?: string) => {
    host.catchUp(key, tap);
    // An unanswered tap might have made this folder. Keep it unless another window chose anew.
    if (folder && host.wentWith(key, tap)) set({ folder });
  };
  const add = (project: FreshProject) => {
    const { name, folder, checkout } = project;
    const body = checkout ? { name, repo: folder, ...checkout } : { name, folder };
    only.send(body, {
      copies: !!checkout, say: "Project added. Nothing started.",
      refused: () => { restore(); reveal(); },
      next: ({ id }) => take ? take(id) : go(href(["projects", id])),
    });
  };
  const fields = (beside: boolean, context: ReactNode, showOnly: boolean) => (
    <section aria-label="New project" className={GRID}>
      <fieldset disabled={disabled} className={GRID}>
        <Field label={<Required>{beside ? "Name of the project" : "Name"}</Required>}>
          {(ids) => <input {...ids} aria-label={beside ? "Name of the project" : "Name"} required value={name} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />}
        </Field>
      </fieldset>
      <details ref={details} open={open} onToggle={(e) => { if (e.target === e.currentTarget) expand(e.currentTarget.open); }}>
        <Summary>More details</Summary>
        <fieldset disabled={disabled} className={GRID + " pt-3"}>
          {takes ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="new-project" tabIndex={-1} className="text-base font-semibold">Local Git repository</h2>
                <Button variant="outline" size="sm" className="touch:min-h-touch" onClick={() => { setConfirmed(false); set({ takes: undefined }); focusOn("takes-own"); }}>Back to a new folder</Button>
              </div>
              <Field label={<Required>Repository folder</Required>}>
                {(ids) => <input {...ids} required aria-invalid={!!found.refusal} value={retry?.folder ?? local.repo} placeholder="Search, or paste a path" spellCheck={false} autoComplete="off" autoCapitalize="off" className="w-full!" onChange={(e) => changeRepo(e.target.value)} />}
              </Field>
              {!value && !retry && <Folders path={repo} found={found} projects={projects} pick={pick} choose={(path) => { changeRepo(path); focusOn("folders"); }} />}
              {same.map((one) => <p key={one.id}>Added already: <Known project={one} pick={pick} className="link text-primary">{pick ? "take" : "open"} <ProjectName of={one} /></Known></p>)}
              {archived.map((one) => <div key={one.id} className="flex flex-wrap items-center gap-3"><p>You archived this as <ProjectName of={one} />.</p><BringBack project={one} quiet /></div>)}
              {value && <>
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
              <div className="grid gap-4">
                <Field label={<Required>Branch new work starts from</Required>} hint={branch === undefined ? "Orchard cannot tell which branch this folder stands on, so enter one." : <>This folder stands on <code><Inert text={branch} /></code>.</>}>
                  {(ids) => <Suggest required aria-invalid={already || !base.trim()} {...ids} called="Branches" all={value.branches} value={base} onChange={(base) => write({ base })} />}
                </Field>
              </div>
              <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-9">
                <Group id="checks" name="Checks" says={value.checks.length ? "Found in the repository. You can change all of this later." : "Orchard runs these on every saved commit. It found none here, and without one nothing backs up a result."}>
                  {checks.map((check, i) => (
                    <CheckRow key={check.id} n={i + 1} check={check} written={!value.checks.some((one) => alike([one], [commandOf(check)]))}
                      edit={(next) => update(checks.map((one) => (one.id === check.id ? { ...one, ...next } : one)))}
                      remove={() => { update(checks.filter((one) => one.id !== check.id)); focusOn("checks"); }} />
                  ))}
                  <div className="py-3">
                    <Button variant="outline" size="sm" className="touch:min-h-touch" onClick={() => {
                      const id = nextId(checks);
                      update([...checks, { ...EMPTY, id }]);
                      focusOn(`check-${id}`);
                    }}>Add a check</Button>
                  </div>
                </Group>
                {howToTry && (
                  <Group id="try" name="Trying a result">
                    <Setting id="serves" name="Program that serves the page" says={<code><Inert text={joinCommand(howToTry.command)} /></code>}
                      end={<Button variant="ghost" size="icon" aria-label="Leave it out" title="Leave it out" onClick={() => { write({ howToTry: null }); focusOn("checks"); }}><Close /></Button>} />
                  </Group>
                )}
              </div>
              </>}
            </>
          ) : (
            <div className="grid justify-items-start gap-2">
              <Field label="New folder (optional)">
                {(ids) => <input {...ids} aria-invalid={own && !!detailsError} value={start.folder ?? ""} placeholder={folder ?? "Full path"} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={(e) => set({ folder: e.target.value || undefined })} />}
              </Field>
              {!demo && <button id="takes-own" type="button" className="link touch:min-h-touch" onClick={() => { set({ takes: true }); focusOn("new-project"); }}>Use a local Git repository</button>}
            </div>
          )}
          {!context && <Field label="Context for the Lead (optional)">
            {(ids) => <textarea {...ids} rows={2} value={start.context ?? ""} onChange={(e) => set({ context: e.target.value || undefined })} />}
          </Field>}
          {!beside && <div role="group" aria-label="Initiative" className={GRID}>
            <h2 className="text-base font-semibold">Initiative (optional)</h2>
            <IntentFields intent={start.aim} set={(aim) => set({ aim })} />
          </div>}
        </fieldset>
        {context}
      </details>
      <p id="new-project-what" className="text-sm wrap-anywhere text-muted-foreground" role="status">
        {folder && (!takes || checkout) ? <>{takes ? "Local repository" : "New local repository"} <code><Inert text={folder} /></code> · <code><Inert text={checkout?.base ?? "main"} /></code></>
          : !takes && name.trim() && <Inert text={free.refusal?.message ?? "Looking for a free folder…"} />}
      </p>
      {!open && !disabled && (invalid || context && !showOnly) && (
        <button type="button" className="link justify-self-start touch:min-h-touch" onClick={editDetails}>Edit details</button>
      )}
      {only.unsure && <Unsure at={at} what="project" where="Projects" onForget={() => {
        restore(saved && "folder" in saved ? saved.folder : undefined);
        only.forget();
      }} />}
      {(saved || (showOnly && !locked && (!takes || value))) && (
        <div className="flex flex-wrap items-center gap-3">
          <Act look="go" change={only.change} shown={saved ? repeat : shown} off={saved ? undefined : off} hush={!name} onAct={({ target }) => { if (target) add(target); }}>{takes ? "Add project" : "Create project"}</Act>
          <span className="text-sm text-muted-foreground">No agent starts.</span>
        </div>
      )}
    </section>
  );
  return { fields, shown, off, busy, reveal, folder };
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
