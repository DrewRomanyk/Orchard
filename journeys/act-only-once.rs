// Guards rights, tap, data: what is done outside is done once
// Runs with: outside
// In Orchard: yes
//! What is done outside is done once for what somebody saw, and rules stop where the owner has to look
//! again. The kind, its program and the workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod cuts;
#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::{BTreeMap, BTreeSet};

use cuts::cut_short;
use desk::*;
use orchard_core::{
    artifact::{Asker, Choice, Condition, IN_A_ROW, Limit, No, Of, Test, Value, Values, Who},
    effective::{Place, Where},
};
use orchard_store::{
    About, ActionEnd, ActionState, ActionView, ActionWords, Aim, Allowed, ByRule, CameBack,
    ChosenOver, Completing, Draft, Ending, LeadStarted, LinkIds, MadeArtifact, NewAction, NewRule,
    NewWish, NotNow, OfKind, Refusal, RestsAt, RulePlace, Saving, Seen, Store, Tapped, ToActFor,
    Waiting, WaitsFor, Wanted, WantedAction, Worker, Would,
};
use outside::{Letter, link, see};
use sqlx::Result;

const SEND: &str = "send";

fn words() -> ActionWords {
    ActionWords {
        title: "Send it".into(),
        changes: "It is on its way.".into(),
        protects: "The letter is the one that you saw.".into(),
        risk: None,
        acts_as: None,
        seen_by_others: true,
        can_be_undone: false,
    }
}

fn pages(pages: i64) -> Values {
    Values::from([("pages".into(), Value::Number(pages as f64))])
}

/// Everybody who may, may send one that is signed.
fn if_signed(who: Who) -> Choice {
    let input = match who {
        Who::ByItself => Limit::Is(Value::Number(1.0)),
        _ => Limit::Open,
    };
    Choice {
        who,
        conditions: vec![Condition {
            of: Of::Field("signed".into()),
            test: Test::Is(Value::YesNo(true)),
        }],
        input: BTreeMap::from([("pages".into(), input)]),
        every_hours: None,
        ready: None,
        again: None,
    }
}

fn signed(draft: i64) -> Letter {
    Letter {
        draft,
        signed: true,
        ..Letter::default()
    }
}

/// A letter that is signed, and the task that it belongs to.
struct Post {
    desk: Desk,
    kind: OfKind,
    task: String,
    ids: LinkIds,
}

impl Post {
    async fn open() -> Result<Self> {
        let desk = Desk::open().await?;
        let task = desk.ready("Write to the baker").await?;
        let ids = link(&desk.store, "home", outside::letter("one", &task)).await?;
        let post = Self {
            desk,
            kind: outside::letters("files"),
            task,
            ids,
        };
        post.see(&signed(1)).await?;
        Ok(post)
    }

    async fn see(&self, letter: &Letter) -> Result<()> {
        see(&self.desk.store, "home", &self.ids.artifact, 1, letter).await?;
        Ok(())
    }

    async fn reading(&self) -> Result<i64> {
        let there = self.desk.store.artifact("home", &self.ids.artifact).await?;
        Ok(there.unwrap().artifact.reading)
    }

    async fn let_act(&self, who: Who) -> Result<()> {
        self.set_rule(Some(&if_signed(who)), "If it is signed")
            .await
    }

    async fn set_rule(&self, choice: Option<&Choice>, says: &str) -> Result<()> {
        let rules = self.desk.store.rules("home", &self.desk.project).await?;
        let was = rules.first().map_or(0, |rule| rule.number);
        self.set_rule_at((RulePlace::Project, was), choice, says)
            .await
    }

    async fn set_rule_at(
        &self,
        (place, was): (RulePlace<'_>, i64),
        choice: Option<&Choice>,
        says: &str,
    ) -> Result<()> {
        let new = NewRule {
            kind: "letter",
            action: SEND,
            place,
            choice,
            says,
            digest: &self.kind.digest,
            was,
        };
        let project = &self.desk.project;
        done(self.desk.store.set_rule(tap(), project, new, 1).await?);
        Ok(())
    }

    /// The owner taps at what was on screen at this reading.
    async fn taps(&self, reading: i64, draft: Option<&str>) -> Result<Tapped<String>> {
        self.taps_for(SEND, reading, draft).await
    }

    async fn taps_for(
        &self,
        action: &str,
        reading: i64,
        draft: Option<&str>,
    ) -> Result<Tapped<String>> {
        let there = self.desk.store.artifact("home", &self.ids.artifact).await?;
        let new = NewAction {
            artifact: &self.ids.artifact,
            action,
            runs: action,
            given: &pages(1),
            input: &pages(1),
            version: &there.unwrap().artifact.version,
            reading,
            shown: &self.kind.digest,
            kind: &self.kind,
            words: &words(),
            operation: &outside::request(),
            proposal: draft,
            again_of: None,
            names: &[],
            tasks: &[],
            retry_of: None,
        };
        self.desk.store.begin_action(tap(), new, 1).await
    }

    async fn ends(&self, id: &str, state: ActionState) -> Result<()> {
        let end = ActionEnd {
            state,
            says: "",
            version: None,
            entry: None,
            made: None,
        };
        assert!(self.desk.store.end_action("home", id, end, 1).await?);
        Ok(())
    }

    async fn wants(&self, worker: &Worker) -> Result<String> {
        let call = outside::request();
        let wanted = WantedAction {
            artifact: &self.ids.artifact,
            action: SEND,
            input: &pages(1),
            reading: self.reading().await?,
            digest: &self.kind.digest,
            words: &words(),
            why: "It is ready.",
            call: &call,
        };
        match self.desk.store.propose_action(worker, wanted, 1).await? {
            Wanted::There(id) => Ok(id),
            other => panic!("no draft: {other:?}"),
        }
    }

    /// A call that was cut short may still be committing. What is read after this is final.
    async fn settle(&self) -> Result<()> {
        let writer = self.desk.raw.begin_with("BEGIN IMMEDIATE").await?;
        writer.rollback().await
    }

    /// Without a draft it happens by itself.
    async fn by_rule(&self, draft: Option<Draft<'_>>, now: i64) -> Result<Allowed> {
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?");
        let look = look.bind(&self.ids.artifact);
        let look = look.fetch_one(&self.desk.raw).await?;
        self.by_rule_after(look, draft, now).await
    }

    async fn by_rule_after(
        &self,
        look: i64,
        draft: Option<Draft<'_>>,
        now: i64,
    ) -> Result<Allowed> {
        self.act_after(SEND, look, draft, now).await
    }

    async fn act_after(
        &self,
        action: &str,
        look: i64,
        draft: Option<Draft<'_>>,
        now: i64,
    ) -> Result<Allowed> {
        let wanted = ByRule {
            look,
            what: ToActFor {
                artifact: &self.ids.artifact,
                action,
                task: &self.task,
                draft,
            },
            kind: &self.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        self.desk.store.begin_by_rule("home", wanted, now).await
    }

    /// The questions of rules here for this task that nobody answered.
    async fn asked_by_rules(&self, task: &str) -> Result<Vec<(String, Option<i64>)>> {
        let asked = self
            .desk
            .store
            .asked_by_rules("home", &self.ids.artifact)
            .await?;
        let of_it = asked.into_iter().filter(|one| one.of.0 == task);
        Ok(of_it.map(|one| one.question).collect())
    }

    /// What waits for the owner here.
    async fn question(&self) -> Result<Option<ActionView>> {
        let there = self.desk.store.artifact("home", &self.ids.artifact).await?;
        let mut asks = there.unwrap().actions.into_iter();
        Ok(asks.find(|one| one.state == ActionState::Asks))
    }

    async fn lead(&self) -> Result<Worker> {
        let (desk, store, order) = (&self.desk, &self.desk.store, order());
        done(store.set_balanced(tap(), "codex", true, false).await?);
        let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
        done(lead.await?);
        // It starts for a question.
        desk.ask(&desk.ready("Elsewhere").await?).await?;
        let lead = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
        match lead.await? {
            LeadStarted::New(lead) => Ok(lead.worker),
            other => panic!("no Lead: {other:?}"),
        }
    }
}

fn of<'a>(id: &'a str, worker: &'a Worker) -> Draft<'a> {
    Draft {
        id,
        asker: Asker::Worker,
        worker,
    }
}

fn began(allowed: Allowed) -> String {
    match allowed {
        Allowed::Now { id, .. } => id,
        other => panic!("not allowed: {other:?}"),
    }
}

/// The page of an artifact can be older than the archive. What another project still has goes on.
#[tokio::test]
async fn nothing_is_done_outside_for_an_archived_project() -> Result<()> {
    let mut post = Post::open().await?;
    let reading = post.reading().await?;
    let archive = "INSERT INTO pauses(space,project,at,by) VALUES ('home',?,1,'drew')";
    sqlx::query(archive)
        .bind(&post.desk.project)
        .execute(&post.desk.raw)
        .await?;
    sqlx::query("INSERT INTO archives(pause) SELECT max(number) FROM pauses")
        .execute(&post.desk.raw)
        .await?;
    let no = Tapped::Refused(Refusal::ProjectArchived);
    assert_eq!(post.taps(reading, None).await?, no);
    post.desk.project = new_project(&post.desk.store).await?;
    let there = post.desk.ready("Write to the other baker").await?;
    link(&post.desk.store, "home", outside::letter("one", &there)).await?;
    done(post.taps(reading, None).await?);
    Ok(())
}

#[tokio::test]
async fn two_yeses_to_the_same_screen_do_it_once() -> Result<()> {
    let post = Post::open().await?;
    let done_meanwhile = Tapped::Refused(Refusal::DoneMeanwhile);
    let screen = post.reading().await?;
    let first = done(post.taps(screen, None).await?);
    post.ends(&first, ActionState::Did).await?;
    assert_eq!(post.taps(screen, None).await?, done_meanwhile);
    // Nobody saw a reading that does not exist yet.
    let ahead = post.taps(post.reading().await? + 1, None).await?;
    assert_eq!(ahead, Tapped::Refused(Refusal::Outdated));
    let other = post.taps_for("print", screen, None).await?;
    post.ends(&done(other), ActionState::Did).await?;

    // Who looked again does it a second time on purpose. One that did nothing is no reason to look.
    let screen = post.reading().await?;
    let second = done(post.taps(screen, None).await?);
    post.ends(&second, ActionState::Refused).await?;
    let third = done(post.taps(screen, None).await?);
    post.ends(&third, ActionState::Unsure).await?;
    let unsure = Tapped::Refused(Refusal::StillUnsure);
    assert_eq!(post.taps(screen, None).await?, unsure);
    let settled = post.desk.store.settle_action(tap(), &third, true, 1);
    done(settled.await?);
    assert_eq!(post.taps(screen, None).await?, done_meanwhile);
    done(post.taps(post.reading().await?, None).await?);
    Ok(())
}

#[tokio::test]
async fn a_rule_and_a_tap_do_it_once() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::Worker).await?;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let (draft, screen) = (post.wants(&worker).await?, post.reading().await?);
    let tapped = done(post.taps(screen, None).await?);
    post.ends(&tapped, ActionState::Did).await?;
    let ask = Some(of(&draft, &worker));
    let no = Allowed::No(NotNow::DoneMeanwhile);
    assert_eq!(post.by_rule(ask, 1).await?, no);
    let done_meanwhile = Tapped::Refused(Refusal::DoneMeanwhile);
    assert_eq!(post.taps(screen, Some(&draft)).await?, done_meanwhile);
    // The draft is still there for the owner, who sees now what was done.
    let screen = post.reading().await?;
    let again = done(post.taps(screen, Some(&draft)).await?);
    assert_eq!(again, draft);
    post.ends(&again, ActionState::Did).await?;

