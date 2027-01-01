//! An agent that did not write a change reviews it, the owner says what to do about each finding, and the
//! agent that wrote it says what became of them. Each case runs over real connections to one SQLite file.
//! The Host and the agents are stand-ins.
// Guards tap, rights, data: what the owner sends of a review, who may answer it, and that a review counts for one commit
// Runs with: rights, start, data
// In Orchard: yes

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::{os::unix::process::ExitStatusExt, path::Path};

use desk::*;
use orchard_core::{phase::Status, review::Word};
use orchard_store::{
    Approve, Asks, ByItself, ChangeReview, ChangesShown, Decide, Finding, FindingAnswer,
    FindingBecame, FindingChoice, FindingChosen, Finished, GoesOn, Handed, NewPhase, NewTask,
    Order, PauseShown, Refusal, Saving, Sends, Shown, StartsShown, Store, Tap, Tapped, TaskView,
    Undoes, Verdict, Weight,
};
use sqlx::{ConnectOptions, Connection, Result, sqlite::SqliteConnectOptions};

const BUILD: usize = 0;
const VERIFY: usize = 1;
const REVIEW: usize = 2;
/// Each step with whether it only reads, and whether it reviews.
const STEPS: [(&str, bool, bool); 3] = [
    ("Implement", false, false),
    ("Verify", true, false),
    ("Review", true, true),
];
const NOTE: &str = "Repair findings 1 and 2.";

struct Work {
    desk: Desk,
    task: String,
}

fn found(weight: Weight, text: &str) -> Finding {
    Finding {
        weight,
        place: Some(("src/alarm.rs".into(), Some(3))),
        text: text.into(),
        evidence: "Read it".into(),
    }
}

/// In the order in which everybody counts them.
fn three() -> [Finding; 3] {
    [
        found(Weight::Blocks, "It rings twice"),
        found(Weight::Matters, "Nobody hears it"),
        found(Weight::Small, "A word"),
    ]
}

fn chosen(finding: i64, choice: FindingChoice, words: &str) -> FindingChosen {
    FindingChosen {
        finding,
        choice,
        words: words.into(),
    }
}

fn says(review: &str, finding: i64, became: FindingBecame, why: &str) -> FindingAnswer {
    FindingAnswer {
        review: review.into(),
        finding,
        became,
        why: why.into(),
    }
}

/// What the owner sees beside the review when they send something of it.
struct Screen {
    accepted: Vec<String>,
    saves: Vec<(String, i64)>,
    plan: i64,
    pause: PauseShown,
    starts_from: String,
}

/// What the page says about each: what the owner chose, and what came back with which commit.
type Stands = (
    Option<FindingChoice>,
    Option<(FindingBecame, String, String)>,
);

fn stands(review: &ChangeReview) -> Vec<Stands> {
    let findings = review.findings.iter();
    let findings = findings.map(|one| {
        let answer = one.answer.clone();
        (
            one.chosen.as_ref().map(|chosen| chosen.choice),
            answer.map(|(answer, commit)| (answer.became, answer.why, commit)),
        )
    });
    findings.collect()
}

impl Work {
    async fn new() -> Result<Self> {
        Self::with(&STEPS, false).await
    }

    /// With `starts` the same yes also starts every step.
    async fn with(steps: &[(&str, bool, bool)], starts: bool) -> Result<Self> {
        let desk = Desk::open().await?;
        let step = |&(name, read_only, review): &_| NewPhase {
            name,
            purpose: "",
            proof: "",
            read_only,
            review,
            parallel: false,
            part_of: Some("Build"),
            shares_agent: false,
            designs: false,
            skills: &[],
        };
        let new = NewTask {
            project: &desk.project,
            title: "Alarms",
            outcome: "",
            design: "At night nothing rings.",
            workflow: "feature",
            snapshot: "{}",
            phases: &steps.iter().map(step).collect::<Vec<_>>(),
            initiative: None,
            optional: &[],
            advice: &[],
        };
        let task = done(desk.store.create_task(tap(), new, None).await?);
        let work = Self { desk, task };
        let phases = work.desk.phases(&work.task).await?;
        let phases: Vec<_> = phases.into_iter().map(|(id, ..)| (id, 0)).collect();
        let from = work.desk.starts_from().await?;
        let itself = ByItself {
            agents: &[],
            account: "codex",
            phases: &phases,
            policy: order().policy,
            signed_in: Some("person"),
            before: StartsShown::default(),
            asks: &Asks::NOTHING,
            pause: PauseShown::default(),
            keep: false,
            starts_from: &from,
            tries: 0,
            checks_accept: None,
            request_checks: false,
        };
        let yes = Approve {
            revision: 1,
            newest: 1,
            publication: 0,
            accepted: 0,
            review: None,
            drafts: None,
            plan: work.desk.plan(&work.task).await?.version,
            closes: &[],
            stops: &[],
            outdates: &[],
            left_out: None,
            starts: starts.then_some(itself),
            optional: &[],
            rollouts: &[],
            changes: ChangesShown::default(),
        };
        done(work.desk.store.approve(tap(), &work.task, yes).await?);
        Ok(work)
    }

