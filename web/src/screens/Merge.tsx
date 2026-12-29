import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Artifact, Task } from "../api/types.ts";
import { impossible, possible, starts } from "../ui/kinds.ts";
import { useRead } from "../ui/use.ts";
import { AskToAct, type Question } from "./ActOn.tsx";
import { AskOneYes, mergeOf } from "./OneYes.tsx";
import { mergeHelps, parsePrData, prWrong } from "./pullRequestView.ts";

/**
 * The merge of a task's pull request, if one can be asked for from here. It is `ready` once it is what helps next.
 * `ask` asks as every change outside does: what it is, which version, and what comes of it. `once` asks for the one yes to a merge
 * that still has to wait, and `given` is the one that the owner gave. `question` has to be drawn for both.
 */
export function useMerge({ id: taskId, pullRequest: sent, stage }: Task): { ready: boolean; wrong: boolean; ask: (() => void) | undefined; once: (() => void) | undefined; given: NonNullable<Artifact["oneYes"]>["given"]; question: ReactNode } | undefined {
  const id = sent?.state === "opened" && sent.stands === "open" && stage !== "dropped" ? sent.artifactId : undefined;
  const artifact = useRead(id === undefined ? undefined : paths.read.artifact(id)).value;
  const kind = useRead(id === undefined ? undefined : paths.read.kinds).value?.attached.find((one) => one.id === artifact?.kindId);
  const [question, setQuestion] = useState<Question>();
  const [saying, say] = useState(false);
  const raw = artifact?.can.find(({ name }) => name === "merge");
  if (!artifact || !kind || !raw) return undefined;
  const action = possible(raw, artifact.fields);
  const link = artifact.links.find((one) => one.taskId === taskId);
  const may = artifact.state === "known" && kind.agreedAt !== undefined && link?.confirmed;
  const can = may && impossible(action, artifact) === undefined;
  const once = may && artifact.oneYes?.offer !== undefined && mergeOf(artifact) !== undefined;
  const given = artifact.oneYes?.given;
  // A question that is open stays, and says itself what changed.
  if (!can && !once && !given && !question && !saying) return undefined;
  return {
    wrong: prWrong(artifact, parsePrData(artifact.data)),
    ready: Boolean(can) && mergeHelps(artifact, parsePrData(artifact.data)),
    ask: can ? () => setQuestion({ action, input: starts(action, artifact.fields), from: "you" }) : undefined,
    once: once ? () => say(true) : undefined,
    given,
    question: saying ? <AskOneYes artifact={artifact} kind={kind} open close={() => say(false)} /> : <AskToAct artifact={artifact} kind={kind} question={question && { ...question, action }} close={() => setQuestion(undefined)} tell={() => {}} />,
  };
}
