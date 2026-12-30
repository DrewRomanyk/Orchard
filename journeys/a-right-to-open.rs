// Guards rights, leaves, data: a right to send counts only for what came after it, and once
//! Somebody asks for a pull request while the owner decides something else. Whatever came last counts, and
//! a word of the Host that comes late changes nothing. Each case runs over real connections to one SQLite
//! file. The Host, the repository and workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)]
mod outside;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{
    artifact::{Choice, Values, Who},
    may_create::{Bound, Right},
};
use orchard_store::{
    ActionWords, CameBack, FoundSending, LeadStarted, LinkedSending, NewAction, NewRule,
    NewSending, NewWish, Old, Refusal, RestsAt, RulePlace, SendingState, Stood, Stops, Tapped,
    There, ToCreate, UpstreamView, WishState, WishView, Wished, Worker, Would,
};
use sqlx::Result;

const HOW: &str = "gh";
const KIND: &str = "letter";

/// A project with a place, a Lead that runs, and this right.
struct Office {
    desk: Desk,
    lead: Worker,
}

impl Office {
    async fn open(who: Who) -> Result<Self> {
        let desk = Desk::open().await?;
        let store = &desk.store;
        done(store.set_balanced(tap(), "codex", true, false).await?);
        let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
        done(lead.await?);
        let place = UpstreamView {
            host: "github.com".into(),
            repository: "tide/timer".into(),
            branch: "main".into(),
            opens: None,
        };
        let place = store.set_upstream(tap(), &desk.project, Some(&place), None);
        done(place.await?);
        desk.ask(&desk.ready("Elsewhere").await?).await?;
        let order = order();
        let lead = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
        let LeadStarted::New(lead) = lead.await? else {
            panic!("no Lead")
        };
        let lead = lead.worker.clone();
        let office = Self { desk, lead };
        office.allow(who).await?;
        Ok(office)
    }

    /// The right that counts from now on. All of them have the same words.
    async fn allow(&self, who: Who) -> Result<()> {
        let right = Right {
            who,
            draft: true,
            words: false,
            bound: Bound::default(),
        };
        let new = (who != Who::Owner).then_some((&right, "Without me.", KIND, "digest"));
        let was = self.number().await?;
        // The clock of the computer says nothing here, because it can stand still or go back.
        let set = (self.desk.store).set_create_rule(tap(), &self.desk.project, new, was, 0);
        done(set.await?);
        Ok(())
    }

    async fn number(&self) -> Result<i64> {
        let there = self.desk.store.create_rule("home", &self.desk.project);
        Ok(there.await?.map_or(0, |rule| rule.number))
    }

    async fn asks(&self, who: &Worker, task: &str, why: &str) -> Result<WishView> {
        self.calls(who, task, why, &format!("{:?}", tap().request))
            .await
    }

    async fn calls(&self, who: &Worker, task: &str, why: &str, call: &str) -> Result<WishView> {
        let new = NewWish {
            call,
            task,
            input: &Values::new(),
            why,
            how: HOW,
        };
        match self.desk.store.wish_to_create(who, new, 4).await? {
            Wished::There(wish) => Ok(*wish),
            other => panic!("{other:?}"),
        }
    }

    async fn accepted(&self, title: &str) -> Result<String> {
        let task = self.desk.ready(title).await?;
        self.desk.accept_all(&task).await?;
        Ok(task)
    }

    async fn due(&self, task: &str) -> Result<Option<ToCreate>> {
        self.desk.store.ask_what_is_left("home").await?;
        let due = self.desk.store.to_create("home").await?;
        Ok(due.into_iter().find(|one| one.task == task))
    }

    async fn wish(&self, task: &str) -> Result<Option<WishView>> {
        self.desk.store.wish("home", task).await
    }

    /// Most agents ask while they work on an earlier step, and what is sent is the result of the last one.
    async fn is_of_an_earlier_step(&self, task: &str, wish: &WishView) -> Result<()> {
        let sql = "UPDATE create_wishes SET (phase, generation)=(SELECT r.phase, r.generation FROM results r
            JOIN phases p ON p.id=r.phase WHERE p.task=? ORDER BY p.position LIMIT 1 OFFSET 1) WHERE id=?";
        let moved = sqlx::query(sql).bind(task).bind(&wish.id);
        assert_eq!(moved.execute(&self.desk.raw).await?.rows_affected(), 1);
        Ok(())
    }

    /// Nobody has to answer it any more.
    async fn end_wish(&self, wish: &WishView) -> Result<()> {
        let sql =
            "UPDATE create_wishes SET state='put_away', ended_by='Drew', ended_at=1 WHERE id=?";
        let ended = sqlx::query(sql).bind(&wish.id).execute(&self.desk.raw);
        assert_eq!(ended.await?.rows_affected(), 1);
        Ok(())
    }

    async fn declines(&self, task: &str, wish: &str) -> Result<()> {
        done(self.desk.store.decline_wish(tap(), task, wish).await?);
        Ok(())
    }

    /// Neither of the two steps of a right does anything with what it was given before.
    async fn is_too_late(&self, of: &ToCreate) -> Result<()> {
        let store = &self.desk.store;
        let before = self.wish(&of.task).await?;
        let wish = of.wish.as_deref();
        let new = sending(&of.result);
        let sent = store.send_by_rule("home", of, &new, (wish, HOW), 5).await?;
        assert_eq!(sent, None, "{of:?}");
        let why = (HOW, "GitHub does not answer.");
        assert!(!store.wait_for_owner("home", of, wish, why, 5).await?);
        assert_eq!(self.wish(&of.task).await?, before);
        Ok(())
    }
}

fn sending(result: &str) -> NewSending {
    NewSending {
        result: result.into(),
        host: "github.com".into(),
        repository: "tide/timer".into(),
        public: false,
        internal: false,
        base: "main".into(),
        branch: "orchard/x".into(),
        parent: "base".into(),
        files: "base".into(),
        author: "Kim <kim@example.com>".into(),
        title: "Alarms".into(),
        request_title: None,
        text: String::new(),
        credit: "Made with Orchard".into(),
        at: 1,
        commit: "sent".into(),
        onto: None,
        joined: None,
        draft: false,
        chose: None,
        shown: None,
        opens: None,
        confirms: None,
        operation: String::new(),
    }
}

#[tokio::test]
async fn what_was_selected_before_the_owner_decided_goes_nowhere() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    // The same words, and another right: it is for what comes after it.
    let of = office.accepted("A").await?;
    let of = office.due(&of).await?.expect("covered");
    office.allow(Who::ByItself).await?;
    assert_eq!(office.due(&of.task).await?, None);
    office.is_too_late(&of).await?;

    let of = office.accepted("B").await?;
    let of = office.due(&of).await?.expect("covered");
    office.allow(Who::Owner).await?;
    office.is_too_late(&of).await?;
    office.allow(Who::ByItself).await?;

    let of = office.accepted("C").await?;
    let wish = office.asks(&office.lead, &of, "It is done.").await?;
    let of = office.due(&of).await?.expect("covered");
    assert_eq!(of.wish.as_ref(), Some(&wish.id));
    office.declines(&of.task, &wish.id).await?;
    office.is_too_late(&of).await?;

    // Nobody had asked when it was selected.
    let of = office.accepted("D").await?;
    let of = office.due(&of).await?.expect("covered");
    let wish = office.asks(&office.lead, &of.task, "It is done.").await?;
    office.is_too_late(&of).await?;
    // And then with other words.
    let of = office.due(&of.task).await?.expect("covered");
    let newer = office.asks(&office.lead, &of.task, "Or now.").await?;
    assert_ne!(newer.id, wish.id);
    office.is_too_late(&of).await?;
    let of = office.due(&of.task).await?.expect("covered");
    let new = sending(&of.result);
    let with = (Some(&*newer.id), HOW);
    let sent = (office.desk.store).send_by_rule("home", &of, &new, with, 5);
    assert!(sent.await?.is_some(), "what counts now goes");
    Ok(())
}

