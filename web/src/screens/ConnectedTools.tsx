import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { AllowReader, LetDraft, Reader, TakeBackReader } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { MoreHorizontal } from "../components/icons.tsx";
import { Input } from "../components/input.tsx";
import { Segmented } from "../components/segmented.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Fields } from "../ui/form.tsx";
import { Act, Create, Field, Summary, ToCopy, Unsure, Wait, When } from "../ui/parts.tsx";
import { NEEDS_YOU } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead, useUnsure } from "../ui/use.ts";
import { count, inShell } from "../ui/words.ts";
import { Drafts } from "./Drafts.tsx";

// A connected tool is any tool of the owner's that may read, such as a conversation in Claude Code. The Host calls
// it a reader. It is no worker and belongs to no task. That it may leave drafts is a tap of its own.

type ToolKind = "claude" | "codex" | "other";

const TOOLS: Record<ToolKind, string> = { claude: "Claude Code", codex: "Codex", other: "Other" };

/** What each tool is told once. `orchard` is only the name under which it lists what it can do. */
const PREFIX: Record<ToolKind, string> = { claude: "claude mcp add --scope user orchard -- ", codex: "codex mcp add orchard -- ", other: "" };

const FIRST = { kind: "claude" as ToolKind, name: TOOLS.claude };

const nameOf = (kind: ToolKind) => (kind === "other" ? "" : TOOLS[kind]);

/** The Host does not keep which tool it is. */
const guess = (name: string): ToolKind => (/claude/i.test(name) ? "claude" : /codex/i.test(name) ? "codex" : "other");

export function ConnectedToolsSection() {
  const readers = useRead(paths.read.readers);
  const projects = useRead(paths.read.projects).value;
  // Those connected since this page opened.
  const [fresh, setFresh] = useState<Record<string, ToolKind>>({});
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
      <Connect connected={(id, kind) => setFresh((was) => ({ ...was, [id]: kind }))} />
      <Wait of={readers} what="connected tools">
        {(all) => (
          <section aria-labelledby="connected" className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2 id="connected" tabIndex={-1} className="text-base font-semibold text-foreground">Connected</h2>
            {all.length === 0 && <p className="text-sm text-muted-foreground">No tools connected.</p>}
            {all.map((one) => <One key={one.id} reader={one} fresh={fresh[one.id]} />)}
          </section>
        )}
      </Wait>
      <Drafts projects={projects} />
    </div>
  );
}

const DRAFT = "connected-tool";

/** As the Host counts it. */
const NAME = 100;

function Connect({ connected }: { connected: (id: string, kind: ToolKind) => void }) {
  const [draft = FIRST, set] = useDraft<typeof FIRST>(DRAFT);
  // What stood there at first is nothing that could be lost.
  const keep = (next: typeof FIRST) => set(next.kind === FIRST.kind && next.name === FIRST.name ? undefined : next);
  const change = useChange(undefined, true);
  const unsure = useUnsure(paths.readers);
  const clean = draft.name.trim();
  const off = !clean ? "Give it a name." : [...clean].length > NAME ? `The name has ${[...clean].length} characters. At most ${NAME} are possible.` : undefined;

  // A name of the owner's own stays when they choose another tool.
  const pick = (kind: ToolKind) => keep({ kind, name: !clean || clean === nameOf(draft.kind) ? nameOf(kind) : draft.name });

  return (
    <section aria-labelledby="connect" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-border bg-background p-4 sm:p-5">
      <h2 id="connect" className="text-base font-semibold text-foreground">Connect a tool</h2>
      <Fields change={change} unsure={unsure} className="gap-4">
        <Segmented aria-label="Tool" className="w-fit" options={TOOLS} value={draft.kind} onValueChange={pick} />
        <Field label="Name">
          {(ids) => <Input {...ids} value={draft.name} autoComplete="off" placeholder="My tool" className="sm:max-w-sm" onChange={(e) => keep({ ...draft, name: e.target.value })} />}
        </Field>
      </Fields>
      <p className="text-sm text-muted-foreground">
        Shares names, titles, questions and summaries from every project with your model provider.
      </p>
      {unsure && <Unsure at={paths.readers} what="connection" where="the list below" />}
      <Create<object, AllowReader>
        at={paths.readers}
        change={change}
        shown={useNothingShown()}
        off={off}
        make={() => ({ name: clean })}
        send={(body) => {
          const kind = draft.kind;
          void change.send<Reader[], AllowReader>(paths.readers, body, {
            say: `${body.name} may read now.`,
            sent: DRAFT,
            shows: paths.read.readers,
            done: (all) => connected(all.at(-1)!.id, kind),
            focus: (all) => [`tool-${all.at(-1)!.id}`],
          });
        }}
      >
        Allow reading
      </Create>
    </section>
  );
}

