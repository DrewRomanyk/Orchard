# 023 · A hold on one merge, and what a merge by itself needs

**Decided by the owner** ([many changes](../proposals/many-changes.md#the-way-of-one-change)): something can hold back the merge of one change, with a button in Orchard or a label at the pull request. The page says what holds and who set it. Whoever takes a hold away starts nothing that nobody approved. How it is built stands below.

## What holds

- **The owner, in Orchard:** a row for that one change in the table of [what always needs a person](021-needs-a-person.md). It is a question of its own and no fourth level there, because it stops more: also the owner's own tap. A setting asks for a person, a hold says "not now" to everybody.
- **Anybody who may set a label where it is.** The kind says in each reading whether somebody does. For a pull request that is a label with one of the owner's words in it: `hold`, `on hold`, `do not merge`, `don't merge` and `dnm` to begin with, and others for each repository if they like.
- **A hold is about the change, not about its commit.** A later commit is on hold too. If two kinds know the same link, a hold at one of them counts for both. For the other one that is what the last look said, and if that one did not say anything yet or cannot be read now, it is unknown.
  - An entry says nothing any more if its link ended, its task was dropped, its project is archived, or its source says that it is gone. Nobody looks at it then, so its last word would hold the change for ever. Every other one is looked at as long as the change is, also if its own task is finished.
  - The owner's own hold stays all the same, also when the project goes in which it was set. It belongs to the entry where they set it. The page of each other one that is the same change says which one that is, and can end it too. If the owner set two holds, each of them has an end of its own.
  - **Two entries are the same change if they ever named the same address, or each of them did with a third one.** That stays so. If the change gets another address, such as after its repository moved, one of its entries can hear of that later than the other, or never, and the hold still counts.
  - **Nobody can tell which of the two went elsewhere since,** so this holds too much rather than too little. A card that names one pull request today and another one tomorrow holds both, until its own hold or label is gone or nobody needs the card any more. But what holds one of the two pull requests holds nothing at the other one.
  - **Two entries of one kind are never the same change,** because their kind gave them two IDs. A new repository can have the old name of one that moved, and its pull request with the same number is another one. So a hold on one card is none for the merges of another card, but each of the two holds the pull request that they name.

**Unknown is no "no".** If GitHub does not answer, or shows only a part of the labels, nothing merges, whoever wants it.

## When it is asked

1. In the transaction that writes a merge down, by a rule, by an agent with the right to it, or by the owner's tap. A look right before that says what is there now.
2. Once more in the store when the program has everything ready. A kind that can tell about merges has to ask for that in every action, or Orchard does not take it. For the program of another kind, which asks nothing, Orchard does it as the last thing before it starts it.
3. The program reads the labels and the newest commit itself as the last thing before it merges, or before it writes the comment that has a bot merge. That comes after the yes of the store, which can take a minute while the database is busy. If it finds a hold, it says so with an answer of its own, also if the commit is another one by then. What was there counts as held, and for whatever else knows the change it is on hold until the next look.

What counts as a merge is what [021](021-needs-a-person.md#what-counts-as-a-merge-and-as-a-flag) counts as one, so a comment with `/merge` is on hold too. The version in the owner's own words is filled in before that. A schedule for a flag asks none of this, so none of its steps may count as a merge, also not the one that turns the flag off.

**Two gaps stay open.** A label that somebody sets in the moment between the last question and the merge comes too late: GitHub compares the commit, and knows no such condition for a label. For a comment that a bot waits for it compares the commit neither, so a push in that moment is missed there too. The bot does its part whenever it gets to it, and if the words name no commit, that can be a later one. And once a merge waits in GitHub's own line, or GitHub merges by itself, Orchard has no part in it. The page says so beside the hold.

## The end of a hold merges nothing

Every version that was there while it was on hold is remembered as a hash, including one seen only on the first of two looks or in the last check before a write, whichever entry of the change saw it, and also one that came unseen during that time. So a look that was on its way when the hold ended is not enough: the first one that begins after the end is the last whose version counts as held. The same holds for an entry that is linked only after the hold ended, however long ago that was, because it can call the same version by another name: what its first look finds counts too. A rule asks the owner for each of those instead of acting. From the next version on it acts again. While something is on hold, nobody is asked about its merge, so Home stays quiet.

**A tap from before a hold does not outlive it.** Setting a hold gives every entry of the change a new reading, even if the files are the same. A merge or a yes after a draft has to name a reading from then or later, because its tap can be on its way without an action yet. A yes after a draft already given ends too. If its program has not asked for the last time yet, it does not merge, also if the hold is over by then. If the program asks nothing itself, Orchard asks right before it starts it, after everything else that can take a while. Other taps go on, such as a comment that says why this has to wait.

**A hold also outlives every project that knew the change.** An entry that goes with its project goes on counting for the others if it was ever held, or if it is the same change as one that stays. So deleting a project neither puts something on hold nor frees anything, and a hold stays the one that it was: it is copied nowhere, and it ends once. Orchard keeps hashes of the entry's addresses, of its ID and kind and of the versions that were held, and who holds it and when they set that. Nothing else stays. If the same entry is added again, all of that is its own again, and what was held only once waits for a tap.

A hold is set at once, also from an old page, because it only takes away. Its end names it by its number, so an old page ends no newer one.

## What a merge needs that nobody taps for

The conditions of a rule are the owner's. These come on top, and no rule can leave them out:

| It needs | It stands at its source | Or in Orchard |
|---|---|---|
| Nobody against it | No reviewer whose wish for changes still counts | No review of these files that found something, unless the owner accepted them all the same, and nothing that was sent back |
| Checked | All checks ended for exactly this commit, and none failed | Only if the source has no check at all: every check of the project passed on these files |
| Reviewed | Somebody who may write there approved exactly this commit | Every review that the workflow asks for found nothing in these files. If it asks for none, the owner accepted them |

- **What Orchard knows counts for a commit that Orchard sent to this pull request,** because that has exactly the files of the result. Somebody else's commit on top has none of it.
- **Every review counts, not the newest one.** While one that the workflow asks for has not ended with "clear" on exactly this commit, nothing merges it by itself, also with an approval at GitHub. A step that is off or was left out asks for nothing. If the owner accepted a review that found something, the merge waits for their tap.
- **What an agent says about its own work counts for nothing,** and neither does a Lead's yes to a result.
- A kind that says nothing about merges gets no merge by itself, except with both from Orchard.
- The owner's own tap needs none of this but the hold. They see what is missing before they tap.

The rule is in [core](../../crates/core/src/merging.rs) and what it is asked about in the [store](../../crates/store/src/holds.rs).

## Where Orchard checks

- The Host records each answer in `observe` before another look can replace it. This includes a batch, each single retry, a second look for parts, a late answer and a hold reported by the action itself. A label or an Orchard hold covers the commit in that answer.
- `changed_hold` ends earlier taps, pending merges and draft approvals across the known addresses. It runs when a hold starts or ends, when an entry stops being read and when a link or reading first connects entries with a history of holds.
- `merge_gate` checks the final input in the write for a tap or a rule, including proposals and retries, and before a waiting program may send or start. A rollout refuses merges. The pull request program checks labels both in the extra look at failed checks and just before a merge, a queue request or a comment to a bot.

The journey `every_way_to_see_a_hold_or_start_a_merge_is_known` lists the callers and writes.
