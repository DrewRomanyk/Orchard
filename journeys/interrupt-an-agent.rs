// Guards rights, tap, data: one tap starts the same agent once at most, for this account and person, and loses no words
// Runs with: start
// In Orchard: yes
//! The owner interrupts an agent at work and gives it their words first: one tap starts the same agent
//! once more, and only if nothing else happened in between. Here is what the store keeps of that, over
//! real connections to one SQLite file. The Host and its agents are stand-ins, and
//! `interrupt-and-go-on.rs` tries it with both.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use desk::*;
use orchard_core::{
    Budget,
    handoff::Blocked,
    lead::Skip,
    limit::Step,
    needs_person::Action,
    same_agent::{Agent, Why},
};
use orchard_store::{
    Aim, Approve, Asks, Away, ChangesShown, Chosen, Dropping, EditsTo, Ending, FateState, Finds,
    Handed, InterruptView, Interrupted, Interrupting, KnownAs, LeadStarted, Left, NeedsAt,
    NewDraft, NewLimitChoice, NewPhase, NewTask, NewWords, Now, Optional, Order, Over, OwnWords,
    Part, PauseShown, Process, Progress, Reach, Receiver, Refusal, RunView, Running, Saving,
    SetAside, StartsShown, Store, TalkShown, Tap, Tapped, Undoes, Until, WaitingWords, Word,
    Worker,
};
use sqlx::Result;

const WORDS: &str = "Stop, use the cache.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Task,
    Lead,
    Thread,
}

const ALL: [Kind; 3] = [Kind::Task, Kind::Lead, Kind::Thread];

/// An agent at work that has its assignment.
struct Scene {
    desk: Desk,
    kind: Kind,
    /// The task, the project or the thread.
    of: String,
    agent: Worker,
}

fn now() -> Interrupting<'static> {
    Interrupting {
        policy: order().policy,
        signed_in: Some("drew"),
    }
}

fn goes_on() -> Interrupted<'static> {
    Interrupted {
        policy: order().policy,
        reach: Reach::HostOnly,
        signed_in: Some("drew"),
        edits: None,
        until: soon(),
    }
}

fn soon() -> Until {
    Until::after(std::time::Duration::from_secs(60))
}

const KIM: Now<'_> = Now {
    keeps: true,
    lists_models: false,
    person: Some("kim"),
    had: Some("best"),
};

fn save(after: i64) -> Saving<'static> {
    Saving {
        after,
        files: "saved",
        note: "",
        handled: &[],
    }
}

impl Scene {
    /// Its agent has a process and nothing else yet.
    async fn before(kind: Kind) -> Result<Self> {
        let desk = Desk::open().await?;
        let (store, project) = (&desk.store, &desk.project);
        let (of, handed) = match kind {
            Kind::Task => {
                let task = desk.ready("Bells").await?;
                let handed = done(desk.start(&task, 0).await?);
                (task, handed)
            }
            Kind::Lead => {
                let lead = store.set_lead(tap(), project, Some("codex"), true, None, None);
                done(lead.await?);
                let shown = TalkShown::default();
                let word = Some(Word::from("Plan it"));
                let wrote = store.write_to_lead(tap(), project, word, shown, "base", order());
                (project.clone(), done(wrote.await?).unwrap())
            }
            Kind::Thread => {
                let start = store.start_thread(tap(), "Why is it slow?", None, "empty", order());
                done(start.await?)
            }
        };
        Self::at_work(desk, kind, of, handed.worker).await
    }

    async fn at_work(desk: Desk, kind: Kind, of: String, agent: Worker) -> Result<Self> {
        let process = Process {
            group: 7,
            started: "then".into(),
        };
        assert!(desk.store.record_process(&agent, &process).await?);
        desk.store.runs_for(&agent, "drew").await?;
        Ok(Self {
            desk,
            kind,
            of,
            agent,
        })
    }

    async fn begin(kind: Kind) -> Result<Self> {
        let scene = Self::before(kind).await?;
        scene.talks(&scene.agent, Agent::First).await?;
        Ok(scene)
    }

    async fn talks(&self, agent: &Worker, expected: Agent) -> Result<()> {
        let store = &self.desk.store;
        let decided = store.decide_agent(agent, KIM, || false).await?.unwrap();
        assert_eq!(decided.agent, expected, "{:?}", self.kind);
        let name = format!("talk {} {}", agent.phase, agent.generation);
        store.name_conversation(agent, &name).await?;
        store.read_its_brief(agent).await
    }

    async fn run(&self) -> Result<RunView> {
        let store = &self.desk.store;
        Ok(match self.kind {
            Kind::Task => {
                let view = store.task("home", &self.of).await?.unwrap();
                view.summary.phases[0].run.clone().unwrap()
            }
            Kind::Lead => {
                let projects = store.projects("home").await?;
                let project = projects.into_iter().find(|one| one.id == self.of);
                project.unwrap().lead.unwrap().run.unwrap()
            }
            Kind::Thread => store.thread("home", &self.of).await?.unwrap().run,
        })
    }

    async fn shown(&self) -> Result<TalkShown> {
        let run = self.run().await?;
        let store = &self.desk.store;
        let lines = match self.kind {
            Kind::Task => vec![],
            Kind::Lead => store.talk_before("home", &self.of, None, 50).await?,
            Kind::Thread => store.thread_before("home", &self.of, None, 50).await?,
        };
        Ok(TalkShown {
            generation: run.generation,
            working: run.ending.is_none() && run.interrupt.is_none(),
            newest: lines.last().map_or(0, |line| line.seq),
            mark: 0,
        })
    }

    async fn says(&self, tap: Tap<'_>, shown: TalkShown, how: Interrupting<'_>) -> Tried {
        self.says_as(tap, shown, how, order()).await
    }

    async fn says_as(
        &self,
        tap: Tap<'_>,
        shown: TalkShown,
        how: Interrupting<'_>,
        order: Order<'_>,
    ) -> Tried {
        let store = &self.desk.store;
        match self.kind {
            Kind::Task => {
                let receiver = Receiver {
                    generation: shown.generation,
                    working: shown.working,
                    outdates: None,
                };
                let phase = &self.agent.phase;
                (store.interrupt_with_note(tap, phase, WORDS, 1, receiver, how)).await
            }
            Kind::Lead => {
                let word = Word::from(WORDS);
                (store.interrupt_lead(tap, &self.of, word, shown, order, how)).await
            }
            Kind::Thread => (store.interrupt_thread(tap, &self.of, WORDS, shown, order, how)).await,
        }
    }

    async fn interrupts(&self) -> Result<()> {
        let stopped = self.says(tap(), self.shown().await?, now()).await?;
        assert_eq!(done(stopped), self.agent);
        Ok(())
    }

    /// Its process is gone, and Orchard looked for what it had not saved.
    async fn is_over(&self, aside: Option<&SetAside>) -> Result<()> {
        let store = &self.desk.store;
        store
            .end_run(&self.agent, Ending::Stopped, "", None)
            .await?;
        store.confirm_stopped(&self.agent).await?;
        store.set_aside(&self.agent, aside).await?;
        Ok(())
    }

    async fn goes_on(&self, now: Interrupted<'_>) -> Result<std::result::Result<Handed, Over>> {
        self.desk.store.start_interrupted(&self.agent, now).await
    }

    /// The owner starts one there with another tap.
    async fn another(&self) -> Result<Worker> {
        let (store, shown) = (&self.desk.store, self.shown().await?);
        let handed = match self.kind {
            Kind::Task => Some(done(self.desk.start(&self.of, 0).await?)),
            Kind::Lead => {
                let wrote = store.write_to_lead(tap(), &self.of, None, shown, "base", order());
                done(wrote.await?)
            }
            Kind::Thread => {
                let finds = Finds {
                    base: "empty",
                    reads: None,
                };
                let wrote = store.write_in_thread(tap(), &self.of, None, shown, finds, order());
                done(wrote.await?)
            }
        };
        Ok(handed.expect("it starts").worker)
    }