    /// Everything of `c1` is accepted but its review, which found three things. Gives that.
    async fn reviewed() -> Result<(Self, String)> {
        let work = Self::new().await?;
        work.passes(BUILD, "c1").await?;
        work.passes(VERIFY, "c1").await?;
        let reviewer = done(work.starts(REVIEW).await?);
        let review = work
            .ends(&reviewer, "c1", Some(Word::Findings), &three(), &[])
            .await?;
        Ok((work, review))
    }

    async fn view(&self) -> Result<TaskView> {
        Ok(self.desk.store.task("home", &self.task).await?.unwrap())
    }

    async fn status(&self, step: usize) -> Result<Status> {
        Ok(self.desk.phases(&self.task).await?[step].1)
    }

    /// Whoever comes after the change works from its accepted commit.
    async fn starts_at(&self) -> Result<String> {
        let view = self.view().await?;
        let built = view.summary.phases[BUILD].result.as_ref();
        Ok(built.map_or("base".into(), |built| built.commit.clone()))
    }

    /// “Start”, or “Continue” with what is there.
    async fn starts(&self, step: usize) -> Result<Tapped<Handed>> {
        let phases = self.desk.phases(&self.task).await?;
        let ran = phases[step].2;
        let view = self.view().await?;
        let base = match step {
            BUILD => "base".into(),
            _ => self.starts_at().await?,
        };
        let base = &*base;
        let order = Order {
            pause: self.desk.sees(&self.task).await?,
            plan: self.desk.plan(&self.task).await?.version,
            ..order()
        };
        if ran == 0 {
            let start = (self.desk.store).start(tap(), &phases[step].0, base, &[], &[], order);
            return self.signed_in(start.await?).await;
        }
        let of = &view.phases[step];
        let waiting: Vec<_> = of.waiting.iter().map(|message| message.id).collect();
        let shown = Shown {
            generation: ran,
            base,
            save: of.save.as_ref().map_or(0, |save| save.number),
            set_aside: None,
            earlier: &[],
            waiting: &waiting,
            newer: None,
            joins: None,
            design: None,
        };
        let next = self.desk.store.resume(tap(), &of.id, shown, order);
        self.signed_in(next.await?).await
    }

    /// The runner says who that is as soon as the agent runs.
    async fn signed_in(&self, started: Tapped<Handed>) -> Result<Tapped<Handed>> {
        if let Tapped::Done(handed) = &started {
            self.desk.store.runs_for(&handed.worker, "person").await?;
        }
        Ok(started)
    }

    async fn finishes(
        &self,
        by: &Handed,
        commit: &str,
        word: Option<Word>,
        found: &[Finding],
        answered: &[FindingAnswer],
    ) -> Result<Finished> {
        let store = &self.desk.store;
        let batch = store.lease(&by.worker, order().policy).await?;
        let handled = batch.map(|batch| batch.ids).unwrap_or_default();
        let saving = Saving {
            after: by.after,
            files: commit,
            note: "",
            handled: &handled,
        };
        (store.finish_review(
            &by.worker,
            saving,
            "",
            &[],
            word,
            None,
            found,
            None,
            answered,
        ))
        .await
    }

    async fn ends(
        &self,
        by: &Handed,
        commit: &str,
        word: Option<Word>,
        found: &[Finding],
        answered: &[FindingAnswer],
    ) -> Result<String> {
        let finished = self.finishes(by, commit, word, found, answered).await?;
        let Finished::Proposed(result) = finished else {
            panic!("{finished:?}")
        };
        self.desk.store.confirm_stopped(&by.worker).await?;
        Ok(result)
    }

    async fn accepts(&self, result: &str, commit: &str) -> Result<Tapped<()>> {
        let decide = Decide {
            touched: None,
            result,
            commit,
            publication: 1,
            checks: &[],
            verdict: Verdict::Accept {
                despite_checks: false,
            },
            note: "",
        };
        self.desk.store.decide(tap(), decide).await
    }

    async fn passes(&self, step: usize, commit: &str) -> Result<String> {
        let by = done(self.starts(step).await?);
        let result = self.ends(&by, commit, None, &[], &[]).await?;
        done(self.accepts(&result, commit).await?);
        Ok(result)
    }

    /// The result of the change, whoever decided about it.
    async fn built(&self) -> Result<String> {
        let view = self.view().await?;
        Ok(view.summary.phases[BUILD]
            .result
            .as_ref()
            .unwrap()
            .id
            .clone())
    }

