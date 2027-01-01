// Guards rights, data: one run at a time has a conversation
// Runs with: rights
// In Orchard: yes
//! Which agent has a conversation, decided over two connections to one file, as two Hosts would. What
//! the owner sees of it is in `same-agent`.

#[allow(dead_code)] // Each journey uses its own part of it.
mod older_store;

use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use older_store::{Host, done, order};
use orchard_core::{
    AccountKind, Budget, RoutePolicy,
    handoff::Asker,
    same_agent::{Agent, LONGEST, Why},
};
use orchard_store::{
    Asks, Conversation, Ending, LogKind, Named, Now, Order, Process, Reach::HostOnly, Reason,
    Replaced, SameAgent, Store, Tap, WhoGoesOn, Worker,
};
use sqlx::Result;

const PHASE: &str = "build";
const ME: Now<'_> = Now {
    lists_models: false,
    keeps: true,
    person: Some("me"),
    had: None,
};

/// The run is not to end meanwhile.
const STAYS: fn() -> bool = || false;

struct Hosts {
    one: Host,
    two: Host,
    raw: sqlx::SqlitePool,
    dir: tempfile::TempDir,
}

fn policy() -> RoutePolicy {
    RoutePolicy {
        route: AccountKind::Codex.route(),
        source_allowed: true,
        provider_allowed: true,
        data_allowed: true,
        grant_active: true,
        budget: Budget::NoLimit,
        balanced: true,
    }
}

impl Hosts {
    async fn open() -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("orchard.db");
        Ok(Self {
            one: Host::open(&db).await?,
            two: Host::open(&db).await?,
            raw: sqlx::SqlitePool::connect(&format!("sqlite://{}", db.display())).await?,
            dir,
        })
    }

    async fn first(&self) -> Result<Worker> {
        let worker = self.one.start("home", PHASE, HostOnly).await?.unwrap();
        let decided = self.one.decide_agent(&worker, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, Agent::First);
        self.works(&worker).await?;
        Ok(worker)
    }

    /// Its tool names the conversation and the model, and it reads its brief.
    async fn works(&self, worker: &Worker) -> Result<()> {
        let name = format!("talk-{}", worker.generation);
        self.one.name_conversation(worker, &name).await?;
        // The first name holds, so nobody can lead a later run to another conversation.
        self.one.name_conversation(worker, "another").await?;
        self.one.read_its_brief(worker).await?;
        self.one.brief_arrived(worker).await?;
        self.one.conversation_asks_for(worker, "big").await?;
        Ok(())
    }

    async fn over(&self, worker: &Worker, ending: Ending) -> Result<()> {
        assert!(self.one.end_run(worker, ending, "", None).await?);
        self.one.confirm_stopped(worker).await?;
        self.one.set_aside(worker, None).await?;
        Ok(())
    }

    async fn next(&self, old: &Worker) -> Result<Worker> {
        self.next_with(old, order(policy(), HostOnly)).await
    }

    async fn next_with(&self, old: &Worker, order: Order<'_>) -> Result<Worker> {
        match Store::replace(&self.one, old, Asker::Owner, order).await? {
            Replaced::By(worker, _) => Ok(worker),
            other => panic!("{other:?}"),
        }
    }

    /// The first run is over, and this is the next one.
    async fn second(&self) -> Result<(Worker, Worker)> {
        let first = self.first().await?;
        self.over(&first, Ending::Stopped).await?;
        let next = self.next(&first).await?;
        Ok((first, next))
    }

    async fn whose(&self) -> Result<Option<SameAgent>> {
        let task = sqlx::query_scalar("SELECT task FROM phases WHERE space='home' AND id=?");
        let task: String = task.bind(PHASE).fetch_one(&self.raw).await?;
        let task = self.one.task("home", &task).await?.unwrap();
        let mut steps = task.phases.into_iter();
        Ok(steps.find(|step| step.id == PHASE).unwrap().same_agent)
    }

    async fn finished(&self) -> Result<Vec<i64>> {
        let all = self.two.finished_conversations("home").await?;
        Ok(all.into_iter().map(|one| one.began).collect())
    }
}

fn answers(model: &str) -> Named {
    Named {
        model: model.into(),
        answered: true,
    }
}

