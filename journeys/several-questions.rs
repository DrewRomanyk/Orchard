// Guards rights, tap, data: who answers which question, what one tap answers, and that each counts once
// Runs with: any
// In Orchard: yes
//! A run asks several questions at once and ends. Each is answered for itself, by the owner or by the
//! Lead, and the phase goes on once, when none of them is open. Each case runs over real connections to
//! one SQLite file. The Host, the workers and the Lead are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::{collections::BTreeMap, os::unix::process::ExitStatusExt, path::Path};

use desk::*;
use orchard_core::{
    phase::Status,
    question::{Kind, Refused, State},
};
use orchard_store::{
    Answered, Approve, Asked, Asking, Asks, ChangesShown, Choice, GoesOn, LeadStarted, Moved,
    PauseShown, Progress, Receiver, Refusal, RequestView, Running, Saving, Store, Tapped, Undoes,
    Wording, Worker,
};
use sqlx::{ConnectOptions, Connection, Result, sqlite::SqliteConnectOptions};

const ENDED: Receiver<'static> = Receiver {
    generation: 1,
    working: false,
    outdates: None,
};
const SAVING: Saving<'static> = Saving {
    after: 0,
    files: "base",
    note: "",
    handled: &[],
};

fn asking(ask: &str) -> Asking {
    Asking {
        kind: Kind::Clarification,
        blocking: true,
        requested_scope: None,
        section: None,
        wording: Wording {
            ask: ask.into(),
            options: vec![
                ("Yes".into(), "Louder".into()),
                ("No".into(), "Quieter".into()),
            ],
            ..Wording::default()
        },
    }
}

/// With the first option.
fn yes(question: &RequestView) -> Choice<'_> {
    Choice {
        request: &question.id,
        version: question.version,
        publication: question.publication,
        wording: question.worded.number,
        response: Some(&question.worded.responses[0]),
        note: "",
    }
}

fn no<T>(why: Refused) -> Tapped<T> {
    Tapped::Refused(Refusal::Answer(why))
}

struct Team {
    desk: Desk,
    task: String,
    phase: String,
    worker: Worker,
    ids: Vec<String>,
}

impl Team {
    async fn asks(asks: &[&str]) -> Result<Self> {
        Self::on(Desk::open().await?, asks).await
    }

    /// The Lead gets them, and has read them.
    async fn with_lead(asks: &[&str]) -> Result<(Self, Worker)> {
        let desk = Desk::open().await?;
        let codex = desk.store.set_balanced(tap(), "codex", true, false);
        done(codex.await?);
        let lead = (desk.store).set_lead(tap(), &desk.project, Some("codex"), true, None, None);
        done(lead.await?);
        let team = Self::on(desk, asks).await?;
        for question in team.questions().await? {
            assert!(question.with_lead, "{:?}", question.owner_because);
        }
        let (store, project) = (&team.desk.store, &team.desk.project);
        let start = store.start_lead("home", project, "notes", order().policy, order().reach);
        let LeadStarted::New(lead) = start.await? else {
            panic!("no Lead")
        };
        store.lease(&lead.worker, order().policy).await?;
        Ok((team, lead.worker))
    }

    async fn on(desk: Desk, asks: &[&str]) -> Result<Self> {
        let task = desk.ready("Volume").await?;
        let worker = done(desk.start(&task, 0).await?).worker;
        desk.store.runs_for(&worker, "drew").await?;
        let all: Vec<_> = asks.iter().map(|ask| asking(ask)).collect();
        let asked = desk.store.ask(&worker, SAVING, &all, order().policy);
        let Asked::New(ids) = asked.await? else {
            panic!("not asked")
        };
        desk.store.confirm_stopped(&worker).await?;
        assert_eq!(ids.len(), asks.len());
        Ok(Self {
            desk,
            task,
            phase: worker.phase.clone(),
            worker,
            ids,
        })
    }

    async fn questions(&self) -> Result<Vec<RequestView>> {
        let mut all = Vec::new();
        for id in &self.ids {
            all.push(self.desk.store.request("home", id).await?.unwrap());
        }
        Ok(all)
    }

