//! Somebody holds the merge of one change, in Orchard or where it is. Nothing merges it then, and taking
//! the hold away merges nothing either. And what merges by itself was checked and reviewed exactly as it is.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{
    artifact::{Choice, Condition, DraftOf, Field, Look, No, Of, Test, Type, Value, Values, Who},
    merging::{MergeOf, Merging},
    needs_person::Action,
};
use orchard_store::{
    ActionWords, Allowed, ByRule, HeldElsewhere, HoldView, Kept, KindProposes, NeedsAt, NewAction,
    NewRule, NotNow, OfKind, PreparedAction, Refusal, RulePlace, Seen, SeenArchiving, Tapped,
    ToActFor,
};
use sqlx::Result;

const MERGE: &str = "merge";
const ADDRESS: &str = "https://github.com/tide/timer/pull/7";
const OTHER: &str = "https://github.com/tide/timer/pull/8";

fn field(name: &str, test: Test) -> Vec<Condition> {
    vec![Condition {
        of: Of::Field(name.into()),
        test,
    }]
}

/// Its kind can tell all that a merge needs.
fn kind() -> OfKind {
    let mut kind = outside::letters("files");
    let fields = [
        ("on_hold", Type::YesNo),
        ("held_by", Type::Text),
        ("against", Type::Number),
        ("checks", Type::Text),
        ("green", Type::YesNo),
        ("approvals", Type::Number),
        ("draft", Type::YesNo),
        ("was_draft", Type::YesNo),
        ("drafts_again", Type::Number),
    ];
    kind.fields.extend(fields.map(|(name, of)| Field {
        name: name.into(),
        of,
        per_version: false,
    }));
    let merge = outside::as_the_kind_has_it(MERGE, "files");
    kind.acts.insert(MERGE.into(), merge);
    kind.merge = Some(MergeOf {
        hold: "on_hold".into(),
        held_by: "held_by".into(),
        under_way: vec![],
        unopposed: field("against", Test::AtMost(0.0)),
        checked: field("green", Test::Is(Value::YesNo(true))),
        no_checks: field("checks", Test::Is(Value::Text("none".into()))),
        reviewed: field("approvals", Test::AtLeast(1.0)),
    });
    // Nothing acts at a pull request whose kind cannot tell whether it is a draft.
    kind.draft = Some(DraftOf {
        field: "draft".into(),
        ever: "was_draft".into(),
        again: "drafts_again".into(),
        ends: "make_ready".into(),
    });
    kind
}

/// The same for a kind that says nothing about a merge.
fn silent() -> OfKind {
    OfKind {
        merge: None,
        ..kind()
    }
}

fn words() -> ActionWords {
    ActionWords {
        title: "Merge".into(),
        changes: String::new(),
        protects: String::new(),
        risk: None,
        acts_as: None,
        seen_by_others: true,
        can_be_undone: false,
    }
}

