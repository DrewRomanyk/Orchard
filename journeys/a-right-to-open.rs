//! Somebody asks for a pull request while the owner decides something else. Whatever came last counts, and
//! a word of the Host that comes late changes nothing. Each case runs over real connections to one SQLite
//! file. The Host, the repository and workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)]
mod outside;

use desk::*;
use orchard_core::{
    artifact::{Choice, Values, Who},
    may_create::{Bound, Right},
};
use orchard_store::{
    About, ActionWords, Approve, Decide, DraftRight, FoundSending, LeadStarted, LinkIds, LinkView,
    LinkedSending, NewAction, NewRule, NewSending, NewWish, Old, Refusal, RulePlace, Running,
    SendingState, Stood, Stops, Store, Tapped, There, ToCreate, Undoes, UpstreamView, Verdict,
    WishState, WishView, Wished, Worker,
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
        let due = self.desk.store.to_create("home").await?;
        Ok(due.into_iter().find(|one| one.task == task))
    }

    async fn wish(&self, task: &str) -> Result<Option<WishView>> {
        self.desk.store.wish("home", task).await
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

/// With the approval of a design, for its own task alone.
const DRAFTS: &str = "It opens a draft.";
const ADDRESS: &str = "https://github.com/tide/timer/pull/7";

fn right(bound: &Bound) -> DraftRight<'_> {
    DraftRight {
        bound,
        kind: KIND,
        digest: "digest",
        says: DRAFTS,
    }
}

impl Office {
    /// A task whose first phase changes files and whose others only read, approved with that right.
    async fn drafts(&self, title: &str) -> Result<String> {
        let task = self.desk.task(title).await?;
        let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
        reads.bind(&task).execute(&self.desk.raw).await?;
        self.desk
            .approve_with(&task, Some(right(&Bound::default())))
            .await?;
        Ok(task)
    }

    /// These phases are accepted too, with these files. Gives the last result.
    async fn accepts_the_rest(&self, task: &str, all: &[usize], files: &str) -> Result<String> {
        let (desk, store) = (&self.desk, &self.desk.store);
        let mut last = None;
        for position in all {
            let handed = done(desk.start_on(task, *position, files).await?);
            store.lease(&handed.worker, order().policy).await?;
            let result = desk.propose_with(&handed, files).await?;
            done(desk.decide(store, tap(), &result).await?);
            last = Some(result);
        }
        Ok(last.unwrap())
    }

    /// The first phase is done again, after the owner went on without the others.
    async fn takes_back(&self, task: &str, result: &str) -> Result<()> {
        let store = &self.desk.store;
        let left_out = store.task("home", task).await?.unwrap().left_out;
        let undoes = Undoes {
            publication: 1,
            left_out: left_out.as_ref().map(|one| &*one.id),
            ..Undoes::default()
        };
        done(store.reopen(tap(), result, undoes, "Again").await?);
        Ok(())
    }

    async fn leaves_out_the_rest(&self, task: &str) -> Result<()> {
        let store = &self.desk.store;
        let rest = store.task("home", task).await?.unwrap().rest;
        done(store.leave_out(tap(), task, &rest.unwrap()).await?);
        Ok(())
    }

    /// The result that what was sent for this task counts as.
    async fn stands_for(&self, task: &str) -> Result<String> {
        let one = self.desk.store.task("home", task).await?.unwrap().sending;
        Ok(one.unwrap().what.result)
    }

    /// The draft of this task becomes its artifact.
    async fn is_linked(&self, id: &str) -> Result<()> {
        let found = FoundSending {
            kind: KIND,
            theirs: "7",
            place: Some("tide/timer"),
            title: "Alarms",
            link: Some(ADDRESS),
        };
        let linked = self.desk.store.link_sending("home", id, found, 5).await?;
        assert_eq!(linked, LinkedSending::Linked);
        Ok(())
    }

    /// The link of this task, whether the owner confirmed it, and whether they can not yet.
    async fn link_of(&self, task: &str) -> Result<(LinkView, bool, bool)> {
        let link = self.desk.store.news_of_task("home", task).await?;
        let link = link[0].link.clone();
        let (confirmed, before) = (link.confirmed, link.before_yes);
        Ok((link, confirmed, before))
    }

    /// The owner adds it by hand.
    async fn adds(&self, task: &str, address: Option<&str>) -> Result<()> {
        let mut new = outside::letter("7", task);
        new.link = address;
        done(self.desk.store.link_artifact(tap(), new, 5000).await?);
        Ok(())
    }

    /// A look says that it is there now.
    async fn is_at(&self, address: &str) -> Result<()> {
        let read = sqlx::query("UPDATE artifacts SET link=? WHERE theirs='7'").bind(address);
        read.execute(&self.desk.raw).await?;
        Ok(())
    }