/// The work was accepted a moment before, also if both have the same time.
#[tokio::test]
async fn a_right_is_for_what_comes_after_it_in_the_order_of_the_database() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let before = office.accepted("Before").await?;
    let asked = office.accepted("Asked").await?;
    office.asks(&office.lead, &asked, "It is done.").await?;
    office.allow(Who::ByItself).await?;
    let after = office.accepted("After").await?;
    for (task, is_due) in [(&before, false), (&asked, false), (&after, true)] {
        assert_eq!(office.due(task).await?.is_some(), is_due, "{task}");
    }
    office.asks(&office.lead, &asked, "Once more.").await?;
    let due = office.due(&asked).await?.expect("somebody asked since");
    assert!(!due.is_new, "it goes only with those words");
    let new = sending(&due.result);
    let sent = (office.desk.store).send_by_rule("home", &due, &new, (None, HOW), 5);
    assert_eq!(sent.await?, None);
    Ok(())
}

#[tokio::test]
async fn an_answer_that_got_lost_does_not_push_a_newer_one_aside() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let desk = &office.desk;
    let task = desk.ready("A").await?;
    desk.accept(&task, 0).await?;
    let worker = done(desk.start(&task, 1).await?).worker;
    desk.store.lease(&worker, order().policy).await?;
    let first = office.asks(&worker, &task, "The team reads it.").await?;
    let newer = office.asks(&office.lead, &task, "It is done.").await?;
    let again = office.asks(&worker, &task, "The team reads it.").await?;
    assert_eq!(
        (&again.id, again.state),
        (&first.id, WishState::Old(Old::Replaced))
    );
    let there = office.wish(&task).await?.unwrap();
    assert_eq!((there.id, there.state), (newer.id, WishState::Waits));

    // The Lead asked for the first result, and by now there is a second one and a worker who asks. The
    // same call is still about the first.
    let task = desk.ready("B").await?;
    desk.accept(&task, 0).await?;
    let call = async || {
        office
            .calls(&office.lead, &task, "It is done.", "one")
            .await
    };
    let first = call().await?;
    assert_eq!(call().await?.id, first.id);
    let handed = done(desk.start(&task, 1).await?);
    desk.store.lease(&handed.worker, order().policy).await?;
    let newer = office
        .asks(&handed.worker, &task, "The team reads it.")
        .await?;
    desk.finish(&handed).await?;
    let again = call().await?;
    assert_eq!(
        (&again.id, again.state),
        (&first.id, WishState::Old(Old::Replaced))
    );
    assert_eq!(office.wish(&task).await?.unwrap().id, newer.id);
    // Another call of the same run is a new one.
    let other = office.asks(&office.lead, &task, "It is done.").await?;
    assert_ne!(other.id, first.id);
    Ok(())
}

#[tokio::test]
async fn what_waits_for_the_owner_still_does_whatever_an_agent_says_next() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    let why = (HOW, "No check ran on it.");
    let waits = office.desk.store.wait_for_owner("home", &of, None, why, 5);
    assert!(waits.await?);
    for words in ["It is done.", "Really."] {
        let wish = office.asks(&office.lead, &task, words).await?;
        assert_eq!(wish.problem, "No check ran on it.");
        assert_eq!(office.due(&task).await?, None);
    }

    // Another run hands in the same files.
    let store = &office.desk.store;
    let task = office.desk.ready("B").await?;
    let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
    reads.bind(&task).execute(&office.desk.raw).await?;
    office.desk.accept(&task, 0).await?;
    let rest = office.desk.store.task("home", &task).await?.unwrap().rest;
    done(store.leave_out(tap(), &task, &rest.unwrap()).await?);
    let of = office.due(&task).await?.expect("covered");
    let waits = store.wait_for_owner("home", &of, None, why, 5);
    assert!(waits.await?);
    let left = store.task("home", &task).await?.unwrap().left_out;
    done(store.bring_back(tap(), &task, &left.unwrap().id).await?);
    let handed = done(office.desk.start(&task, 1).await?);
    store.lease(&handed.worker, order().policy).await?;
    // It asks before anybody knows what it hands in.
    let wish = office.asks(&handed.worker, &task, "It is done.").await?;
    assert_eq!(wish.problem, "");
    office.desk.finish(&handed).await?;
    office.desk.accept_all(&task).await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?;
    assert_eq!(wish.problem, "No check ran on it.");
    assert_eq!(office.due(&task).await?, None);

    // Also if nobody asks, and if the result that waited was taken back.
    let task = office.accepted("C").await?;
    let of = office.due(&task).await?.expect("covered");
    let waits = store.wait_for_owner("home", &of, None, why, 5);
    assert!(waits.await?);
    office.desk.take_back(&task).await?;
    office.desk.accept_all(&task).await?;
    assert_eq!(office.due(&task).await?, None);

    // Other files are other work, and nothing spoke against that yet.
    let result = office.desk.result(&task).await?.unwrap();
    let other = sqlx::query("UPDATE results SET files='other' WHERE id=?");
    other.bind(&result).execute(&office.desk.raw).await?;
    assert!(office.due(&task).await?.is_some());
    Ok(())
}

#[tokio::test]
async fn putting_one_away_is_no_no_and_only_for_what_is_out_of_date() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    desk.accept(&task, 0).await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?;
    let now = store
        .put_wish_away(tap(), &task, &wish.id, Some(HOW))
        .await?;
    assert_eq!(now, Tapped::Refused(Refusal::Outdated), "it is not old");
    done(store.put_wish_away(tap(), &task, &wish.id, None).await?);
    assert_eq!(office.wish(&task).await?.unwrap().state, WishState::PutAway);
    assert_eq!(store.no_to_wish("home", &task).await?, None);
    // The same words about the same work, because the way is there again.
    let again = office.asks(&office.lead, &task, "It is done.").await?;
    assert_ne!(again.id, wish.id);
    assert_eq!(again.state, WishState::Waits);
    desk.accept_all(&task).await?;
    assert!(office.due(&task).await?.is_some(), "the right still counts");

    Ok(())
}

/// A right sends it, the owner says no while it is on its way, and then lets the right count again. That
/// is only for what comes after it, so nothing here goes on.
#[tokio::test]
async fn a_no_is_over_only_with_the_owners_word_and_for_what_comes_after_it() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let store = &office.desk.store;
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    let new = sending(&of.result);
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let sent = sent.await?.expect("it goes");
    let wish = office.wish(&task).await?.unwrap().id;
    office.declines(&task, &wish).await?;
    let ask = || store.may_ask("home", (&sent.id, 1));
    assert_eq!(ask().await?, Err(Stops::Declined));
    let rule = office.number().await?;
    done(store.let_rule_count(tap(), &task, (&wish, rule)).await?);
    assert_eq!(ask().await?, Err(Stops::Changed));

    let task = office.accepted("B").await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?.id;
    office.declines(&task, &wish).await?;
    // Another no or another right is on screen than the ones that count.
    for (no, number) in [("x", rule), (&*wish, rule + 1)] {
        let said = store.let_rule_count(tap(), &task, (no, number)).await?;
        assert_eq!(said, Tapped::Refused(Refusal::Outdated));
    }
    assert_eq!(store.no_to_wish("home", &task).await?.unwrap().id, wish);
    done(store.let_rule_count(tap(), &task, (&wish, rule)).await?);
    assert_eq!(store.no_to_wish("home", &task).await?, None);
    assert_eq!(office.due(&task).await?, None, "it was accepted before");

    // What the owner sends themselves ends it as well.
    let task = office.accepted("C").await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?.id;
    office.declines(&task, &wish).await?;
    let new = sending(&office.desk.result(&task).await?.unwrap());
    done(store.send(tap(), &task, &new, (None, None)).await?);
    assert_eq!(store.no_to_wish("home", &task).await?, None);
    Ok(())
}

