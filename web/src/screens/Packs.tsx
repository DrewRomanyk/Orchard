import { useId, type ReactNode } from "react";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Bundle, BundlePart, Bundles, Pack, Refused, Skill, Workflow } from "../api/types.ts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../components/collapsible.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { keyOf } from "../ui/optional.ts";
import { Quote, Wait } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, packFrom, suggestionWords } from "../ui/words.ts";
import { KIND } from "./Optional.tsx";

/** What is unfolded stands in the address, so that Back and a bookmark find it again. */
export function PacksSection({ params }: { params: URLSearchParams }) {
  const all = together({ packs: useRead(paths.read.packs), bundles: useRead(paths.read.bundles) });
  const open = new Set(params.get("open")?.split(" "));
  const fold: Fold = {
    isOpen: (id) => open.has(id),
    set: (id, isOpen) => {
      const next = [...open].filter((one) => one !== id).concat(isOpen ? id : []).join(" ");
      go(href(["packs"], { open: next || undefined }), { replace: true });
    },
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
      <p className="text-muted-foreground">Workflows and skills are read from disk. A skill is a text for agents. You accept each phase unless you let the Lead do it.</p>
      <Wait of={all} what="workflows">
        {({ packs, bundles }) => (
          <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border">
            {bundles.refused.length > 0 && <LeftOut refused={bundles.refused} />}
            <Attached bundles={bundles.attached} />
            {packs.map((pack) => <PackPart key={pack.folder} pack={pack} bundles={bundles} fold={fold} />)}
          </div>
        )}
      </Wait>
    </div>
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
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 py-4">
      <h2 id={id} className={HEAD}>{name}</h2>
      {children}
    </section>
  );
}

const Folder = ({ path }: { path: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={path} /></span>;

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

const partWord: Record<BundlePart["part"], string> = { extension: "Extension", kind: "Kind", connector: "Connector", runner: "Runner" };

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

function PackPart({ pack, bundles, fold }: { pack: Pack; bundles: Bundles; fold: Fold }) {
  const bundle = pack.from === "bundle" ? bundles.attached.find((one) => one.packs.includes(pack.name)) : undefined;
  // A name has only small letters, digits and "-", so it cannot pass for more words of Orchard's.
  const words = bundle ? `Words of the bundle ${bundle.name}` : `Words of the pack ${pack.name}`;
  const all = <>
    <p><Inert text={pack.description} /></p>
    {pack.workflows.length > 0 && (
      <Rows name={count(pack.workflows.length, "workflow")}>
        {pack.workflows.map((flow) => (
          <Row key={flow.id} id={flow.id} fold={fold} name={flow.name} about={flow.description}>
            <Phases flow={flow} />
          </Row>
        ))}
      </Rows>
    )}
    {pack.skills.length > 0 && (
      <Rows name={count(pack.skills.length, "skill")}>
        {pack.skills.map((skill) => <SkillRow key={skill.name} skill={skill} pack={pack.name} fold={fold} />)}
      </Rows>
    )}
  </>;
  return (
    <Part name={<><Inert text={pack.name} /> <Version of={pack.version} /></>}>
      <p className={QUIET}>{packFrom[pack.from]}{bundle && <> <Inert text={bundle.name} /></>}{pack.from === "folder" && <>: <Folder path={pack.folder} /></>}</p>
      {pack.from === "orchard" ? all : <Said by={words}>{all}</Said>}
    </Part>
  );
}

function Rows({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <h3 className="font-sans text-sm font-semibold text-muted-foreground">{name}</h3>
      <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">{children}</ul>
    </div>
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

function Phases({ flow }: { flow: Workflow }) {
  return (<>
    {flow.optional && (
      <div className="mb-3 text-sm">
        <p className="text-muted-foreground">Off until you switch it on for a task:</p>
        <ul className="list-disc pl-5">
          {flow.optional.map((one) => <li key={keyOf(one)}><b className="font-semibold"><Inert text={one.name} /></b> <span className="text-muted-foreground">{KIND[one.part]}</span> <Quote text={one.worth} /></li>)}
        </ul>
      </div>
    )}
    <ol className="grid list-decimal gap-2.5 pl-5">
      {flow.phases.map((phase, i) => (
        <li key={i}>
          <p><b className="font-semibold"><Inert text={phase.name} /></b>{phase.optional && <span className={QUIET}> optional{phase.readOnly && ","}</span>}{phase.readOnly && <span className={QUIET}> {phase.review ? "independent review, changes no files" : "reads only, changes no files"}</span>}</p>
          <p><Inert text={phase.purpose} /></p>
          <p className={QUIET}>Done when: <Inert text={phase.proof} /></p>
          {phase.skills.length > 0 && <p className={QUIET}>Skills: <Inert text={phase.skills.join(", ")} /></p>}
          {phase.accept && <p className={QUIET}>Suggests: {suggestionWords(phase.accept)}</p>}
        </li>
      ))}
    </ol>
  </>);
}

function SkillRow({ skill, pack, fold }: { skill: Skill; pack: string; fold: Fold }) {
  return (
    <Row id={`${pack}/skills/${skill.name}`} fold={fold} name={skill.name} about={skill.description}>
      <SkillText pack={pack} name={skill.name} />
    </Row>
  );
}

/** The whole file as it is, not as a document, because this is where one checks what an agent is told. Read once it is open. */
function SkillText({ pack, name }: { pack: string; name: string }) {
  return <Wait of={useRead(paths.read.skill(pack, name))} what="the skill">{({ text }) => <pre className="exact"><Inert text={text} /></pre>}</Wait>;
}