    /// The first draft of this task is open and its artifact. Gives its result and its sending.
    async fn opens_one(&self, task: &str) -> Result<(String, String)> {
        let first = self.hands_in(task, "one").await?;
        let of = self.due(task).await?.expect("it is due");
        let id = self.is_open(&of, "one").await?;
        self.is_linked(&id).await?;
        Ok((first, id))
    }

    /// The owner accepts this and goes on without the other phases.
    async fn accepts(&self, task: &str, result: &str) -> Result<()> {
        let store = &self.desk.store;
        done(self.desk.decide(store, tap(), result).await?);
        self.leaves_out_the_rest(task).await
    }

    async fn confirms(&self, task: &str) -> Result<Tapped<LinkIds>> {
        self.confirms_as(task, Some("")).await
    }

    /// With the version that was on screen. Without one the owner only says how it is linked.
    async fn confirms_as(&self, task: &str, version: Option<&str>) -> Result<Tapped<LinkIds>> {
        let (link, ..) = self.link_of(task).await?;
        let about = About {
            role: "Mine",
            wants: &[],
            phase: None,
        };
        let store = &self.desk.store;
        store
            .change_link(tap(), &link.id, link.number, about, version)
            .await
    }

    /// The tasks for which a rule may act there.
    async fn rules_count_for(&self) -> Result<Vec<String>> {
        let of = "SELECT task FROM links_for_rules ORDER BY at, id";
        sqlx::query_scalar(of).fetch_all(&self.desk.raw).await
    }

    async fn hands_in(&self, task: &str, files: &str) -> Result<String> {
        let handed = done(self.desk.start(task, 0).await?);
        self.desk
            .store
            .lease(&handed.worker, order().policy)
            .await?;
        self.desk.propose_with(&handed, files).await
    }

    async fn send_back(&self, result: &str, commit: &str) -> Result<()> {
        let back = Decide {
            result,
            commit,
            publication: 1,
            checks: &[],
            verdict: Verdict::SendBack,
            note: "Quieter.",
        };
        done(self.desk.store.decide(tap(), back).await?);
        Ok(())
    }

    /// The draft of what is due now, as open at its place under number 7.
    async fn is_open(&self, of: &ToCreate, files: &str) -> Result<String> {
        let store = &self.desk.store;
        let onto = store.task("home", &of.task).await?.unwrap().sending;
        let new = a_draft(&of.result, files, onto.map(|_| 7));
        let sent = store.send_by_rule("home", of, &new, (None, HOW), 5).await?;
        let sent = sent.expect("it goes");
        assert!(sent.of_design);
        assert_eq!(store.may_push("home", (&sent.id, 1)).await?, Ok(()));
        assert_eq!(store.may_ask("home", (&sent.id, 1)).await?, Ok(()));
        self.stands(&sent.id, Stood::Open, (true, true)).await?;
        Ok(sent.id)
    }

    async fn stands(&self, id: &str, stood: Stood, (as_sent, draft): (bool, bool)) -> Result<()> {
        let state = SendingState::Opened {
            number: 7,
            as_sent,
            draft,
            stood,
            merged_as: None,
            by_us: true,
        };
        let there = There {
            branch: Some(true),
            request: Some(true),
        };
        let store = &self.desk.store;
        store.sent("home", (id, 1), &state, there).await?;
        store.stands("home", id, &state).await
    }
}

fn a_draft(result: &str, files: &str, onto: Option<i64>) -> NewSending {
    NewSending {
        files: files.into(),
        draft: true,
        // It goes on top of what is there.
        parent: onto.map_or("base", |_| "sent").into(),
        onto,
        ..sending(result)
    }
}

/// Everything that is true of the first draft is asked again in the step that sends.
#[tokio::test]
async fn a_draft_that_was_chosen_goes_nowhere_once_its_right_is_gone() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    for how in ["taken back", "design", "sent back", "dropped", "pause"] {
        let task = office.drafts(how).await?;
        assert_eq!(office.due(&task).await?, None, "nothing is handed in");
        let result = office.hands_in(&task, "one").await?;
        let of = office.due(&task).await?.expect("it is due");
        assert!(of.rule.is_design());
        match how {
            "taken back" => {
                let there = store.draft_right("home", &task).await?.unwrap();
                let other = store.end_drafts(tap(), &task, there.number + 1).await?;
                assert_eq!(other, Tapped::Refused(Refusal::Outdated));
                done(store.end_drafts(tap(), &task, there.number).await?);
            }
            "design" => drop(done(store.revise(tap(), &task, "Other words", 1).await?)),
            "pause" => drop(done(
                store
                    .pause(tap(), &desk.project, 0, Running::MayFinish)
                    .await?,
            )),
            "sent back" => office.send_back(&result, "one").await?,
            _ => drop(desk.drop(&task).await?),
        }
        assert_eq!(office.due(&task).await?, None, "{how}");
        let new = a_draft(&of.result, "one", None);
        let sent = store
            .send_by_rule("home", &of, &new, (None, HOW), 5)
            .await?;
        assert_eq!(sent, None, "{how}");
        let why = (HOW, "GitHub does not answer.");
        assert!(
            !store.wait_for_owner("home", &of, None, why, 5).await?,
            "{how}"
        );
    }
    Ok(())
}