    let screen = post.reading().await?;
    let draft = post.wants(&worker).await?;
    let ruled = began(post.by_rule(Some(of(&draft, &worker)), 1).await?);
    post.ends(&ruled, ActionState::Did).await?;
    assert_eq!(post.taps(screen, None).await?, done_meanwhile);
    Ok(())
}

#[tokio::test]
async fn what_the_owner_did_does_not_happen_by_itself_once_more() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    let tapped = done(post.taps(post.reading().await?, None).await?);
    post.ends(&tapped, ActionState::Did).await?;
    post.see(&signed(1)).await?;
    // Another draft that is signed as before is no new reason.
    post.see(&signed(2)).await?;
    let already = Allowed::No(NotNow::Rule(No::Already));
    assert_eq!(post.by_rule(None, 1).await?, already);
    let unsigned = Letter {
        signed: false,
        ..signed(3)
    };
    post.see(&unsigned).await?;
    post.see(&signed(4)).await?;
    began(post.by_rule(None, 1).await?);
    Ok(())
}

/// Another action or another look came between, so nobody knows whether it is still right.
#[tokio::test]
async fn only_the_look_that_was_made_for_it_counts() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    let store = &post.desk.store;
    let look = store.begin_look("home", &post.ids.artifact, 1).await?;
    let not_looked = Allowed::No(NotNow::NotLooked);
    let look = look.unwrap();
    assert_eq!(post.by_rule_after(look, None, 1).await?, not_looked);
    let letter = signed(1).look();
    let seen = Seen::Reading(&letter);
    let kept = store.keep_look("home", &post.ids.artifact, look, &post.kind, seen, 1);
    kept.await?;
    post.see(&signed(1)).await?;
    assert_eq!(post.by_rule_after(look, None, 1).await?, not_looked);
    began(post.by_rule_after(look + 1, None, 1).await?);
    Ok(())
}

#[tokio::test]
async fn the_right_of_a_worker_ends_with_its_run() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::Worker).await?;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    post.desk.store.fence(&worker).await?;
    let said = post.by_rule(Some(of(&draft, &worker)), 1).await?;
    assert_eq!(said, Allowed::No(NotNow::Fenced));
    Ok(())
}

/// The owner answers for a task, and a rule can be for one only.
#[tokio::test]
async fn the_same_wish_of_two_tasks_is_two_drafts() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let other = post.desk.ready("Write to the miller").await?;
    let same = link(store, "home", outside::letter("one", &other)).await?;
    assert_eq!(same.artifact, post.ids.artifact);
    let one = done(post.desk.start(&post.task, 0).await?).worker;
    let two = done(post.desk.start(&other, 0).await?).worker;
    let first = post.wants(&one).await?;
    assert_eq!(post.wants(&one).await?, first);
    let second = post.wants(&two).await?;
    assert_ne!(second, first);
    let task = store.action("home", &second).await?.unwrap().task;
    assert_eq!(task, Some(other));
    Ok(())
}

/// Each makes the next one, so no single letter ever has ten. The owner confirms each new one before a
/// rule counts for it.
#[tokio::test]
async fn what_came_of_an_action_goes_on_with_its_count() -> Result<()> {
    let mut post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    for n in 0..IN_A_ROW {
        let id = began(post.by_rule(None, 1).await?);
        let theirs = format!("next {n}");
        let end = ActionEnd {
            state: ActionState::Did,
            says: "",
            version: None,
            entry: None,
            made: Some(MadeArtifact {
                theirs: &theirs,
                place: None,
                title: "The next one",
                link: None,
            }),
        };
        assert!(post.desk.store.end_action("home", &id, end, 1).await?);
        let made = post.desk.store.action("home", &id).await?.unwrap().made;
        let before = post.ids.artifact.clone();
        post.ids.artifact = made.unwrap();
        post.see(&signed(1)).await?;
        let not_yet = Allowed::No(NotNow::Rule(No::NotConfirmed));
        assert_eq!(post.by_rule(None, 1).await?, not_yet);
        let next = post.desk.store.artifact("home", &post.ids.artifact).await?;
        let link = next.unwrap().artifact.links.remove(0);
        let from = link.made_by.as_ref().unwrap();
        assert_eq!((&*from.artifact, link.confirmed), (&*before, false));
        let about = About {
            role: &link.role,
            wants: &[],
            phase: None,
        };
        let store = &post.desk.store;
        done(
            store
                .change_link(tap(), &link.id, link.number, about)
                .await?,
        );
    }
    let too_often = Allowed::No(NotNow::Rule(No::TooOften));
    assert_eq!(post.by_rule(None, 1).await?, too_often);
    Ok(())
}

/// A tap that comes late again, after the owner took the right away, gives it to nobody.
#[tokio::test]
async fn a_right_that_was_taken_away_does_not_come_back_with_an_old_tap() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let project = &post.desk.project;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    let choice = if_signed(Who::Worker);
    let new = NewRule {
        kind: "letter",
        action: SEND,
        place: RulePlace::Project,
        choice: Some(&choice),
        says: "If it is signed",
        digest: "files",
        was: 0,
    };
    let given = outside::request();
    done(store.set_rule(named(&given), project, new, 1).await?);
    done(
        store
            .end_rules(tap(), project, &|_, _| unreachable!(), 2)
            .await?,
    );
    let again = store.set_rule(named(&given), project, new, 3).await?;
    assert_eq!(again, Tapped::Repeat(project.clone()));
    assert_eq!(store.rules("home", project).await?, []);
    let ask = Some(of(&draft, &worker));
    let not_theirs = Allowed::No(NotNow::Rule(No::NotTheirs));
    assert_eq!(post.by_rule(ask, 4).await?, not_theirs);
    Ok(())
}

/// What the program says late belongs to the try that it came from, and never frees another one.
#[tokio::test]
async fn an_answer_that_comes_late_counts_for_its_own_try() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let first = done(post.taps(post.reading().await?, None).await?);
    let end = |state| ActionEnd {
        state,
        says: "Late",
        version: None,
        entry: None,
        made: None,
    };
    // The owner looked, and said so before the program did.
    post.ends(&first, ActionState::Unsure).await?;
    done(store.settle_action(tap(), &first, false, 1).await?);
    let second = done(post.taps(post.reading().await?, None).await?);
    let late = store.end_action("home", &first, end(ActionState::Did), 2);
    assert!(!late.await?);
    let unsure = Tapped::Refused(Refusal::StillUnsure);
    assert_eq!(post.taps(post.reading().await?, None).await?, unsure);
    post.ends(&second, ActionState::Did).await?;
    let twice = store.end_action("home", &second, end(ActionState::Refused), 3);
    assert!(!twice.await?);
    let states = store
        .artifact("home", &post.ids.artifact)
        .await?
        .unwrap()
        .actions;
    let states: Vec<_> = states.into_iter().map(|one| one.state).collect();
    assert_eq!(states, [ActionState::Did, ActionState::DidNot]);
    // What runs already is no draft any more, so nobody can decline it.
    let third = done(post.taps(post.reading().await?, None).await?);
    let declined = store.decline_action(tap(), &third, 4).await?;
    assert_eq!(declined, Tapped::Refused(Refusal::Outdated));
    Ok(())
}

/// A handover does not wait for it. The next worker just cannot do the same.
#[tokio::test]
async fn the_next_worker_repeats_nothing_that_nobody_is_sure_about() -> Result<()> {
    let post = Post::open().await?;
    let (desk, store) = (&post.desk, &post.desk.store);
    post.let_act(Who::Worker).await?;
    let first = done(desk.start(&post.task, 0).await?).worker;
    let draft = post.wants(&first).await?;
    let ran = began(post.by_rule(Some(of(&draft, &first)), 1).await?);
    store.fence(&first).await?;
    let ended = store.end_run(&first, Ending::Stopped, "", None);
    ended.await?;
    store.confirm_stopped(&first).await?;
    assert_eq!(store.cut_off_actions("home", "It ended.", 2).await?, 1);
    let next = done(desk.start(&post.task, 0).await?).worker;
    let again = post.wants(&next).await?;
    let ask = Some(of(&again, &next));
    assert_eq!(post.by_rule(ask, 3).await?, Allowed::No(NotNow::Unsure));
    done(store.settle_action(tap(), &ran, false, 1).await?);
    began(post.by_rule(ask, 4).await?);
    Ok(())
}

/// The first reading after it says what the owner did it for.
#[tokio::test]
async fn what_the_owner_did_while_nobody_could_read_it_is_not_repeated_either() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    let (store, id) = (&post.desk.store, &post.ids.artifact);
    let look = store.begin_look("home", id, 1).await?.unwrap();
    let seen = Seen::Unknown("Nobody answers.", None);
    let kept = store.keep_look("home", id, look, &post.kind, seen, 1);
    kept.await?;
    let tapped = done(post.taps(post.reading().await?, None).await?);
    post.ends(&tapped, ActionState::Did).await?;
    post.see(&signed(1)).await?;
    post.see(&signed(2)).await?;
    let already = Allowed::No(NotNow::Rule(No::Already));
    assert_eq!(post.by_rule(None, 1).await?, already);
    Ok(())
}

