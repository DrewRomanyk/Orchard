import { useEffect } from "react";
import { NEW_INITIATIVE } from "../api/kept.ts";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { useWish } from "../talk/Composer.tsx";
import { arrive, staysThere } from "../ui/focus.ts";
import { Missing, WaitPage } from "../ui/parts.tsx";
import { go, href, initiativeAt, NEW } from "../ui/route.ts";
import { focusOn, useDraft, useRead } from "../ui/use.ts";
import { leadPanel } from "./about.ts";
import { PromptPage } from "./Ask.tsx";
import { ProjectChoice } from "./Choices.tsx";
import { BesideIt, kept, meant, sentAim, tooLong, trimmed, wrongAim, type Intent } from "./InitiativeForm.tsx";
import { ToTheLead, useBegunIn, WISH, type Where } from "./ToLead.tsx";

// A new initiative is one wish too. The same tap makes it and gives the owner's words to the Lead, which proposes its tasks.
// See docs/decisions/003-dispatch.md.

const PROJECT = "initiative-project";
/** Words that are all "yes, do it" name nothing. The owner sees it and can change it. */
const UNNAMED = "New initiative";

/** Without a `projectId` it is for a new project. */
export function NewInitiativePage({ projectId }: { projectId?: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === projectId);
        return projectId !== undefined && !project ? <Missing title="This project does not exist" />
          : <PromptPage name="New initiative"><Ask where={project ? { project } : NEW} projects={projects} /></PromptPage>;
      }}
    </WaitPage>
  );
}

/** What the owner writes here stays when they pick another project, and until it is sent. */
function Ask({ where, projects }: { where: Exclude<Where, undefined>; projects: Project[] }) {
  const key = NEW_INITIATIVE;
  const [intent = {}, keep] = useDraft<Intent>(key);
  const set = (part: Parameters<typeof kept>[0]) => keep(kept({ ...intent, ...part }));
  const project = where === NEW ? undefined : where.project;
  const here = project?.id ?? NEW;
  const wish = useWish(key, { text: intent.goal ?? "", set: (goal) => set({ goal }) });
  // What was sent went to one project. Until its end is known there is no other one.
  const under = useBegunIn(key) ?? projects.find((one) => one.id === wish.open?.project && one.lead)?.id;
  const elsewhere = under !== undefined && under !== here && (under === NEW || projects.some(({ id }) => id === under));
  const goTo = (to: string) => go(initiativeAt(to), { replace: true });
  useEffect(() => { if (elsewhere) goTo(under!); }, [elsewhere, under]);
  useEffect(() => { if (!staysThere()) arrive(document.getElementById(WISH)); }, [here === NEW]);
  const pick = (to: string) => { goTo(to); focusOn(to === NEW ? WISH : PROJECT); };
  const guessed = meant(intent);
  const aim = { ...guessed, name: guessed.name || (intent.name === undefined && wish.text.trim() ? UNNAMED : guessed.name) };
  const wanted = trimmed(aim);
  return (
    <>
      <ToTheLead where={where} label="What do you want to reach?" without="Write what you want to reach first." written={wish.to(project?.id ?? "")} take={pick}
        begins={{ aim: sentAim(wanted), off: tooLong(wanted) ?? wrongAim(wanted) }}
        next={(to, made) => go(href(made === undefined ? ["projects", to] : ["initiatives", made], { panel: leadPanel(to) }))}
        tools={<ProjectChoice id={PROJECT} projects={projects} value={where === NEW ? NEW : project} disabled={under !== undefined} onChange={pick} onNew={() => pick(NEW)} className="min-h-8.5 px-2 text-sm font-semibold touch:min-h-touch" />} />
      <section aria-label="Initiative" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border pt-3">
        <p className="text-muted-foreground">An initiative joins several tasks to one goal. The Lead proposes them, and none is there before you accept it.</p>
        <fieldset disabled={under !== undefined} className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <BesideIt aim={aim} set={set} begins={intent} label="Name of the initiative" />
        </fieldset>
      </section>
    </>
  );
}