/// The first try stopped, and Orchard goes on once more by itself. Until it asks for the pull request
/// that is no different from the first one.
#[tokio::test]
async fn a_no_counts_in_the_second_try_too() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let store = &office.desk.store;
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    let new = sending(&of.result);
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let id = sent.await?.expect("it goes").id;
    assert_eq!(store.may_push("home", (&id, 1)).await?, Ok(()));
    let now = store.task("home", &task).await?.unwrap().sending.unwrap();
    assert!(now.allowed.unwrap().wish.is_some(), "a no is not too late");
    assert_eq!(store.may_ask("home", (&id, 1)).await?, Ok(()));
    let half = SendingState::Half {
        why: "GitHub does not answer.".into(),
        seen: String::new(),
    };
    let there = There {
        branch: Some(true),
        request: Some(false),
    };
    store.sent("home", (&id, 1), &half, there).await?;
    let on = store.send_on_by_rule("home", &task, (&id, 1)).await?;
    assert_eq!(on.expect("once more").tries, 2);
    let now = store.task("home", &task).await?.unwrap().sending.unwrap();
    let wish = now
        .allowed
        .unwrap()
        .wish
        .expect("the page can still stop it");
    office.declines(&task, &wish).await?;
    let push = store.may_push("home", (&id, 2)).await?;
    assert_eq!(push, Err(Stops::Declined));
    let earlier = store.may_push("home", (&id, 1)).await?;
    assert_eq!(earlier, Err(Stops::Changed));
    let ask = store.may_ask("home", (&id, 2)).await?;
    assert_eq!(ask, Err(Stops::Declined));
    Ok(())
}

#[tokio::test]
async fn a_dropped_task_and_work_that_the_lead_accepted_stay_with_the_owner() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    let by_lead = "UPDATE result_decisions SET role='lead', permission='setting', setting=1,
        generation=1 WHERE result=?";
    let by_lead = sqlx::query(by_lead).bind(&of.result);
    by_lead.execute(&desk.raw).await?;
    let new = sending(&of.result);
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    assert_eq!(sent.await?, None);

    let task = office.accepted("B").await?;
    assert!(office.due(&task).await?.is_some());
    desk.drop(&task).await?;
    assert_eq!(office.due(&task).await?, None);
    Ok(())
}

/// The owner puts accepted work aside and takes it up, or opens its complete initiative again.
async fn rests_after(opened_again: bool) -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    if opened_again {
        // To complete it would drop work that is not merged yet.
        desk.merged(&task, true).await?;
        let (it, version) = desk.completes(&task).await?;
        done(store.open_initiative(tap(), &it, version).await?);
    } else {
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
    }
    let because = match opened_again {
        true => CameBack::OpenedAgain,
        false => CameBack::TakenUp,
    };
    office.is_too_late(&of).await?;
    // It can only ask.
    let rests = office.due(&task).await?.expect("a question");
    assert_eq!(rests.came_back, Some(because));
    let new = sending(&rests.result);
    let sent = store
        .send_by_rule("home", &rests, &new, (None, HOW), 5)
        .await?;
    assert_eq!(sent, None, "nobody tapped");
    let at = RestsAt::Task(&task);
    let rest = store.resting_rules("home", at).await?.remove(0);
    assert_eq!((rest.because, &rest.then[..]), (because, &[][..]));
    // Nobody asked yet, so no list names it. The tap for such a list is no yes to it.
    let before = as_shown(rest);
    done(
        store
            .let_rules_act(tap(), at, std::slice::from_ref(&before))
            .await?,
    );
    assert_eq!(store.resting_rules("home", at).await?, []);
    assert_eq!(office.due(&task).await?.as_ref(), Some(&rests));
    assert!(!store.asks_before_opening("home", &task).await?);

    let asks = (HOW, because.says());
    assert!(store.wait_for_owner("home", &rests, None, asks, 5).await?);
    let wish = office.wish(&task).await?.expect("a question");
    assert_eq!((&wish.state, &*wish.problem), (&WishState::Asks, asks.1));
    assert_eq!(office.due(&task).await?, None, "asked once");
    let rest = store.resting_rules("home", at).await?.remove(0);
    assert_eq!(
        rest.then,
        [(wish.id.clone(), Would::Open { still_asks: false })]
    );
    assert!(store.asks_before_opening("home", &task).await?);
    // Their page showed something else.
    let said = store.let_rules_act(tap(), at, &[before]).await?;
    assert_eq!(said, Tapped::Refused(Refusal::Outdated));

    desk.lets_rules_act(&task).await?;
    let now = office.due(&task).await?.expect("covered again");
    assert_eq!((now.came_back, &now.wish), (None, &None));
    let sent = store
        .send_by_rule("home", &now, &new, (None, HOW), 6)
        .await?;
    assert!(sent.is_some(), "it goes without another tap");
    Ok(())
}

/// Nobody asked for anything when the owner let their rules act, so what an agent asks for after that goes by the right. The
/// owner knew that an agent can.
#[tokio::test]
async fn what_an_agent_asks_for_after_the_tap_goes_by_the_right() -> Result<()> {
    let office = Office::open(Who::Lead).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    desk.lets_rules_act(&task).await?;
    assert_eq!(store.resting_rules("home", RestsAt::Task(&task)).await?, []);
    let wish = office.asks(&office.lead, &task, "It is done.").await?;
    let of = office.due(&task).await?.expect("covered");
    assert_eq!((of.wish, of.came_back), (Some(wish.id), None));
    Ok(())
}

/// The right asked and waits. Then the owner lets only the Lead ask for one, so no page says that it waits for them.
#[tokio::test]
async fn a_page_says_that_the_right_asks_only_while_it_does() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    desk.lets_rules_act_as_listed(&task).await?;
    let of = office.due(&task).await?.expect("a question");
    let asks = (HOW, CameBack::TakenUp.says());
    assert!(store.wait_for_owner("home", &of, None, asks, 5).await?);
    assert!(store.asks_before_opening("home", &task).await?);
    for who in [Who::Lead, Who::ByItself] {
        office.allow(who).await?;
        let asks = store.asks_before_opening("home", &task).await?;
        assert!(!asks, "a new right goes by itself: {who:?}");
    }
    Ok(())
}

/// Another run hands in the same files and the owner accepts them. The question from before was about the run before it,
/// so the right asks again, and until then no list says that something would be opened.
#[tokio::test]
async fn the_same_files_accepted_again_are_asked_about_again() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let asks = (HOW, CameBack::TakenUp.says());
    let first = office.due(&task).await?.expect("a question");
    assert!(store.wait_for_owner("home", &first, None, asks, 5).await?);
    desk.take_back(&task).await?;
    desk.accept_all(&task).await?;
    let at = RestsAt::Task(&task);
    let rest = store.resting_rules("home", at).await?.remove(0);
    assert_eq!(rest.then, []);
    desk.lets_rules_act_as_listed(&task).await?;
    let again = office.due(&task).await?.expect("a question");
    assert_eq!(again.came_back, Some(CameBack::TakenUp));
    assert!(store.wait_for_owner("home", &again, None, asks, 6).await?);
    assert_eq!(office.due(&task).await?, None, "asked once");
    let wish = office.wish(&task).await?.expect("a question");
    let rest = store.resting_rules("home", at).await?.remove(0);
    assert_eq!(rest.then, [(wish.id, Would::Open { still_asks: false })]);
    desk.lets_rules_act(&task).await?;
    let now = office.due(&task).await?.expect("covered again");
    assert_eq!(now.came_back, None);
    Ok(())
}

/// An agent asked for it, and then the right asked itself, because it is opened another way since. The list names that, so the
/// tap is the yes to this work, and nothing from before holds it back.
#[tokio::test]
async fn the_yes_to_what_the_right_asked_is_enough_after_an_agent_asked() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let earlier = office.asks(&office.lead, &task, "It is done.").await?;
    let of = office.due(&task).await?.expect("a question");
    let asks = ("another way", CameBack::TakenUp.says());
    assert!(store.wait_for_owner("home", &of, None, asks, 5).await?);
    let wish = office.wish(&task).await?.expect("a question");
    assert_ne!(wish.id, earlier.id);
    let rest = store.resting_rules("home", RestsAt::Task(&task)).await?;
    assert_eq!(rest[0].then, [(wish.id, Would::Open { still_asks: false })]);
    desk.lets_rules_act_as_listed(&task).await?;
    let now = office.due(&task).await?.expect("covered again");
    assert_eq!((now.came_back, now.wish), (None, None));
    Ok(())
}

