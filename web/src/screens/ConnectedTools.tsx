import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { AllowReader, LetDraft, Reader, TakeBackReader } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Fields } from "../ui/form.tsx";
import { Act, Field, Summary, Title, ToCopy, Unsure, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead, useUnsure } from "../ui/use.ts";
import { count, inShell } from "../ui/words.ts";
import { Drafts } from "./Drafts.tsx";

// A connected tool is any tool of the owner's that may read, such as a conversation in Claude Code. The Host calls
// it a reader. It is no worker and belongs to no task. That it may leave drafts is a tap of its own.

export function ConnectedToolsPage() {
  const readers = useRead(paths.read.readers);
  const projects = useRead(paths.read.projects).value;
  const [fresh, setFresh] = useState<string>();
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="Connected tools" className="font-sans text-xl font-bold tracking-normal">Connected tools</Title>
      <p>Let a tool of yours read what needs you and how every project stands, for example Claude Code or Codex. Then you can ask there what is next. It can’t approve, answer or start anything here. At first it can only read. You can then also let it leave drafts of new tasks for you.</p>
      <Connect connected={setFresh} />
      <Wait of={readers} what="connected tools">
        {(all) => (
          <section aria-labelledby="connected" className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <h2 id="connected" tabIndex={-1} className="text-lg font-semibold">May read now</h2>
            {all.length === 0 && <p className="text-muted-foreground">No tool is connected.</p>}
            {all.map((one) => <One key={one.id} reader={one} fresh={one.id === fresh} />)}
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

function Connect({ connected }: { connected: (id: string) => void }) {
  const [name = "", keep] = useDraft<string>(DRAFT);
  const change = useChange(undefined, true);
  const unsure = useUnsure(paths.readers);
  const clean = name.trim();
  const off = !clean ? "Give it a name." : [...clean].length > NAME ? `The name has ${[...clean].length} characters. At most ${NAME} are possible.` : undefined;
  return (
    <section aria-labelledby="connect" className="grid grid-cols-[minmax(0,1fr)] gap-3 border-y border-border py-4">
      <h2 id="connect" className="text-lg font-semibold">Let a connected tool read</h2>
      <Fields change={change} unsure={unsure}>
        <Field label="Name" hint="Only for you, to know it again here.">
          {(ids) => <input {...ids} value={name} autoComplete="off" placeholder="Claude Code" onChange={(e) => keep(e.target.value || undefined)} />}
        </Field>
      </Fields>
      <p><b>The names, titles, questions and summaries of every project go to the provider of that tool’s model.</b> Who that is depends on the tool. Designs, changes and logs are not among them.</p>
      <p>Its credential is in a file that only your own account on this computer can open. Whoever can open it can do the same as this tool, and so can every program that you start.</p>
      {unsure && <Unsure at={paths.readers} what="connection" where="the list below" />}
      <Act look="go" change={change} shown={useNothingShown()} off={off} onAct={() => void change.send<Reader[], AllowReader>(paths.readers, { name: clean }, {
        say: "It may read now. Your tool still needs its line.", sent: DRAFT, shows: paths.read.readers, done: (all) => connected(all.at(-1)!.id), focus: (all) => [`tool-${all.at(-1)!.id}`],
      })}>Let it read</Act>
    </section>
  );
}

function One({ reader, fresh }: { reader: Reader; fresh: boolean }) {
  const { id, name, allowedAt, lastUsedAt, cutOff } = reader;
  return (
    <article className={cardVariants({ tone: "calm" })} aria-labelledby={`tool-${id}`}>
      <h3 id={`tool-${id}`} tabIndex={-1} className="font-semibold"><Inert text={name} /></h3>
      {cutOff ? (
        <p className="note"><b>It can’t read any more.</b> Its file could not be written, or somebody changed it. Disconnect it, then connect it again.</p>
      ) : (
        <p className="text-muted-foreground">You connected it at <When at={allowedAt} />. {lastUsedAt === undefined ? "It has not read since Orchard started." : <>It read last at <When at={lastUsedAt} />.</>}</p>
      )}
      {!cutOff && (
        <details open={fresh}>
          <Summary>Its line</Summary>
          <Lines command={reader.command} />
        </details>
      )}
      {(!cutOff || reader.mayDraft) && <MayDraft key={String(reader.mayDraft)} reader={reader} />}
      <TakeBack reader={reader} />
    </article>
  );
}

/** What each tool is told once. `orchard` is only the name under which it lists what it can do. */
const LINES = [
  ["Claude Code", "claude mcp add --scope user orchard -- "],
  ["Codex", "codex mcp add orchard -- "],
  ["Another tool", ""],
] as const;

function Lines({ command }: { command: string[] }) {
  const line = inShell(command);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-2">
      <p>Orchard changes no settings of a tool. Run the line for yours once in a terminal on this computer, then start a new conversation there. Another tool that speaks MCP gets the plain command.</p>
      {LINES.map(([tool, before]) => (
        <div key={tool} className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <h4 className="font-semibold">{tool}</h4>
          <ToCopy text={before + line} what={before ? `the line for ${tool}` : "the command"} />
          {tool === "Claude Code" && <p>If it already has an <code>orchard</code> from an earlier line, take that away first: <code>claude mcp remove --scope user orchard</code></p>}
        </div>
      ))}
    </div>
  );
}

/** The second tap, on a tool that reads already. What it means stands there before the tap. */
function MayDraft({ reader: { id, name, mayDraft, choice } }: { reader: Reader }) {
  const change = useChange();
  const shown = useShown({ id, mayDraft, choice }, { id: "the tool", mayDraft: "whether it may leave drafts", choice: () => undefined });
  const set = (allow: boolean) => (was: { id: string; choice: number }) => void change.send<Reader[], LetDraft>(`${paths.reader(was.id)}/drafts`, { allow, choice: was.choice }, {
    say: allow ? `${name} may leave drafts now` : `${name} can’t leave drafts any more`, shows: paths.read.readers, focus: `tool-${id}`,
  });
  if (mayDraft) {
    return (
      <>
        <p><b>It may leave drafts of new tasks.</b> They wait under <a href={href(["needs-you"], { kind: "draft" })} className="text-primary">Needs you</a>, or below if the project is paused. At most 5 wait at once. If you end this, those that are there stay.</p>
        <Act change={change} shown={shown} onAct={set(false)}><span>No more drafts from <Inert text={name} /></span></Act>
      </>
    );
  }
  return (
    <details>
      <Summary>Let it leave drafts</Summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-2">
        <p>Then you can say in a conversation there: “Write that down as a task in Orchard.” The draft waits here for you. It starts nothing, and no worker and no Lead reads it. You read it, change it, and create the task or throw it away.</p>
        <p><b>This tool also reads what workers wrote.</b> So a worker could get it to write a task that you never asked for. That is why you always read the whole draft first.</p>
        <p>Every program that you start can use the file of this tool, and then it can leave drafts too.</p>
        <Act change={change} shown={shown} onAct={set(true)}><span>Let <Inert text={name} /> leave drafts</span></Act>
      </div>
    </details>
  );
}

function TakeBack({ reader: { id, name, drafts } }: { reader: Reader }) {
  const change = useChange();
  const shown = useShown({ id, name, drafts }, { id: "the tool", name: "its name", drafts: "how many of its drafts wait" });
  return (
    <>
    {drafts > 0 && <p>If you disconnect it, its {count(drafts, "draft")} {drafts === 1 ? "is" : "are"} thrown away too.</p>}
    <Act change={change} shown={shown} onAct={(was) => void change.send<Reader[], TakeBackReader>(`${paths.reader(was.id)}/take-back`, {}, {
      say: `${was.name} can’t read any more`, shows: paths.read.readers, focus: "connected",
    })}>
      <span>Disconnect <Inert text={name} /></span>
    </Act>
    </>
  );
}