fn why(decided: Option<WhoGoesOn>) -> Why {
    match decided.unwrap().agent {
        Agent::New(why) => why,
        agent => panic!("{agent:?}"),
    }
}

#[tokio::test]
async fn one_run_at_a_time_has_a_conversation() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (_, next) = hosts.second().await?;
    let (a, b) = tokio::try_join!(
        hosts.one.decide_agent(&next, ME, STAYS),
        hosts.two.decide_agent(&next, ME, STAYS)
    )?;
    assert!(a.is_some() != b.is_some(), "{a:?} {b:?}");
    let goes_on = a.or(b).unwrap();
    assert_eq!(goes_on.agent, Agent::Same);
    let its = Conversation {
        space: "home".into(),
        phase: PHASE.into(),
        began: 1,
        account: "any".into(),
        session: Some("talk-1".into()),
        model: Some("big".into()),
        has_brief: true,
    };
    assert_eq!(goes_on.conversation, Some(its));
    assert!(hosts.two.known(&next).await?.unwrap().this_step);

    // The next one gets it only after this one is proven over.
    assert!(hosts.one.end_run(&next, Ending::Lost, "", None).await?);
    let blocked = hosts.two.replace(&next, Asker::Owner, policy(), HostOnly);
    let blocked = blocked.await?;
    if let Replaced::By(third, _) = blocked {
        let decided = hosts.one.decide_agent(&third, ME, STAYS).await?;
        assert_eq!(why(decided), Why::NotOver);
    }
    // One that is over decides nothing.
    assert_eq!(hosts.one.decide_agent(&next, ME, STAYS).await?, None);
    Ok(())
}

/// The page says it beside Start, by the same rule.
#[tokio::test]
async fn whose_agent_goes_on_is_known_before_the_start() -> Result<()> {
    let hosts = Hosts::open().await?;
    let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
    assert_eq!(hosts.whose().await?, None, "nobody is there yet");
    let same = |model: Option<&str>| {
        Some(SameAgent {
            account: "any".into(),
            person: Some("me".into()),
            phase: PHASE.into(),
            generation: 1,
            asked: None,
            model: model.map(Into::into),
        })
    };
    hosts.one.decide_agent(&first, ME, STAYS).await?.unwrap();
    assert_eq!(hosts.whose().await?, same(None), "it is at work");
    // Without a word of the tool about what it asks for, only the answers tell, as long as they agree.
    hosts.one.name_model(&first, &answers("one")).await?;
    assert_eq!(hosts.whose().await?, same(Some("one")));
    hosts.one.name_model(&first, &answers("two")).await?;
    assert_eq!(hosts.whose().await?, same(None));
    let asked = Named {
        answered: false,
        ..answers("asked")
    };
    hosts.one.name_model(&first, &asked).await?;
    assert_eq!(hosts.whose().await?, same(Some("asked")));
    hosts.works(&first).await?;
    hosts.over(&first, Ending::Stopped).await?;
    assert_eq!(hosts.whose().await?, same(Some("big")));
    hosts.one.person_is_unknown(&first).await?;
    assert_eq!(hosts.whose().await?, None, "nobody can say who that was");

    // It ended before it read its brief.
    let hosts = Hosts::open().await?;
    let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
    hosts.one.decide_agent(&first, ME, STAYS).await?.unwrap();
    hosts.over(&first, Ending::Stopped).await?;
    assert_eq!(hosts.whose().await?, None);
    Ok(())
}

/// Another program can keep the data for itself for a while, and Orchard is closed meanwhile.
#[tokio::test]
async fn a_run_that_is_to_end_while_it_waits_for_the_data_decides_nothing() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (_, next) = hosts.second().await?;
    let held = hosts.raw.begin_with("BEGIN IMMEDIATE").await?;
    let closes = AtomicBool::new(false);
    let another = Now {
        person: Some("another"),
        ..ME
    };
    let decides = (hosts.one).decide_agent(&next, another, || closes.load(Ordering::SeqCst));
    let ends = async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        closes.store(true, Ordering::SeqCst);
        held.rollback().await
    };
    let (decided, ended) = tokio::join!(decides, ends);
    ended?;
    assert_eq!(decided?, None);
    let decided = hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    Ok(())
}