    async fn screen(&self) -> Result<Screen> {
        let view = self.view().await?;
        let later = view.summary.phases.iter().skip(1);
        let accepted = later.filter_map(|one| {
            let result = one.result.as_ref()?;
            let is = result.decision.as_ref()?.accepted;
            is.then(|| result.id.clone())
        });
        let saves = view.phases.iter().skip(1);
        let saves = saves.filter_map(|one| Some((one.id.clone(), one.save.as_ref()?.number)));
        Ok(Screen {
            accepted: accepted.collect(),
            saves: saves.collect(),
            plan: self.desk.plan(&self.task).await?.version,
            pause: self.desk.sees(&self.task).await?,
            starts_from: self.desk.starts_from().await?,
        })
    }

    /// The owner sends these, with everything else as the page shows it, and with the same tap the agent
    /// goes on.
    async fn sends(
        &self,
        tap: Tap<'_>,
        result: &str,
        review: &str,
        all: &[FindingChosen],
    ) -> Result<Tapped<()>> {
        let screen = self.screen().await?;
        self.sends_from(&screen, tap, result, (review, all)).await
    }

    async fn sends_from(
        &self,
        screen: &Screen,
        tap: Tap<'_>,
        result: &str,
        findings: (&str, &[FindingChosen]),
    ) -> Result<Tapped<()>> {
        let undoes = Undoes {
            publication: 1,
            results: &screen.accepted,
            closes: &[],
            saves: &screen.saves,
            opens: None,
            design: None,
            left_out: None,
        };
        let sends = Sends {
            others: &[],
            round: None,
            findings: Some(findings),
            goes_on: Some(GoesOn {
                account: "codex",
                asks: &Asks::NOTHING,
                plan: screen.plan,
                newest: 1,
                pause: screen.pause,
                without: None,
                starts_from: &screen.starts_from,
            }),
        };
        let store = &self.desk.store;
        store.reopen_with(tap, result, undoes, NOTE, sends).await
    }

    /// What the Host does all the time.
    async fn goes_on(&self) -> Result<Vec<Handed>> {
        let mut all = Vec::new();
        let base = self.starts_at().await?;
        for one in self.desk.store.to_start("home").await? {
            let order = Order {
                plan: self.desk.plan(&self.task).await?.version,
                ..order()
            };
            let store = &self.desk.store;
            let start = store.start_approved("home", &one.phase, &base, order, Some("person"));
            let handed = start.await?.expect("it may start");
            store.runs_for(&handed.worker, "person").await?;
            all.push(handed);
        }
        Ok(all)
    }
}