/// The pause was there before the approval, so the draft waits with everything else, and does not end.
#[tokio::test]
async fn a_right_from_a_paused_project_rests_until_it_goes_on() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    done(
        store
            .pause(tap(), &desk.project, 0, Running::MayFinish)
            .await?,
    );
    let task = office.drafts("A").await?;
    assert!(store.draft_right("home", &task).await?.is_some());
    done(store.go_on(tap(), &desk.project, 1, &[]).await?);
    office.hands_in(&task, "one").await?;
    assert!(office.due(&task).await?.is_some());
    Ok(())
}

/// One draft at most, and each result once. What somebody did at its place leaves the rest to the owner.
#[tokio::test]
async fn a_repair_goes_onto_the_draft_and_nothing_takes_its_place() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let store = &office.desk.store;
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    // It is always a draft, and nobody said yet that it belongs to the task.
    for wrong in [
        NewSending {
            draft: false,
            ..a_draft(&first, "one", None)
        },
        NewSending {
            confirms: Some(KIND.into()),
            ..a_draft(&first, "one", None)
        },
        a_draft(&first, "one", Some(7)),
    ] {
        let sent = store
            .send_by_rule("home", &of, &wrong, (None, HOW), 5)
            .await?;
        assert_eq!(sent, None);
    }
    let id = office.is_open(&of, "one").await?;
    assert_eq!(office.due(&task).await?, None);
    let twice = a_draft(&first, "one", None);
    let sent = store.send_by_rule("home", &of, &twice, (None, HOW), 5);
    assert_eq!(sent.await?, None, "not twice");

    // The same files once more are nothing new.
    office.send_back(&first, "one").await?;
    let same = office.hands_in(&task, "one").await?;
    assert_eq!(office.due(&task).await?, None);
    office.send_back(&same, "one").await?;
    let second = office.hands_in(&task, "two").await?;
    let of = office.due(&task).await?.expect("the repair is due");
    let beside = a_draft(&second, "two", None);
    let sent = store
        .send_by_rule("home", &of, &beside, (None, HOW), 5)
        .await?;
    assert_eq!(sent, None, "no second one beside it");
    for (stood, as_sent) in [
        (Stood::Closed, true),
        (Stood::Merged, true),
        (Stood::Open, false),
    ] {
        office.stands(&id, stood, (as_sent, true)).await?;
        assert_eq!(office.due(&task).await?, None, "{stood:?}");
        let onto = a_draft(&second, "two", Some(7));
        let sent = store
            .send_by_rule("home", &of, &onto, (None, HOW), 5)
            .await?;
        assert_eq!(sent, None, "{stood:?}");
    }
    office.stands(&id, Stood::Open, (true, true)).await?;
    office.is_open(&of, "two").await?;
    let now = store.task("home", &task).await?.unwrap().sending.unwrap();
    assert_eq!((now.what.onto, &*now.what.files), (Some(7), "two"));
    Ok(())
}

/// The draft is the pull request of the accepted work, whichever of both comes first. The right for the
/// whole project opens nothing beside it.
#[tokio::test]
async fn accepting_the_work_makes_the_draft_its_pull_request() -> Result<()> {
    let office = Office::open(Who::ByItself).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    office.is_open(&of, "one").await?;
    assert_eq!(office.stands_for(&task).await?, first);
    done(desk.decide(store, tap(), &first).await?);
    assert_eq!(
        office.stands_for(&task).await?,
        first,
        "two phases are left"
    );
    let last = office.accepts_the_rest(&task, &[1, 2], "one").await?;
    assert_ne!(last, first);
    assert_eq!(office.stands_for(&task).await?, last);
    assert_eq!(office.due(&task).await?, None);

    // Other files than the accepted ones are not what was accepted, so the owner sends them.
    let task = office.drafts("B").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let id = office.is_open(&of, "one").await?;
    office.stands(&id, Stood::Open, (true, true)).await?;
    office.send_back(&first, "one").await?;
    let there = store.draft_right("home", &task).await?.unwrap();
    done(store.end_drafts(tap(), &task, there.number).await?);
    let second = office.hands_in(&task, "two").await?;
    done(desk.decide(store, tap(), &second).await?);
    office.leaves_out_the_rest(&task).await?;
    assert_eq!(office.stands_for(&task).await?, first);
    assert_eq!(office.due(&task).await?, None);
    let new = a_draft(&second, "two", Some(7));
    done(
        store
            .send(tap(), &task, &new, (Some((&id, 1)), None))
            .await?,
    );
    assert_eq!(office.stands_for(&task).await?, second);

    // The owner went on without the other phases, and only then the draft leaves.
    let task = office.drafts("C").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    done(desk.decide(store, tap(), &first).await?);
    office.leaves_out_the_rest(&task).await?;
    office.is_open(&of, "one").await?;
    assert_eq!(office.stands_for(&task).await?, first);
    assert_eq!(office.due(&task).await?, None);

    // The other phases are accepted before it leaves. Only one of both rights sends the work.
    let task = office.drafts("D").await?;
    let first = office.hands_in(&task, "one").await?;
    done(desk.decide(store, tap(), &first).await?);
    let last = office.accepts_the_rest(&task, &[1, 2], "one").await?;
    let due = store.to_create("home").await?.into_iter();
    let due: Vec<_> = due.filter(|one| one.task == task).collect();
    assert!(due.len() == 1 && due[0].rule.is_design(), "{due:?}");
    assert_eq!(due[0].result, first);
    office.is_open(&due[0], "one").await?;
    assert_eq!(office.stands_for(&task).await?, last);

    // The owner accepts the second phase too, and goes on without the third.
    let task = office.drafts("E").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    office.is_open(&of, "one").await?;
    done(desk.decide(store, tap(), &first).await?);
    let last = office.accepts_the_rest(&task, &[1], "one").await?;
    assert_eq!(office.stands_for(&task).await?, first, "one is left");
    office.leaves_out_the_rest(&task).await?;
    assert_eq!(office.stands_for(&task).await?, last);
    Ok(())
}