    /// What became of the owner's words, and that they are there once.
    async fn fate(&self) -> Result<FateState> {
        let store = &self.desk.store;
        let lines = match self.kind {
            Kind::Task => {
                let view = store.task("home", &self.of).await?.unwrap();
                let phase = &view.phases[0];
                let all = phase.waiting.iter().chain(&phase.taken_up);
                let mut all = all.filter(|note| note.text == WORDS);
                let note = all.next().unwrap();
                assert!(all.next().is_none(), "one note");
                return Ok(note.fate.as_ref().unwrap().state);
            }
            Kind::Lead => store.talk_before("home", &self.of, None, 50).await?,
            Kind::Thread => store.thread_before("home", &self.of, None, 50).await?,
        };
        let mut lines = lines.iter().filter(|line| line.says == WORDS);
        let line = lines.next().expect("the words are there");
        assert!(lines.next().is_none(), "only once");
        Ok(line.fate.as_ref().unwrap().state)
    }

    async fn message(&self) -> Result<i64> {
        let message = "SELECT message FROM interrupts";
        sqlx::query_scalar(message).fetch_one(&self.desk.raw).await
    }

    async fn runs(&self) -> Result<i64> {
        let runs = "SELECT count(*) FROM runs WHERE phase=?";
        let runs = sqlx::query_scalar(runs).bind(&self.agent.phase);
        runs.fetch_one(&self.desk.raw).await
    }

    async fn gets(&self, agent: &Worker) -> Result<Vec<String>> {
        let store = &self.desk.store;
        if self.kind == Kind::Task {
            let batch = store.lease(agent, order().policy).await?.unwrap();
            return Ok(batch.messages.into_iter().map(|one| one.value).collect());
        }
        let talk = store.talk_for_lead(agent, 20).await?.unwrap();
        Ok(talk.lines.into_iter().map(|line| line.says).collect())
    }

    /// Whatever happened, no other run began, nothing will begin, and the words wait.
    async fn nothing_started(&self, over: Over, about: &str) -> Result<()> {
        let about = format!("{:?} {about}", self.kind);
        let again = self.goes_on(goes_on()).await?;
        assert_eq!(again, Err(Over::Overtaken), "{about}: not later either");
        let run = self.run().await?;
        let says = Some(InterruptView::Over(over, String::new()));
        assert_eq!((run.generation, run.interrupt), (1, says), "{about}");
        assert_eq!(self.runs().await?, 1, "{about}");
        assert_eq!(self.fate().await?, FateState::Waits, "{about}");
        assert_eq!(self.desk.store.interrupts("home").await?, [], "{about}");
        Ok(())
    }
}

type Tried = Result<Tapped<Worker>>;

#[tokio::test]
async fn one_tap_lets_the_same_agent_go_on_once_with_the_words() -> Result<()> {
    for kind in ALL {
        let mut scene = Scene::begin(kind).await?;
        let (once, shown) = (named("once"), scene.shown().await?);
        done(scene.says(once, shown, now()).await?);
        let again = scene.says(once, shown, now()).await?;
        assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
        let other = scene.says(tap(), shown, now()).await?;
        assert_eq!(other, Refusal::Outdated.into(), "from another page");
        assert_eq!(scene.fate().await?, FateState::Waits);
        assert_eq!(scene.run().await?.interrupt, Some(InterruptView::GoesOn));
        assert_eq!(scene.runs().await?, 1, "its end is not proven");

        // Orchard ended in between, and the next one finds it.
        scene.desk.restart().await?;
        let store = &scene.desk.store;
        let [waits] = &store.interrupts("home").await?[..] else {
            panic!("one waits");
        };
        assert_eq!((&waits.worker, waits.settled), (&scene.agent, false));
        scene.is_over(None).await?;
        assert!(store.interrupt(&scene.agent).await?.unwrap().settled);
        let handed = scene.goes_on(goes_on()).await?.expect("it goes on");
        assert_eq!(handed.worker.generation, 2);
        let run = scene.run().await?;
        assert_eq!((run.generation, run.interrupt), (2, None));
        assert!(!run.automatic, "the owner's tap started it");

        // Neither the next Orchard nor the same tap finds anything to do.
        assert_eq!(store.interrupts("home").await?, []);
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        let again = scene.says(once, shown, now()).await?;
        assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
        assert_eq!(scene.runs().await?, 2);

        assert!(store.standing(&handed.worker).await?.unwrap().interrupts);
        scene.talks(&handed.worker, Agent::Same).await?;
        let gets = scene.gets(&handed.worker).await?;
        assert_eq!(gets.last().unwrap(), WORDS, "{kind:?}");
        assert_eq!(scene.fate().await?, FateState::Got);
        let limited: i64 =
            sqlx::query_scalar("SELECT count(*) FROM run_deadlines WHERE phase=? AND generation=2")
                .bind(&handed.worker.phase)
                .fetch_one(&scene.desk.raw)
                .await?;
        assert_eq!(limited == 0, kind == Kind::Task, "{kind:?}: its time");
    }
    Ok(())
}

/// Nobody goes on beside an agent that may still be at work, also not later.
#[tokio::test]
async fn without_a_proven_end_nothing_ever_starts() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::NotConfirmed));
        scene.is_over(None).await?;
        scene.nothing_started(Over::NotConfirmed, "no end").await?;

        // Somebody only took the risk that it still runs.
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        let risk = "INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            VALUES ('home',?,1,'then','')";
        let risk = sqlx::query(risk).bind(&scene.agent.phase);
        risk.execute(&scene.desk.raw).await?;
        scene.is_over(None).await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::NotConfirmed));
        scene.nothing_started(Over::NotConfirmed, "a risk").await?;

        // The process is gone, and nobody knows yet what it had not saved.
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        let store = &scene.desk.store;
        store
            .end_run(&scene.agent, Ending::Stopped, "", None)
            .await?;
        store.confirm_stopped(&scene.agent).await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::NotConfirmed));
        scene.nothing_started(Over::NotConfirmed, "edits").await?;
    }
    Ok(())
}

/// What happens between the tap and the end that it waits for.
#[derive(Clone, Copy, Debug)]
enum Between {
    Stops,
    Pauses,
    HoldsTheTask,
    Drops,
    ApprovesAgain,
    TakesBack,
    ChangesTheLead,
    ChangesItBack,
    Refreshes,
    Archives,
}

impl Between {
    async fn happens(self, scene: &Scene) -> Result<()> {
        let (store, project) = (&scene.desk.store, &scene.desk.project);
        let phase = &scene.agent.phase;
        let pauses = async || -> Result<i64> {
            done((store.pause(tap(), project, 0, Running::Stop(&[]))).await?);
            sqlx::query_scalar("SELECT max(number) FROM pauses")
                .fetch_one(&scene.desk.raw)
                .await
        };
        match self {
            Self::Stops => {
                done(store.stop(tap(), phase, 1).await?);
            }
            // It goes on at once, and that brings nothing back.
            Self::Pauses => {
                let pause = pauses().await?;
                done(store.go_on(tap(), project, pause, &[]).await?);
            }
            Self::HoldsTheTask => {
                let held = "INSERT INTO pause_words(pause,space,task,goes_on)
                    SELECT number,space,?,0 FROM pauses";
                let pause = "INSERT INTO pauses(space,project,at,by,ended_at,ended_by)
                    VALUES ('home','other',1,'drew',1,'drew')";
                let mut raw = scene.desk.raw.acquire().await?;
                sqlx::query("PRAGMA foreign_keys=OFF")
                    .execute(&mut *raw)
                    .await?;
                sqlx::query(pause).execute(&mut *raw).await?;
                sqlx::query(held).bind(&scene.of).execute(&mut *raw).await?;
            }
            Self::Archives => {
                let pause = pauses().await?;
                sqlx::query("INSERT INTO archives(pause) VALUES (?)")
                    .bind(pause)
                    .execute(&scene.desk.raw)
                    .await?;
            }
            Self::Drops => {
                let shown = Dropping {
                    publication: 1,
                    result: None,
                    stops: &[],
                    waited_for_by: &[],
                    note: "",
                };
                done(store.drop_task(tap(), &scene.of, shown).await?);
            }
            Self::ApprovesAgain => {
                let shown = Approve {
                    revision: 1,
                    newest: 1,
                    publication: 1,
                    plan: scene.desk.plan(&scene.of).await?.version,
                    accepted: 0,
                    closes: &[],
                    stops: &[],
                    outdates: &[],
                    left_out: None,
                    drafts: None,
                    review: None,
                    optional: &[],
                    rollouts: &[],
                    starts: None,
                    changes: ChangesShown::default(),
                };
                done(store.approve(tap(), &scene.of, shown).await?);
            }
            Self::TakesBack => {
                let message = scene.message().await?;
                let (of, was) = (words(scene), WORDS);
                let change = NewWords {
                    of,
                    message,
                    was,
                    says: None,
                };
                done(store.change_words(tap(), change).await?);
            }
            Self::ChangesTheLead | Self::ChangesItBack => {
                let codex = Some(("codex", true));
                done((store.set_lead(tap(), project, None, false, codex, None)).await?);
                if matches!(self, Self::ChangesItBack) {
                    let back = store.set_lead(tap(), project, Some("codex"), true, None, None);
                    done(back.await?);
                }
            }
            Self::Refreshes => {
                done((store.refresh_lead(tap(), project, scene.shown().await?)).await?);
            }
        }
        Ok(())
    }
}

