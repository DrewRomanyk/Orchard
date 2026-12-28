import type * as T from "../src/api/types.ts";

/** What the owner chose for the limits, by the Host's rules in `crates/core/src/limit.rs`. */
export class Limits {
  /** The newest choice of each account. */
  chosen = new Map<T.Id, Omit<T.LimitChoice, "backups" | "locked">>();
  /** How much the owner keeps of the limit of each account, in percent. */
  kept = new Map<T.Id, number | undefined>();
  #number = 0;

  rest(account: T.Account): T.KeepsRest {
    const locked = noRest(account);
    const percent = this.kept.get(account.id);
    return locked !== undefined ? { locked } : percent === undefined ? {} : { percent };
  }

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
const noRest = (account: T.Account) => (account.plugin !== undefined ? "Its plugin does not tell Orchard what is left."
  : account.byUse !== undefined ? "It is paid by use, so it has no plan of which something could be left."
  : isClaudePlan(account) ? "Its tool does not tell Orchard what is left. On a Claude plan only what you approved beforehand starts by itself." : undefined);
const UNKNOWN = "A plugin starts its agents, so Orchard cannot tell which company is behind it.";
const WAITS = "Waits until the reset, then asks you.";
const NEVER_SAYS_WHEN = "Asks you at once. That is fixed for Codex paid by use, because it never says for certain when a limit resets.";
const cannotGoOn = ({ budget, starts }: T.Account, noBudget: string, asksFirst: string) => (budget === "not_set" || budget === "spent" ? noBudget : starts === "ask" ? asksFirst : undefined);
const mayChoose = (account: T.Account) => (account.plugin !== undefined ? `${WAITS} That is fixed for an account of a plugin, because Orchard cannot tell which company is behind it.`
  : isClaudePlan(account) ? `${WAITS} That is fixed for a Claude plan. Anthropic's terms let another program go on by itself only with an API key.`
  : account.kind === "codex" && account.byUse !== undefined ? NEVER_SAYS_WHEN
  : cannotGoOn(account, `${WAITS} You can change this once you allow it without a limit.`, `${WAITS} You can change this once it may start work by itself.`));
const notABackup = (from: T.Account, to: T.Account) => (to.plugin !== undefined ? UNKNOWN
  : to.byUse === undefined && to.kind === from.kind ? "It is a plan of the same company. A second plan may not be used to get around the limit of the first."
  : isClaudePlan(to) ? undefined : cannotGoOn(to, "Allow it without a limit first.", "Let it start work by itself first."));
