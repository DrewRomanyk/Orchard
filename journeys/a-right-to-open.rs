// Guards rights, leaves, data: a right to send counts only for what came after it, and once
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
    needs_person::Action,
};
use orchard_store::{
    ActionWords, LeadStarted, NeedsAt, NewAction, NewRule, NewSending, NewWish, Old, Refusal,
    RulePlace, SendingState, Stops, Tapped, There, ToCreate, UpstreamView, WishState, WishView,
    Wished, Worker,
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

/// The owner keeps one of the two steps of opening something for a person. Nothing leaves by the right,
/// what it would have opened waits for their tap, and it stays with them afterwards.
#[tokio::test]
async fn a_right_rests_where_pushing_or_opening_needs_a_person() -> Result<()> {
    for action in [Action::Push, Action::Open] {
        let office = Office::open(Who::ByItself).await?;
        let (store, here) = (&office.desk.store, NeedsAt::Project(&office.desk.project));
        let free = office.accepted("Found before").await?;
        let free = office.due(&free).await?.expect("covered");
        assert_eq!(free.needs, None);
        let sends = office.accepted("On its way").await?;
        let sends = office.due(&sends).await?.expect("covered");
        let new = sending(&sends.result);
        let sent = store.send_by_rule("home", &sends, &new, (None, HOW), 5);
        let sent = sent.await?.expect("nothing speaks against it");
        let shown = (&*sent.id, sent.tries);
        assert_eq!(store.may_push("home", shown).await?, Ok(()));

        let kept = store.always_needs_person(tap(), here, action);
        let number = done(kept.await?);
        // What was selected a moment ago, and what is prepared already.
        office.is_too_late(&free).await?;
        assert_eq!(
            store.may_push("home", shown).await?,
            Err(Stops::NeedsPerson)
        );
        assert_eq!(store.may_ask("home", shown).await?, Err(Stops::NeedsPerson));

        let of = office
            .due(&free.task)
            .await?
            .expect("the owner has to hear it");
        let says = of.needs.as_ref().expect("it needs a person").says();
        assert!(
            says.contains("always needs a person in “Orchard”"),
            "{says}"
        );
        let new = sending(&of.result);
        let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
        assert_eq!(sent.await?, None);
        assert!(
            store
                .wait_for_owner("home", &of, None, (HOW, &says), 5)
                .await?
        );
        let wish = office.wish(&of.task).await?.unwrap();
        assert_eq!((wish.state, wish.problem), (WishState::Asks, says));

        // Also what the Host had not come to when it was loosened.
        let missed = office.accepted("Missed").await?;
        let ended = store.needs_no_person(tap(), here, number, (&[], &[]));
        done(ended.await?);
        for task in [&of.task, &missed] {
            assert_eq!(office.due(task).await?, None, "{action:?}");
        }
        let next = office.accepted("Next").await?;
        assert_eq!(office.due(&next).await?.expect("covered").needs, None);
    }
    Ok(())
}

/// Moving a task out of the initiative that kept it is no way around the owner, neither for what stopped
/// half-way nor for work that the Host had not come to.
#[tokio::test]
async fn moving_a_task_out_opens_nothing_that_waited() -> Result<()> {
    // Also if the setting ended before the task left.
    let all = [Action::Push, Action::Open].map(|action| [(action, false), (action, true)]);
    for (action, ended) in all.into_iter().flatten() {
        let office = Office::open(Who::ByItself).await?;
        let store = &office.desk.store;
        let aim = orchard_store::Aim {
            name: "Careful",
            goal: "",
            reached_when: "",
            wanted_by: None,
        };
        let made = store.create_initiative(tap(), &office.desk.project, aim);
        let initiative = done(made.await?);
        let [half, missed] = ["Half-way", "Missed"];
        let half = office.accepted(half).await?;
        let missed = office.desk.ready(missed).await?;
        for task in [&half, &missed] {
            done(
                store
                    .move_task(tap(), task, None, Some(&initiative))
                    .await?,
            );
        }
        let of = office.due(&half).await?.expect("covered");
        let new = sending(&of.result);
        let sent = store.send_by_rule("home", &of, &new, (None, HOW), 5);
        let sent = sent.await?.expect("nothing speaks against it");
        let shown = (&*sent.id, sent.tries);

        let at = NeedsAt::Initiative(&initiative);
        let number = done(store.always_needs_person(tap(), at, action).await?);
        office.desk.accept_all(&missed).await?;
        let stopped = store.may_push("home", shown).await?;
        assert_eq!(stopped, Err(Stops::NeedsPerson));
        let state = SendingState::Half {
            why: "You chose that this always needs a person here.".into(),
            seen: String::new(),
        };
        let there = There {
            branch: Some(false),
            request: Some(false),
        };
        store.sent("home", shown, &state, there).await?;
        if ended {
            let end = store.needs_no_person(tap(), at, number, (&[], &[]));
            done(end.await?);
        }
        for task in [&half, &missed] {
            done(
                store
                    .move_task(tap(), task, Some(&initiative), None)
                    .await?,
            );
        }

        let all = store.half_sendings("home").await?;
        let allowed = all[0].1.allowed.as_ref().expect("a right sent it");
        assert!(!allowed.goes_on, "it is with the owner");
        assert_eq!(store.send_on_by_rule("home", &half, shown).await?, None);
        assert_eq!(
            office.due(&missed).await?,
            None,
            "{action:?}, ended: {ended}"
        );
        let next = office.accepted("Next").await?;
        assert_eq!(office.due(&next).await?.expect("covered").needs, None);
    }
    Ok(())
}
