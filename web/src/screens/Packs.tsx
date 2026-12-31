import { useEffect, useId, type ReactNode } from "react";
import { cn } from "cn";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Bundle, BundlePart, Bundles, Optional, Pack, Refused, Skill, Workflow, WorkflowUse } from "../api/types.ts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/collapsible.tsx";
import { ArrowRight, ChevronRight } from "../components/icons.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { firstSentence, flowPath } from "../ui/flow.ts";
import { Quote, Wait } from "../ui/parts.tsx";
import { phasesOfFlow } from "../ui/phases.ts";
import { go, href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { withCopies } from "./workflowDraft.ts";
import { count, packFrom, quoted } from "../ui/words.ts";

/** The list of the workflows, each with a page of its own. What is unfolded stands in the address, so that Back and a bookmark find it again. */
export function PacksSection({ params }: { params: URLSearchParams }) {
  const all = together({ copies: useRead(paths.read.workflowCopies), packs: useRead(paths.read.packs), bundles: useRead(paths.read.bundles) });
  const { value: uses } = useRead(paths.read.workflowUses);
  const open = params.get("open")?.split(" ").filter(Boolean) ?? [];
  const fold: Fold = {
    isOpen: (id) => open.some((one) => one === id || one.startsWith(`${id}/`)),
    set: (id, isOpen) => {
      // Closing the last skill leaves its pack open.
      const pack = /^.+\/skills(?=\/)/.exec(id)?.[0];
      const next = new Set([...open.filter((one) => one !== id && !one.startsWith(`${id}/`)), ...(isOpen ? [id] : []), ...(pack ? [pack] : [])]);
      go(href(["packs"], { open: [...next].join(" ") || undefined }), { replace: true });
    },
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
      <p className="text-muted-foreground">You accept each step unless you let the Lead do it.</p>
      <Wait of={all} what="workflows">
        {({ packs, bundles, copies }) => (open.length === 1 && packs.some((pack) => wasOpen(pack, open[0]!)) ? <ToFlow id={open[0]!} /> : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
            {bundles.refused.length > 0 && <LeftOut refused={bundles.refused} />}
            {copies.filter((c) => c.blocked).map((copy) => <a key={copy.scope} href={href(flowPath(copy.flow.id), { scope: copy.scope })}><Inert text={copy.flow.name} /> · <Inert text={copy.scope} /> · Version {copy.revision} · <Inert text={copy.blocked!} /></a>)}
            {packs.some(({ workflows }) => workflows.length > 0) ? withCopies(packs, copies).filter(({ from }) => from === "orchard").map((pack) => <Flows key={pack.folder} pack={pack} uses={uses} />) : <p>There is no workflow.</p>}
            {packs.filter(({ from, workflows }) => from !== "orchard" && workflows.length > 0).map((pack) => (
              <Said key={pack.folder} by={wordsOf(pack, bundles)!}><Flows pack={pack} uses={uses} /></Said>
            ))}
            <Part name="Packs">
              <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">{packs.map((pack) => <PackRow key={pack.folder} pack={pack} bundles={bundles} fold={fold} />)}</ul>
            </Part>
            <Attached bundles={bundles.attached} />
          </div>
        ))}
      </Wait>
    </div>
  );
}

/** Before each had a page, a workflow was unfolded here under its ID. The skills of a pack still are, and a workflow can have that name too. */
const wasOpen = ({ name, workflows }: Pack, id: string) => id !== `${name}/skills` && workflows.some((flow) => flow.id === id);

function ToFlow({ id }: { id: string }) {
  useEffect(() => go(href(flowPath(id)), { replace: true }), [id]);
  return null;
}

function Flows({ pack, uses }: { pack: Pack; uses: WorkflowUse[] | undefined }) {
  if (pack.workflows.length === 0) return null;
  return (
    <ul aria-label={`Workflows of ${pack.name}`} className="list-none divide-y divide-border overflow-hidden pl-0! rounded-lg border border-border bg-background">
      {pack.workflows.map((flow) => <FlowRow key={flow.id} flow={flow} uses={uses} />)}
    </ul>
  );
}