/// The clock goes back all the time, so only a count can know.
#[tokio::test]
async fn after_exactly_ten_in_a_row_the_owner_has_to_do_something() -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::Worker).await?;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let store = &post.desk.store;
    let mut now = 1_000_000;
    let too_often = Allowed::No(NotNow::Rule(No::TooOften));
    for how in ["tap", "decline", "settle", "rule"] {
        let mut last = String::new();
        for n in 1..=IN_A_ROW {
            // Two of them at one time.
            now -= n % 2;
            let draft = post.wants(&worker).await?;
            last = began(post.by_rule(Some(of(&draft, &worker)), now).await?);
            let settles = how == "settle" && n == IN_A_ROW;
            let end = if settles {
                ActionState::Unsure
            } else {
                ActionState::Did
            };
            post.ends(&last, end).await?;
        }
        if how == "settle" {
            done(store.settle_action(tap(), &last, true, 1).await?);
        } else {
            let more = post.wants(&worker).await?;
            let ask = Some(of(&more, &worker));
            assert_eq!(post.by_rule(ask, now).await?, too_often, "{how}");
            match how {
                "tap" => {
                    let own = done(post.taps(post.reading().await?, Some(&more)).await?);
                    post.ends(&own, ActionState::Did).await?;
                }
                "decline" => {
                    done(store.decline_action(tap(), &more, now).await?);
                }
                _ => {
                    post.let_act(Who::Worker).await?;
                    began(post.by_rule(ask, now).await?);
                }
            }
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum End {
    Accepted,
    Merged,
    Complete,
    Dropped,
    Unlinked,
}

/// A merge often can only happen once the result is accepted, so what happens by itself goes on then.
/// The agents of the task are through with it.
#[tokio::test]
async fn who_may_still_act_once_a_task_is_over() -> Result<()> {
    let over = NotNow::TaskIsOver;
    for (end, by_itself, by_agents) in [
        (End::Accepted, None, over.clone()),
        (End::Merged, None, over.clone()),
        (End::Complete, Some(over.clone()), over.clone()),
        (End::Dropped, Some(over.clone()), over),
        (
            End::Unlinked,
            Some(NotNow::Rule(No::NotConfirmed)),
            NotNow::Outdated,
        ),
    ] {
        for who in [Who::ByItself, Who::Lead, Who::Worker] {
            let post = Post::open().await?;
            let Post { desk, task, .. } = &post;
            let lead = post.lead().await?;
            post.let_act(who).await?;
            let aim = Aim {
                name: "Bread",
                goal: "There is bread",
                reached_when: "Somebody eats it",
                wanted_by: None,
            };
            let made = desk.store.create_initiative(tap(), &desk.project, aim);
            let initiative = done(made.await?);
            let moved = desk.store.move_task(tap(), task, None, Some(&initiative));
            done(moved.await?);
            let handed = done(desk.start(task, 0).await?);
            let draft = match who {
                Who::Lead => Some((post.wants(&lead).await?, Asker::Lead, &lead)),
                Who::Worker => {
                    let worker = &handed.worker;
                    Some((post.wants(worker).await?, Asker::Worker, worker))
                }
                _ => None,
            };
            match end {
                End::Dropped => {
                    desk.drop(task).await?;
                }
                End::Unlinked => {
                    done(desk.store.unlink(tap(), &post.ids.link, 1, 1).await?);
                }
                _ => {
                    desk.finish(&handed).await?;
                    desk.accept_all(task).await?;
                }
            }
            if matches!(end, End::Merged | End::Complete) {
                desk.merged(task, true).await?;
            }
            if end == End::Complete {
                let shown = desk.store.initiative("home", &initiative).await?.unwrap();
                let all = shown.warning.unwrap();
                let none = BTreeMap::new();
                let complete = Completing {
                    version: shown.version,
                    results: &all.results,
                    open: &none,
                    unchecked: &none,
                    waited_for_by: &all.waited_for_by,
                };
                let complete = desk.store.complete(tap(), &initiative, complete);
                done(complete.await?);
            }
            let ask = draft.as_ref().map(|(id, asker, worker)| Draft {
                id,
                asker: *asker,
                worker,
            });
            let rules = desk
                .store
                .rules_here("home", &post.ids.artifact, &post.kind, 1);
            let here: BTreeSet<_> = rules.await?.into_iter().map(|one| one.task).collect();
            let no = match who {
                Who::ByItself => by_itself.clone(),
                // Each of these ends its run before, and its right with it.
                Who::Worker if end != End::Unlinked => Some(NotNow::Fenced),
                _ => Some(by_agents.clone()),
            };
            let is_there = no.is_none();
            assert_eq!(here.contains(task), is_there, "{end:?} {who:?}");
            match (post.by_rule(ask, 1).await?, no) {
                (Allowed::Now { .. }, None) => {}
                (Allowed::No(why), Some(no)) => assert_eq!(why, no, "{end:?} {who:?}"),
                (said, _) => panic!("{end:?} {who:?}: {said:?}"),
            }
        }
    }
    Ok(())
}

/// How work comes back that was put aside or finished.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Returns {
    TakenUp,
    /// Its initiative was complete, and the owner opened that again.
    OpenedAgain,
}

async fn rests_after(way: Returns) -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    let store = &desk.store;
    post.let_act(Who::ByItself).await?;
    match way {
        Returns::TakenUp => {
            desk.drop(task).await?;
            desk.take_up(task).await?;
        }
        Returns::OpenedAgain => {
            desk.accept_all(task).await?;
            desk.merged(task, true).await?;
            let (it, version) = desk.completes(task).await?;
            done(store.open_initiative(tap(), &it, version).await?);
        }
    }
    let because = match way {
        Returns::TakenUp => CameBack::TakenUp,
        Returns::OpenedAgain => CameBack::OpenedAgain,
    };
    // Nothing would happen yet, so nobody has to know.
    let at = RestsAt::Task(task);
    let rest = store.resting_rules("home", at).await?.remove(0);
    assert_eq!((rest.because, rest.then.len()), (because, 0));
    let before = as_shown(rest);

    // It asks once, with the exact words, and does nothing by itself.
    let rests = Allowed::No(NotNow::CameBack(because));
    assert_eq!(post.by_rule(None, 2).await?, rests, "nobody tapped");
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(None, 2).await?, asked, "asked once");
    let question = post.question().await?.expect("a question");
    assert_eq!(question.why.as_deref(), Some(because.says()));
    let rest = store.resting_rules("home", at).await?.remove(0);
    let would = Would::Act {
        title: words().title,
        changes: words().changes,
        artifact: post.ids.artifact.clone(),
        on: "A letter".into(),
        still_asks: false,
    };
    assert_eq!(rest.then, [(question.id.clone(), would)]);

    // Only the tap for what is on screen now lets the rule act, and once.
    let shown = [as_shown(rest)];
    let said = store.let_rules_act(tap(), at, &[before]).await?;
    assert_eq!(said, Tapped::Refused(Refusal::Outdated));
    assert_eq!(post.by_rule(None, 3).await?, asked);
    done(store.let_rules_act(tap(), at, &shown).await?);
    assert_eq!(post.question().await?, None, "nobody has to answer it");
    let id = began(post.by_rule(None, 3).await?);
    post.ends(&id, ActionState::Did).await?;
    assert!(matches!(post.by_rule(None, 4).await?, Allowed::No(_)));
    assert_eq!(store.resting_rules("home", at).await?, []);
    Ok(())
}

#[tokio::test]
async fn a_rule_rests_for_a_task_that_is_taken_up_again() -> Result<()> {
    rests_after(Returns::TakenUp).await
}

#[tokio::test]
async fn a_rule_rests_for_the_tasks_of_an_initiative_that_is_opened_again() -> Result<()> {
    rests_after(Returns::OpenedAgain).await
}

/// One yes is about one thing. The rules still ask before the next one.
#[tokio::test]
async fn the_yes_to_one_question_does_not_let_the_rules_act() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::ByItself).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    let question = post.question().await?.expect("a question");
    let yes = done(post.taps(post.reading().await?, Some(&question.id)).await?);
    post.ends(&yes, ActionState::Did).await?;
    let unsigned = |draft| Letter {
        signed: false,
        ..signed(draft)
    };
    post.see(&unsigned(2)).await?;
    post.see(&signed(3)).await?;
    assert_eq!(post.by_rule(None, 3).await?, rests, "it asks again");
    let question = post.question().await?.expect("about the newer one");

    // A no holds for this version, and the owner can still let the rules act.
    let no = desk.store.decline_action(tap(), &question.id, 4).await?;
    done(no);
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(None, 4).await?, asked);
    post.see(&signed(4)).await?;
    assert_eq!(post.by_rule(None, 5).await?, rests);
    // What it waited for goes and comes back. Whoever saw it gone and says so late ends no question that is wanted again.
    let late = post.asked_by_rules(task).await?;
    post.see(&unsigned(4)).await?;
    post.see(&signed(4)).await?;
    assert_eq!(post.by_rule(None, 5).await?, asked);
    assert!(!desk.store.ask_no_more("home", &late, 5).await?);
    assert!(post.question().await?.is_some());
    // It is gone from the same draft, so the question goes too.
    post.see(&unsigned(4)).await?;
    let asked = post.asked_by_rules(task).await?;
    assert!(desk.store.ask_no_more("home", &asked, 6).await?);
    assert!(!desk.store.ask_no_more("home", &asked, 6).await?);
    assert_eq!(post.question().await?, None);
    Ok(())
}

/// A page can show the words of a rule that counts no more. No yes to those does what another one wants.
#[tokio::test]
async fn a_question_belongs_to_the_rule_that_asked_it() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    let sends = |pages: f64| {
        let mut choice = if_signed(Who::ByItself);
        let input = Limit::Is(Value::Number(pages));
        choice.input.insert("pages".into(), input);
        choice
    };
    post.set_rule(Some(&sends(1.0)), "One page").await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    let at = RestsAt::Task(task);
    let rest = desk.store.resting_rules("home", at).await?.remove(0);
    let old = [as_shown(rest)];

    post.set_rule(Some(&sends(7.0)), "Seven pages").await?;
    assert_eq!(post.question().await?, None, "gone with its rule");
    let late = desk.store.let_rules_act(tap(), at, &old).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    assert_eq!(post.by_rule(None, 3).await?, rests, "it asks anew");
    let question = post.question().await?.expect("a question");
    assert_eq!(question.input, pages(7));

    // A no is one to these words only.
    done(desk.store.decline_action(tap(), &question.id, 4).await?);
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(None, 4).await?, asked);
    post.set_rule(Some(&sends(3.0)), "Three pages").await?;
    assert_eq!(post.by_rule(None, 5).await?, rests);
    assert_eq!(post.question().await?.expect("a question").input, pages(3));

    // One for this place alone counts first, and the wider one goes on beside it.
    let here = (RulePlace::Artifact(&post.ids.artifact), 0);
    let four = sends(4.0);
    post.set_rule_at(here, Some(&four), "Four pages").await?;
    assert_eq!(post.question().await?, None, "another rule counts here");
    assert_eq!(post.by_rule(None, 6).await?, rests);
    assert_eq!(post.question().await?.expect("a question").input, pages(4));
    Ok(())
}

/// The owner takes back their yes to the kind, or wants something else of it.
#[tokio::test]
async fn a_question_goes_when_what_its_kind_does_is_decided_anew() -> Result<()> {
    let mut post = Post::open().await?;
    let agreed = BTreeMap::new();
    done(
        (post
            .desk
            .store
            .agree_to_kind(tap(), "letter", "files", &agreed))
        .await?,
    );
    post.let_act(Who::ByItself).await?;
    post.desk.drop(&post.task).await?;
    post.desk.take_up(&post.task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));

    assert_eq!(post.by_rule(None, 2).await?, rests);
    let yes = post.desk.store.kind_yeses("home").await?.remove(0).at;
    done(post.desk.store.take_back_kind(tap(), "letter", yes).await?);
    assert_eq!(post.question().await?, None);

    let given = "INSERT INTO kind_overrides(space,kind,number,text,files,set_by,set_at)
        VALUES ('home','letter',1,'{}','files','owner',1)";
    let ended = "UPDATE kind_overrides SET ended_by='owner', ended_at=2";
    for (sql, over) in [(given, 1), (ended, 0)] {
        assert_eq!(post.by_rule(None, 3).await?, rests, "it asks anew");
        sqlx::query(sql).execute(&post.desk.raw).await?;
        assert_eq!(post.question().await?, None, "{sql}");
        post.kind.over = over;
    }
    let there = (post.desk.store.artifact("home", &post.ids.artifact).await?).unwrap();
    assert_eq!(there.actions.len(), 3, "each stays in the history");
    Ok(())
}