#[tokio::test]
async fn the_owner_sends_findings_with_one_tap_and_sees_what_became_of_each() -> Result<()> {
    use FindingChoice::{Ask, Follow, SetAside};
    let (work, review) = Work::reviewed().await?;
    let store = &work.desk.store;
    let built = work.built().await?;
    let view = work.view().await?;
    let [seen] = &view.change_reviews[..] else {
        panic!("{:?}", view.change_reviews)
    };
    let step = |at: usize| view.phases[at].id.clone();
    assert_eq!((&seen.result, &*seen.commit), (&review, "c1"));
    assert_eq!((&seen.phase, &seen.of), (&step(REVIEW), &Some(step(BUILD))));
    assert_eq!(stands(seen), vec![(None, None); 3]);

    let all = [
        chosen(1, Follow, ""),
        chosen(2, Ask, "Who should hear it?"),
        chosen(3, SetAside, ""),
    ];
    // Nothing of it is kept if one of them is wrong.
    for wrong in [
        vec![chosen(4, Follow, "")],
        vec![chosen(0, Follow, "")],
        vec![chosen(1, Follow, ""), chosen(1, SetAside, "")],
        vec![chosen(2, Ask, " ")],
    ] {
        let refused = work.sends(tap(), &built, &review, &wrong).await?;
        assert_eq!(refused, Tapped::Refused(Refusal::Outdated), "{wrong:?}");
    }
    let elsewhere = work.sends(tap(), &built, "r-of-another", &all).await?;
    assert_eq!(elsewhere, Tapped::Refused(Refusal::Outdated));
    assert_eq!(work.view().await?.change_reviews, view.change_reviews);
    assert_eq!(work.status(BUILD).await?, Status::Done);

    let screen = work.screen().await?;
    let same = async |all: &[FindingChosen]| {
        (work.sends_from(&screen, named("send"), &built, (&review, all))).await
    };
    done(same(&all).await?);
    let twice = same(&all).await?;
    assert_eq!(twice, Tapped::Repeat(built.clone()));
    // The same tap with another choice says something else.
    let other = same(&all[..1]).await?;
    assert_eq!(other, Tapped::Refused(Refusal::Conflict));

    // It goes on once, and nothing else does.
    let started = work.goes_on().await?;
    let [builder] = &started[..] else {
        panic!("{started:?}")
    };
    assert_eq!(builder.worker.phase, step(BUILD));
    assert!(work.goes_on().await?.is_empty());
    let seen = work.view().await?.change_reviews.remove(0);
    let sent = [
        (Some(Follow), None),
        (Some(Ask), None),
        (Some(SetAside), None),
    ];
    assert_eq!(stands(&seen), sent, "all of them are open");
    assert_eq!(
        seen.findings[1].chosen.as_ref().unwrap().words,
        "Who should hear it?"
    );

    // It answers what was sent to it, and nothing else.
    for (wrong, at) in [
        (vec![says(&review, 3, FindingBecame::Repaired, "Done")], 0),
        (
            vec![says("r-of-another", 1, FindingBecame::Repaired, "Done")],
            0,
        ),
        (
            vec![
                says(&review, 1, FindingBecame::Repaired, "Done"),
                says(&review, 1, FindingBecame::NotFollowed, "No"),
            ],
            1,
        ),
    ] {
        let refused = work.finishes(builder, "c2", None, &[], &wrong).await?;
        assert_eq!(refused, Finished::NoSuchFinding(at));
    }
    let answers = [
        says(&review, 1, FindingBecame::Repaired, "In alarm.rs"),
        says(&review, 2, FindingBecame::Answered, "Whoever is awake"),
    ];
    let second = work.ends(builder, "c2", None, &[], &answers).await?;
    let seen = work.view().await?.change_reviews.remove(0);
    let came = |became, why: &str, commit: &str| Some((became, why.into(), commit.into()));
    let repaired = (
        Some(Follow),
        came(FindingBecame::Repaired, "In alarm.rs", "c2"),
    );
    let answered = (
        Some(Ask),
        came(FindingBecame::Answered, "Whoever is awake", "c2"),
    );
    let aside = (Some(SetAside), None);
    assert_eq!(stands(&seen), [repaired.clone(), answered, aside.clone()]);
    assert_eq!(seen.commit, "c1", "it stays about what it read");

    // Nobody decided about that yet, and the owner sends another one again. Only that one is open.
    let again = [chosen(2, Follow, "Everybody")];
    let send = Decide {
        touched: None,
        result: &second,
        commit: "c2",
        publication: 1,
        checks: &[],
        verdict: Verdict::SendBack,
        note: NOTE,
    };
    let sends = Sends {
        others: &[],
        round: None,
        findings: Some((&review, &again)),
        goes_on: None,
    };
    let accepts = Decide {
        verdict: Verdict::Accept {
            despite_checks: false,
        },
        ..send
    };
    let yes = store.send_back_with(tap(), accepts, sends).await?;
    assert_eq!(yes, Tapped::Refused(Refusal::Outdated), "a yes sends none");
    done(store.send_back_with(tap(), send, sends).await?);
    let seen = work.view().await?.change_reviews.remove(0);
    assert_eq!(
        stands(&seen),
        [repaired.clone(), (Some(Follow), None), aside.clone()]
    );
    let builder = done(work.starts(BUILD).await?);
    let no = [says(
        &review,
        2,
        FindingBecame::NotFollowed,
        "It wakes the child",
    )];
    work.ends(&builder, "c3", None, &[], &no).await?;
    let seen = work.view().await?.change_reviews.remove(0);
    let not = (
        Some(Follow),
        came(FindingBecame::NotFollowed, "It wakes the child", "c3"),
    );
    assert_eq!(stands(&seen), [repaired, not, aside]);
    Ok(())
}

