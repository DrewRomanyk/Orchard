// Guards data, rights: each change of a task keeps its own work, and no old yes counts for more
//! One task can have several changes. Each has steps, an accepted result and a pull request of its own,
//! and nothing that becomes of one changes another. A task from before has one.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::phase::Status;
use orchard_store::{NewSending, SendingState, Stood, Store, There, Undoes};
use sqlx::{ConnectOptions, Connection, Result, sqlite::SqliteConnectOptions};

fn sending(result: &str, files: &str) -> NewSending {
    NewSending {
        result: result.into(),
        host: "github.com".into(),
        repository: "tide/timer".into(),
        public: false,
        internal: false,
        base: "main".into(),
        branch: "orchard/x".into(),
        parent: "base".into(),
        files: files.into(),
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

/// The number before knew only tasks. This makes such data out of what a store of today wrote, with the
/// indexes, views and triggers that knew nothing of a change.
async fn without_lines(desk: &Desk) -> Result<()> {
    let options = SqliteConnectOptions::new().filename(&desk.file);
    let options = options
        .foreign_keys(false)
        .pragma("legacy_alter_table", "ON");
    let mut one = options.connect().await?;
    let views = ["task_results", "left_out_now"];
    let mut old = Vec::new();
    for view in views {
        let made: String = sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE name=?")
            .bind(view)
            .fetch_one(&mut one)
            .await?;
        let before = made.replace("p.task, p.line,", "p.task,");
        let before = before.replace(" AND l.line = p.line", "");
        let before = before.replace("p.position, p.line FROM", "p.position FROM");
        assert_ne!(before, made, "{view}");
        old.push(format!("DROP VIEW {view}; {before};"));
    }
    let facts: String =
        sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE name='phase_facts'")
            .fetch_one(&mut one)
            .await?;
    let facts = (facts.replace("p.task, p.line,", "p.task,"))
        .replace(".line IS p.line", ".designs = p.designs")
        .replace("AND o.line = p.line ", "");
    assert!(!facts.contains("line"), "{facts}");
    sqlx::raw_sql(&format!(
        "DROP TRIGGER a_step_builds_one_change; DROP TRIGGER a_pull_request_is_of_one_change;
        DROP TRIGGER a_wish_is_for_one_change; DROP TRIGGER drafts_accepted;
        DROP TRIGGER drafts_left_out; DROP TRIGGER drafts_insert;
        DROP INDEX sent_once; DROP INDEX one_wish; DROP INDEX sendings_by_task;
        {} DROP VIEW phase_facts; {facts};
        CREATE UNIQUE INDEX sent_once ON sendings (space, task)
            WHERE state <> 'set_aside' AND later IS NULL;
        CREATE UNIQUE INDEX one_wish ON create_wishes (space, task) WHERE state = 'open';
        ALTER TABLE phases DROP COLUMN line; ALTER TABLE sendings DROP COLUMN line;
        ALTER TABLE create_wishes DROP COLUMN line; DROP TABLE lines;
        CREATE TRIGGER drafts_accepted AFTER UPDATE OF decision ON results BEGIN
            SELECT RAISE(ABORT, 'the old one is still there'); END;
        PRAGMA user_version = {};",
        old.join(" "),
        orchard_store::VERSION - 1
    ))
    .execute(&mut one)
    .await?;
    one.close().await
}

/// What a page shows of these tasks, and what could happen by itself.
async fn shows(store: &Store, tasks: &[&String]) -> Result<Vec<String>> {
    let mut all = vec![];
    for task in tasks {
        all.push(format!("{:?}", store.task("home", task).await?.unwrap()));
        all.push(format!("{:?}", store.wish("home", task).await?));
        all.push(format!("{:?}", store.no_to_wish("home", task).await?));
    }
    all.push(format!("{:?}", store.plans("home").await?));
    all.push(format!("{:?}", store.to_create("home").await?));
    Ok(all)
}

#[tokio::test]
async fn a_task_from_before_is_one_change_with_its_yes_unchanged() -> Result<()> {
    let mut desk = Desk::open().await?;
    let begun = desk.ready("Begun").await?;
    let first = desk.accept(&begun, 0).await?;
    let sent = desk.ready("Sent").await?;
    let result = desk.accept_all(&sent).await?;
    // The owner's yes of now is for this pull request alone.
    let raw =
        "INSERT INTO create_wishes(space,id,task,phase,generation,by,input,why,how,state,turn,at,
            ended_by,ended_at,line)
        SELECT 'home',?1,p.task,p.id,1,'agent','{}','','gh',?2,1,1,iif(?2='open',NULL,'drew'),
            iif(?2='open',NULL,1),p.line
        FROM phases p WHERE p.task=?3 AND p.position=1";
    for (id, state, task) in [("c1", "declined", &begun), ("c2", "sent", &sent)] {
        let wish = sqlx::query(raw).bind(id).bind(state).bind(task);
        wish.execute(&desk.raw).await?;
    }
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
    // Its place is no matter of the data, so the row is written as Orchard has it.
    let row = "INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,parent,
            files,author,title,text,credit,at,sent_by,commit_id,state,line)
        VALUES ('home','s1',?1,?2,'github','github.com','tide/timer',0,'main','orchard/x','base','base',
            'Kim','Alarms','','',1,'drew','sent','sending',?1||'-1')";
    let row = sqlx::query(row).bind(&sent).bind(&result);
    row.execute(&desk.raw).await?;
    desk.store.sent("home", ("s1", 1), &state, there).await?;

    let tasks = [&begun, &sent];
    let made = whole(&desk.file).await?;
    let before = shows(&desk.store, &tasks).await?;
    without_lines(&desk).await?;
    let old = whole(&desk.file).await?;
    assert!(!old.1.contains_key("lines"));
    desk.restart().await?;
    let now = whole(&desk.file).await?;
    assert_eq!(now.0, made.0);
    for (table, rows) in &made.1 {
        // It only says that a page has to read these again.
        if table != "changes" && table != "sqlite_sequence" {
            assert_eq!(&now.1[table], rows, "{table}");
        }
    }
    let lines: Vec<(String, String, i64)> =
        sqlx::query_as("SELECT id, task, number FROM lines ORDER BY rowid")
            .fetch_all(&desk.raw)
            .await?;
    let one_each = [&begun, &sent].map(|task| (format!("{task}-1"), task.clone(), 1));
    assert_eq!(lines, one_each);
    let others = |made: &BTreeMap<String, String>| -> BTreeMap<String, String> {
        let made = made
            .iter()
            .filter(|(_, sql)| !sql.starts_with("CREATE TABLE"));
        made.map(|(name, sql)| (name.clone(), sql.clone()))
            .collect()
    };
    assert_eq!(
        others(&now.2),
        others(&made.2),
        "they are made like new ones"
    );
    assert_eq!(shows(&desk.store, &tasks).await?, before);

    // What was accepted goes on from there, and what was sent goes nowhere a second time.
    let again = desk
        .store
        .send(tap(), &sent, &sending(&result, "base"), (None, None));
    assert!(!matches!(again.await?, orchard_store::Tapped::Done(_)));
    assert_eq!(desk.phases(&begun).await?[0].3, Some(first));
    desk.accept_all(&begun).await?;
    Ok(())
}