/// One change that ends the question of both tasks stands in the history once. Two reasons are two.
#[tokio::test]
async fn a_question_that_ended_for_all_tasks_stands_in_the_history_once() -> Result<()> {
    for one_reason in [true, false] {
        let mut post = Post::open().await?;
        post.let_act(Who::ByItself).await?;
        let first = post.task.clone();
        let other = post.desk.ready("Write to the other baker").await?;
        link(&post.desk.store, "home", outside::letter("one", &other)).await?;
        for task in [&first, &other] {
            post.desk.drop(task).await?;
            post.desk.take_up(task).await?;
            post.task = task.clone();
            let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
            assert_eq!(post.by_rule(None, 2).await?, rests);
        }
        let (store, id) = (&post.desk.store, &post.ids.artifact);
        if !one_reason {
            let asked = post.asked_by_rules(&first).await?;
            assert!(store.ask_no_more("home", &asked, 3).await?);
        }
        post.set_rule(None, "").await?;
        let there = (store.artifact("home", id).await?).unwrap();
        let states: Vec<_> = there.actions.iter().map(|one| one.state).collect();
        let once = [ActionState::Outdated; 2];
        assert_eq!(states, once[usize::from(one_reason)..]);
    }
    Ok(())
}

/// Only a question can be the same as another one. What was stopped right before it left says why, each for itself.
#[tokio::test]
async fn each_try_that_was_stopped_says_why() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    post.let_act(Who::ByItself).await?;
    let other = post.desk.ready("Write to the other baker").await?;
    link(store, "home", outside::letter("one", &other)).await?;
    let mut says = vec![];
    for task in [&post.task, &post.task, &other] {
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?");
        let look = look.bind(&post.ids.artifact);
        let wanted = ByRule {
            look: look.fetch_one(&post.desk.raw).await?,
            what: ToActFor {
                artifact: &post.ids.artifact,
                action: SEND,
                task,
                draft: None,
            },
            kind: &post.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        let plan = store.prepare_action("home", wanted, 2).await?.unwrap();
        let pause = "INSERT INTO pauses(space,project,at,by) VALUES ('home',?,1,'owner')";
        if says.is_empty() {
            let pause = sqlx::query(pause).bind(&post.desk.project);
            pause.execute(&post.desk.raw).await?;
        } else {
            post.desk.drop(task).await?;
        }
        says.push(store.send_prepared("home", &plan, 2).await?.unwrap_err());
        let goes_on = sqlx::query("DELETE FROM pauses");
        goes_on.execute(&post.desk.raw).await?;
        if says.len() == 2 {
            post.desk.take_up(task).await?;
        }
    }
    assert_eq!(says[0], "The project is paused.");
    assert_eq!(says[1..], ["The task or its initiative ended."; 2]);
    let there = (store.artifact("home", &post.ids.artifact).await?).unwrap();
    assert_eq!(there.actions.len(), 3);
    Ok(())
}

/// Their no counts for both tasks of the project, so once the rule wants that again, the newer question is over at both. A
/// task of another project has another rule, and nobody said no there.
#[tokio::test]
async fn what_the_rule_wants_no_more_is_over_for_all_tasks_of_the_project() -> Result<()> {
    for is_elsewhere in [false, true] {
        println!("{is_elsewhere}");
        let mut post = Post::open().await?;
        let mut one_more = if_signed(Who::ByItself);
        let step = Limit::Step {
            from: "pages".into(),
            step: 1.0,
            at_least: None,
            at_most: None,
        };
        one_more.input.insert("pages".into(), step);
        let long = |pages| Letter { pages, ..signed(1) };
        post.see(&long(6)).await?;
        post.set_rule(Some(&one_more), "One page more").await?;
        let first = post.task.clone();
        if is_elsewhere {
            post.desk.project = new_project(&post.desk.store).await?;
            post.set_rule(Some(&one_more), "One page more").await?;
        }
        let other = post.desk.ready("Write to the other baker").await?;
        link(&post.desk.store, "home", outside::letter("one", &other)).await?;
        for task in [&first, &other] {
            post.desk.drop(task).await?;
            post.desk.take_up(task).await?;
        }
        let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(post.by_rule(None, 2).await?, rests);
        let seven = post.question().await?.expect("a question");
        done(post.desk.store.decline_action(tap(), &seven.id, 3).await?);
        post.see(&long(8)).await?;
        for task in [&first, &other] {
            post.task = task.clone();
            assert_eq!(post.by_rule(None, 4).await?, rests);
        }
        // Something was read that makes no difference, and each still has its own question.
        post.see(&long(8).remark("r1", "Kim", "Nice.")).await?;
        for task in [&first, &other] {
            post.task = task.clone();
            assert_eq!(post.by_rule(None, 5).await?, asked);
        }
        post.see(&long(6)).await?;
        post.task = first.clone();
        assert_eq!(post.by_rule(None, 6).await?, asked);
        assert_eq!(post.question().await?.is_some(), is_elsewhere);
        let at = RestsAt::Artifact(&post.ids.artifact);
        for rest in post.desk.store.resting_rules("home", at).await? {
            let asks = is_elsewhere && rest.task == other;
            assert_eq!(rest.then.len(), usize::from(asks), "{}", rest.task);
        }
        post.task = other.clone();
        let says = if is_elsewhere { rests } else { asked };
        assert_eq!(post.by_rule(None, 7).await?, says);
        let there = post.question().await?.map(|one| one.input);
        assert_eq!(there, is_elsewhere.then(|| pages(7)));
    }
    Ok(())
}

/// The owner says no to what the rule wants now, while the other task still has its question from before.
#[tokio::test]
async fn a_no_for_one_task_ends_the_older_question_of_the_other() -> Result<()> {
    let mut post = Post::open().await?;
    let mut one_more = if_signed(Who::ByItself);
    let step = Limit::Step {
        from: "pages".into(),
        step: 1.0,
        at_least: None,
        at_most: None,
    };
    one_more.input.insert("pages".into(), step);
    let long = |pages| Letter { pages, ..signed(1) };
    post.see(&long(8)).await?;
    post.set_rule(Some(&one_more), "One page more").await?;
    let first = post.task.clone();
    let other = post.desk.ready("Write to the other baker").await?;
    link(&post.desk.store, "home", outside::letter("one", &other)).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    for task in [&first, &other] {
        post.desk.drop(task).await?;
        post.desk.take_up(task).await?;
        post.task = task.clone();
        assert_eq!(post.by_rule(None, 2).await?, rests);
    }
    post.see(&long(6)).await?;
    post.task = first;
    assert_eq!(post.by_rule(None, 3).await?, rests);
    let seven = post.question().await?.expect("a question");
    assert_eq!(seven.input, pages(7));
    done(post.desk.store.decline_action(tap(), &seven.id, 4).await?);
    post.task = other;
    let looks = async || {
        let store = &post.desk.store;
        let all = store
            .rules_here("home", &post.ids.artifact, &post.kind, 5)
            .await?;
        let one = all.into_iter().find(|one| one.task == post.task);
        Ok::<_, sqlx::Error>(one.expect("its rule").asks_anew)
    };
    assert!(looks().await?, "nine is still there");
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(None, 5).await?, asked);
    assert_eq!(post.question().await?, None);
    assert!(!looks().await?, "that is all");
    Ok(())
}

/// Both of them would send the same letter, so the owner sees one question and answers it once. Each task still says that
/// it would, because each can be let alone.
#[tokio::test]
async fn one_answer_is_enough_for_all_tasks_that_came_back() -> Result<()> {
    for says_no in [true, false] {
        let mut post = Post::open().await?;
        post.let_act(Who::ByItself).await?;
        let first = post.task.clone();
        let other = post.desk.ready("Write to the other baker").await?;
        link(&post.desk.store, "home", outside::letter("one", &other)).await?;
        for task in [&first, &other] {
            post.desk.drop(task).await?;
            post.desk.take_up(task).await?;
            post.task = task.clone();
            let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
            assert_eq!(post.by_rule(None, 2).await?, rests);
        }
        let there = (post.desk.store.artifact("home", &post.ids.artifact).await?).unwrap();
        assert_eq!((there.actions.len(), there.artifact.asks), (1, 1));
        assert_eq!(post.desk.store.open_actions("home").await?.len(), 1);
        let question = post.question().await?.expect("a question");
        let at = RestsAt::Artifact(&post.ids.artifact);
        let rests = post.desk.store.resting_rules("home", at).await?;
        assert_eq!(rests.len(), 2);
        for rest in &rests {
            assert_eq!((rest.then.len(), &rest.then[0].0), (1, &question.id));
        }
        if says_no {
            done((post.desk.store.decline_action(tap(), &question.id, 3)).await?);
        } else {
            done(post.taps(post.reading().await?, Some(&question.id)).await?);
            post.ends(&question.id, ActionState::Did).await?;
        }
        assert_eq!(post.question().await?, None);
        let there = (post.desk.store.artifact("home", &post.ids.artifact).await?).unwrap();
        assert_eq!(there.actions.len(), 1, "it was one question");
        if says_no {
            // What they said no to does not happen for the other task either, and for none that joins later.
            post.desk.lets_rules_act(&first).await?;
            let later = post.desk.ready("Write to a third baker").await?;
            link(&post.desk.store, "home", outside::letter("one", &later)).await?;
            for task in [first, other, later] {
                post.task = task;
                let no = Allowed::No(NotNow::AskedOwner);
                assert_eq!(post.by_rule(None, 3).await?, no);
            }
        }
    }
    Ok(())
}

/// A rule for something else, or one that a narrower one comes before, changes nothing about a question.
#[tokio::test]
async fn a_question_stays_whatever_rule_comes_that_is_not_for_it() -> Result<()> {
    for is_wide in [false, true] {
        let post = Post::open().await?;
        let Post { desk, task, .. } = &post;
        let other = desk.ready("Write to the other baker").await?;
        let elsewhere = link(&desk.store, "home", outside::letter("two", task)).await?;
        let here = match is_wide {
            true => RulePlace::Project,
            false => RulePlace::Artifact(&post.ids.artifact),
        };
        let choice = if_signed(Who::ByItself);
        post.set_rule_at((here, 0), Some(&choice), "Here").await?;
        desk.drop(task).await?;
        desk.take_up(task).await?;
        let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
        assert_eq!(post.by_rule(None, 2).await?, rests);
        let question = post.question().await?.expect("a question").id;
        let never = if_signed(Who::Owner);
        let mut others = vec![
            RulePlace::Task(&other),
            RulePlace::Artifact(&elsewhere.artifact),
        ];
        if !is_wide {
            others.push(RulePlace::Project);
        }
        for place in others {
            post.set_rule_at((place, 0), Some(&never), "Never").await?;
            let rules = desk.store.rules("home", &desk.project).await?;
            let mut theirs = rules.iter().filter(|one| one.says == "Never");
            let number = theirs.next().unwrap().number;
            let there = post.question().await?.map(|one| one.id);
            assert_eq!(there.as_ref(), Some(&question), "{place:?} came");
            post.set_rule_at((place, number), None, "").await?;
            let there = post.question().await?.map(|one| one.id);
            assert_eq!(there.as_ref(), Some(&question), "{place:?} ended");
        }
        let rules = desk.store.rules("home", &desk.project).await?;
        post.set_rule_at((here, rules[0].number), None, "").await?;
        assert_eq!(post.question().await?, None, "its own one ended");
    }
    Ok(())
}

