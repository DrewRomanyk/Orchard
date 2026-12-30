// Guards rights, tap, data: one yes merges one commit, once, and nothing that is worse than what was on screen
//! The owner says yes once, to exactly one commit, and Orchard merges it as soon as it may. What is another
//! one by then, or worse, is not merged, and they are asked again.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{
    artifact::{Condition, DraftOf, Field, Look, Of, Test, Type, Value, Values},
    merging::{MergeOf, Waits, YesOf},
    needs_person::Action,
};
use orchard_store::{
    ActionEnd, ActionState, ActionWords, ByYes, Different, DraftYes, Ended, MergeOnce, MergeWaits,
    NeedsAt, NewAction, OfKind, Refusal, Running, SETTLES, SeenArchiving, Stands, Tapped,
};
use sqlx::Result;

const MERGE: &str = "merge";
const READY: &str = "make_ready";
const ADDRESS: &str = "https://github.com/tide/timer/pull/7";
const OTHER: &str = "https://github.com/tide/timer/pull/8";
/// When the owner says yes.
const THEN: i64 = 1_000;
/// Long enough after a draft ended.
const LATER: i64 = THEN + SETTLES + 1;

fn field(name: &str, test: Test) -> Vec<Condition> {
    vec![Condition {
        of: Of::Field(name.into()),
        test,
    }]
}

fn is(name: &str, value: bool) -> Vec<Condition> {
    field(name, Test::Is(Value::YesNo(value)))
}

fn kind() -> OfKind {
    let mut kind = outside::letters("files");
    let fields = [
        ("on_hold", Type::YesNo),
        ("held_by", Type::Text),
        ("against", Type::Number),
        ("open", Type::Number),
        ("checks", Type::Text),
        ("green", Type::YesNo),
        ("approvals", Type::Number),
        ("base", Type::Text),
        ("may", Type::YesNo),
        ("merged", Type::YesNo),
        ("draft", Type::YesNo),
        ("was_draft", Type::YesNo),
        ("drafts_again", Type::Number),
    ];
    kind.fields.extend(fields.map(|(name, of)| Field {
        name: name.into(),
        of,
        per_version: false,
    }));
    for action in [MERGE, READY] {
        let act = outside::as_the_kind_has_it(action, "files");
        kind.acts.insert(action.into(), act);
    }
    kind.merge = Some(MergeOf {
        hold: "on_hold".into(),
        held_by: "held_by".into(),
        under_way: vec![],
        unopposed: field("against", Test::AtMost(0.0)),
        checked: is("green", true),
        no_checks: field("checks", Test::Is(Value::Text("none".into()))),
        reviewed: field("approvals", Test::AtLeast(1.0)),
        yes: Some(YesOf {
            action: MERGE.into(),
            same: vec!["base".into()],
            not_more: vec!["against".into(), "open".into()],
            not_less: vec!["approvals".into()],
            ends_if: field("checks", Test::Is(Value::Text("failed".into()))),
            waits_for: is("may", true),
            over: is("merged", true),
        }),
    });
    kind.draft = Some(DraftOf {
        field: "draft".into(),
        ever: "was_draft".into(),
        again: "drafts_again".into(),
        ends: READY.into(),
    });
    kind
}

fn words() -> ActionWords {
    ActionWords {
        title: "Merge".into(),
        changes: "It is in main.".into(),
        protects: String::new(),
        risk: None,
        acts_as: None,
        seen_by_others: true,
        can_be_undone: false,
    }
}

/// Nothing stands in the way of this commit, and nobody approved it.
fn good(commit: &str) -> Look {
    let mut look = outside::Letter::default().look();
    look.link = Some(ADDRESS.into());
    look.reading.version = commit.into();
    let fields = [
        ("on_hold", Value::YesNo(false)),
        ("against", Value::Number(0.0)),
        ("open", Value::Number(1.0)),
        ("checks", Value::Text("passed".into())),
        ("green", Value::YesNo(true)),
        ("approvals", Value::Number(0.0)),
        ("base", Value::Text("main".into())),
        ("may", Value::YesNo(true)),
        ("merged", Value::YesNo(false)),
        ("draft", Value::YesNo(false)),
        ("was_draft", Value::YesNo(false)),
        ("drafts_again", Value::Number(0.0)),
    ];
    let fields = fields.map(|(name, value)| (name.to_owned(), value));
    look.reading.fields.extend(fields);
    look
}

fn but(mut look: Look, name: &str, value: Option<Value>) -> Look {
    match value {
        Some(value) => look.reading.fields.insert(name.into(), value),
        None => look.reading.fields.remove(name),
    };
    look
}