/// Orchard knows only later which artifact it opened. If that could be there when the owner let their rules act, no list
/// named what rules would do with it, so they ask first. What came after the tap goes by the rules.
#[tokio::test]
async fn what_is_linked_after_the_tap_asks_if_it_was_there_before() -> Result<()> {
    let half = |request| {
        let (why, seen) = ("It stopped.".into(), String::new());
        let branch = Some(true);
        (SendingState::Half { why, seen }, There { branch, request })
    };
    for (case, asks) in [
        ("opened before", true),
        ("opened before by the owner", true),
        ("past the last question at the tap", true),
        ("cut short, and maybe opened", true),
        ("cut short, and not opened", false),
        ("cut short by the owner, and maybe opened", true),
        ("cut short by the owner, and not opened", false),
        ("cut short by the owner, for one that was open", true),
        ("sent by the owner, and nobody asked for it so far", false),
        ("sent by the owner, and past the last question", true),
        (
            "past the last question, and cut short until another tap",
            false,
        ),
        ("began after the tap", false),
    ] {
        println!("{case}");
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = office.accepted("A").await?;
        let kind = outside::letters("files");
        let choice = Choice {
            who: Who::ByItself,
            conditions: vec![],
            input: BTreeMap::new(),
            every_hours: None,
            ready: None,
            again: None,
        };
        let rule = NewRule {
            kind: KIND,
            action: "send",
            place: RulePlace::Project,
            choice: Some(&choice),
            says: "Send it.",
            digest: &kind.digest,
            was: 0,
        };
        done(store.set_rule(tap(), &desk.project, rule, 1).await?);
        let sends = async || {
            let of = office.due(&task).await?.expect("covered");
            let new = sending(&of.result);
            let sent = store
                .send_by_rule("home", &of, &new, (None, HOW), 2)
                .await?;
            let sent = sent.expect("it goes");
            Ok::<_, sqlx::Error>((sent.id, sent.tries))
        };
        let opened = async |(id, tries): &(String, i64)| {
            let state = SendingState::Opened {
                number: 7,
                as_sent: true,
                draft: false,
                stood: Stood::Open,
                merged_as: None,
                by_us: true,
            };
            let there = There {
                branch: Some(true),
                request: Some(true),
            };
            store.sent("home", (id, *tries), &state, there).await
        };
        let before = match case.contains("after") {
            true => None,
            false => Some(sends().await?),
        };
        if let Some(sent) = &before {
            let this = (&*sent.0, sent.1);
            if case.contains("by the owner") {
                let own = "UPDATE sendings SET allowed_by=NULL";
                sqlx::query(own).execute(&desk.raw).await?;
            }
            match case {
                _ if case.contains("before") => opened(sent).await?,
                _ if case.contains("last question") => {
                    assert_eq!(store.may_ask("home", this).await?, Ok(()));
                }
                _ if case.contains("nobody asked") => {}
                _ => {
                    let (state, there) = half((!case.contains("maybe")).then_some(false));
                    store.sent("home", this, &state, there).await?;
                }
            }
            if case.contains("was open") {
                let onto = "UPDATE sendings SET onto=7";
                sqlx::query(onto).execute(&desk.raw).await?;
            }
        }
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let at = RestsAt::Task(&task);
        let sent = match before {
            None => {
                desk.lets_rules_act(&task).await?;
                sends().await?
            }
            Some(sent) => {
                let rest = store.resting_rules("home", at).await?.remove(0);
                let goes_on = case.contains("cut short,");
                let goes_on = goes_on.then(|| (sent.0.clone(), Would::GoOn));
                assert_eq!(rest.then, Vec::from_iter(goes_on));
                desk.lets_rules_act_as_listed(&task).await?;
                if case.contains("another tap") {
                    let (state, there) = half(Some(false));
                    store.sent("home", (&sent.0, sent.1), &state, there).await?;
                    let rest = store.resting_rules("home", at).await?.remove(0);
                    assert_eq!(rest.then, [(sent.0.clone(), Would::GoOn)]);
                    desk.lets_rules_act_as_listed(&task).await?;
                }
                sent
            }
        };
        if case.contains("cut short,") || case.contains("another tap") {
            let on = store.send_on_by_rule("home", &task, (&sent.0, sent.1));
            assert!(on.await?.is_some(), "the owner saw that it goes on");
        }
        if !case.contains("before") {
            let tries: i64 = sqlx::query_scalar("SELECT tries FROM sendings")
                .fetch_one(&desk.raw)
                .await?;
            opened(&(sent.0.clone(), tries)).await?;
        }
        let found = FoundSending {
            kind: KIND,
            theirs: "seven",
            place: None,
            title: "Alarms",
            link: None,
        };
        let linked = store.link_sending("home", &sent.0, found, 4).await?;
        assert_eq!(linked, LinkedSending::Linked);
        let id = store.artifacts("home").await?.remove(0).id;
        let because = async || {
            let here = store.rules_here("home", &id, &kind, 5).await?;
            Ok::<_, sqlx::Error>(here[0].came_back)
        };
        let letter = |draft| outside::Letter {
            draft,
            ..Default::default()
        };
        let asked = asks.then_some(CameBack::TakenUp);
        assert_eq!(because().await?, asked);
        outside::see(store, "home", &id, 5, &letter(1)).await?;
        assert_eq!(because().await?, asked, "nobody knows how it was");
        outside::see(store, "home", &id, 6, &letter(2)).await?;
        assert_eq!(because().await?, None, "it is another one than then");
    }
    Ok(())
}

/// The three ways in which the kind that opens a pull request is decided anew, in their order.
const DECIDED_ANEW: [&str; 3] = [
    "INSERT INTO kind_overrides(space,kind,number,text,files,set_by,set_at)
        VALUES ('home',?,1,'{}','files','owner',1)",
    "UPDATE kind_overrides SET ended_at=2, ended_by='owner' WHERE kind=?",
    "UPDATE kind_yes SET ended_at=2, ended_by='owner' WHERE kind=?",
];

/// An agent asked for it, so the owner has it already, and no tap for their rules sends it. That stays so if the kind
/// that opens it is decided anew.
#[tokio::test]
async fn what_an_agent_asked_for_waits_for_the_owner_after_their_rules_act_again() -> Result<()> {
    for who in [Who::ByItself, Who::Lead] {
        for decided_anew in 0..=DECIDED_ANEW.len() {
            println!("{who:?} {decided_anew}");
            let office = Office::open(who).await?;
            let (desk, store) = (&office.desk, &office.desk.store);
            let kind = (store.create_rule("home", &desk.project).await?.unwrap()).kind;
            let agreed = BTreeMap::new();
            done((store.agree_to_kind(tap(), &kind, "files", &agreed)).await?);
            if decided_anew == 2 {
                // This one ends what the first one began.
                sqlx::query(DECIDED_ANEW[0])
                    .bind(&kind)
                    .execute(&desk.raw)
                    .await?;
            }
            let task = office.accepted("A").await?;
            desk.drop(&task).await?;
            desk.take_up(&task).await?;
            let wish = office.asks(&office.lead, &task, "It is done.").await?;
            office.is_of_an_earlier_step(&task, &wish).await?;
            let asks = (HOW, CameBack::TakenUp.says());
            let of = office.due(&task).await?.expect("a question");
            let waits = store.wait_for_owner("home", &of, Some(&wish.id), asks, 5);
            assert!(waits.await?);
            if let Some(way) = decided_anew.checked_sub(1) {
                let way = sqlx::query(DECIDED_ANEW[way]).bind(&kind);
                assert_eq!(way.execute(&desk.raw).await?.rows_affected(), 1);
            }
            let at = RestsAt::Task(&task);
            let rest = store.resting_rules("home", at).await?.remove(0);
            let open = (wish.id.clone(), Would::Open { still_asks: true });
            assert_eq!(
                rest.then,
                Vec::from_iter((decided_anew == 0).then_some(open))
            );
            desk.lets_rules_act(&task).await?;
            assert_eq!(office.due(&task).await?, None, "nobody said yes to it");
            let there = office.wish(&task).await?.expect("it stays");
            assert_eq!((&there.id, there.state), (&wish.id, WishState::Asks));
            assert!(!there.problem.is_empty(), "the page says why");
            let again = office.asks(&office.lead, &task, "Really.").await?;
            assert!(!again.problem.is_empty());
            assert_eq!(office.due(&task).await?, None);
        }
    }
    Ok(())
}

