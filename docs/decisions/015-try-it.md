# 015 · See a changed page before accepting it

Proposed on 2026-12-23 for [issue 165](https://github.com/DrewRomanyk/Orchard/issues/165). Three questions are [decided](#decided-by-the-project-lead). All steps are built. One other model read this record. It did not look for ways around the sign-in, the question who listens, or the sandbox, so those three are not reviewed. The two dangerous questions were tried on a Mac, with Chrome 159 and with the WebKit of macOS 27.2.

A result can change a page, and today the owner needs a terminal to see it. With "Try it", Orchard starts the project's own program from exactly that commit and shows a link. This runs code that an agent wrote, and shows its page in the browser where the owner is signed in to Orchard.

## Can such a page use the owner's sign-in?

**Yes, today, whatever name it gets.** So that has to be repaired first. The gap is not new: it is what [decision 004](004-host-access.md) names as left, and "Try it" would open it with a tap.

A stand-in for the worst program answered at every name on its port and wrote down what it received. Beside it ran a real Orchard with made-up data, and the owner was signed in.

| The page is at | Its requests to `orchard.localhost` carry the session | After it sends its own tab to `orchard.localhost:<its port>` |
|---|---|---|
| `orchard.localhost` | Yes, from the first one | Yes |
| `x.orchard.localhost` | Chrome yes, WebKit no | Yes |
| `try-1.localhost` | No | **Yes** |
| `localhost` (Chrome only) | No | **Yes** |
| `127.0.0.1` | No | **Yes** |
| `[::1]` (Chrome only) | No | **Yes** |

The last column is the gap. A cookie belongs to a name and not to a port, and `SameSite` stops only the first request after the jump. The program then has the cookie. It is no browser, so it writes any header it likes: it asked for the session, got the value that proves a change, and signed the owner out. Accepting a result asks for nothing more than that.

**What already holds,** also after the jump, in both browsers:

| Tried | Result |
|---|---|
| `fetch` to Orchard, to read or to change | Refused: another origin |
| Orchard in a frame | Not shown |
| `window.open` on Orchard | The handle is cut at once |
| A cookie of the same name as Orchard's | Can be set after the jump. If it stands beside the real one, by its code the Host tries each and finds the real one. It can also take the place of the real one, and then the owner is signed out. That was not tried here. |

**What the page can do besides:**

- **Sign the owner out,** with the header `Clear-Site-Data` after the jump, or by overwriting the cookie. It can also set so many large cookies that Orchard refuses every request until the owner clears them. That is a nuisance, not a danger. [Decision 004](004-host-access.md) says what to do then.
- **Stay behind.** Its service worker stays at `orchard.localhost:<its port>`. When a real Orchard started on that port later, both browsers showed the stranger's page in its place. Of three ways that were tried, only a script that removes itself got rid of it in both. So Orchard answers with one when a browser asks for a newer version of a script that is not its own.

### What repairs it

1. **The cookie alone opens nothing.** Signing in gives the page a second value. The page keeps it in `localStorage`, which belongs to the name **and the port**. Both browsers showed nothing of it to another port. The Host asks for it with every request of the owner, also to read, and never gives it out again. This is today's `X-Orchard-CSRF`, which now comes with every `GET /api/session` and is asked only for changes. The page already loads everything with `fetch`, so no link or picture gets lost.
2. **The program reaches no port but its own.** Then a stolen cookie could not even be tried. The sandbox of macOS can do this: Orchard's port, the internet and listening on another port were refused.
3. **Ports of their own,** such as 21800 to 21899, on which `orchard serve` refuses to start. The room can also connect to its own number, so nothing may listen there before a start. So nothing that stays behind meets an Orchard.
4. **A new name for each try,** `try-<random>.localhost`. It shares no cookies with the owner's other local programs, as `localhost` would, and none with an earlier try. The link opens a tab of its own, without `opener`.

The first is what protects. The others keep small what is left. The owner can still be fooled by a page that looks like Orchard, so the address is all that tells them apart.

**How the owner gets back in** after the first repair:

| What happens | What the owner sees |
|---|---|
| The answer to signing in is lost | That Orchard did not answer. If the code is used up, a new link signs them in. |
| The browser stores nothing, or its storage was emptied | The page works until it loads again, and then asks for a code. If nothing can be stored, it says so. |
| Orchard starts again | Every session has ended and a new link is needed, as today |
| A tab from before the repair is still open | It asks for a code, says that it is older than Orchard and has to be loaded again, and leaves the code unused |

## Is it the result's own program that answers?

An answer on the port proves nothing.

| Tried | What happened |
|---|---|
| Another program had the port first | Ours could not listen, and the other one answered |
| Another program takes the same number at `::1` | Both listen. `try-1.localhost` leads to **the other one** in both browsers. |
| Ours listens on all addresses, another takes `127.0.0.1` later | The other one answers from then on |

**So Orchard asks the system who listens.** This is best effort and no proof, because it is a look at one moment. The promise is: **within one look a stranger hides the link and ends the try, and a look that fails or is unclear gives no link.** Orchard looks before it shows the link, and then every two seconds. Both of these have to hold:

- Everything that listens on this number, at any address, is a process of this try.
- It listens at `127.0.0.1` or `::1` only. A program that listens on all addresses would show itself to the whole network, so Orchard stops it and says why.

On macOS, `nettop` names the process of each port, also for programs of other users, which `lsof` leaves out. `netstat` does so in a terminal, but below a program without a developer's signature, as Cargo makes Orchard, macOS 27.2 shows it an empty list and no error. A list that Orchard cannot read, or without the server, gives no link. Which processes belong to the try is written down by the [leash](../../crates/runner/src/leash.rs), which holds every check. The process group is not enough: a child that left it still listened. Whoever is not in that record counts as a stranger. The record alone comes about 0.1 seconds late, also for a server that never left the group, so Orchard looks at the processes again itself whenever it asks. Then 36 of 36 servers were known at once, in the group or in one of their own, as long as what started them stayed for 0.3 seconds. **A server that detaches itself while its parent ends at once is mostly taken for a stranger:** 11 of 12. It gets no link. The same holds for one that hands its socket to a child and ends, because `nettop` goes on naming the one that is gone. So the command has to stay in the foreground, and the page should say so when a try ends because of a stranger.

Between two looks, a tab can meet a stranger. That is another program of this computer, and after the first repair the tab gives it no sign-in that opens anything.

**One look can fail for a moment.** A program anywhere on the computer with a line break in its name makes the list unreadable, and `nettop` can take too long. So a failed look takes the link away at once, and the try ends only if a second one fails too.

So Orchard picks a number of its own range on which nobody listens, and starts. On a Mac that is not always the first one, so that a browser seldom finds anything there that it knows from before. [On Linux](#linux) it is. If somebody takes it meanwhile, the program ends or a stranger is seen, and the owner reads that. **Known limit:** two Orchards on one computer can pick the same number at the same moment, and then one try or both end like that.

## The smallest first version

- **A project has one optional command,** set by the owner like a check: a program, its arguments, the address to open, such as `/needs`, and if they want one line about what it does not show. It is a setting of its own beside the checks, because it is none: changing it touches no task and no result. The port is in `PORT`. Orchard's own page would be `vite --mode mock`, opened at `/needs#code=orchard-demo`. That was tried in a sandbox with one port and at `try-1.localhost`, and it answered in half a second.
- **The tap on a result carries what was on screen:** the ID of the result, its commit and the command. If one changed, it is refused. If the result is replaced or decided while the try starts, the try ends, no link appears, and the page says why. Only the owner has this tap. No worker or Lead has a tool for it, and nothing starts it by itself.
- **One at a time in the whole Orchard.** If one runs already, a second tap starts nothing. The page names the project and the result of the one that runs and offers "Stop". The same tap again, or a page that loads after a lost answer, finds the running one.
- **It ends** with "Stop", after an hour, when the result is replaced or decided, and with Orchard. Then its copy is removed.
- **It says how it stands:** starting, open with the link, stopping, or ended with why and the end of the log. Only then is nothing of it left. What the program printed so far stands there while it runs too, because nobody has a terminal of it. The Host sends it at its own looks, and only if it changed. While Orchard is not sure whose program answers, it says starting again and shows no link. If nothing answers after two minutes, it ends.
- **It is never evidence.** It sets no check and is not stored. After a restart it is gone.
- **Only a result that waits for the owner** can be tried, also while a question is open beside it.

**What carries it:** the way checks run. The copy of the commit, the prepared downloads, the sandbox, the leash, stopping and cleaning up after a crash stay as they are. Two things differ. The program is started in the [room](../../crates/runner/src/sandbox.rs) directly and not through the extension for checks, because that one gives a result at the end. And the room gets a third choice beside no network and the local network: one port. What Orchard remembers is as small as for a [command that is tried](011-changing-checks.md#trying-a-command).

**An example.** A result changes what "Needs you" says to a new visitor. The owner taps "Try it". The link appears, opens that page, and the owner accepts.

**A case that has to fail.** The command listens on 5173, whatever `PORT` says, and another program of the owner answers there. The sandbox refuses 5173, so the try ends and the log says so. No link appears.

**Left out:** pictures, phones and other computers, two results side by side, data for the page, programs without a page, programs that need a second port, and a restart when files change.

## Tests that no check can run

Some tests need a browser or a container, which the sandbox of a check does not allow. So at a result that waits for the owner, the page also shows a command to copy ([issue 253](https://github.com/DrewRomanyk/Orchard/issues/253)). It fetches exactly this commit from Orchard's own copy and puts it into a folder of its own beside the owner's. A second line removes that folder.

**Orchard runs neither and adds no branch or other name.** So nothing looks accepted, nothing has to be cleaned up after a decision or a crash, and a command that was copied never gives another commit than the one on screen. A tap that adds a branch would still need a command afterwards, `git push --all` would send that branch, and git does not delete it while it is checked out. The price is that the owner sees a path in Orchard's private data.

**What runs there reaches everything that the owner can,** and the page says so, also about git. Both commands turn off the hooks that lie in a folder, and `core.fsmonitor`. For the checkout, git would run the owner's hook, which may install what the agent chose. To remove the folder, git first looks for changes in it, and with a relative path it would run the agent's own programs for that. **It does not make getting the commit safe in every case:** hooks and filters that the owner's settings name by a command still run, as when they check out the accepted branch. If such a filter is a program in the project's own files, the agent's version of it runs. Turning filters off could give other files than the project has, for example with Git LFS, and the tests would then be about those. Later git commands inside the folder do run hooks, and if `core.hooksPath` is relative, those are the agent's.

If Orchard's copy does not have the commit any more, git says so and the command adds what to do. Not built: a check that the project marks as "outside the sandbox, only when the owner taps". It would start an agent's code with the owner's rights and needs its own decision.

## Orchard's own page

An `orchard serve --demo` from a result would need two more things. It answers only at `orchard.localhost`, so it cannot get a name of its own, and it shows its sign-in link only in a terminal. It would also build the whole program first. The page with its mock has neither problem and shows every change of the page. It shows sample data and no change of the Host, and the page of the try says so: the owner can write one line beside the command, which stands beside the link. For Orchard it is "This shows sample data. A change of the Host is not in it."

## Linux

There a check has a network of its own, which no browser reaches. That proves whose program it is without asking, but it needs a way in.

1. **The room stays closed.** The program runs in the room of a check, with `PORT` as on a Mac.
2. **Orchard itself listens** on the same number, at `127.0.0.1` and `::1`, before the program starts. If somebody has one of them, it takes the next number. From then on Linux gives neither to anybody else, also not to a program that asks for all addresses.
3. **The first process of the room is Orchard's own.** It makes a new socket for each connection and hands it out. A socket belongs to the network where it was made, so it reaches the program there and nothing outside. Orchard connects it and passes the bytes.
4. **Orchard never hands one in.** Tried: a connection from outside that is handed into the room does reach a server outside.
5. **The program gets nothing of this,** and cannot answer in the name of the first process. The Host looks at what comes out all the same: one new TCP socket for each question and nothing else.
6. **Listening on all addresses is allowed here,** because nobody else is in that network.
7. **Limits** for the number of connections and for every wait, so that no program holds up Orchard or another run.
8. **A check has no way in,** and its room is built exactly as before.

Here it always takes the first free number from 21800, so that somebody who opens Orchard from another computer knows which one to pass on. **The name of a try separates only what the browser keeps for it,** such as cookies. A tab of an earlier try goes on using the number, and after a reload it shows the program that has it now, under the old name. The page says beside the link to close such tabs. [Issue 457](https://github.com/DrewRomanyk/Orchard/issues/457) is about letting in only the link of this try.

Orchard gives the number back only after it has taken the link away, also when the program ends by itself. Until then, whoever opens the link gets no answer from anybody else.

**A case that has to fail.** The command listens on 5173, whatever `PORT` says, and another program of the owner answers there outside. No link appears, that program is asked nothing, and the try ends after two minutes with the reason.

**Orchard passes every connection on** and does not look at `Host` or `Origin`. So another page that is open in the owner's browser can reach the program as well, on a Mac too, and the page of the try can use the browser's own network. There is no check of `Host`, because a real page may well use a name of its own.

**Known limits:** a program that closes only its sending side, which browsers do not do, is cut off if the server then pauses for more than 10 seconds. In WSL with a browser in Windows, Orchard cannot see a program of Windows on the same number. And if a program on the owner's laptop has the number at one of the two addresses, the browser can meet it in place of the tunnel. So the [guide](../start-on-linux.md#4-open-it-on-your-laptop) has `ssh` ask for both addresses and end if one is taken.

**Tried with Orchard's own page:** on 2026-12-24, on Ubuntu under WSL with Chromium 161 on the same computer. The link opened "Needs you" from a result in 0.6 seconds, with 170 requests and the live connection of Vite. Fifteen reloads lost nothing. A browser on another computer was not tried.

First planned was a socket with a name in the folder of the try. The program could have found that one, and would have had to be kept from answering there. A pair of sockets that the first process inherits has no name.

## Steps

Each is one small or medium pull request.

1. **Host and page:** the second value, asked for with every request. This helps today, also without the rest. The stand-in above becomes its browser test. The answer to scripts that a stranger left belongs here too. **Done when** the program that got the cookie is told to sign in.
2. **Runner:** a room with one port, and the question who listens. **Done when** each row of the table about ports is a test.
3. **Store, and the project's settings:** the command.
4. **Host:** start, look, stop, clean up. The range of ports. Orchard's own `vite` reads `PORT`. **Done when** one journey on a Mac has everything together: the real sandbox with its closed files, the prepared downloads, the leash and one port. It shows Orchard's own page.
5. **Page:** the tap, the link, the log. The owner gets it only after that journey passes.
6. **Linux:** the way in. First the runner, then the Host with its journey, the page and the guide.

**Done** when a change to Orchard's own page can be seen from its result without a terminal.

## Decided by the project lead

On 2026-12-23:

1. **Nothing of this is offered before step 1 is in.** Steps 2 and 3 can be built meanwhile, because they start nothing.
2. **The program gets only its own port,** not the whole local network that decision 011 allows a check. A program that needs a database or a second server then cannot be tried yet. The whole local network could become a choice of the owner later, with the same words as there.
3. **Linux comes later,** after somebody used it on a Mac. If it is needed first, step 6 comes before step 5.

The present sessions end with the restart that brings step 1, as with every restart. Nothing has to be moved.

## Not chosen

| Instead of this | Why not |
|---|---|
| Only another name, such as `127.0.0.1` or one under `localhost` | The page can go to Orchard's name by itself, see the table |
| No cookie at all, only the value in `localStorage` | One thing less, and a stranger could not sign the owner out. But a script can read that value, and the cookie is what no script can read. With both, a thief needs both. |
| Orchard listens and passes everything on, also on a Mac | The program still needs a port of its own, which the browser reaches directly |
| Orchard opens the port and hands it to the program | Hardly any development server can take it |
| A name for Orchard that nobody can guess | It ends up in a log or a bookmark, and the address gets ugly |
| A private window | Orchard cannot open one, and nobody would remember to |

## Not tried

Safari itself: the WebKit of macOS ran in a small window without the owner's data. Firefox: the one here is from 2021. On Linux, a browser on another computer and one in Windows beside WSL. The sandbox for the tries closed the network like the one for checks but left files open, so Orchard's page in the full sandbox belongs to step 4.
