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
import { Act, Field, Summary, Unsure, useCopy, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead, useUnsure } from "../ui/use.ts";
import { count, inShell } from "../ui/words.ts";
import { Drafts } from "./Drafts.tsx";

// A connected tool is any tool of the owner's that may read, such as a conversation in Claude Code. The Host calls
// it a reader. It is no worker and belongs to no task. That it may leave drafts is a tap of its own.

type ToolKind = "claude" | "codex" | "other";

const TOOL_LABELS: Record<ToolKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  other: "Other",
};

const TOOL_PREFIX: Record<ToolKind, string> = {
  claude: "claude mcp add --scope user orchard -- ",
  codex: "codex mcp add orchard -- ",
  other: "",
};

const PRESET_NAME: Record<ToolKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  other: "",
};

function isPreset(name: string): boolean {
  const clean = name.trim();
  return clean === "" || clean === PRESET_NAME.claude || clean === PRESET_NAME.codex;
}

function guessKind(name: string): ToolKind {
  if (/claude/i.test(name)) return "claude";
  if (/codex/i.test(name)) return "codex";
  return "other";
}

export function ConnectedToolsSection() {
  const readers = useRead(paths.read.readers);
  const projects = useRead(paths.read.projects).value;
  const [fresh, setFresh] = useState<{ id: string; kind: ToolKind }>();
  const [knownKinds, setKnownKinds] = useState<Record<string, ToolKind>>({});

  const onConnected = (id: string, kind: ToolKind) => {
    setFresh({ id, kind });
    setKnownKinds((was) => ({ ...was, [id]: kind }));
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
      <Connect connected={onConnected} />
      <Wait of={readers} what="connected tools">
        {(all) => (
          <section aria-labelledby="connected" className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2 id="connected" tabIndex={-1} className="text-base font-semibold text-foreground">Connected</h2>
            {all.length === 0 && <p className="text-sm text-muted-foreground">No tools connected.</p>}
            {all.map((one) => (
              <One
                key={one.id}
                reader={one}
                fresh={one.id === fresh?.id}
                initialKind={knownKinds[one.id] ?? guessKind(one.name)}
              />
            ))}
          </section>
        )}
      </Wait>
      <Drafts projects={projects} />
    </div>
  );
}

const DRAFT = "connected-tool";

interface ToolDraft {
  kind: ToolKind;
  name: string;
}

const DEFAULT_DRAFT: ToolDraft = { kind: "claude", name: PRESET_NAME.claude };

/** As the Host counts it. */
const NAME = 100;

function Connect({ connected }: { connected: (id: string, kind: ToolKind) => void }) {
  const [saved, keep] = useDraft<ToolDraft>(DRAFT);
  const draft = saved ?? DEFAULT_DRAFT;
  const change = useChange(undefined, true);
  const unsure = useUnsure(paths.readers);
  const clean = draft.name.trim();
  const off = !clean ? "Give it a name." : [...clean].length > NAME ? `The name has ${[...clean].length} characters. At most ${NAME} are possible.` : undefined;

  const update = (next: ToolDraft) => {
    keep(next.kind === DEFAULT_DRAFT.kind && next.name === DEFAULT_DRAFT.name ? undefined : next);
  };

  const pickKind = (kind: ToolKind) => {
    update({ kind, name: isPreset(draft.name) ? PRESET_NAME[kind] : draft.name });
  };

  return (
    <section aria-labelledby="connect" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-border bg-background p-4 sm:p-5">
      <h2 id="connect" className="text-base font-semibold text-foreground">Connect a tool</h2>
      <div className="grid gap-4">
        <Segmented aria-label="Tool" className="w-fit" options={TOOL_LABELS} value={draft.kind} onValueChange={pickKind} />
        <Fields change={change} unsure={unsure} className="gap-3">
          <Field label="Name">
            {(ids) => (
              <Input
                {...ids}
                value={draft.name}
                autoComplete="off"
                placeholder={draft.kind === "other" ? "My tool" : PRESET_NAME[draft.kind]}
                className="sm:min-h-9 sm:max-w-sm sm:py-1.5 touch:min-h-touch"
                onChange={(e) => update({ ...draft, name: e.target.value })}
              />
            )}
          </Field>
        </Fields>
      </div>
      <p className="text-sm text-muted-foreground">
        Shares names, titles, questions and summaries from every project with your model provider.
      </p>
      {unsure && <Unsure at={paths.readers} what="connection" where="the list below" />}
      <Act
        look="go"
        change={change}
        shown={useNothingShown()}
        off={off}
        onAct={() => {
          const kind = draft.kind;
          void change.send<Reader[], AllowReader>(paths.readers, { name: clean }, {
            say: `${clean} may read now.`,
            sent: DRAFT,
            shows: paths.read.readers,
            done: (all) => connected(all.at(-1)!.id, kind),
            focus: (all) => [`tool-${all.at(-1)!.id}`],
          });
        }}
      >
        Allow reading
      </Act>
    </section>
  );
}