/// The owner opened the last step again when they let their rules act, so nothing asked in that moment. The wish of the
/// earlier step still stands, and it waits for their yes once the work is accepted again.
#[tokio::test]
async fn what_an_agent_asked_for_waits_also_if_the_work_was_open_at_the_tap() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?;
    office.is_of_an_earlier_step(&task, &wish).await?;
    let asks = (HOW, CameBack::TakenUp.says());
    let of = office.due(&task).await?.expect("a question");
    let waits = store.wait_for_owner("home", &of, Some(&wish.id), asks, 5);
    assert!(waits.await?);
    desk.take_back(&task).await?;
    let rest = store.resting_rules("home", RestsAt::Task(&task)).await?;
    assert_eq!(rest[0].then, [], "nothing would be opened now");
    desk.lets_rules_act(&task).await?;
    desk.accept_all(&task).await?;
    assert_eq!(office.due(&task).await?, None, "nobody said yes to it");
    let there = office.wish(&task).await?.expect("it stays");
    assert_eq!((&there.id, there.state), (&wish.id, WishState::Asks));

    // It is out of date, so they take it off the page. Then it holds nothing back any more.
    done(store.put_wish_away(tap(), &task, &wish.id, None).await?);
    let of = office.due(&task).await?.expect("the right counts");
    assert_eq!((of.wish, of.came_back), (None, None));
    Ok(())
}

/// An agent asks while the work was never accepted so far, so nobody could ask the owner about it yet. They let their
/// rules act for something else there, and that is no yes to this.
#[tokio::test]
async fn what_an_agent_asked_for_before_the_work_was_accepted_waits_too() -> Result<()> {
    for who in [Who::ByItself, Who::Lead] {
        println!("{who:?}");
        let office = Office::open(who).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = desk.ready("A").await?;
        desk.accept(&task, 0).await?;
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let wish = office.asks(&office.lead, &task, "It is done.").await?;
        assert_eq!((wish.state, wish.is_left), (WishState::Waits, false));
        desk.lets_rules_act(&task).await?;
        let there = office.wish(&task).await?.expect("it stays");
        assert!(there.is_left, "the page says that it waits for their tap");
        // Other words are no other work.
        let wish = office.asks(&office.lead, &task, "Really.").await?;
        assert!(wish.is_left, "it says so still");
        desk.accept_all(&task).await?;
        let there = office.wish(&task).await?.expect("it stays");
        assert_eq!((&there.id, there.state), (&wish.id, WishState::Asks));
        assert!(!there.problem.is_empty(), "the page says why");
        assert_eq!(office.due(&task).await?, None, "nobody said yes to it");
        let asks = store.wishes_that_ask("home").await?;
        assert!(asks.iter().any(|(_, one)| one.id == wish.id));
        // They take the newer words off the page, and those from before hold nothing back in secret.
        done(store.put_wish_away(tap(), &task, &wish.id, None).await?);
        let of = office.due(&task).await?;
        assert_eq!(of.is_some(), who == Who::ByItself);
    }
    Ok(())
}

/// A worker asks before it handed anything in, and once more in other words after the tap.
#[tokio::test]
async fn what_a_worker_says_again_before_its_result_still_waits() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let desk = &office.desk;
    let task = desk.ready("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    office.asks(&worker, &task, "The team reads it.").await?;
    desk.lets_rules_act(&task).await?;
    let again = office.asks(&worker, &task, "Really.").await?;
    assert!(again.is_left && again.files.is_none(), "{again:?}");
    Ok(())
}

/// The Lead asks for the step before it in between, and that is about other work. The worker is still the same run.
#[tokio::test]
async fn what_waits_for_the_owner_does_so_whoever_asks_in_between() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let desk = &office.desk;
    let task = desk.ready("A").await?;
    desk.accept(&task, 0).await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let worker = done(desk.start(&task, 1).await?).worker;
    office.asks(&worker, &task, "The team reads it.").await?;
    desk.lets_rules_act(&task).await?;
    let between = office.asks(&office.lead, &task, "It is done.").await?;
    assert!(between.is_left, "the worker is still at what it asked for");
    let again = office.asks(&worker, &task, "Really.").await?;
    assert!(again.is_left, "{again:?}");
    Ok(())
}

/// When the owner lets their rules act, while an agent asked for something else after the worker did.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Taps {
    BeforeTheLeadAsks,
    BeforeTheHandIn,
    AfterTheHandIn,
    /// They dropped it in between and took it up once more.
    AfterTheNextTakeUp,
}

/// What they do with the question.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Then {
    Dismiss,
    Decline,
    /// Also the one of the Lead, before the worker hands in.
    DismissBoth,
}

/// Nobody knows yet what the worker will hand in when the Lead asks for the step before it. Its files say that they are about
/// the same work or not, and in both cases what was left with the owner is their question.
#[tokio::test]
async fn what_waits_for_the_owner_is_the_question_again_once_the_run_hands_in() -> Result<()> {
    for taps in [
        Taps::BeforeTheLeadAsks,
        Taps::BeforeTheHandIn,
        Taps::AfterTheHandIn,
        Taps::AfterTheNextTakeUp,
    ] {
        for is_same in [true, false] {
            for then in [Then::Dismiss, Then::Decline, Then::DismissBoth] {
                println!("{taps:?} {is_same} {then:?}");
                is_the_question_again(taps, is_same, then).await?;
            }
        }
    }
    Ok(())
}

async fn is_the_question_again(taps: Taps, is_same: bool, then: Then) -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    let last = desk.phases(&task).await?.len() - 1;
    for position in 0..last {
        desk.accept(&task, position).await?;
    }
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let handed = done(desk.start(&task, last).await?);
    let call = async || {
        let why = "The team reads it.";
        office.calls(&handed.worker, &task, why, "one").await
    };
    let first = call().await?;
    if taps == Taps::BeforeTheLeadAsks {
        desk.lets_rules_act(&task).await?;
    }
    let between = office.asks(&office.lead, &task, "It is done.").await?;
    if taps == Taps::BeforeTheHandIn {
        desk.lets_rules_act(&task).await?;
    }
    let again = call().await?;
    assert_eq!(
        (&again.id, again.state),
        (&first.id, WishState::Old(Old::Replaced)),
        "an answer that got lost changes nothing"
    );
    if then == Then::DismissBoth {
        done(store.put_wish_away(tap(), &task, &between.id, None).await?);
    }
    store.lease(&handed.worker, order().policy).await?;
    let files = if is_same { "base" } else { "other" };
    let result = desk.propose_files(&handed, files).await?;
    if taps == Taps::AfterTheNextTakeUp {
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
    }
    if matches!(taps, Taps::AfterTheHandIn | Taps::AfterTheNextTakeUp) {
        desk.lets_rules_act(&task).await?;
    }
    if then != Then::DismissBoth {
        let waits = office.wish(&task).await?.expect("the one of the Lead");
        assert!(waits.is_left, "nothing opens by itself with it");
    }
    done(desk.decide_files(tap(), &result, files).await?);
    assert_eq!(office.due(&task).await?, None, "nobody said yes to it");
    let there = office.wish(&task).await?.expect("a question");
    let of_lead = is_same && then != Then::DismissBoth;
    let why = if of_lead { &between.why } else { &first.why };
    assert_eq!((&there.why, there.state), (why, WishState::Asks));
    assert!(there.is_left && !there.problem.is_empty(), "{there:?}");
    let asks = store.wishes_that_ask("home").await?;
    assert!(asks.iter().any(|(_, one)| one.id == there.id));
    assert_eq!(office.due(&task).await?, None);
    let same = office.wish(&task).await?.expect("the same");
    assert_eq!(same.id, there.id, "it asks once");
    if then == Then::Decline {
        office.declines(&task, &there.id).await?;
        assert_eq!(office.due(&task).await?, None);
        let there = office.wish(&task).await?.expect("the no");
        assert_eq!(there.state, WishState::Declined, "no older one is back");
        return Ok(());
    }
    done(store.put_wish_away(tap(), &task, &there.id, None).await?);
    assert!(
        office.due(&task).await?.is_some(),
        "nothing holds in secret"
    );
    Ok(())
}