/// Everything there is as it should be, at this commit.
fn good(commit: &str) -> Look {
    let mut look = outside::Letter::default().look();
    look.link = Some(ADDRESS.into());
    look.reading.version = commit.into();
    let fields = [
        ("on_hold", Value::YesNo(false)),
        ("against", Value::Number(0.0)),
        ("checks", Value::Text("passed".into())),
        ("green", Value::YesNo(true)),
        ("approvals", Value::Number(1.0)),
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

fn held(commit: &str) -> Look {
    let look = but(good(commit), "on_hold", Some(Value::YesNo(true)));
    but(look, "held_by", Some(Value::Text("set by lee".into())))
}

struct Change {
    desk: Desk,
    kind: OfKind,
    task: String,
    id: String,
}

impl Change {
    /// The owner lets Orchard merge it by itself, and nothing stands in the way.
    async fn open() -> Result<Self> {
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
        };
        // Without this the store lets nothing out at all.
        let (store, files) = (&change.desk.store, BTreeMap::new());
        done(
            store
                .agree_to_kind(tap(), "letter", "files", &files)
                .await?,
        );
        change.reads(&good("one")).await?;
        let choice = Choice {
            who: Who::ByItself,
            conditions: field("signed", Test::Is(Value::YesNo(false))),
            input: BTreeMap::new(),
            every_hours: None,
            ready: None,
            again: None,
        };
        let new = NewRule {
            kind: "letter",
            action: MERGE,
            place: RulePlace::Project,
            choice: Some(&choice),
            says: "As soon as it can",
            digest: "files",
            was: 0,
        };
        let (store, project) = (&change.desk.store, &change.desk.project);
        done(store.set_rule(tap(), project, new, 1).await?);
        Ok(change)
    }

    async fn reads(&self, look: &Look) -> Result<()> {
        let at = ("home", &*self.id);
        outside::see_as(&self.desk.store, at, 1, &self.kind, look).await?;
        Ok(())
    }

    /// Nobody could read it this time.
    async fn cannot_read(&self, id: &str) -> Result<()> {
        let sql = "UPDATE artifacts SET why='No answer.', why_since=1 WHERE id=?";
        let done = sqlx::query(sql).bind(id).execute(&self.desk.raw);
        assert_eq!(done.await?.rows_affected(), 1);
        Ok(())
    }

    /// Something else in Orchard, for this task, that knows the same change. Its link and its own.
    async fn card(&self, task: &str) -> Result<(String, String)> {
        let mut new = outside::letter("card-7", task);
        let address = ADDRESS.to_uppercase();
        (new.kind, new.title, new.link) = ("card", "The card", Some(address.as_str()));
        let ids = outside::link(&self.desk.store, "home", new).await?;
        Ok((ids.link, ids.artifact))
    }

    /// What the kind of that one says about the change, which can tell all of it.
    async fn card_reads(&self, card: &str, look: Look) -> Result<()> {
        let mut look = look;
        look.link = Some(ADDRESS.to_uppercase());
        let at = ("home", card);
        outside::see_as(&self.desk.store, at, 1, &kind(), &look).await?;
        Ok(())
    }

    /// The owner archives this project, and deletes it if they want that too.
    async fn archives(&self, project: &str, deletes: bool) -> Result<()> {
        let store = &self.desk.store;
        let now = store.archiving("home", project).await?;
        let seen = SeenArchiving {
            newest: now.newest,
            open_tasks: now.open_tasks,
            ..SeenArchiving::default()
        };
        done(store.archive_project(tap(), project, seen).await?);
        if deletes {
            let all = store.archived_projects("home").await?;
            let old = all.iter().find(|one| one.id == project).unwrap();
            let gone =
                store.delete_project(tap(), project, old.pause, &old.name, old.only_here, &[]);
            done(gone.await?);
        }
        Ok(())
    }

    /// A task of another project.
    async fn elsewhere(&mut self) -> Result<(String, String)> {
        let other = new_project(&self.desk.store).await?;
        let here = std::mem::replace(&mut self.desk.project, other);
        let task = self.desk.ready("Elsewhere").await?;
        Ok((std::mem::replace(&mut self.desk.project, here), task))
    }

    /// A program was asked and has not answered yet.
    async fn begins_to_look(&self) -> Result<i64> {
        let look = self.desk.store.begin_look("home", &self.id, 1);
        Ok(look.await?.expect("it may be asked"))
    }

    async fn keeps(&self, look: i64, said: &Look) -> Result<()> {
        let store = &self.desk.store;
        let kept = store.keep_look("home", &self.id, look, &self.kind, Seen::Reading(said), 1);
        assert!(matches!(kept.await?, Kept::Kept { .. }));
        Ok(())
    }

    async fn look(&self) -> Result<i64> {
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?");
        look.bind(&self.id).fetch_one(&self.desk.raw).await
    }

    async fn plan(&self) -> Result<Option<PreparedAction>> {
        let wanted = ByRule {
            look: self.look().await?,
            what: self.wanted(),
            kind: &self.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        self.desk.store.prepare_action("home", wanted, 9).await
    }

    fn wanted(&self) -> ToActFor<'_> {
        ToActFor {
            artifact: &self.id,
            action: MERGE,
            task: &self.task,
            draft: None,
        }
    }

    /// Whether it goes by itself now. It is written down if it does.
    async fn by_rule(&self) -> Result<Allowed> {
        let wanted = ByRule {
            look: self.look().await?,
            what: self.wanted(),
            kind: &self.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        self.desk.store.begin_by_rule("home", wanted, 9).await
    }

    async fn rests_as(&self, why: Merging, when: &str) -> Result<()> {
        let no = Allowed::No(NotNow::Rule(No::Merging(why)));
        assert_eq!(self.by_rule().await?, no, "{when}");
        assert_eq!(self.plan().await?.map(|_| ()), None, "{when}");
        Ok(())
    }

    async fn taps(&self, action: &str) -> Result<Tapped<String>> {
        self.taps_as(action, &outside::request()).await
    }

    async fn taps_as(&self, action: &str, operation: &str) -> Result<Tapped<String>> {
        let there = self.desk.store.artifact("home", &self.id).await?;
        let there = there.unwrap().artifact;
        let new = NewAction {
            artifact: &self.id,
            action,
            runs: action,
            given: &Values::new(),
            input: &Values::new(),
            version: &there.version,
            reading: there.reading,
            shown: "files",
            kind: &self.kind,
            words: &words(),
            operation,
            proposal: None,
            again_of: None,
            names: &[],
            tasks: &[],
            retry_of: None,
        };
        self.desk.store.begin_action(tap(), new, 9).await
    }

    async fn hold(&self) -> Result<i64> {
        Ok(done(self.desk.store.hold_merge(tap(), &self.id).await?))
    }

    async fn ends(&self, number: i64) -> Result<Tapped<()>> {
        self.desk.store.end_hold(tap(), &self.id, number).await
    }

    /// The questions to the owner that Home shows.
    async fn at_home(&self) -> Result<i64> {
        let sql = "SELECT count(*) FROM actions_for_owner WHERE artifact=?";
        let all = sqlx::query_scalar(sql).bind(&self.id);
        all.fetch_one(&self.desk.raw).await
    }

    async fn asks(&self) -> Result<Vec<(String, String)>> {
        let sql = "SELECT state, why FROM artifact_actions WHERE by='rule' AND state='asks'";
        sqlx::query_as(sql).fetch_all(&self.desk.raw).await
    }

    /// Orchard sent these files as this commit, for a phase that is or is not a review of another one.
    async fn sent(&self, commit: &str) -> Result<String> {
        let result = self.desk.accept_all(&self.task).await?;
        let sql =
            "INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,
                parent,files,author,title,text,credit,at,sent_by,commit_id,state,number,stood,
                branch_there,request_there,line)
            SELECT space,'s-1',?2,id,'github','github.com','tide/timer',0,'main','orchard/x','base',
                files,'Kim','Alarms','','',1,'drew',?3,'opened',7,'open','yes','yes',?2||'-1'
                FROM results WHERE id=?1";
        let done = sqlx::query(sql).bind(&result).bind(&self.task).bind(commit);
        assert_eq!(done.execute(&self.desk.raw).await?.rows_affected(), 1);
        Ok(result)
    }

    async fn sql(&self, sql: &str) -> Result<()> {
        sqlx::raw_sql(sql).execute(&self.desk.raw).await?;
        Ok(())
    }
}

fn refused<T: std::fmt::Debug>(tapped: Tapped<T>, why: Refusal) {
    match tapped {
        Tapped::Refused(no) if no == why => {}
        other => panic!("not {why:?}: {other:?}"),
    }
}

fn goes(allowed: Allowed) -> String {
    match allowed {
        Allowed::Now { id, .. } => id,
        other => panic!("it does not go: {other:?}"),
    }
}

/// Nobody works on that change any more, so nothing happens to its pull request without a tap of the owner.
/// What still had to look at it is no less than before.
#[tokio::test]
async fn a_rule_leaves_the_pull_request_of_a_change_that_is_out_alone() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    let of = format!("UPDATE sendings SET artifact='{}'", change.id);
    change.sql(&of).await?;
    let planned = change.plan().await?;
    assert!(planned.is_some(), "it could be merged");
    let out = |is: &str| format!("UPDATE lines SET out_by={is} WHERE number=1");
    change.sql(&out("1")).await?;
    let over = Allowed::No(NotNow::TaskIsOver);
    assert_eq!(change.by_rule().await?, over);
    assert_eq!(change.plan().await?.map(|_| ()), None);
    done(change.taps(MERGE).await?);
    Ok(())
}

