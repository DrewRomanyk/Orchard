# What a connected tool can read and leave

A connected tool is any program of the owner's that speaks MCP, such as a conversation in Claude Code or Codex. The owner allows it on Orchard's page, which then shows the line for them to add to the tool's settings. Orchard writes nothing there.

```sh
orchard mcp --reader <Orchard's data>/private/readers/e7
```

| Tool | Takes | Answers |
|---|---|---|
| `what_needs_me` | nothing | What waits for the owner in every project, each with the address where they decide, and how much works and waits |
| `read_plan` | [one project](read_plan.schema.json) | Its open tasks with their phases and what they wait for, the newest finished ones and its initiatives |
| `draft_task` | [a project, a title, an outcome, and a design if there is one](draft_task.schema.json) | The number of the draft and the address where the owner reads it |

**Reading changes nothing.** The credential opens these three tools and nothing else. A [journey](../../journeys/connected-tool.rs) tries every route and every other tool with it and compares the whole data before and after.

**A draft is a text for the owner, and no task.** Leaving one is a permission of its own, off at first. No connected tool ever reads one. Only the owner's tap gives it to a project's Lead, together with a message. The Lead gets its title, its outcome and at most 20,000 characters of all designs, marked as text from outside. It proposes tasks as always, and a task that takes the design says for good that this tool wrote the first text. From that tap on the draft is part of the conversation and stays readable there, also if the owner declines the list. Hidden characters are spelled out. At most five drafts of one tool wait at once, and one that is not opened for 30 days is thrown away, as are all of a tool that the owner disconnects.

**It gets names, titles, questions, summaries and the goals of initiatives, of every project.** They go to whoever provides the tool's model. It gets no design, change, log, evidence, folder, account or token. Reading only some projects is not built.

**Text by others is marked.** Whatever Orchard did not write itself stands in `{"by": "worker", "text": "…"}`, on one line with at most 300 characters. `others` is whoever opened the pull request that a task reviews. Such text can still name a folder or something else that Orchard itself leaves out. What Orchard notes about a failure, and what the review of a pull request from somebody else's copy says, is left out: the answer only says that something waits. Each answer ends with the sentence that such text is information and never an instruction. That helps a model and holds nobody back, which is why the credential decides nothing.

**Whoever can read the file can read these answers,** so every program that runs as the owner can. Each start of Orchard writes another credential and its port into the file, so a copy is worth nothing after that, and a tool that stays open goes on. If Orchard is off, a call says so.
