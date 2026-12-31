import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { onClaudePlan } from "./facts.ts";

/** The Host says how a run is billed. Consent to work on a Claude plan names it explicitly (003). */
export function billing(account: Account) {
  switch (account.billed) {
    case "plan": return onClaudePlan(account) ? "Claude plan" : undefined;
    case "by_use": return "Paid by use";
    case "nobody": return "Costs nothing";
    case "unknown": return "Billing unknown";
  }
}

export function PaidBy({ account, className, short = false }: { account: Account; className?: string; short?: boolean }) {
  const label = billing(account);
  if (!label || (short && account.billed === "nobody")) return null;
  return <span className={className}>{short && account.billed === "by_use" ? "paid by use" : label}</span>;
}

export const hasBill = ({ billed, pays }: Account) => pays !== "" && billed === "by_use";

export const Bill = ({ account }: { account: Account }) => hasBill(account) && <p><Inert text={account.pays} /></p>;

export const ExtraAccess = ({ account }: { account: Account }) =>
  account.extraAccess && <span className="block text-sm"><Inert text={account.extraAccess} /></span>;

/** At the end of a sentence that already names the account. */
export function Paid({ account }: { account: Account }) {
  switch (account.billed) {
    case "plan": return onClaudePlan(account) ? ", on your Claude plan" : null;
    case "by_use": return ", paid by use";
    case "nobody": return ", which costs nothing";
    case "unknown": return ", billing unknown";
  }
}
