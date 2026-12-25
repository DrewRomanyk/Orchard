import * as paths from "../api/paths.ts";
import type { CreateChoice, MayCreate, Project, SetMayCreate, WhoMay } from "../api/types.ts";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useRead } from "../ui/use.ts";

type Chosen = Pick<CreateChoice, "who" | "draft" | "words">;

const ME: Chosen = { who: "owner", draft: true, words: false };
const TITLES: Record<WhoMay, [string, string]> = {
  owner: ["Only you", "Whatever somebody asks for waits for your tap."],
  lead: ["The Lead, if it asks for one", "Not for what the Lead accepted itself."],
  worker: ["The worker of a task, if it asks for one", "It asks before you accept its result, and nothing leaves before you did."],
  by_itself: ["Orchard, for every task", "As soon as you accepted all of it."],
};

/** The right to open a pull request without the owner’s tap. The Host writes the whole sentence that they say yes to. */
export function MayOpen({ project }: { project: Project }) {
  const path = paths.read.mayCreate(project.id);
  const { value, refusal } = useRead(path);
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-3" role="group" aria-labelledby="may-open">
      <h3 id="may-open" tabIndex={-1} className="font-semibold">Who may open one without your tap</h3>
      {value ? <Form project={project} may={value} />
        : refusal ? <p className="note"><Inert text={refusal.message} /></p>
        : <p className="text-muted-foreground" role="status">Asking GitHub who can read it there. Nothing is sent.</p>}
    </div>
  );
}

function Form({ project, may }: { project: Project; may: MayCreate }) {
  const key = `may open ${project.id}`;
  const [draft, choose] = useDraft<Chosen>(key);
  const change = useChange();
  const { now, choices, why } = may;
  const saved: Chosen = now ? { who: now.who, draft: now.draft, words: now.words } : ME;
  const next = draft ?? saved;
  const fitting = (one: Chosen) => choices.find(({ who, draft, words }) => who === one.who && draft === one.draft && words === one.words)
    // What the owner fixed at the kind leaves only one of the two.
    ?? choices.find(({ who, words }) => who === one.who && words === one.words) ?? choices.find(({ who }) => who === one.who);
  const wanted = next.who === "owner" ? undefined : fitting(next);
  const shown = useShown({ number: may.number, says: wanted?.says }, { number: "who may open one", says: "what this allows" });
  const pick = ({ who, draft, words }: Chosen) => choose({ who, draft, words });
  const whos = (["owner", "lead", "worker", "by_itself"] as const).filter((who) => who === "owner" || choices.some((one) => one.who === who));
  const can = (part: "draft" | "words") => new Set(choices.filter((one) => one.who === next.who).map((one) => one[part])).size > 1;
  const differs = next.who !== saved.who || (wanted !== undefined && (wanted.draft !== saved.draft || wanted.words !== saved.words));
  // The right can be about something else than the page would say now. Then the same choice is a new yes.
  const again = !differs && now?.rests !== undefined && wanted !== undefined && wanted.says !== now.says;
  const save = (body: Omit<SetMayCreate, "requestId">, say: string) =>
    void change.send<MayCreate, SetMayCreate>(`${paths.project(project.id)}/may-create`, body, { say, shows: paths.read.mayCreate(project.id), sent: key, focus: "may-open", done: () => choose(undefined) });
  return (
    <>
      {now && (
        <div className="grid gap-1">
          <p><Inert text={now.says} /></p>
          <p className="text-sm text-muted-foreground">You said so <When at={now.at} />.</p>
          {now.rests && <p className="note"><b>It opens nothing now.</b> <Inert text={now.rests} /></p>}
        </div>
      )}
      {choices.length > 0 ? (
        <fieldset className="w-full">
          <legend className="sr-only">Who may open one without your tap</legend>
          <Choices>
            {whos.map((who) => <Choice key={who} group={key} title={TITLES[who][0]} checked={next.who === who} disabled={change.busy} onChoose={() => choose({ ...next, who })}>{TITLES[who][1]}</Choice>)}
          </Choices>
        </fieldset>
      ) : <p className="text-muted-foreground">{!now && "Only you. "}{why && <Inert text={why} />}</p>}
      {wanted && (can("draft") || can("words")) && (
        <div className="grid">
          {can("draft") && <Tick checked={wanted.draft} disabled={change.busy} onTick={(draft) => pick({ ...wanted, draft })}>Always as a draft</Tick>}
          {can("words") && <Tick checked={wanted.words} disabled={change.busy} onTick={(words) => pick({ ...wanted, words })}>With the title and text that the agent wrote</Tick>}
        </div>
      )}
      {wanted && (differs || again) && <p className="note" aria-label="What you allow"><Inert text={wanted.says} /></p>}
      {(differs || again) && (
        <Act change={change} shown={shown} look="go" late="Still asking GitHub…" onAct={(was) => (wanted && was.says !== undefined
          ? save({ number: was.number, who: wanted.who, draft: wanted.draft, words: wanted.words, says: was.says }, "It counts from now on")
          : save({ number: was.number }, "Only you open one now"))}>{wanted ? "Allow this" : "Only I open them"}</Act>
      )}
      {!differs && now && choices.length === 0 && <Act change={change} shown={shown} onAct={(was) => save({ number: was.number }, "Only you open one now")}>Take it back</Act>}
    </>
  );
}