/// An older copy knows nothing of a draft that is open since, so its right would open a second one.
#[tokio::test]
async fn going_back_to_a_copy_ends_the_right_in_it() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let task = office.drafts("A").await?;
    office.hands_in(&task, "one").await?;
    let folder = tempfile::tempdir()?;
    let copy = folder.path().join("copy.db");
    orchard_store::copy_data(&office.desk.file, &copy).await?;
    orchard_store::end_what_was_allowed(&copy, &office.desk.file).await?;
    let store = Store::open(&copy).await?;
    assert_eq!(store.to_create("home").await?, []);
    assert_eq!(store.draft_right("home", &task).await?, None);
    assert!(
        office.due(&task).await?.is_some(),
        "the data itself did not change"
    );
    Ok(())
}

/// Number 64 knew only the right of a project. What that began goes on, and an approval from then opens
/// nothing before the owner accepted the work.
#[tokio::test]
async fn data_from_before_keeps_what_was_sent_and_gives_no_right() -> Result<()> {
    let mut office = Office::open(Who::ByItself).await?;
    let sent = office.accepted("Sent").await?;
    let of = office.due(&sent).await?.expect("it is due");
    let new = sending(&of.result);
    let going = (office.desk.store).send_by_rule("home", &of, &new, (None, HOW), 5);
    let going = going.await?.expect("it goes");
    let task = office.desk.task("Old").await?;
    office.desk.approve(&task).await?;
    let before =
        "DROP TRIGGER drafts_accepted; DROP TRIGGER drafts_left_out; DROP TRIGGER drafts_insert;
        DROP VIEW links_for_rules; DROP VIEW drafts_there; DROP TABLE draft_rights;
        ALTER TABLE artifact_links DROP COLUMN confirmed_for;
        ALTER TABLE sendings DROP COLUMN by_design; PRAGMA user_version = 64;";
    sqlx::raw_sql(before).execute(&office.desk.raw).await?;
    office.desk.restart().await?;

    let store = &office.desk.store;
    assert_eq!(store.draft_right("home", &task).await?, None);
    office.hands_in(&task, "one").await?;
    assert_eq!(office.due(&task).await?, None);
    let now = store.task("home", &sent).await?.unwrap().sending.unwrap();
    assert_eq!((&now.id, now.of_design), (&going.id, false));
    assert_eq!(now.allowed.map(|by| by.goes_on), Some(true));
    assert_eq!(store.may_push("home", (&now.id, 1)).await?, Ok(()));
    // The same data takes the new right.
    let new = office.drafts("New").await?;
    office.hands_in(&new, "one").await?;
    assert!(office.due(&new).await?.is_some());
    Ok(())
}

/// A later commit is in the pull request once it arrives, and nobody asks GitHub for anything after it.
#[tokio::test]
async fn a_no_to_a_repair_counts_until_it_leaves() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let store = &office.desk.store;
    for left in [false, true] {
        let task = office.drafts("A").await?;
        let first = office.hands_in(&task, "one").await?;
        let of = office.due(&task).await?.expect("it is due");
        office.is_open(&of, "one").await?;
        office.send_back(&first, "one").await?;
        office.hands_in(&task, "two").await?;
        let of = office.due(&task).await?.expect("the repair is due");
        let new = a_draft(&of.result, "two", Some(7));
        let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
        let sent = sent.await?.expect("it goes");
        if left {
            assert_eq!(store.may_push("home", (&sent.id, 1)).await?, Ok(()));
        }
        let wish = sent.allowed.unwrap().wish.unwrap();
        let no = store.decline_wish(tap(), &task, &wish).await?;
        assert_eq!(no == Tapped::Done(()), !left, "{no:?}");
        assert_eq!(store.draft_right("home", &task).await?.is_some(), left);
        if !left {
            let may = store.may_push("home", (&sent.id, 1)).await?;
            assert_eq!(may, Err(Stops::Declined));
        }
    }
    Ok(())
}