    async fn status(&self) -> Result<Status> {
        Ok(self.desk.phases(&self.task).await?.remove(0).1)
    }

    /// What waits for the next worker: which question, and what was said.
    async fn told(&self) -> Result<Vec<(String, String)>> {
        let view = self.desk.store.task("home", &self.task).await?.unwrap();
        let waiting = view.phases.into_iter().next().unwrap().waiting.into_iter();
        Ok(waiting.map(|one| (one.about, one.text)).collect())
    }

    /// One tap that also lets the phase go on.
    async fn goes_on(&self, name: &str, choices: &[Choice<'_>]) -> Result<Tapped<usize>> {
        let seen = self.desk.sees(&self.task).await?;
        self.goes_on_as(seen, name, choices).await
    }

    /// The same from a page that showed `pause`.
    async fn goes_on_as(
        &self,
        pause: PauseShown,
        name: &str,
        choices: &[Choice<'_>],
    ) -> Result<Tapped<usize>> {
        let from = self.desk.starts_from().await?;
        let on = GoesOn {
            account: "codex",
            asks: &Asks::NOTHING,
            plan: 0,
            newest: 1,
            pause,
            without: None,
            starts_from: &from,
        };
        let said = (self.desk.store).answer_and_go_on(named(name), choices, ENDED, on);
        Ok(counted(said.await?))
    }

    async fn records(&self, choices: &[Choice<'_>]) -> Result<Tapped<usize>> {
        Ok(counted(
            self.desk.store.answer(tap(), choices, ENDED).await?,
        ))
    }

    async fn starts(&self) -> Result<Vec<Worker>> {
        let who = Some("drew");
        let mut all = Vec::new();
        for one in self.desk.store.to_start("home").await? {
            let start = (self.desk.store).start_approved("home", &one.phase, "base", order(), who);
            all.push(start.await?.expect("it may start").worker);
        }
        Ok(all)
    }
}

fn counted<T>(tapped: Tapped<Vec<T>>) -> Tapped<usize> {
    match tapped {
        Tapped::Done(all) => Tapped::Done(all.len()),
        Tapped::Repeat(about) => Tapped::Repeat(about),
        Tapped::Refused(why) => Tapped::Refused(why),
    }
}

#[tokio::test]
async fn a_run_asks_all_of_its_questions_at_once_and_only_then() -> Result<()> {
    let team = Team::asks(&["A?", "B?", "C?"]).await?;
    let store = &team.desk.store;
    let questions = team.questions().await?;
    let asks: Vec<_> = questions.iter().map(|q| &*q.worded.wording.ask).collect();
    assert_eq!(asks, ["A?", "B?", "C?"]);
    assert!(
        questions
            .iter()
            .all(|q| q.asked_at == questions[0].asked_at)
    );
    let places = "SELECT id||place FROM requests ORDER BY place";
    let places: Vec<String> = sqlx::query_scalar(places).fetch_all(&team.desk.raw).await?;
    let expected = team.ids.iter().zip(1..).map(|(id, n)| format!("{id}{n}"));
    assert_eq!(places, expected.collect::<Vec<_>>());

    // The answer to the call was lost, so it comes again. Anything else is another call of a run that ended.
    let again = async |asks: &[&str]| {
        let all: Vec<_> = asks.iter().map(|ask| asking(ask)).collect();
        store.ask(&team.worker, SAVING, &all, order().policy).await
    };
    let same = again(&["A?", "B?", "C?"]).await?;
    assert_eq!(same, Asked::Already(team.ids.clone()));
    for other in [
        &["A?"][..],
        &["B?", "A?", "C?"],
        &["A?", "B?"],
        &["A?", "B?", "C?", "D?"],
        &["D?"],
    ] {
        let fenced = Asked::NotSaved(Progress::Fenced);
        assert_eq!(again(other).await?, fenced, "{other:?}");
    }
    assert_eq!(team.status().await?, Status::Asks);
    Ok(())
}

#[tokio::test]
async fn nobody_asks_none_or_more_than_five_or_about_no_approval() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Volume").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    let ask = async |many: usize| {
        let all: Vec<_> = (0..many).map(|n| asking(&n.to_string())).collect();
        desk.store.ask(&worker, SAVING, &all, order().policy).await
    };
    assert!(ask(0).await.is_err());
    assert!(ask(6).await.is_err());
    // Nothing of it is there, and the run goes on.
    assert_eq!(desk.phases(&task).await?[0].1, Status::Working);
    let Asked::New(ids) = ask(5).await? else {
        panic!("not asked")
    };
    assert_eq!(ids.len(), 5);
    let copy =
        "INSERT INTO requests(space,id,task,phase,generation,publication,kind,blocking,content,
        with_lead) SELECT space,'other',task,phase,generation+1,2,kind,blocking,content,0
        FROM requests LIMIT 1";
    let refused = sqlx::query(copy).execute(&desk.raw).await.unwrap_err();
    assert!(refused.to_string().contains("needs a yes"), "{refused}");
    Ok(())
}