/// The owner sets it in Orchard. Their own tap does not go around it, everything else at the change goes on,
/// and it is theirs to say when it ends.
#[tokio::test]
async fn a_hold_of_the_owner_stops_their_rule_and_their_own_tap() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let number = change.hold().await?;
    assert_eq!(change.hold().await?, number, "one is enough");
    let hold = store.hold("home", &change.id).await?;
    let HoldView { number: at, by, .. } = hold.expect("it is there");
    assert_eq!((at, &*by), (number, "drew"));
    change.rests_as(Merging::Held, "a hold").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    // A new commit is on hold as well.
    change.reads(&good("two")).await?;
    change.rests_as(Merging::Held, "another commit").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    done(change.taps("remark").await?);

    // It is no setting of the space, and no such setting ends it.
    let all = store.needs_person("home", NeedsAt::Space).await?.unwrap();
    assert!(all.iter().all(|one| one.here.is_none()), "{all:?}");
    let space = NeedsAt::Space;
    refused(
        store
            .needs_no_person(tap(), space, number, (&[], &[]))
            .await?,
        Refusal::Outdated,
    );
    let other = done((store.always_needs_person(tap(), space, Action::Merge)).await?);
    assert_ne!(other, number);
    done(
        store
            .needs_no_person(tap(), space, other, (&[], &[]))
            .await?,
    );
    change.rests_as(Merging::Held, "still").await?;

    refused(change.ends(number + 100).await?, Refusal::Outdated);
    done(change.ends(number).await?);
    refused(change.ends(number).await?, Refusal::Outdated);
    assert_eq!(store.hold("home", &change.id).await?, None);
    done(change.taps(MERGE).await?);
    // An old page ends no newer one.
    let newer = change.hold().await?;
    refused(change.ends(number).await?, Refusal::Outdated);
    assert_ne!(newer, number);
    Ok(())
}

/// Whoever takes a hold away merges nothing with that, in Orchard or where it is. The rule asks the owner
/// once, and acts by itself again at the next commit.
#[tokio::test]
async fn the_end_of_a_hold_merges_nothing() -> Result<()> {
    for at_its_source in [false, true] {
        let change = Change::open().await?;
        let ends = async || -> Result<()> {
            match at_its_source {
                true => change.reads(&held("one")).await?,
                false => drop(change.hold().await?),
            }
            change.rests_as(Merging::Held, "a hold").await?;
            match at_its_source {
                true => change.reads(&good("one")).await,
                false => {
                    let hold = change.desk.store.hold("home", &change.id).await?;
                    done(change.ends(hold.unwrap().number).await?);
                    change.reads(&good("one")).await
                }
            }
        };
        ends().await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{at_its_source}");
        assert_eq!(change.by_rule().await?, asked, "{at_its_source}: once");
        let asks = change.asks().await?;
        assert_eq!(asks.len(), 1);
        assert!(asks[0].1.contains("on hold"), "{asks:?}");
        assert_eq!(change.at_home().await?, 1);

        // While it is on hold again, nobody is asked for what could not happen anyway.
        match at_its_source {
            true => change.reads(&held("one")).await?,
            false => drop(change.hold().await?),
        }
        assert_eq!(change.at_home().await?, 0, "{at_its_source}");
        let hold = change.desk.store.hold("home", &change.id).await?;
        if let Some(hold) = hold {
            done(change.ends(hold.number).await?);
        }
        change.reads(&good("one")).await?;
        assert_eq!(change.at_home().await?, 1, "{at_its_source}");
        change.reads(&good("two")).await?;
        goes(change.by_rule().await?);
    }
    Ok(())
}