fn words(scene: &Scene) -> OwnWords<'_> {
    match scene.kind {
        Kind::Task => OwnWords::Note {
            phase: &scene.agent.phase,
            publication: 1,
        },
        Kind::Lead => OwnWords::Lead(&scene.of),
        Kind::Thread => OwnWords::Thread(&scene.of),
    }
}

#[tokio::test]
async fn whatever_overtakes_an_interrupt_ends_it_for_good() -> Result<()> {
    use Between::*;
    use Kind::*;
    for (kind, between, over) in [
        (Task, Stops, Over::Stopped),
        (Lead, Stops, Over::Stopped),
        (Thread, Stops, Over::Stopped),
        (Task, Pauses, Over::Paused),
        (Lead, Pauses, Over::Paused),
        (Task, HoldsTheTask, Over::Paused),
        (Task, Drops, Over::Dropped),
        (Task, ApprovesAgain, Over::NewDesign),
        (Lead, ChangesItBack, Over::LeadChanged),
        (Lead, Refreshes, Over::Refreshed),
    ] {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        between.happens(&scene).await?;
        scene.is_over(None).await?;
        let about = format!("{between:?}");
        assert_eq!(scene.runs().await?, 1, "{about}");
        scene.nothing_started(over, &about).await?;
    }

    // What an archived project or one without a Lead shows is another thing.
    for (kind, between) in [(Task, Archives), (Lead, Archives), (Lead, ChangesTheLead)] {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        between.happens(&scene).await?;
        scene.is_over(None).await?;
        let tried = scene.goes_on(goes_on()).await?;
        assert_eq!(tried, Err(Over::Overtaken), "{kind:?} {between:?}");
        assert_eq!(scene.runs().await?, 1, "{kind:?} {between:?}");
    }

    // Without the words there is nothing to go on for. No agent got them, so they are gone.
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        TakesBack.happens(&scene).await?;
        scene.is_over(None).await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        let over = Some(InterruptView::Over(Over::TakenBack, String::new()));
        assert_eq!(scene.run().await?.interrupt, over, "{kind:?}");
        assert_eq!(scene.runs().await?, 1);
    }
    Ok(())
}

/// Where a person starts every agent, the owner's tap on this one is such a start. A setting that is newer than
/// the tap ends its right, like every other word of theirs, and the page has its sentence.
#[tokio::test]
async fn a_newer_word_that_starts_need_a_person_ends_an_interrupt() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        let kept = store.always_needs_person(tap(), NeedsAt::Space, Action::Start);
        done(kept.await?);
        scene.interrupts().await?;
        // Neither another action nor another project has to do with it.
        let kept = store.always_needs_person(tap(), NeedsAt::Space, Action::Merge);
        done(kept.await?);
        let other = new_project(store).await?;
        let kept = store.always_needs_person(tap(), NeedsAt::Project(&other), Action::Start);
        done(kept.await?);
        scene.is_over(None).await?;
        let next = scene.goes_on(goes_on()).await?.unwrap().worker;
        assert_eq!(store.start_is_kept(&next).await?, None, "{kind:?}");
        assert_eq!(scene.runs().await?, 2, "{kind:?}");

        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        // Only the one of the whole space can reach a thread, which is in no project.
        let here = match kind {
            Kind::Thread => NeedsAt::Space,
            _ => NeedsAt::Project(&scene.desk.project),
        };
        let number = done(
            store
                .always_needs_person(tap(), here, Action::Start)
                .await?,
        );
        scene.is_over(None).await?;
        let tried = scene.goes_on(goes_on()).await?;
        if kind == Kind::Thread {
            assert!(tried.is_ok(), "a thread only starts by a tap");
            continue;
        }
        assert_eq!(tried, Err(Over::Overtaken), "{kind:?}");
        let Some(InterruptView::Over(Over::Refused, says)) = scene.run().await?.interrupt else {
            panic!("{kind:?} went on");
        };
        assert!(says.contains("always needs a person"), "{says}");
        assert_eq!(scene.fate().await?, FateState::Waits, "{kind:?}");
        // Ending the setting brings nothing back.
        let ended = store.needs_no_person(tap(), here, number, (&[], &[]));
        done(ended.await?);
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        assert_eq!(scene.runs().await?, 1, "{kind:?}");
    }
    Ok(())
}

/// The owner says that a person starts every agent in an initiative, after they interrupted this one, and then
/// moves its task there. An older word than the tap does not stop it, as with an answer.
#[tokio::test]
async fn a_newer_word_of_the_initiative_that_the_task_moves_into_ends_an_interrupt() -> Result<()> {
    for is_newer in [false, true] {
        let scene = Scene::begin(Kind::Task).await?;
        let (store, project) = (&scene.desk.store, &scene.desk.project);
        let aim = Aim {
            name: "Quiet nights",
            goal: "Nothing rings at night.",
            reached_when: "",
            wanted_by: None,
        };
        let to = done(store.create_initiative(tap(), project, aim).await?);
        let there = NeedsAt::Initiative(&to);
        if !is_newer {
            let kept = store.always_needs_person(tap(), there, Action::Start);
            done(kept.await?);
        }
        scene.interrupts().await?;
        if is_newer {
            let kept = store.always_needs_person(tap(), there, Action::Start);
            done(kept.await?);
        }
        done(store.move_task(tap(), &scene.of, None, Some(&to)).await?);
        scene.is_over(None).await?;
        let begins = scene.goes_on(goes_on()).await?.is_ok();
        assert_eq!(begins, !is_newer, "the word is newer: {is_newer}");
    }
    Ok(())
}

/// The owner can approve the design without the step whose agent they interrupted. The step is off then, also
/// for whoever still looks after the interrupt. That it is on again starts nothing.
#[tokio::test]
async fn an_interrupt_ends_with_the_step_that_is_switched_off() -> Result<()> {
    const LOOK: &str = "Look around";
    let desk = Desk::open().await?;
    let step = |name| NewPhase {
        name,
        purpose: "",
        proof: "",
        read_only: false,
        review: false,
        part_of: None,
        parallel: false,
        shares_agent: false,
        designs: false,
        skills: &[],
    };
    let new = NewTask {
        project: &desk.project,
        title: "Bells",
        outcome: "",
        design: "",
        workflow: "feature",
        snapshot: "{}",
        phases: &[step(LOOK), step("Build")],
        initiative: None,
        optional: &[Optional {
            part: Part::Step,
            name: LOOK.into(),
            worth: "Sometimes.".into(),
        }],
        advice: &[],
    };
    let task = done(desk.store.create_task(tap(), new, None).await?);
    let approves = async |desk: &Desk, publication: i64, on: bool| -> Result<()> {
        let optional = [Chosen {
            part: Part::Step,
            name: LOOK.into(),
            on,
        }];
        let shown = Approve {
            revision: 1,
            newest: 1,
            publication,
            plan: desk.plan(&task).await?.version,
            accepted: 0,
            closes: &[],
            stops: &[],
            outdates: &[],
            left_out: None,
            review: None,
            starts: None,
            drafts: None,
            optional: &optional,
            rollouts: &[],
            changes: ChangesShown::default(),
        };
        done(desk.store.approve(tap(), &task, shown).await?);
        Ok(())
    };
    approves(&desk, 0, true).await?;
    let agent = done(desk.start(&task, 0).await?).worker;
    let scene = Scene::at_work(desk, Kind::Task, task.clone(), agent).await?;
    scene.talks(&scene.agent, Agent::First).await?;
    scene.interrupts().await?;
    let store = &scene.desk.store;
    assert_eq!(store.interrupts("home").await?.len(), 1);

    approves(&scene.desk, 1, false).await?;
    assert_eq!(store.interrupts("home").await?, []);
    assert_eq!(store.interrupt(&scene.agent).await?, None, "nobody waits");
    scene.is_over(None).await?;
    assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
    store.interrupt_is_over(&scene.agent).await?;

    approves(&scene.desk, 2, true).await?;
    scene.nothing_started(Over::NewDesign, "on again").await
}

