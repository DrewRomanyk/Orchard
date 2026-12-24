import * as paths from "../api/paths.ts";
import type { Project, SetUpstream, UpstreamAt } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Quote, When } from "../ui/parts.tsx";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, type Change } from "../ui/use.ts";

interface Draft { address: string; branch: string }

/** What people paste is the address of the page, and what they type is mostly `owner/name`. */
export function repositoryOf(typed: string): Pick<UpstreamAt, "host" | "repository"> | undefined {
  const parts = typed.trim().replace(/^https:\/\//, "").replace(/\/$/, "").replace(/\.git$/, "").split("/");
  const [host, owner, name] = parts.length === 2 ? ["github.com", ...parts] : parts;
  return parts.length <= 3 && host && owner && name ? { host, repository: `${owner}/${name}` } : undefined;
}

function useSet(project: Project, change: Change) {
  const host = useHost();
  return (body: Omit<SetUpstream, "requestId">, say: string, sent?: string) =>
    void change.send<Project, SetUpstream>(paths.project(project.id) + "/upstream", body, {
      say, focus: "upstream", ...(sent && { sent }),
      done: (answer) => host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p))),
    });
}

/** Where the project's work goes outside of this computer. Reading it sends nothing. A pull request is the owner’s tap at a task. */
export function UpstreamPart({ project, className }: { project: Project; className: string }) {
  return (
    <section aria-labelledby="upstream" className={className}>
      <h2 id="upstream" tabIndex={-1} className="text-lg font-semibold">On GitHub</h2>
      {project.upstream ? <Connected project={project} at={project.upstream} /> : <Connect project={project} />}
    </section>
  );
}

function Connected({ project, at }: { project: Project; at: NonNullable<Project["upstream"]> }) {
  const change = useChange();
  const set = useSet(project, change);
  const { host, repository, branch } = at;
  const shown = useShown({ host, repository, branch }, { host: "the host", repository: "the repository", branch: "the branch" });
  return (
    <>
      <p>
        Orchard reads the branch <code><Inert text={branch} /></code> of <code><Inert text={`${host}/${repository}`} /></code>.
        {" "}New work starts from it when it is newer than <code><Inert text={project.base} /></code> in your folder.
      </p>
      {at.problem && !at.problemSince ? <p><Inert text={at.problem} /></p>
        : at.problem ? <p>It cannot be read since <When at={at.problemSince!} />: <Quote text={at.problem} /> Orchard keeps trying. Until then it goes by what it read last.</p>
        : <p className="text-muted-foreground">{at.readAt ? <>Last read <When at={at.readAt} />.</> : "It is being read."}</p>}
      <Act change={change} shown={shown} onAct={(was) => set({ was }, "Orchard does not read it any more")}>Stop reading it</Act>
    </>
  );
}

function Connect({ project }: { project: Project }) {
  const key = `upstream ${project.id}`;
  const [draft, write] = useDraft<Draft>(key);
  const now = draft ?? { address: "", branch: project.base };
  const change = useChange();
  const set = useSet(project, change);
  const shown = useNothingShown();
  const repository = repositoryOf(now.address);
  const branch = now.branch.trim();
  const off = !now.address.trim() ? "Enter the repository."
    : !repository ? "Write it as owner/name, or paste its address."
    : !branch ? "Enter the branch that your work is merged into."
    : undefined;
  return (
    <>
      <p className="text-muted-foreground">
        Orchard looks only at your folder now. If you merge on GitHub, it notices that after your next <code>git pull</code>.
        Name the repository, and it notices by itself. It reads this one branch with the sign-in of GitHub’s
        program <code>gh</code>, and leaves your folder as it is. It sends work there only when you open a pull request at a task.
      </p>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Field label="Repository on GitHub">
          {(ids) => <input {...ids} value={now.address} placeholder="owner/name" spellCheck={false} autoComplete="off" onChange={(e) => write({ ...now, address: e.target.value })} />}
        </Field>
        <Field label="Branch you merge into">
          {(ids) => <input {...ids} value={now.branch} spellCheck={false} autoComplete="off" onChange={(e) => write({ ...now, branch: e.target.value })} />}
        </Field>
      </div>
      <Act change={change} shown={shown} off={off} late="Still reading it…" onAct={() =>
        set({ upstream: { ...repository!, branch } }, "Orchard reads it from now on", key)}>Read this branch</Act>
    </>
  );
}