#[tokio::test]
async fn nothing_that_becomes_of_one_change_touches_another() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Alarms").await?;
    // The owner can only go on without what reads.
    sqlx::query("UPDATE phases SET read_only=1 WHERE position>1")
        .execute(&desk.raw)
        .await?;
    desk.another_change(&task).await?;
    let first = desk.accept(&task, 0).await?;
    let verified = desk.accept(&task, 1).await?;
    // The second one begins at its own first step, not from the work of the first one.
    let handed = done(desk.start(&task, 3).await?);
    desk.finish(&handed).await?;
    let other = desk.accept(&task, 4).await?;
    let results = async || -> Result<Vec<bool>> {
        let phases = desk.phases(&task).await?;
        Ok(phases.iter().map(|phase| phase.3.is_some()).collect())
    };
    assert_eq!(results().await?, [true, true, false, true, true, false]);

    // Work of the first one is opened again. That undoes what was built on it, and nothing else.
    let of_verify = desk.phases(&task).await?.remove(1).0;
    let undoes = Undoes {
        publication: 1,
        results: &[verified],
        saves: &[(of_verify, 1)],
        ..Undoes::default()
    };
    done(desk.store.reopen(tap(), &first, undoes, "Again").await?);
    assert_eq!(results().await?, [false, false, false, true, true, false]);
    let last = done(desk.start(&task, 5).await?);
    desk.finish(&last).await?;
    let whole: Vec<(String, String)> =
        sqlx::query_as("SELECT line, result FROM task_results WHERE task=?")
            .bind(&task)
            .fetch_all(&desk.raw)
            .await?;
    assert_eq!(whole.len(), 1, "one of two is whole");
    assert_eq!(whole[0].0, format!("{task}-2"));
    assert_ne!(whole[0].1, other);

    // The owner goes on without the rest of the first one.
    desk.accept(&task, 0).await?;
    let rest = desk.store.task("home", &task).await?.unwrap().rest.unwrap();
    assert_eq!(rest.phases.len(), 2);
    done(desk.store.leave_out(tap(), &task, &rest).await?);
    let status = desk.phases(&task).await?;
    let status: Vec<_> = status.iter().map(|phase| phase.1).collect();
    let (done, out) = (Status::Done, Status::LeftOut);
    assert_eq!(status, [done, out, out, done, done, done]);
    Ok(())
}

