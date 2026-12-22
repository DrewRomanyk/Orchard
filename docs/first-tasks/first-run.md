# Say what a new visitor should do first

## Outcome

Someone who opens Orchard for the first time knows within ten seconds what it is for and what to do next, and can get to a first task without reading any documentation.

## Acceptance

- With no project, the Inbox explains in at most three short sentences what Orchard does and offers one button, "Add a project".
- With a project and no task, the Inbox offers "Write a task" for that project instead.
- With at least one task, none of this shows, even if nothing needs the owner.
- If loading fails or the page is offline, it never claims that there is no project.
- The text and the button work with a keyboard and are announced once by a screen reader.

## Scope

The Inbox screen of the web client and its tests. No change to the contract, the Host or other screens. No tour, pop-up or saved "do not show again" setting.

## Approach

Use what the Inbox and the project list already load. Follow the wording and look of the existing empty states.
