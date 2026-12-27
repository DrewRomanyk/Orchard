# T3 Code as a runner

This plugin runs one agent in the T3 Code of this computer. It speaks the [runner contract](../../contracts/runner/README.md) and was tried with T3 Code 0.1.17 on a Mac, with a stand-in agent and no model. On December 24 Codex did several real tasks through it, on a second T3 Code.

It is Node 22.13 or newer without packages, like the [extensions](../../extensions/README.md), so there is nothing to build. The lock that ends with its process comes from Node's own SQLite.

## What it does

| Call | In T3 Code |
|---|---|
| `describe` | Lists Codex, Antigravity and Claude. Tidies up projects whose run Orchard has forgotten. |
| `models` | Lists the models that T3 Code shows for an account, with the efforts low, medium and high where it has them |
| `prepare` | Makes a project on the run's folder and a thread without a message. That starts nothing. Gives the project Orchard's tools. |
| `go` | Sends the message into that thread, once |
| `look` | Reads the thread. Before it says `over`, it archives the thread and looks again. |
| `answer` | Answers one open question with one of its options |
| `stop` | Archives all threads of the project, helpers first, ends programs that are left, and says `detached`. Of a run that never started it says `nothing`. |

**When in doubt, it leaves a program, thread or project alone** and says `unknown` or `detached`. The owner's own threads live in the same T3 Code. So a thread of another project, or an answer in a form or with a state that the plugin does not know, stops it before it touches anything.

- **Which model worked:** T3 Code says it for Claude and Antigravity. For Codex it only says which one it asked for, so Orchard shows that one as asked for.
- **Whether somebody wrote to the agent** (`steered`): yes, once a message from T3 Code's app on the web or the phone stands in the thread. No, only at the end: the plugin then reads the whole thread once more, and it has to be one turn without a hole, with nothing in it but Orchard's message and [what only the agent or T3 Code writes](log.mjs). In every other case it is unknown:
  - The agent asked a question or for a permission. T3 Code does not say whether Orchard or somebody answered. In v0.1.17 every request leaves an item in the thread that stays when it is answered, so the last reading also finds one that came and went between two looks. **What it misses:** one that left no item, because a later T3 Code writes none, or because T3 Code crashed between the request and its item.
  - A message came through T3 Code's tools, which Orchard and other agents use too.
  - T3 Code went on with the run by itself, somebody went back to an earlier point, or a message still waited when the run ended.
  - The agent had helpers. Each has a thread of its own that the plugin does not read. It knows them by T3 Code's own words and by any other thread in the run's project, archived or deleted ones too. **What it misses:** a helper that the agent opened in another project, and T3 Code itself does not show as one.
  - There is an item of a kind that the plugin does not know, such as one of a newer T3 Code.
  - The thread cannot be read to its end within three seconds, or the look already took five before that. So a very long thread, by calculation one of about 20,000 items, always ends as unknown. This reading never holds up the answer how the run ended.