function FlowRow({ flow, uses }: { flow: Workflow; uses: WorkflowUse[] | undefined }) {
  const tasks = uses?.find(({ workflow }) => workflow === flow.id)?.tasks ?? 0;
  return (
    <li>
      <a href={href(flowPath(flow.id))} className="flex min-h-touch items-center gap-3 px-4 py-3 text-foreground no-underline hover:bg-hover">
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
          <span className="font-semibold"><Inert text={flow.name} /></span>
          <span className={QUIET}><Inert text={firstSentence(flow.description)} /></span>
          <Drawing flow={flow} />
          {/* Nobody knows how many before the Host said so. */}
          {uses && <span className="text-xs text-muted-foreground">{tasks === 0 ? "No open task" : count(tasks, "open task")}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </a>
    </li>
  );
}

/** The phases in a row, with a dot for each step. What is optional has a dashed edge. */
function Drawing({ flow }: { flow: Workflow }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1 gap-y-1.5 py-0.5 text-xs">
      {phasesOfFlow(flow).map(({ word, off, steps }, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className={cn("flex min-w-0 items-center gap-1.5 rounded-sm border px-1.5 py-0.5", off ? "border-dashed border-input" : "border-border bg-muted")}>
            <span className="min-w-0"><Inert text={word} /></span>
            <span aria-hidden="true" className="flex shrink-0 gap-0.75">
              {steps.map(({ step, off }) => <span key={step.name} className={cn("size-1.5 rounded-full border border-muted-foreground", !off && "bg-muted-foreground")} />)}
            </span>
            <span className="sr-only">{off && ", optional"}, {count(steps.length, "step")}</span>
          </span>
        </span>
      ))}
    </span>
  );
}

interface Fold {
  isOpen: (id: string) => boolean;
  set: (id: string, isOpen: boolean) => void;
}

const HEAD = "font-sans text-lg font-semibold tracking-normal";
const QUIET = "text-sm text-muted-foreground";

function Part({ name, children }: { name: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <h2 id={id} className={HEAD}>{name}</h2>
      {children}
    </section>
  );
}