#[tokio::test]
async fn another_account_person_or_model_gets_another_agent() -> Result<()> {
    let person = |person| Now { person, ..ME };
    let bigger = Asks {
        model: Some("bigger".into()),
        effort: None,
    };
    let same = Asks {
        model: None,
        effort: Some("high".into()),
    };
    let nothing = Asks::NOTHING;
    let can = |keeps| Now { keeps, ..ME };
    let had = Now {
        had: Some("big"),
        ..ME
    };
    for (account, now, asks, expected) in [
        ("other", ME, &nothing, Some(Why::OtherAccount)),
        ("any", person(Some("you")), &nothing, Some(Why::OtherPerson)),
        ("any", person(None), &nothing, Some(Why::UnknownPerson)),
        ("any", ME, &bigger, Some(Why::OtherModel)),
        ("any", can(false), &nothing, Some(Why::ToolCannot)),
        ("any", had, &nothing, None),
        ("any", ME, &same, None),
    ] {
        let hosts = Hosts::open().await?;
        let first = hosts.first().await?;
        hosts.over(&first, Ending::Asked).await?;
        hosts.allow("other").await?;
        let order = Order {
            account,
            asks,
            ..order(policy(), HostOnly)
        };
        let next = hosts.next_with(&first, order).await?;
        let decided = hosts.two.decide_agent(&next, now, STAYS).await?.unwrap();
        match expected {
            None => assert_eq!(decided.agent, Agent::Same),
            Some(why) => {
                assert_eq!(decided.agent, Agent::New(why));
                let its = decided.conversation.map(|one| (one.began, one.session));
                assert_eq!(its, now.keeps.then_some((2, None)));
                assert_eq!(hosts.finished().await?, [1], "{why:?}");
            }
        }
    }
    Ok(())
}

impl Hosts {
    async fn allow(&self, account: &str) -> Result<()> {
        let tap = |request| Tap {
            space: "home",
            owner: "drew",
            request,
        };
        let codex = AccountKind::Codex;
        self.one
            .save_account("home", account, account, codex)
            .await?;
        let accounts = self.one.accounts("home").await?;
        let was = accounts.iter().find(|one| one.id == account).unwrap();
        let limit = Budget::NoLimit;
        done(
            self.one
                .set_budget(tap("b"), account, limit, was.budget)
                .await?,
        );
        done(
            self.one
                .set_balanced(tap("c"), account, true, was.balanced)
                .await?,
        );
        Ok(())
    }
}

/// It is long because of what its own runs said and got, and what others did there does not count.
#[tokio::test]
async fn a_long_conversation_ends() -> Result<()> {
    let line = "x".repeat(4_000);
    let lines = |n: i64| vec![(LogKind::Said, &*line); n.try_into().unwrap()];
    let most = LONGEST / 4_000;
    for (more, expected) in [(0, Agent::Same), (1, Agent::New(Why::TooLong))] {
        let hosts = Hosts::open().await?;
        let first = hosts.first().await?;
        hosts.one.log(&first, &lines(most - 1)).await?;
        hosts.over(&first, Ending::Stopped).await?;
        let second = hosts.next(&first).await?;
        let decided = hosts.one.decide_agent(&second, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, Agent::Same);
        hosts.works(&second).await?;
        hosts.one.log(&second, &lines(1 + more)).await?;
        hosts.over(&second, Ending::Stopped).await?;
        let third = hosts.next(&second).await?;
        let decided = hosts.one.decide_agent(&third, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, expected, "{more}");
    }
    Ok(())
}