/// What the Lead asked for while the rules rested was the step before, and the last one changed the files. So nothing holds
/// back what is asked for about them, and the page says so.
#[tokio::test]
async fn what_is_left_says_nothing_about_other_files() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    let last = desk.phases(&task).await?.len() - 1;
    for position in 0..last {
        desk.accept(&task, position).await?;
    }
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    office.asks(&office.lead, &task, "It is done.").await?;
    desk.lets_rules_act(&task).await?;
    let handed = done(desk.start(&task, last).await?);
    store.lease(&handed.worker, order().policy).await?;
    let result = desk.propose_files(&handed, "other").await?;
    let before = office.wish(&task).await?.expect("the first one");
    assert_eq!((before.state, before.is_left), (WishState::Waits, false));
    let newer = office.asks(&office.lead, &task, "Really.").await?;
    assert_eq!((newer.state, newer.is_left), (WishState::Waits, false));
    done(desk.decide_files(tap(), &result, "other").await?);
    let of = office.due(&task).await?.expect("the right counts");
    assert_eq!(of.wish, Some(newer.id));
    Ok(())
}

/// A new right opens nothing for old work, so nothing holds it back there and nobody has to answer an old question.
#[tokio::test]
async fn a_new_right_brings_back_no_question_about_old_work() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    let last = desk.phases(&task).await?.len() - 1;
    for position in 0..last {
        desk.accept(&task, position).await?;
    }
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let handed = done(desk.start(&task, last).await?);
    office
        .asks(&handed.worker, &task, "The team reads it.")
        .await?;
    desk.lets_rules_act(&task).await?;
    let newer = office.asks(&office.lead, &task, "It is done.").await?;
    store.lease(&handed.worker, order().policy).await?;
    let result = desk.propose_files(&handed, "other").await?;
    done(desk.decide_files(tap(), &result, "other").await?);
    office.allow(Who::ByItself).await?;
    assert_eq!(office.due(&task).await?, None);
    assert_eq!(office.wish(&task).await?.expect("asked").id, newer.id);
    Ok(())
}

/// Something else holds back these files, and what is left with the owner is about others. So there is nothing to ask again,
/// in whatever round.
#[tokio::test]
async fn nobody_asks_again_for_what_another_reason_holds_back() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    let last = desk.phases(&task).await?.len() - 1;
    for position in 0..last {
        desk.accept(&task, position).await?;
    }
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    office.asks(&office.lead, &task, "It is done.").await?;
    desk.lets_rules_act(&task).await?;
    let hands_in = async || {
        let handed = done(desk.start(&task, last).await?);
        store.lease(&handed.worker, order().policy).await?;
        let result = desk.propose_files(&handed, "other").await?;
        done(desk.decide_files(tap(), &result, "other").await?);
        Ok::<_, sqlx::Error>(())
    };
    hands_in().await?;
    let of = office.due(&task).await?.expect("the right counts");
    let why = (HOW, "No check ran on it.");
    assert!(
        store
            .wait_for_owner("home", &of, of.wish.as_deref(), why, 5)
            .await?
    );
    // Also as if somebody asked for another step since.
    for state in ["replaced", "open"] {
        let sql = "UPDATE create_wishes SET state=?1, ended_by=iif(?1='open',NULL,'lead'),
            ended_at=iif(?1='open',NULL,1) WHERE problem='No check ran on it.'";
        let set = sqlx::query(sql).bind(state).execute(&desk.raw).await?;
        assert_eq!(set.rows_affected(), 1);
        assert!(!store.ask_what_is_left("home").await?, "{state}");
    }
    desk.take_back(&task).await?;
    hands_in().await?;
    let before = office.wish(&task).await?;
    assert!(!store.ask_what_is_left("home").await?);
    assert_eq!(office.due(&task).await?, None);
    assert_eq!(office.wish(&task).await?, before);
    Ok(())
}

/// The worker asked while the rules rested and stopped before it handed anything in. No other run hands in for it, so the
/// page promises no tap for what the Lead asks for.
#[tokio::test]
async fn a_run_that_ended_without_a_result_leaves_nothing() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let desk = &office.desk;
    let task = desk.ready("A").await?;
    desk.accept(&task, 0).await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let worker = done(desk.start(&task, 1).await?).worker;
    office.asks(&worker, &task, "The team reads it.").await?;
    desk.lets_rules_act(&task).await?;
    let wish = office.asks(&office.lead, &task, "It is done.").await?;
    assert!(wish.is_left, "it is still at work");
    desk.asks(&worker).await?;
    let wish = office.wish(&task).await?.expect("the same");
    assert_eq!((wish.state, wish.is_left), (WishState::Waits, false));
    Ok(())
}

/// They said no to it, and then that their right counts again for what comes. So what the worker hands in is opened.
#[tokio::test]
async fn a_no_that_is_taken_back_leaves_no_question() -> Result<()> {
    for rests_at_the_no in [false, true] {
        println!("{rests_at_the_no}");
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = desk.ready("A").await?;
        let last = desk.phases(&task).await?.len() - 1;
        for position in 0..last {
            desk.accept(&task, position).await?;
        }
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let handed = done(desk.start(&task, last).await?);
        office
            .asks(&handed.worker, &task, "The team reads it.")
            .await?;
        if !rests_at_the_no {
            desk.lets_rules_act(&task).await?;
        }
        let wish = office.asks(&handed.worker, &task, "Really.").await?;
        office.declines(&task, &wish.id).await?;
        let number = office.number().await?;
        done(
            store
                .let_rule_count(tap(), &task, (&wish.id, number))
                .await?,
        );
        if rests_at_the_no {
            desk.lets_rules_act(&task).await?;
        }
        desk.finish(&handed).await?;
        assert!(office.due(&task).await?.is_some(), "the right counts");
    }
    Ok(())
}

/// The no was to an earlier run, and another worker asked since. That one has no answer, whatever the Lead asked for after it.
#[tokio::test]
async fn an_old_no_that_is_taken_back_is_no_answer_to_a_newer_run() -> Result<()> {
    for after_the_tap in [false, true] {
        println!("{after_the_tap}");
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = desk.ready("A").await?;
        let last = desk.phases(&task).await?.len() - 1;
        for position in 0..last {
            desk.accept(&task, position).await?;
        }
        let asks_and_hands_in = async |why: &str, is_new: bool| {
            let handed = done(desk.start(&task, last).await?);
            store.lease(&handed.worker, order().policy).await?;
            let wish = office.asks(&handed.worker, &task, why).await?;
            if is_new {
                office.asks(&office.lead, &task, "It is done.").await?;
            } else {
                office.declines(&task, &wish.id).await?;
            }
            Ok::<_, sqlx::Error>((wish, desk.propose_files(&handed, "other").await?))
        };
        let (no, result) = asks_and_hands_in("The team reads it.", false).await?;
        done(desk.decide_files(tap(), &result, "other").await?);
        desk.take_back(&task).await?;
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let (newer, result) = asks_and_hands_in("The team waits.", true).await?;
        let number = office.number().await?;
        if after_the_tap {
            desk.lets_rules_act(&task).await?;
        }
        done(store.let_rule_count(tap(), &task, (&no.id, number)).await?);
        if !after_the_tap {
            desk.lets_rules_act(&task).await?;
        }
        done(desk.decide_files(tap(), &result, "other").await?);
        assert_eq!(office.due(&task).await?, None, "nobody said yes to it");
        let there = office.wish(&task).await?.expect("a question");
        assert_eq!((there.why, there.state), (newer.why, WishState::Asks));
    }
    Ok(())
}

/// The owner took the step back whose agent asked, so its next run has nothing to do with that question.
#[tokio::test]
async fn what_an_earlier_run_left_is_no_question_again() -> Result<()> {
    for files in ["base", "other"] {
        println!("{files}");
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = desk.ready("A").await?;
        let last = desk.phases(&task).await?.len() - 1;
        for position in 0..last {
            desk.accept(&task, position).await?;
        }
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let hands_in = async |asks: bool| {
            let handed = done(desk.start(&task, last).await?);
            store.lease(&handed.worker, order().policy).await?;
            if asks {
                let why = "The team reads it.";
                office.asks(&handed.worker, &task, why).await?;
                desk.lets_rules_act(&task).await?;
            }
            let result = desk.propose_files(&handed, files).await?;
            done(desk.decide_files(tap(), &result, files).await?);
            Ok::<_, sqlx::Error>(())
        };
        hands_in(true).await?;
        desk.take_back(&task).await?;
        let newer = office.asks(&office.lead, &task, "It is done.").await?;
        assert!(!newer.is_left, "it is about the step before");
        hands_in(false).await?;
        assert_eq!(office.wish(&task).await?.expect("asked").id, newer.id);
        assert!(office.due(&task).await?.is_some(), "the right counts");
    }
    Ok(())
}

