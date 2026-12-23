//! Only the owner ends work: they drop a task or complete an initiative, for exactly what was on
//! screen, and it is over once every worker is confirmed stopped. Each case runs over real
//! connections to one SQLite file. The Host, the repository and workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{
    initiative::Standing,
    phase::Status,
    point::{Point, Source, Stage},
};
use orchard_store::{
    Aim, Approve, Completing, Dropping, Ending, InitiativeView, NewsView, Refusal, Report, Store,
    TakingUp, Tap, Tapped, Told, Undoes, WarningView, Worker,
};
use sqlx::Result;

const AIM: Aim<'static> = Aim {
    name: "Install in one step",
    goal: "A new person has Orchard running after one command.",
    reached_when: "Somebody who never saw it did that.",
    wanted_by: Some("2027-01-30"),
};

/// What the page sends back when the owner taps Complete.
struct Screen {
    version: i64,
    results: Vec<String>,
    open: BTreeMap<String, String>,
    unchecked: BTreeMap<String, String>,
    waited_for_by: Vec<String>,
}

impl Screen {
    fn of(view: &InitiativeView) -> Self {
        let warning = warning(view);
        let states = |told: &BTreeMap<String, Told>| {
            let told = told.iter();
            told.map(|(task, told)| (task.clone(), told.state.clone()))
                .collect()
        };
        Self {
            version: view.version,
            results: warning.results.clone(),
            open: states(&warning.open),
            unchecked: states(&warning.unchecked),
            waited_for_by: warning.waited_for_by.clone(),
        }
    }

    fn sent(&self) -> Completing<'_> {
        Completing {
            version: self.version,
            results: &self.results,
            open: &self.open,
            unchecked: &self.unchecked,
            waited_for_by: &self.waited_for_by,
        }
    }
}

fn warning(view: &InitiativeView) -> &WarningView {
    view.warning.as_ref().unwrap()
}

impl Desk {
    async fn initiative(&self) -> Result<String> {
        let made = self.store.create_initiative(tap(), &self.project, AIM);
        Ok(done(made.await?))
    }

    async fn with(&self, initiative: &str, task: String) -> Result<String> {
        let moved = self.store.move_task(tap(), &task, None, Some(initiative));
        done(moved.await?);
        Ok(task)
    }

    async fn shows(&self, initiative: &str) -> Result<InitiativeView> {
        let one = self.store.initiative("home", initiative).await?.unwrap();
        // The list says the same, without the warning.
        let all = self.store.initiatives("home").await?;
        let listed = all.into_iter().find(|listed| listed.id == initiative);
        let warning = one.warning.clone();
        assert_eq!(
            InitiativeView {
                warning,
                ..listed.unwrap()
            },
            one
        );
        Ok(one)
    }

    async fn complete(&self, initiative: &str) -> Result<Tapped<Vec<Worker>>> {
        let screen = Screen::of(&self.shows(initiative).await?);
        let complete = self.store.complete(tap(), initiative, screen.sent());
        complete.await
    }

    async fn open_again(&self, initiative: &str) -> Result<()> {
        let version = self.shows(initiative).await?.version;
        let opened = self.store.open_initiative(tap(), initiative, version);
        assert_eq!(done(opened.await?), version + 1);
        Ok(())
    }
}

