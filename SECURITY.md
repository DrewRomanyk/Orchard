# Security

## Report a problem privately

Use [GitHub's form for private reports](https://github.com/DrewRomanyk/Orchard/security/advisories/new). You also reach it from the repository's page: "Security and quality", then "Report a vulnerability". Please open no issue or pull request about it.

Say which commit and system you used, what somebody can do that they should not, and the steps or a test that shows it.

One person looks after Orchard. **There is no promise when you hear back or when something is repaired,** and there is no reward. Only the newest commit gets repairs.

## What counts

Orchard promises that nothing happens without its owner, the person who runs it. A way around that counts, for example:

- **Something starts, is approved, accepted, sent or merged** without the owner's tap or a rule that they made. Also if a tap does something other than what stood on the screen.
- **Somebody gets in** without a link from the terminal: another page, another program's port, a page opened with "Try it", or the panel of an artifact type.
- **A check leaves its sandbox:** it reads the home folder, a sign-in or Orchard's private folder, writes outside its own folders, reaches a network that it was not given, or changes a later check.
- **Text from outside gets power.** A file, a comment, a pull request or an agent's answer makes Orchard act, hides something from the owner before a tap, or runs as a script on the page.
- **A token gets out** into a log, a file, an argument or to the wrong server.
- **A repository is touched** beyond the branches that Orchard adds, or one of its hooks runs.
- **A run on an account that is paid by use** reaches another server on Linux.

## What is known, and does not count by itself

- A program that already runs as you, outside of a sandbox, can read and change Orchard's data.
- Agent tools, plugins and artifact types run as you. A sandbox covers what a tool's commands do, and it is the tool's own. An agent in T3 Code has no sandbox at all.
- The limits that the [runner's notes](crates/runner/README.md) name, such as `/tmp` with Antigravity, the package caches that all projects share, and the open network on a Mac for accounts that are paid by use.
- A fault in an agent tool itself belongs to its maker, unless Orchard sets the tool up wrongly.

If you are not sure, report it.
