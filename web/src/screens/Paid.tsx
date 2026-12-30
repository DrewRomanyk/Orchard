import type { ReactNode } from "react";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Facts } from "../ui/parts.tsx";

// Which account an agent runs on, and who pays for that. The Host says it (`billed`), and nothing missing stands for a plan.

const PLANS: Record<Account["kind"], string> = { codex: "ChatGPT plan", claude: "Claude plan", antigravity: "Google plan", stand_in: "plan" };

/** The few words beside a model that say whose money it is. Its button names the account, see `Agent` in `talk`. The rest stands under Agents and plans. */
export function PaidBy({ account: { billed, kind } }: { account: Pick<Account, "billed" | "kind"> }) {
  switch (billed) {
    case "plan": return PLANS[kind];
    case "by_use": return "Paid by use";
    case "nobody": return "Costs nothing";
    case "unknown": return "Payer unknown";
  }
}

/** Whether one word is not enough before a yes: someone gets a bill. */
export const hasBill = ({ billed, pays }: Account) => pays !== "" && billed === "by_use";

/** Who pays in the Host's words, and what the account can reach. */
export const payRow = ({ billed, pays }: Account): [string, ReactNode] => [billed !== "unknown" ? "Who pays" : "Would pay", <Inert text={pays} />];
export const reachRow = ({ reach }: Account): [string, ReactNode] => ["Can reach", <Inert text={reach} />];
export const Bill = ({ account }: { account: Account }) => <Facts rows={[payRow(account), reachRow(account)]} />;

/** The same as `PaidBy` at the end of a sentence about an agent. */
export function Paid({ account: { billed, kind } }: { account: Pick<Account, "billed" | "kind"> }) {
  switch (billed) {
    case "plan": return `, on your ${PLANS[kind]}`;
    case "by_use": return ", paid by use";
    case "nobody": return ", which costs nothing";
    case "unknown": return ", and nobody knows who pays";
  }
}