#[tokio::test]
async fn an_initiative_is_kept_and_a_task_is_in_one_of_its_own_project() -> Result<()> {
    let mut desk = Desk::open().await?;
    let first = desk.initiative().await?;
    let task = desk.with(&first, desk.ready("A").await?).await?;
    let elsewhere = new_project(&desk.store).await?;
    let foreign = done(desk.store.create_initiative(tap(), &elsewhere, AIM).await?);
    let second = desk.initiative().await?;
    desk.restart().await?;

    let view = desk.shows(&first).await?;
    let aim = Aim {
        name: &view.name,
        goal: &view.goal,
        reached_when: &view.reached_when,
        wanted_by: view.wanted_by.as_deref(),
    };
    assert_eq!(format!("{aim:?}"), format!("{AIM:?}"));
    assert_eq!((view.version, &view.tasks), (1, &vec![task.clone()]));

    let store = &desk.store;
    let move_to = async |was, to| store.move_task(tap(), &task, was, to).await;
    let missing = Tapped::Refused(Refusal::Missing);
    assert_eq!(move_to(Some(&*first), Some(&*foreign)).await?, missing);
    assert_eq!(move_to(Some(&*first), Some("i99")).await?, missing);
    let outdated = Tapped::Refused(Refusal::Outdated);
    assert_eq!(move_to(None, Some(&*second)).await?, outdated);
    done(move_to(Some(&*first), Some(&*second)).await?);
    assert_eq!(desk.shows(&first).await?.standing, Standing::Empty);
    assert_eq!(desk.shows(&second).await?.tasks, [&*task]);
    done(move_to(Some(&*second), None).await?);
    assert!(desk.shows(&second).await?.tasks.is_empty());

    let shorter = Aim {
        wanted_by: None,
        ..AIM
    };
    let change = store.change_initiative(tap(), &first, 1, shorter);
    assert_eq!(done(change.await?), 2);
    let old = store.change_initiative(tap(), &first, 1, AIM).await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.shows(&first).await?.wanted_by, None);
    let nowhere = store.create_initiative(tap(), "j99", AIM).await?;
    assert_eq!(nowhere, Tapped::Refused(Refusal::Missing));
    Ok(())
}

#[tokio::test]
async fn a_dropped_task_stops_keeps_its_work_and_can_be_taken_up() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (task, waiter) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.set(&waiter, None, &[on(&task)]).await?.unwrap());
    let finished = desk.ready("Finished").await?;
    desk.accept_all(&finished).await?;
    desk.merged(&finished, true).await?;
    done(desk.set(&finished, None, &[on(&task)]).await?.unwrap());
    let bystander = desk.ready("Bystander").await?;
    let bystander = done(desk.start(&bystander, 0).await?).worker;
    let result = desk.accept(&task, 0).await?;
    let worker = done(desk.start(&task, 1).await?).worker;
    assert_eq!(desk.plan(&task).await?.waited_for_by, [&*waiter]);
    let mut seen = 0;
    desk.news(&mut seen).await?;

    // Every part of what was on screen has to be so.
    let stops = [(worker.phase.clone(), 1)];
    let waited = [waiter.clone()];
    let shown = Dropping {
        publication: 1,
        result: None,
        stops: &stops,
        waited_for_by: &waited,
        note: "Not worth it",
    };
    let wrong = [
        Dropping {
            publication: 0,
            ..shown
        },
        Dropping {
            result: Some(&result),
            ..shown
        },
        Dropping {
            stops: &[],
            ..shown
        },
        Dropping {
            waited_for_by: &[],
            ..shown
        },
    ];
    for wrong in wrong {
        let refused = desk.store.drop_task(tap(), &task, wrong).await?;
        assert_eq!(refused, Tapped::Refused(Refusal::Outdated), "{wrong:?}");
    }
    assert_eq!(desk.phases(&task).await?[1].1, Status::Working);

    let once = named("drop it");
    let cut_off = desk.store.drop_task(once, &task, shown).await?;
    assert_eq!(cut_off, Tapped::Done(vec![worker.clone()]));
    let again = desk.store.drop_task(once, &task, shown).await?;
    assert_eq!(again, Tapped::Repeat(task.clone()));
    let twice = desk
        .store
        .drop_task(
            tap(),
            &task,
            Dropping {
                stops: &[],
                ..shown
            },
        )
        .await?;
    assert_eq!(twice, Tapped::Refused(Refusal::Outdated));
    assert_eq!(
        desk.news(&mut seen).await?,
        ["“A” was dropped. Choose what Implement of “B” waits for instead."]
    );
    let says = desk.plan(&waiter).await?.says.unwrap();
    assert!(
        says.contains("was dropped, so that will not happen"),
        "{says}"
    );

    // The worker can save nothing more, and whatever it reports, the owner stopped it.
    assert!(!desk.store.fence(&worker).await?);
    assert!(
        desk.store.fence(&bystander).await?,
        "that one works for another task"
    );
    desk.store
        .end_run(&worker, Ending::Failed, "", None)
        .await?;
    let view = desk.store.task("home", &task).await?.unwrap();
    assert_eq!(view.phases[1].runs[0].ending, Some(Ending::Stopped));
    desk.restart().await?;
    let left = desk.store.repair("home").await?.workers;
    assert!(
        left.iter()
            .any(|loose| loose.worker == worker && !loose.stopped)
    );
    desk.store.confirm_stopped(&worker).await?;

    // Nothing of it goes on.
    let dropped = || Refusal::Dropped;
    assert_eq!(desk.plan(&task).await?.stage, Stage::Dropped);
    assert_eq!(desk.start(&task, 1).await?, Tapped::Refused(dropped()));
    let approve = Approve {
        revision: 1,
        newest: 1,
        publication: 1,
        plan: 0,
        closes: &[],
        stops: &[],
        outdates: &[],
    };
    let approved = desk.store.approve(tap(), &task, approve).await?;
    assert_eq!(approved, Tapped::Refused(dropped()));
    let undoes = Undoes {
        publication: 1,
        ..Undoes::default()
    };
    let reopened = desk.store.reopen(tap(), &result, undoes, "Again").await?;
    assert_eq!(reopened, Tapped::Refused(dropped()));

    // Its work is as it was.
    for wrong in [
        TakingUp {
            publication: 0,
            ..TakingUp::default()
        },
        TakingUp {
            publication: 1,
            result: Some(&result),
            opens: None,
        },
        TakingUp {
            publication: 1,
            result: None,
            opens: Some(("i1", 1)),
        },
    ] {
        let refused = desk.store.take_up(tap(), &task, wrong).await?;
        assert_eq!(refused, Tapped::Refused(Refusal::Outdated), "{wrong:?}");
    }
    desk.take_up(&task).await?;
    assert_eq!(
        desk.news(&mut seen).await?,
        ["The design of “A” is approved."]
    );
    let phases = desk.phases(&task).await?;
    assert_eq!((phases[0].1, phases[1].1), (Status::Done, Status::Stopped));
    desk.accept_all(&task).await?;

    // One that was proposed cannot be accepted while its task is dropped.
    let other = desk.ready("C").await?;
    let result = desk.propose(&done(desk.start(&other, 0).await?)).await?;
    assert_eq!(desk.drop(&other).await?, []);
    let decided = desk.decide(&desk.store, tap(), &result).await?;
    assert_eq!(decided, Tapped::Refused(dropped()));
    desk.take_up(&other).await?;
    done(desk.decide(&desk.store, tap(), &result).await?);
    Ok(())
}