/// The draft is open and nobody has read it there yet, when a later commit for it stops half way.
#[tokio::test]
async fn an_open_draft_is_linked_also_while_its_repair_did_not_arrive() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let store = &office.desk.store;
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let id = office.is_open(&of, "one").await?;
    let unlinked = async || -> Result<Vec<String>> {
        let all = store.unlinked_sendings("home").await?;
        Ok(all.into_iter().map(|one| one.id).collect())
    };
    assert_eq!(unlinked().await?, [&*id]);
    office.send_back(&first, "one").await?;
    office.hands_in(&task, "two").await?;
    let of = office.due(&task).await?.expect("the repair is due");
    let new = a_draft(&of.result, "two", Some(7));
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let sent = sent.await?.expect("it goes");
    assert!(unlinked().await?.is_empty(), "it can arrive now");
    let half = SendingState::Half {
        why: "You paused it.".into(),
        seen: String::new(),
    };
    let there = There {
        branch: Some(false),
        request: Some(false),
    };
    store.sent("home", (&sent.id, 1), &half, there).await?;
    assert_eq!(unlinked().await?, [&*id]);
    office.is_linked(&id).await?;
    assert!(unlinked().await?.is_empty());
    let now = store.task("home", &task).await?.unwrap().sending.unwrap();
    assert_eq!(now.id, sent.id);
    assert!(now.artifact.is_some(), "the page finds it");
    Ok(())
}

/// Each of these is asked for every result, and says that the owner sends it or that it waits.
#[tokio::test]
async fn a_design_lets_only_its_own_work_out() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let bound = Bound::default();

    // The same design approved once more, without the right.
    let task = office.drafts("Again without").await?;
    desk.approve_again(&task, (1, 1), &[], None).await?;
    assert_eq!(store.draft_right("home", &task).await?, None);

    // And with it, after what was handed in before.
    let task = desk.task("Again with").await?;
    let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
    reads.bind(&task).execute(&desk.raw).await?;
    desk.approve(&task).await?;
    let first = office.hands_in(&task, "one").await?;
    done(desk.decide(store, tap(), &first).await?);
    let again = desk.approve_again(&task, (1, 1), &[], Some(right(&bound)));
    again.await?;
    assert!(store.draft_right("home", &task).await?.is_some());
    assert_eq!(office.due(&task).await?, None);

    // A pause after it ends it, also once the project goes on.
    let task = office.drafts("Paused").await?;
    office.hands_in(&task, "one").await?;
    let pause = store.pause(tap(), &desk.project, 0, Running::MayFinish);
    done(pause.await?);
    done(store.go_on(tap(), &desk.project, 1, &[]).await?);
    assert_eq!(office.due(&task).await?, None);

    // One from before only holds it, also if the owner lets this one work meanwhile.
    let pause = store.pause(tap(), &desk.project, 1, Running::MayFinish);
    done(pause.await?);
    let task = office.drafts("In a pause").await?;
    office.hands_in(&task, "one").await?;
    assert_eq!(office.due(&task).await?, None);
    done(store.go_on(tap(), &desk.project, 2, &[]).await?);
    assert!(office.due(&task).await?.is_some());

    // Two phases change files, so the first one is not all of the work.
    let task = office.drafts("Two").await?;
    let both = sqlx::query("UPDATE phases SET read_only=0 WHERE task=? AND position=2");
    both.bind(&task).execute(&desk.raw).await?;
    let first = office.hands_in(&task, "one").await?;
    assert_eq!(office.due(&task).await?, None);
    done(desk.decide(store, tap(), &first).await?);
    let handed = done(desk.start_on(&task, 1, "one").await?);
    store.lease(&handed.worker, order().policy).await?;
    let second = desk.propose_with(&handed, "two").await?;
    assert_eq!(office.due(&task).await?.map(|one| one.result), Some(second));

    // Nothing changed.
    let task = office.drafts("Nothing").await?;
    office.hands_in(&task, "base").await?;
    assert_eq!(office.due(&task).await?, None);

    // What waits for the owner is not tried again, and their no counts for the next approval too.
    let task = office.drafts("No").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let why = (HOW, "GitHub does not answer.");
    assert!(store.wait_for_owner("home", &of, None, why, 5).await?);
    assert_eq!(office.due(&task).await?, None);
    let wish = office.wish(&task).await?.unwrap().id;
    office.declines(&task, &wish).await?;
    desk.approve_again(&task, (1, 1), &[first], Some(right(&bound)))
        .await?;
    assert!(store.draft_right("home", &task).await?.is_some());
    office.hands_in(&task, "two").await?;
    assert_eq!(office.due(&task).await?, None);

    // The owner sent it themselves before, and the work goes on.
    let task = office.drafts("Mine").await?;
    let first = office.hands_in(&task, "one").await?;
    done(desk.decide(store, tap(), &first).await?);
    office.leaves_out_the_rest(&task).await?;
    let new = NewSending {
        draft: false,
        ..a_draft(&first, "one", None)
    };
    done(store.send(tap(), &task, &new, (None, None)).await?);
    let id = store
        .task("home", &task)
        .await?
        .unwrap()
        .sending
        .unwrap()
        .id;
    office.stands(&id, Stood::Open, (true, false)).await?;
    office.takes_back(&task, &first).await?;
    assert!(store.draft_right("home", &task).await?.is_some());
    office.hands_in(&task, "two").await?;
    assert_eq!(office.due(&task).await?, None);
    Ok(())
}