/// Nobody goes on with an agent that never read all that it was asked, and none that could not work.
#[tokio::test]
async fn only_whoever_worked_goes_on() -> Result<()> {
    let hosts = Hosts::open().await?;
    let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
    hosts.one.decide_agent(&first, ME, STAYS).await?.unwrap();
    hosts.one.name_conversation(&first, "talk-1").await?;
    hosts.one.conversation_asks_for(&first, "big").await?;
    hosts.over(&first, Ending::Failed).await?;
    let second = hosts.next(&first).await?;
    let decided = hosts.one.decide_agent(&second, ME, STAYS).await?;
    assert_eq!(why(decided), Why::NotKept);
    hosts.works(&second).await?;
    hosts.over(&second, Ending::Asked).await?;

    // This one never got as far as an agent, so nothing changed.
    let third = hosts.next(&second).await?;
    hosts.over(&third, Ending::Failed).await?;
    let decided = hosts.one.decide_agent(&third, ME, STAYS).await?;
    assert_eq!(decided, None, "it is over");
    let fourth = hosts.next(&third).await?;
    let decided = hosts.one.decide_agent(&fourth, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    assert_eq!(decided.conversation.unwrap().began, 2);

    // This one was to go on and never got to Orchard. The next one would fail in the same way.
    hosts.over(&fourth, Ending::Failed).await?;
    let fifth = hosts.next(&fourth).await?;
    let decided = hosts.one.decide_agent(&fifth, ME, STAYS).await?;
    assert_eq!(why(decided), Why::Stuck);
    Ok(())
}

/// Another program can keep the data for itself for a while, and Orchard is closed meanwhile.
#[tokio::test]
async fn nobody_takes_the_place_of_another_in_a_run_that_is_to_end() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (_, next) = hosts.second().await?;
    hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
    let held = hosts.raw.begin_with("BEGIN IMMEDIATE").await?;
    let closes = AtomicBool::new(false);
    let is_to_end = || closes.load(Ordering::SeqCst);
    let anew = hosts.one.begin_anew(&next, Why::Stuck, ME, is_to_end);
    let ends = async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        closes.store(true, Ordering::SeqCst);
        held.rollback().await
    };
    let (anew, ended) = tokio::join!(anew, ends);
    ended?;
    assert_eq!(anew?, None);
    assert_eq!(hosts.finished().await?, [0; 0]);
    let anew = hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS).await?;
    assert_eq!(why(anew), Why::Stuck);
    Ok(())
}

/// Without the ID nobody could name it to the tool. And if it is not certain who began it, it is nobody's.
#[tokio::test]
async fn a_conversation_without_an_id_or_a_person_is_left() -> Result<()> {
    for (has_id, expected) in [(false, Why::NotKept), (true, Why::UnknownPerson)] {
        let hosts = Hosts::open().await?;
        let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
        hosts.one.decide_agent(&first, ME, STAYS).await?.unwrap();
        if has_id {
            hosts.one.name_conversation(&first, "talk-1").await?;
            hosts.one.person_is_unknown(&first).await?;
        }
        hosts.one.read_its_brief(&first).await?;
        hosts.one.conversation_asks_for(&first, "big").await?;
        hosts.over(&first, Ending::Stopped).await?;
        let next = hosts.next(&first).await?;
        let decided = hosts.one.decide_agent(&next, ME, STAYS).await?;
        assert_eq!(why(decided), expected);
    }
    Ok(())
}

/// Orchard sent the last part of the brief, and then nobody knows whether it arrived. The same agent goes
/// on, and gets all of it.
#[tokio::test]
async fn only_a_brief_that_surely_arrived_is_known_there() -> Result<()> {
    for (given, arrived) in [(true, false), (true, true), (false, true)] {
        let hosts = Hosts::open().await?;
        let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
        hosts.one.decide_agent(&first, ME, STAYS).await?.unwrap();
        hosts.one.name_conversation(&first, "talk-1").await?;
        hosts.one.conversation_asks_for(&first, "big").await?;
        if given {
            hosts.one.read_its_brief(&first).await?;
        }
        if arrived {
            hosts.one.brief_arrived(&first).await?;
        }
        if given && arrived {
            // Asking for it again takes nothing away.
            hosts.one.read_its_brief(&first).await?;
        }
        hosts.over(&first, Ending::Stopped).await?;
        // A sweep that read this run before its end was proven comes too late.
        hosts.two.brief_may_be_gone(&first).await?;
        let next = hosts.next(&first).await?;
        let decided = hosts.one.decide_agent(&next, ME, STAYS).await?;
        if given {
            let decided = decided.unwrap();
            assert_eq!(decided.agent, Agent::Same);
            assert_eq!(decided.conversation.unwrap().has_brief, arrived);
            // Its tool shortens it in this run, and the next one gets all of it.
            hosts.one.brief_may_be_gone(&next).await?;
            hosts.over(&next, Ending::Stopped).await?;
            let third = hosts.next(&next).await?;
            let decided = hosts.one.decide_agent(&third, ME, STAYS).await?.unwrap();
            assert_eq!(decided.agent, Agent::Same);
            assert!(!decided.conversation.unwrap().has_brief);
        } else {
            assert_eq!(why(decided), Why::NotKept);
        }
    }
    Ok(())
}