/// “Repaired” is the word of whoever built it. The old review says nothing about the new commit, not even
/// once nothing of it is open.
#[tokio::test]
async fn a_repair_is_reviewed_again_before_the_task_is_done() -> Result<()> {
    let (work, review) = Work::reviewed().await?;
    let built = work.built().await?;
    let all = [1, 2, 3].map(|at| chosen(at, FindingChoice::Follow, ""));
    done(work.sends(tap(), &built, &review, &all).await?);
    let builder = work.goes_on().await?.remove(0);
    let all = [1, 2, 3].map(|at| says(&review, at, FindingBecame::Repaired, "Done"));
    let second = work.ends(&builder, "c2", None, &[], &all).await?;
    done(work.accepts(&second, "c2").await?);

    // Neither the owner's tap with an old page nor anything by itself takes it for a review of `c2`.
    for commit in ["c1", "c2"] {
        let late = work.accepts(&review, commit).await?;
        assert!(matches!(late, Tapped::Refused(_)), "{commit}: {late:?}");
    }
    let view = work.view().await?;
    assert_eq!(view.summary.phases[REVIEW].result, None);
    assert_ne!(work.status(REVIEW).await?, Status::Done);
    assert!(work.goes_on().await?.is_empty(), "the owner starts it");
    // What it found is still there to read, and still about `c1`.
    assert_eq!(view.change_reviews[0].commit, "c1");

    work.passes(VERIFY, "c2").await?;
    let reviewer = done(work.starts(REVIEW).await?);
    let clear = work
        .ends(&reviewer, "c2", Some(Word::Clear), &[], &[])
        .await?;
    let seen = work.view().await?.change_reviews;
    assert_eq!(seen.len(), 1);
    assert_eq!((&seen[0].result, &*seen[0].commit), (&clear, "c2"));
    // A page that still shows the first one can compare with what that one looked at.
    let store = &work.desk.store;
    assert!(store.was_reviewed("home", &work.task, "c1").await?);
    assert!(!store.was_reviewed("home", &work.task, "base").await?);
    assert!(!store.was_reviewed("home", "another", "c1").await?);
    // From an old page nobody sends what the first one found.
    let one = [chosen(1, FindingChoice::Follow, "")];
    let late = work.sends(tap(), &second, &review, &one).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    done(work.accepts(&clear, "c2").await?);
    assert_eq!(work.status(REVIEW).await?, Status::Done);
    Ok(())
}

/// “Approve and start” was for each step once. A review after each repair could go round for ever.
#[tokio::test]
async fn a_yes_for_every_step_does_not_review_the_repair_too() -> Result<()> {
    let work = Work::with(&STEPS, true).await?;
    let mut review = String::new();
    for step in [BUILD, VERIFY, REVIEW] {
        let started = work.goes_on().await?;
        let [by] = &started[..] else {
            panic!("{step}: {started:?}")
        };
        if step == REVIEW {
            let word = Some(Word::Findings);
            review = work.ends(by, "c1", word, &three(), &[]).await?;
        } else {
            let result = work.ends(by, "c1", None, &[], &[]).await?;
            done(work.accepts(&result, "c1").await?);
        }
    }
    let one = [chosen(1, FindingChoice::Follow, "")];
    done(
        work.sends(tap(), &work.built().await?, &review, &one)
            .await?,
    );
    let started = work.goes_on().await?;
    let [builder] = &started[..] else {
        panic!("{started:?}")
    };
    let repaired = [says(&review, 1, FindingBecame::Repaired, "Done")];
    let second = work.ends(builder, "c2", None, &[], &repaired).await?;
    done(work.accepts(&second, "c2").await?);
    assert_eq!(work.goes_on().await?, []);
    // The owner has it checked, and then too nobody begins the review for them.
    work.passes(VERIFY, "c2").await?;
    assert_eq!(work.goes_on().await?, []);
    assert_ne!(work.status(REVIEW).await?, Status::Done);
    Ok(())
}

/// Whoever wrote the change is the one who repairs it, and nobody else says that they did.
#[tokio::test]
async fn only_the_agent_of_the_change_gets_findings_and_answers_them() -> Result<()> {
    let (work, review) = Work::reviewed().await?;
    let one = [chosen(1, FindingChoice::Follow, "")];
    let checked = work.view().await?.summary.phases[VERIFY].result.clone();
    let undoes = Undoes {
        publication: 1,
        saves: &[(work.view().await?.phases[REVIEW].id.clone(), 1)],
        ..Undoes::default()
    };
    let sends = Sends {
        others: &[],
        round: None,
        findings: Some((&review, &one)),
        goes_on: None,
    };
    let to = checked.unwrap().id;
    let store = &work.desk.store;
    let refused = store.reopen_with(tap(), &to, undoes, NOTE, sends).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Outdated));

    done(
        work.sends(tap(), &work.built().await?, &review, &one)
            .await?,
    );
    let builder = work.goes_on().await?.remove(0);
    let second = work.ends(&builder, "c2", None, &[], &[]).await?;
    done(work.accepts(&second, "c2").await?);
    let reader = done(work.starts(VERIFY).await?);
    let mine = [says(&review, 1, FindingBecame::Repaired, "I saw it")];
    let refused = work.finishes(&reader, "c2", None, &[], &mine).await?;
    assert_eq!(refused, Finished::NoSuchFinding(0));
    // Nor another step that also changes something.
    let options = SqliteConnectOptions::new().filename(&work.desk.file);
    let mut one = options.connect().await?;
    let changes =
        sqlx::query("UPDATE phases SET read_only=0 WHERE id=?").bind(&reader.worker.phase);
    changes.execute(&mut one).await?;
    one.close().await?;
    let refused = work.finishes(&reader, "c2", None, &[], &mine).await?;
    assert_eq!(refused, Finished::NoSuchFinding(0));
    Ok(())
}