function One({ reader, fresh }: { reader: Reader; fresh: ToolKind | undefined }) {
  const { id, name, allowedAt, lastUsedAt, cutOff } = reader;
  const [leaving, leave] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-background p-4" aria-labelledby={`tool-${id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-0.5">
          <h3 id={`tool-${id}`} tabIndex={-1} className="font-semibold"><Inert text={name} /></h3>
          {cutOff ? <p className="text-sm text-destructive">Can’t read any more. Disconnect and connect again.</p> : (
            <p className="text-sm text-muted-foreground">{lastUsedAt === undefined ? <>Not used since Orchard started · connected <When at={allowedAt} /></> : <>Last used <When at={lastUsedAt} /></>}</p>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger ref={menu} render={<Button variant="ghost" size="icon" aria-label={`More actions for ${plain(name)}`} title="More actions" />}><MoreHorizontal /></DropdownMenuTrigger>
          {/* The question took the focus itself. Base UI would give it to the first button in there. */}
          <DropdownMenuContent align="end" finalFocus={() => !document.getElementById(`leave-${id}`)}>
            <DropdownMenuItem variant="destructive" onClick={() => leave(true)}>Disconnect</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {leaving && <TakeBack reader={reader} cancel={() => { leave(false); menu.current?.focus(); }} />}
      {!cutOff && (
        <details open={fresh !== undefined}>
          <Summary className="text-sm font-medium text-muted-foreground">Setup command</Summary>
          <Command command={reader.command} first={fresh ?? guess(name)} />
        </details>
      )}
      {(!cutOff || reader.mayDraft) && <MayDraft key={String(reader.mayDraft)} reader={reader} />}
    </article>
  );
}

/** Begins to read when it opens, so only what changes after that has to be read again. */
function TakeBack({ reader: { id, name, drafts }, cancel }: { reader: Reader; cancel: () => void }) {
  const change = useChange();
  const shown = useShown({ id, name, drafts }, { id: "the tool", name: "its name", drafts: "how many of its drafts wait" });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div ref={box} id={`leave-${id}`} role="group" aria-labelledby={`leaves-${id}`} tabIndex={-1} className="grid gap-2.5 rounded-md border border-border bg-muted p-3">
      <p id={`leaves-${id}`} className="text-sm">Disconnect <Inert text={name} />?{drafts > 0 && ` Its ${count(drafts, "waiting draft")} will be thrown away.`}</p>
      <div className="flex flex-wrap items-end justify-end gap-2">
        <Button variant="outline" onClick={cancel}>Cancel</Button>
        <Act look="stop" change={change} shown={shown} onAct={(was) => void change.send<Reader[], TakeBackReader>(`${paths.reader(was.id)}/take-back`, {}, {
          say: `${was.name} disconnected.`, shows: paths.read.readers, focus: "connected",
        })}>
          <span>Disconnect <Inert text={name} /></span>
        </Act>
      </div>
    </div>
  );
}

function Command({ command, first }: { command: string[]; first: ToolKind }) {
  const [kind, pick] = useState(first);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 pt-2">
      <Segmented aria-label="Command format" className="w-fit" options={TOOLS} value={kind} onValueChange={pick} />
      <p className="text-sm text-muted-foreground">Run once in a terminal, then start a new conversation.{kind === "claude" && <> If it says that <code>orchard</code> already exists, run <code>claude mcp remove --scope user orchard</code> first.</>}</p>
      <ToCopy text={PREFIX[kind] + inShell(command)} what="command" />
    </div>
  );
}

/** The second tap, on a tool that reads already. What it means stands there before the tap. */
function MayDraft({ reader: { id, name, mayDraft, choice } }: { reader: Reader }) {
  const change = useChange();
  const shown = useShown({ id, mayDraft, choice }, { id: "the tool", mayDraft: "whether it may leave drafts", choice: () => undefined });
  const set = (allow: boolean) => (was: { id: string; choice: number }) => void change.send<Reader[], LetDraft>(`${paths.reader(was.id)}/drafts`, { allow, choice: was.choice }, {
    say: allow ? `${name} may leave drafts now.` : `${name} can’t leave drafts any more.`,
    shows: paths.read.readers,
    focus: `tool-${id}`,
  });

  if (mayDraft) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="text-sm text-muted-foreground">
          Can leave task drafts on <a href={NEEDS_YOU} className="text-primary">Home</a>.
        </p>
        <Act change={change} shown={shown} onAct={set(false)}>
          <span>Stop drafts<span className="sr-only"> from <Inert text={name} /></span></span>
        </Act>
      </div>
    );
  }

  return (
    <details className="border-t border-border pt-2">
      <Summary className="text-sm font-medium text-muted-foreground">Allow task drafts</Summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-2">
        <p className="text-sm text-muted-foreground">
          They wait for you and start nothing. This tool reads what workers wrote, so a worker’s words can end up in a draft. Read all of it before you give it to a Lead.
        </p>
        <Act change={change} shown={shown} onAct={set(true)}>
          <span>Allow <Inert text={name} /> to leave drafts</span>
        </Act>
      </div>
    </details>
  );
}