/// Another tap can be there first, and that one started an agent with the words.
#[tokio::test]
async fn whoever_starts_first_is_the_only_one() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        scene.another().await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        assert_eq!(scene.runs().await?, 2, "{kind:?}");
        assert_eq!(store.interrupts("home").await?, []);
    }

    // Two that look at the same moment.
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        let (one, other) = tokio::join!(scene.goes_on(goes_on()), scene.goes_on(goes_on()));
        let started = [one?, other?].iter().filter(|one| one.is_ok()).count();
        assert_eq!((started, scene.runs().await?), (1, 2), "{kind:?}");
    }
    Ok(())
}

/// The account, whoever is signed in there and what it may spend are looked at again right before.
#[tokio::test]
async fn the_tap_covers_this_account_and_this_person_only() -> Result<()> {
    for kind in ALL {
        for (now, over) in [(Some("robin"), Over::SignedIn), (None, Over::SignedIn)] {
            let scene = Scene::begin(kind).await?;
            scene.interrupts().await?;
            scene.is_over(None).await?;
            let now = Interrupted {
                signed_in: now,
                ..goes_on()
            };
            assert_eq!(scene.goes_on(now).await?, Err(over));
            scene.nothing_started(over, "another person").await?;
        }

        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        let store = &scene.desk.store;
        let spent = store.set_budget(tap(), "codex", Budget::Spent, Budget::NoLimit);
        done(spent.await?);
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Refused));
        scene.nothing_started(Over::Refused, "spent").await?;

        // It found the limit with its last words. The owner stopped it, so what they chose for a limit
        // does not start it after the reset either.
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        let reset = NewLimitChoice {
            step: Step::Reset,
            onto: "codex",
            asks: &Asks::NOTHING,
            person: Some("drew"),
            onto_person: Some("drew"),
            known: KnownAs::default(),
        };
        sqlx::query("UPDATE accounts SET balanced=1")
            .execute(&scene.desk.raw)
            .await?;
        let first = StartsShown::default();
        done((store.choose_at_limit(tap(), "codex", first, Some(reset))).await?);
        scene.interrupts().await?;
        let until = Some(4_102_444_800);
        store
            .end_run(&scene.agent, Ending::Failed, "", until)
            .await?;
        scene.is_over(None).await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Limit));
        scene.nothing_started(Over::Limit, "limit").await?;
        let follows: i64 = sqlx::query_scalar("SELECT count(*) FROM after_limits")
            .fetch_one(&scene.desk.raw)
            .await?;
        assert_eq!(follows, 0, "{kind:?}: nor after the reset");
    }

    // Whoever comes back the next day does not expect that an agent starts by itself.
    for (minutes, tried) in [(59, None), (61, Some(Over::TooLate))] {
        let scene = Scene::begin(Kind::Task).await?;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        let then =
            "UPDATE interrupts SET at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||?||' minutes')";
        let then = sqlx::query(then).bind(minutes);
        then.execute(&scene.desk.raw).await?;
        assert_eq!(scene.goes_on(goes_on()).await?.err(), tried);
        if let Some(over) = tried {
            scene.nothing_started(over, "the next day").await?;
        }
    }

    // Claude always says who is signed in. Without that nobody knows whose plan pays.
    let scene = Scene::begin(Kind::Thread).await?;
    let raw = &scene.desk.raw;
    let claude = "UPDATE accounts SET kind='claude'";
    sqlx::query(claude).execute(raw).await?;
    sqlx::query("UPDATE runs SET signed_in=NULL")
        .execute(raw)
        .await?;
    let nobody = Interrupting {
        signed_in: None,
        ..now()
    };
    let refused = scene.says(tap(), scene.shown().await?, nobody).await?;
    assert_eq!(refused, Refusal::SomebodyElse.into());
    Ok(())
}

/// Whoever could not go on is not stopped, and the words are still the owner's to send another way.
#[tokio::test]
async fn an_agent_that_could_not_go_on_is_not_stopped() -> Result<()> {
    let is_at_work = async |scene: &Scene, tried: Tried, why: Refusal| -> Result<()> {
        assert_eq!(tried?, why.clone().into(), "{:?}", scene.kind);
        let run = scene.run().await?;
        assert_eq!((run.ending, run.interrupt), (None, None), "{why:?}");
        let active = "SELECT state='active' FROM workers WHERE phase=?";
        let active = sqlx::query_scalar(active).bind(&scene.agent.phase);
        assert!(active.fetch_one(&scene.desk.raw).await?, "{why:?}");
        let kept = "SELECT (SELECT count(*) FROM lead_messages WHERE says=?1)
            +(SELECT count(*) FROM thread_messages WHERE says=?1)
            +(SELECT count(*) FROM events WHERE value=?1)";
        let kept: i64 = sqlx::query_scalar(kept)
            .bind(WORDS)
            .fetch_one(&scene.desk.raw)
            .await?;
        assert_eq!(kept, 0, "{why:?}");
        Ok(())
    };
    for kind in ALL {
        // Nothing of its conversation is there yet, or it has not even read what it is for.
        let scene = Scene::before(kind).await?;
        let shown = scene.shown().await?;
        let tried = scene.says(tap(), shown, now()).await;
        is_at_work(&scene, tried, Refusal::NothingToGoOn).await?;
        let store = &scene.desk.store;
        store.decide_agent(&scene.agent, KIM, || false).await?;
        store.name_conversation(&scene.agent, "a talk").await?;
        let tried = scene.says(tap(), shown, now()).await;
        is_at_work(&scene, tried, Refusal::NothingToGoOn).await?;
        store.read_its_brief(&scene.agent).await?;

        let robin = Interrupting {
            signed_in: Some("robin"),
            ..now()
        };
        let tried = scene.says(tap(), shown, robin).await;
        is_at_work(&scene, tried, Refusal::SomebodyElse).await?;
        let mut closed = now();
        closed.policy.grant_active = false;
        let tried = scene.says(tap(), shown, closed).await;
        is_at_work(&scene, tried, Refusal::Handoff(Blocked::Denied)).await?;

        // Another run on the same account found its limit.
        let other = store.start_thread(tap(), "Hi", None, "empty", order());
        let (_, other) = done(other.await?);
        let until = Some(4_102_444_800);
        store
            .end_run(&other.worker, Ending::Failed, "", until)
            .await?;
        let tried = scene.says(tap(), shown, now()).await;
        is_at_work(&scene, tried, Refusal::AtLimit).await?;
        // To stop it is still possible, also there.
        Between::Stops.happens(&scene).await?;
    }

    // In a paused project it may finish what it is at, and nothing begins but by a tap for that.
    for kind in [Kind::Task, Kind::Lead] {
        let scene = Scene::begin(kind).await?;
        let paused = (scene.desk.store).pause(tap(), &scene.desk.project, 0, Running::MayFinish);
        done(paused.await?);
        let tried = scene.says(tap(), scene.shown().await?, now()).await;
        is_at_work(&scene, tried, Refusal::Handoff(Blocked::Paused)).await?;
    }
    Ok(())
}

