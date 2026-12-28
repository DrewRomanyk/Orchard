import type * as T from "../src/api/types.ts";

/** What the owner chose for the limits, by the Host's rules in `crates/core/src/limit.rs`. */
export class Limits {
  /** The newest choice of each account. */
  chosen = new Map<T.Id, Omit<T.LimitChoice, "backups" | "locked">>();
  #number = 0;

  choice(account: T.Account, all: T.Account[]): T.LimitChoice {
    const locked = mayChoose(account);
    const now = this.chosen.get(account.id) ?? { number: 0, holds: false };
    return {
      ...now, ...(locked !== undefined && { locked }),
      backups: locked !== undefined ? [] : all.filter(({ id }) => id !== account.id).map((one) => {
        const whyNot = notABackup(account, one);
        return { accountId: one.id, taps: isClaudePlan(one), ...(whyNot !== undefined && { whyNot }) };
      }),
    };
  }

  /** Whatever changed about an account takes back what rests on it. */
  ends(id: T.Id, ended: string): void {
    for (const [of, one] of this.chosen) if (one.holds && (of === id || one.accountId === id)) this.chosen.set(of, { ...one, holds: false, ended });
  }

  set(account: T.Account, all: T.Account[], { number, holds, then }: T.SetAtLimit, at: string): "outdated" | "blocked" | undefined {
    const now = this.choice(account, all);
    if (now.number !== number || now.holds !== holds) return "outdated";
    if (!then) {
      const { ended: _, ...before } = this.chosen.get(account.id) ?? { number: 0, holds: false };
      this.chosen.set(account.id, { ...before, holds: false });
      return undefined;
    }
    const onto = all.find(({ id }) => id === then.accountId);
    if (onto?.signedIn !== then.theirs || account.signedIn !== then.signedIn) return "outdated";
    if (now.locked !== undefined || (then.step === "backup" ? now.backups.find(({ accountId }) => accountId === then.accountId)?.whyNot !== undefined : then.accountId !== account.id)) return "blocked";
    this.chosen.set(account.id, { number: this.#number += 1, holds: true, step: then.step, accountId: then.accountId, ...(then.asks && { asks: then.asks }), at });
    return undefined;
  }
}

const isClaudePlan = ({ kind, byUse, plugin }: T.Account) => kind === "claude" && byUse === undefined && plugin === undefined;
const UNKNOWN = "A plugin starts its agents, so Orchard cannot tell which company is behind it.";
const mayGoOn = ({ budget, starts }: T.Account) =>
  (budget === "not_set" || budget === "spent" ? "You did not decide yet what it may spend." : starts === "ask" ? "It asks you first before anything starts by itself." : undefined);
const mayChoose = (account: T.Account) => (account.plugin !== undefined ? UNKNOWN
  : isClaudePlan(account) ? "That is fixed, because work on a Claude plan never starts by itself. Anthropic’s terms allow that only in its own tools or with an API key." : mayGoOn(account));
const notABackup = (from: T.Account, to: T.Account) => (to.plugin !== undefined ? UNKNOWN
  : to.byUse === undefined && to.kind === from.kind ? "It is a plan of the same company. A second plan may not be used to get around the limit of the first."
  : isClaudePlan(to) ? undefined : mayGoOn(to));