/// One that answers for once, or beside it, is not the one to ask for later.
#[tokio::test]
async fn the_model_that_was_asked_for_goes_on() -> Result<()> {
    let hosts = Hosts::open().await?;
    let first = hosts.first().await?;
    hosts.one.name_model(&first, &answers("helper")).await?;
    hosts.one.conversation_asks_for(&first, "helper").await?;
    hosts.over(&first, Ending::Stopped).await?;
    let next = hosts.next(&first).await?;
    let decided = hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    assert_eq!(decided.conversation.unwrap().model.as_deref(), Some("big"));
    // Nobody goes on without knowing it.
    hosts.over(&next, Ending::Stopped).await?;
    let third = hosts.next(&next).await?;
    let unknown = "UPDATE conversations SET model=NULL";
    sqlx::query(unknown).execute(&hosts.raw).await?;
    let decided = hosts.one.decide_agent(&third, ME, STAYS).await?;
    assert_eq!(why(decided), Why::UnknownModel);
    Ok(())
}

/// A line that broke, a sign-in or a limit says nothing about the conversation.
#[tokio::test]
async fn whoever_had_no_connection_can_still_go_on() -> Result<()> {
    for (reason, expected) in [
        (Reason::Connection, Agent::Same),
        (Reason::SignedOut, Agent::Same),
        (Reason::Limit, Agent::Same),
        (Reason::NotReached, Agent::New(Why::Stuck)),
        (Reason::Crashed, Agent::New(Why::Stuck)),
    ] {
        let hosts = Hosts::open().await?;
        let (_, next) = hosts.second().await?;
        hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
        let end = hosts
            .one
            .end_run_for(&next, Ending::Failed, Some(reason), "", None);
        assert!(end.await?);
        hosts.one.confirm_stopped(&next).await?;
        hosts.one.set_aside(&next, None).await?;
        let third = hosts.next(&next).await?;
        let decided = hosts.one.decide_agent(&third, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, expected, "{reason:?}");
    }
    Ok(())
}

/// One right to start, and two agents at most: the one that could not go on, and one new one.
#[tokio::test]
async fn a_new_agent_starts_once_in_the_place_of_one_that_did_nothing() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (first, next) = hosts.second().await?;
    assert_eq!(
        hosts.one.begin_anew(&first, Why::Stuck, ME, STAYS).await?,
        None
    );
    assert_eq!(
        hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS).await?,
        None,
        "undecided"
    );
    hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
    let process = |group| Process {
        group,
        started: "then".into(),
    };
    assert!(hosts.one.record_process(&next, &process(7)).await?);
    let (a, b) = tokio::try_join!(
        hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS),
        hosts.two.begin_anew(&next, Why::Stuck, ME, STAYS)
    )?;
    assert!(a.is_some() != b.is_some(), "{a:?} {b:?}");
    let new = a.or(b);
    assert_eq!(new.clone().unwrap().conversation.unwrap().began, 2);
    assert_eq!(why(new), Why::Stuck);
    assert_eq!(hosts.one.known(&next).await?, None);
    // Its process gets the place of the one that is gone, and no other one after that.
    assert!(hosts.one.record_process(&next, &process(8)).await?);
    assert!(!hosts.one.record_process(&next, &process(9)).await?);
    // Nobody removes a conversation while a run may still use it. The first one is over.
    assert_eq!(hosts.finished().await?, [1]);
    Ok(())
}

#[tokio::test]
async fn whoever_reached_orchard_or_may_still_run_is_never_replaced() -> Result<()> {
    for before in ["reached", "left", "over"] {
        let hosts = Hosts::open().await?;
        let (_, next) = hosts.second().await?;
        hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
        match before {
            "reached" => {
                let row = "INSERT INTO reached(space,phase,generation) VALUES ('home','build',2)";
                sqlx::query(row).execute(&hosts.raw).await?;
            }
            "left" => {
                let seen = [(77, "then".to_owned())];
                hosts.one.keep_left_running(&next, &seen).await?;
            }
            _ => assert!(hosts.one.end_run(&next, Ending::Stopped, "", None).await?),
        }
        assert_eq!(
            hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS).await?,
            None,
            "{before}"
        );
    }
    Ok(())
}