/// The newest choice counts. What the owner set aside after the agent had it is not the agent's to answer.
#[tokio::test]
async fn what_the_owner_set_aside_since_cannot_be_repaired_behind_their_back() -> Result<()> {
    use FindingChoice::{Follow, SetAside};
    let (work, review) = Work::reviewed().await?;
    let both = [chosen(1, Follow, ""), chosen(2, Follow, "")];
    done(
        work.sends(tap(), &work.built().await?, &review, &both)
            .await?,
    );
    let builder = work.goes_on().await?.remove(0);
    let no = [1, 2].map(|at| says(&review, at, FindingBecame::NotFollowed, "No"));
    let mut result = work.ends(&builder, "c2", None, &[], &no).await?;
    let repaired = [says(&review, 1, FindingBecame::Repaired, "Done after all")];
    // Then they want it again, and it may.
    for (commit, choice) in [("c3", SetAside), ("c4", Follow)] {
        let sent = [chosen(1, choice, ""), chosen(2, Follow, "")];
        let back = Decide {
            touched: None,
            result: &result,
            commit: if choice == SetAside { "c2" } else { "c3" },
            publication: 1,
            checks: &[],
            verdict: Verdict::SendBack,
            note: NOTE,
        };
        let sends = Sends {
            others: &[],
            round: None,
            findings: Some((&review, &sent)),
            goes_on: None,
        };
        done(work.desk.store.send_back_with(tap(), back, sends).await?);
        let builder = done(work.starts(BUILD).await?);
        if choice == SetAside {
            let refused = work.finishes(&builder, commit, None, &[], &repaired).await;
            assert_eq!(refused?, Finished::NoSuchFinding(0));
            result = work.ends(&builder, commit, None, &[], &no[1..]).await?;
            let seen = work.view().await?.change_reviews.remove(0);
            assert_eq!(seen.findings[0].chosen.as_ref().unwrap().choice, SetAside);
            let was = seen.findings[0].answer.as_ref().unwrap();
            assert_eq!((was.0.became, &*was.1), (FindingBecame::NotFollowed, "c2"));
        } else {
            work.ends(&builder, commit, None, &[], &repaired).await?;
            let seen = work.view().await?.change_reviews.remove(0);
            let now = seen.findings[0].answer.as_ref().unwrap();
            assert_eq!((now.0.became, &*now.1), (FindingBecame::Repaired, "c4"));
        }
    }
    Ok(())
}

/// Each of them has its own findings and choices, and what was sent of one says nothing about the other.
#[tokio::test]
async fn two_steps_that_review_one_commit_stand_side_by_side() -> Result<()> {
    let steps = [STEPS[BUILD], STEPS[REVIEW], ("Second review", true, true)];
    let work = Work::with(&steps, false).await?;
    work.passes(BUILD, "c1").await?;
    let mut reviews = Vec::new();
    for step in [1, 2] {
        let reviewer = done(work.starts(step).await?);
        let found = &three()[..step];
        let word = Some(Word::Findings);
        let review = work.ends(&reviewer, "c1", word, found, &[]).await?;
        if step == 1 {
            done(work.accepts(&review, "c1").await?);
        }
        reviews.push(review);
    }
    let seen = async || -> Result<Vec<_>> {
        let all = work.view().await?.change_reviews;
        let all = all.into_iter();
        Ok(all.map(|one| (one.result.clone(), stands(&one))).collect())
    };
    let [first, second] = &reviews[..] else {
        panic!("{reviews:?}")
    };
    let open = (None, None);
    let expected = [
        (first.clone(), vec![open.clone()]),
        (second.clone(), vec![open.clone(); 2]),
    ];
    assert_eq!(seen().await?, expected);

    let one = [chosen(1, FindingChoice::Follow, "")];
    done(
        work.sends(tap(), &work.built().await?, second, &one)
            .await?,
    );
    let builder = work.goes_on().await?.remove(0);
    let other = [says(first, 1, FindingBecame::Repaired, "Done")];
    let refused = work.finishes(&builder, "c2", None, &[], &other).await?;
    assert_eq!(refused, Finished::NoSuchFinding(0));
    let this = [says(second, 1, FindingBecame::Repaired, "Done")];
    work.ends(&builder, "c2", None, &[], &this).await?;
    let repaired = (
        Some(FindingChoice::Follow),
        Some((FindingBecame::Repaired, "Done".into(), "c2".into())),
    );
    let expected = [
        (first.clone(), vec![open.clone()]),
        (second.clone(), vec![repaired, open]),
    ];
    assert_eq!(seen().await?, expected);
    Ok(())
}

