import * as paths from "../api/paths.ts";
import { Inert } from "../text/Text.tsx";
import { More, Title, Wait } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";

export function PacksPage() {
  return (
    <div className="page">
      <Title name="Packs">Packs</Title>
      <p className="lede">A pack brings workflows for new tasks and skills that workers read. You can look at them here. They change on disk, not on this page.</p>
      <Wait of={useRead(paths.read.packs)} what="packs">
        {(packs) => packs.length === 0 ? <p>No packs are installed.</p> : (
          <ul className="plain rows">
            {packs.map((pack) => (
              <li key={pack.name}>
                <h2><Inert text={pack.name} /> <span className="quiet"><Inert text={pack.version} /></span></h2>
                <p><Inert text={pack.description} /></p>
                <h3>Workflows</h3>
                {pack.workflows.map((flow) => (
                  <More key={flow.id} title={<><Inert text={flow.name} /> <span className="quiet">version <Inert text={flow.version} />, {count(flow.phases.length, "phase")}</span></>}>{() => <>
                    <p><Inert text={flow.description} /></p>
                    <ol className="steps">
                      {flow.phases.map((phase, i) => (
                        <li key={i}>
                          <b><Inert text={phase.name} /></b> <Inert text={phase.purpose} />
                          <span className="quiet">
                            {" "}Done when: <Inert text={phase.proof} />
                            {phase.readOnly ? " Reads only, changes no files." : ""}
                            {phase.skills.length ? <> Skills: <Inert text={phase.skills.join(", ")} /></> : null}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </>}</More>
                ))}
                <h3>Skills</h3>
                <More title={count(pack.skills.length, "skill")}>{() => (
                  <dl className="terms">
                    {pack.skills.map((skill) => (
                      <div key={skill.name}><dt><Inert text={skill.name} /></dt><dd><Inert text={skill.description} /></dd></div>
                    ))}
                  </dl>
                )}</More>
              </li>
            ))}
          </ul>
        )}
      </Wait>
    </div>
  );
}
