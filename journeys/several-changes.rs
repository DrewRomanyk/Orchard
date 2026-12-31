// Guards data, rights: each change of a task keeps its own work, and no old yes counts for more
// Runs with: data, rights
// In Orchard: yes
//! One task can have several changes. Each has steps, an accepted result and a pull request of its own,
//! and nothing that becomes of one changes another. A task from before has one.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{phase::Status, question::State};
use orchard_store::{
    NewSending, Order, Refusal, SendingState, Stood, Store, Tapped, There, Undoes, UpstreamView,
};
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
/// indexes, views and triggers that knew nothing of a change. Another build can have left some of it: then
/// only these tables have no `line`, the others say nothing in it, and the changes themselves are gone or not.
async fn without_lines(
    desk: &Desk,
    missing: &[&str],
    no_changes: bool,
    version: i64,
) -> Result<()> {
    let options = SqliteConnectOptions::new().filename(&desk.file);
    let options = options
        .foreign_keys(false)
        .pragma("legacy_alter_table", "ON");
    let mut one = options.connect().await?;
    let mut gone: String = TABLES
        .iter()
        .map(|table| match missing.contains(table) {
            true => format!("ALTER TABLE {table} DROP COLUMN line;"),
            // This is no news of a task either.
            false => {
                format!("DROP TRIGGER IF EXISTS {table}_update; UPDATE {table} SET line=NULL;")
            }
        })
        .collect();
    if version < 97 {
        gone += "DROP TRIGGER sending_result_changed; DROP TABLE sending_results;";
    }
    if version < 99 {
        gone += "DROP TABLE request_checks; DROP TABLE request_waits;
            ALTER TABLE beforehand DROP COLUMN request_checks;
            ALTER TABLE beforehand DROP COLUMN request_stop;
            ALTER TABLE result_decisions DROP COLUMN not_run;";
    }
    if version < 98 {
        gone += "DROP TABLE check_looks; ALTER TABLE beforehand DROP COLUMN checks_accept;";
    }
    if no_changes {
        gone += "DROP TABLE lines;";
    }
    sqlx::raw_sql(&format!(
        "{} {gone} PRAGMA user_version = {};",
        include_str!("one-change-each.sql"),
        version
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

const TABLES: [&str; 3] = ["phases", "sendings", "create_wishes"];

#[tokio::test]
async fn a_task_from_before_is_one_change_with_its_yes_unchanged() -> Result<()> {
    for version in [95, 96, 97, 98, 99] {
        goes_on_without(&TABLES, true, version).await?;
    }
    Ok(())
}

/// Data of another build can have some of this already. What is missing is filled as if all of it was.
#[tokio::test]
async fn data_that_knows_only_some_of_it_is_the_same_afterwards() -> Result<()> {
    for some in 0..8 {
        let missing = (0..3).filter(|at| some & (1 << at) != 0);
        let missing: Vec<_> = missing.map(|at| TABLES[at]).collect();
        for no_changes in [true, false] {
            // With nothing missing there is nothing to do, and with all of it that is the test above.
            if (some, no_changes) != (0, false) && (some, no_changes) != (7, true) {
                println!("without {missing:?} and the changes: {no_changes}");
                goes_on_without(&missing, no_changes, orchard_store::VERSION - 1).await?;
            }
        }
    }
    Ok(())
}

async fn goes_on_without(missing: &[&str], no_changes: bool, version: i64) -> Result<()> {
    let mut desk = Desk::open().await?;
    let begun = desk.ready("Begun").await?;
    let first = desk.accept(&begun, 0).await?;
    let sent = desk.ready("Sent").await?;
    let result = desk.accept_all(&sent).await?;
    // The owner's yes of now is for this pull request alone.
    let raw =
        "INSERT INTO create_wishes(space,id,task,phase,generation,by,input,why,how,state,turn,at,
            ended_by,ended_at,line)
        SELECT 'home',?1,p.task,p.id,1,'agent','{}','','gh',?2,1,1,iif(?2='open',NULL,'owner'),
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
            'Kim','Alarms','','',1,'owner','sent','sending',?1||'-1')";
    let row = sqlx::query(row).bind(&sent).bind(&result);
    row.execute(&desk.raw).await?;
    desk.store.sent("home", ("s1", 1), &state, there).await?;

    // Whoever designs builds nothing, so this step is of no change.
    let designs = "INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,
            part_of,designs)
        SELECT space,'designs',project,id,90,'Design','','',1,'[]','Design',1 FROM tasks WHERE id=?";
    let designs = sqlx::query(designs).bind(&begun);
    designs.execute(&desk.raw).await?;

    sqlx::query(
        "INSERT INTO still_resting(space,task,artifact,at,result,line,asked)
        VALUES ('home',?1,'',11,?2,?1||'-1','[\"\"]'),('home',?1,'pr',11,NULL,'','[]')",
    )
    .bind(&begun)
    .bind(&first)
    .execute(&desk.raw)
    .await?;
    let tasks = [&begun, &sent];
    if version < 97 {
        sqlx::query("DELETE FROM sending_results")
            .execute(&desk.raw)
            .await?;
    }
    let made = whole(&desk.file).await?;
    let before = shows(&desk.store, &tasks).await?;
    without_lines(&desk, missing, no_changes, version).await?;
    let old = whole(&desk.file).await?;
    assert_eq!(!old.1.contains_key("lines"), no_changes);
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
    let place = UpstreamView {
        host: "github.com".into(),
        repository: "tide/timer".into(),
        branch: "main".into(),
        opens: None,
    };
    let place = (desk.store).set_upstream(tap(), &desk.project, Some(&place), None);
    done(place.await?);
    let sends = async |task: &str, result: &str| {
        let new = sending(result, "base");
        desk.store.send(tap(), task, &new, (None, None)).await
    };
    let again = sends(&sent, &result).await?;
    assert!(matches!(again, Tapped::Refused(Refusal::Outdated)));
    assert_eq!(desk.phases(&begun).await?[0].3, Some(first));
    desk.accept(&begun, 1).await?;
    let last = desk.accept(&begun, 2).await?;
    done(sends(&begun, &last).await?);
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
    // A page that shows work of the first one before a step of the second one is wrong.
    let next = desk.phases(&task).await?.remove(3).0;
    let shows = std::slice::from_ref(&first);
    let order_of_now = Order {
        plan: desk.plan(&task).await?.version,
        ..order()
    };
    let wrong = (desk.store).start(tap(), &next, "base", shows, &[], order_of_now);
    assert!(matches!(wrong.await?, Tapped::Refused(Refusal::Outdated)));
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
    let (over, out) = (Status::Done, Status::LeftOut);
    assert_eq!(status, [over, out, out, over, over, over]);
    // What is still to do of the second one is not left out with that, and opening it again needs no word
    // about the first one.
    let undoes = Undoes {
        publication: 1,
        ..Undoes::default()
    };
    done(
        desk.store
            .reopen(tap(), &whole[0].1, undoes, "Again")
            .await?,
    );
    let now = desk.phases(&task).await?;
    assert_eq!((now[1].1, now[2].1), (out, out));
    assert_ne!(now[5].1, out);
    Ok(())
}