/// It was sent, and before it leaves the right ends or rests.
#[tokio::test]
async fn what_ends_the_right_also_stops_the_draft_on_its_way() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    for (how, why) in [
        ("goes on", None),
        ("taken back", Some(Stops::RuleEnded)),
        ("design", Some(Stops::RuleEnded)),
        ("pause", Some(Stops::Paused)),
    ] {
        let task = office.drafts(how).await?;
        let first = office.hands_in(&task, "one").await?;
        let of = office.due(&task).await?.expect("it is due");
        let new = a_draft(&first, "one", None);
        let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
        let sent = sent.await?.expect("it goes");
        match how {
            "taken back" => {
                let there = store.draft_right("home", &task).await?.unwrap();
                done(store.end_drafts(tap(), &task, there.number).await?);
            }
            "design" => drop(done(store.revise(tap(), &task, "Other words", 1).await?)),
            "pause" => {
                let pause = store.pause(tap(), &desk.project, 0, Running::MayFinish);
                done(pause.await?);
            }
            _ => (),
        }
        let may = store.may_push("home", (&sent.id, 1)).await?;
        assert_eq!(may.err(), why, "{how}");
    }
    Ok(())
}

/// Something that was asked for at the draft would be about another commit then.
#[tokio::test]
async fn a_repair_waits_for_what_was_asked_for_at_the_draft() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let store = &office.desk.store;
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let id = office.is_open(&of, "one").await?;
    office.is_linked(&id).await?;
    let artifact = office.link_of(&task).await?.0.artifact;
    let asks = "INSERT INTO artifact_actions(space,id,artifact,action,input,version,digest,words,
            operation,decided_by,state,by,at)
        VALUES ('home','x',?1,'print','{}','1','digest','{}','o','drew','asked','owner',1);
        INSERT INTO action_requests(space,action,artifact,name,version,later,holds,seen,state,bound,
            asked_at,until,new_count)
        VALUES ('home','x',?1,'print','1','{}',1,'[]','asked','{}',1,2,0)";
    for one in asks.split(';') {
        let one = sqlx::query(one).bind(&artifact);
        one.execute(&office.desk.raw).await?;
    }
    office.send_back(&first, "one").await?;
    let second = office.hands_in(&task, "two").await?;
    let of = office.due(&task).await?.expect("the repair is due");
    let new = a_draft(&second, "two", Some(7));
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    assert_eq!(sent.await?, None);
    let ends = "UPDATE action_requests SET state='happened', ended_at=3";
    sqlx::query(ends).execute(&office.desk.raw).await?;
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    assert!(sent.await?.is_some());
    Ok(())
}