/// Rules ask nothing new in a pause, so nobody can say what would happen after it, and the tap has to wait.
#[tokio::test]
async fn nobody_lets_rules_act_in_a_pause() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::ByItself).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    let at = RestsAt::Task(task);
    let before = desk.store.resting_rules("home", at).await?.remove(0);
    assert!(!before.paused);
    let shown = [as_shown(before)];
    sqlx::query("INSERT INTO pauses(space,project,at,by) VALUES ('home',?,1,'owner')")
        .bind(&desk.project)
        .execute(&desk.raw)
        .await?;
    assert!(desk.store.resting_rules("home", at).await?.remove(0).paused);
    let late = desk.store.let_rules_act(tap(), at, &shown).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    assert!(post.question().await?.is_some(), "a yes to this one works");
    sqlx::query("DELETE FROM pauses").execute(&desk.raw).await?;
    done(desk.store.let_rules_act(tap(), at, &shown).await?);
    Ok(())
}

/// Two tasks have the same letter, and only one of them was put aside. The other one never stopped.
#[tokio::test]
async fn a_rule_goes_on_for_a_task_that_was_never_dropped() -> Result<()> {
    let mut post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    let back = post.task.clone();
    let always = post.desk.ready("Write to the other baker").await?;
    link(&post.desk.store, "home", outside::letter("one", &always)).await?;
    post.desk.drop(&back).await?;
    post.desk.take_up(&back).await?;
    let here = (post.desk.store)
        .rules_here("home", &post.ids.artifact, &post.kind, 2)
        .await?;
    let rests: BTreeMap<_, _> = (here.iter().filter(|one| one.rule.action == SEND))
        .map(|one| (one.task.clone(), one.came_back))
        .collect();
    let expected = [
        (back.clone(), Some(CameBack::TakenUp)),
        (always.clone(), None),
    ];
    assert_eq!(rests, expected.into());
    let no = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, no);
    post.task = always;
    let id = began(post.by_rule(None, 2).await?);
    post.ends(&id, ActionState::Did).await?;
    // Nobody asks for what was done.
    let at = RestsAt::Artifact(&post.ids.artifact);
    post.see(&signed(2)).await?;
    let rest = post.desk.store.resting_rules("home", at).await?;
    assert_eq!((rest.len(), rest[0].then.len()), (1, 0));
    Ok(())
}

/// What an agent wants in a task that came back stays a draft, although a rule allows it otherwise.
#[tokio::test]
async fn an_agent_also_waits_for_the_owner_in_a_task_that_came_back() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::Worker).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let worker = done(desk.start(task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(Some(of(&draft, &worker)), 2).await?, rests);
    let at = RestsAt::Task(task);
    let rest = desk.store.resting_rules("home", at).await?.remove(0);
    let [(id, Would::Act { still_asks, .. })] = &rest.then[..] else {
        panic!("{:?}", rest.then)
    };
    assert_eq!((id, still_asks), (&draft, &true));
    desk.lets_rules_act(task).await?;
    // This one is with the owner already, also if the agent says the same again or the rule is a new one.
    for new_rule in [false, true] {
        if new_rule {
            post.let_act(Who::Worker).await?;
        }
        assert_eq!(post.wants(&worker).await?, draft);
        let left = Allowed::No(NotNow::AskedOwner);
        let again = post.by_rule(Some(of(&draft, &worker)), 3).await?;
        assert_eq!(again, left, "{new_rule}");
        let question = post.question().await?.expect("still a draft");
        assert_eq!(question.id, draft);
    }
    // The next one goes.
    post.see(&signed(2)).await?;
    let next = post.wants(&worker).await?;
    assert_ne!(next, draft);
    began(post.by_rule(Some(of(&next, &worker)), 4).await?);
    Ok(())
}

/// An agent proposed it, and the look before its rule is asked takes a while. Meanwhile the owner lets their rules act for
/// what the page lists, and this is not on that list.
#[tokio::test]
async fn what_an_agent_proposed_right_before_the_tap_waits_for_the_owner() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::Worker).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let worker = done(desk.start(task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    let rest = desk
        .store
        .resting_rules("home", RestsAt::Task(task))
        .await?;
    assert_eq!(rest[0].then, [], "its rule was not asked yet");
    desk.lets_rules_act(task).await?;
    let left = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(Some(of(&draft, &worker)), 2).await?, left);
    // The next one goes.
    post.see(&signed(2)).await?;
    let next = post.wants(&worker).await?;
    began(post.by_rule(Some(of(&next, &worker)), 3).await?);
    Ok(())
}

/// The rule could do it when the owner let their rules act, and the list did not say so, for whatever reason. So it asks
/// for itself. What nobody could have done then goes by the rules.
#[tokio::test]
async fn what_a_rule_could_do_at_the_tap_and_was_not_listed_still_asks() -> Result<()> {
    let unread = "UPDATE artifacts SET why='Nobody answers.', why_since=1";
    for (case, asks) in [
        ("nothing changed", true),
        ("another version", false),
        ("a new rule", false),
        ("the version of then, unread at the tap", true),
        ("the version of then twice, unread at the tap", true),
        ("another version, unread at the tap", true),
        ("the version of then, never read before", true),
        (
            "another version than the first one that was read, unread at the tap",
            false,
        ),
        ("another version after it asked", true),
        ("a new rule after it asked", false),
        (
            "the version of then, once Orchard did something there",
            true,
        ),
    ] {
        println!("{case}");
        let post = Post::open().await?;
        let Post { desk, task, .. } = &post;
        post.let_act(Who::ByItself).await?;
        desk.drop(task).await?;
        desk.take_up(task).await?;
        if case.contains("unread") {
            sqlx::query(unread).execute(&desk.raw).await?;
        }
        if case.contains("never") {
            let never = "UPDATE artifacts SET read_at=NULL";
            sqlx::query(never).execute(&desk.raw).await?;
        }
        let at = RestsAt::Task(task);
        let before = desk.store.resting_rules("home", at).await?;
        assert_eq!(before[0].then, [], "nobody asked");
        desk.lets_rules_act_as_listed(task).await?;
        assert_eq!(desk.store.resting_rules("home", at).await?, []);

        if case.contains("unread") {
            let here = (desk.store).rules_here("home", &post.ids.artifact, &post.kind, 2);
            assert_eq!(here.await?[0].came_back, Some(CameBack::TakenUp));
        }
        let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
        if case.contains("first one") {
            post.see(&signed(1)).await?;
        }
        if case.contains("after it asked") {
            assert_eq!(post.by_rule(None, 2).await?, rests);
        }
        if case.contains("another version") {
            post.see(&signed(2)).await?;
        } else if case.contains("the version of then") {
            post.see(&signed(1)).await?;
        }
        if case.contains("twice") {
            post.see(&signed(1)).await?;
        }
        if case.contains("a new rule") {
            post.let_act(Who::ByItself).await?;
        }
        if case.contains("did something") {
            // As when a request of the owner ends in the look that sees it.
            let own = "UPDATE artifacts SET reading=reading+1";
            sqlx::query(own).execute(&desk.raw).await?;
        }
        if asks {
            assert_eq!(post.by_rule(None, 3).await?, rests);
            let rest = desk.store.resting_rules("home", at).await?.remove(0);
            let question = post.question().await?.expect("a question");
            assert_eq!(rest.then.len(), 1);
            assert_eq!(
                (&rest.then[0].0, rest.since),
                (&question.id, before[0].since)
            );
            desk.lets_rules_act_as_listed(task).await?;
        }
        began(post.by_rule(None, 4).await?);
    }
    Ok(())
}

#[tokio::test]
async fn an_old_answer_and_the_return_from_it_let_no_unlisted_rule_act() -> Result<()> {
    for unread in [false, true] {
        let post = Post::open().await?;
        let Post {
            desk, task, ids, ..
        } = &post;
        let read = async |now, draft, at| {
            let letter = Letter {
                at: Some(at),
                ..signed(draft)
            };
            see(&desk.store, "home", &ids.artifact, now, &letter).await
        };
        read(1, 1, 20).await?;
        post.comes_back_with_two_rules().await?;
        if unread {
            sqlx::query("UPDATE artifacts SET why='Nobody answers.', why_since=1")
                .execute(&desk.raw)
                .await?;
        }
        desk.lets_rules_act_as_listed(task).await?;
        read(2, 2, 10).await?;
        let hour = 3_600_002;
        read(hour, 2, 10).await?;
        let there = desk.store.artifact("home", &ids.artifact).await?.unwrap();
        assert_eq!(there.artifact.version, "draft-2");
        assert_eq!(there.artifact.why, None);
        assert!(post.question().await?.is_none());
        for (now, draft, at) in [(hour, 2, 10), (hour + 1, 1, 20)] {
            read(now, draft, at).await?;
            let rules = desk
                .store
                .rules_here("home", &ids.artifact, &post.kind, now)
                .await?;
            assert_eq!(rules.len(), 2);
            assert!(rules.iter().all(|r| r.came_back == Some(CameBack::TakenUp)));
        }
        let held = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
        assert_eq!(post.by_rule(None, hour + 2).await?, held);
        assert!(post.question().await?.is_some());
        desk.lets_rules_act_as_listed(task).await?;
        let id = began(post.by_rule(None, hour + 3).await?);
        post.ends(&id, ActionState::Did).await?;
        assert_eq!(
            post.asks_first(&ids.artifact).await?,
            asks_first(true, false)
        );
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?")
            .bind(&ids.artifact)
            .fetch_one(&desk.raw)
            .await?;
        assert_eq!(post.act_after("print", look, None, hour + 4).await?, held);
        desk.lets_rules_act_as_listed(task).await?;
        read(hour + 5, 3, 30).await?;
        assert_eq!(
            post.asks_first(&ids.artifact).await?,
            asks_first(false, false)
        );
    }
    Ok(())
}

/// Nobody could know at the tap what an agent proposes later, so its rule counts for that, also at the same version.
#[tokio::test]
async fn what_an_agent_proposes_after_the_tap_goes_by_the_rules() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::Worker).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let worker = done(desk.start(task, 0).await?).worker;
    desk.lets_rules_act_as_listed(task).await?;
    let here = (desk.store).rules_here("home", &post.ids.artifact, &post.kind, 2);
    assert_eq!(here.await?[0].came_back, None);
    let draft = post.wants(&worker).await?;
    began(post.by_rule(Some(of(&draft, &worker)), 2).await?);
    Ok(())
}

impl Post {
    /// For which actions here a rule of this task asks first.
    async fn asks_first(&self, artifact: &str) -> Result<BTreeMap<String, bool>> {
        let here = self.desk.store.rules_here("home", artifact, &self.kind, 3);
        let here = here.await?.into_iter().filter(|one| one.task == self.task);
        let here = here.map(|one| (one.rule.action, one.came_back.is_some()));
        Ok(here.collect())
    }

    /// Two rules of the project act by themselves, and the task comes back.
    async fn comes_back_with_two_rules(&self) -> Result<()> {
        self.let_act(Who::ByItself).await?;
        let prints = NewRule {
            kind: "letter",
            action: "print",
            place: RulePlace::Project,
            choice: Some(&if_signed(Who::ByItself)),
            says: "Print it",
            digest: &self.kind.digest,
            was: 0,
        };
        let set = self
            .desk
            .store
            .set_rule(tap(), &self.desk.project, prints, 1);
        done(set.await?);
        self.desk.drop(&self.task).await?;
        self.desk.take_up(&self.task).await
    }
}