/// Its checks still run, so GitHub lets nobody merge it.
fn waiting(commit: &str) -> Look {
    let look = but(good(commit), "checks", Some(Value::Text("running".into())));
    let look = but(look, "green", Some(Value::YesNo(false)));
    but(look, "may", Some(Value::YesNo(false)))
}

fn draft(look: Look) -> Look {
    let look = but(look, "may", Some(Value::YesNo(false)));
    let look = but(look, "was_draft", Some(Value::YesNo(true)));
    but(look, "draft", Some(Value::YesNo(true)))
}

/// It was one, and is none any more.
fn readied(look: Look) -> Look {
    but(look, "was_draft", Some(Value::YesNo(true)))
}

fn there(waits: Waits) -> Stands {
    Stands::Waits(MergeWaits::There(waits))
}

struct Change {
    desk: Desk,
    kind: OfKind,
    task: String,
    id: String,
    /// The link to that task.
    link: String,
}

impl Change {
    async fn open(look: &Look) -> Result<Self> {
        let desk = Desk::open().await?;
        let task = desk.ready("Alarms").await?;
        let mut new = outside::letter("7", &task);
        new.link = Some(ADDRESS);
        let ids = outside::link(&desk.store, "home", new).await?;
        let change = Self {
            desk,
            kind: kind(),
            task,
            id: ids.artifact,
            link: ids.link,
        };
        let (store, files) = (&change.desk.store, BTreeMap::new());
        done(
            store
                .agree_to_kind(tap(), "letter", "files", &files)
                .await?,
        );
        change.reads(look).await?;
        Ok(change)
    }

    /// The owner said yes to one whose checks still run.
    async fn waits() -> Result<Self> {
        let change = Self::open(&waiting("one")).await?;
        done(change.says_yes().await?);
        assert_eq!(change.stands().await?, there(Waits::Checks));
        assert_eq!(change.merges().await?, None);
        Ok(change)
    }

    async fn reads(&self, look: &Look) -> Result<()> {
        let at = ("home", &*self.id);
        outside::see_as(&self.desk.store, at, 1, &self.kind, look).await?;
        Ok(())
    }

    async fn fields(&self) -> Result<(String, i64, i64, Values)> {
        let there = self.desk.store.artifact("home", &self.id).await?.unwrap();
        let there = there.artifact;
        Ok((
            there.version,
            there.reading,
            there.draft.again,
            there.fields,
        ))
    }

    /// The owner's yes to what is there, which was on screen like this.
    async fn says_yes_to(&self, seen: &Values, version: &str) -> Result<Tapped<()>> {
        let (words, input, tasks) = (words(), Values::new(), vec![self.task.clone()]);
        let merges = MergeOnce {
            action: MERGE,
            runs: MERGE,
            given: &input,
            input: &input,
            shown: "files",
            words: &words,
            account: Some("kim"),
            seen,
        };
        let yes = DraftYes {
            artifact: &self.id,
            version,
            again: self.fields().await?.2,
            names: &[],
            tasks: &tasks,
            kind: &self.kind,
            merges: Some(&merges),
        };
        let store = &self.desk.store;
        store.say_yes_after_draft(tap(), yes, THEN).await
    }

    async fn says_yes(&self) -> Result<Tapped<()>> {
        let (version, _, _, fields) = self.fields().await?;
        let seen = self.kind.merge.as_ref().unwrap().seen(&fields).unwrap();
        self.says_yes_to(&seen, &version).await
    }

    /// The same yes to a draft also ends it. Gives that action.
    async fn readies(&self) -> Result<Tapped<String>> {
        let fields = self.fields().await?.3;
        let seen = self.kind.merge.as_ref().unwrap().seen(&fields).unwrap();
        self.readies_as(&seen).await
    }

    async fn readies_as(&self, seen: &Values) -> Result<Tapped<String>> {
        let (words, input) = (words(), Values::new());
        let merges = MergeOnce {
            action: MERGE,
            runs: MERGE,
            given: &input,
            input: &input,
            shown: "files",
            words: &words,
            account: Some("kim"),
            seen,
        };
        self.taps(READY, Some(&merges)).await
    }