/// What the owner sent back to its reviewer is no review any more, and nothing of it can be sent to Build.
#[tokio::test]
async fn a_review_that_went_back_to_its_reviewer_counts_no_more() -> Result<()> {
    let (work, review) = Work::reviewed().await?;
    let back = Decide {
        touched: None,
        result: &review,
        commit: "c1",
        publication: 1,
        checks: &[],
        verdict: Verdict::SendBack,
        note: "Read the tests too.",
    };
    done(work.desk.store.decide(tap(), back).await?);
    assert_eq!(work.view().await?.change_reviews, []);
    let one = [chosen(1, FindingChoice::Follow, "")];
    let late = work
        .sends(tap(), &work.built().await?, &review, &one)
        .await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));

    // Nor does an older one come back in its place, with what nobody answered then.
    let (work, older) = Work::reviewed().await?;
    done(
        work.sends(tap(), &work.built().await?, &older, &one)
            .await?,
    );
    let builder = work.goes_on().await?.remove(0);
    let second = work.ends(&builder, "c2", None, &[], &[]).await?;
    done(work.accepts(&second, "c2").await?);
    work.passes(VERIFY, "c2").await?;
    let reviewer = done(work.starts(REVIEW).await?);
    let newer = work
        .ends(&reviewer, "c2", Some(Word::Findings), &three(), &[])
        .await?;
    let back = Decide {
        result: &newer,
        commit: "c2",
        ..back
    };
    done(work.desk.store.decide(tap(), back).await?);
    assert_eq!(work.view().await?.change_reviews, []);
    let late = work.sends(tap(), &second, &older, &one).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    Ok(())
}

/// Orchard may send a finding by itself one day. The agent answers it like any other, and the page never
/// says that the owner chose it.
#[tokio::test]
async fn what_orchard_sends_is_no_choice_of_the_owner() -> Result<()> {
    let (work, review) = Work::reviewed().await?;
    let built = work.built().await?;
    let first = [chosen(1, FindingChoice::Follow, "")];
    done(work.sends(tap(), &built, &review, &first).await?);
    let options = SqliteConnectOptions::new().filename(&work.desk.file);
    let mut one = options.connect().await?;
    let row = |words: &str| {
        format!(
            "INSERT INTO finding_choices(space,review,finding,after,by,choice,words)
            VALUES ('home','{review}',2,'{built}','orchard','follow','{words}')"
        )
    };
    let with_words = sqlx::raw_sql(&row("As the owner says"))
        .execute(&mut one)
        .await;
    assert!(with_words.is_err(), "words are the owner's alone");
    sqlx::raw_sql(&row("")).execute(&mut one).await?;
    one.close().await?;

    let seen = work.view().await?.change_reviews.remove(0);
    let sent = [
        (Some(FindingChoice::Follow), None),
        (None, None),
        (None, None),
    ];
    assert_eq!(stands(&seen), sent);
    let started = work.goes_on().await?;
    let answers = [says(&review, 2, FindingBecame::Repaired, "In alarm.rs")];
    work.ends(&started[0], "c2", None, &[], &answers).await?;
    let seen = work.view().await?.change_reviews.remove(0);
    let repaired = (FindingBecame::Repaired, "In alarm.rs".into(), "c2".into());
    assert_eq!(stands(&seen)[1], (None, Some(repaired)));
    Ok(())
}

/// `finding_answers` as it was before, when only an agent that designs answered.
const ANSWERS_BEFORE: &str = "CREATE TABLE finding_answers (
    space TEXT NOT NULL,
    review TEXT NOT NULL,
    finding INTEGER NOT NULL CHECK (finding > 0),
    task TEXT NOT NULL,
    revision INTEGER NOT NULL,
    repaired INTEGER NOT NULL CHECK (repaired IN (0, 1)),
    why TEXT NOT NULL CHECK (why <> ''),
    PRIMARY KEY (space, review, finding, revision),
    FOREIGN KEY (space, review) REFERENCES results (space, id),
    FOREIGN KEY (space, task, revision) REFERENCES design_versions (space, task, revision)
) STRICT";

/// The answers to the review of a design, with the version that each came with.
async fn answers(file: &Path) -> Result<Vec<(String, i64, String, i64, i64, String)>> {
    let mut one = SqliteConnectOptions::new().filename(file).connect().await?;
    let all = sqlx::query_as(
        "SELECT review, finding, task, revision, repaired, why FROM finding_answers
        ORDER BY review, finding, revision",
    );
    let all = all.fetch_all(&mut one).await?;
    one.close().await?;
    Ok(all)
}

/// Not a case of its own. The next one runs it as a program that dies in the middle.
#[tokio::test]
#[ignore = "the next case runs it"]
async fn opens_what_it_is_given() -> Result<()> {
    if let Some(file) = std::env::var_os("ORCHARD_OPENS") {
        Store::open(Path::new(&file)).await?.close().await;
    }
    Ok(())
}