/// Until the Host says that it is gone, it is listed again, and nobody goes on with it any more.
#[tokio::test]
async fn what_is_over_is_listed_until_it_is_gone() -> Result<()> {
    let hosts = Hosts::open().await?;
    let first = hosts.first().await?;
    assert!(hosts.finished().await?.is_empty());
    let drop = "INSERT INTO drops(space,task,at,by,note)
        SELECT space, task, 1, 'drew', '' FROM phases WHERE id='build'";
    sqlx::query(drop).execute(&hosts.raw).await?;
    assert!(hosts.finished().await?.is_empty(), "its run is not over");
    hosts.over(&first, Ending::Stopped).await?;
    for _ in 0..2 {
        assert_eq!(hosts.finished().await?, [1]);
    }
    let all = hosts.one.finished_conversations("home").await?;
    assert_eq!(all[0].session.as_deref(), Some("talk-1"));
    hosts.one.conversation_gone(&all[0]).await?;
    assert!(hosts.finished().await?.is_empty());
    let left: Vec<(Option<String>, Option<String>)> =
        sqlx::query_as("SELECT session, person FROM conversations")
            .fetch_all(&hosts.raw)
            .await?;
    assert_eq!(left, [(None, None)], "nothing about it stays");
    Ok(())
}

/// Data of number 56 had none. Its runs go on with a new agent, once.
#[tokio::test]
async fn data_of_number_56_gets_conversations() -> Result<()> {
    let hosts = Hosts::open().await?;
    let first = hosts.one.start("home", PHASE, HostOnly).await?.unwrap();
    hosts.over(&first, Ending::Stopped).await?;
    let next = hosts.next(&first).await?;
    let before = "DROP TABLE conversations; ALTER TABLE runs DROP COLUMN conversation_in;
        ALTER TABLE runs DROP COLUMN read_step; ALTER TABLE runs DROP COLUMN conversation;
        ALTER TABLE runs DROP COLUMN new_agent; ALTER TABLE deletions DROP COLUMN conversations;
        PRAGMA user_version = 56;";
    sqlx::raw_sql(before).execute(&hosts.raw).await?;
    let host = Host::open(&hosts.dir.path().join("orchard.db")).await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&hosts.raw)
        .await?;
    assert_eq!(version, orchard_store::VERSION);
    let decided = host.decide_agent(&next, ME, STAYS).await?;
    assert_eq!(why(decided), Why::NotKept);
    host.name_conversation(&next, "talk-1").await?;
    host.read_its_brief(&next).await?;
    host.conversation_asks_for(&next, "big").await?;
    hosts.over(&next, Ending::Stopped).await?;
    let third = hosts.next(&next).await?;
    let decided = host.decide_agent(&third, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    Ok(())
}

impl Hosts {
    /// The task of [`PHASE`] gets another step, `fix`, and one agent does both.
    async fn with_two_steps() -> Result<Self> {
        let hosts = Self::open().await?;
        hosts.one.ready("home", PHASE).await?;
        let steps = "UPDATE phases SET part_of='Build', shares_agent=1;
            INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,
                part_of,shares_agent,line)
            SELECT space,'fix',project,task,2,'Fix','','',0,'[\"implement\"]','Build',1,line FROM phases";
        sqlx::raw_sql(steps).execute(&hosts.raw).await?;
        Ok(hosts)
    }

    /// Only such a step goes on without an accepted result, and those are not what these cases are about.
    async fn without_a_step_before(&self) -> Result<()> {
        let alone = "UPDATE phases SET position=3 WHERE id='build';
            UPDATE phases SET position=1 WHERE id='fix'";
        sqlx::raw_sql(alone).execute(&self.raw).await?;
        Ok(())
    }

    /// As the store does it at the owner's tap. What allows one is not what these cases are about.
    async fn begins_the_next_step(&self) -> Result<Worker> {
        for start in [
            "INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
                VALUES ('home','fix',1,'active',0,0)",
            "INSERT INTO runs(space,phase,generation,account,publication,base,started_at)
                SELECT space,'fix',1,account,publication,base,started_at FROM runs
                WHERE phase='build' AND generation=1",
        ] {
            sqlx::query(start).execute(&self.raw).await?;
        }
        Ok(Worker {
            space: "home".into(),
            phase: "fix".into(),
            generation: 1,
        })
    }
}