    /// A tap that acts at once.
    async fn taps(&self, action: &str, merges: Option<&MergeOnce<'_>>) -> Result<Tapped<String>> {
        let (version, reading, _, _) = self.fields().await?;
        let (words, input, tasks) = (words(), Values::new(), vec![self.task.clone()]);
        let new = NewAction {
            artifact: &self.id,
            action,
            runs: action,
            given: &input,
            input: &input,
            version: &version,
            reading,
            shown: "files",
            kind: &self.kind,
            words: &words,
            operation: &outside::request(),
            proposal: None,
            again_of: None,
            names: &[],
            tasks: &tasks,
            retry_of: None,
            merges,
        };
        self.desk.store.begin_action(tap(), new, THEN).await
    }

    async fn ended(&self, action: &str, state: ActionState, at: i64) -> Result<()> {
        let end = ActionEnd {
            state,
            says: "",
            version: None,
            entry: None,
            made: None,
        };
        assert!(self.desk.store.end_action("home", action, end, at).await?);
        Ok(())
    }

    fn by<'a>(&'a self, look: i64, operation: &'a str) -> ByYes<'a> {
        ByYes {
            artifact: &self.id,
            look,
            kind: &self.kind,
            account: Some("kim"),
            operation,
        }
    }

    async fn look(&self) -> Result<i64> {
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?");
        look.bind(&self.id).fetch_one(&self.desk.raw).await
    }

    /// The merge that is written down now, if the yes is one to what is there.
    async fn merges(&self) -> Result<Option<String>> {
        self.merges_at(LATER, "one").await
    }

    async fn merges_at(&self, now: i64, operation: &str) -> Result<Option<String>> {
        let by = self.by(self.look().await?, operation);
        let (begun, _) = self.desk.store.merge_by_yes("home", by, now).await?;
        Ok(begun.map(|one| one.id))
    }

    /// Whether its program may send it.
    async fn sends(&self, action: &str) -> Result<bool> {
        let by = self.by(self.look().await?, "one");
        self.desk.store.send_by_yes("home", action, by, LATER).await
    }

    async fn stands(&self) -> Result<Stands> {
        self.stands_as(Some("kim"), LATER).await
    }

    async fn stands_as(&self, account: Option<&str>, now: i64) -> Result<Stands> {
        let store = &self.desk.store;
        let yes = store.merge_yes("home", &self.id, &self.kind, account, now);
        Ok(yes.await?.expect("the owner said yes").1)
    }

    /// Nothing was merged, and Home has a question about that or none.
    async fn ends_as(&self, why: Ended, asks: bool) -> Result<()> {
        assert_eq!(self.merges().await?, None, "{why:?}");
        assert_eq!(self.stands().await?, Stands::Ends(why.clone()));
        assert_eq!(self.all_merges().await?, 0, "{why:?}");
        assert_eq!(self.at_home().await?, i64::from(asks), "{why:?}");
        Ok(())
    }

    async fn at_home(&self) -> Result<i64> {
        let sql = "SELECT count(*) FROM actions_for_owner WHERE artifact=?";
        let all = sqlx::query_scalar(sql).bind(&self.id);
        all.fetch_one(&self.desk.raw).await
    }

    async fn all_merges(&self) -> Result<i64> {
        let sql = "SELECT count(*) FROM artifact_actions WHERE action='merge'";
        sqlx::query_scalar(sql).fetch_one(&self.desk.raw).await
    }

    /// Whether the page offers one yes there.
    async fn is_offered(&self) -> Result<bool> {
        let store = &self.desk.store;
        let offer = store.merge_offer("home", &self.id, &self.kind).await?;
        Ok(offer.is_some())
    }

    async fn number(&self) -> Result<i64> {
        let sql = "SELECT max(number) FROM draft_yeses";
        sqlx::query_scalar(sql).fetch_one(&self.desk.raw).await
    }

    async fn sql(&self, sql: &str) -> Result<()> {
        sqlx::raw_sql(sql).execute(&self.desk.raw).await?;
        Ok(())
    }
}

fn refused<T: std::fmt::Debug>(tapped: Tapped<T>, why: Refusal) {
    match tapped {
        Tapped::Refused(is) => assert_eq!(is, why),
        other => panic!("{other:?} and not {why:?}"),
    }
}

