# 015 · See a changed page before accepting it

Proposed on 2026-12-23 for [issue 165](https://github.com/DrewRomanyk/Orchard/issues/165), and built on both systems. One other model read this record, but not the parts about the sign-in, who listens, or the sandbox.

With "Try it", Orchard starts the project's own program from exactly the commit of a result and shows a link. This runs code that an agent wrote, and shows its page in the browser where the owner is signed in to Orchard.

## Can such a page use the owner's sign-in?

**It could, whatever name it gets.** A cookie belongs to a name and not to a port. A page at any local name can send its own tab to `orchard.localhost:<its port>`, and from then on its server gets the cookie. This was tried in Chrome 159 and the WebKit of macOS 27.2. `SameSite` stops only the first request.

1. **The cookie alone opens nothing.** This is what protects: signing in gives the page a [second value](004-host-access.md#who-gets-in) that no other port sees.
2. **The program reaches no port but its own,** so a stolen cookie could not even be tried.
3. **Ports of their own,** from 21800 to 21899, on which `orchard serve` refuses to start. So a service worker that stays behind meets no Orchard.
4. **A new name for each try,** `try-<random>.localhost`, in a tab of its own without `opener`.

What is left: the page can sign the owner out, and it can look like Orchard. The address is all that tells them apart.

## Is it the result's own program that answers?

An answer on the port proves nothing: another program can have it first, or take the same number at `::1`.

**On a Mac Orchard asks the system who listens.** That is a look at one moment and no proof. The promise is: **within one look a stranger hides the link and ends the try, and a look that fails gives no link.** Orchard looks before it shows the link, and then every two seconds. Everything that listens on this number has to be a process of this try, at `127.0.0.1` or `::1` only.

- **Between two looks a tab can meet a stranger,** which gets no sign-in that opens anything.
- `nettop` names the process of each port. `netstat` shows an empty list and no error below a program without a developer's signature.
- **A server that detaches itself while its parent ends at once is mostly taken for a stranger,** so the command has to stay in the foreground.
- Two Orchards on one computer can pick the same number at the same moment. Then a try ends.
- On a Mac the number is not always the first free one, so that a browser seldom finds anything there that it knows from before.

## How it works

- **A project has one optional command,** set by the owner: a program, its arguments, the address to open, and one line about what it does not show. It is no check. The port is in `PORT`.
- **It stands with [what the worker shows](019-proof.md),** as a button that opens a dialog. What changes its height there moves no button that decides, and a tap beside the dialog does not close it.
- **A worker can propose the command** with `howToTry` of `finish_phase`, as long as the project has none. Nothing runs it until the owner takes it over with one tap in the project's settings.
- **The tap carries the result, its commit and the command.** Only the owner has it, and nothing starts it by itself. Only a result that waits for the owner can be tried.
- **One at a time in the whole Orchard.** It ends with "Stop", after an hour, when the result is replaced or decided, after two minutes without an answer, and with Orchard. Then its copy is removed.
- **It is never evidence.** It sets no check and is not stored.
- It runs in the [room of a check](../../crates/runner/README.md#checks) with one port and no other local service. A program that needs a database cannot be tried yet.

**A case that has to fail.** The command listens on 5173, whatever `PORT` says, and another program of the owner answers there. The try ends, and no link appears.

**Left out:** phones and other computers, two results side by side, data for the page, programs without a page or with a second port, and a restart when files change.

## Tests that no check can run

Some tests need a browser or a container. So the page also shows a command to copy ([issue 253](https://github.com/DrewRomanyk/Orchard/issues/253)), which fetches exactly this commit into a folder of its own. **Orchard does not run it and adds no branch:** nothing then looks accepted, and `git push --all` sends nothing.

**What runs there reaches everything that the owner can,** and the page says so. The command turns off the hooks in a folder and `core.fsmonitor`. Hooks and filters that the owner's own settings name still run, and if such a filter lies in the project, it is the agent's version. Later git commands in the folder do run hooks.

## Orchard's own page

A whole Orchard from a result would need a second name and a terminal for its link. So it shows the page with its mock, with the line "This shows sample data. A change of the Host is not in it."

## Linux

A check has a network of its own there, which proves whose program it is without asking, but it needs a way in. Orchard itself listens at `127.0.0.1` and `::1` before the program starts. For each connection the first process of the room, which is Orchard's own, makes a new socket and hands it out. A socket belongs to the network where it was made, so it reaches the program and nothing outside. Orchard never hands one in: that was tried, and it does reach a server outside.

- Here it always takes the first free number from 21800, so that somebody who opens Orchard from another computer knows which one to pass on.
- **A tab of an earlier try goes on using the number,** and after a reload shows the program that has it now. The page says to close such tabs. [Issue 457](https://github.com/DrewRomanyk/Orchard/issues/457) is about letting in only the link of this try.
- **Orchard does not look at `Host` or `Origin`,** so another page that is open in the browser can reach the program too, on a Mac as well.
- A program that closes only its sending side, which browsers do not do, is cut off if the server then pauses for more than 10 seconds.
- In WSL, Orchard cannot see a program of Windows on the same number. If a program on the owner's laptop has it, the browser can meet that one in place of the tunnel. So the [guide](../start-on-linux.md#4-open-it-on-your-laptop) has `ssh` ask for both addresses.

**Not tried:** Safari itself, a current Firefox, and a browser on another computer.

## Not chosen

| Instead of this | Why not |
|---|---|
| Only another name, such as `127.0.0.1` | The page can go to Orchard's name by itself |
| No cookie at all, only the value in `localStorage` | A script can read that value, and the cookie is what no script can read. With both, a thief needs both. |
| Orchard listens and passes everything on, also on a Mac | The program still needs a port of its own, which the browser reaches directly |
| Orchard opens the port and hands it to the program | Hardly any development server can take it |
| A name for Orchard that nobody can guess | It ends up in a log or a bookmark |
| A check that runs outside of the sandbox when the owner taps | It would start an agent's code with the owner's rights, and needs its own decision |