#[tokio::test]
async fn one_tap_answers_all_and_lets_the_same_phase_go_on_once() -> Result<()> {
    let team = Team::asks(&["A?", "B?", "C?"]).await?;
    let all = team.questions().await?;
    let mut choices: Vec<_> = all.iter().map(yes).collect();
    choices[1] = Choice {
        response: None,
        note: "Only at night",
        ..choices[1]
    };
    let page = team.desk.sees(&team.task).await?;
    let first = team.goes_on_as(page, "tap", &choices).await?;
    assert_eq!(first, Tapped::Done(3));
    // Its answer was lost, so the same tap comes again.
    let again = team.goes_on_as(page, "tap", &choices).await?;
    assert_eq!(again, Tapped::Repeat(team.ids[0].clone()));
    // One with less, more or other words is not the same.
    for other in [&choices[..2], &[choices[0], choices[2], choices[1]]] {
        let changed = team.goes_on_as(page, "tap", other).await?;
        assert_eq!(changed, Tapped::Refused(Refusal::Conflict));
    }
    // Nor is one that answers another wording, whichever question that is about.
    for place in 0..3 {
        let mut other = choices.clone();
        other[place].wording += 1;
        let changed = team.goes_on_as(page, "tap", &other).await?;
        assert_eq!(changed, Tapped::Refused(Refusal::Conflict), "{place}");
    }
    let second = team.goes_on("second screen", &choices).await?;
    assert_eq!(second, no(Refused::Answered));

    let started = team.starts().await?;
    assert_eq!(started.len(), 1);
    assert_eq!((&started[0].phase, started[0].generation), (&team.phase, 2));
    assert_eq!(team.starts().await?.len(), 0);
    // All answers are in one batch, in the order of the questions.
    let batch = team.desk.store.lease(&started[0], order().policy).await?;
    let said: Vec<_> = batch.unwrap().messages.into_iter().collect();
    let said: Vec<_> = said.iter().map(|one| (&*one.about, &*one.value)).collect();
    let [a, b, c] = &team.ids[..] else { panic!() };
    assert_eq!(
        said,
        [
            (&**a, "Yes"),
            (&**b, "None of these\n\nOnly at night"),
            (&**c, "Yes")
        ]
    );
    Ok(())
}