#[tokio::test]
async fn it_asks_once_nothing_is_open_and_not_twice() -> Result<()> {
    let desk = Desk::open().await?;
    let it = desk.initiative().await?;
    let stands = async || -> Result<Standing> { Ok(desk.shows(&it).await?.standing) };
    assert_eq!(stands().await?, Standing::Empty);
    let task = desk.with(&it, desk.ready("A").await?).await?;
    desk.accept_all(&task).await?;
    assert_eq!(
        stands().await?,
        Standing::UnderWay,
        "accepted is still open"
    );
    desk.merged(&task, true).await?;
    assert_eq!(stands().await?, Standing::Asks);
    desk.unreadable(Source::Repository, None).await?;
    assert_eq!(stands().await?, Standing::Asks);

    let view = desk.shows(&it).await?;
    let says = &warning(&view).unchecked[&task].says;
    assert!(
        says.starts_with("“A” was done when Orchard last looked, on 20"),
        "{says}"
    );
    assert_eq!(done(desk.complete(&it).await?), []);
    let view = desk.shows(&it).await?;
    assert_eq!((view.standing, view.version), (Standing::Completed, 2));
    assert_eq!(view.confirmed.unwrap().1, "drew");
    assert_eq!(
        desk.plan(&task).await?.stage,
        Stage::Done,
        "it was not dropped"
    );

    desk.open_again(&it).await?;
    assert_eq!(stands().await?, Standing::OpenAgain);
    let twice = desk.store.open_initiative(tap(), &it, 3).await?;
    assert_eq!(twice, Tapped::Refused(Refusal::Outdated));
    let next = desk.with(&it, desk.ready("B").await?).await?;
    assert_eq!(stands().await?, Standing::UnderWay);
    desk.drop(&next).await?;
    assert_eq!(stands().await?, Standing::Asks);
    Ok(())
}