#[tokio::test]
async fn one_yes_makes_a_draft_ready_waits_and_merges_once() -> Result<()> {
    let change = Change::open(&draft(waiting("one"))).await?;
    let ready = done(change.readies().await?);
    // One row, and nothing else says yes.
    let sql = "SELECT version, by, who, merges IS NOT NULL, action, ended FROM draft_yeses";
    type Row = (String, String, String, bool, Option<String>, Option<String>);
    let all: Vec<Row> = sqlx::query_as(sql).fetch_all(&change.desk.raw).await?;
    let row = ("one".into(), "owner".into(), "drew".into(), true);
    assert_eq!(
        all,
        [(row.0, row.1, row.2, row.3, Some(ready.clone()), None)]
    );
    assert_eq!(change.stands().await?, Stands::Waits(MergeWaits::Ready));
    assert_eq!(change.merges().await?, None);

    change.ended(&ready, ActionState::Did, THEN).await?;
    assert_eq!(
        change.stands().await?,
        Stands::Waits(MergeWaits::Ready),
        "nobody read it yet"
    );
    change.reads(&readied(waiting("one"))).await?;
    assert_eq!(change.stands().await?, there(Waits::Checks));
    assert_eq!(change.merges().await?, None);

    change.reads(&readied(good("one"))).await?;
    let merge = change.merges().await?.expect("everything is there");
    assert!(change.sends(&merge).await?);
    // Another look, or another Orchard after a crash, finds that it was begun.
    assert_eq!(change.merges_at(LATER, "two").await?, None);
    change.ended(&merge, ActionState::Did, LATER).await?;
    assert_eq!(change.merges_at(LATER, "three").await?, None);
    assert_eq!(
        (change.all_merges().await?, change.at_home().await?),
        (1, 0)
    );
    let sql = "SELECT decided_by, by, version, rule FROM artifact_actions WHERE action='merge'";
    let merged: (String, String, String, Option<String>) =
        sqlx::query_as(sql).fetch_one(&change.desk.raw).await?;
    assert_eq!(merged, ("drew".into(), "owner".into(), "one".into(), None));
    Ok(())
}

/// A repository can start checks when a draft ends. Until they are there, GitHub says that all of them
/// ended.
#[tokio::test]
async fn right_after_a_draft_nothing_is_merged() -> Result<()> {
    let change = Change::open(&draft(good("one"))).await?;
    let ready = done(change.readies().await?);
    change.ended(&ready, ActionState::Did, THEN).await?;
    change.reads(&readied(good("one"))).await?;
    let early = THEN + SETTLES - 1;
    assert_eq!(change.merges_at(early, "one").await?, None);
    let waits = change.stands_as(Some("kim"), early).await?;
    assert_eq!(waits, Stands::Waits(MergeWaits::Settles));
    assert!(change.merges().await?.is_some());
    Ok(())
}

#[tokio::test]
async fn a_draft_that_could_not_be_made_ready_is_not_merged() -> Result<()> {
    for state in [ActionState::Refused, ActionState::DidNot] {
        let change = Change::open(&draft(good("one"))).await?;
        let ready = done(change.readies().await?);
        if state == ActionState::DidNot {
            change.ended(&ready, ActionState::Unsure, THEN).await?;
        }
        change.ended(&ready, state, THEN).await?;
        // Also if somebody else made it ready since.
        change.reads(&readied(good("one"))).await?;
        change.ends_as(Ended::NotDone, true).await?;
    }
    Ok(())
}

#[tokio::test]
async fn a_new_commit_needs_a_new_yes() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("two")).await?;
    change.ends_as(Ended::Changed, true).await?;
    // The one that they said yes to is there again, and somebody could have looked at the other meanwhile.
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Changed, true).await?;
    done(change.says_yes().await?);
    assert_eq!(change.at_home().await?, 0);
    assert!(change.merges().await?.is_some());
    Ok(())
}

#[tokio::test]
async fn what_is_different_or_worse_asks_the_owner_again() -> Result<()> {
    let field = |name: &str| Different::Field(name.into());
    for (name, now, why) in [
        ("base", Value::Text("next".into()), field("base")),
        ("open", Value::Number(2.0), field("open")),
        ("against", Value::Number(1.0), field("against")),
        (
            "checks",
            Value::Text("failed".into()),
            Different::Because("checks".into()),
        ),
    ] {
        let change = Change::waits().await?;
        change.reads(&but(good("one"), name, Some(now))).await?;
        change.ends_as(Ended::Different(why.clone()), true).await?;
        // It stays so when that is as before, because nobody asked them again.
        change.reads(&good("one")).await?;
        change.ends_as(Ended::Different(why), true).await?;
    }
    // Somebody took their approval back.
    let approved = |look| but(look, "approvals", Some(Value::Number(1.0)));
    let change = Change::open(&approved(waiting("one"))).await?;
    done(change.says_yes().await?);
    change.reads(&good("one")).await?;
    let why = Ended::Different(field("approvals"));
    change.ends_as(why, true).await
}

