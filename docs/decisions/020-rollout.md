# 020 · A flag that opens by its schedule

**Decided by the owner:** on 2026-12-22 the schedule of a rollout is part of the design and runs by itself after the yes (old-50), on 2026-12-27 a flag waits for its own changes only and until they run where they have to ([many changes](../proposals/many-changes.md#when-a-flag-may-open)). The rest are careful defaults, and those that the owner may want to change stand [at the end](#picks-that-the-owner-may-change).

## What the design says

A design names a flag with a block. The whole format is in [the contract](../../contracts/rollout/README.md).

````markdown
```rollout
flag: /home/kim/shop/flags.json#menu
with: variant = new
needs: this change
runs in: https://github.com/cafe/shop/deployments/production
steps: 10% for 24 hours, 50% for 2 days, 100% for 1 day
watch: /home/kim/shop/errors.jsonl, good up to 0.1, off from 0.2, at least 500
if a number turns bad: turn it off
off is enough: yes
clean up: 14 days after everyone has it
```
````

**Text, and not a form,** because the design is one text that the owner reads, compares and approves. Its lines are fixed, so Orchard reads them without a model. A block that leaves a line out cannot be approved, on any way that approves a design. The store says so, not the page.

**The owner reads Orchard's sentence and not only the block.** It stands beside the tap, is made of what Orchard understood, and the tap carries it, together with what the kind of the flag does then. Titles and reasons from outside stand in quotes that they cannot end. If the change is merged already, the sentence says so, because the flag can then open at once. A design can be approved without giving this right.

**What a reader would take for a schedule is one, or the design is refused.** That is also so for a block in a list, with another word beside `rollout`, and for steps without such a line.

## The right

- **It is a right of its own,** kept as one row with the block that was approved. It is for this version of the design, this flag, these steps and the actions of the kind as they were then.
- **It can come after the approval,** because a flag is often made only by the change itself. Until then the page says what is missing. It is the same sentence and the same tap, and it counts only for the approval of the newest version.
- **Only Orchard uses it.** As long as it counts, no rule of the owner, no Lead and no worker moves this flag.
- **It ends** when another version of the design is approved, or when the owner leaves the flag as it is. A newer version of the design that nobody approved holds the steps.
- **The same version can be approved again,** such as [with another optional phase](003-dispatch.md#optional-phases-and-steps). That says nothing about a flag: the right, a pause and an "off" stay as they are, and an approval that brings a yes for it is refused.
- **The approval of another version goes on where the flag is,** if it has the same share as one of its steps, or else with the next higher one. If the new design has no schedule for a flag that is open for somebody, the owner first turns it off or leaves it.
- **But it answers nothing that holds the flag or that the flag asks the owner.** A pause, "off", a move by hand, a crossed limit, a lost answer and a move that failed three times stay as they are, also if the yes for the flag comes only after the approval. The sentence beside the tap says what stays, and what the flag asked before stands under "Needs you" again. So it is after a task was dropped and taken up again, and after an older Orchard came back. Whoever took the flag over themselves ended that, so a yes after it begins anew, and only a step that nobody knows about still asks, and an "off" that runs right then is still off.
- **What the approval does answer:** the time of a step begins again with it, because the steps can be other ones. And the owner agrees to what the kind does for "off" now, so a flag that asked whether it may turn off like that is turned off.
- **A step that the old right began is not taken for undone.** If its program did not write yet, it does not write any more. If nobody knows, the flag asks. Turning off goes on, and at once if the last try failed.
- **From an old page only a pause and "off" count.** Going on, a yes and leaving the flag to the owner rest on the pause, on who has the flag and on whether it has to be off. So does the approval of a design that moves the flag, and it rests on the last right as well. Otherwise an old page could end a newer pause, take a flag back that the owner took over, or leave one open that it shows as off, and nobody would watch it.
- **A task cannot be dropped, and its project not archived or its initiative completed, while somebody can have its flag and Orchard watches it,** whoever opened it. The same with an approval that says nothing about such a flag. If nobody can read the flag, somebody can have it. Otherwise nobody would watch, and nobody would hear of it. The owner first turns it off or leaves it, which is one tap. Orchard looks at the flag itself right before each of these, because its last look can be a day old, and that look moves nothing. It waits 20 seconds at most for a source that hangs, and then nobody can read the flag. "I move it myself" needs no look, so it is always the way out.
- **An archived project keeps its rights,** and only a flag that somebody can have still reaches the Inbox from there. Such a project cannot be deleted either. The owner brings it back first, because nothing in it takes a tap.
- **Going back to an older Orchard ends it.** Only the newer data knows what was done since. The command says so before and after, because nobody watches an open flag from then on.

## When it moves

One rule in [core](../../crates/core/src/rollout.rs) decides, and it gets everything as a value: what was read, and when. The [store](../../crates/store/src/rollouts.rs) asks it in the transaction that writes down the move, so nothing comes between.

| | Then |
|---|---|
| The change is not merged, its work was reopened since, or the place where it has to run does not say that it has it | Stands still. "Cannot tell" is no yes. Orchard asks the place itself each time it looks at the flag. |
| The design names no place | The owner is asked once for each merge |
| Every number was good for the whole time of the step, and there is enough data | The next step, and never more than one |
| A number is not good, but its limit is not crossed | The time begins again |
| A number is unknown, too old, has a gap or too little data | Holds, and says so. For its first 15 minutes a step needs no number, because many sources know the first one only later. |
| The design names no number | The owner is asked after the time of each step |
| A limit is crossed | Off at once. Going up again needs the owner and begins with the first step. |
| It has to be off, and its kind now does something else for that than the owner agreed to | Orchard asks, and the owner's tap counts for the new way. If the kind cannot be used at all, it says that the owner has to do it there. |
| The owner took back the yes to the kind of an open flag or of its number | That is always possible, because it is about what may run here. The Inbox says that nobody watches the flag any more, also one that somebody else opened: at once for the flag, and after 15 minutes for a number. A pause, an archived project or a newer design does not hide that. |
| What ran does not have the change any more, or nobody can tell | Stands still, and the time begins again once it is there |
| Somebody else moved the flag, or it gives another variant | Stands still and asks. A crossed limit still turns it off, also if the first step had not come yet. |
| The owner paused it, the project is paused, or a newer version of the design is there | Stands still. A crossed limit still turns it off. |

**Turning off needs less than going up.** It is the direction that harms nobody more, and the owner agreed to it with the schedule. So a pause and a move by hand do not stop it. If it does not work, it is tried again and again, and from the second try on it stands in the Inbox.

**A yes is for the question that was shown.** The same question gets another ID if something happened in between, such as a second crossed limit or another merge.

**While it opens, the owner hears only what needs them.** Each deployment changes the place, and Orchard looks at that itself. So news of the flag, the place and the numbers asks for the owner only if its kind says that it should wake somebody, such as a deployment that failed. What came until its end stays quiet after it as well.

**Others hear of it.** Orchard says itself how far the flag is, so a task that waits for "on for everyone" goes on, and the task gets the flag's name unless somebody named one before.

## Nothing twice, nothing skipped

- **A move is written down before its program starts,** as every [action](018-artifacts.md). There is one at a time for each flag, and the store refuses a second one, also from a second Host.
- **Only a reading says that a move happened.** What the program answered is not enough. If the flag has the new share, the step begins with that reading. If it has the old one, nothing happened.
- **A lost answer** is looked up once with the question of the kind. If nobody can tell, the owner decides. Only turning off is tried again without that, because off twice is off.
- **A step needs its whole time in the data and not on the clock.** The source says from when to when it knows a number without a gap, and only that counts. So after a sleep of two days Orchard reads the time that it missed. A clock that jumped ahead moves nothing, because the data does not reach that far.
- **What nobody read yet can still turn the flag off.** Orchard keeps up to when it compared the numbers, and asks from there, also if it stopped right after it opened the flag, or if a yes or another approval came in between. For the step itself only what was measured since its beginning counts.
- **A clock that went back** makes the time of the step begin again.
- **A program whose kind [asks before it writes](../../contracts/artifact/README.md) hears a tap until then.** So a pause, "off" or a yes that ended in between still stops it.
- **Only stand-ins turn the clock.** With them a file called `clock` in their folder adds milliseconds to the time of a rollout. No other build and no other start reads it.

## The end of a flag

After 100% [the design says](../../contracts/rollout/README.md#the-end-of-a-flag) how long the flag stays in the code. The rest is one line on the card of the flag, and never a second card: out of the code, live without it, deleted. One rule in [core](../../crates/core/src/flag_end.rs) says what is so now and whether the owner may be asked, and the [store](../../crates/store/src/flag_ends.rs) asks it in the transaction of each tap.

- **In this order,** because code that still runs would get its default without the flag, and could take the feature away. If the flag is turned back before, its days begin again, and Orchard asks. That holds for every reading that was kept, also if the flag was back or gone for a moment between two looks at its end, or while its last step still went on. While the change is on its way that is said as well, because the change would give the new way to everyone.
- **It is a change like any other.** The tap takes the accepted results back and tells the agent that builds what to do. Its question says that going back takes a new change from then on. What waited for this task still counts the change from before, so nobody waits a second time.
- **Merged is not live, and unknown is never live.** Every place of the task counts, also one that it got since. One that only an agent linked can hold it and never says yes in place of the owner. If the owner takes back that the change is merged, what was said about it is over too, also after it is merged again. A deployment that was taken back stops it, and the card says where. If the owner opens that work again, it stands still until the newer result is merged and runs everywhere as well: somebody missed something, and a delete cannot be undone. It also stands still if a new approval brings back the last steps that the owner went on without, because they can still find something. It goes on once they are left out again, or once their result is merged and live too.
- **Only the owner deletes.** The kind has it beside its actions and never among them, so nothing that names an action can reach it. The data takes a try to delete only from an action that an owner decided and nobody else proposed.
- **The tap is for what the card showed:** this flag in this version, each place with what it said, whether somebody reads it, the files that still have its name, and what its kind does. Before anything is sent the Host reads the flag and every place again. If one of them is another now, or cannot be read, nothing happens and the card shows how it is. The page alone decides nothing. Orchard compares all of it once more right before the program writes, by the last looks, because it can ask for a token in between. A task that was dropped meanwhile, or whose project was archived, needs a new tap, also if it is back.
- **What nobody can say is called unknown.** A kind that never counts who reads a flag does not hold it, because then no flag there could ever go. The card says "Unknown" beside the button. A kind that counts and cannot say it now does hold it.
- **The files with its name are a hint and no lock.** Orchard searches the newest base branch for the title of the flag. A name can also stand in a text or in a list of changes, and code can build it from parts.
- **Nothing twice.** The try is written down before its program starts. Of a lost answer Orchard looks for the flag first, for five minutes, before the owner can tap again. Only a look says that it is gone, whatever the program answered. A flag that somebody else deleted ends the card and is no error.
- **The same flag at two sources is two cards.** Each has a tap of its own, so if one fails the other stays done, and the next tap is about what is left.
- **Two tasks can have one flag,** one after the other. It is not deleted while the code of the other one can still ask for it: that task has to take it out too, and that has to run at its places. If nothing takes it out there, such as after the owner kept it, the card names that task and has no button. The same holds for a task that is only linked to the flag, also by an agent, because no approved design says that its code does not ask for it. The owner can take the flag from that task. A try to delete counts for both.
- **A flag that is gone before the change is live** does not end the card, because the code that runs still asks for it. The card says both.
- **Whoever gets another variant than the design says does not have the flag.** So nobody who waits for everyone goes on because of it.
- **Once no code asks for the flag, who gets it says nothing any more.** Whoever turns it off at its source then takes nothing away, so nobody who waited is held up again, and the task still gets done.
- **A flag that Orchard only watched** gets no button. That is also so if a source refused the step, or nobody knows whether it did it, and the flag was open after that. It says that the owner deletes it at its source, and sees when that happened.
- **Keeping it is the owner's as well,** at any time but while the change is on its way or the flag is being deleted, and with a reason.
- **The wait is no work.** Nobody is asked, and the Inbox has nothing, until the days are over.
- **A task that was done before Orchard knew this stays done.** One that was still open gets for each flag what the newest approved design about that flag says, counted from when everyone got the flag.

## What the contract got

Three small things that name no product, all in [the format](../../contracts/artifact/README.md): `share`, with which a kind says how to give something to a part of the people and how to turn it off, and `measures`, with which one says how a number was between two moments, and `ends`, with which one deletes for good. No kind learns of a schedule. Orchard asks for a share and for a time.

## Picks that the owner may change

1. In a paused project a crossed limit still turns a flag off.
2. After a crossed limit the owner is asked, also if little happened. A repair that starts by itself needs [several changes in one task](../proposals/many-changes.md#order).
3. A number that is not good makes the time of the step begin again. The other way would be to ask at once.
4. By itself Orchard turns a flag off only in the way that the owner agreed to. The other way would be to run whatever a new version of the kind does for "off", which is quicker and lets another program act without a yes.
5. After the approval of another design a flag that was turned off stays off, and "Begin again" is a tap of its own. The other way would be to take the approval for that tap.
6. The agent that takes the flag out waits for the owner's tap. That it begins by itself after the days, and that two flags leave the code side by side, comes with [several changes in one task](../proposals/many-changes.md#order).
7. A flag that Orchard did not open is not deleted here, whatever its kind can do.
8. A step is a share in percent. A group such as "the team" needs a word in the contract, and comes with the first real product that has them.

## Not taken

| Instead of this | Why not |
|---|---|
| A [rule by itself](018-artifacts.md#who-may-trigger-an-action) with a step and hours, which a flag can have already | It knows one artifact. This rests on three, for a time, and has a memory. |
| Numbers in the fields of an artifact | A field says what is so now. After a sleep nobody would know what was in between. |
| The kind says whether a number is good | Then the limit that the owner approved would be a matter of the program |
