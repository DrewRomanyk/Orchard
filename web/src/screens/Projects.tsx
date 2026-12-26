import { type ReactNode, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { NewProject, Project, Repository } from "../api/types.ts";
import { useWork } from "../frame/Sidebar.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Field, Missing, Title, Unsure, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useConfirmed, useNothingShown, useShown } from "../ui/shown.ts";
import { type Change, useChange, useDemo, useDraft, useRead, useSettled, useUnsure } from "../ui/use.ts";
import { count, list, splitCommand } from "../ui/words.ts";
import { FeedbackArea } from "./Feedback.tsx";
import { LeadArea } from "./Lead.tsx";
import { PauseArea } from "./Pause.tsx";
import { PriorityMenu } from "./Priority.tsx";
import { CommandLine } from "./ProjectSettings.tsx";
import { WorkView } from "./WorkView.tsx";

export function ProjectsPage() {
  return (
    <div className="page">
      <div className="top">
        <Title name="Projects">Projects</Title>
        <a className="btn plain" href={href(["projects", "new"])}>New project</a>
      </div>
      <Wait of={useRead(paths.read.projects)} what="projects">
        {(projects) => projects.length === 0 ? (
          <p>A project is a git repository on this computer. Add one to write its first task.</p>
        ) : (
          <ul className="plain rows">
            {projects.map((p) => (
              <li key={p.id} className="item">
                <a className="cover" href={href(["projects", p.id])}><Inert text={p.name} /></a>
                <p className="quiet"><Inert text={p.repo} /></p>
                <p className="quiet">{count(p.openTasks, "open task")}{p.paused && <>. Paused since <When at={p.paused.at} /></>}</p>
              </li>
            ))}
          </ul>
        )}
      </Wait>
    </div>
  );
}

export function ProjectPage({ id }: { id: string }) {
  const projects = useRead(paths.read.projects);
  const work = useWork();
  return (
    <WaitPage of={projects} name="project">
      {(all) => {
        const project = all.find((p) => p.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="page">
            <div className="top">
              <Title name={project.name}><Inert text={project.name} /></Title>
              <div className="btns">
                {/* Only at its place on GitHub can somebody have opened one. */}
                {project.upstream && <a className="btn plain" href={href(["projects", id, "review"])}>Review a pull request</a>}
                <a className="btn go" href={href(["projects", id, "new"])}>New task</a>
                <PriorityMenu of="project" id={id} priority={project.priority} />
              </div>
            </div>
            <PauseArea key={id} project={project} tasks={work.tasks} />
            {project.unseenChecks && <Unseen project={id} names={project.unseenChecks} />}
            <WorkView work={work} of={{ project: id }} />
            <LeadArea project={project} />
            <section aria-labelledby="about">
              <h2 id="about">Repository</h2>
              <Facts rows={[
                ["Folder", <Inert text={project.repo} />],
                ...(isInside(project) ? [] : [["Its repository", <Inert text={project.git} />] as [string, ReactNode]]),
                ["Work starts from", <Inert text={project.base} />],
                ["Checks", project.checks.length ? (
                  <ul className="plain">
                    {project.checks.map((c) => <li key={c.name}><CommandLine check={c} /></li>)}
                  </ul>
                ) : "None. Results will have no checks to back them up."],
              ]} />
              <a className="btn plain" href={href(["projects", id, "settings"])}>Change the settings</a>
            </section>
            {/* A choice comes once the Host can let them in (issue 4). Until then this says what its runner does, as in crates/runner/README.md. */}
            <section aria-labelledby="own">
              <h2 id="own">Your own tools</h2>
              <p>Agents get Orchard’s tools and skills, not the skills and MCP servers you use in the terminal. What each still takes from you:</p>
              <Facts rows={[
                ["Claude Code", "Only settings that an organization manages. It does not load your own CLAUDE.md."],
                ["Codex", "Your own AGENTS.md."],
                ["Antigravity", "Your own rules and skills. It cannot leave out plugins, hooks, settings that allow actions, or MCP servers, not even disabled ones, so Orchard does not start it while you have any there."],
              ]} />
            </section>
            <FeedbackArea project={id} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** Before the first task, because a check that cannot pass there otherwise shows only after a worker has finished. */
const Unseen = ({ project, names }: { project: string; names: string[] }) => (
  <p>
    Orchard has not seen yet whether <Inert text={names.length > 3 ? `${names.length} checks` : list(names)} /> can pass here. Checks run in a closed
    room without the internet, so <a href={href(["projects", project, "settings"])}>try {names.length === 1 ? "it" : "them"} in the settings</a> before a worker’s result needs {names.length === 1 ? "it" : "them"}.
  </p>
);

const isInside = ({ repo, git }: Project) => git === repo || git.startsWith(`${repo}/`);

const PROJECTS = "/api/projects";

interface ProjectDraft {
  name: string;
  repo: string;
  /** Absent until the owner types one. Until then it is the branch that the folder stands on. */
  base?: string;
  checks: { name: string; line: string }[];
}

/** With a `thread`, the owner adds it to turn that into a task, and goes on there. */
export function NewProjectPage({ thread }: { thread?: string | undefined }) {
  return useDemo() ? (
    <div className="page">
      <Title name="New project">Add a project</Title>
      <p>
        This is a demo, and it works only in its own projects. To add a repository of yours, stop it and start Orchard
        without <code>--demo</code>.
      </p>
    </div>
  ) : <ProjectForm thread={thread} />;
}

function ProjectForm({ thread }: { thread: string | undefined }) {
  const [draft = { name: "", repo: "", checks: [{ name: "", line: "" }] }, set] = useDraft<ProjectDraft>("new-project");
  const [asked, setAsked] = useState(false);
  const change = useChange(undefined, true);
  const unsure = useUnsure(PROJECTS);
  const shown = useNothingShown();
  const used = draft.checks.filter((c) => c.name.trim() || c.line.trim());
  const repo = draft.repo.trim();
  const settled = useSettled(repo);
  const found = useRead(settled === repo && repo.startsWith("/") ? paths.read.repository(repo) : undefined);
  const base = draft.base ?? found.value?.branch ?? "";
  const missing =
    !draft.name.trim() ? "Give the project a name."
    : !repo ? "Enter the folder of the repository."
    : !repo.startsWith("/") ? "Enter the full path of the folder, starting with “/”."
    // Without a repository there, that is what to say first.
    : !base.trim() && (found.value || draft.base !== undefined) ? "Enter the branch new work starts from."
    : used.some((c) => !c.name.trim() || !splitCommand(c.line).length) ? "Every check needs a name and a command."
    : undefined;
  const edit = (i: number, next: Partial<ProjectDraft["checks"][number]>) =>
    set({ ...draft, checks: draft.checks.map((c, n) => (n === i ? { ...c, ...next } : c)) });
  const save = (git: string, stands: string | undefined) => {
    const wanted = (draft.base ?? stands ?? "").trim();
    // If the answer gets lost, the same is asked again, wherever the folder stands by then.
    set({ ...draft, base: wanted });
    void change.send<Project, NewProject>(PROJECTS, {
      name: draft.name.trim(),
      repo,
      git,
      base: wanted,
      checks: used.map((c) => ({ name: c.name.trim(), command: splitCommand(c.line) })),
    }, {
      say: "Project added", sent: "new-project", next: (project) => go(thread === undefined ? href(["projects", project.id]) : href(["threads", thread, "task"], { project: project.id })),
    });
  };
  return (
    <div className="page form">
      <p className="crumb">{thread === undefined ? <a href={href(["projects"])}>Projects</a> : <a href={href(["threads", thread, "task"])}>Back to your thread</a>}</p>
      <Title name="New project">Add a project</Title>
      {thread !== undefined && <p>Then you go on with your thread. The project stays, whatever becomes of that.</p>}
      <fieldset className="whole" disabled={change.busy || unsure}>
      <Field label="Name">
        {(ids) => <input {...ids} value={draft.name} onChange={(e) => set({ ...draft, name: e.target.value })} />}
      </Field>
      <Field label="Repository folder" hint="The full path of a git repository on this computer. Orchard works in its own copy.">
        {(ids) => <input {...ids} value={draft.repo} placeholder="/Users/you/code/project" spellCheck={false}
          onChange={(e) => set({ ...draft, repo: e.target.value })} />}
      </Field>
      <Field label="Branch new work starts from" hint={!found.value ? "Once the folder is found, this is the branch it stands on."
        : found.value.branch === undefined ? "Orchard cannot tell which branch this folder stands on, so enter one."
        : <>This folder stands on <code><Inert text={found.value.branch} /></code>.</>}>
        {(ids) => <input {...ids} value={base} spellCheck={false} onChange={(e) => set({ ...draft, base: e.target.value })} />}
      </Field>
      <fieldset>
        <legend>Checks</legend>
        <p className="quiet">
          Orchard runs these on every saved commit. Each one is a single program with its arguments. For shell signs
          such as && and |, write <code>sh -c '…'</code>.
        </p>
        {draft.checks.map((check, i) => {
          const words = splitCommand(check.line);
          return (
            <div className="check-row" key={i}>
              <Field label="Check name">
                {(ids) => <input {...ids} value={check.name} placeholder="tests" onChange={(e) => edit(i, { name: e.target.value })} />}
              </Field>
              <Field label="Command">
                {(ids) => <input {...ids} value={check.line} placeholder="cargo test --locked" spellCheck={false}
                  onChange={(e) => edit(i, { line: e.target.value })} />}
              </Field>
              {words.length > 1 && (
                <p className="quiet wide">Runs {words.map((w, n) => <span key={n}><code>{w || "(empty)"}</code> </span>)}</p>
              )}
            </div>
          );
        })}
        <button type="button" className="btn plain" onClick={() => set({ ...draft, checks: [...draft.checks, { name: "", line: "" }] })}>
          Add another check
        </button>
      </fieldset>
      </fieldset>
      {asked && missing && <p className="note bad" role="alert">{missing}</p>}
      {unsure && <Unsure at={PROJECTS} what="project" where="Projects" />}
      {missing
        ? <Act look="go" change={change} shown={shown} onAct={() => setAsked(true)}>Add project</Act>
        : <Connect key={repo} found={found} typed={draft.base !== undefined} change={change} onAct={save} />}
    </div>
  );
}

/** Adds the project, for exactly the repository that is on screen. */
function Connect({ found, typed, change, onAct }: { found: Loaded<Repository>; typed: boolean; change: Change; onAct: (git: string, branch: string | undefined) => void }) {
  const { git, inside, branch } = found.value ?? { git: "", inside: true };
  const shown = useShown(found.value || found.refusal ? { git, inside, branch: typed ? undefined : branch } : undefined, {
    git: (_, now) => (now ? `the folder belongs to the repository at ${now}` : "the folder has no repository"),
    inside: "whether the repository is inside the folder",
    branch: (was, now) => (was !== undefined && now !== undefined ? "the branch the folder stands on" : undefined),
  });
  const [confirmed, setConfirmed] = useConfirmed(shown);
  const { value } = found;
  const off = !value ? "Off until the folder has a repository."
    : !value.inside && !confirmed ? "First confirm which repository this is."
    : undefined;
  return (
    <>
      {!value && found.refusal && <p className="note bad" role="alert"><Inert text={found.refusal.message} /></p>}
      {value && !value.inside && (
        <div className="review" role="group" aria-label="Another repository">
          <p><b>This folder belongs to a repository somewhere else:</b> <code><Inert text={value.git} /></code></p>
          <p>
            Orchard would read the branches there and add accepted work there. That is right for a second folder made
            with <code>git worktree</code>. If you got this folder from someone else, do not connect it.
          </p>
          <label className="tick">
            <input type="checkbox" checked={confirmed} disabled={shown.changed.length > 0} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>Connect the repository at <Inert text={value.git} /></span>
          </label>
        </div>
      )}
      <Act look="go" change={change} shown={shown} off={off} onAct={(was) => onAct(was.git, was.branch)}>Add project</Act>
    </>
  );
}
