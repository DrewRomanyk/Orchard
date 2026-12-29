# 024 · One yes of the owner makes ready and merges

**Decided by the owner** ([many changes](../proposals/many-changes.md#the-way-of-one-change)): a yes also merges, without a second tap. It is a yes to exactly one commit. Whatever is another one by then needs another yes. How it is built stands below.

## The yes

- **It is a row in `draft_yeses`, and nothing else says yes.** The yes that ends a draft and this one are the same row ([014](014-publishing.md)). It has the commit, the action that merges with its input, what the owner read, who Orchard acts as, and what was on screen of the fields that it is bound to.
- **Only a tap of the owner gives one.** No rule, no Lead and no worker can. Home leads to the page and merges nothing, because the question there says what happens.
- **The page says it before the tap:** that a draft is made ready now, what Orchard waits for and how each of it stands, what the merge does, that nobody can undo it, and what ends the yes.
- It is offered only while there is something to wait for. If nothing is left, “Merge” does it at once, as before. That one can also go past a check that did not pass, if the owner names it. A yes for later cannot, because nobody knows yet what they would go past.

## Better, worse, or unknown

The time between the yes and the merge is the difference to a tap that merges at once. So the kind says for each field what a change means ([contract](../../contracts/artifact/README.md#a-merge)):

| What happens | What becomes of the yes |
|---|---|
| **It gets better:** a check ends well, somebody approves, a conversation is closed | That is what it waits for |
| **It gets worse or is another one:** a commit, another target branch, a failed check, one approval less, one more open conversation, a reviewer who wants changes, a conflict | It ends, nothing is merged, and the owner is asked again |
| **Nobody can tell:** GitHub does not answer, or leaves a part out | It waits. Unknown neither merges nor ends anything |

- **An end is an end.** If the old commit comes back, or the check is green in the next minute, the yes does not come back with it.
- **A hold ends it,** in Orchard or as a label. Otherwise the end of the hold would merge, and [023](023-hold-a-merge.md) says that it merges nothing. While it is on hold, nobody is asked again.
- **The owner's yes is the person whom [“always needs a person”](021-needs-a-person.md) wants.** What they set after it holds it back, and then they are asked again.
- **An approval at GitHub is not needed, if GitHub does not ask for one,** because the owner said yes. But every review that the workflow asks for has to end with "clear" on this commit. One that finds something ends the yes.
- **Without any check** it merges only if there was none on screen either.
- **The end of a draft can start checks for the same commit.** Until they are there, GitHub says that all of them ended. So nothing is merged in the first minute after it.
- A pause of the project lets it wait. If its link ends, its task is dropped, or its project is archived, the yes ends and asks nothing.
- If the files of the kind change, or Orchard would act as somebody else, that is not what the owner read, so it ends too.

## The merge

1. Each look at a pull request with a waiting yes compares both. As long as one waits, Orchard looks, also if the work has no open phase.
2. If everything is there, Orchard takes the turn of this one, so nothing else acts there, and looks once more.
3. In one transaction the [store](../../crates/store/src/one_yes.rs) compares again and writes the merge down as running. **The yes keeps which merge it became, once.** So a crash, a second look or a lost answer makes no second one.
4. Right before its program sends it, the store compares a third time. The program reads the labels and the newest commit itself, and GitHub gets the commit and refuses if it is another one.
5. **If the answer is lost,** nobody tries again. The kind is asked whether it happened, and otherwise the owner. If it did not happen, they are asked for another yes, so nothing is left unmerged without a word.

The same gaps stay as in [023](023-hold-a-merge.md#when-it-is-asked): a label, a review or a check in the moment between the last question and the merge comes too late, except where GitHub itself demands it.

## Left out

- **One yes to several changes,** and to all that are ready. Each needs a row of its own, and the store has no rule against several for one task.
- **An update of the branch.** It makes another commit, so it needs another yes.
- A right that merges without any tap is still a rule of the project, with what [023](023-hold-a-merge.md#what-a-merge-needs-that-nobody-taps-for) asks for on top.