#[tokio::test]
async fn what_became_of_findings_in_a_design_moves_as_a_whole_or_not_at_all() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.task("Old").await?;
    let review = "old-review";
    let findings = serde_json::to_string(&three()).unwrap();
    // Only the rows that the answers refer to. Whatever else a design has is no part of this table.
    for (text, after) in [("v1", 1), ("v2", 2)] {
        done(desk.store.revise(tap(), &task, text, after).await?);
    }
    let file = &desk.file;
    let options = SqliteConnectOptions::new().filename(file);
    let mut one = options.foreign_keys(false).connect().await?;
    let number = orchard_store::VERSION - 1;
    sqlx::raw_sql(&format!(
        "INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,review,part_of,designs)
            SELECT space,'design-review',project,task,max(position)+1,'Review','','',1,'[]',1,'Design',1
            FROM phases WHERE task='{task}';
        INSERT INTO brief_yes(space,task,number,revision,by) VALUES ('home','{task}',1,1,'Kim');
        INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
            VALUES ('home','design-review',1,'fenced',0,0);
        INSERT INTO saves(space,phase,number,generation,files,handled,note)
            VALUES ('home','design-review',1,1,'base','[]','');
        INSERT INTO results(space,id,phase,generation,save,files,publication,summary,gaps,review,findings)
            VALUES ('home','{review}','design-review',1,1,'base',1,'Review','[]','findings','{findings}');
        INSERT INTO design_versions(space,task,revision,accepted) VALUES ('home','{task}',2,1),('home','{task}',3,1);
        DROP TABLE finding_choices; DROP TABLE finding_answers; {ANSWERS_BEFORE};
        INSERT INTO finding_answers VALUES
            ('home','{review}',1,'{task}',2,0,'Out of scope'),
            ('home','{review}',1,'{task}',3,1,'In Scope'),
            ('home','{review}',2,'{task}',3,1,'Acceptance');
        PRAGMA user_version = {number};"
    ))
    .execute(&mut one)
    .await?;
    one.close().await?;
    let had = answers(file).await?;
    assert_eq!(had.len(), 3);
    let old = whole(file).await?;
    assert!(!old.2["finding_answers"].contains("result TEXT"));

    let steps = [
        ("finding_answers renamed", false),
        ("finding_answers made", false),
        ("finding_answers copied", false),
        ("finding_answers dropped", false),
        ("finding_answers checked", false),
        ("committed", true),
    ];
    let dir = tempfile::tempdir()?;
    for (step, is_over) in steps {
        let copy = dir.path().join(step);
        let mut from = SqliteConnectOptions::new().filename(file).connect().await?;
        let into = sqlx::query("VACUUM INTO ?").bind(copy.to_str());
        into.execute(&mut from).await?;
        from.close().await?;
        let died = std::process::Command::new(std::env::current_exe()?)
            .args(["--ignored", "--exact", "opens_what_it_is_given"])
            .env("ORCHARD_OPENS", &copy)
            .env("ORCHARD_DIE_AT", step)
            .output()?;
        assert_eq!(died.status.signal(), Some(9), "{step}: {died:?}");
        if !is_over {
            assert_eq!(whole(&copy).await?, old, "{step}");
        }
        Store::open(&copy).await?.close().await;
        let now = whole(&copy).await?;
        assert_eq!(now.0, orchard_store::VERSION, "after {step}");
        assert!(now.2["finding_answers"].contains("result TEXT"));
        assert_eq!(answers(&copy).await?, had, "after {step}");
    }
    Ok(())
}

#[tokio::test]
async fn a_change_answer_names_a_finding_and_result_of_this_task() -> Result<()> {
    let (work, review) = Work::reviewed().await?;
    let built = work.built().await?;
    let other = work.desk.ready("Another task").await?;
    let elsewhere = work.desk.accept(&other, 0).await?;
    let mut one = SqliteConnectOptions::new()
        .filename(&work.desk.file)
        .connect()
        .await?;
    for (task, result, finding) in [
        (&work.task, &built, 4),
        (&other, &elsewhere, 1),
        (&work.task, &elsewhere, 1),
    ] {
        let insert = sqlx::query(
            "INSERT INTO finding_answers(space,review,finding,task,result,repaired,why)
            VALUES ('home',?,?,?,?,1,'Done')",
        )
        .bind(&review)
        .bind(finding)
        .bind(task)
        .bind(result);
        let error = insert.execute(&mut one).await.unwrap_err();
        assert_eq!(
            error.as_database_error().unwrap().message(),
            "no such finding or result of this change"
        );
    }
    Ok(())
}