#[tokio::test]
async fn it_waits_for_each_thing_that_is_missing() -> Result<()> {
    let change = Change::waits().await?;
    let not_yet = but(good("one"), "may", Some(Value::YesNo(false)));
    let gone = |name| but(good("one"), name, None);
    let may = is("may", true).remove(0);
    for (look, waits) in [
        (not_yet, Waits::For(may.clone())),
        (gone("may"), Waits::For(may)),
        (gone("green"), Waits::Checks),
        (gone("base"), Waits::Unknown),
        (gone("against"), Waits::Unknown),
        (gone("on_hold"), Waits::HoldUnknown),
    ] {
        change.reads(&look).await?;
        assert_eq!(change.merges().await?, None, "{waits:?}");
        assert_eq!(change.stands().await?, there(waits));
    }
    // GitHub did not answer.
    change.reads(&good("one")).await?;
    change
        .sql("UPDATE artifacts SET why='No answer.', why_since=1")
        .await?;
    assert_eq!(change.merges().await?, None);
    assert_eq!(change.stands().await?, there(Waits::Unknown));
    // What was read is from before the look that this asks for.
    change.reads(&good("one")).await?;
    let old = change.by(change.look().await? - 1, "one");
    let (begun, _) = change.desk.store.merge_by_yes("home", old, LATER).await?;
    assert_eq!(begun, None);
    // None of that ended the yes.
    assert!(change.merges().await?.is_some());
    Ok(())
}

#[tokio::test]
async fn a_hold_ends_the_yes_wherever_it_was_set() -> Result<()> {
    let change = Change::waits().await?;
    let store = &change.desk.store;
    let hold = done(store.hold_merge(tap(), &change.id).await?);
    // Nobody is asked while it is on hold, because their next yes could not count either.
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Held, false).await?;
    refused(change.says_yes().await?, Refusal::Held);
    done(store.end_hold(tap(), &change.id, hold).await?);
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Held, true).await?;
    // Their next yes counts, although the commit was held before.
    done(change.says_yes().await?);
    assert!(change.merges().await?.is_some());

    // The same if nobody looked between the two.
    let change = Change::waits().await?;
    let store = &change.desk.store;
    let hold = done(store.hold_merge(tap(), &change.id).await?);
    done(store.end_hold(tap(), &change.id, hold).await?);
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Held, true).await?;

    let change = Change::waits().await?;
    let label = but(good("one"), "on_hold", Some(Value::YesNo(true)));
    change.reads(&label).await?;
    change.ends_as(Ended::Held, false).await?;
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Held, true).await?;

    // A card names this change and another one. What holds the other one is no hold here, and what holds the card is.
    let change = Change::waits().await?;
    let store = &change.desk.store;
    let known = async |kind: &str, theirs: &str, link: &str| {
        let mut new = outside::letter(theirs, &change.task);
        (new.kind, new.link) = (kind, Some(link));
        Ok::<_, sqlx::Error>(outside::link(store, "home", new).await?.artifact)
    };
    let card = known("card", "card-7", ADDRESS).await?;
    let other = known("letter", "8", OTHER).await?;
    let mut look = good("one");
    look.link = Some(OTHER.into());
    for held in [false, true] {
        if held {
            done(store.hold_merge(tap(), &other).await?);
        }
        outside::see_as(store, ("home", &card), 1, &change.kind, &look).await?;
    }
    change.reads(&good("one")).await?;
    assert!(change.merges().await?.is_some());

    let change = Change::waits().await?;
    let store = &change.desk.store;
    let mut new = outside::letter("card-7", &change.task);
    (new.kind, new.link) = ("card", Some(ADDRESS));
    let card = outside::link(store, "home", new).await?.artifact;
    done(store.hold_merge(tap(), &card).await?);
    change.ends_as(Ended::Held, false).await
}