/// A conversation goes over to the next step as a whole, and what it holds of that step is its own thing.
#[tokio::test]
async fn one_conversation_holds_the_steps_of_a_phase() -> Result<()> {
    let hosts = Hosts::with_two_steps().await?;
    let first = hosts.first().await?;
    assert!(
        hosts.one.last_is_over(&first).await?,
        "nobody was before it"
    );
    hosts
        .one
        .end_run(&first, Ending::Finished, "", None)
        .await?;
    let next = hosts.begins_the_next_step().await?;
    assert!(!hosts.two.last_is_over(&next).await?);
    hosts.one.confirm_stopped(&first).await?;
    hosts.one.set_aside(&first, None).await?;
    assert!(hosts.two.last_is_over(&next).await?);

    let decided = hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    let its = decided.conversation.unwrap();
    assert_eq!((&*its.phase, its.began), (PHASE, 1));
    let known = hosts.one.known(&next).await?.unwrap();
    assert!(!known.this_step, "it never read about it");
    assert!(known.runs.contains(&(PHASE.into(), 1)));
    assert!(hosts.finished().await?.is_empty());

    // The first one is over, and nobody who comes now takes the conversation from the second.
    let again = hosts.next(&first).await?;
    let decided = hosts.two.decide_agent(&again, ME, STAYS).await?;
    assert_eq!(why(decided), Why::NotOver);
    assert!(hosts.finished().await?.is_empty(), "a run is still in it");
    Ok(())
}

/// What surely arrived of one step says nothing about another one, and once any of them did, the agent has the
/// design.
#[tokio::test]
async fn a_step_is_known_once_its_brief_surely_arrived() -> Result<()> {
    for (first_arrived, reaches, arrives) in [
        (true, false, false),
        (true, true, false),
        (true, true, true),
        (false, true, false),
        (false, true, true),
    ] {
        let hosts = Hosts::with_two_steps().await?;
        let first = hosts.first().await?;
        if !first_arrived {
            let given = "UPDATE conversations SET brief='given'";
            sqlx::query(given).execute(&hosts.raw).await?;
        }
        hosts.over(&first, Ending::Finished).await?;
        let next = hosts.begins_the_next_step().await?;
        let decided = hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
        assert_eq!(decided.conversation.unwrap().has_brief, first_arrived);
        let known = hosts.one.known(&next).await?.unwrap();
        assert!(!known.this_step && !known.began_step);

        if reaches {
            hosts.one.reach(&next).await?;
            hosts.one.read_its_brief(&next).await?;
        }
        if arrives {
            hosts.one.brief_arrived(&next).await?;
        }
        hosts.over(&next, Ending::Stopped).await?;
        hosts.without_a_step_before().await?;
        let last = hosts.next(&next).await?;
        let decided = hosts.one.decide_agent(&last, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, Agent::Same);
        let has_brief = decided.conversation.unwrap().has_brief;
        assert_eq!(has_brief, first_arrived || arrives);
        let known = hosts.one.known(&last).await?.unwrap();
        assert_eq!(known.began_step, reaches);
        assert_eq!(known.this_step, arrives);
        assert_eq!(known.skills.contains("implement"), arrives);
        let brief: String = sqlx::query_scalar("SELECT brief FROM conversations")
            .fetch_one(&hosts.raw)
            .await?;
        assert_eq!(brief == "arrived", first_arrived, "only of its own step");

        // Its tool shortens it, and nothing of any step is certain any more.
        hosts.one.brief_may_be_gone(&last).await?;
        hosts.over(&last, Ending::Stopped).await?;
        let after = hosts.next(&last).await?;
        let decided = hosts.one.decide_agent(&after, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, Agent::Same);
        assert!(!decided.conversation.unwrap().has_brief);
    }
    Ok(())
}

