//! What is done outside is done once for what somebody saw, and rules stop where the owner has to look
//! again. The kind, its program and the workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::{BTreeMap, BTreeSet};

use desk::*;
use orchard_core::artifact::{
    Asker, Choice, Condition, IN_A_ROW, Limit, No, Test, Value, Values, Who,
};
use orchard_store::{
    ActionEnd, ActionState, ActionWords, Aim, Allowed, ByRule, Completing, LeadStarted, LinkIds,
    NewAction, NewRule, NotNow, OfKind, Refusal, RulePlace, Seen, Tapped, ToActFor, Wanted,
    WantedAction, Worker,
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
            field: "signed".into(),
            test: Test::Is(Value::YesNo(true)),
        }],
        input: BTreeMap::from([("pages".into(), input)]),
        every_hours: None,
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
        let project = &self.desk.project;
        let rules = self.desk.store.rules("home", project).await?;
        let new = NewRule {
            kind: "letter",
            action: SEND,
            place: RulePlace::Project,
            choice: Some(&if_signed(who)),
            says: "If it is signed",
            digest: &self.kind.digest,
            was: rules.first().map_or(0, |rule| rule.number),
        };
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
            input: &pages(1),
            version: &there.unwrap().artifact.version,
            reading,
            digest: &self.kind.digest,
            fields: &self.kind.fields,
            words: &words(),
            operation: &outside::request(),
            proposal: draft,
            again_of: None,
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

    /// Without a draft it happens by itself.
    async fn by_rule(&self, draft: Option<(&str, Asker)>, now: i64) -> Result<Allowed> {
        let wanted = ByRule {
            what: ToActFor {
                artifact: &self.ids.artifact,
                action: SEND,
                task: &self.task,
                draft,
            },
            kind: &self.kind,
            operation: &outside::request(),
            words: &|_| Ok(words()),
        };
        self.desk.store.begin_by_rule("home", wanted, now).await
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

fn began(allowed: Allowed) -> String {
    match allowed {
        Allowed::Now { id, .. } => id,
        other => panic!("not allowed: {other:?}"),
    }
}

#[tokio::test]
async fn two_yeses_to_the_same_screen_do_it_once() -> Result<()> {
    let post = Post::open().await?;
    let done_meanwhile = Tapped::Refused(Refusal::DoneMeanwhile);
    let screen = post.reading().await?;
    let first = done(post.taps(screen, None).await?);
    post.ends(&first, ActionState::Did).await?;
    assert_eq!(post.taps(screen, None).await?, done_meanwhile);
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
    let settled = post.desk.store.settle_action(tap(), &third, true);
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
    let ask = Some((&*draft, Asker::Worker));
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
    let ruled = began(post.by_rule(Some((&draft, Asker::Worker)), 1).await?);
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
            last = began(post.by_rule(Some((&draft, Asker::Worker)), now).await?);
            let settles = how == "settle" && n == IN_A_ROW;
            let end = if settles {
                ActionState::Unsure
            } else {
                ActionState::Did
            };
            post.ends(&last, end).await?;
        }
        if how == "settle" {
            done(store.settle_action(tap(), &last, true).await?);
        } else {
            let more = post.wants(&worker).await?;
            let ask = Some((&*more, Asker::Worker));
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
                Who::Lead => Some((post.wants(&lead).await?, Asker::Lead)),
                Who::Worker => Some((post.wants(&handed.worker).await?, Asker::Worker)),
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
            let ask = draft.as_ref().map(|(draft, asker)| (&**draft, *asker));
            let rules = desk
                .store
                .rules_here("home", &post.ids.artifact, &post.kind, 1);
            let here: BTreeSet<_> = rules.await?.into_iter().map(|one| one.task).collect();
            let no = match who {
                Who::ByItself => by_itself.clone(),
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