/// What the owner allowed to happen there by itself starts with a tap that names it, after they accepted
/// what is there. No other task gets around that.
#[tokio::test]
async fn a_draft_is_confirmed_only_for_accepted_work() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let other = desk.ready("Other").await?;
    let early = desk.ready("Early").await?;
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let id = office.is_open(&of, "one").await?;
    // The owner was faster than Orchard, and nobody knows yet what it is.
    office.adds(&early, None).await?;
    assert!(office.link_of(&early).await?.1);
    office.is_at(&ADDRESS.to_uppercase()).await?;
    assert!(office.rules_count_for().await?.is_empty(), "it is known");
    office.is_linked(&id).await?;
    assert!(!office.link_of(&early).await?.1);
    office.adds(&other, Some(ADDRESS)).await?;
    let no = Tapped::Refused(Refusal::NotAcceptedYet);
    for one in [&early, &task, &other] {
        let (_, confirmed, before) = office.link_of(one).await?;
        assert_eq!((confirmed, before), (false, true), "{one}");
        assert_eq!(office.confirms(one).await?, no, "{one}");
        // What the task hears of it is no such yes, and neither is adding it once more.
        done(office.confirms_as(one, None).await?);
        assert_eq!(office.link_of(one).await?.0.role, "Mine");
        office.adds(one, Some(ADDRESS)).await?;
        assert!(!office.link_of(one).await?.1, "{one}");
    }

    // Another kind can know the same address.
    let twice = desk.ready("Twice").await?;
    let mut copy = outside::letter("seven", &twice);
    (copy.kind, copy.link) = ("card", Some(ADDRESS));
    done(store.link_artifact(tap(), copy, 5).await?);
    assert!(office.link_of(&twice).await?.2);

    // Accepting alone lets nothing happen either.
    done(desk.decide(store, tap(), &first).await?);
    assert_eq!(office.confirms(&task).await?, no, "two phases are left");
    office.leaves_out_the_rest(&task).await?;
    assert!(office.rules_count_for().await?.is_empty());
    for one in [&early, &task] {
        assert!(!office.link_of(one).await?.2);
        done(office.confirms(one).await?);
    }
    let all = office.rules_count_for().await?.len();
    assert_eq!(all, 2, "the third one was not confirmed");

    // The owner takes it back. A repair, and work that they accept while it did not arrive, change
    // nothing about that.
    office.takes_back(&task, &first).await?;
    assert!(office.rules_count_for().await?.is_empty());
    assert_eq!(office.confirms(&early).await?, no);
    let second = office.hands_in(&task, "two").await?;
    let of = office.due(&task).await?.expect("the repair is due");
    let new = a_draft(&second, "two", Some(7));
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let sent = sent.await?.expect("it goes");
    let half = SendingState::Half {
        why: "You paused it.".into(),
        seen: String::new(),
    };
    let there = There {
        branch: Some(false),
        request: Some(false),
    };
    store.sent("home", (&sent.id, 1), &half, there).await?;
    done(desk.decide(store, tap(), &second).await?);
    office.leaves_out_the_rest(&task).await?;
    assert_eq!(office.stands_for(&task).await?, second);
    assert_eq!(office.confirms(&task).await?, no, "the first one is there");
    assert!(office.rules_count_for().await?.is_empty());

    // The owner sends it on, and it arrives.
    done(store.send_on(tap(), &task, (&sent.id, 1)).await?);
    let state = SendingState::Opened {
        number: 7,
        as_sent: true,
        draft: true,
        stood: Stood::Open,
        merged_as: None,
        by_us: true,
    };
    let there = There {
        branch: Some(true),
        request: Some(true),
    };
    store.sent("home", (&sent.id, 2), &state, there).await?;
    assert!(office.rules_count_for().await?.is_empty());
    done(office.confirms(&task).await?);
    assert_eq!(office.rules_count_for().await?, [task]);
    Ok(())
}

/// The yes of the owner is for one commit and its acceptance, whoever puts the next one there.
#[tokio::test]
async fn another_commit_or_acceptance_needs_another_yes() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.drafts("A").await?;
    let (first, id) = office.opens_one(&task).await?;
    office.accepts(&task, &first).await?;
    done(office.confirms(&task).await?);
    assert_eq!(office.rules_count_for().await?, [&*task]);

    // Its first reading says what Orchard sent, and the next one that somebody else was there.
    let reads = async |version: &str| -> Result<()> {
        let read = sqlx::query("UPDATE artifacts SET version=? WHERE theirs='7'").bind(version);
        read.execute(&desk.raw).await?;
        Ok(())
    };
    reads("sent").await?;
    assert_eq!(office.rules_count_for().await?, [&*task]);
    reads("theirs").await?;
    let (_, confirmed, before) = office.link_of(&task).await?;
    assert_eq!((confirmed, before), (false, false));
    let old = office.confirms_as(&task, Some("sent")).await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    assert!(office.rules_count_for().await?.is_empty());
    done(office.confirms_as(&task, Some("theirs")).await?);
    assert_eq!(office.rules_count_for().await?, [&*task]);
    // The look at the sending can find it first.
    office.stands(&id, Stood::Open, (false, true)).await?;
    assert!(office.rules_count_for().await?.is_empty());
    done(office.confirms_as(&task, Some("theirs")).await?);

    // They approve the design again. The first phase stays accepted, and the others come later.
    let left_out = store.task("home", &task).await?.unwrap().left_out;
    let shown = Approve {
        revision: 1,
        newest: 1,
        publication: 1,
        plan: desk.plan(&task).await?.version,
        closes: &[],
        stops: &[],
        outdates: &[],
        left_out: left_out.as_ref().map(|one| &*one.id),
        starts: None,
        drafts: None,
    };
    done(store.approve(tap(), &task, shown).await?);
    assert!(office.rules_count_for().await?.is_empty());
    office.leaves_out_the_rest(&task).await?;
    assert!(office.rules_count_for().await?.is_empty());
    assert!(!office.link_of(&task).await?.2, "it is accepted");
    done(office.confirms_as(&task, Some("theirs")).await?);
    assert_eq!(office.rules_count_for().await?, [task]);
    Ok(())
}