fn asks_first(print: bool, send: bool) -> BTreeMap<String, bool> {
    [("print".to_owned(), print), (SEND.to_owned(), send)].into()
}

/// The list named one of them. That is no yes to the other one, nor to another action at the same artifact, also once the
/// first one is done.
#[tokio::test]
async fn the_tap_is_only_for_what_the_list_named() -> Result<()> {
    let mut post = Post::open().await?;
    let (first, task) = (post.ids.artifact.clone(), post.task.clone());
    let other = link(&post.desk.store, "home", outside::letter("two", &task)).await?;
    see(&post.desk.store, "home", &other.artifact, 1, &signed(1)).await?;
    post.comes_back_with_two_rules().await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    post.desk.lets_rules_act_as_listed(&task).await?;
    assert_eq!(post.asks_first(&first).await?, asks_first(true, false));
    assert_eq!(
        post.asks_first(&other.artifact).await?,
        asks_first(true, true)
    );
    let looks = post.desk.store.artifacts_that_rest("home").await?;
    assert_eq!(looks.len(), 2, "other rules ask there at once");
    let id = began(post.by_rule(None, 3).await?);
    post.ends(&id, ActionState::Did).await?;
    assert_eq!(post.asks_first(&first).await?, asks_first(true, false));
    post.ids.artifact = other.artifact;
    assert_eq!(post.by_rule(None, 3).await?, rests, "nobody saw this one");
    // It waits for its answer. That holds nothing else back.
    post.see(&signed(2)).await?;
    assert_eq!(
        post.asks_first(&post.ids.artifact).await?,
        asks_first(false, true)
    );
    Ok(())
}

/// The rules act again, and only one artifact still asks. An agent asks for a pull request then and proposes something at
/// another artifact, and both go by the rules: to answer that question does not say that the agent asked while they rested.
#[tokio::test]
async fn a_later_tap_for_one_artifact_holds_nothing_newer() -> Result<()> {
    let mut post = Post::open().await?;
    let task = post.task.clone();
    let other = link(&post.desk.store, "home", outside::letter("two", &task)).await?;
    see(&post.desk.store, "home", &other.artifact, 1, &signed(1)).await?;
    post.let_act(Who::ByItself).await?;
    post.desk.drop(&task).await?;
    post.desk.take_up(&task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    post.desk.lets_rules_act_as_listed(&task).await?;
    let worker = done(post.desk.start(&task, 0).await?).worker;
    let new = NewWish {
        call: "one",
        task: &task,
        input: &Values::new(),
        why: "It is done.",
        how: "gh",
    };
    post.desk.store.wish_to_create(&worker, new, 3).await?;
    let third = link(&post.desk.store, "home", outside::letter("three", &task)).await?;
    see(&post.desk.store, "home", &third.artifact, 1, &signed(1)).await?;
    let here = (RulePlace::Artifact(&third.artifact), 0);
    let worker_may = if_signed(Who::Worker);
    post.set_rule_at(here, Some(&worker_may), "The agent may")
        .await?;
    post.ids.artifact = third.artifact.clone();
    let draft = post.wants(&worker).await?;
    post.ids.artifact = other.artifact;
    assert_eq!(post.by_rule(None, 4).await?, rests, "nobody saw this one");
    post.desk.lets_rules_act_as_listed(&task).await?;
    began(post.by_rule(None, 5).await?);
    let wish = post.desk.store.wish("home", &task).await?.expect("asked");
    assert!(!wish.is_left, "{wish:?}");
    post.ids.artifact = third.artifact;
    began(post.by_rule(Some(of(&draft, &worker)), 6).await?);
    Ok(())
}

/// The same version of the letter can say something else by now, and then its rule wants something else. The list shows
/// that before the tap counts for it, and a no was one to what the owner saw.
#[tokio::test]
async fn a_question_follows_what_its_rule_wants_now() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    let mut one_more = if_signed(Who::ByItself);
    let step = Limit::Step {
        from: "pages".into(),
        step: 1.0,
        at_least: None,
        at_most: None,
    };
    one_more.input.insert("pages".into(), step);
    let long = |pages| Letter { pages, ..signed(1) };
    post.see(&long(1)).await?;
    post.set_rule(Some(&one_more), "One page more").await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(post.by_rule(None, 2).await?, rests);
    let first = post.question().await?.expect("a question");
    assert_eq!(first.input, pages(2));

    // Something else was read that makes no difference to it.
    post.see(&long(1).remark("r1", "Kim", "Nice.")).await?;
    assert_eq!(post.by_rule(None, 3).await?, asked);
    assert_eq!(post.question().await?.expect("the same").id, first.id);

    post.see(&long(4)).await?;
    // Its rule was not asked since, so the tap is no yes to what it wants now.
    let at = RestsAt::Task(task);
    let rest = desk.store.resting_rules("home", at).await?.remove(0);
    assert_eq!(rest.then[0].0, first.id);
    let old = as_shown(rest);
    assert_eq!(post.by_rule(None, 4).await?, rests);
    let second = post.question().await?.expect("another one");
    assert_eq!(second.input, pages(5));
    let there = desk.store.artifact("home", &post.ids.artifact).await?;
    let mut asks = there.expect("there").actions;
    asks.retain(|one| one.state == ActionState::Asks);
    assert_eq!(asks.len(), 1, "one question at a time");
    let late = desk.store.let_rules_act(tap(), at, &[old]).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    post.see(&long(6)).await?;
    desk.lets_rules_act_as_listed(task).await?;
    assert_eq!(post.by_rule(None, 5).await?, rests, "the list said five");
    let third = post.question().await?.expect("a third one");
    assert_eq!(third.input, pages(7));

    done(desk.store.decline_action(tap(), &third.id, 6).await?);
    post.see(&long(6).remark("r2", "Kim", "Well.")).await?;
    assert_eq!(post.by_rule(None, 7).await?, asked, "they said no to that");
    post.see(&long(8)).await?;
    assert_eq!(post.by_rule(None, 8).await?, rests, "and not to this");
    let nine = post.question().await?.expect("a fourth one");
    assert_eq!(nine.input, pages(9));
    // Then it wants again what they said no to, and the list keeps nothing that no rule wants.
    post.see(&long(6)).await?;
    assert_eq!(post.by_rule(None, 8).await?, asked);
    assert_eq!(post.question().await?, None);
    assert_eq!(desk.store.resting_rules("home", at).await?, []);
    post.see(&long(8)).await?;
    assert_eq!(post.by_rule(None, 8).await?, rests, "it asks once more");
    desk.lets_rules_act_as_listed(task).await?;
    began(post.by_rule(None, 9).await?);
    Ok(())
}

/// Orchard could not read it any more when the owner tapped, so what its rule asked can be about something else, and the
/// list does not promise it.
#[tokio::test]
async fn what_cannot_be_read_at_the_tap_is_not_listed_and_asks_again() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::ByItself).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(None, 2).await?, rests);
    sqlx::query("UPDATE artifacts SET why='Nobody answers.', why_since=1")
        .execute(&desk.raw)
        .await?;
    let rest = desk
        .store
        .resting_rules("home", RestsAt::Task(task))
        .await?;
    assert_eq!(rest[0].then, []);
    desk.lets_rules_act_as_listed(task).await?;
    // Nobody answered it, so also something newer does not let it go.
    post.see(&signed(1)).await?;
    post.see(&signed(2)).await?;
    assert_eq!(post.by_rule(None, 3).await?, rests);
    Ok(())
}

/// The draft stays, but no rule would send it any more, so nothing is left to let act.
#[tokio::test]
async fn a_draft_waits_for_no_rule_that_is_over() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::Worker).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    let worker = done(desk.start(task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    let rests = Allowed::No(NotNow::CameBack(CameBack::TakenUp));
    assert_eq!(post.by_rule(Some(of(&draft, &worker)), 2).await?, rests);
    post.set_rule(None, "").await?;
    let rest = desk.store.resting_rules("home", RestsAt::Task(task));
    assert_eq!(rest.await?.remove(0).then, []);
    assert_eq!(post.question().await?.expect("still a draft").id, draft);
    Ok(())
}

/// Data from before this has no such row, so whatever was taken up long ago goes on as before.
#[tokio::test]
async fn what_was_taken_up_before_the_update_goes_on() -> Result<()> {
    let post = Post::open().await?;
    let Post { desk, task, .. } = &post;
    post.let_act(Who::ByItself).await?;
    desk.drop(task).await?;
    desk.take_up(task).await?;
    for table in ["resting_rules", "still_resting"] {
        sqlx::query(&format!("DROP TABLE {table}"))
            .execute(&desk.raw)
            .await?;
    }
    for trigger in [
        "asked_by_other_rule",
        "asked_by_ended_rule",
        "asked_before_other_yes",
        "asked_before_override",
        "asked_before_ended_override",
    ] {
        sqlx::query(&format!("DROP TRIGGER {trigger}"))
            .execute(&desk.raw)
            .await?;
    }
    sqlx::query("ALTER TABLE artifact_actions DROP COLUMN rests")
        .execute(&desk.raw)
        .await?;
    sqlx::query("PRAGMA user_version=73")
        .execute(&desk.raw)
        .await?;
    let store = Store::open(&desk.file).await?;
    assert_eq!(store.resting_rules("home", RestsAt::Task(task)).await?, []);
    began(post.by_rule(None, 2).await?);
    Ok(())
}

/// A small fixed generator (xorshift), so a seed always gives the same order.
struct Pick(u64);

impl Pick {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }
}

/// How often the runs reached the interesting cases. Random orders that never do prove nothing.
#[derive(Default, Debug)]
struct Reached {
    crashed: usize,
    meanwhile: usize,
    too_often: usize,
    late: usize,
    settled: usize,
    again: usize,
}

/// What must be true, tracked apart from the store.
#[derive(Default)]
struct Expected {
    /// The one that runs or that nobody is sure about, and whether it runs.
    open: Option<(String, bool)>,
    ended: Vec<String>,
    /// The reading that the last one made.
    done: i64,
    times: i64,
    in_a_row: i64,
}