- **How T3 Code marks a message** was read in its published source, at the tag [v0.1.17](https://github.com/pingdotgg/t3code/tree/v0.1.17). `packages/contracts/src/orchestrationV2.ts` lists who can write (`user`, `agent`, `system`) and from where (`web`, `mobile`, `mcp`, `provider`, `server`). `packages/client-runtime/src/operations/commands.ts` marks what is sent in the app as `user` and `web`, and `apps/mobile/src/state/threadOutboxDelivery.ts` names `mobile` for a message to a thread. `apps/server/src/orchestration-v2/ProjectionStore.ts` counts positions without a hole. A schedule that a person made carries their mark too, and counts as theirs.
- **T3 Code does not list all models.** It shows some of them. Version 0.1.17 says how many it left out, but no document promises that. So the plugin never says that its list is complete, and the owner can always write another name. The plugin then searches T3 Code for it, and refuses a name that T3 Code does not know.
- **One project for each run,** because T3 Code works only in a project's own folder and gives tools to a whole project. It goes when the folder with the run's notes was deleted. Until then it stays, closed, also if the run never started, because T3 Code deletes a project with threads only by force.
- **A folder that is only out of sight costs nothing.** The plugin acts only if the folder's parent is still the same one and can be read. So Orchard has to leave the parent in place when it deletes the notes. A thread that is still open is closed first, and its project goes at a later `describe`.
- **The run's project belongs to the run.** A thread that you start there yourself ends with it, and goes with the project. But if a closed thread is in it that the plugin never saw open, nothing is deleted, and the project is yours. If you move the run's own thread to another project, it is yours: the plugin leaves it alone. A `stop` then says `unknown`, because its agent may still run.
- **Lost notes start nothing.** If the plugin still knows a project of the run, `prepare` is refused.
- **Archived and deleted threads** are missing from what T3 Code's tools list. The plugin reads them from T3 Code's own database, `userdata/statev2.sqlite`, opened only for reading and only after T3 Code answered. It changes no data. SQLite can still create its two helper files beside it, `-wal` and `-shm`, if they are not there. T3 Code's own process has to have the same files open, and they have to show that the run's thread is closed. So a copy that took the place of the file proves nothing. A backup that was written into the open file is not noticed, see below. Without that proof no thread counts as deleted, no run as one that never started, and no project is deleted.
- **Only this run's thread gets the tools.** A line of shell compares `T3CODE_THREAD_ID` before it starts them. T3 Code's settings hold the path of the token's file, never the token.
- **An archived thread is closed for good.** It takes no message, also none that is still on its way, and T3 Code does not go on with it after a restart.
- **T3 Code may go on by itself** with a run that is not over, after a restart, a limit, or when a helper of the agent is done. It stays the same run with the same turn, and the log says so. While T3 Code waits for a helper or a command in the background, the run is `working`, also if the agent stopped talking. The log names the helper.
- **The sign-in goes only to T3 Code itself.** After the plugin connected and before it sends anything, it looks if the process that T3 Code noted has the other end of this very connection. `lsof` tells this on a Mac, `/proc` on Linux. It keeps that connection, and checks each new one again. What remains: the process is known by its number and the time of its start, as T3 Code noted them.
- **A stop is no success while T3 Code is away.** Orchard asks again. A `look` that finds a stopped run still open closes it too.
- **Programs that are left** are found by the entry `T3CODE_THREAD_ID` in their environment, and ended. A program that only mentions the thread stays, and so does T3 Code itself. On a Mac the system's own Perl reads that entry, because Node cannot. macOS hides the environment of its own programs, such as `sh` and `sleep`. So once `go` began, the answer is `detached` and never `nothing`.

## What it does not protect against

- **Forged notes.** Whoever can write into the run's notes or the plugin's folder already acts as the owner, and the plugin believes what stands there.
- **A thread that starts in the last blink.** The plugin reads the list of threads once more as its last step before `nothing`. If you start a thread in the run's project after that, it was not seen. It is closed when the run's notes are gone.
- **A backup written over T3 Code's open database.** The file stays the same one, so the plugin believes the old state in it, and could delete a project with a thread that the backup does not know. **Close T3 Code before you put back a backup of its data.**
- **The moment before a program is ended.** The plugin looks right before the signal if a process number still belongs to the same program, but the system could give the number away in the instant between.

## Before the first real run

Tried step by step with a second T3 Code 0.1.17 on a Mac, never with the owner's.

1. **Start T3 Code** and sign in to Codex, Antigravity or Claude there.
2. **Start Orchard with the plugin,** `orchard serve --runner runners/t3-code`. On the Agents and plans page, look at what it runs and gets, and agree to it. Before that Orchard does not run it, not even to ask what it offers. After each update of the plugin it asks once again, as with version 0.3.0, which says whether somebody wrote to the agent. The account stays confirmed. Take the plugin and Orchard always from the same build, also when you go back to an older one: an Orchard refuses the answers of a plugin that is newer than itself. Then start the sign-in. `<folder>` is the plugin's own folder, `private/plugins/t3-code` in Orchard's data folder. The Agents and plans page shows the whole command.

   ```sh
   ORCHARD_PLUGIN_DATA=<folder> node --disable-warning=ExperimentalWarning runners/t3-code/sign-in.mjs
   ```

   It prints an address and waits ten minutes.
3. **Get a sign-in code** in a second window. It works for five minutes, and whoever has it can get into your T3 Code, so give it to nobody.

   ```sh
   ~/.t3/bin/t3 auth pairing create --ttl 5m
   ```

   The code stands behind `Token:`.
4. **Open the address in a browser on this computer.** The page says "Agent sign-in" and "Connect Orchard". Go on only if you just started this yourself.
   - Paste the code under "Sign-in code".
   - Choose **Full access** under "What it may do". "Read only" is chosen at first.
   - Press **Approve Full access**.
5. **Look for "Orchard is signed in."** The browser says it, and the first window adds for how many days. If you chose less than Full access, both say that Orchard is not signed in, and nothing is kept. Then start again at step 2.
6. **Confirm the account in Orchard.** The agent has full access to the computer. T3 Code has no weaker mode in which a run could go on without its app.
7. **Decide once about the end of a run.** T3 Code closes the agent's thread, but can't prove that every program it started has ended. Without your yes nothing else starts in that task, also not after a run that went well. With it the next worker may start, and the record says that you accepted it. The Agents and plans page has a button for this. You can take it back there, which holds for runs that start after that.

**What you allow:** the sign-in reaches every project and thread in T3 Code, and can change its settings. It lasts 30 days. After that, or whenever you like, do the same steps again. A new sign-in harms no run that is under way.

**How to take it back:** list the sessions, find the one with `client: Orchard`, and end it by the long name above it. Orchard then says "T3 Code no longer accepts Orchard's sign-in" and can start and stop nothing there. So stop its runs first. **To only take back your yes in Orchard,** use the button on the Agents and plans page. It ends the runs there, and the sign-in stays.

```sh
~/.t3/bin/t3 auth session list
~/.t3/bin/t3 auth session revoke <name>
```

An attempt with less than Full access leaves a session named Orchard in that list too. You can end it the same way.

"Continue threads after restarts" can stay on.

**Who may start Claude is not the plugin's decision.** It offers Claude like the others, and Orchard asks the owner. What is known about Claude in T3 Code 0.1.17: its programs and tool servers carry `T3CODE_THREAD_ID`, it takes an effort, and it brings the owner's setup, all seen in a thread that somebody else started. That it gets the tools of a project was only read in T3 Code's program. Whether its questions arrive as questions was never tried, so `answer` is not offered for it.

## What the contract cannot say yet

- **T3 Code does not tell its clients who is signed in.** The plugin reads that from T3 Code's own files in `caches`. They can be some minutes old, and another version may change them. What it does not know there is `unknown`.
- **Several questions at once** cannot be answered one by one. They show as a `permission` that says to answer in T3 Code. The same holds for a question with several answers.
- **`readable` and `scratch` cannot be kept to.** An agent with full access reads and writes anywhere.
- **`usage_limit` and the other reasons** are read from T3 Code's words, because it gives no code. `resets` is always unknown.

## Tests

The first two start a second copy of T3 Code with data and a port of its own, and never reach the owner's. The other two need no T3 Code: `answers.py` puts a stand-in for its answers in its place. `T3_PROGRAM` names the program if it is not `~/.t3/bin/t3`.

```sh
ORCHARD_RUNNER_BENCH=runners/t3-code/trial/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
mise exec -- uv run --python 3.13.12 --with jsonschema runners/t3-code/trial/cases.py
mise exec -- uv run --python 3.13.12 --with jsonschema runners/t3-code/trial/answers.py
mise exec -- node --disable-warning=ExperimentalWarning --test runners/t3-code/trial/log.test.mjs
```

The full check of this repository runs the last two, and so does `--changed` after a change here. The others need T3 Code. Nine cases of the contract are skipped:

| Case | Why |
|---|---|
| `waiting_is_not_the_end…`, `a_yes_to_one_of_two…` | With full access T3 Code asks for no permission, and its tools cannot decide one. `decide` is not offered. |
| `a_hint_only_reaches…`, `a_hint_answers_no_question` | A message in T3 Code is not bound to a turn and starts one if none runs. `hint` is not offered. |
| `a_room_holds_only…`, `an_orchard_that_has_no_rooms…`, `a_go_waits_until_its_room…`, `a_stop_gets_past_a_go…` | T3 Code runs beside Orchard and not in a room. `room` is not offered. |
| `a_lost_line_about_what_was_sent…` | The plugin cannot see what leaves the computer, and says so in `seesSent`. |

Not tried: Linux, a real Antigravity or Claude through this plugin, and a limit that T3 Code itself resumes. A message from another client stands for that one. Nobody has tried a real message written in T3 Code's app either. That it is marked as one of a person was read in T3 Code's source, and only made-up answers test it.