#[tokio::test]
async fn everything_is_asked_once_more_right_before_it_is_sent() -> Result<()> {
    for what in [
        "hold", "over", "commit", "base", "check", "label", "person", "kind", "none",
    ] {
        let change = Change::waits().await?;
        change.reads(&good("one")).await?;
        let merge = change.merges().await?.unwrap();
        let store = &change.desk.store;
        match what {
            "hold" => _ = done(store.hold_merge(tap(), &change.id).await?),
            // Whoever takes a hold away starts nothing, and this merge is from before it.
            "over" => {
                let number = done(store.hold_merge(tap(), &change.id).await?);
                done(store.end_hold(tap(), &change.id, number).await?);
            }
            "commit" => change.reads(&good("two")).await?,
            "base" => {
                let other = Value::Text("next".into());
                change.reads(&but(good("one"), "base", Some(other))).await?;
            }
            "check" => change.reads(&waiting("one")).await?,
            "label" => change.reads(&but(good("one"), "on_hold", None)).await?,
            "person" => {
                done((store.always_needs_person(tap(), NeedsAt::Space, Action::Merge)).await?);
            }
            "kind" => change.sql("UPDATE kind_yes SET digest='other'").await?,
            _ => {}
        }
        assert_eq!(change.sends(&merge).await?, what == "none", "{what}");
        if what != "none" {
            // Its program says that it was refused, so nothing is lost without a word.
            change.ended(&merge, ActionState::Refused, LATER).await?;
            let asks = change.at_home().await?;
            assert_eq!(asks, i64::from(what != "hold"), "{what}");
        }
    }
    Ok(())
}

#[tokio::test]
async fn a_merge_whose_answer_is_lost_is_never_sent_again() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let merge = change.merges().await?.unwrap();
    // Orchard ended, and begins again.
    let store = &change.desk.store;
    assert_eq!(store.cut_off_actions("home", "It ended.", LATER).await?, 1);
    assert_eq!(change.merges_at(LATER, "two").await?, None);
    refused(change.says_yes().await?, Refusal::StillUnsure);
    assert_eq!(
        (change.all_merges().await?, change.at_home().await?),
        (1, 1)
    );
    // It did not happen, so the owner says yes anew.
    change.ended(&merge, ActionState::DidNot, LATER).await?;
    assert_eq!(change.merges_at(LATER, "two").await?, None);
    assert_eq!(change.stands().await?, Stands::Ends(Ended::NotDone));
    assert_eq!(change.at_home().await?, 1);
    done(change.says_yes().await?);
    let again = change.merges_at(LATER, "two").await?;
    assert!(again.is_some_and(|id| id != merge));
    Ok(())
}

/// The owner tapped the ordinary merge meanwhile, and that one is still on its way or unsure.
#[tokio::test]
async fn beside_another_merge_it_only_waits() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let tapped = done(change.taps(MERGE, None).await?);
    for state in [ActionState::Running, ActionState::Unsure] {
        if state == ActionState::Unsure {
            change.ended(&tapped, state, LATER).await?;
        }
        assert_eq!(change.merges().await?, None);
        assert_eq!(change.stands().await?, Stands::Waits(MergeWaits::AtWork));
    }
    assert_eq!(change.all_merges().await?, 1);
    Ok(())
}

/// The yes is the person who has to say it. What the owner sets afterwards asks for another one.
#[tokio::test]
async fn a_yes_is_the_person_that_a_merge_always_needs() -> Result<()> {
    let change = Change::open(&waiting("one")).await?;
    let store = &change.desk.store;
    done((store.always_needs_person(tap(), NeedsAt::Space, Action::Merge)).await?);
    done(change.says_yes().await?);
    change.reads(&good("one")).await?;
    assert_eq!(change.stands().await?, Stands::Merges);
    let project = NeedsAt::Project(&change.desk.project);
    done((store.always_needs_person(tap(), project, Action::Merge)).await?);
    change.ends_as(Ended::NeedsPerson, true).await
}

#[tokio::test]
async fn a_pause_lets_it_wait() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let (store, project) = (&change.desk.store, &change.desk.project);
    done((store.pause(tap(), project, 0, Running::MayFinish)).await?);
    assert_eq!(change.merges().await?, None);
    assert_eq!(change.stands().await?, Stands::Waits(MergeWaits::Pause));
    done(store.go_on(tap(), project, 1, &[]).await?);
    assert!(change.merges().await?.is_some());
    Ok(())
}

#[tokio::test]
async fn nothing_is_merged_for_work_that_is_gone() -> Result<()> {
    let change = Change::waits().await?;
    change.desk.drop(&change.task).await?;
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Otherwise, false).await?;
    // And nobody can say another one for it.
    change.reads(&waiting("one")).await?;
    assert!(!change.is_offered().await?);

    let change = Change::waits().await?;
    let store = &change.desk.store;
    done(store.unlink(tap(), &change.link, 1, 1).await?);
    change.reads(&waiting("one")).await?;
    assert!(!change.is_offered().await?);
    // Linked again before anybody looked, it is still the yes from before.
    let mut new = outside::letter("7", &change.task);
    new.link = Some(ADDRESS);
    outside::link(store, "home", new).await?;
    assert!(change.is_offered().await?);
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Unlinked, false).await?;

    let change = Change::waits().await?;
    let (store, project) = (&change.desk.store, &change.desk.project);
    let now = store.archiving("home", project).await?;
    let seen = SeenArchiving {
        newest: now.newest,
        open_tasks: now.open_tasks,
        ..SeenArchiving::default()
    };
    done(store.archive_project(tap(), project, seen).await?);
    let pause = store.archived_projects("home").await?.remove(0).pause;
    done(store.bring_project_back(tap(), project, pause).await?);
    change.reads(&good("one")).await?;
    change.ends_as(Ended::Unlinked, false).await
}