/// An initiative with a task in every state, and one elsewhere that waits.
struct Mixed {
    desk: Desk,
    it: String,
    runs: String,
    worker: Worker,
    /// Merged, and its flag is on for some.
    rolling: String,
    result: String,
    /// Done, and nobody can see that now.
    unread: String,
    waiter: String,
}

impl Mixed {
    async fn new() -> Result<Self> {
        let desk = Desk::open().await?;
        let it = desk.initiative().await?;
        let rolling = desk.with(&it, desk.ready("Rolling").await?).await?;
        done(desk.set(&rolling, Some("new-charts"), &[]).await?.unwrap());
        let result = desk.accept_all(&rolling).await?;
        desk.merged(&rolling, true).await?;
        let unread = desk.with(&it, desk.ready("Unread").await?).await?;
        desk.accept_all(&unread).await?;
        desk.merged(&unread, true).await?;
        desk.unreadable(Source::Repository, Some(&unread)).await?;
        let runs = desk.with(&it, desk.ready("Runs").await?).await?;
        done(
            desk.set(&runs, None, &[until(&rolling, Point::Merged)])
                .await?
                .unwrap(),
        );
        let worker = done(desk.start(&runs, 0).await?).worker;
        let waiter = desk.ready("Elsewhere").await?;
        done(
            desk.set(&waiter, None, &[until(&rolling, Point::Done)])
                .await?
                .unwrap(),
        );
        let all = Self {
            desk,
            it,
            runs,
            worker,
            rolling,
            result,
            unread,
            waiter,
        };
        all.on_for("10%").await?;
        Ok(all)
    }

    async fn on_for(&self, on_for: &str) -> Result<()> {
        let report = Report {
            source: FLAGS,
            flag: Some("new-charts"),
            points: &[(Point::FlagSome, true), (Point::FlagEveryone, false)],
            on_for: Some(on_for),
            ..repository(&self.rolling, &self.result, true)
        };
        self.desk.store.report(report).await?;
        Ok(())
    }
}