/// The commit that the work on a change began at, also once the one before it is accepted.
#[tokio::test]
async fn each_change_has_a_beginning_of_its_own() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Alarms").await?;
    desk.another_change(&task).await?;
    for position in 0..3 {
        desk.accept(&task, position).await?;
    }
    let facts = async || -> Result<(Option<String>, Option<String>)> {
        let sql = "SELECT base, task_began FROM phase_facts WHERE task=? AND position=4";
        let facts = sqlx::query_as(sql).bind(&task);
        facts.fetch_one(&desk.raw).await
    };
    assert_eq!(
        facts().await?,
        (None, None),
        "it builds on no accepted step"
    );
    done(desk.start_from(&task, 3, "later").await?);
    assert_eq!(facts().await?, (None, Some("later".into())));
    Ok(())
}

/// Opening a change again closes the questions of its own later steps, which the page named.
#[tokio::test]
async fn a_change_that_is_done_again_undoes_nothing_of_a_later_one() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Alarms").await?;
    desk.another_change(&task).await?;
    let first = desk.accept(&task, 0).await?;
    let question = desk.ask_in(&task, 3).await?;
    let undoes = Undoes {
        publication: 1,
        ..Undoes::default()
    };
    done(desk.store.reopen(tap(), &first, undoes, "Again").await?);
    let question = desk.store.request("home", &question).await?.unwrap();
    assert_eq!(question.state, State::Open);

    // The same for a step that is off since. It counts again as it is, should somebody switch it on.
    let task = desk.ready("Colors").await?;
    desk.another_change(&task).await?;
    let first = desk.accept(&task, 0).await?;
    desk.accept(&task, 3).await?;
    let checked = desk.accept(&task, 4).await?;
    let off = "INSERT INTO optional_parts(space,task,part,name)
        SELECT space,task,'step',name FROM phases WHERE task=? AND position=5";
    let off = sqlx::query(off).bind(&task).execute(&desk.raw).await?;
    assert_eq!(off.rows_affected(), 1);
    let undoes = Undoes {
        publication: 1,
        ..Undoes::default()
    };
    done(desk.store.reopen(tap(), &first, undoes, "Again").await?);
    let undone: bool = sqlx::query_scalar("SELECT superseded FROM results WHERE id=?")
        .bind(&checked)
        .fetch_one(&desk.raw)
        .await?;
    assert!(!undone);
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
    // Its result and its change fit, and only the task does not.
    let to_other = sent(&own).replacen(&format!("'{task}'"), &format!("'{other}'"), 1);
    assert!(sqlx::query(&to_other).execute(&desk.raw).await.is_err());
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

    // Nor does what is there go to another one later, not even within its task.
    let of_second = desk.phases(&task).await?.remove(3).0;
    let foreign = desk.accept(&other, 0).await?;
    for wrong in ["NULL".to_owned(), format!("'{other}-1'"), second.clone()] {
        for table in ["phases", "sendings", "create_wishes"] {
            let sql = format!("UPDATE {table} SET line={wrong} WHERE id='x'");
            let refused = sqlx::query(&sql).execute(&desk.raw).await.unwrap_err();
            assert!(
                refused.to_string().contains("one change of"),
                "{refused}: {sql}"
            );
        }
    }
    for sql in [
        format!("UPDATE phases SET line='{task}-2', designs=1 WHERE id='x'"),
        "UPDATE phases SET line=NULL, designs=1, read_only=1 WHERE id='x'".to_owned(),
        format!("UPDATE phases SET task='{other}' WHERE id='x'"),
        format!("UPDATE sendings SET task='{other}' WHERE id='x'"),
        format!("UPDATE sendings SET result='{foreign}' WHERE id='x'"),
        format!("UPDATE results SET phase='{of_second}' WHERE id='{result}'"),
        format!("UPDATE create_wishes SET phase='{of_second}' WHERE id='x'"),
        format!("UPDATE lines SET task='{other}', number=9 WHERE id='{task}-1'"),
        format!("UPDATE lines SET id='y' WHERE id='{task}-1'"),
        format!("DELETE FROM lines WHERE id='{task}-1'"),
    ] {
        let refused = sqlx::query(&sql).execute(&desk.raw).await.unwrap_err();
        assert!(refused.to_string().contains("change"), "{refused}: {sql}");
    }

    // Each change has one wish that is open.
    desk.accept(&task, 3).await?;
    let more = |line: &str, position: i64| {
        let wish = wish(line).replace("'x'", "'y'");
        wish.replace("position=1", &format!("position={position}"))
    };
    let twice = sqlx::query(&more(&own, 1)).execute(&desk.raw).await;
    assert!(twice.unwrap_err().to_string().contains("UNIQUE"));
    sqlx::query(&more(&second, 4)).execute(&desk.raw).await?;
    Ok(())
}