/// The owner opened it themselves, so no right opens another one and nothing waits for them.
#[tokio::test]
async fn what_the_owner_sent_is_no_question_again() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let before = office.asks(&office.lead, &task, "It is done.").await?;
    office.is_of_an_earlier_step(&task, &before).await?;
    let wish = office.asks(&office.lead, &task, "Really.").await?;
    assert_ne!(wish.id, before.id);
    desk.lets_rules_act(&task).await?;
    let result = desk.result(&task).await?.expect("accepted");
    let new = sending(&result);
    done(
        store
            .send(tap(), &task, &new, (None, Some(&wish.id)))
            .await?,
    );
    desk.take_back(&task).await?;
    desk.accept_all(&task).await?;
    assert_eq!(office.due(&task).await?, None);
    let there = office.wish(&task).await?.expect("sent");
    assert_eq!((there.id, there.state), (wish.id, WishState::Sent));
    Ok(())
}

/// That is only for what an agent asked while the rules rested. What came before or after goes by the rules.
#[tokio::test]
async fn what_was_asked_at_another_time_is_no_question_again() -> Result<()> {
    for after_tap in [false, true] {
        println!("{after_tap}");
        let office = Office::open(Who::ByItself).await?;
        let desk = &office.desk;
        let task = desk.ready("A").await?;
        let last = desk.phases(&task).await?.len() - 1;
        for position in 0..last {
            desk.accept(&task, position).await?;
        }
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        if after_tap {
            desk.lets_rules_act(&task).await?;
        }
        let handed = done(desk.start(&task, last).await?);
        office
            .asks(&handed.worker, &task, "The team reads it.")
            .await?;
        let between = office.asks(&office.lead, &task, "It is done.").await?;
        if !after_tap {
            // The task came back only after both.
            sqlx::query("UPDATE resting_rules SET (at,began)=(SELECT max(turn)+1, max(turn)+1 FROM create_wishes)")
                .execute(&desk.raw)
                .await?;
            office.end_wish(&between).await?;
            desk.lets_rules_act(&task).await?;
        }
        desk.finish(&handed).await?;
        assert!(office.due(&task).await?.is_some(), "the right counts");
    }
    Ok(())
}

/// What was left with the owner was the wish of that run. Another one hands in the same files, and the right counts for
/// them as for any others, whatever was decided in between.
#[tokio::test]
async fn what_was_left_with_the_owner_holds_back_no_later_run() -> Result<()> {
    for decided_anew in 0..=DECIDED_ANEW.len() {
        println!("{decided_anew}");
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let kind = (store.create_rule("home", &desk.project).await?.unwrap()).kind;
        done((store.agree_to_kind(tap(), &kind, "files", &BTreeMap::new())).await?);
        if decided_anew == 2 {
            // This one ends what the first one began.
            let first = sqlx::query(DECIDED_ANEW[0]).bind(&kind);
            first.execute(&desk.raw).await?;
        }
        let task = office.accepted("A").await?;
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let wish = office.asks(&office.lead, &task, "It is done.").await?;
        let asks = (HOW, CameBack::TakenUp.says());
        let of = office.due(&task).await?.expect("a question");
        let waits = store.wait_for_owner("home", &of, Some(&wish.id), asks, 5);
        assert!(waits.await?);
        if decided_anew == 0 {
            desk.lets_rules_act(&task).await?;
        }
        desk.take_back(&task).await?;
        desk.accept_all(&task).await?;
        if let Some(way) = decided_anew.checked_sub(1) {
            let way = sqlx::query(DECIDED_ANEW[way]).bind(&kind);
            assert_eq!(way.execute(&desk.raw).await?.rows_affected(), 1);
        }
        let of = office.due(&task).await?.expect("the right counts for it");
        let rests = (decided_anew > 0).then_some(CameBack::TakenUp);
        assert_eq!((&of.wish, of.came_back), (&None, rests));
        if decided_anew == 0 {
            let again = office.asks(&office.lead, &task, "Really.").await?;
            assert!(!again.is_left, "it is the wish of that run");
        }
    }
    Ok(())
}

/// With the right goes what it asked. What an agent asked for stays, and only for its own reason.
#[tokio::test]
async fn the_question_goes_with_the_right() -> Result<()> {
    for because in [CameBack::TakenUp, CameBack::OpenedAgain] {
        let office = Office::open(Who::ByItself).await?;
        let (desk, store) = (&office.desk, &office.desk.store);
        let task = office.accepted("A").await?;
        desk.drop(&task).await?;
        desk.take_up(&task).await?;
        let rests = office.due(&task).await?.expect("a question");
        let asks = (HOW, because.says());
        assert!(store.wait_for_owner("home", &rests, None, asks, 5).await?);
        office.allow(Who::ByItself).await?;
        let wish = office.wish(&task).await?.expect("there was one");
        assert_eq!(
            (&wish.state, &*wish.problem),
            (&WishState::Old(Old::Replaced), "")
        );
        let rest = store.resting_rules("home", RestsAt::Task(&task)).await?;
        assert_eq!(rest[0].then, [], "a new right opens nothing for old work");
    }
    Ok(())
}

/// Nobody opens anything there in the old way after the owner decided anew about the kind that does it.
#[tokio::test]
async fn the_question_goes_when_the_kind_that_opens_is_decided_anew() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let kind = (store.create_rule("home", &desk.project).await?.unwrap()).kind;
    let agreed = BTreeMap::new();
    done((store.agree_to_kind(tap(), &kind, "files", &agreed)).await?);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    for way in DECIDED_ANEW {
        let rests = office.due(&task).await?.expect("a question");
        let asks = (HOW, CameBack::TakenUp.says());
        assert!(store.wait_for_owner("home", &rests, None, asks, 5).await?);
        sqlx::query(way).bind(&kind).execute(&desk.raw).await?;
        let rest = store.resting_rules("home", RestsAt::Task(&task)).await?;
        assert_eq!(rest[0].then, [], "{way}");
        assert!(office.due(&task).await?.is_some(), "it asks anew: {way}");
    }
    Ok(())
}

/// The owner opens it themselves, whatever rests, and that is no yes to their rules.
#[tokio::test]
async fn the_owner_sends_what_came_back_without_letting_their_rules_act() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    let rests = office.due(&task).await?.expect("a question");
    let asks = (HOW, CameBack::TakenUp.says());
    assert!(store.wait_for_owner("home", &rests, None, asks, 5).await?);
    let wish = office.wish(&task).await?.expect("a question").id;
    let new = sending(&rests.result);
    done(store.send(tap(), &task, &new, (None, Some(&wish))).await?);
    let rest = store.resting_rules("home", RestsAt::Task(&task)).await?;
    assert_eq!((rest.len(), rest[0].then.len()), (1, 0));
    Ok(())
}

/// What spoke against it before stays with the owner, also once their rules act again.
#[tokio::test]
async fn letting_rules_act_is_no_yes_to_what_was_asked_for_another_reason() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.accepted("A").await?;
    let of = office.due(&task).await?.expect("covered");
    let asks = (HOW, "A check did not pass.");
    assert!(store.wait_for_owner("home", &of, None, asks, 5).await?);
    desk.drop(&task).await?;
    desk.take_up(&task).await?;
    desk.lets_rules_act(&task).await?;
    assert_eq!(office.due(&task).await?, None);
    let wish = office.wish(&task).await?.expect("still asked");
    assert_eq!(wish.problem, "A check did not pass.");
    Ok(())
}

#[tokio::test]
async fn a_right_rests_for_a_task_that_is_taken_up_again() -> Result<()> {
    rests_after(false).await
}

#[tokio::test]
async fn a_right_rests_for_the_tasks_of_an_initiative_that_is_opened_again() -> Result<()> {
    rests_after(true).await
}

