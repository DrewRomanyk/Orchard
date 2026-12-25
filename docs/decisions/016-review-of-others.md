# 016 · Review a pull request of somebody else

Proposed on 2026-12-24 for [issue 109](https://github.com/DrewRomanyk/Orchard/issues/109). The project lead made [the six choices](#choices-for-drew-to-confirm), and Drew has not confirmed them yet. Built are [steps 1 and 2](#steps): the owner looks at a pull request on a page of the project and starts its review there.

## What the owner gets

They paste the link of a pull request and get a review of exactly its commit. When a newer commit makes that review old, the page says so.

## Reading it

Only open pull requests at the [place of the project](014-publishing.md#decision) are read, with the owner's `gh`. A connector can take this over later, so what was looked at has the shape that [the proposal for connectors](https://github.com/DrewRomanyk/Orchard/pull/119) gives it: an `id` with a scope and a name, and a `version`, which is the commit.

1. Orchard asks GitHub for the title, the text, the author, the state, the branch it is for and its commit. One that is closed or merged ends here: whoever merged it has decided already, and where it left its branch is not certain any more.
2. It fetches the branch as it is now, and then exactly that commit by its ID. So nothing else can arrive in its place, also from a copy of the repository. If the commit is gone, somebody pushed in between, and Orchard asks once more. After two tries it says that the pull request keeps changing.
3. It finds the commit where the pull request left that branch, and lists what changed since. If the branch has all of it already, somebody merged it a moment ago, and Orchard says so.

A folder with only a part of its history cannot tell where a pull request began, and could show the owner's own work as a stranger's. So Orchard reads none there, and names the command that brings the rest.

The fetch runs no hook, follows no submodule and no other address, and leaves files of Git LFS as the short texts that git has. A submodule is in the list as what it is, the name of a commit elsewhere.

**All of it has an end,** because anybody can open a pull request in a public repository:

| What | Limit | Where it comes from |
|---|---|---|
| What git sends, and the changed files on the disk, each | 200 MB | GitHub takes no file above 100 MB, so two of the largest fit. Orchard's own number. |
| New commits | 10,000, and 8 MB for all that they say | Git reads each as a whole to see how they hang together, and a few with endless texts would fill the memory. Orchard's own number. |
| All commits, folders and files that git sends at once | 1,000,000 | Even a list of them takes memory. Orchard's own number. |
| One commit, folder or file | 128 MB of memory while it arrives | A few MB can unpack to any size, and git does that before anybody can ask how large it is. GitHub's largest file fits. Git holds a few of them at once, so all together can be a few hundred MB. It would hold as many again for each thread, so it gets one. |
| Changed files | 3,000 | GitHub's own list ends there |
| Folders inside of each other, and the length of a path | 100, and 1,024 characters | No Mac takes a longer path |
| Files and folders in all folders that changed | 200,000, and 64 MB for their lists | A few hundred bytes of folders inside of each other can stand for more files than there is time or memory for, or for no file at all. Orchard's own number. |
| Files on the page | 500 | As in the changes of a result. The page says how many more there are. |
| Title and text | 300 and 20,000 characters | GitHub takes 256 and 65,536. The page says when the text goes on there. |
| Time | 30 seconds for each question, 60 for the fetch, 30 to look through it | As for the project's own branch |

Orchard looks at everything in a folder of its own first, and stops the fetch as soon as it is too large. **Looking is not taking.** That folder is kept for the page, until a review starts, the owner looks again or at another pull request of the project, an hour is over or Orchard ends. Each look has an ID of its own, and one look starts one review. So a page that was open for long never starts a review from a look that it did not show. After a crash the next start removes it. Only the tap that makes a review brings the commit into the copy of the project, as whole packs that arrived already. So whatever nobody reviews leaves nothing on the disk, and a tap that is cut short leaves no part of a pack. What a tap brought in stays, because the task needs it. That is so too for the rare tap that is refused at its last step, such as when the project's checks changed in that moment.

Whoever makes commits by hand can write what git never would: a folder with one name twice, entries in another order, a name that is a path, `.git`, or another spelling of what kind of file it is. Each tool reads those in another way, so the list could show one thing and the disk get another. Orchard refuses all of them.

## The review

A workflow with one phase that only reads. It starts at the commit of the pull request instead of the base branch.

**Accepted is the end.** Nothing of the task is sent, given to a branch or merged. So it is done then, whatever becomes of the pull request, and whoever waits for it goes on. A merge of the pull request says nothing about this task.

**The result** is the normal result of a phase, with the word `clear` or `findings` from [decision 012](012-who-decides.md#conditions). Beside it is a list. Each finding has a place (file and line), what is wrong, evidence, and a weight: `blocks`, `matters` or `small`. `clear` can stand beside `small` findings and nothing heavier, and the Host refuses the rest. A place that is not in the commit is refused, so the reviewer corrects it and each place on the page leads somewhere. What the pull request removed has no place, and the text names it. Only such a review has the list. Its gaps say what the reviewer could not look at. An older review keeps its findings there. There is no field for a recommendation: the page makes that sentence from the word, the heaviest weight and the gaps. Accepting means "I have read it". It adds no branch and sends nothing.

**One tap starts it.** Orchard writes a short design with the link, the commit and what to look for. What the author says is quoted at its end, and marked as somebody else's words. The tap sends back the whole text, the commit and the names of the checks, and approves exactly that. The task, the approval, the choice of checks and the first worker are stored together or not at all. Each look starts one review. The workflow is in Orchard's own pack, so nobody can choose it for a task without a pull request. Beside it stands which account pays, who wrote the pull request, whether its branch is in a copy of the repository, and that the project's checks run its code.

**A newer commit** gets a new task that names the old one. So one task is always about one commit. While a task is open, Orchard asks about its pull request like about [its own](014-publishing.md), and says "This review is about a1b2c3d. The pull request is at d4e5f6a now." If GitHub does not answer, it says since when nobody knows.

## The code of somebody else

- **The project's checks run it** in [their closed room](../../crates/runner/README.md): no network, no sign-ins. The commands are the owner's, but what they start is not. It can read the package caches that all projects share, as every check can. The owner can start a review without the checks. If the branch is in a copy that belongs to somebody else than the repository's owner, they are off until the owner turns them on for this review. A check that opens this computer's own network never runs here, because on a Mac it could reach other local programs. The choice stands for the whole task: later changes to the project's checks do not reach it, and nobody can bring it up to date. Other checks need another review.
- **The reviewer reads it and is told not to run it. That is only a sentence.** Its commands have no network and no sign-in. It gets no `gh`, no token and no way to answer on GitHub. That holds for the tools that Orchard starts itself. An agent through a plugin works with all that the owner can reach, and Orchard cannot hold it back. So Orchard refuses one if the branch is in a copy that belongs to somebody else.
- **A text can give orders.** The strongest are files that a coding tool follows by itself, such as `AGENTS.md`, `CLAUDE.md` or a folder `.claude`, at any depth and however they are spelled. The reviewer's folder gets those as they are at the commit where the branch left its base, and none where there was none. What the pull request makes of them is only in the diff, and the page names them. [One list](../../crates/runner/src/adapter/steers.rs) has all of these names. So that folder is not exactly the commit, and no save may come from it: the commit of the result stays the one that was reviewed. The database itself refuses any other. Edits of the reviewer are set aside like those of every worker, without the files that Orchard put back.
- **A pull request can hide code from its reviewer.** With a line in `.gitattributes` or a zero byte in the file, git calls it binary and shows no difference. The reviewer's folder has a setting that counts more. With `.gitignore`, `.ignore` or `.rgignore`, a search leaves files out, and there is no such setting for every program. So the skill says to search all files, and to take their list from git.
- **Settings for mise can start any command.** Other workers may let mise trust their folder. A reviewer never gets that, because also an old setting can name a script that the pull request changed. `mise exec` and `mise run` would trust the folder by themselves. So the reviewer's commands get two variables: `MISE_IGNORED_CONFIG_PATHS`, with which mise reads no settings in that folder, and `MISE_PARANOID`, with which it trusts no copy of them elsewhere. An agent through a plugin has another shell, so its brief asks it to set them itself. A reviewer who takes them away can still start the author's code, as with any other command. What such code can reach is up to the sandbox.
- **No Lead reads what such a review says**, if the branch is in a copy that belongs to somebody else. A question of the reviewer can carry the author's words, and a Lead can work through a plugin, now or after a change of its account. So the question goes to the owner, who cannot pass it to the Lead either. The title of the task, which every Lead of the project sees, has only the number in it.
- **No connected tool reads it either.** [Such a tool](../../contracts/reader/README.md) works with all that the owner can reach. It hears that something waits, and no word of it.
- **Only the owner accepts a review.** For other phases they can let the Lead [accept a result](012-who-decides.md). Whatever they set, the result of a review goes to them, also for a branch in the project's own place, because its author can steer what the reviewer says. The [rules](../../crates/core/src/accept.rs) say so, and the step that stores the Lead's answer asks them once more.
- **Nobody tries it as the project's program.** A result that waits can be opened in the browser, but not that of a review: that would run a stranger's program beside the owner's.
- **What remains.** A comment in the code or the title can still talk a reviewer into something. An instruction file can also point to another file, by a link or by its name, and the pull request can change that one. The link has to lead to the old content too. For a name in the text there is no such way. So a review stays an opinion, and decides nothing.

## Sending it back

Proposed on 2026-12-24. Step 1 is built. It speaks to others in the owner's name, so it comes in three steps, and each later one only if somebody misses it.

### 1. Copy

Once the owner accepted the review, Orchard prepares a text for the pull request. They change it, copy it and put it there themselves. **Orchard sends nothing.** A review that nobody copies asks for nothing.

The whole text stands in one field, as it goes out. It names the reviewed commit, and each place is a link to its line there. What the pull request removed has no place, so the words name it. The text of a `clear` review says that it is no approval. The page says if the text is longer than GitHub takes.

**What must not get out.** [One function](../../crates/core/src/comment.rs) cleans every word that the reviewer wrote, with the paths and the evidence, and its tests read one list of cases. **It is best effort:** the owner reads and changes the text before it goes anywhere. **Orchard adds spaces and takes no sign of the reviewer away,** apart from signs that nobody can see, folders, and the ends of blocks of code. A space breaks each of these apart, also in code within a sentence, so the owner still sees what was written. In doubt there is a space too many. A page can leave a backslash away, as in `GH\-12`, so the rules look past it, and it stays.

| | In what Orchard proposes |
|---|---|
| Signs that nobody can see | Taken out |
| The home folder of the owner and the folder of Orchard | A path in the project stays, any other in there becomes "a folder on my computer" |
| `@name` | Broken apart |
| `#12`, `other/project#12`, `GH-12`, which leave a line over there | Broken apart |
| Addresses with `://` or `www.`, links, pictures and what defines them | Broken apart, so one reads where it leads |
| HTML, hidden comments and signs by their name, such as `&sol;` | Broken apart |
| A line that begins with `/` | Broken apart |

- **What still becomes a link:** a mail address, the ID of a commit, and `tide/timer@` with such an ID.
- **No list has every spelling of a folder.** The usual ones are found, such as `/users//kim` and `%2FUsers%2Fkim`. A folder elsewhere stays, for example a temporary one in `/private/var/folders`. A name can have spaces, so the words up to a later `/` in the same part of a sentence go too.
- **In a block of code `@`, `#` and `/` stay as they are,** or each example would be damaged. That holds only for a block that is closed: Orchard writes both ends itself, with more backticks than stand anywhere inside, and without a label, because GitHub offers a block with the label `suggestion` to be taken in with one tap. A bot that reads the bare text can still obey a line in a block.
- **What the owner writes stays as it is.** The page takes them at their word: whoever types `@kim` means it, and nothing is sent. It only names what one cannot see. With such a sign in the text the button to copy is off, and a hidden comment gets a warning.
- **Orchard promises nothing about sign-ins.** The reviewer's commands have none, and a guess by the look of a word promises more than it holds. What counts there is that the owner reads the text. No list knows every bot either. Some tools also read the owner's personal rules, and a stranger's text can ask for them. So the real border is that the owner reads it.

If Orchard sends the text itself one day, the owner's own words need another look.

**From a stranger's copy nothing is chosen beforehand,** neither a finding nor the summary, because a whole instruction can stand in each. The owner reads each part and adds it, and there is no "add all". What they read is the cleaned part with the same words that go into the text. Only the address of a place stands in the text alone, so the Host gives each part in both forms, and the page guesses nothing. Above them stands: "A model wrote this after reading what X wrote. It can say what X wanted it to say." For a branch in the project's own place all are chosen, with the same sentence. Orchard does not mark the author's own words, because all others would then look safe.

**The last line** is "A model wrote this review with Orchard. I read it before I sent it." The owner can take it out.

### 2. Send as one comment, if copying is not enough

The same text, sent as one review of the kind `COMMENT` on exactly the reviewed commit. Nothing stands at a line, and there is no draft. It is never "approve" or "request changes".

- **Only the owner's tap sends it.** The tap sends back all that was on screen, also who can read the repository, the reviewed and the newest commit and the owner's name at GitHub. If one of these changed, it is refused.
- **Even a comment does something.** It can start programs of the project, and a bot can obey words in it with rights of its own, which can be more than the owner's. [A review that was sent cannot be deleted](https://docs.github.com/en/rest/pulls/reviews). The page says all that before the tap.
- **If the answer is lost, Orchard stops.** It writes down the tap before it sends. Then it shows what it finds at the pull request that could be this review, and says that it does not know. It never sends again by itself.
- **It only offers the text to copy** if the reviewed commit is gone from the pull request, or if that is closed, merged or locked. If there is a newer commit, the page says so before the tap.

### 3. At the lines, with a draft: not planned

A note for whoever needs it.

- **Known from [GitHub's documentation](https://docs.github.com/en/rest/pulls/reviews):** a review without an `event` is a draft with an ID, and that ID can be sent later. A comment about an older commit can show as outdated.
- **Not documented:** that only its author sees a draft, that one can have only one at a time, what a line outside of the change does, and that the same ID cannot arrive twice. The first needs a try by hand in a private repository. No test of ours may ask GitHub.
- **A draft is not Orchard's alone.** The owner can send it at GitHub in between. Then Orchard finds none, and another try would make a second review. They can also add a private comment to it, which would go out too. So Orchard may never take over or delete a draft because its text is the same.
- **A removed line is addressed in another way than an added one,** and one wrong place can make GitHub refuse the whole review. A finding never moves to another place after the tap.

### Questions for Drew

| | Until then |
|---|---|
| May the last line say that a model wrote the review? | Yes, and you can take it out |
| Is copying enough, or should Orchard send it? | Orchard only prepares the text to copy |

## Choices for Drew to confirm

The project lead made them.

| | Choice | Instead of |
|---|---|---|
| Who reads GitHub | Orchard with `gh`, only at the project's own place | Waiting for connectors, which need a closed room first |
| Files that steer a tool | As they were before the pull request | The exact commit, with a reviewer that follows its author |
| Approving | One tap for a text that Orchard wrote | Writing and approving a design for each review |
| A newer commit | A new task | The same task again, with results about two commits |
| `small` findings beside `clear` | Allowed | Nearly nothing would ever be clear |
| Checks on a stranger's copy | Off until the owner turns them on | Always on, or never |

## Later

A pack that has such a workflow itself. Its format allows the word of a review only after a phase that changes files, and here somebody else changed them. So the Host asks for the word, and the task keeps the workflow like that.

## Left out

Approving or refusing a pull request at GitHub. Changing or answering a comment that was sent, and a second review of the same task. Comments and checks from there. Other repositories, and other kinds than pull requests. Reviews that start by themselves. A disk without hard links: there the look ends with the system's own error.

## Steps

1. Read a pull request: the route, its commit in Orchard's copy, and what it changes. Tested against a folder and a stand-in for `gh`.
2. The task that starts from its commit, the workflow, the files from before, and the tap. Then its page.
3. The list of findings, in the Host and on the page.
4. The line about a newer commit.
5. [The text to copy](#1-copy). Sending it is another step, and only if copying is not enough.