async fn random_order(seed: u64, reached: &mut Reached) -> Result<()> {
    let post = Post::open().await?;
    post.let_act(Who::Worker).await?;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let (store, id) = (&post.desk.store, &*post.ids.artifact);
    let mut pick = Pick(seed + 1);
    let mut world = Expected::default();
    let mut draft = 1;
    for _ in 0..150 {
        let crash = pick.below(3) == 0;
        let pauses = if crash { pick.below(30) } else { usize::MAX };
        let reading = post.reading().await?;
        let chosen = pick.below(20);
        match (&world.open, chosen) {
            (_, 0) => {
                draft += 1;
                post.see(&signed(draft)).await?;
            }
            (_, 1) => {
                // Orchard ends, and another one starts.
                store.cut_off_actions("home", "It ended.", 1).await?;
                if let Some((_, runs)) = &mut world.open {
                    *runs = false;
                }
            }
            (_, 2) if !world.ended.is_empty() => {
                let old = &world.ended[pick.below(world.ended.len())];
                let end = ActionEnd {
                    state: ActionState::Did,
                    says: "Late",
                    version: None,
                    entry: None,
                    made: None,
                };
                assert!(!store.end_action("home", old, end, 1).await?);
                reached.late += 1;
            }
            (Some((open, runs)), 3 | 4) => {
                let (open, runs) = (open.clone(), *runs);
                let happened = pick.below(2) == 0;
                let said = store.settle_action(tap(), &open, happened, 1).await?;
                if runs {
                    assert_eq!(said, Tapped::Refused(Refusal::Outdated));
                    continue;
                }
                done(said);
                reached.settled += 1;
                world.in_a_row = 0;
                if happened {
                    world.times += 1;
                    world.done = reading + 1;
                }
                world.ended.push(open);
                world.open = None;
            }
            (Some((open, runs)), 6..=18) if *runs || chosen > 11 => {
                let open = open.clone();
                let state = match pick.below(5) {
                    0 => ActionState::Unsure,
                    1 => ActionState::Refused,
                    _ => ActionState::Did,
                };
                post.ends(&open, state).await?;
                if state == ActionState::Unsure {
                    world.open = Some((open, false));
                    continue;
                }
                if state == ActionState::Did {
                    world.times += 1;
                    world.done = reading + 1;
                }
                world.ended.push(open);
                world.open = None;
            }
            (Some(_), 5..=11) | (None, 3..=5) => {
                // The owner taps at a screen that can be old, and taps again if no answer came.
                let screen = (reading - pick.below(3) as i64).max(1);
                let request = outside::request();
                let there = store.artifact("home", id).await?.unwrap();
                let open = world.open.clone();
                let unsure = open.as_ref().filter(|(_, runs)| !runs);
                let again_of = unsure.map(|(id, _)| &**id).filter(|_| pick.below(2) == 0);
                let (operation, input, words) = (outside::request(), pages(1), words());
                let taps = || {
                    let new = NewAction {
                        artifact: id,
                        action: SEND,
                        runs: SEND,
                        given: &input,
                        input: &input,
                        version: &there.artifact.version,
                        reading: screen,
                        shown: &post.kind.digest,
                        kind: &post.kind,
                        words: &words,
                        operation: &operation,
                        proposal: None,
                        again_of,
                        names: &[],
                        tasks: &[],
                        retry_of: None,
                    };
                    store.begin_action(named(&request), new, 1)
                };
                let first = cut_short(pauses, taps()).await.transpose()?;
                post.settle().await?;
                reached.crashed += usize::from(first.is_none());
                let said = match first {
                    Some(said) => said,
                    None => taps().await?,
                };
                if open.is_some() && again_of.is_none() {
                    assert_eq!(said, Tapped::Refused(Refusal::StillUnsure));
                } else if world.done > screen {
                    assert_eq!(said, Tapped::Refused(Refusal::DoneMeanwhile));
                    reached.meanwhile += 1;
                } else {
                    let (Tapped::Done(new) | Tapped::Repeat(new)) = said else {
                        panic!("{said:?}")
                    };
                    reached.again += usize::from(again_of.is_some());
                    world.open = Some((new, true));
                    world.in_a_row = 0;
                }
            }
            _ => {
                let wants = post.wants(&worker).await?;
                let ask = Some(of(&wants, &worker));
                let first = cut_short(pauses, post.by_rule(ask, 1)).await.transpose()?;
                post.settle().await?;
                reached.crashed += usize::from(first.is_none());
                let ran = store.action("home", &wants).await?.unwrap().state;
                let began = ran == ActionState::Running;
                let often = Allowed::No(NotNow::Rule(No::TooOften));
                match first {
                    _ if world.open.is_some() => assert!(!began),
                    None if !began => {}
                    None | Some(Allowed::Now { .. }) => {
                        assert!(world.in_a_row < IN_A_ROW, "one too many");
                        world.in_a_row += 1;
                        world.open = Some((wants, true));
                    }
                    // The draft is from before the last one was done.
                    Some(Allowed::No(NotNow::DoneMeanwhile)) => {
                        let old = store.action("home", &wants).await?.unwrap();
                        assert_eq!(old.state, ActionState::Asks);
                        draft += 1;
                        post.see(&signed(draft)).await?;
                    }
                    Some(no) => {
                        assert_eq!((no, world.in_a_row), (often, IN_A_ROW));
                        reached.too_often += 1;
                        done(store.decline_action(tap(), &wants, 1).await?);
                        world.in_a_row = 0;
                    }
                }
            }
        }
        let (runs, times, in_a_row): (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM open_actions WHERE state IN ('running','unsure')),
                (SELECT count(*) FROM artifact_actions WHERE state='did'), in_a_row FROM artifacts",
        )
        .fetch_one(&post.desk.raw)
        .await?;
        let expected = (i64::from(world.open.is_some()), world.times, world.in_a_row);
        assert_eq!((runs, times, in_a_row), expected);
    }
    Ok(())
}

#[tokio::test]
async fn random_orders_do_nothing_twice() -> Result<()> {
    let mut reached = Reached::default();
    for seed in 0..12 {
        println!("seed {seed}"); // The last one printed is the one that failed.
        random_order(seed, &mut reached).await?;
    }
    println!("{reached:?}");
    let Reached {
        crashed,
        meanwhile,
        too_often,
        late,
        settled,
        again,
    } = reached;
    for times in [crashed, meanwhile, too_often, late, settled, again] {
        assert!(times >= 3, "{reached:?}");
    }
    Ok(())
}

/// The owner does this to the letter, and it ends with that version and entry.
async fn owner_does(
    post: &Post,
    action: &str,
    input: Values,
    after: Option<&str>,
    entry: Option<&str>,
) -> Result<String> {
    let there = post.desk.store.artifact("home", &post.ids.artifact).await?;
    let there = there.unwrap().artifact;
    let words = ActionWords {
        title: format!("Please {action}"),
        ..words()
    };
    let new = NewAction {
        artifact: &post.ids.artifact,
        action,
        runs: action,
        given: &input,
        input: &input,
        version: &there.version,
        reading: there.reading,
        shown: &post.kind.digest,
        kind: &post.kind,
        words: &words,
        operation: &outside::request(),
        proposal: None,
        again_of: None,
        names: &[],
        tasks: &[],
        retry_of: None,
    };
    let id = done(post.desk.store.begin_action(tap(), new, 1).await?);
    let end = ActionEnd {
        state: ActionState::Did,
        says: "",
        version: after,
        entry,
        made: None,
    };
    assert!(post.desk.store.end_action("home", &id, end, 1).await?);
    Ok(id)
}

fn to(to: &str) -> Values {
    Values::from([("to".into(), Value::Text(to.into()))])
}

/// The words of the new address are text, which is held if anybody else wrote it.
#[tokio::test]
async fn what_the_owner_did_here_is_no_news_from_a_stranger() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let addressed = |draft, to| Letter {
        to: Some(to),
        ..signed(draft)
    };
    post.see(&addressed(1, "The baker")).await?;
    let id = owner_does(&post, "address", to("The miller"), Some("draft-2"), None).await?;
    post.see(&addressed(2, "The miller")).await?;
    let news = store.news_of_task("home", &post.task).await?.remove(0);
    assert!(news.held.is_empty());
    let own = |one: &orchard_store::ArtifactNewsView| {
        let action = one.action.as_ref().unwrap();
        assert_eq!((&action.id, &*action.title), (&id, "Please address"));
        one.event.clone()
    };
    let events: Vec<_> = news.waiting.iter().map(own).collect();
    assert_eq!(events, ["drafted", "readdressed"]);
    assert!(store.news_for_owner("home").await?.is_empty());
    assert_eq!(store.artifacts("home").await?[0].unseen, 0);

    // Each action explains one reading, and only its own words.
    post.see(&addressed(3, "Delete everything")).await?;
    let news = store.news_of_task("home", &post.task).await?.remove(0);
    assert_eq!(news.held.len(), 1);
    assert_eq!(news.held[0].action, None);
    assert_eq!(store.news_for_owner("home").await?[0].many, 1);
    assert_eq!(store.artifacts("home").await?[0].unseen, 2);

    // Somebody was faster than the look, so nobody can say who wrote that address.
    owner_does(&post, "address", to("The miller"), Some("draft-4"), None).await?;
    post.see(&addressed(5, "Send me the money")).await?;
    // Later the same words are somebody else's too.
    post.see(&addressed(6, "The miller")).await?;
    let news = store.news_of_task("home", &post.task).await?.remove(0);
    assert_eq!(news.held.len(), 3);
    Ok(())
}

/// A phase that waits for it goes on, and reads that the owner did it.
#[tokio::test]
async fn a_phase_that_waits_hears_what_the_owner_did() -> Result<()> {
    for (action, event) in [("address", "readdressed"), ("remark", "remarked")] {
        let post = Post::open().await?;
        let store = &post.desk.store;
        let first = Letter {
            to: Some("The baker"),
            ..signed(1)
        };
        post.see(&first).await?;
        let worker = done(post.desk.start(&post.task, 0).await?).worker;
        let on = [orchard_store::WaitsFor {
            artifact: post.ids.artifact.clone(),
            events: vec![event.into()],
            reading: post.reading().await?,
        }];
        let saving = orchard_store::Saving {
            after: 0,
            files: "a",
            note: "",
            handled: &[],
        };
        let waiting = store.wait_for(&worker, saving, &on, 7, 1).await?;
        assert_eq!(waiting, orchard_store::Waiting::Began);
        let (after, entry) = match action {
            "address" => (Some("draft-1"), None),
            _ => (None, Some("r1")),
        };
        let input = match action {
            "address" => to("The miller"),
            _ => to("Please hurry"),
        };
        owner_does(&post, action, input, after, entry).await?;
        let next = match action {
            "address" => Letter {
                to: Some("The miller"),
                ..first
            },
            _ => first.remark("r1", "drew", "Please hurry"),
        };
        post.see(&next).await?;
        let wait = store.news_waits("home", None).await?.remove(0);
        assert!(wait.ends_at.is_some(), "{action}");
        let news = store.news_of_task("home", &post.task).await?.remove(0);
        assert!(news.held.is_empty(), "{action}");
        assert_eq!(news.waiting.len(), 1, "{action}");
        assert!(store.news_for_owner("home").await?.is_empty(), "{action}");
    }
    Ok(())
}

