import type { Account } from "../api/types.ts";

// Which account an agent runs on, and who pays for that. The Host says it (`billed`), and nothing missing stands for a plan.

const PLANS: Record<Account["kind"], string> = { codex: "ChatGPT plan", claude: "Claude plan", antigravity: "Google plan", stand_in: "plan" };

/** The few words beside a model that say whose money it is. Its button names the account, see `Agent` in `talk`. The rest stands under Agents and plans. */
export function PaidBy({ account: { billed, kind, plugin } }: { account: Pick<Account, "billed" | "kind" | "plugin"> }) {
  switch (billed) {
    case "plan": return plugin === undefined ? PLANS[kind] : `${PLANS[kind]}, as its plugin says`;
    case "by_use": return "Paid by use";
    case "nobody": return "Costs nothing";
    case "unknown": return "Payer unknown";
  }
}

/** The same at the end of a sentence about an agent. */
export function Paid({ account: { billed, kind, plugin } }: { account: Pick<Account, "billed" | "kind" | "plugin"> }) {
  switch (billed) {
    case "plan": return `, on your ${PLANS[kind]}${plugin === undefined ? "" : ", as its plugin says"}`;
    case "by_use": return ", paid by use";
    case "nobody": return ", which costs nothing";
    case "unknown": return ", and nobody knows who pays";
  }
}