/// It ended by itself a moment before the tap. Then the words mean something else, and the page still
/// has them.
#[tokio::test]
async fn an_agent_that_was_done_already_is_not_started_again() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let shown = scene.shown().await?;
        let store = &scene.desk.store;
        if kind != Kind::Task {
            scene.gets(&scene.agent).await?;
            let reply = store.reply_to_owner(&scene.agent, "a", shown.newest, "Yes");
            reply.await?;
            let done = store.finish_lead(&scene.agent, save(0)).await?;
            assert!(matches!(done, Progress::Saved(_)));
        } else {
            store.finish(&scene.agent, save(0), "", &[], None).await?;
        }
        let tried = scene.says(tap(), shown, now()).await?;
        assert_eq!(tried, Refusal::Outdated.into(), "{kind:?}");
        let tried = scene.says(tap(), scene.shown().await?, now()).await?;
        assert_eq!(tried, Refusal::Outdated.into(), "{kind:?}: a new page");
        assert_eq!(scene.runs().await?, 1);
        assert_eq!(store.interrupts("home").await?, []);
    }
    Ok(())
}

#[tokio::test]
async fn what_the_agent_had_not_saved_goes_on_with_it() -> Result<()> {
    let aside = SetAside {
        reference: "refs/aside".into(),
        files: 2,
    };
    for kind in ALL {
        let begin = async || -> Result<Scene> {
            let scene = Scene::begin(kind).await?;
            if kind == Kind::Task {
                scene.desk.store.save(&scene.agent, save(0)).await?;
            }
            scene.interrupts().await?;
            scene.is_over(Some(&aside)).await?;
            Ok(scene)
        };
        let edits = Interrupted {
            edits: Some("edits"),
            ..goes_on()
        };
        let scene = begin().await?;
        let store = &scene.desk.store;
        let waits = store.interrupt(&scene.agent).await?.unwrap();
        if kind == Kind::Thread {
            // Nothing in the folder of a thread is ever kept.
            assert_eq!(waits.edits, 0);
            assert!(scene.goes_on(goes_on()).await?.is_ok());
            continue;
        }
        assert_eq!(waits.edits, 2, "{kind:?}");
        assert_eq!(scene.run().await?.edits_to, Some(EditsTo::Next), "{kind:?}");
        let handed = scene.goes_on(edits).await?.unwrap();
        assert_eq!(handed.files, "edits");
        if kind == Kind::Task {
            let task = store.task("home", &scene.of).await?.unwrap();
            let before = &task.phases[0].runs[1];
            let went_on = (before.set_aside.as_ref(), before.edits_to);
            let next = EditsTo::Run(handed.worker.generation);
            assert_eq!(went_on, (Some(&aside), Some(next)));
            assert_eq!(before.interrupt, None);
        }
        let standing = store.standing(&handed.worker).await?.unwrap();
        assert_eq!((&*standing.files, standing.after), ("edits", handed.after));
        let next = store.save(&handed.worker, save(handed.after)).await?;
        assert_eq!(next, Progress::Saved(handed.after + 1));

        // Whoever does not have them would lose them without a word.
        let scene = begin().await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Edits));
        scene.nothing_started(Over::Edits, "without them").await?;
        assert_eq!(scene.run().await?.edits_to, None, "nobody gets them now");
        let scene = begin().await?;
        scene.desk.store.record_kept(&scene.agent).await?;
        assert_eq!(scene.goes_on(edits).await?, Err(Over::Edits));
        scene
            .nothing_started(Over::Edits, "not all of them")
            .await?;
    }
    Ok(())
}

/// It begins with untouched files each time. What it wrote stays aside, and nobody says that it goes along.
#[tokio::test]
async fn a_step_that_only_reads_goes_on_without_what_it_wrote() -> Result<()> {
    let scene = Scene::begin(Kind::Task).await?;
    let store = &scene.desk.store;
    let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE id=?");
    reads
        .bind(&scene.agent.phase)
        .execute(&scene.desk.raw)
        .await?;
    scene.interrupts().await?;
    let aside = SetAside {
        reference: "refs/aside".into(),
        files: 1,
    };
    scene.is_over(Some(&aside)).await?;
    let run = scene.run().await?;
    assert_eq!(run.interrupt, Some(InterruptView::GoesOn));
    assert_eq!((run.set_aside.as_ref(), run.edits_to), (Some(&aside), None));
    assert!(scene.goes_on(goes_on()).await?.is_ok());
    let task = store.task("home", &scene.of).await?.unwrap();
    let before = &task.phases[0].runs[1];
    assert_eq!(
        (before.set_aside.as_ref(), before.edits_to),
        (Some(&aside), None)
    );
    Ok(())
}

/// The tap was for the agent that the owner saw at work. A new one in its place would be a surprise.
#[tokio::test]
async fn a_new_agent_never_takes_over_in_silence() -> Result<()> {
    for kind in ALL {
        let begin = async || -> Result<(Scene, Worker)> {
            let scene = Scene::begin(kind).await?;
            scene.interrupts().await?;
            scene.is_over(None).await?;
            let next = scene.goes_on(goes_on()).await?.unwrap().worker;
            Ok((scene, next))
        };
        let robin = Now {
            person: Some("robin"),
            ..KIM
        };
        let (scene, next) = begin().await?;
        let store = &scene.desk.store;
        let decided = store.decide_agent(&next, robin, || false).await?.unwrap();
        assert_eq!(decided.agent, Agent::New(Why::OtherPerson));
        assert_eq!(decided.conversation, None);
        let run = scene.run().await?;
        assert_eq!(run.agent, None, "no page says that a new one took over");

        let (scene, next) = begin().await?;
        let store = &scene.desk.store;
        scene.talks(&next, Agent::Same).await?;
        let anew = store.begin_anew(&next, Why::Stuck, KIM, || false).await?;
        assert_eq!(anew, None);
    }
    Ok(())
}

/// A Lead and a thread begin anew each time. Their conversation is there only for an interrupt.
#[tokio::test]
async fn the_conversation_of_a_lead_and_a_thread_goes_with_its_run() -> Result<()> {
    for kind in [Kind::Lead, Kind::Thread] {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        assert_eq!(store.finished_conversations("home").await?, []);
        scene.is_over(None).await?;
        assert_eq!(store.finished_conversations("home").await?.len(), 1);

        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        assert_eq!(store.finished_conversations("home").await?, []);
        let next = scene.goes_on(goes_on()).await?.unwrap().worker;
        assert_eq!(store.finished_conversations("home").await?, []);
        scene.talks(&next, Agent::Same).await?;
        let next = Scene {
            agent: next,
            ..scene
        };
        next.is_over(None).await?;
        let store = &next.desk.store;
        assert_eq!(store.finished_conversations("home").await?.len(), 1);
        // The tap was for that one run. The next one begins anew, as each of these does.
        let later = next.another().await?;
        next.desk.store.runs_for(&later, "drew").await?;
        next.talks(&later, Agent::First).await?;

        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        done(store.stop(tap(), &scene.agent.phase, 1).await?);
        assert_eq!(store.finished_conversations("home").await?.len(), 1);
    }
    Ok(())
}

/// The words that wait can still change, and the agent gets only the last ones.
#[tokio::test]
async fn the_words_can_change_until_the_agent_goes_on() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        let mut was = WORDS;
        for says in ["Use the disk.", "Use nothing."] {
            let change = NewWords {
                of: words(&scene),
                message: scene.message().await?,
                was,
                says: Some(says),
            };
            done(store.change_words(tap(), change).await?);
            was = says;
        }
        scene.is_over(None).await?;
        let next = scene.goes_on(goes_on()).await?.unwrap().worker;
        let gets = scene.gets(&next).await?;
        assert_eq!(gets.last().unwrap(), "Use nothing.", "{kind:?}");
        assert!(
            !gets
                .iter()
                .any(|one| one == WORDS || one == "Use the disk.")
        );

        // The last wording can be taken back too.
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        scene.interrupts().await?;
        for says in [Some("Use the disk."), None] {
            let was = says.map_or("Use the disk.", |_| WORDS);
            let change = NewWords {
                of: words(&scene),
                message: scene.message().await?,
                was,
                says,
            };
            done(store.change_words(tap(), change).await?);
        }
        scene.is_over(None).await?;
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        assert_eq!(scene.runs().await?, 1);
    }
    Ok(())
}

