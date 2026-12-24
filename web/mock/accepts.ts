import type { AcceptSetting, Account, Project, SetAccepts, Workflow, WhoAccepts } from "../src/api/types.ts";

/** The Host's rule in `lead.rs` for why no result ever reaches the Lead by itself. */
export function onlyByTap({ lead }: Project, accounts: Account[]): WhoAccepts["onlyByTap"] {
  const account = lead && accounts.find((one) => one.id === lead.accountId);
  if (!account) return undefined;
  if (account.plugin !== undefined) return "plugin";
  if (account.starts === "ask" && !account.byUse) return "plan";
  if (account.budget === "spent") return "spent";
  if (account.budget === "not_set") return "no_budget";
  if (account.starts === "ask") return "account_asks";
  return lead.startsItself ? undefined : "lead_asks";
}

const isLead = ({ who }: AcceptSetting["phases"][number]) => who === "lead_when_sure";

/** What the Host would refuse, or the settings with the new one. Its words and most of its rules are in `accepts.rs`. */
export function setAccepts(settings: AcceptSetting[], flow: Workflow, project: Project, body: SetAccepts, at: string): AcceptSetting[] | string {
  const earlier = settings.find((one) => one.workflow === flow.id);
  if (body.fingerprint !== flow.fingerprint) return "The pack of this workflow has changed.";
  if (body.phases.map((one) => one.phase).join("\n") !== flow.phases.map((one) => one.name).join("\n")) return "These are not the phases of this workflow, so nothing was changed.";
  const forLead = body.phases.some(isLead);
  if (body.was?.number !== earlier?.number || body.was?.ended !== (earlier && earlier.endedAt !== undefined) || forLead && body.leadAccountId !== project.lead?.accountId) return "This has changed since the page showed it.";
  let reviewed = false;
  for (const [i, { who, needs }] of body.phases.entries()) {
    const { readOnly, review } = flow.phases[i]!;
    reviewed = readOnly && (reviewed || review === true);
    if (who === "owner" && needs.length || needs.includes("independent_review") && !(reviewed && needs.includes("checks_passed"))) return "This cannot be a condition.";
  }
  const number = Math.max(0, ...settings.map((one) => one.number)) + 1;
  return [...settings.filter((one) => one !== earlier), {
    number, workflow: flow.id, phases: body.phases, at, since: "same", changes: [], ...(forLead && { leadAccountId: body.leadAccountId! }),
  }];
}
