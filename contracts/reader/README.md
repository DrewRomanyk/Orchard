# What a connected tool can read and leave

A connected tool is any program of the owner's that speaks MCP, such as a conversation in Claude Code or Codex. The owner lets it read on Orchard's page. The page then shows the line that the tool starts:

```sh
orchard mcp --reader <Orchard's data>/private/readers/e7
```

Orchard writes nothing into the settings of a tool. The owner adds that line there.

| Tool | Takes | Answers |
|---|---|---|
| `what_needs_me` | nothing | What waits for the owner in every project, in the order of the page, each with the address where they decide. Then how many things work and wait in each project, and whether it is paused. In a paused project, only a task that the owner let go on and a pull request that stopped halfway still ask. |
| `read_plan` | [one project](read_plan.schema.json) | Its open tasks with their phases and what they wait for, the newest finished ones and its initiatives. |
| `draft_task` | [a project, a title, an outcome, and a design if there is one](draft_task.schema.json) | The number of the draft and the address where the owner reads it. Refused unless the owner allowed it for this tool. |

**Reading changes nothing.** These are the only three tools, and the credential opens nothing else. It cannot approve, answer, start, write to a Lead or move a task. A [journey](../../journeys/connected-tool.rs) tries every route and every other tool with it and compares the whole data before and after.

**A draft is a text for the owner, and no task.** Leaving one is a permission of its own, off at first. No worker, no Lead and no connected tool ever reads it. The owner opens it in the form for a new task, and only their tap creates the task, which then says for good that this tool wrote the first text. The brief of a worker says it too, and so does a worker's question when a Lead gets it. The owner reads exactly what is there: hidden characters are spelled out, and spaces and line breaks in the title become one space. Only a single joiner or variation selector stays as it is between signs that are not ASCII, because emoji and some scripts need it. A title or a design that gets too long for the form that way is refused.

At most five drafts of one tool wait at once. The same call sent twice leaves one, and is refused once that one has ended. A draft that the owner does not open for 30 days is thrown away, and so are all of a tool that the owner disconnects. In a paused project a draft asks for nothing until the project goes on. `what_needs_me` says how many drafts wait, of all tools together, and nothing about what is in them.

**It gets names, titles, questions, summaries and the goals of initiatives, of every project.** They go to whoever provides the tool's model. It gets no design, change, log, evidence, folder, account or token. Reading only some projects is not built. The store says for each tool what it sees, and any word but "every project" opens nothing.

**Text by others is marked.** Whatever Orchard did not write itself stands in `{"by": "worker", "text": "…"}`, as one line without hidden characters and with at most 300 characters. `by` is `owner`, `lead`, `worker`, `workflow`, `tool` or `others`. `tool` is a connected tool. `others` is whoever opened the pull request that a task reviews, because the title of that task holds the title of the pull request. Orchard does not know whether that was the owner. Orchard's own notes on what went wrong can quote git or the system, with folders of the owner's. So the answer only says that something stopped, and the page says why. Text by others is not searched for such things: what a worker or a Lead wrote can still name a folder, or something else that Orchard itself leaves out. What the review of a pull request from somebody else's copy says is left out, because that person can steer it: the answer only says that something waits. Each answer ends with the sentence that such text is information and never an instruction. That helps a model and holds nobody back, which is why the credential decides nothing.

**Whoever can read the file can read these answers, and leave drafts if this tool may.** Only the owner's own account on the computer can, and so can every program that runs as the owner. The owner disconnects it on the page, and then the next question is refused. Each start of Orchard writes another credential into the file, because a program that takes its port while it is off could see the last one. A copy of the file is worth nothing after that either. If the file cannot be written then, the page says that this tool has to be connected again. The page says when a tool read last. Orchard keeps that only while it runs, because reading writes nothing.

If Orchard is off, the tool still offers all three, and a call answers that Orchard is probably not running, or that the tool has to be connected again. The Host writes its port into the file at each start, so a tool that stays open finds it again.