impl Scene {
    /// Words that wait in line, and their number.
    async fn queues(&self) -> Result<i64> {
        let (store, shown) = (&self.desk.store, self.shown().await?);
        match self.kind {
            Kind::Task => {
                let receiver = Receiver {
                    generation: shown.generation,
                    working: shown.working,
                    outdates: None,
                };
                done((store.note(tap(), &self.agent.phase, WORDS, 1, receiver)).await?);
            }
            Kind::Lead => {
                let word = Some(Word::from(WORDS));
                let wrote = store.write_to_lead(tap(), &self.of, word, shown, "base", order());
                assert_eq!(done(wrote.await?), None);
            }
            Kind::Thread => {
                let finds = Finds {
                    base: "empty",
                    reads: None,
                };
                let words = Some(WORDS);
                let wrote = store.write_in_thread(tap(), &self.of, words, shown, finds, order());
                assert_eq!(done(wrote.await?), None);
            }
        }
        let newest = match self.kind {
            Kind::Task => "SELECT max(id) FROM deliveries",
            Kind::Lead => "SELECT max(seq) FROM lead_messages",
            Kind::Thread => "SELECT max(seq) FROM thread_messages",
        };
        sqlx::query_scalar(newest).fetch_one(&self.desk.raw).await
    }

    fn waiting(&self, message: i64) -> WaitingWords<'_> {
        WaitingWords {
            of: words(self),
            message,
            was: WORDS,
            generation: self.agent.generation,
        }
    }
}

/// The owner first let the words wait, and then thinks better of it.
#[tokio::test]
async fn words_that_wait_already_can_interrupt_too() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        let message = scene.queues().await?;
        let (once, with) = (named("once"), scene.waiting(message));
        let stopped = store.interrupt_with_waiting(once, with, now()).await?;
        assert_eq!(done(stopped), scene.agent, "{kind:?}");
        let again = store.interrupt_with_waiting(once, with, now()).await?;
        assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
        let other = store.interrupt_with_waiting(tap(), with, now()).await?;
        assert_eq!(other, Refusal::Outdated.into(), "from another page");
        assert_eq!(scene.message().await?, message, "no second message");
        assert_eq!(scene.run().await?.interrupt, Some(InterruptView::GoesOn));
        assert_eq!(scene.runs().await?, 1, "its end is not proven");

        scene.is_over(None).await?;
        let next = scene.goes_on(goes_on()).await?.expect("it goes on").worker;
        scene.talks(&next, Agent::Same).await?;
        let gets = scene.gets(&next).await?;
        assert_eq!(gets.last().unwrap(), WORDS, "{kind:?}");
        assert_eq!(scene.fate().await?, FateState::Got);
        assert_eq!(scene.goes_on(goes_on()).await?, Err(Over::Overtaken));
        assert_eq!(scene.runs().await?, 2);

        // By then an agent has them, so they stop nobody any more.
        let with = WaitingWords {
            generation: 2,
            ..with
        };
        let late = store.interrupt_with_waiting(tap(), with, now()).await?;
        assert_eq!(late, Refusal::AlreadyGiven.into(), "{kind:?}");
        assert_eq!(scene.run().await?.interrupt, None, "{kind:?}");
    }
    Ok(())
}

/// Whatever is different from what was on screen, or could not go on, leaves the agent at work and the words
/// in line.
#[tokio::test]
async fn waiting_words_interrupt_only_what_was_on_screen() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        let message = scene.queues().await?;
        let right = scene.waiting(message);
        let elsewhere = match kind {
            Kind::Task => OwnWords::Note {
                phase: &scene.agent.phase,
                publication: 2,
            },
            Kind::Lead => OwnWords::Lead("elsewhere"),
            Kind::Thread => OwnWords::Thread("elsewhere"),
        };
        let approval = match kind {
            Kind::Task => Refusal::Outdated,
            _ => Refusal::Missing,
        };
        let mut closed = now();
        closed.policy.grant_active = false;
        let robin = Interrupting {
            signed_in: Some("robin"),
            ..now()
        };
        let other_words = WaitingWords {
            was: "Use the disk.",
            ..right
        };
        let other_run = WaitingWords {
            generation: 2,
            ..right
        };
        let other_place = WaitingWords {
            of: elsewhere,
            ..right
        };
        for (with, how, why) in [
            (scene.waiting(message + 90), now(), Refusal::Missing),
            (other_words, now(), Refusal::Outdated),
            (other_run, now(), Refusal::Outdated),
            (other_place, now(), approval),
            (right, robin, Refusal::SomebodyElse),
            (right, closed, Refusal::Handoff(Blocked::Denied)),
        ] {
            let tried = store.interrupt_with_waiting(tap(), with, how).await?;
            assert_eq!(tried, why.clone().into(), "{kind:?} {with:?}");
            let run = scene.run().await?;
            assert_eq!((run.ending, run.interrupt), (None, None), "{with:?}");
            assert!(store.standing(&scene.agent).await?.is_some(), "{with:?}");
            assert_eq!(scene.fate().await?, FateState::Waits, "{kind:?} {why:?}");
        }

        // Taken back, they interrupt nobody either.
        let back = NewWords {
            of: words(&scene),
            message,
            was: WORDS,
            says: None,
        };
        done(store.change_words(tap(), back).await?);
        let tried = store.interrupt_with_waiting(tap(), right, now()).await?;
        assert_eq!(tried, Refusal::Outdated.into(), "{kind:?}");

        // Nor does it once the owner stopped the agent.
        let scene = Scene::begin(kind).await?;
        let message = scene.queues().await?;
        Between::Stops.happens(&scene).await?;
        let with = scene.waiting(message);
        let tried = (scene.desk.store).interrupt_with_waiting(tap(), with, now());
        assert_eq!(tried.await?, Refusal::Outdated.into(), "{kind:?}");
        assert_eq!(scene.desk.store.interrupts("home").await?, []);

        // A note that says why the owner decided something stays with that decision. A Lead or an agent of a
        // thread whose time is up ends without going on.
        let scene = Scene::begin(kind).await?;
        let message = scene.queues().await?;
        let past = match kind {
            Kind::Task => {
                "UPDATE events SET key='r-1' WHERE seq=(SELECT seq FROM deliveries WHERE id=?)"
            }
            _ => "UPDATE runs SET started_at='2026-01-01T00:00:00Z' WHERE ?>0",
        };
        let past = sqlx::query(past).bind(message).execute(&scene.desk.raw);
        past.await?;
        let with = scene.waiting(message);
        let tried = (scene.desk.store).interrupt_with_waiting(tap(), with, now());
        assert_eq!(tried.await?, Refusal::Outdated.into(), "{kind:?}");
        assert_eq!(scene.run().await?.interrupt, None, "{kind:?}");
        assert_eq!(scene.desk.store.interrupts("home").await?, []);
    }
    Ok(())
}

/// The same Lead goes on with the questions that it had. If it does not, the owner has them.
#[tokio::test]
async fn an_interrupted_lead_keeps_its_questions() -> Result<()> {
    for goes in [true, false] {
        let scene = Scene::begin(Kind::Lead).await?;
        let (desk, store) = (&scene.desk, &scene.desk.store);
        // Otherwise no question ever goes to a Lead.
        done(store.set_balanced(tap(), "codex", true, false).await?);
        let task = desk.ready("Bells").await?;
        let question = desk.ask(&task).await?;
        scene.gets(&scene.agent).await?;
        let batch = store.lease(&scene.agent, order().policy).await?.unwrap();
        assert_eq!(batch.messages.len(), 1, "its question");
        let with_lead = async || -> Result<bool> {
            sqlx::query_scalar("SELECT with_lead FROM requests WHERE id=?")
                .bind(&question)
                .fetch_one(&desk.raw)
                .await
        };
        scene.interrupts().await?;
        // One that comes now waits for it, and starts no other one.
        let other = desk.ready("Doors").await?;
        desk.ask(&other).await?;
        scene.is_over(None).await?;
        assert!(with_lead().await?);
        let start = async || {
            let (policy, reach) = (order().policy, Reach::HostOnly);
            (store.start_lead("home", &scene.of, "base", policy, reach)).await
        };
        assert_eq!(start().await?, LeadStarted::Busy);
        // Nor does it matter why a new one would not start, such as too little left on its account.
        let none = store.lead_does_not_start("home", &scene.of, Skip::KeepsRest);
        none.await?;
        assert!(with_lead().await?);
        if goes {
            let next = scene.goes_on(goes_on()).await?.unwrap().worker;
            let batch = store.lease(&next, order().policy).await?.unwrap();
            assert_eq!(batch.messages.len(), 2);
            continue;
        }
        done(store.stop(tap(), &scene.agent.phase, 1).await?);
        let left = store.interrupts("home").await?;
        assert_eq!(left.len(), 1, "also after a restart");
        assert!(left[0].is_over);
        store.interrupt_is_over(&scene.agent).await?;
        assert!(!with_lead().await?);
        scene.nothing_started(Over::Stopped, "questions").await?;
    }
    Ok(())
}