function One({ reader, fresh, initialKind }: { reader: Reader; fresh: boolean; initialKind: ToolKind }) {
  const { id, name, allowedAt, lastUsedAt, cutOff, drafts } = reader;
  const [override, setOverride] = useState<ToolKind>();
  const kind = override ?? initialKind;
  const [confirming, setConfirming] = useState(false);
  const confirmBox = useRef<HTMLDivElement>(null);

  const takeBackChange = useChange();
  const takeBackShown = useShown(
    { id, name, drafts },
    { id: "the tool", name: "its name", drafts: "how many of its drafts wait" },
  );

  useEffect(() => {
    if (confirming) confirmBox.current?.focus({ preventScroll: true });
  }, [confirming]);

  const commandText = TOOL_PREFIX[kind] + inShell(reader.command);

  return (
    <article
      className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border bg-background p-4"
      aria-labelledby={`tool-${id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-0.5">
          <h3 id={`tool-${id}`} tabIndex={-1} className="font-semibold text-foreground">
            <Inert text={name} />
          </h3>
          {cutOff ? (
            <p className="text-sm text-destructive">
              Can’t read any more. Disconnect and connect again.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {lastUsedAt === undefined
                ? <>Not used yet · connected <When at={allowedAt} /></>
                : <>Last used <When at={lastUsedAt} /></>}
            </p>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={`More actions for ${plain(name)}`} title="More actions" />}
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
              Disconnect
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!cutOff && (
        fresh ? (
          <CommandBox kind={kind} onKind={setOverride} text={commandText} />
        ) : (
          <details>
            <Summary className="text-sm font-medium text-muted-foreground">Setup command</Summary>
            <div className="pt-2">
              <CommandBox kind={kind} onKind={setOverride} text={commandText} />
            </div>
          </details>
        )
      )}

      {confirming && (
        <div
          ref={confirmBox}
          tabIndex={-1}
          className="grid gap-2.5 rounded-md border border-border bg-muted p-3"
        >
          <p className="text-sm text-foreground">
            {drafts > 0
              ? <>Disconnecting <Inert text={name} /> also throws away its {count(drafts, "waiting draft")}.</>
              : <>Disconnect <Inert text={name} />? It will no longer be able to read Orchard.</>}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Act
              look="stop"
              change={takeBackChange}
              shown={takeBackShown}
              onAct={(was) => void takeBackChange.send<Reader[], TakeBackReader>(`${paths.reader(was.id)}/take-back`, {}, {
                say: `${was.name} disconnected.`,
                shows: paths.read.readers,
                focus: "connected",
              })}
            >
              <span>Disconnect <Inert text={name} /></span>
            </Act>
            <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {(!cutOff || reader.mayDraft) && <MayDraft key={String(reader.mayDraft)} reader={reader} />}
    </article>
  );
}

function CommandBox({ kind, onKind, text }: { kind: ToolKind; onKind: (next: ToolKind) => void; text: string }) {
  const box = useRef<HTMLElement>(null);
  const [said, copy] = useCopy(() => { if (box.current) getSelection()?.selectAllChildren(box.current); });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-md border border-border bg-hover p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Run once in a terminal, then start a new conversation.</p>
        <Segmented aria-label="Command format" className="w-fit" options={TOOL_LABELS} value={kind} onValueChange={onKind} />
      </div>
      <div className="rounded-md border border-border bg-background px-3 py-2">
        <code ref={box} className="block bg-transparent p-0 font-mono text-xs leading-relaxed break-all text-foreground"><Inert text={text} /></code>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void copy(text)}>Copy command</Button>
        <span className="text-xs text-muted-foreground" role="status">{said}</span>
      </div>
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
          Can leave task drafts under <a href={href(["needs-you"], { kind: "draft" })} className="text-primary">Needs you</a>.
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
          Drafts wait for your review before creating a task. Because this tool reads worker output, always review drafts first.
        </p>
        <Act change={change} shown={shown} onAct={set(true)}>
          <span>Allow <Inert text={name} /> to leave drafts</span>
        </Act>
      </div>
    </details>
  );
}