#[tokio::test]
async fn completing_drops_what_was_shown_and_ends_when_all_has_stopped() -> Result<()> {
    let mut all = Mixed::new().await?;
    let view = all.desk.shows(&all.it).await?;
    assert_eq!(view.standing, Standing::UnderWay);
    assert_eq!(view.running, [all.worker.clone()]);
    let warning = warning(&view);
    let open = [&all.rolling, &all.runs].map(|task| &*warning.open[task].says);
    let expected = [
        "“Rolling” is merged and stays merged. Its flag stays on for 10%.",
        "“Runs” is cancelled. Its work so far is kept.",
    ];
    assert_eq!(open, expected);
    assert_eq!(warning.open.len(), 2);
    assert_eq!(warning.unchecked.keys().collect::<Vec<_>>(), [&all.unread]);
    assert_eq!(
        warning.waited_for_by,
        [&*all.waiter],
        "the ones inside go with it"
    );
    assert_eq!(warning.results.len(), 2);

    // What is dropped before is no part of it any more.
    let gone = all
        .desk
        .with(&all.it, all.desk.ready("Gone").await?)
        .await?;
    all.desk.accept_all(&gone).await?;
    all.desk.drop(&gone).await?;
    let now = all.desk.shows(&all.it).await?;
    assert_eq!((self::warning(&now), now.tasks.len()), (warning, 4));

    // With another flag nobody knows how far that is on.
    let desk = &all.desk;
    done(
        desk.set(&all.rolling, Some("other-charts"), &[])
            .await?
            .unwrap(),
    );
    let now = desk.shows(&all.it).await?;
    let says = &self::warning(&now).open[&all.rolling].says;
    let unknown = "“Rolling” is merged and stays merged. Its flag stays as it is.";
    assert_eq!(says, unknown);
    done(
        desk.set(&all.rolling, Some("new-charts"), &[])
            .await?
            .unwrap(),
    );

    // Any difference to what was shown, and nothing happens.
    let refused = Tapped::Refused(Refusal::Outdated);
    let mut wrong: Vec<Screen> = (0..6).map(|_| Screen::of(&view)).collect();
    wrong[0].version = 0;
    wrong[1].results.pop();
    wrong[2].open.remove(&all.runs);
    wrong[3].unchecked.clear();
    wrong[4].waited_for_by.clear();
    wrong[5].open.insert(all.runs.clone(), "ready".into());
    for (number, screen) in wrong.iter().enumerate() {
        let tapped = all.desk.store.complete(tap(), &all.it, screen.sent());
        assert_eq!(tapped.await?, refused, "{number}");
    }
    let screen = Screen::of(&view);
    all.on_for("50%").await?;
    let tapped = all.desk.store.complete(tap(), &all.it, screen.sent());
    assert_eq!(tapped.await?, refused, "more people have it now");
    let screen = Screen::of(&all.desk.shows(&all.it).await?);
    let new = all.desk.ready("New").await?;
    let new = all.desk.with(&all.it, new).await?;
    let tapped = all.desk.store.complete(tap(), &all.it, screen.sent());
    assert_eq!(tapped.await?, refused, "a task came in");
    assert_eq!(all.desk.phases(&all.runs).await?[0].1, Status::Working);

    let words = all.desk.plan(&all.rolling).await?.words;
    let mut seen = 0;
    all.desk.news(&mut seen).await?;
    let once = named("complete it");
    let screen = Screen::of(&all.desk.shows(&all.it).await?);
    let cut_off = all
        .desk
        .store
        .complete(once, &all.it, screen.sent())
        .await?;
    assert_eq!(cut_off, Tapped::Done(vec![all.worker.clone()]));
    let again = all
        .desk
        .store
        .complete(once, &all.it, screen.sent())
        .await?;
    assert_eq!(again, Tapped::Repeat(all.it.clone()));

    // It is over only once the worker has stopped, also for the next Host.
    all.desk.restart().await?;
    let desk = &all.desk;
    let view = desk.shows(&all.it).await?;
    assert_eq!(view.standing, Standing::Completing);
    assert_eq!(view.running, [all.worker.clone()]);
    let left = desk.store.repair("home").await?.workers;
    assert!(left.iter().any(|loose| loose.worker == all.worker));
    desk.store.confirm_stopped(&all.worker).await?;
    assert_eq!(desk.shows(&all.it).await?.standing, Standing::Completed);

    // Nothing merged and no flag was touched, and what was done stays done.
    let unfresh = |words: Vec<orchard_store::WordView>| {
        let words = words.into_iter();
        words
            .map(|word| (word.at, word.point, word.reached, word.on_for))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        unfresh(desk.plan(&all.rolling).await?.words),
        unfresh(words)
    );
    let stages = [
        (&all.rolling, Stage::Dropped),
        (&all.runs, Stage::Dropped),
        (&new, Stage::Dropped),
        (&all.unread, Stage::Done),
    ];
    for (task, stage) in stages {
        assert_eq!(desk.plan(task).await?.stage, stage);
    }
    // No news that one inside waits again. What is merged is news only because one elsewhere waits
    // for more than that.
    let news: Vec<NewsView> = desk.store.news_after("home", seen, 1000).await?;
    let says: Vec<_> = news.iter().map(|news| &*news.says).collect();
    assert_eq!(
        says,
        [
            "“Rolling” was dropped. Choose what Implement of “Elsewhere” waits for instead.",
            "“Runs” was dropped.",
            "“New” was dropped."
        ]
    );
    Ok(())
}