/// A question that it had for almost too long goes to the owner, and takes no time from their words.
#[tokio::test]
async fn an_old_question_leaves_the_lead_time_for_the_words() -> Result<()> {
    let scene = Scene::begin(Kind::Lead).await?;
    let (desk, store) = (&scene.desk, &scene.desk.store);
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let task = desk.ready("Bells").await?;
    let question = desk.ask(&task).await?;
    let batch = store.lease(&scene.agent, order().policy).await?.unwrap();
    assert_eq!(batch.messages.len(), 1, "its question");
    scene.interrupts().await?;
    scene.is_over(None).await?;
    sqlx::query("UPDATE requests SET lead_deadline=unixepoch()+1 WHERE id=?")
        .bind(&question)
        .execute(&desk.raw)
        .await?;
    let next = scene.goes_on(goes_on()).await?.unwrap().worker;
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    let batch = store.lease(&next, order().policy).await?;
    let batch = batch.expect("it still works");
    assert_eq!(batch.messages.len(), 0, "the owner has it now");
    assert_eq!(scene.gets(&next).await?.last().unwrap(), WORDS);
    Ok(())
}

/// The owner opened earlier work again, which ends what its phases were at.
#[tokio::test]
async fn work_that_is_undone_or_left_out_does_not_go_on() -> Result<()> {
    for undone in [true, false] {
        no_longer_wanted(undone).await?;
    }
    Ok(())
}

async fn no_longer_wanted(undone: bool) -> Result<()> {
    let scene = Scene::begin(Kind::Task).await?;
    let (desk, store) = (&scene.desk, &scene.desk.store);
    let result = store.finish(&scene.agent, save(0), "", &[], None).await?;
    let orchard_store::Finished::Proposed(result) = result else {
        panic!("{result:?}");
    };
    store.confirm_stopped(&scene.agent).await?;
    store.set_aside(&scene.agent, None).await?;
    let decide = orchard_store::Decide {
        touched: None,
        result: &result,
        commit: "saved",
        publication: 1,
        checks: &[],
        verdict: orchard_store::Verdict::Accept {
            despite_checks: false,
        },
        note: "",
    };
    done(store.decide(tap(), decide).await?);
    let phase = desk.phases(&scene.of).await?[1].0.clone();
    let start = Order {
        plan: desk.plan(&scene.of).await?.version,
        pause: PauseShown::default(),
        ..order()
    };
    let earlier = [result.clone()];
    let next = store.start(tap(), &phase, "saved", &earlier, &[], start);
    let agent = done(next.await?).worker;
    store.runs_for(&agent, "drew").await?;
    scene.talks(&agent, Agent::First).await?;
    let receiver = Receiver {
        generation: 1,
        working: true,
        outdates: None,
    };
    done((store.interrupt_with_note(tap(), &phase, WORDS, 1, receiver, now())).await?);
    if undone {
        let undoes = Undoes {
            publication: 1,
            ..Undoes::default()
        };
        done(store.reopen(tap(), &result, undoes, "Again").await?);
    } else {
        let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
        reads.bind(&scene.of).execute(&desk.raw).await?;
        let rest = only_line(store, &scene.of).await?.rest;
        done((store.leave_out(tap(), &scene.of, &rest.unwrap())).await?);
    }
    store.end_run(&agent, Ending::Stopped, "", None).await?;
    store.confirm_stopped(&agent).await?;
    store.set_aside(&agent, None).await?;
    let tried = store.start_interrupted(&agent, goes_on()).await?;
    assert_eq!(tried, Err(Over::Overtaken));
    let ended = "SELECT ended FROM interrupts";
    let ended: String = sqlx::query_scalar(ended).fetch_one(&desk.raw).await?;
    assert_eq!(ended, "changed");
    Ok(())
}

/// The data of the Orchard before this one. An agent that it left at work can be interrupted, if its
/// conversation is there, and nothing goes on by itself because of older words.
#[tokio::test]
async fn data_from_before_anybody_could_interrupt_opens() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        let raw = &scene.desk.raw;
        let triggers: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'interrupts%'",
        )
        .fetch_all(raw)
        .await?;
        assert!(triggers.len() > 5, "{triggers:?}");
        let mut before: String = (triggers.iter())
            .map(|name| format!("DROP TRIGGER {name};"))
            .collect();
        before += "DROP TABLE interrupts; PRAGMA user_version = 70;";
        sqlx::raw_sql(&before).execute(raw).await?;

        let store = Store::open(&scene.desk.file).await?;
        assert_eq!(store.interrupts("home").await?, []);
        assert_eq!(scene.run().await?.interrupt, None);
        scene.interrupts().await?;
        scene.is_over(None).await?;
        assert!(scene.goes_on(goes_on()).await?.is_ok(), "{kind:?}");
        assert_eq!(scene.runs().await?, 2);
    }
    Ok(())
}

/// A Lead and a thread read twenty messages at once, the oldest first. The words that the owner interrupted
/// with are the reason for this run, so it gets them besides.
#[tokio::test]
async fn the_words_come_first_also_behind_many_others() -> Result<()> {
    for kind in [Kind::Lead, Kind::Thread] {
        let scene = Scene::begin(kind).await?;
        let store = &scene.desk.store;
        let queue = async |says: &str| -> Result<()> {
            let shown = scene.shown().await?;
            if kind == Kind::Lead {
                let word = Some(Word::from(says));
                let wrote = store.write_to_lead(tap(), &scene.of, word, shown, "base", order());
                assert!(done(wrote.await?).is_none(), "it waits");
            } else {
                let finds = Finds {
                    base: "empty",
                    reads: None,
                };
                let wrote =
                    store.write_in_thread(tap(), &scene.of, Some(says), shown, finds, order());
                assert!(done(wrote.await?).is_none(), "it waits");
            }
            Ok(())
        };
        // With the first message of all, which nobody has answered either.
        for n in 0..22 {
            queue(&format!("Number {n}")).await?;
        }
        scene.interrupts().await?;
        scene.is_over(None).await?;
        let next = scene.goes_on(goes_on()).await?.unwrap().worker;
        let talk = store.talk_for_lead(&next, 20).await?.unwrap();
        let says: Vec<_> = talk.lines.iter().map(|line| &*line.says).collect();
        // Not more than twenty, because no more of the longest ones surely fit into one answer.
        assert_eq!(says.len(), 20, "{kind:?}");
        assert_eq!(says[18..], ["Number 17", WORDS], "{kind:?}");
        // Numbers 18 to 21 wait for the next look, also if it answers what it read.
        assert_eq!((talk.more, talk.left_out), (4, 0), "{kind:?}");
        let (last, call) = (talk.lines.last().unwrap().seq, "answers");
        store.reply_to_owner(&next, call, last, "Yes").await?;
        let talk = store.talk_for_lead(&next, 0).await?.unwrap();
        let says: Vec<_> = talk.lines.iter().map(|line| &*line.says).collect();
        let left = ["Number 18", "Number 19", "Number 20", "Number 21"];
        assert_eq!(says, left, "{kind:?}");
    }
    Ok(())
}

