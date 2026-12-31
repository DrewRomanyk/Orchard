import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Task } from "../api/types.ts";
import { impossible, possible, starts } from "../ui/kinds.ts";
import { useRead } from "../ui/use.ts";
import { AskToAct, type Question } from "./ActOn.tsx";
import { mergeHelps, parsePrData, prWrong } from "./pullRequestView.ts";

/**
 * The merge of a task's pull request, if one can be asked for from here. It is `ready` once it is what helps next.
 * `ask` asks as every change outside does: what it is, which version, and what comes of it. `question` has to be drawn for that.
 */
export function useMerge({ id: taskId, pullRequest: sent, stage }: Task): { ready: boolean; wrong: boolean; ask: () => void; question: ReactNode } | undefined {
  const id = sent?.state === "opened" && sent.stands === "open" && stage !== "dropped" ? sent.artifactId : undefined;
  const artifact = useRead(id === undefined ? undefined : paths.read.artifact(id)).value;
  const kind = useRead(id === undefined ? undefined : paths.read.kinds).value?.attached.find((one) => one.id === artifact?.kindId);
  const [question, setQuestion] = useState<Question>();
  const raw = artifact?.can.find(({ name }) => name === "merge");
  if (!artifact || !kind || !raw) return undefined;
  const action = possible(raw, artifact.fields);
  const link = artifact.links.find((one) => one.taskId === taskId);
  const can = artifact.state === "known" && kind.agreedAt !== undefined && link?.confirmed && impossible(action, artifact) === undefined;
  // A question that is open stays, and says itself what changed.
  if (!can && !question) return undefined;
  const data = parsePrData(artifact.data, artifact.dataLinks);
  return {
    wrong: prWrong(artifact, data),
    ready: mergeHelps(artifact, data),
    ask: () => setQuestion({ action, input: starts(action, artifact.fields), from: "you" }),
    question: <AskToAct artifact={artifact} kind={kind} question={question && { ...question, action }} close={() => setQuestion(undefined)} tell={() => {}} />,
  };
}