/// Nobody looked between the new commit and the end of the hold. It was on hold all the same.
#[tokio::test]
async fn a_commit_that_came_during_a_hold_waits_too() -> Result<()> {
    let change = Change::open().await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("three")).await?;
    goes(change.by_rule().await?);

    // A look was on its way while the hold ended. It saw the commit from before, so it says nothing about
    // what came in the meantime.
    let change = Change::open().await?;
    let number = change.hold().await?;
    let look = change.begins_to_look().await?;
    done(change.ends(number).await?);
    change.keeps(look, &good("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("three")).await?;
    goes(change.by_rule().await?);

    // Several came, and somebody goes back to an earlier one.
    let change = Change::open().await?;
    let number = change.hold().await?;
    for commit in ["two", "three"] {
        change.reads(&good(commit)).await?;
    }
    done(change.ends(number).await?);
    for commit in ["four", "one", "two", "three", "four"] {
        change.reads(&good(commit)).await?;
        assert_eq!(change.by_rule().await?, asked, "{commit}");
    }
    change.reads(&good("five")).await?;
    goes(change.by_rule().await?);

    // At its source nobody can tell when the label went.
    let change = Change::open().await?;
    change.reads(&held("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked);
    Ok(())
}

/// Unknown is no "no", whoever wants to merge.
#[tokio::test]
async fn a_hold_that_nobody_can_read_stops_it_too() -> Result<()> {
    let change = Change::open().await?;
    change.reads(&but(good("one"), "on_hold", None)).await?;
    change.rests_as(Merging::HoldUnknown, "no word").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    done(change.taps("remark").await?);
    change.reads(&good("one")).await?;
    change.cannot_read(&change.id).await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    assert!(!matches!(change.by_rule().await?, Allowed::Now { .. }));

    // It was on hold, then nobody could read it, and then the hold is gone. That starts nothing.
    let change = Change::open().await?;
    change.reads(&held("one")).await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    change.reads(&but(good("one"), "on_hold", None)).await?;
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    Ok(())
}

/// The program has everything ready and asks for the last time. A hold from right before that counts.
#[tokio::test]
async fn a_hold_in_the_last_moment_still_stops_it() -> Result<()> {
    for by in ["nobody", "the owner", "a label"] {
        let change = Change::open().await?;
        let operation = outside::request();
        let tapped = done(change.taps_as(MERGE, &operation).await?);
        match by {
            "the owner" => drop(change.hold().await?),
            "a label" => change.reads(&held("one")).await?,
            _ => {}
        }
        let sent = (change.desk.store).send_tapped("home", &tapped, &operation, &change.kind, 9);
        assert_eq!(sent.await?, by == "nobody", "a tap, held by {by}");
    }
    for is_held in [false, true] {
        let change = Change::open().await?;
        let plan = change.plan().await?.expect("it is ready");
        if is_held {
            change.hold().await?;
        }
        let sent = change.desk.store.send_prepared("home", &plan, 9).await?;
        let began = "SELECT count(*) FROM artifact_actions WHERE state='running'";
        let began = sqlx::query_scalar(began).fetch_one(&change.desk.raw);
        let began: i64 = began.await?;
        assert_eq!((sent.is_ok(), began), (!is_held, i64::from(!is_held)));
        if let Err(why) = sent {
            assert!(why.contains("holds this merge"), "{why}");
        }
    }
    Ok(())
}

/// It is about this one change and no setting. Everything else merges as before.
#[tokio::test]
async fn a_hold_on_one_change_holds_no_other() -> Result<()> {
    let mut change = Change::open().await?;
    let held = change.id.clone();
    change.hold().await?;
    let store = &change.desk.store;
    let kept = store.kept_at_artifact("home", &held).await?;
    assert!(kept.is_empty(), "a hold is told as one: {kept:?}");
    let kept = store.kept_at_task("home", &change.task).await?;
    assert!(kept.is_empty(), "{kept:?}");
    let mut new = outside::letter("8", &change.task);
    new.link = Some(OTHER);
    change.id = outside::link(store, "home", new).await?.artifact;
    let mut look = good("one");
    look.link = Some(OTHER.into());
    change.reads(&look).await?;
    let id = goes(change.by_rule().await?);
    let of = "SELECT artifact FROM artifact_actions WHERE id=?";
    let of = sqlx::query_scalar(of).bind(&id).fetch_one(&change.desk.raw);
    let of: String = of.await?;
    assert_eq!(of, change.id);
    change.id = held;
    change.rests_as(Merging::Held, "the first one").await
}

/// Two kinds know the same pull request. A hold is about the change, whoever would merge it.
#[tokio::test]
async fn a_hold_counts_for_everything_that_knows_the_same_change() -> Result<()> {
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, good("one")).await?;
    let number = done(change.desk.store.hold_merge(tap(), &card).await?);
    change.rests_as(Merging::Held, "the other one").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    done(change.ends(number).await?);
    done(change.taps(MERGE).await?);
    Ok(())
}

/// Only one of the two kinds can tell. What it said last counts for the other one, until nobody asks it.
#[tokio::test]
async fn what_one_kind_knows_about_a_hold_counts_for_the_other_one() -> Result<()> {
    let mut change = Change::open().await?;
    let (link, card) = change.card(&change.task).await?;
    change.kind = silent();
    // The next thing that is missing, if there is no hold.
    const NONE: Merging = Merging::Unchecked;
    let store = &change.desk.store;
    let says = async |held: Option<bool>| {
        let word = store.held_elsewhere("home", &change.id).await?;
        let title = || word.as_ref().map(|one| one.title.clone()).unwrap();
        let expected = held.map(|held| HeldElsewhere {
            title: title(),
            held,
        });
        assert_eq!(word, expected);
        Ok::<_, sqlx::Error>(())
    };
    change.rests_as(Merging::HoldUnknown, "never read").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    says(Some(false)).await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "a label").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    says(Some(true)).await?;
    done(change.taps("remark").await?);
    // Nobody can see it any more, and that is no end of it.
    let none = but(good("one"), "on_hold", None);
    change.card_reads(&card, none.clone()).await?;
    change.rests_as(Merging::Held, "still").await?;
    change.card_reads(&card, good("one")).await?;
    change.rests_as(NONE, "the label is gone").await?;
    says(None).await?;
    change.card_reads(&card, none).await?;
    change.rests_as(Merging::HoldUnknown, "no word").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    change.card_reads(&card, good("one")).await?;
    change.cannot_read(&card).await?;
    change.rests_as(Merging::HoldUnknown, "no answer").await?;
    let gone = "UPDATE artifacts SET gone=1 WHERE kind='card'";
    change.sql(gone).await?;
    change.rests_as(NONE, "it is not there any more").await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "it is back").await?;
    // Nobody looks at it from here on, so nobody can say when that label goes.
    done(store.unlink(tap(), &link, 1, 3).await?);
    change.rests_as(NONE, "its link ended").await?;
    done(change.taps(MERGE).await?);

    // The same one in a project that the owner archives.
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "a label").await?;
    change.archives(&other, false).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}