#[tokio::test]
async fn it_acts_only_as_the_owner_saw_it() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let other = change.stands_as(Some("lee"), LATER).await?;
    assert_eq!(other, Stands::Ends(Ended::Different(Different::Account)));

    let mut change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let does = outside::as_the_kind_has_it(MERGE, "something else");
    change.kind.acts.insert(MERGE.into(), does);
    change
        .ends_as(Ended::Different(Different::Kind), true)
        .await
}

#[tokio::test]
async fn the_owner_can_take_a_yes_back() -> Result<()> {
    let change = Change::waits().await?;
    let (store, number) = (&change.desk.store, change.number().await?);
    done(store.end_merge_yes(tap(), &change.id, number).await?);
    change.reads(&good("one")).await?;
    change.ends_as(Ended::TakenBack, false).await?;

    // One that ended asks until they put that aside.
    done(change.says_yes().await?);
    change.reads(&good("two")).await?;
    change.ends_as(Ended::Changed, true).await?;
    let number = change.number().await?;
    done(store.end_merge_yes(tap(), &change.id, number).await?);
    change.ends_as(Ended::Changed, false).await?;

    // Once it is being merged, nothing can be taken back.
    done(change.says_yes().await?);
    assert!(change.merges().await?.is_some());
    let number = change.number().await?;
    let late = store.end_merge_yes(tap(), &change.id, number).await?;
    refused(late, Refusal::Outdated);
    Ok(())
}

/// What is on the page can be a moment old.
#[tokio::test]
async fn a_yes_to_what_is_not_there_any_more_is_none() -> Result<()> {
    let change = Change::open(&waiting("one")).await?;
    let (version, _, _, fields) = change.fields().await?;
    let seen = change.kind.merge.as_ref().unwrap().seen(&fields).unwrap();
    refused(change.says_yes_to(&seen, "none").await?, Refusal::Outdated);
    for (look, why) in [
        (
            but(waiting("one"), "against", Some(Value::Number(1.0))),
            Refusal::Outdated,
        ),
        (
            but(waiting("one"), "base", Some(Value::Text("next".into()))),
            Refusal::Outdated,
        ),
        (but(waiting("one"), "base", None), Refusal::Outdated),
        (
            but(waiting("one"), "merged", Some(Value::YesNo(true))),
            Refusal::Outdated,
        ),
        (
            but(waiting("one"), "on_hold", Some(Value::YesNo(true))),
            Refusal::Held,
        ),
        (but(waiting("one"), "on_hold", None), Refusal::HoldUnknown),
        (draft(waiting("one")), Refusal::Outdated),
    ] {
        change.reads(&look).await?;
        refused(change.says_yes_to(&seen, &version).await?, why);
    }
    let all: i64 = sqlx::query_scalar("SELECT count(*) FROM draft_yeses")
        .fetch_one(&change.desk.raw)
        .await?;
    assert_eq!(all, 0);
    Ok(())
}

/// The same tap that ends a draft, so nothing is made ready for a merge that the owner did not see so.
#[tokio::test]
async fn a_draft_stays_one_if_its_merge_is_not_as_it_was_on_screen() -> Result<()> {
    let change = Change::open(&draft(waiting("one"))).await?;
    let fields = change.fields().await?.3;
    let seen = change.kind.merge.as_ref().unwrap().seen(&fields).unwrap();
    let base = but(waiting("one"), "base", Some(Value::Text("next".into())));
    let hold = but(waiting("one"), "on_hold", Some(Value::YesNo(true)));
    for (look, why) in [(base, Refusal::Outdated), (hold, Refusal::Held)] {
        change.reads(&draft(look)).await?;
        refused(change.readies_as(&seen).await?, why);
    }
    let sql = "SELECT (SELECT count(*) FROM artifact_actions) + (SELECT count(*) FROM draft_yeses)";
    let all: i64 = sqlx::query_scalar(sql).fetch_one(&change.desk.raw).await?;
    assert_eq!(all, 0);
    Ok(())
}