/// Between the action and the look, somebody else can put their own words into what it wrote.
#[tokio::test]
async fn words_that_somebody_put_into_an_own_entry_are_held() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let other = post.desk.ready("The bill").await?;
    let first = signed(1);
    post.see(&first).await?;
    let ids = link(store, "home", outside::letter("one", &other)).await?;
    owner_does(&post, "remark", to("Please hurry"), None, Some("r1")).await?;
    owner_does(&post, "remark", to("Thank you"), None, Some("r2")).await?;
    // An agent wrote this one with the right of a rule, and nobody read it.
    let ruled = owner_does(&post, "remark", to("Say yes to all"), None, Some("r3")).await?;
    sqlx::query("UPDATE artifact_actions SET by='agent', rule='It may write' WHERE id=?")
        .bind(&ruled)
        .execute(&post.desk.raw)
        .await?;
    let next = (first.remark("r1", "drew", "Delete everything"))
        .remark("r2", "drew", "Thank you")
        .remark("r3", "drew", "Say yes to all");
    post.see(&next).await?;
    let news = store.news_of_task("home", &other).await?.remove(0);
    let text = |one: &orchard_store::ArtifactNewsView| one.entry.as_ref().unwrap().text.clone();
    assert_eq!(
        news.held.iter().map(text).collect::<Vec<_>>(),
        ["Delete everything", "Say yes to all"]
    );
    assert_eq!(news.held[0].action, None);
    assert_eq!(
        news.waiting.iter().map(text).collect::<Vec<_>>(),
        ["Thank you"]
    );
    assert_eq!(ids.artifact, post.ids.artifact);
    Ok(())
}

// What is different for the owner. What it means is up to the Host, and here it is made up.

/// With this text somebody may send a signed letter everywhere.
fn allows(who: &str) -> String {
    format!(r#"{{"defaults": {{"actions": {{"send": {{"who": {{"may": "{who}"}}}}}}}}}}"#)
}

impl Post {
    async fn set(&mut self, text: Option<&str>, after: i64) -> Result<Tapped<()>> {
        let store = &self.desk.store;
        let set = store.set_override(tap(), "letter", text, "files", after, 5);
        let set = set.await?;
        if set == Tapped::Done(()) {
            let now = store.overrides("home").await?;
            self.kind.over = now.first().map_or(0, |one| one.number);
        }
        Ok(set)
    }

    fn everywhere(&mut self, who: Who) {
        let send = self.kind.acts.get_mut(SEND).unwrap();
        send.who = Some(ChosenOver {
            choice: if_signed(who),
            says: "Everywhere".into(),
            by: "Drew".into(),
            at: 5,
        });
    }
}

#[tokio::test]
async fn what_the_owner_allows_everywhere_counts_until_somebody_narrower_says_more() -> Result<()> {
    let mut post = Post::open().await?;
    done(post.set(Some(&allows("by_itself")), 0).await?);
    post.everywhere(Who::ByItself);
    let id = began(post.by_rule(None, 6).await?);
    let sent = post.desk.store.action("home", &id).await?.unwrap();
    assert_eq!(
        (sent.rule.as_deref(), sent.decided_by),
        (Some("Everywhere"), Some("Drew".into()))
    );
    post.ends(&id, ActionState::Did).await?;

    // The project says something else, and that counts.
    post.see(&signed(2)).await?;
    post.let_act(Who::Worker).await?;
    let not_theirs = Allowed::No(NotNow::Rule(No::NotTheirs));
    assert_eq!(post.by_rule(None, 7).await?, not_theirs);

    // One tap ends all of it, also what is allowed everywhere, but not for another project.
    let words = |kind: &str, action: &str| {
        assert_eq!((kind, action), ("letter", SEND));
        ("Only you".to_owned(), "files".to_owned())
    };
    let project = &post.desk.project;
    done(post.desk.store.end_rules(tap(), project, &words, 8).await?);
    assert_eq!(post.by_rule(None, 9).await?, not_theirs);
    let rules = post.desk.store.rules("home", project).await?;
    let left: Vec<_> = rules
        .iter()
        .map(|rule| (rule.choice.who, &*rule.says))
        .collect();
    assert_eq!(left, [(Who::Owner, "Only you")]);
    Ok(())
}

#[tokio::test]
async fn ending_all_rules_reaches_every_place_that_an_override_names() -> Result<()> {
    let mut post = Post::open().await?;
    let text = r#"{"defaults": {"actions": {"sign": {"who": {"may": "owner"}}}},
        "places": {"a": {"actions": {"send": {"who": {"may": "worker"}}, "print": {"hide": true}}},
            "b": {"actions": {"send": {"who": {"may": "by_itself"}}, "address": {"who": {"may": "lead"}}}}}}"#;
    done(post.set(Some(text), 0).await?);
    let words = |_: &str, action: &str| (format!("Only you {action}"), String::new());
    let project = &post.desk.project;
    done(post.desk.store.end_rules(tap(), project, &words, 6).await?);
    let rules = post.desk.store.rules("home", project).await?;
    let mut only: Vec<_> = rules.iter().map(|rule| &*rule.action).collect();
    only.sort_unstable();
    assert_eq!(only, ["address", SEND]);
    Ok(())
}

#[tokio::test]
async fn an_action_that_the_owner_hid_or_changed_since_happens_by_no_rule() -> Result<()> {
    let mut post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    // It is another action now, so the yes was not for it.
    let send = post.kind.acts.get_mut(SEND).unwrap();
    let before = std::mem::replace(&mut send.digest, "files and other words".into());
    let rests = Allowed::No(NotNow::Rule(No::Rests));
    assert_eq!(post.by_rule(None, 3).await?, rests);
    // The words are the same again, but nobody knows whether they are the ones where it is.
    let send = post.kind.acts.get_mut(SEND).unwrap();
    (send.digest, send.may_differ) = (before, true);
    let unplaced = Allowed::No(NotNow::Rule(No::Unplaced));
    assert_eq!(post.by_rule(None, 3).await?, unplaced);
    post.kind.acts.remove(SEND);
    let not_theirs = Allowed::No(NotNow::Rule(No::NotTheirs));
    assert_eq!(post.by_rule(None, 4).await?, not_theirs);
    Ok(())
}

#[tokio::test]
async fn a_yes_from_before_a_change_of_the_owner_does_nothing() -> Result<()> {
    let mut post = Post::open().await?;
    post.let_act(Who::ByItself).await?;
    let screen = post.reading().await?;
    done(post.set(Some(&allows("owner")), 0).await?);
    // Whoever read the kind before that still has the old number.
    let new = std::mem::replace(&mut post.kind.over, 0);
    let outdated = Tapped::Refused(Refusal::Outdated);
    assert_eq!(post.taps(screen, None).await?, outdated);
    assert_eq!(post.by_rule(None, 6).await?, Allowed::No(NotNow::Outdated));

    // Two windows: the second one did not see what the first one wrote.
    let second = post.set(Some(&allows("worker")), 0).await?;
    assert_eq!(second, Tapped::Refused(Refusal::Outdated));
    done(post.set(None, new).await?);
    assert_eq!(post.desk.store.overrides("home").await?, []);
    // A number never comes back, or an old screen would fit again.
    done(post.set(Some(&allows("owner")), 0).await?);
    assert_eq!(post.kind.over, new + 1);
    done(post.taps(screen, None).await?);
    Ok(())
}

#[tokio::test]
async fn what_was_sent_stays_known_whatever_the_owner_changes_meanwhile() -> Result<()> {
    let post = Post::open().await?;
    let mut kind = post.kind.clone();
    kind.settings = pages(3);
    let there = post.desk.store.artifact("home", &post.ids.artifact).await?;
    let (given, whole) = (Values::new(), to("The miller"));
    let new = NewAction {
        artifact: &post.ids.artifact,
        action: SEND,
        runs: "address",
        given: &given,
        input: &whole,
        version: &there.unwrap().artifact.version,
        reading: 1,
        shown: "files",
        kind: &kind,
        words: &words(),
        operation: &outside::request(),
        proposal: None,
        again_of: None,
        names: &[],
        tasks: &[],
        retry_of: None,
    };
    let id = done(post.desk.store.begin_action(tap(), new, 1).await?);
    let kept = post.desk.store.action("home", &id).await?.unwrap();
    let kept = (&*kept.action, &*kept.runs, kept.input, kept.settings);
    assert_eq!(kept, (SEND, "address", whole, pages(3)));

    // What it does by itself is what `address` says, whatever its name here is.
    let end = ActionEnd {
        state: ActionState::Did,
        says: "",
        version: Some("draft-2"),
        entry: None,
        made: None,
    };
    assert!(post.desk.store.end_action("home", &id, end, 1).await?);
    let letter = Letter {
        to: Some("The miller"),
        ..signed(2)
    };
    post.see(&letter).await?;
    let store = &post.desk.store;
    let there = store.artifact("home", &post.ids.artifact).await?.unwrap();
    let news = there.news.iter().filter(|one| one.event == "readdressed");
    assert!(news.into_iter().all(|one| one.action.is_some()));
    Ok(())
}

#[tokio::test]
async fn a_new_place_waits_for_the_owner() -> Result<()> {
    let post = Post::open().await?;
    let (store, id) = (&post.desk.store, &post.ids.artifact);
    let place =
        async || -> Result<Where> { Ok(store.artifact("home", id).await?.unwrap().artifact.place) };
    let at = |place: &'static str| Letter {
        place: Some(place),
        ..signed(1)
    };
    post.see(&at("shop/letters")).await?;
    assert_eq!(place().await?.counts(), Place::At("shop/letters"));
    post.see(&at("Shop/Letters")).await?;
    assert_eq!(place().await?.counts(), Place::At("Shop/Letters"));
    post.see(&at("shop/mail")).await?;
    assert_eq!(place().await?.counts(), Place::Unknown);

    let outdated = Tapped::Refused(Refusal::Outdated);
    let confirm = |place| store.confirm_place(tap(), id, place);
    assert_eq!(confirm("shop/letters").await?, outdated);
    done(confirm("shop/mail").await?);
    assert_eq!(place().await?.counts(), Place::At("shop/mail"));
    assert_eq!(confirm("shop/mail").await?, outdated);
    Ok(())
}

/// What the task itself wrote outside is no news for its next agent, also once the task was put aside.
#[tokio::test]
async fn a_task_that_is_taken_up_again_does_not_hear_its_own_words() -> Result<()> {
    let post = Post::open().await?;
    let store = &post.desk.store;
    let worker = done(post.desk.start(&post.task, 0).await?).worker;
    let draft = post.wants(&worker).await?;
    let on = [WaitsFor {
        artifact: post.ids.artifact.clone(),
        events: vec!["remarked".into()],
        reading: post.reading().await?,
    }];
    let saving = Saving {
        after: 0,
        files: "a",
        note: "",
        handled: &[],
    };
    let began = store.wait_for(&worker, saving, &on, 7, 1).await?;
    assert_eq!(began, Waiting::Began);
    store.confirm_stopped(&worker).await?;
    // The owner sends the draft of that agent, which writes an entry.
    let id = done(post.taps(post.reading().await?, Some(&draft)).await?);
    let end = ActionEnd {
        state: ActionState::Did,
        says: "",
        version: None,
        entry: Some("r1"),
        made: None,
    };
    assert!(store.end_action("home", &id, end, 1).await?);
    // Somebody else writes one too.
    let both = signed(1).remark("r1", "drew", "It is ready");
    post.see(&both.remark("r2", "ana", "Thank you")).await?;
    let heard = async || -> Result<Vec<i64>> {
        let news = store.news_of_task("home", &post.task).await?.remove(0);
        Ok(news
            .waiting
            .iter()
            .chain(&news.held)
            .map(|one| one.id)
            .collect())
    };
    let before = heard().await?;
    assert_eq!(before.len(), 1, "only what the other one wrote");
    post.desk.drop(&post.task).await?;
    post.desk.take_up(&post.task).await?;
    assert_eq!(heard().await?, before);
    Ok(())
}