/// What comes with the words comes with them here too, and one that another window gave away stops nobody.
#[tokio::test]
async fn a_draft_goes_along_with_the_words_that_interrupt() -> Result<()> {
    let scene = Scene::begin(Kind::Lead).await?;
    let (store, token) = (&scene.desk.store, &*"t".repeat(64));
    let reader = done(store.allow_reader(tap(), "Claude Code", token).await?);
    done(store.let_draft(tap(), &reader, true, 0).await?);
    let new = NewDraft {
        project: &scene.of,
        title: "Export a month",
        outcome: "A file",
        design: "",
    };
    let Left::Here { number, .. } = store.leave_draft("home", token, "1", new).await? else {
        panic!("no draft")
    };
    let shown = scene.shown().await?;
    let gives = async |draft| {
        let word = Word {
            draft: Some(draft),
            ..Word::from(WORDS)
        };
        store
            .interrupt_lead(tap(), &scene.of, word, shown, order(), now())
            .await
    };
    assert_eq!(gives(number + 1).await?, Refusal::Outdated.into());
    assert!(scene.run().await?.ending.is_none(), "it still works");
    assert_eq!(done(gives(number).await?), scene.agent);
    scene.is_over(None).await?;
    let next = scene.goes_on(goes_on()).await?.unwrap().worker;
    let talk = store.talk_for_lead(&next, 20).await?.unwrap();
    assert_eq!(talk.lines.last().unwrap().says, WORDS);
    let drafts: Vec<_> = talk.drafts.iter().map(|draft| draft.number).collect();
    assert_eq!(drafts, [number]);
    Ok(())
}

/// One tap makes the initiative and interrupts, or does neither. The same tap again makes no second one.
#[tokio::test]
async fn an_initiative_begins_with_the_words_that_interrupt() -> Result<()> {
    let scene = Scene::begin(Kind::Lead).await?;
    let store = &scene.desk.store;
    let (shown, mine) = (scene.shown().await?, tap());
    let begins = async |tap, how| {
        let aim = Aim {
            name: "Quiet nights",
            goal: WORDS,
            reached_when: "",
            wanted_by: None,
        };
        let word = Word {
            aim: Some(aim),
            ..Word::from(WORDS)
        };
        store
            .interrupt_lead(tap, &scene.of, word, shown, order(), how)
            .await
    };
    let robin = Interrupting {
        signed_in: Some("robin"),
        ..now()
    };
    assert_eq!(begins(tap(), robin).await?, Refusal::SomebodyElse.into());
    assert_eq!(store.initiatives("home").await?, [], "nothing is half done");
    assert!(scene.run().await?.ending.is_none(), "it still works");
    assert_eq!(done(begins(mine, now()).await?), scene.agent);
    assert_eq!(begins(mine, now()).await?, Tapped::Repeat(scene.of.clone()));
    scene.is_over(None).await?;
    let next = scene.goes_on(goes_on()).await?.unwrap().worker;
    assert_eq!(scene.gets(&next).await?.last().unwrap(), WORDS);
    assert_eq!(scene.fate().await?, FateState::Got, "and they came once");
    let made = store.initiatives("home").await?;
    let made: Vec<_> = made.iter().map(|one| &*one.name).collect();
    assert_eq!(made, ["Quiet nights"]);
    Ok(())
}

/// Those that it knows already take no more places than before.
#[tokio::test]
async fn an_answered_exchange_before_them_makes_it_no_longer() -> Result<()> {
    let scene = Scene::begin(Kind::Lead).await?;
    let store = &scene.desk.store;
    let first = store.talk_for_lead(&scene.agent, 20).await?.unwrap();
    let last = first.lines.last().unwrap().seq;
    store
        .reply_to_owner(&scene.agent, "answers", last, "Yes")
        .await?;
    for n in 0..20 {
        let says = format!("Number {n}");
        let word = Some(Word::from(&*says));
        let shown = scene.shown().await?;
        let wrote = store.write_to_lead(tap(), &scene.of, word, shown, "base", order());
        assert!(done(wrote.await?).is_none(), "it waits");
    }
    scene.interrupts().await?;
    scene.is_over(None).await?;
    let next = scene.goes_on(goes_on()).await?.unwrap().worker;
    let talk = store.talk_for_lead(&next, 20).await?.unwrap();
    let says: Vec<_> = talk.lines.iter().map(|line| &*line.says).collect();
    assert_eq!((says.len(), says[0]), (20, "Number 0"));
    assert_eq!(says[18..], ["Number 18", WORDS]);
    // Number 19 waits. Of the two messages before, it knows that they are there.
    assert_eq!((talk.more, talk.left_out), (1, 2));
    Ok(())
}

/// The minute can end while the start itself is written, and then nothing of it stays.
#[tokio::test]
async fn a_start_that_takes_longer_than_the_minute_is_none() -> Result<()> {
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        scene.interrupts().await?;
        scene.is_over(None).await?;
        let raw = &scene.desk.raw;
        for slow in [
            "CREATE VIEW slow AS WITH RECURSIVE n(i) AS
                (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000000) SELECT max(i) AS i FROM n",
            "CREATE TRIGGER slow_start AFTER UPDATE OF started ON interrupts
                BEGIN UPDATE interrupts SET message=message WHERE (SELECT i FROM slow)<0; END",
        ] {
            sqlx::query(slow).execute(raw).await?;
        }
        let until = Until::after(std::time::Duration::from_millis(800));
        let late = Interrupted { until, ..goes_on() };
        assert_eq!(scene.goes_on(late).await?, Err(Over::NotConfirmed));
        assert!(until.is_over(), "it was slow enough");
        sqlx::query("DROP TRIGGER slow_start").execute(raw).await?;
        scene
            .nothing_started(Over::NotConfirmed, "too late")
            .await?;
    }
    Ok(())
}

/// Its answer would bring the thread back, as while it works.
#[tokio::test]
async fn a_thread_that_is_about_to_go_on_is_not_put_away() -> Result<()> {
    let scene = Scene::begin(Kind::Thread).await?;
    let store = &scene.desk.store;
    let settle = async || {
        let shown = scene.shown().await?;
        let away = Some(Away::Settled);
        store.put_away(tap(), &scene.of, shown, away).await
    };
    scene.interrupts().await?;
    assert_eq!(settle().await?, Refusal::Outdated.into());
    scene.is_over(None).await?;
    assert_eq!(settle().await?, Refusal::Outdated.into(), "nor then");
    store
        .end_interrupt(&scene.agent, Over::NotConfirmed, "")
        .await?;
    done(settle().await?);
    Ok(())
}

/// Nobody is asked to start a Lead that goes on by itself.
#[tokio::test]
async fn an_interrupted_lead_waits_for_no_tap() -> Result<()> {
    let scene = Scene::begin(Kind::Lead).await?;
    let store = &scene.desk.store;
    scene.interrupts().await?;
    scene.is_over(None).await?;
    assert!(store.leads_to_start("home").await?.is_empty());
    store
        .end_interrupt(&scene.agent, Over::NotConfirmed, "")
        .await?;
    store.interrupt_is_over(&scene.agent).await?;
    let waits = store.leads_to_start("home").await?;
    assert_eq!(waits.len(), 1, "now only the owner starts it");
    assert_eq!(waits[0].0, scene.of);
    Ok(())
}

#[tokio::test]
async fn going_on_after_an_interruption_keeps_the_chosen_sign_in() -> Result<()> {
    use orchard_store::SignIn;
    for kind in ALL {
        let scene = Scene::begin(kind).await?;
        sqlx::query("UPDATE runs SET signed_in=NULL")
            .execute(&scene.desk.raw)
            .await?;
        let asked = Interrupting {
            signed_in: None,
            ..now()
        };
        assert_eq!(
            done(scene.says(tap(), scene.shown().await?, asked).await?),
            scene.agent
        );
        scene.is_over(None).await?;
        for sign_in in [SignIn::Out, SignIn::In(None)] {
            scene
                .desk
                .store
                .observed_person("home", "codex", sign_in)
                .await?;
        }
        let again = Interrupted {
            signed_in: None,
            ..goes_on()
        };
        assert_eq!(scene.goes_on(again).await?, Err(Over::SignedIn));
        scene
            .nothing_started(Over::SignedIn, "another person")
            .await?;
    }
    Ok(())
}