#[tokio::test]
async fn a_complete_initiative_stays_so_until_the_owner_opens_it() -> Result<()> {
    let desk = Desk::open().await?;
    let it = desk.initiative().await?;
    let task = desk.with(&it, desk.ready("A").await?).await?;
    let result = desk.accept_all(&task).await?;
    desk.merged(&task, true).await?;
    let dropped = desk.with(&it, desk.ready("B").await?).await?;
    desk.drop(&dropped).await?;
    done(desk.complete(&it).await?);

    let store = &desk.store;
    let closed = Refusal::InitiativeComplete;
    let other = desk.ready("C").await?;
    let moved = store.move_task(tap(), &other, None, Some(&it)).await?;
    assert_eq!(moved, Tapped::Refused(closed));
    let moved = store.move_task(tap(), &task, Some(&it), None).await?;
    assert_eq!(moved, Tapped::Refused(closed));
    let changed = store.change_initiative(tap(), &it, 2, AIM).await?;
    assert_eq!(changed, Tapped::Refused(closed));
    assert_eq!(
        desk.complete(&it).await?,
        Tapped::Refused(Refusal::Outdated)
    );

    // A merge that is taken back does not open it.
    done(desk.say(&task, Point::Merged, false).await?.unwrap());
    assert_eq!(desk.shows(&it).await?.standing, Standing::Completed);

    // Going on with one of its tasks does, if the tap says so.
    let undoes = |opens| Undoes {
        publication: 1,
        opens,
        ..Undoes::default()
    };
    for opens in [None, Some((&*it, 1)), Some(("i99", 2))] {
        let reopened = store.reopen(tap(), &result, undoes(opens), "Again").await?;
        assert_eq!(reopened, Tapped::Refused(Refusal::Outdated), "{opens:?}");
    }
    let without = store
        .reopen(tap(), &result, undoes(Some((&*it, 2))), "")
        .await?;
    assert_eq!(without, Tapped::Refused(Refusal::NoteNeeded));
    assert_eq!(desk.shows(&it).await?.version, 2, "a refused tap opened it");
    let reopened = store.reopen(tap(), &result, undoes(Some((&*it, 2))), "Again");
    done(reopened.await?);
    let view = desk.shows(&it).await?;
    assert_eq!((view.standing, view.version), (Standing::UnderWay, 3));
    assert_eq!(desk.plan(&dropped).await?.stage, Stage::Dropped);

    desk.accept_all(&task).await?;
    done(desk.complete(&it).await?);
    let take_up = |opens| TakingUp {
        publication: 1,
        result: None,
        opens,
    };
    let refused = store.take_up(tap(), &dropped, take_up(None)).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Outdated));
    done(
        store
            .take_up(tap(), &dropped, take_up(Some((&it, 4))))
            .await?,
    );
    assert_eq!(desk.shows(&it).await?.standing, Standing::UnderWay);
    Ok(())
}

#[tokio::test]
async fn a_done_task_that_nobody_can_check_says_when_it_was_last_read() -> Result<()> {
    let desk = Desk::open().await?;
    let it = desk.initiative().await?;
    let task = desk.with(&it, desk.ready("A").await?).await?;
    done(desk.set(&task, Some("new-charts"), &[]).await?.unwrap());
    let result = desk.accept_all(&task).await?;
    desk.merged(&task, true).await?;
    let on = Report {
        source: FLAGS,
        flag: Some("new-charts"),
        points: &[(Point::FlagSome, true), (Point::FlagEveryone, true)],
        ..repository(&task, &result, true)
    };
    desk.store.report(on).await?;
    let last = async || -> Result<Option<i64>> {
        let warning = desk.shows(&it).await?.warning.unwrap();
        let told = warning.unchecked.get(&task);
        Ok(told.map(|told| told.state.parse().unwrap()))
    };
    assert_eq!(last().await?, None);
    let words = desk.plan(&task).await?.words;
    let (merged, flag) = (words[0].read_at, words[1].read_at);
    assert!(merged < flag);
    desk.unreadable(FLAGS, None).await?;
    assert_eq!(last().await?, Some(flag), "the merge can still be read");
    desk.unreadable(Source::Repository, None).await?;
    assert_eq!(
        last().await?,
        Some(merged),
        "since then not all of it was seen"
    );
    Ok(())
}