/// The data itself refuses it, whatever asks for that.
#[tokio::test]
async fn no_step_and_no_pull_request_is_of_a_change_of_another_task() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Alarms").await?;
    let other = desk.ready("Colors").await?;
    let result = desk.accept_all(&task).await?;
    let step = |line: &str| {
        format!(
            "INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,line)
            SELECT space,'x',project,task,9,'','','',0,'[]',{line} FROM phases
            WHERE task='{task}' AND position=1"
        )
    };
    let sent = |line: &str| {
        format!(
            "INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,parent,
                files,author,title,text,credit,at,sent_by,commit_id,state,line)
            VALUES ('home','x','{task}','{result}','github','','',0,'','','','','','','','',1,'','',
                'sending',{line})"
        )
    };
    let wish = |line: &str| {
        format!(
            "INSERT INTO create_wishes(space,id,task,phase,generation,by,input,why,how,turn,at,line)
            SELECT space,'x',task,id,1,'agent','{{}}','','',1,1,{line} FROM phases
            WHERE task='{task}' AND position=1"
        )
    };
    let own = format!("'{task}-1'");
    for wrong in ["NULL".to_owned(), format!("'{other}-1'"), "'gone'".into()] {
        for sql in [step(&wrong), sent(&wrong), wish(&wrong)] {
            let refused = sqlx::query(&sql).execute(&desk.raw).await.unwrap_err();
            assert!(
                refused.to_string().contains("one change of its task"),
                "{refused}: {sql}"
            );
        }
    }
    desk.another_change(&task).await?;
    let second = format!("'{task}-2'");
    assert!(
        sqlx::query(&sent(&second))
            .execute(&desk.raw)
            .await
            .is_err()
    );
    assert!(
        sqlx::query(&wish(&second))
            .execute(&desk.raw)
            .await
            .is_err()
    );
    for sql in [step(&own), sent(&own), wish(&own)] {
        sqlx::query(&sql).execute(&desk.raw).await?;
    }
    Ok(())
}