/// A kind can call an action of its own as the right to open something is called here.
#[tokio::test]
async fn an_action_with_the_same_name_keeps_its_own_rules() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (project, store) = (&office.desk.project, &office.desk.store);
    let choice = Choice {
        who: Who::ByItself,
        conditions: vec![],
        input: Default::default(),
        every_hours: None,
        ready: None,
        again: None,
    };
    let rule = |was, digest| NewRule {
        kind: "tide/ticket",
        action: "create",
        place: RulePlace::Project,
        choice: Some(&choice),
        says: "It makes a ticket.",
        digest,
        was,
    };
    let numbers = async || -> Result<Vec<i64>> {
        let there = store.rules("home", project).await?;
        Ok(there.iter().map(|one| one.number).collect())
    };
    done(store.set_rule(tap(), project, rule(0, "a"), 5).await?);
    assert_eq!((office.number().await?, numbers().await?), (1, vec![2]));
    // Each of them changes and ends alone.
    done(store.set_rule(tap(), project, rule(2, "b"), 5).await?);
    assert_eq!((office.number().await?, numbers().await?), (1, vec![3]));
    office.allow(Who::Worker).await?;
    assert_eq!((office.number().await?, numbers().await?), (4, vec![3]));
    office.allow(Who::Owner).await?;
    assert_eq!((office.number().await?, numbers().await?), (0, vec![3]));
    office.allow(Who::ByItself).await?;
    // The kind whose right this is can have such an action after an update.
    let of_its_kind = NewRule {
        kind: KIND,
        ..rule(0, "a")
    };
    done(store.set_rule(tap(), project, of_its_kind, 5).await?);
    let none = NewRule {
        choice: None,
        ..rule(3, "b")
    };
    done(store.set_rule(tap(), project, none, 5).await?);
    assert_eq!((office.number().await?, numbers().await?), (5, vec![6]));
    Ok(())
}

/// The right names a kind whose newer version has such an action. It is no yes to that one.
#[tokio::test]
async fn the_right_does_nothing_with_what_is_there_already() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = desk.ready("A").await?;
    let phase = desk.phases(&task).await?.remove(0).0;
    let letter = outside::Letter::default();
    let id = (outside::followed(store, "home", &phase, &letter).await?).artifact;
    let mut kind = outside::letters("files");
    let create = outside::as_the_kind_has_it("create", "files");
    kind.acts.insert("create".into(), create);
    assert!(!store.acts_by_itself("home").await?);
    let here = store.rules_here("home", &id, &kind, 1).await?;
    assert!(here.is_empty(), "{here:?}");

    let there = store.artifact("home", &id).await?.unwrap().artifact;
    let none = Values::new();
    let words = ActionWords {
        title: "Create".into(),
        changes: String::new(),
        protects: String::new(),
        risk: None,
        acts_as: None,
        seen_by_others: false,
        can_be_undone: false,
    };
    let new = NewAction {
        artifact: &id,
        action: "create",
        runs: "create",
        given: &none,
        input: &none,
        version: "draft-0",
        reading: there.reading,
        shown: "files",
        kind: &kind,
        words: &words,
        operation: "one",
        proposal: None,
        again_of: None,
        retry_of: None,
    };
    done(store.begin_action(tap(), new, 1).await?);
    let grounds: i64 = sqlx::query_scalar("SELECT count(*) FROM rule_grounds")
        .fetch_one(&desk.raw)
        .await?;
    assert_eq!(grounds, 0, "no rule could have done that");

    desk.accept_all(&task).await?;
    desk.merged(&task, true).await?;
    let far = 24 * 60 * 60 * 1000;
    assert_eq!(store.to_look("home", far).await?, []);
    Ok(())
}

#[tokio::test]
async fn disconnect_ends_the_right_and_reconnect_retires_one_left_by_an_older_host() -> Result<()> {
    for legacy in [false, true] {
        let office = Office::open(Who::ByItself).await?;
        let (store, project) = (&office.desk.store, &office.desk.project);
        let at = store.projects("home").await?.remove(0).upstream.unwrap();
        let task = office.accepted("Before").await?;
        let chosen = office.due(&task).await?.unwrap();
        let disconnect = tap();
        if legacy {
            sqlx::query("DELETE FROM upstreams WHERE space='home' AND project=?")
                .bind(project)
                .execute(&office.desk.raw)
                .await?;
        } else {
            let stale = store.set_upstream(tap(), project, None, None).await?;
            assert_eq!(stale, Tapped::Refused(Refusal::Outdated));
            assert_eq!(office.number().await?, chosen.rule);
            done(
                store
                    .set_upstream(disconnect, project, None, Some(&at))
                    .await?,
            );
            assert_eq!(office.number().await?, 0);
        }
        done(store.set_upstream(tap(), project, Some(&at), None).await?);
        assert_eq!(office.number().await?, 0);
        office.is_too_late(&chosen).await?;
        office.allow(Who::ByItself).await?;
        if !legacy {
            let again = store
                .set_upstream(disconnect, project, None, Some(&at))
                .await?;
            assert!(matches!(again, Tapped::Repeat(_)));
        }
        assert!(office.number().await? > chosen.rule);
        assert_eq!(office.due(&task).await?, None);
    }
    Ok(())
}

#[tokio::test]
async fn reconnecting_cannot_resume_a_sending_under_the_old_rule() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (store, project) = (&office.desk.store, &office.desk.project);
    let at = store.projects("home").await?.remove(0).upstream.unwrap();
    let task = office.accepted("On the way").await?;
    let of = office.due(&task).await?.unwrap();
    let new = sending(&of.result);
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let id = sent.await?.unwrap().id;
    done(store.set_upstream(tap(), project, None, Some(&at)).await?);
    done(store.set_upstream(tap(), project, Some(&at), None).await?);
    assert_eq!(
        store.may_push("home", (&id, 1)).await?,
        Err(Stops::RuleEnded)
    );
    assert_eq!(
        store.may_ask("home", (&id, 1)).await?,
        Err(Stops::RuleEnded)
    );
    Ok(())
}

#[tokio::test]
async fn a_choice_prepared_while_connected_cannot_be_saved_after_disconnect() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (store, project) = (&office.desk.store, &office.desk.project);
    let at = store.projects("home").await?.remove(0).upstream.unwrap();
    let right = Right {
        who: Who::ByItself,
        draft: true,
        words: false,
        bound: Bound::default(),
    };
    let new = Some((&right, "Without me.", KIND, "digest"));
    done(store.set_upstream(tap(), project, None, Some(&at)).await?);
    let late = store.set_create_rule(tap(), project, new, 0, 1).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    assert_eq!(office.number().await?, 0);
    Ok(())
}

#[tokio::test]
async fn a_later_request_cannot_publish_an_only_accept_result() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let desk = &office.desk;
    let task = desk.ready("Reserve publication").await?;
    let last = PHASES.len() - 1;
    for position in 0..last {
        desk.accept(&task, position).await?;
    }
    let handed = done(desk.start(&task, last).await?);
    desk.store.lease(&handed.worker, order().policy).await?;
    let result = desk.propose(&handed).await?;
    let request = office.asks(&office.lead, &task, "Open it.").await?;
    office.declines(&task, &request.id).await?;
    let only = orchard_store::Decide {
        result: &result,
        commit: "base",
        publication: 1,
        checks: &[],
        verdict: orchard_store::Verdict::OnlyAccept {
            despite_checks: false,
        },
        note: "",
    };
    done(desk.store.decide(tap(), only).await?);
    let rule = office.number().await?;
    done(
        desk.store
            .let_rule_count(tap(), &task, (&request.id, rule))
            .await?,
    );
    assert_eq!(office.due(&task).await?, None);
    office.allow(Who::ByItself).await?;
    let wish = office.asks(&office.lead, &task, "Please publish.").await?;
    assert_eq!(wish.state, WishState::Asks);
    assert_eq!(office.due(&task).await?, None);
    desk.take_back(&task).await?;
    let replacement = desk.accept_all(&task).await?;
    assert_ne!(result, replacement);
    assert_eq!(office.due(&task).await?.unwrap().result, replacement);
    Ok(())
}

#[tokio::test]
async fn old_acceptances_keep_their_publication_setting() -> Result<()> {
    let mut office = Office::open(Who::ByItself).await?;
    let task = office.accepted("Before the upgrade").await?;
    let before = office.due(&task).await?.unwrap();
    sqlx::raw_sql("ALTER TABLE result_decisions DROP COLUMN only_accept; PRAGMA user_version=74;")
        .execute(&office.desk.raw)
        .await?;
    office.desk.restart().await?;
    assert_eq!(office.due(&task).await?, Some(before));
    Ok(())
}