export const Folder = ({ path }: { path: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={path} /></span>;

function LeftOut({ refused }: { refused: Refused[] }) {
  return (
    <Part name="Left out">
      <p className={QUIET}>Nothing in these folders counts. Orchard reads them again each time, so after a repair you only load this page again.</p>
      <ul className="grid list-none gap-2">
        {refused.map((one) => (
          <li key={`${one.what} ${one.folder}`} className="grid gap-1 rounded-md bg-destructive-soft px-3 py-2.5">
            <p className="font-semibold text-destructive">{one.what === "bundle" ? "Bundle" : "Pack"} <Folder path={one.folder} /></p>
            <p><Inert text={one.why} /></p>
          </li>
        ))}
      </ul>
    </Part>
  );
}

const partWord: Record<BundlePart["part"], string> = { extension: "Extension", kind: "Kind", connector: "Connector" };

function Attached({ bundles }: { bundles: Bundle[] }) {
  return (
    <Part name="Bundles">
      {bundles.length === 0 ? <>
        <p>A bundle is a private folder with your own packs, which Orchard uses beside its own. None is attached. Attach one when you start Orchard:</p>
        <p><code>orchard serve --bundle &lt;folder&gt;</code></p>
      </> : bundles.map((bundle) => (
        <article key={bundle.folder} className="grid gap-1.5">
          <h3 className="font-sans text-base font-semibold"><Inert text={bundle.name} /> <Version of={bundle.version} /></h3>
          <p><Quote text={bundle.description} /></p>
          <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
            <Fact name="Folder"><Folder path={bundle.folder} /></Fact>
            <Fact name="Packs">{bundle.packs.length ? <Inert text={bundle.packs.join(", ")} /> : "None"}</Fact>
            {bundle.later.length > 0 && (
              <Fact name="Not used">
                <p>Orchard reads these parts and does nothing with them. None of them runs.</p>
                <ul className="mt-1 grid list-none gap-1">
                  {bundle.later.map((part) => (
                    <li key={`${part.part} ${part.name}`}>
                      {partWord[part.part]} <b className="font-semibold"><Inert text={part.name} /></b>: <Quote text={part.description} />
                    </li>
                  ))}
                </ul>
              </Fact>
            )}
          </dl>
        </article>
      ))}
    </Part>
  );
}

const Version = ({ of }: { of: string }) => <span className={QUIET}><Inert text={of} /></span>;

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div className="contents"><dt className="text-muted-foreground max-sm:-mb-1.5">{name}</dt><dd>{children}</dd></div>;
}

/** Whose words a pack is made of, for the frame around them. Orchard's own need none. */
export function wordsOf(pack: Pack, bundles: Bundles): string | undefined {
  if (pack.from === "orchard") return undefined;
  const bundle = bundleOf(pack, bundles);
  // A name has only small letters, digits and "-", so it cannot pass for more words of Orchard's.
  return bundle ? `Words of the bundle ${bundle.name}` : `Words of the pack ${pack.name}`;
}

const bundleOf = ({ from, name }: Pack, { attached }: Bundles) => (from === "bundle" ? attached.find(({ packs }) => packs.includes(name)) : undefined);

/** Where a pack is from. */
export function Source({ pack, bundles }: { pack: Pack; bundles: Bundles }) {
  const bundle = bundleOf(pack, bundles);
  return <>{packFrom[pack.from]}{bundle && <> <Inert text={bundle.name} /></>}{pack.from === "folder" && <>: <Folder path={pack.folder} /></>}</>;
}

function PackRow({ pack, bundles, fold }: { pack: Pack; bundles: Bundles; fold: Fold }) {
  const words = wordsOf(pack, bundles);
  const all = <>
    <p><Inert text={pack.description} /></p>
    {pack.skills.length > 0 && (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <h3 className="font-sans text-sm font-semibold text-muted-foreground">{count(pack.skills.length, "skill")}</h3>
        <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
          {pack.skills.map((skill) => <SkillRow key={skill.name} skill={skill} pack={pack.name} fold={fold} />)}
        </ul>
      </div>
    )}
  </>;
  return (
    <li>
      <Collapsible open={fold.isOpen(`${pack.name}/skills`)} onOpenChange={(open) => fold.set(`${pack.name}/skills`, open)}>
        <CollapsibleTrigger className="text-left"><span><Inert text={pack.name} /> <Version of={pack.version} /></span></CollapsibleTrigger>
        <p className={`${QUIET} pl-5.5`}><Source {...{ pack, bundles }} /></p>
        <CollapsibleContent>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 pt-2 pb-1 sm:pl-5.5">{words === undefined ? all : <Said by={words}>{all}</Said>}</div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

function Row({ id, name, about, fold, children }: { id: string; name: string; about: string; fold: Fold; children: ReactNode }) {
  return (
    <li>
      <Collapsible open={fold.isOpen(id)} onOpenChange={(open) => fold.set(id, open)}>
        <CollapsibleTrigger className="text-left"><Inert text={name} /></CollapsibleTrigger>
        <p className="pl-5.5 text-muted-foreground"><Inert text={about} /></p>
        <CollapsibleContent><div className="pt-2 pb-1 sm:pl-5.5">{children}</div></CollapsibleContent>
      </Collapsible>
    </li>
  );
}

export const Off = ({ of }: { of: Optional }) => <p className={QUIET}>Off until you switch it on for a task. <Inert text={quoted(of.worth)} /></p>;

function SkillRow({ skill, pack, fold }: { skill: Skill; pack: string; fold: Fold }) {
  return (
    <Row id={`${pack}/skills/${skill.name}`} fold={fold} name={skill.name} about={skill.description}>
      <SkillText pack={pack} name={skill.name} />
    </Row>
  );
}

/** The whole file as it is, not as a document, because this is where one checks what an agent is told. Read once it is open. */
export function SkillText({ pack, name }: { pack: string; name: string }) {
  return <Wait of={useRead(paths.read.skill(pack, name))} what="the skill">{({ text }) => <pre className="exact"><Inert text={text} /></pre>}</Wait>;
}