#[tokio::test]
async fn while_one_is_open_nothing_goes_on() -> Result<()> {
    let team = Team::asks(&["A?", "B?", "C?"]).await?;
    let all = team.questions().await?;
    // A page that thinks that this was the last one. Nothing of the tap counts.
    let early = team.goes_on("early", &[yes(&all[1])]).await?;
    assert_eq!(early, Tapped::Refused(Refusal::Outdated));
    assert_eq!(team.told().await?, []);

    assert_eq!(team.records(&[yes(&all[1])]).await?, Tapped::Done(1));
    assert_eq!(team.status().await?, Status::Asks);
    assert_eq!(team.starts().await?.len(), 0);
    let started = team.desk.start(&team.task, 0).await?;
    assert!(matches!(started, Tapped::Refused(_)), "{started:?}");
    let early = team.goes_on("early too", &[yes(&all[0])]).await?;
    assert_eq!(early, Tapped::Refused(Refusal::Outdated));

    let rest = [yes(&all[0]), yes(&all[2])];
    assert_eq!(team.goes_on("last", &rest).await?, Tapped::Done(2));
    let told: Vec<_> = team.told().await?.into_iter().map(|one| one.0).collect();
    assert_eq!(told, ["B?", "A?", "C?"]);
    assert_eq!(team.starts().await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn a_tap_counts_as_a_whole_or_not_at_all() -> Result<()> {
    let team = Team::asks(&["A?", "B?"]).await?;
    let elsewhere = team.desk.ready("Elsewhere").await?;
    let elsewhere = team.desk.ask(&elsewhere).await?;
    let elsewhere = team.desk.store.request("home", &elsewhere).await?.unwrap();
    let all = team.questions().await?;
    let [a, b] = &all[..] else { panic!() };
    let gone = Choice {
        request: "gone",
        ..yes(b)
    };
    let old = Choice {
        version: b.version + 1,
        ..yes(b)
    };
    let empty = Choice {
        response: None,
        ..yes(b)
    };
    for (second, why) in [
        (gone, Refusal::Missing),
        (old, Refusal::Answer(Refused::Reworded)),
        (empty, Refusal::Answer(Refused::NoteNeeded)),
        (yes(a), Refusal::Answer(Refused::Answered)),
        (yes(&elsewhere), Refusal::Outdated),
    ] {
        let refused = team.records(&[yes(a), second]).await?;
        assert_eq!(refused, Tapped::Refused(why), "{second:?}");
    }
    assert_eq!(
        team.records(&[]).await?,
        Tapped::Refused(Refusal::Missing),
        "a tap without an answer"
    );
    assert_eq!(team.told().await?, []);
    let open = team.questions().await?;
    assert!(open.iter().all(|one| one.state == State::Open));
    Ok(())
}

/// Two windows answer other questions first and then the same one.
#[tokio::test]
async fn two_windows_leave_one_answer_to_each_question() -> Result<()> {
    for round in 0..12 {
        let team = Team::asks(&["A?", "B?", "C?"]).await?;
        let other = Store::open(&team.desk.file).await?;
        let all = team.questions().await?;
        let (mine, theirs) = ([yes(&all[0]), yes(&all[1])], [yes(&all[1]), yes(&all[2])]);
        let one = team.desk.store.answer(tap(), &mine, ENDED);
        let two = other.answer(tap(), &theirs, ENDED);
        let (one, two) = if round % 2 == 0 {
            tokio::try_join!(one, two)?
        } else {
            let (two, one) = tokio::try_join!(two, one)?;
            (one, two)
        };
        let both = [counted(one), counted(two)];
        assert!(both.contains(&Tapped::Done(2)), "{both:?}");
        assert!(both.contains(&no(Refused::Answered)), "{both:?}");
        assert_eq!(team.told().await?.len(), 2);
        assert_eq!(team.status().await?, Status::Asks);
        other.close().await;
    }
    Ok(())
}

/// The Lead settles one and passes the other up. The owner's tap is what starts the next worker.
#[tokio::test]
async fn the_lead_answers_some_and_the_owner_the_others() -> Result<()> {
    let (team, lead) = Team::with_lead(&["A?", "B?", "C?"]).await?;
    let store = &team.desk.store;
    let all = team.questions().await?;
    let policy = order().policy;
    let said = store.interpret(&lead, yes(&all[0]), "Scope in r1", policy);
    assert!(matches!(said.await?, Answered::Recorded(_)));
    let passed = store.pass_up(&lead, &all[1].id, 1, "Yours", None).await?;
    assert_eq!(passed, Moved::Done(2));
    assert_eq!(team.status().await?, Status::Asks);

    // The third one is still with the Lead, so the last answer of the owner lets nothing go on yet.
    let all = team.questions().await?;
    let early = team.goes_on("early", &[yes(&all[1])]).await?;
    assert_eq!(early, Tapped::Refused(Refusal::Outdated));
    // They answer that one too, and in place of the Lead what it said already.
    let choices = [yes(&all[0]), yes(&all[1]), yes(&all[2])];
    assert_eq!(team.goes_on("all", &choices).await?, Tapped::Done(3));
    let late = store.interpret(&lead, yes(&all[2]), "Scope in r1", policy);
    let late = late.await?;
    assert!(matches!(late, Answered::Refused(_)), "{late:?}");
    let all = team.questions().await?;
    assert!(all.iter().all(|one| one.state == State::Decided));
    let kept = all[0].interpretation.as_ref().unwrap();
    assert_eq!((&*kept.by, &*kept.basis), ("codex", "Scope in r1"));
    assert_eq!(team.starts().await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn a_last_answer_of_the_lead_starts_nothing() -> Result<()> {
    let (team, lead) = Team::with_lead(&["A?", "B?"]).await?;
    let all = team.questions().await?;
    assert_eq!(team.records(&[yes(&all[0])]).await?, Tapped::Done(1));
    let said = (team.desk.store).interpret(&lead, yes(&all[1]), "Scope", order().policy);
    assert!(matches!(said.await?, Answered::Recorded(_)));
    assert_eq!(team.status().await?, Status::Continue);
    assert_eq!(team.starts().await?.len(), 0);
    assert_eq!(team.desk.plan(&team.task).await?.goes_on, []);
    // The owner corrects the Lead, and that tap may let it go on.
    let all = team.questions().await?;
    assert_eq!(all[1].state, State::Interpreted);
    let corrects = team.goes_on("corrects", &[yes(&all[1])]).await?;
    assert_eq!(corrects, Tapped::Done(1));
    assert_eq!(team.starts().await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn the_owner_and_the_lead_at_once_leave_one_order() -> Result<()> {
    for round in 0..12 {
        let (team, lead) = Team::with_lead(&["A?", "B?"]).await?;
        let other = Store::open(&team.desk.file).await?;
        let all = team.questions().await?;
        let choices = [yes(&all[0]), yes(&all[1])];
        let owner = team.goes_on("owner", &choices);
        let said = other.interpret(&lead, choices[1], "Scope", order().policy);
        let (owner, said) = if round % 2 == 0 {
            tokio::try_join!(owner, said)?
        } else {
            let (said, owner) = tokio::try_join!(said, owner)?;
            (owner, said)
        };
        assert_eq!(owner, Tapped::Done(2), "the owner decides in any case");
        assert!(
            matches!(
                said,
                Answered::Recorded(_) | Answered::Refused(Refused::Answered)
            ),
            "{said:?}"
        );
        assert_eq!(team.starts().await?.len(), 1);
        other.close().await;
    }
    Ok(())
}

#[tokio::test]
async fn a_new_design_closes_what_is_open_and_keeps_what_was_answered() -> Result<()> {
    let team = Team::asks(&["A?", "B?", "C?"]).await?;
    let store = &team.desk.store;
    let all = team.questions().await?;
    assert_eq!(team.records(&[yes(&all[0])]).await?, Tapped::Done(1));
    let edited = store.revise(tap(), &team.task, "Quieter", 1).await?;
    assert!(matches!(edited, Tapped::Done(_)), "{edited:?}");
    let shown = |closes| Approve {
        revision: 2,
        newest: 2,
        publication: 1,
        plan: 0,
        accepted: 0,
        closes,
        stops: &[],
        outdates: &[],
        left_out: None,
        review: None,
        starts: None,
        drafts: None,
        optional: &[],
        rollouts: &[],
        changes: ChangesShown::default(),
    };
    // Every question that this closes was on screen.
    let some = [(team.ids[1].clone(), 1)];
    let late = store.approve(tap(), &team.task, shown(&some)).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    let both = [some[0].clone(), (team.ids[2].clone(), 1)];
    done(store.approve(tap(), &team.task, shown(&both)).await?);
    let states: Vec<_> = team.questions().await?.iter().map(|q| q.state).collect();
    assert_eq!(states, [State::Decided, State::Closed, State::Closed]);
    let late = team.records(&[yes(&all[1]), yes(&all[2])]).await?;
    assert_eq!(late, no(Refused::Closed));
    Ok(())
}

#[tokio::test]
async fn a_dropped_or_paused_task_keeps_its_questions() -> Result<()> {
    let team = Team::asks(&["A?", "B?"]).await?;
    let all = team.questions().await?;
    let choices = [yes(&all[0]), yes(&all[1])];
    team.desk.drop(&team.task).await?;
    let dropped = team.goes_on("dropped", &choices).await?;
    assert_eq!(dropped, Tapped::Refused(Refusal::Dropped));
    team.desk.take_up(&team.task).await?;
    assert_eq!(team.status().await?, Status::Asks);

    let (store, project) = (&team.desk.store, &team.desk.project);
    done(store.pause(tap(), project, 0, Running::MayFinish).await?);
    // The page showed the pause, so its answers count at once and the start waits.
    assert_eq!(team.goes_on("paused", &choices).await?, Tapped::Done(2));
    assert_eq!(team.desk.store.to_start("home").await?.len(), 0);
    let number = team.desk.sees(&team.task).await?.number;
    let held = store.starts_when_it_goes_on("home", project).await?;
    let held: Vec<_> = (held.iter())
        .map(|one| (one.phase.clone(), one.approval))
        .collect();
    assert_eq!(held.len(), 1);
    done(store.go_on(tap(), project, number, &held).await?);
    assert_eq!(team.starts().await?.len(), 1);
    Ok(())
}

/// The table as every Orchard before number 68 had it.
async fn with_older_requests(
    file: &Path,
    made: &BTreeMap<String, String>,
    number: i64,
) -> Result<()> {
    let table = made["requests"]
        .replace(
            "    place INTEGER NOT NULL DEFAULT 1 CHECK (place BETWEEN 1 AND 5),\n",
            "",
        )
        .replace(
            "UNIQUE (space, phase, generation, place)",
            "UNIQUE (space, phase, generation)",
        )
        .replace(
            "REFERENCES workers (space, phase, generation),",
            "REFERENCES workers (space, phase, generation),
    FOREIGN KEY (space, task, publication) REFERENCES publications (space, task, number),",
        );
    assert!(!table.contains("place") && table.contains("publications"));
    let options = SqliteConnectOptions::new().filename(file);
    let options = options
        .foreign_keys(false)
        .pragma("legacy_alter_table", "ON");
    let mut one = options.connect().await?;
    let columns =
        "SELECT group_concat(name) FROM pragma_table_info('requests') WHERE name<>'place'";
    let columns: String = sqlx::query_scalar(columns).fetch_one(&mut one).await?;
    let (index, call) = (&made["requests_by_task"], &made["calls_question"]);
    sqlx::raw_sql(&format!(
        "ALTER TABLE requests RENAME TO newer; {table};
        INSERT INTO requests(rowid,{columns}) SELECT rowid,{columns} FROM newer;
        DROP TABLE newer; {index}; {call}; PRAGMA user_version = {number};"
    ))
    .execute(&mut one)
    .await?;
    one.close().await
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
async fn older_questions_and_answers_move_as_a_whole_or_not_at_all() -> Result<()> {
    let (team, lead) = Team::with_lead(&["Read?"]).await?;
    let store = &team.desk.store;
    // One in each state: with the owner after the Lead read it, decided over the Lead's words, closed and open.
    let mut asked = vec![team.ids[0].clone()];
    for title in ["Decided", "Closed", "Open"] {
        let task = team.desk.ready(title).await?;
        asked.push(team.desk.ask(&task).await?);
    }
    store.lease(&lead, order().policy).await?;
    let clear = Wording {
        ask: "Should it be read aloud?".into(),
        ..asking("").wording
    };
    let passed = store.pass_up(&lead, &asked[0], 1, "Unclear", Some(&clear));
    assert_eq!(passed.await?, Moved::Done(2));
    let decided = store.request("home", &asked[1]).await?.unwrap();
    let said = store.interpret(&lead, yes(&decided), "Scope", order().policy);
    assert!(matches!(said.await?, Answered::Recorded(_)));
    let decided = store.request("home", &asked[1]).await?.unwrap();
    done(store.answer(tap(), &[yes(&decided)], ENDED).await?);
    sqlx::query("UPDATE requests SET state='closed', closed_by=1, with_lead=0 WHERE id=?")
        .bind(&asked[2])
        .execute(&team.desk.raw)
        .await?;

    let file = &team.desk.file;
    let new = whole(file).await?;
    assert_eq!(new.1["requests"].len(), 4);
    with_older_requests(file, &new.2, new.0 - 1).await?;
    let old = whole(file).await?;
    assert_eq!(old.0, new.0 - 1);
    assert!(!old.2["requests"].contains("place"));
    let steps = [
        ("requests renamed", false),
        ("requests made", false),
        ("requests copied", false),
        ("requests dropped", false),
        ("requests checked", false),
        ("upgraded", false),
        ("committed", true),
    ];
    let dir = tempfile::tempdir()?;
    for (step, is_over) in steps {
        let copy = dir.path().join(step);
        let mut from = SqliteConnectOptions::new().filename(file).connect().await?;
        sqlx::query("VACUUM INTO ?")
            .bind(copy.to_str())
            .execute(&mut from)
            .await?;
        from.close().await?;
        let died = std::process::Command::new(std::env::current_exe()?)
            .args(["--ignored", "--exact", "opens_what_it_is_given"])
            .env("ORCHARD_OPENS", &copy)
            .env("ORCHARD_DIE_AT", step)
            .output()?;
        assert_eq!(died.status.signal(), Some(9), "{step}: {died:?}");
        assert_eq!(
            whole(&copy).await?,
            *if is_over { &new } else { &old },
            "{step}"
        );
        // The next start does it.
        Store::open(&copy).await?.close().await;
        assert_eq!(whole(&copy).await?, new, "after {step}");
    }
    // A build that was never merged can have used the number. The table says what it needs.
    with_older_requests(file, &new.2, new.0).await?;
    let store = Store::open(file).await?;
    assert_eq!(whole(file).await?, new);
    // Everything can go on from there.
    let open = store.request("home", &asked[3]).await?.unwrap();
    done(store.answer(tap(), &[yes(&open)], ENDED).await?);
    store.close().await;
    Ok(())
}

/// Reopening what the task built on closes every question that is open.
#[tokio::test]
async fn reopening_earlier_work_closes_all_of_them() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Volume").await?;
    let result = desk.accept(&task, 0).await?;
    let worker = done(desk.start(&task, 1).await?).worker;
    let all = [asking("A?"), asking("B?")];
    let Asked::New(ids) = desk
        .store
        .ask(&worker, SAVING, &all, order().policy)
        .await?
    else {
        panic!("not asked")
    };
    desk.store.confirm_stopped(&worker).await?;
    let view = desk.store.task("home", &task).await?.unwrap();
    let saves: Vec<_> = (view.phases.iter())
        .filter_map(|phase| Some((phase.id.clone(), phase.save.as_ref()?.number)))
        .filter(|(phase, _)| *phase == worker.phase)
        .collect();
    let closes: Vec<_> = ids.iter().map(|id| (id.clone(), 1)).collect();
    for (closes, may) in [(&closes[..1], false), (&closes[..], true)] {
        let undoes = Undoes {
            publication: 1,
            closes,
            saves: &saves,
            ..Undoes::default()
        };
        let reopened = desk.store.reopen(tap(), &result, undoes, "Again").await?;
        assert_eq!(matches!(reopened, Tapped::Done(_)), may, "{reopened:?}");
    }
    for id in &ids {
        let question = desk.store.request("home", id).await?.unwrap();
        assert_eq!(question.state, State::Closed);
    }
    Ok(())
}