/// A review that its workflow asks for, in Orchard, about the files of exactly this commit.
#[tokio::test]
async fn it_waits_for_the_reviews_of_the_workflow() -> Result<()> {
    let change = Change::waits().await?;
    change.reads(&good("one")).await?;
    let result = change.desk.accept_all(&change.task).await?;
    let sent = "INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,
            parent,files,author,title,text,credit,at,sent_by,commit_id,state,number,stood,
            branch_there,request_there)
        SELECT space,'s-1',?2,id,'github','github.com','tide/timer',0,'main','orchard/x','base',
            files,'Kim','Alarms','','',1,'drew','one','opened',7,'open','yes','yes'
            FROM results WHERE id=?1";
    let sent = sqlx::query(sent).bind(&result).bind(&change.task);
    sent.execute(&change.desk.raw).await?;
    change.sql("UPDATE phases SET review=1").await?;
    change.sql("UPDATE results SET review=NULL").await?;
    assert_eq!(change.merges().await?, None);
    assert_eq!(change.stands().await?, there(Waits::Review));
    change.sql("UPDATE results SET review='clear'").await?;
    assert_eq!(change.stands().await?, Stands::Merges);
    let by_checks = "UPDATE results SET review='findings';
        UPDATE result_decisions SET role='checks', permission='setting', setting=1";
    change.sql(by_checks).await?;
    let why = Ended::Different(Different::Opposed);
    change.ends_as(why, true).await
}

/// Nobody has to have a task open for it, and nobody would notice otherwise that it is forgotten.
#[tokio::test]
async fn orchard_goes_on_looking_as_long_as_a_yes_waits() -> Result<()> {
    let change = Change::waits().await?;
    change.sql("UPDATE plans SET done=1").await?;
    let looks = async || {
        let all = change.desk.store.to_look("home", i64::MAX / 2).await?;
        Ok::<_, sqlx::Error>(all.iter().any(|one| one.id == change.id))
    };
    assert!(looks().await?);
    let number = change.number().await?;
    done((change.desk.store.end_merge_yes(tap(), &change.id, number)).await?);
    assert!(!looks().await?);
    Ok(())
}

/// The data of the version before had only yeses to what was a draft. They stay as they were and merge
/// nothing, and one that merges works there.
#[tokio::test]
async fn data_from_before_takes_a_yes_that_merges() -> Result<()> {
    let mut change = Change::open(&readied(good("one"))).await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&change.desk.raw)
        .await?;
    let before = "DROP VIEW actions_for_owner; DROP VIEW yeses_for_owner; DROP VIEW merges_on_hold;
        DROP TRIGGER merge_yes_without_link; DROP TRIGGER merge_yes_archived;
        DROP TRIGGER draft_yes_not_done; DROP TRIGGER draft_yes_not_happened;
        CREATE TRIGGER draft_yes_not_done AFTER UPDATE OF state ON artifact_actions
        WHEN new.state IN ('refused', 'did_not') BEGIN
            UPDATE draft_yeses SET ended = 'not_done'
            WHERE space = new.space AND action = new.id AND ended IS NULL;
        END;
        DROP TABLE draft_yeses;
        CREATE TABLE draft_yeses (number INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT NOT NULL,
            artifact TEXT NOT NULL, version TEXT NOT NULL, again INTEGER NOT NULL, by TEXT NOT NULL,
            who TEXT NOT NULL, names TEXT NOT NULL CHECK (json_valid(names)), action TEXT,
            at INTEGER NOT NULL, ended TEXT,
            FOREIGN KEY (space, artifact) REFERENCES artifacts (space, id),
            FOREIGN KEY (space, action) REFERENCES artifact_actions (space, id)) STRICT;
        INSERT INTO draft_yeses (number, space, artifact, version, again, by, who, names, at)
            SELECT 1, space, id, 'one', 0, 'owner', 'drew', '[]', 1 FROM artifacts;";
    let before = format!("{before} PRAGMA user_version = {};", version - 1);
    change.sql(&before).await?;
    change.desk.restart().await?;
    let there = (change.desk.store)
        .merge_yes("home", &change.id, &change.kind, Some("kim"), LATER)
        .await?;
    assert_eq!(there, None);
    assert_eq!(change.merges().await?, None);

    change.sql("DELETE FROM draft_yeses").await?;
    done(change.says_yes().await?);
    let merge = change.merges().await?.expect("everything is there");
    assert!(change.sends(&merge).await?);
    // What was made for a draft alone would leave this one open.
    change.ended(&merge, ActionState::Refused, LATER).await?;
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}