/// Both kinds can tell, but only one looked while the label was there. Whoever takes it away merges nothing
/// through the other one either.
#[tokio::test]
async fn the_end_of_a_hold_at_one_kind_merges_nothing_through_the_other() -> Result<()> {
    for ends in ["the label", "the link", "the project"] {
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let (link, card) = change.card(&task).await?;
        change.card_reads(&card, good("one")).await?;
        change.card_reads(&card, held("one")).await?;
        // This one began to look before the end and is kept after it. The next commit came in between.
        let look = change.begins_to_look().await?;
        match ends {
            "the label" => change.card_reads(&card, good("one")).await?,
            "the link" => drop(done(change.desk.store.unlink(tap(), &link, 1, 3).await?)),
            _ => change.archives(&other, true).await?,
        }
        change.keeps(look, &good("one")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{ends}");
        assert_eq!(change.at_home().await?, 1, "{ends}");
        change.reads(&good("two")).await?;
        assert_eq!(change.by_rule().await?, asked, "{ends}: it came before");
        change.reads(&good("three")).await?;
        goes(change.by_rule().await?);
    }
    // While the label is there, Home asks nothing about the other one.
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("one")).await?;
    change.card_reads(&card, good("one")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    assert_eq!(change.at_home().await?, 1);
    change.card_reads(&card, held("one")).await?;
    assert_eq!(change.at_home().await?, 0);
    Ok(())
}

/// The hold was set at the one whose project goes. The owner never ended it.
#[tokio::test]
async fn a_hold_stays_when_the_project_goes_in_which_it_was_set() -> Result<()> {
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, good("one")).await?;
    let first = done(change.desk.store.hold_merge(tap(), &card).await?);
    change.card_reads(&card, good("two")).await?;
    done(change.ends(first).await?);
    let number = done(change.desk.store.hold_merge(tap(), &card).await?);
    change.archives(&other, true).await?;
    let hold = change.desk.store.hold("home", &change.id).await?;
    assert_eq!(hold.expect("it still counts").number, number);
    change.rests_as(Merging::Held, "after that").await?;
    done(change.ends(number).await?);
    // Only the one that is gone ever saw this commit.
    change.reads(&good("three")).await?;
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("four")).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// Each of these stands at the source, for exactly this commit.
#[tokio::test]
async fn what_merges_by_itself_was_checked_and_reviewed_and_nobody_is_against_it() -> Result<()> {
    let change = Change::open().await?;
    let (yes, no) = (Value::YesNo(true), Value::YesNo(false));
    let cases = [
        ("against", Some(Value::Number(1.0)), Merging::Opposed),
        ("against", None, Merging::Opposed),
        ("green", Some(no), Merging::Unchecked),
        ("green", None, Merging::Unchecked),
        ("approvals", Some(Value::Number(0.0)), Merging::Unreviewed),
        ("approvals", None, Merging::Unreviewed),
    ];
    for (name, value, why) in cases {
        let when = format!("{name} is {value:?}");
        change.reads(&but(good("one"), name, value)).await?;
        change.rests_as(why, &when).await?;
    }
    // The owner sees what is missing, and their tap is theirs.
    done(change.taps(MERGE).await?);
    let change = Change::open().await?;
    change.reads(&but(good("one"), "green", None)).await?;
    change.rests_as(Merging::Unchecked, "not yet").await?;
    change.reads(&but(good("one"), "green", Some(yes))).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// Orchard sends exactly the files of a result. So it knows about that commit what it knows about those.
#[tokio::test]
async fn checks_and_reviews_in_orchard_count_for_exactly_the_commit_that_it_sent() -> Result<()> {
    let mut change = Change::open().await?;
    change.kind = silent();
    change
        .rests_as(Merging::Unchecked, "nobody checked")
        .await?;
    let result = change.sent("one").await?;
    change
        .rests_as(Merging::Unchecked, "no checks at all")
        .await?;
    let project = change.desk.project.clone();
    change
        .sql("UPDATE projects SET checks='[[\"test\",[\"true\"]]]'")
        .await?;
    let state = async |state: &str| {
        let sql = "INSERT INTO checks(space,project,files,name,state)
            SELECT space,?,files,'test',? FROM results WHERE id=?
            ON CONFLICT DO UPDATE SET state=excluded.state";
        let done = sqlx::query(sql).bind(&project).bind(state).bind(&result);
        done.execute(&change.desk.raw).await
    };
    for not_passed in [
        "waiting",
        "running",
        "fail",
        "cancelled",
        "skipped",
        "unknown",
    ] {
        state(not_passed).await?;
        change.rests_as(Merging::Unchecked, not_passed).await?;
    }
    state("pass").await?;
    // The owner accepted it. Without their word, and without a review, nobody has looked at it.
    let as_the = async |role: &str| {
        let sql = "UPDATE result_decisions SET role=?1,
            permission=iif(?1='owner','own_tap','setting'), setting=iif(?1='owner',NULL,1),
            generation=iif(?1='lead',1,NULL)";
        sqlx::query(sql).bind(role).execute(&change.desk.raw).await
    };
    for role in ["lead", "checks"] {
        as_the(role).await?;
        change.rests_as(Merging::Unreviewed, role).await?;
    }
    let review = async |is: i64, word: &str| {
        let phase = "UPDATE phases SET review=?";
        sqlx::query(phase)
            .bind(is)
            .execute(&change.desk.raw)
            .await?;
        let word_of = "UPDATE results SET review=?";
        sqlx::query(word_of)
            .bind(word)
            .execute(&change.desk.raw)
            .await
    };
    review(0, "clear").await?;
    change
        .rests_as(Merging::Unreviewed, "a word of its maker")
        .await?;
    review(1, "findings").await?;
    change.rests_as(Merging::Opposed, "findings").await?;
    change.sql("UPDATE results SET superseded=1").await?;
    change.rests_as(Merging::Unreviewed, "an old one").await?;
    change.sql("UPDATE results SET superseded=0").await?;
    review(1, "clear").await?;
    assert!(change.plan().await?.is_some(), "a reviewer found nothing");
    review(0, "clear").await?;
    as_the("owner").await?;
    assert!(change.plan().await?.is_some(), "the owner accepted it");

    // Another commit on top is not what they saw, whoever pushed it.
    change.reads(&good("two")).await?;
    change
        .rests_as(Merging::Unchecked, "another commit")
        .await?;
    change.reads(&good("one")).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// The newest review alone says nothing about the others, and an approval elsewhere stands in for none.
#[tokio::test]
async fn every_review_that_the_workflow_asks_for_has_to_end_with_clear() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    let last = "(SELECT max(position) FROM phases)";
    let both = format!("UPDATE phases SET review=1 WHERE position IN (1,{last})");
    change.sql(&both).await?;
    let word = async |place: &str, word: &str| {
        let sql = format!(
            "UPDATE results SET review={word} WHERE phase=(SELECT id FROM phases WHERE position={place})"
        );
        change.sql(&sql).await
    };
    for (first, second, why, when) in [
        ("NULL", "NULL", Merging::Unreviewed, "none has ended"),
        (
            "NULL",
            "'clear'",
            Merging::Unreviewed,
            "only the newest one",
        ),
        ("'clear'", "NULL", Merging::Unreviewed, "only the first one"),
        (
            "'findings'",
            "'clear'",
            Merging::Unreviewed,
            "accepted all the same",
        ),
    ] {
        word("1", first).await?;
        word(last, second).await?;
        change.rests_as(why, when).await?;
    }
    word("1", "'clear'").await?;
    word(last, "'clear'").await?;
    assert!(change.plan().await?.is_some(), "both are clear");
    // Another change of the task has reviews of its own, and nobody did those.
    change.desk.another_change(&change.task).await?;
    assert!(change.plan().await?.is_some(), "of another change");
    change
        .sql("DELETE FROM phases WHERE line LIKE '%-2'; DELETE FROM lines WHERE number=2")
        .await?;
    // It was about other files.
    let of_last = format!("WHERE phase=(SELECT id FROM phases WHERE position={last})");
    let files = format!("UPDATE results SET files='other' {of_last}");
    change.sql(&files).await?;
    change
        .rests_as(Merging::Unreviewed, "of an earlier commit")
        .await?;
    // A step that the owner did not switch on asks for nothing.
    let off = "INSERT INTO optional_parts(space,task,part,name)
        SELECT space,task,'step',name FROM phases ORDER BY position DESC LIMIT 1";
    change.sql(off).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// Two changes of a task can have the same files and with them the same commit. Each pull request has the
/// checks and reviews of its own change.
#[tokio::test]
async fn the_same_commit_of_another_change_counts_only_for_that_one() -> Result<()> {
    let mut change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    for position in 3..6 {
        change.desk.accept(&change.task, position).await?;
    }
    let mut other = outside::letter("8", &change.task);
    other.link = Some(OTHER);
    let other = outside::link(&change.desk.store, "home", other)
        .await?
        .artifact;
    change
        .sql(
            "UPDATE projects SET checks='[[\"test\",[\"true\"]]]';
            INSERT INTO checks(space,project,files,name,state)
                SELECT DISTINCT r.space,p.id,r.files,'test','pass' FROM results r, projects p;
            CREATE TEMP TABLE second AS SELECT * FROM sendings;
            UPDATE second SET id='s-2', number=8, branch='orchard/y', line=task||'-2',
                result=(SELECT t.result FROM task_results t WHERE t.line=task||'-2');
            INSERT INTO sendings SELECT * FROM second; DROP TABLE second;",
        )
        .await?;
    // Nobody can tell yet which of the two this pull request is of, whatever its source says.
    change
        .rests_as(Merging::Unreviewed, "of one of two, green there")
        .await?;
    change.kind = silent();
    change.rests_as(Merging::Unchecked, "of one of two").await?;
    let of_other = "(SELECT id FROM phases WHERE line LIKE '%-2')";
    let says = async |change: &Change, word: &str, of: &str| {
        // A reviewer said it, and the Lead accepted that.
        let sql = format!(
            "UPDATE phases SET review=1 WHERE id {of} AND position IN (3,6);
            UPDATE results SET review={word} WHERE phase IN (SELECT id FROM phases WHERE id {of} AND review=1);
            UPDATE result_decisions SET role='lead', permission='setting', setting=1, generation=1
                WHERE result IN (SELECT id FROM results WHERE phase {of})"
        );
        change.sql(&sql).await
    };
    says(&change, "'findings'", &format!("IN {of_other}")).await?;
    change.rests_as(Merging::Opposed, "one has a no").await?;
    let link = async |id: &str, artifact: &str| {
        let sql = "UPDATE sendings SET artifact=? WHERE id=?";
        sqlx::query(sql)
            .bind(artifact)
            .bind(id)
            .execute(&change.desk.raw)
            .await
    };
    link("s-2", &other).await?;
    change.rests_as(Merging::Opposed, "still").await?;
    link("s-1", &change.id).await?;
    assert!(change.plan().await?.is_some(), "that no is about another");

    // Nor does a yes to the other one count here.
    says(&change, "'clear'", &format!("IN {of_other}")).await?;
    says(&change, "NULL", &format!("NOT IN {of_other}")).await?;
    change.rests_as(Merging::Unreviewed, "of another").await?;
    says(&change, "'clear'", &format!("NOT IN {of_other}")).await?;
    goes(change.by_rule().await?);

    // What the owner went on without in this one leaves out no review of the other.
    let without = "INSERT INTO left_out(space,id,task,result,publication,at,by)
        SELECT space,'l-1',task,(SELECT r.id FROM results r JOIN phases p ON p.id=r.phase
            WHERE p.position=1),number,1,'drew' FROM publications";
    change.sql(without).await?;
    says(&change, "NULL", &format!("IN {of_other}")).await?;
    change.id = other;
    let mut its = good("one");
    its.link = Some(OTHER.into());
    change.reads(&its).await?;
    change
        .rests_as(Merging::Unreviewed, "the other one")
        .await?;
    let clear = "UPDATE results SET review='clear' WHERE phase IN
        (SELECT id FROM phases WHERE line LIKE '%-2' AND position=6)";
    change.sql(clear).await?;
    assert!(change.plan().await?.is_some(), "its own review");

    // Somebody puts the commit of the first change onto this pull request, which had another one. What is
    // known about that is no yes here, and a no is one. All of its reviews are on again, so they could count.
    change
        .sql(
            "UPDATE left_out SET taken_back=2;
            UPDATE sendings SET commit_id='two', files='two' WHERE id='s-2'",
        )
        .await?;
    says(&change, "'clear'", &format!("NOT IN {of_other}")).await?;
    change
        .rests_as(Merging::Unchecked, "of another change")
        .await?;
    // If its source has the checks, neither a review of the other change nor the owner's yes to that is one.
    change.kind = kind();
    let unread = but(its, "approvals", Some(Value::Number(0.0)));
    change.reads(&unread).await?;
    change
        .rests_as(Merging::Unreviewed, "a review of another change")
        .await?;
    let by_owner = "UPDATE phases SET review=0; UPDATE result_decisions
        SET role='owner', permission='own_tap', setting=NULL, generation=NULL";
    change.sql(by_owner).await?;
    change
        .rests_as(Merging::Unreviewed, "a yes to another change")
        .await?;
    // Its address says of which change it is, also before Orchard links what it sent.
    change
        .sql("UPDATE sendings SET artifact=NULL WHERE id='s-2'")
        .await?;
    change
        .rests_as(Merging::Unreviewed, "not linked yet")
        .await?;
    says(&change, "'findings'", &format!("NOT IN {of_other}")).await?;
    change
        .rests_as(Merging::Opposed, "a no of another change")
        .await?;
    Ok(())
}

/// Its work would bring that of the other one along. And once that is merged as something else than this one
/// was built on, nobody checked or reviewed both together.
#[tokio::test]
async fn what_stands_on_another_change_merges_after_it_and_as_it_was_built() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    for position in 3..6 {
        change.desk.accept(&change.task, position).await?;
    }
    let below = "UPDATE lines SET title='The data' WHERE number=2;
        CREATE TEMP TABLE second AS SELECT * FROM sendings;
        UPDATE second SET id='s-2', number=8, branch='orchard/y', commit_id='below', line=task||'-2',
            result=(SELECT t.result FROM task_results t WHERE t.line=task||'-2');
        INSERT INTO sendings SELECT * FROM second; DROP TABLE second;";
    change.sql(below).await?;
    assert!(change.plan().await?.is_some(), "it stands on none");
    let on_it = "UPDATE lines SET stands_on=task||'-2' WHERE number=1;
        UPDATE sendings SET stands_on='below' WHERE id='s-1'";
    change.sql(on_it).await?;

    // Neither a rule nor the owner's own tap, as long as the one below is open.
    let open = || Refusal::BelowNotMerged("The data".into());
    change.rests_as(Merging::OnOpen, "open").await?;
    refused(change.taps(MERGE).await?, open());
    let linked = format!(
        "UPDATE sendings SET artifact='{}' WHERE id='s-1'",
        change.id
    );
    change.sql(&linked).await?;
    change.rests_as(Merging::OnOpen, "linked").await?;
    refused(change.taps(MERGE).await?, open());
    // Also not with a commit that somebody else put on top.
    change.reads(&good("two")).await?;
    change.rests_as(Merging::OnOpen, "another commit").await?;
    refused(change.taps(MERGE).await?, open());
    change.reads(&good("one")).await?;

    let merged = "UPDATE sendings SET stood='merged' WHERE id='s-2'";
    change.sql(merged).await?;
    assert!(change.plan().await?.is_some(), "merged as it was built on");
    // What went in is not what this one was built on, or was sent once more since.
    let files = async |files: &str| {
        let sql = format!(
            "UPDATE results SET files={files} WHERE id=(SELECT result FROM sendings WHERE id='s-2')"
        );
        change.sql(&sql).await
    };
    files("'other'").await?;
    change.rests_as(Merging::OnAnother, "other files").await?;
    files("(SELECT files FROM sendings WHERE id='s-2')").await?;
    let on = async |commit: &str| {
        let sql = format!("UPDATE sendings SET stands_on={commit} WHERE id='s-1'");
        change.sql(&sql).await
    };
    on("'an earlier one'").await?;
    change
        .rests_as(Merging::OnAnother, "another commit")
        .await?;
    // It brings no work of the one below, so it was sent after that was merged.
    on("NULL").await?;
    assert!(change.plan().await?.is_some(), "built on the project");

    // Only the owner can merge something of a change that the design does not name any more.
    change
        .sql("UPDATE lines SET out_by=1 WHERE number=1")
        .await?;
    assert!(change.plan().await?.is_none(), "taken out");
    done(change.taps(MERGE).await?);
    Ok(())
}

/// Its source has no checks, so those of Orchard count. If it has some, they do not replace them.
#[tokio::test]
async fn checks_of_orchard_replace_none_that_failed_elsewhere() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    change
        .sql(
            "UPDATE projects SET checks='[[\"test\",[\"true\"]]]';
        INSERT INTO checks(space,project,files,name,state)
            SELECT DISTINCT r.space,p.id,r.files,'test','pass' FROM results r, projects p",
        )
        .await?;
    let red = but(good("one"), "green", Some(Value::YesNo(false)));
    change.reads(&red).await?;
    change.rests_as(Merging::Unchecked, "red there").await?;
    let none = but(red, "checks", Some(Value::Text("none".into())));
    change.reads(&none).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// The program of a kind proposes a merge once the work is accepted. While somebody holds it, Home stays
/// quiet about that.
#[tokio::test]
async fn what_a_kind_proposes_waits_as_long_as_the_hold() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let moment = store.moments("home", i64::MAX).await?.remove(0);
    let proposes = [KindProposes {
        action: MERGE.into(),
        input: Values::new(),
        words: words(),
        why: "It is accepted.".into(),
    }];
    let kept = store.keep_proposals("home", &moment, &proposes, &change.kind, 5);
    kept.await?;
    assert_eq!(change.at_home().await?, 1);
    let number = change.hold().await?;
    assert_eq!(change.at_home().await?, 0);
    done(change.ends(number).await?);
    change.reads(&good("one")).await?;
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}