/// Its tool could not go on with the conversation of the step before. One that did nothing makes room for a
/// new one, in the same run or in the next.
#[tokio::test]
async fn a_step_that_could_not_go_on_gets_a_new_agent() -> Result<()> {
    for at_once in [true, false] {
        let hosts = Hosts::with_two_steps().await?;
        let first = hosts.first().await?;
        hosts.over(&first, Ending::Finished).await?;
        let next = hosts.begins_the_next_step().await?;
        let decided = hosts.one.decide_agent(&next, ME, STAYS).await?.unwrap();
        assert_eq!(decided.agent, Agent::Same);
        if at_once {
            let new = hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS).await?;
            assert_eq!(new.clone().unwrap().conversation.unwrap().phase, "fix");
            assert_eq!(why(new), Why::Stuck);
            assert_eq!(
                hosts.one.begin_anew(&next, Why::Stuck, ME, STAYS).await?,
                None
            );
            continue;
        }
        hosts.over(&next, Ending::Failed).await?;
        hosts.without_a_step_before().await?;
        let last = hosts.next(&next).await?;
        assert_eq!(
            why(hosts.one.decide_agent(&last, ME, STAYS).await?),
            Why::Stuck
        );
    }
    Ok(())
}

/// The table says so itself, whatever a workflow or a program that writes to it says.
#[tokio::test]
async fn a_review_shares_its_agent_with_nobody() -> Result<()> {
    let hosts = Hosts::with_two_steps().await?;
    for wrong in [
        "UPDATE phases SET review=1 WHERE id='fix'",
        "UPDATE phases SET part_of=NULL WHERE id='fix'",
    ] {
        assert!(sqlx::query(wrong).execute(&hosts.raw).await.is_err());
    }
    let own = "UPDATE phases SET shares_agent=0, review=1 WHERE id='fix'";
    sqlx::query(own).execute(&hosts.raw).await?;
    let first = hosts.first().await?;
    hosts.over(&first, Ending::Finished).await?;
    let review = hosts.begins_the_next_step().await?;
    let nowhere = "UPDATE runs SET conversation_in='build' WHERE phase='fix'";
    assert!(
        sqlx::query(nowhere).execute(&hosts.raw).await.is_err(),
        "which one?"
    );
    let decided = hosts.one.decide_agent(&review, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::First);
    assert_eq!(decided.conversation.unwrap().phase, "fix");
    assert_eq!(hosts.one.known(&review).await?, None);
    Ok(())
}

/// Data of the version before knew no phases of several steps. A task from then keeps an agent for each, and
/// its conversations go on.
#[tokio::test]
async fn data_from_before_phases_keeps_an_agent_for_each_step() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (_, next) = hosts.second().await?;
    // SQLite takes away no column that a view or a trigger reads. The next Orchard makes all of them anew.
    let readers: String = sqlx::query_scalar(
        "SELECT group_concat('DROP '||type||' '||name||';', ' ') FROM sqlite_master
        WHERE type IN ('view','trigger')",
    )
    .fetch_one(&hosts.raw)
    .await?;
    let before = format!(
        "{readers} ALTER TABLE phases DROP COLUMN parallel;
        ALTER TABLE phases DROP COLUMN shares_agent;
        ALTER TABLE phases DROP COLUMN designs; ALTER TABLE phases DROP COLUMN part_of;
        ALTER TABLE runs DROP COLUMN conversation_in; ALTER TABLE runs DROP COLUMN read_step;
        PRAGMA user_version = {};",
        orchard_store::VERSION - 1
    );
    sqlx::raw_sql(&before).execute(&hosts.raw).await?;
    let place = hosts.dir.path().join("orchard.db");
    let host = Host::open(&place).await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&hosts.raw)
        .await?;
    assert_eq!(version, orchard_store::VERSION);
    let kept: (Option<String>, bool) =
        sqlx::query_as("SELECT part_of, shares_agent FROM phases WHERE id='build'")
            .fetch_one(&hosts.raw)
            .await?;
    assert_eq!(kept, (None, false));
    let decided = host.decide_agent(&next, ME, STAYS).await?.unwrap();
    assert_eq!(decided.agent, Agent::Same);
    assert!(decided.conversation.unwrap().has_brief);
    Ok(())
}
