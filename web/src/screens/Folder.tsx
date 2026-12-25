import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, FolderRead, ReadAt, Repository, StartThread } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Input } from "../components/input.tsx";
import { Inert } from "../text/Text.tsx";
import { More } from "../ui/parts.tsx";
import { focusOn, useRead, useSettled } from "../ui/use.ts";
import { short } from "../ui/words.ts";

// One folder of the owner's that the agents of a thread read. See docs/decisions/017-threads.md.

/** What the page showed of it. Until Orchard found a repository there, only the path. */
export type FolderShown = { path: string } & Partial<Repository>;

/** How to name a change of it. The owner knows what they type themselves. */
export function folderChanged(was: FolderShown | undefined, now: FolderShown | undefined): string | undefined {
  if (was?.path !== now?.path || was?.git === undefined) return undefined;
  if (now?.git === undefined) return "that the folder has no repository";
  return was.git !== now.git || was.inside !== now.inside ? `that the folder belongs to the repository at ${now.git}`
    : was.branch !== now.branch ? "the branch that the folder stands on"
    : was.commit !== now.commit ? `the last commit of the folder${now.commit === undefined ? "" : `, which is ${short(now.commit)} now`}`
    : undefined;
}

/** What the owner typed, and what Orchard found there. */
export function useFolder(typed: string) {
  const path = typed.trim();
  const settled = useSettled(path);
  const found = useRead(settled === path && path.startsWith("/") ? paths.read.repository(path) : undefined);
  const shown: FolderShown | undefined = path ? { path, ...found.value } : undefined;
  return { path, found, shown };
}

/** What stands beside the button that starts an agent, for whoever does not see the page. */
export const FOLDER_SAYS = "folder-says";

/** The first copy of a large repository takes a while, and nothing has started before it is there. */
export const COPYING = { sending: "Orchard is copying the folder…", late: "Orchard is copying the folder. The first time, that can take minutes." };

/** Why no agent can read it yet. */
export function notFound({ path, found }: ReturnType<typeof useFolder>, confirmed: boolean): string | undefined {
  return !path ? undefined
    : !path.startsWith("/") ? "Enter the full path of the folder, starting with “/”."
    : !found.value ? found.refusal ? "Off until the folder has a repository, or none is given." : "Orchard looks at the folder first."
    : found.value.branch === undefined ? "The folder stands on no branch, so Orchard cannot tell its last commit."
    : found.value.commit === undefined ? "Orchard cannot tell the last commit of the folder."
    : !found.value.inside && !confirmed ? "First confirm which repository this is."
    : undefined;
}

/** `told` is what was sent, until its answer is here. If that got lost, which is `unsure`, the same goes out again, whatever the folder has by now. */
export function FolderField({ typed, told, unsure, account, folder: { found }, onType, confirmed, mayConfirm, onConfirm }: {
  typed: string; told: Pick<StartThread, "folder" | "commit"> | undefined; account: Account | undefined; folder: ReturnType<typeof useFolder>; onType: (typed: string) => void;
  unsure: boolean; confirmed: boolean; mayConfirm: boolean; onConfirm: (yes: boolean) => void;
}) {
  const [open, setOpen] = useState(Boolean(typed));
  if (!open) return <Button variant="outline" size="sm" onClick={() => { setOpen(true); focusOn("folder"); }}>Give it a folder to read</Button>;
  const { value, refusal } = found;
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <label htmlFor="folder" className="font-semibold">A folder to read</label>
      <Input id="folder" value={typed} placeholder="/Users/you/code/project" spellCheck={false} autoCapitalize="off" autoComplete="off"
        aria-describedby="about-folder" onChange={(event) => onType(event.target.value)} />
      <p id="about-folder" className="text-sm text-muted-foreground">
        The full path of a folder with Git on this computer. The agent gets a copy of its last commit and cannot change the folder. Leave it empty, and the agent gets no files.
      </p>
      <div role="status" id={FOLDER_SAYS} className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {told ? told.commit !== undefined && <Sent folder={told.folder!} commit={told.commit} now={unsure ? value : undefined} again={unsure} account={account} /> : value ? <Gets of={value} account={account} />
          : refusal && <p className="wrap-anywhere"><Inert text={refusal.message} /></p>}
      </div>
      {value && !value.inside && !told && (
        <div role="group" aria-label="Another repository" className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <p className="wrap-anywhere">This folder belongs to a repository somewhere else: <code><Inert text={value.git} /></code>. That is right for a second folder made with <code>git worktree</code>. If you got this folder from someone else, do not let an agent read it.</p>
          <Tick checked={confirmed} disabled={!mayConfirm} onTick={onConfirm}><span className="wrap-anywhere">Read the repository at <Inert text={value.git} /></span></Tick>
        </div>
      )}
      {!value && refusal?.error === "not_found" && (
        <More title="It is a folder without Git">{() => (
          <>
            <p>Files change while an agent reads them, and only a commit stands still. So the talk can say what the agent read.</p>
            <p>Is there anything in the folder that nobody should read, such as passwords? First write the names of those files into a file named <code>.gitignore</code>. The commands below take everything else.</p>
            <p>These commands, run in the folder, make a repository of it:</p>
            <pre className="overflow-x-auto rounded-md border border-border bg-muted px-3 py-2"><code>{"git init\ngit add .\ngit commit -m \"First version\""}</code></pre>
          </>
        )}</More>
      )}
    </div>
  );
}

function Gets({ of: { branch, commit }, account }: { of: Repository; account: Account | undefined }) {
  return branch === undefined ? <p>The folder stands on no branch. Check one out there first.</p>
    : commit === undefined ? <p>The branch <code><Inert text={branch} /></code> has no commit that Orchard can find. Make one there first.</p>
    : <p>The agent gets <Commit at={{ branch, commit }} />, the last one there. Changes without a commit are missing. <Goes account={account} /></p>;
}

function Sent({ folder, commit, now, again, account }: { folder: string; commit: string; now: Repository | undefined; again: boolean; account: Account | undefined }) {
  const newer = now?.commit !== commit && now?.commit !== undefined && now.branch !== undefined && { branch: now.branch, commit: now.commit };
  return (
    <>
      <p>{again ? "The same goes out again" : "Sent"}: the agent gets commit <code>{short(commit)}</code> of <code className="wrap-anywhere"><Inert text={folder} /></code>. <Goes account={account} /></p>
      {newer && <p>The folder has <Commit at={newer} /> by now. That is not sent with this tap.</p>}
    </>
  );
}

/** Who gets to see the files. A copy on this computer sounds as if they stayed here. */
export function Goes({ account }: { account: Account | undefined }) {
  return <>Everything in that commit goes to the company behind {account ? <Inert text={account.name} /> : "the account that you choose"}.</>;
}

/** What the newest run in a thread has or had of it. */
export function Reads({ reads: { folder, at } }: { reads: FolderRead }) {
  return (
    <p className="text-muted-foreground">
      It reads <code className="wrap-anywhere"><Inert text={folder} /></code>. The last run got <Commit at={at} />, without what had no commit. Each new run gets the last commit that is there by then.
    </p>
  );
}

export function Commit({ at: { branch, commit } }: { at: ReadAt }) {
  return <>commit <code>{short(commit)}</code> on <code className="wrap-anywhere"><Inert text={branch} /></code></>;
}
