# After version 6

Where Orchard goes, and in which order. The owner agreed to it on December 28, 2026, and changed it on December 29. It is a plan and promises no dates. What works today stands in [where Orchard stands](handoff.md).

**This page has the aim and the stages. The issues have the work,** and their labels say where each belongs: [`v6`](https://github.com/DrewRomanyk/Orchard/labels/v6), [`v7`](https://github.com/DrewRomanyk/Orchard/labels/v7) or [`later`](https://github.com/DrewRomanyk/Orchard/labels/later). An issue is named here only where the order or a decision needs it.

## The aim

**Orchard is built with Orchard, always on, on several machines.** For that the owner first has to be able to decide from a phone.

- **The core stays.** Only the Host decides, each yes is for exactly what was shown, nothing happens twice, and work survives a crash. What is missing is features.
- **One Host leads.** The other machines run a small worker that calls it. Later the Host that leads can be a hosted core, with PostgreSQL.
- **What one sees can be replaced.** Orchard is the part behind it: first comes a native app, then a phone, then an API with versions for other programs.
- **Artifacts go beyond GitHub:** changes, checks, reviews and flags in other systems.

## The stages

### Version 6: one task from the design to the merge

What is left of it stands under [Open](handoff.md#open). Added to it: one whole review loop is played as a test, Claude Code does real work, and a review says whether the change stayed inside the design. The plugins that run agents through other programs go ([#285](https://github.com/DrewRomanyk/Orchard/issues/285)).

### Version 7: one machine, used for real, and open to private setups

- **Real use on one machine:** each built-in tool finishes a real task on Linux. The data can be backed up and brought back, with everything paused. Projects, tasks and their history can be brought in from another tool. Orchard keeps what each run used, and a budget can stop it. There is a native app.
- **More ways to work, each within what the owner approved:** Orchard starts more tools by itself. A step can run on another account and model than the rest of its task, and several reviewers can look at the same commit side by side. The owner can let an agent use helpers of its own, or work without the sandbox.
- **Private setups:** a [bundle](../contracts/bundle/README.md) brings artifact types and extensions, but nothing that runs agents, and one story tests such a setup as a whole. Changes and flags can live in other systems, a step can wait for something outside, and a task can begin in a channel or a queue. A reading says what it is based on and when it was taken.
- **Ready for the next stage:** it is decided how other machines join. The Lead can plan work and start workers.

### Later, in this order

1. **Several machines, with one Host that leads,** on a local or a private network. Machines that stay come first ([#243](https://github.com/DrewRomanyk/Orchard/issues/243)), then those that are made on request ([#244](https://github.com/DrewRomanyk/Orchard/issues/244)). For these a private setup brings a provider of machines, and Orchard runs the agents on them.
2. **A phone,** first over the same private network ([#26](https://github.com/DrewRomanyk/Orchard/issues/26)). After it, Orchard's own work moves into an Orchard that is always on ([#233](https://github.com/DrewRomanyk/Orchard/issues/233)), because that needs the phone.
3. **A hosted core as the Host that leads** ([#15](https://github.com/DrewRomanyk/Orchard/issues/15)), and the API for other programs.
4. **More than one person** ([#246](https://github.com/DrewRomanyk/Orchard/issues/246)).

These stages are cut into versions while version 7 is designed. Only the issues that set the order are named here. [Issue 248](https://github.com/DrewRomanyk/Orchard/issues/248) has all of them as they were agreed on December 28. Where it differs, this page and the labels count. An issue with the label `later` that stands in neither has no place yet.

## Decided, so that nobody has to ask again

- Orchard runs agents only by itself. No plugin starts them, and another tool is added to Orchard itself.
- Nothing runs on a Claude plan unless the owner approved it for that task or action. A Lead alone never starts it. One yes may name several tasks, if it says for each that it runs on that plan ([decision 003](decisions/003-dispatch.md#a-lead-may-start-workers)).
- The Host belongs on a machine that stays awake. Nothing is built for a Host on a computer that sleeps.
- SSH is one way to another machine. It is not the only one, and not the one to design for.
- A hosted core is one that you host yourself first.
- Orchard never believes what is pushed to it from outside. It only takes that as a reason to look for itself.