/// The last commit there is one that the owner sent with their own tap. It is still the same draft.
#[tokio::test]
async fn a_commit_of_the_owner_needs_its_own_yes_too() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let store = &office.desk.store;
    let task = office.drafts("A").await?;
    let (first, id) = office.opens_one(&task).await?;
    office.accepts(&task, &first).await?;
    done(office.confirms(&task).await?);
    office.takes_back(&task, &first).await?;
    let there = store.draft_right("home", &task).await?.unwrap();
    done(store.end_drafts(tap(), &task, there.number).await?);
    let second = office.hands_in(&task, "two").await?;
    office.accepts(&task, &second).await?;
    let new = a_draft(&second, "two", Some(7));
    let sent = store.send(tap(), &task, &new, (Some((&id, 1)), None));
    let sent = done(sent.await?);
    office.stands(&sent.id, Stood::Open, (true, true)).await?;
    assert!(office.rules_count_for().await?.is_empty());
    done(office.confirms(&task).await?);
    assert_eq!(office.rules_count_for().await?, [&*task]);
    office.takes_back(&task, &second).await?;
    assert!(office.rules_count_for().await?.is_empty());
    assert!(office.link_of(&task).await?.2);
    Ok(())
}

/// Nobody knows whether it opened, and the owner adds a pull request of that repository themselves.
#[tokio::test]
async fn what_can_be_the_draft_counts_as_the_draft() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let store = &office.desk.store;
    let other = office.desk.ready("Other").await?;
    let before = office.accepted("Before").await?;
    let mut old = outside::letter("6", &before);
    old.link = Some("https://github.com/tide/timer/pull/6");
    done(store.link_artifact(tap(), old, 5).await?);
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    let new = a_draft(&first, "one", None);
    let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
    let sent = sent.await?.expect("it goes");
    assert_eq!(store.may_push("home", (&sent.id, 1)).await?, Ok(()));
    assert_eq!(store.may_ask("home", (&sent.id, 1)).await?, Ok(()));
    office.adds(&other, Some(ADDRESS)).await?;
    assert!(office.link_of(&other).await?.2, "it is opening");
    let half = SendingState::Half {
        why: "No answer".into(),
        seen: String::new(),
    };
    let there = There {
        branch: Some(true),
        request: None,
    };
    store.sent("home", (&sent.id, 1), &half, there).await?;
    let (_, confirmed, early) = office.link_of(&other).await?;
    assert_eq!((confirmed, early), (false, true));
    // One that another sending opened is not it either.
    let its = sqlx::query_scalar("SELECT result FROM task_results WHERE task=?").bind(&before);
    let its: String = its.fetch_one(&office.desk.raw).await?;
    let mine = done(
        store
            .send(tap(), &before, &sending(&its), (None, None))
            .await?,
    );
    office.stands(&mine.id, Stood::Open, (true, false)).await?;
    assert_eq!(
        office.rules_count_for().await?.len(),
        2,
        "it has its own sending"
    );
    let other_number = "UPDATE sendings SET number=6 WHERE number=7";
    sqlx::query(other_number).execute(&office.desk.raw).await?;
    // One from before that began cannot be it, and neither can one of another repository.
    assert_eq!(office.rules_count_for().await?, [&*before]);
    office.is_at("https://github.com/tide/clock/pull/7").await?;
    assert_eq!(office.rules_count_for().await?.len(), 2);
    office.is_at(ADDRESS).await?;
    // It is found. Then it is this draft, and the yes from before was not about it.
    office.stands(&sent.id, Stood::Open, (true, true)).await?;
    office.accepts(&task, &first).await?;
    assert_eq!(office.rules_count_for().await?, [&*before]);
    done(office.confirms(&other).await?);
    assert_eq!(office.rules_count_for().await?, [before, other]);
    Ok(())
}

/// Its repository has another name since, and the owner added it before Orchard could.
#[tokio::test]
async fn a_draft_of_a_renamed_repository_is_the_draft() -> Result<()> {
    let office = Office::open(Who::Owner).await?;
    let (desk, store) = (&office.desk, &office.desk.store);
    let task = office.drafts("A").await?;
    let first = office.hands_in(&task, "one").await?;
    let of = office.due(&task).await?.expect("it is due");
    office.is_open(&of, "one").await?;
    // The same number elsewhere, and from before it.
    let old = desk.ready("Old").await?;
    let mut elsewhere = outside::letter("70", &old);
    elsewhere.link = Some("https://github.com/tide/tables/pull/7");
    done(store.link_artifact(tap(), elsewhere, 5).await?);
    office.adds(&task, None).await?;
    office.is_at("https://github.com/tide/clock/pull/7").await?;
    assert!(office.link_of(&task).await?.2);
    office.accepts(&task, &first).await?;
    assert_eq!(office.rules_count_for().await?, [&*old]);
    done(office.confirms(&task).await?);
    assert_eq!(office.rules_count_for().await?, [old, task]);
    Ok(())
}