#[tokio::test]
async fn clients_hear_what_changes_in_an_initiative() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("A").await?;
    let cursor = async || -> Result<i64> { Ok(desk.store.changes("home", None).await?.cursor) };
    let told = async |cursor| -> Result<Vec<String>> {
        Ok(desk.store.changes("home", Some(cursor)).await?.projects)
    };
    let before = cursor().await?;
    let it = desk.initiative().await?;
    assert_eq!(told(before).await?, [&*desk.project]);
    let before = cursor().await?;
    desk.with(&it, task.clone()).await?;
    assert_eq!(told(before).await?, [&*desk.project]);
    let before = cursor().await?;
    done(desk.store.move_task(tap(), &task, Some(&it), None).await?);
    assert_eq!(told(before).await?, [&*desk.project]);
    let before = cursor().await?;
    done(desk.complete(&it).await?);
    assert_eq!(told(before).await?, [&*desk.project]);
    Ok(())
}

#[tokio::test]
async fn a_task_that_comes_in_while_it_is_completed_is_never_left_open() -> Result<()> {
    let desk = Desk::open().await?;
    let other = Store::open(&desk.file).await?;
    let mut both = [0, 0];
    for turn in 0..20 {
        let it = desk.initiative().await?;
        desk.with(&it, desk.ready("A").await?).await?;
        let late = desk.ready("Late").await?;
        let screen = Screen::of(&desk.shows(&it).await?);
        let complete = desk.store.complete(tap(), &it, screen.sent());
        let comes = other.move_task(tap(), &late, None, Some(&it));
        let (completed, came) = if turn % 2 == 0 {
            tokio::join!(complete, comes)
        } else {
            let (came, completed) = tokio::join!(comes, complete);
            (completed, came)
        };
        let view = desk.shows(&it).await?;
        match (completed?, came?) {
            (Tapped::Done(_), Tapped::Refused(Refusal::InitiativeComplete)) => {
                assert_eq!((view.standing, view.tasks.len()), (Standing::Completed, 1));
                both[0] += 1;
            }
            (Tapped::Refused(Refusal::Outdated), Tapped::Done(())) => {
                assert_eq!((view.standing, view.tasks.len()), (Standing::UnderWay, 2));
                both[1] += 1;
            }
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(both.iter().sum::<i32>(), 20);
    Ok(())
}

#[tokio::test]
async fn a_crash_while_completing_leaves_all_or_nothing() -> Result<()> {
    let complete = async |store: &Store, tap: Tap<'_>, it: &str, screen: &Screen| {
        let done = store.complete(tap, it, screen.sent()).await?;
        assert!(!matches!(done, Tapped::Refused(_)), "{done:?}");
        Ok::<_, sqlx::Error>(matches!(done, Tapped::Done(_)))
    };
    for pauses in 0..600 {
        let desk = Desk::open().await?;
        let other = Store::open(&desk.file).await?;
        let it = desk.initiative().await?;
        let runs = desk.with(&it, desk.ready("Runs").await?).await?;
        let worker = done(desk.start(&runs, 0).await?).worker;
        desk.with(&it, desk.ready("Waits").await?).await?;
        let mut seen = 0;
        desk.news(&mut seen).await?;
        let screen = Screen::of(&desk.shows(&it).await?);
        let once = named("complete");
        let first = cut_short(pauses, complete(&desk.store, once, &it, &screen));
        let finished = first.await.transpose()?;
        // The write that was cut short can still be on its way, and this waits for it.
        other.holder("home", &worker.phase).await?;
        let view = other.initiative("home", &it).await?.unwrap();
        let dropped = warning(&view).open.is_empty();
        let news = desk.news(&mut seen).await?.len();
        let expected = match view.standing {
            Standing::UnderWay => (false, 0, 1),
            Standing::Completing => (true, 2, 2),
            other => panic!("{other:?} after {pauses}"),
        };
        assert_eq!((dropped, news, view.version), expected, "after {pauses}");
        let active = other.fence(&worker).await?;
        assert_eq!(active, !dropped, "after {pauses}");
        if finished.is_some() {
            assert!(pauses >= 5 && dropped, "only {pauses} cuts");
            return Ok(());
        }
        if dropped {
            assert!(!complete(&other, once, &it, &screen).await?, "done twice");
        }
    }
    panic!("never finished")
}