/// The data of the version before had no hold. Everything in it stays as it was, and a hold works there.
#[tokio::test]
async fn data_from_before_takes_a_hold() -> Result<()> {
    let mut change = Change::open().await?;
    let space = NeedsAt::Space;
    let kept = change
        .desk
        .store
        .always_needs_person(tap(), space, Action::Merge);
    let kept = done(kept.await?);
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&change.desk.raw)
        .await?;
    let before = "DROP VIEW actions_for_owner;
        CREATE VIEW actions_for_owner AS SELECT x.space, x.id, x.artifact FROM open_actions x
            WHERE x.state IN ('asks', 'unsure');
        DROP TRIGGER needs_person_insert; DROP TRIGGER needs_person_update;
        CREATE TRIGGER needs_person_insert AFTER INSERT ON needs_person BEGIN
            INSERT INTO changes (space, project) VALUES (new.space, coalesce(new.project, '')); END;
        CREATE TRIGGER needs_person_update AFTER UPDATE ON needs_person BEGIN
            INSERT INTO changes (space, project) VALUES (new.space, coalesce(new.project, '')); END;
        DROP INDEX needs_person_once;
        CREATE UNIQUE INDEX needs_person_once ON needs_person
            (space, coalesce(project, ''), coalesce(initiative, ''), action) WHERE ended_at IS NULL;
        ALTER TABLE artifacts DROP COLUMN hold; ALTER TABLE artifacts DROP COLUMN held_versions;
        ALTER TABLE artifacts DROP COLUMN held_until;
        ALTER TABLE needs_person DROP COLUMN artifact;";
    let before = format!("{before} PRAGMA user_version = {};", version - 1);
    change.sql(&before).await?;
    change.desk.restart().await?;
    // The setting of the space is in no way of a hold, and the other way round.
    let number = change.hold().await?;
    assert_ne!(number, kept);
    let last = "SELECT project FROM changes ORDER BY seq DESC LIMIT 1";
    let last: String = sqlx::query_scalar(last).fetch_one(&change.desk.raw).await?;
    assert_eq!(last, change.id, "its page hears of it");
    done(
        (change.desk.store)
            .needs_no_person(tap(), space, kept, (&[], &[]))
            .await?,
    );
    change.rests_as(Merging::Held, "a hold").await?;
    done(change.ends(number).await?);
    let first = change.by_rule().await?;
    assert_eq!(first, Allowed::No(NotNow::AskedOwner));
    assert_eq!(change.at_home().await?, 1);
    // An earlier build with the same number asked for a column that is not there any more.
    let between = "DROP VIEW actions_for_owner; CREATE VIEW actions_for_owner AS
        SELECT x.space, x.id, x.artifact FROM open_actions x JOIN artifacts a ON a.id = x.artifact
        WHERE a.held = 0";
    change.sql(between).await?;
    change.desk.restart().await?;
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}
