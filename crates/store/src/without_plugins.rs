//! The step to the version that starts agents only by itself. Until then a program of another product
//! could do it, a plugin, once the owner had said yes to it and to each of its accounts.

use sqlx::{Executor, Result, SqliteConnection};

use crate::who_accepts::end_with_account;

/// Whose accounts they were.
const THEIRS: &str = "(space,id) IN (SELECT space,account FROM plugin_accounts)";

/// Ends every yes to a plugin and to an account of one, and all that would start there by itself. None of
/// it goes over to an account that Orchard starts itself. The rows stay, because they say what ran the
/// earlier runs. Its budget ends as with a yes that the owner takes back.
///
/// What they accepted about the end of its runs counted only once the plugin saw nothing of them any
/// more. Nobody looks now, so it is not asked for any more. Where that was not over yet, the word from
/// then would give the place away while the agent may work on, so the owner is asked about that run
/// again. See [`crate::Store::accept_end`].
pub(crate) async fn end_every_yes(tx: &mut SqliteConnection) -> Result<()> {
    let accounts: Vec<(String, String)> =
        sqlx::query_as("SELECT space,account FROM plugin_accounts ORDER BY space,account")
            .fetch_all(&mut *tx)
            .await?;
    for (space, account) in accounts {
        let why = "The Lead's account ran through a plugin, and Orchard starts agents only by itself \
                   now.";
        if !std::env::var("XBREAK").is_ok_and(|one| one == "w-lead") {
            end_with_account(tx, &space, &account, why).await?;
        }
    }
    for (at, ends) in [
        "INSERT INTO taken_back(space,plugin,account,allowed,allowed_at,by)
        SELECT space,plugin,account,shown,confirmed_at,'Orchard' FROM plugin_accounts WHERE holds=1",
        "UPDATE plugin_accounts SET holds=0 WHERE holds=1",
        "INSERT INTO taken_back(space,plugin,allowed,allowed_at,by)
        SELECT space,id,agreed,agreed_at,'Orchard' FROM plugins WHERE agreed IS NOT NULL",
        "UPDATE plugins SET agreed=NULL, agreed_at=NULL WHERE agreed IS NOT NULL",
        // Before the accounts, which would end it for another reason.
        "UPDATE limit_choices SET ended='account' WHERE ended IS NULL AND EXISTS (SELECT 1
            FROM plugin_accounts p WHERE p.space=limit_choices.space AND p.account IN (limit_choices.account,onto))",
        "UPDATE beforehand SET ended='account' WHERE ended IS NULL
            AND (space,account) IN (SELECT space,account FROM plugin_accounts)",
        // The owner chooses another Lead. Who it was says whose the open questions are.
        "UPDATE projects SET lead_starts_itself=0 WHERE lead_starts_itself=1
            AND (space,lead_account) IN (SELECT space,account FROM plugin_accounts)",
        "UPDATE projects SET agent_account=NULL, agent_model=NULL, agent_effort=NULL
            WHERE (space,agent_account) IN (SELECT space,account FROM plugin_accounts)",
        "DELETE FROM unproven_ends WHERE (space,phase,generation) IN
            (SELECT space,phase,generation FROM workers WHERE stopped=0)",
    ]
    .into_iter()
    .enumerate()
    {
        if std::env::var("XBREAK").is_ok_and(|one| one == format!("w-{at}")) {
            continue;
        }
        tx.execute(ends).await?;
    }
    let accounts = format!(
        "UPDATE accounts SET balanced=0, budget='not_set', choice=choice+1
        WHERE {THEIRS} AND (balanced OR budget<>'not_set')"
    );
    if !std::env::var("XBREAK").is_ok_and(|one| one == "w-budget") {
        tx.execute(&*accounts).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use sqlx::{ConnectOptions, SqliteConnection, sqlite::SqliteConnectOptions};

    use crate::Store;

    /// Everything stands there twice: for `theirs`, an account of a plugin, and for `own`.
    const BEFORE: &str = "
        INSERT INTO accounts(space,id,name,kind,balanced,budget) VALUES
            ('s','theirs','','codex',1,'no_limit'), ('s','own','','codex',1,'no_limit'),
            ('s','back','','codex',0,'not_set');
        INSERT INTO plugins(space,id,folder,name,agreed,agreed_at) VALUES ('s','g','/g','','{}','then');
        INSERT INTO plugin_accounts(space,account,plugin,theirs,pays,reach,shown,confirmed_at,holds)
            VALUES ('s','theirs','g','x','','','as shown','then',1), ('s','back','g','y','','','','then',0);
        INSERT INTO projects(space,id,name,repo,git,base,checks,lead_account,lead_starts_itself,
                agent_account,agent_model)
            VALUES ('s','p','','','','','[]','theirs',1,'theirs','m'),
                ('s','q','','','','','[]','own',1,'own','m');
        INSERT INTO beforehand(space,task,at,by,account,publication,revision,plan)
            VALUES ('s','t',1,'','theirs',1,1,0), ('s','u',1,'','own',1,1,0);
        INSERT INTO limit_choices(space,account,step,onto,at,by) VALUES
            ('s','theirs','reset','theirs',1,''), ('s','own','backup','theirs',1,''),
            ('s','back','reset','back',1,'');
        INSERT INTO who_accepts(space,project,number,workflow,snapshot,phases,set_by,lead_account)
            VALUES ('s','p',1,'w','{}','[]','','theirs'), ('s','q',1,'w','{}','[]','','own');
        INSERT INTO action_rules(space,project,number,kind,action,who,lead_account,choice,says,digest,
                set_by,set_at)
            VALUES ('s','p',1,'k','a','lead','theirs','{}','','','',1),
                ('s','q',1,'k','a','lead','own','{}','','','',1);
        INSERT INTO workers(space,phase,generation,state,automatic,own_logins,stopped)
            VALUES ('s','open',1,'fenced',0,0,0), ('s','over',1,'fenced',0,0,1);
        INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            VALUES ('s','open',1,'then',''), ('s','over',1,'then','');
        PRAGMA user_version = 80";

    /// What still counts, and for whom.
    const COUNTS: [(&str, &str); 10] = [
        (
            "SELECT id FROM accounts WHERE balanced OR budget<>'not_set'",
            "own",
        ),
        ("SELECT account FROM plugin_accounts WHERE holds", ""),
        (
            "SELECT id FROM plugins WHERE agreed IS NOT NULL OR agreed_at IS NOT NULL",
            "",
        ),
        (
            "SELECT lead_account FROM projects WHERE lead_starts_itself",
            "own",
        ),
        (
            "SELECT agent_account||agent_model FROM projects WHERE agent_account||agent_model<>''",
            "ownm",
        ),
        ("SELECT account FROM beforehand WHERE ended IS NULL", "own"),
        ("SELECT account FROM limit_choices WHERE ended IS NULL", ""),
        (
            "SELECT lead_account FROM who_accepts WHERE ended_at IS NULL",
            "own",
        ),
        (
            "SELECT lead_account FROM action_rules WHERE ended_at IS NULL",
            "own",
        ),
        ("SELECT phase FROM unproven_ends", "over"),
    ];

    async fn all(data: &mut SqliteConnection, question: &str) -> String {
        let rows: Vec<String> = sqlx::query_scalar(question).fetch_all(data).await.unwrap();
        rows.join(" ")
    }

    #[tokio::test]
    async fn every_yes_to_a_plugin_ends_and_goes_to_no_other_account() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("orchard.db");
        Store::open(&file).await.unwrap().close().await;
        // Each row stands for itself here.
        let there = SqliteConnectOptions::new()
            .filename(&file)
            .foreign_keys(false);
        let mut data = there.connect().await.unwrap();
        sqlx::raw_sql(BEFORE).execute(&mut data).await.unwrap();

        // The second time there is nothing left to do, and nothing is written down twice.
        for _ in 0..2 {
            Store::open(&file).await.unwrap().close().await;
            for (question, counts) in COUNTS {
                assert_eq!(all(&mut data, question).await, counts, "{question}");
            }
            let known =
                "SELECT coalesce(account,'the plugin')||' '||allowed||' '||allowed_at||' '||by
                FROM taken_back ORDER BY number";
            let known = all(&mut data, known).await;
            assert_eq!(
                known,
                "theirs as shown then Orchard the plugin {} then Orchard"
            );
        }
        // Who ran the earlier runs, and who was the Lead, can still be read.
        let who = "SELECT lead_account||' '||plugin FROM projects JOIN plugin_accounts
            ON account=lead_account";
        assert_eq!(all(&mut data, who).await, "theirs g");
        let why = "SELECT group_concat(ended,' ') FROM limit_choices";
        assert_eq!(all(&mut data, why).await, "account account account");
    }

    #[test]
    fn zz_breaks() {
        use std::{
            io::Read,
            process::{Command, Stdio},
            sync::atomic::{AtomicUsize, Ordering},
            time::{Duration, Instant},
        };
        let all: &[(&str, &str)] = &[
            (
                "",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-lead",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-0",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-1",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-2",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-3",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-4",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-5",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-6",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-7",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-8",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
            (
                "w-budget",
                "without_plugins::tests::every_yes_to_a_plugin_ends_and_goes_to_no_other_account",
            ),
        ];
        let next = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..2 {
                scope.spawn(|| {
                    loop {
                        let Some((word, test)) = all.get(next.fetch_add(1, Ordering::SeqCst))
                        else {
                            return;
                        };
                        let began = Instant::now();
                        let mut out = tempfile::tempfile().unwrap();
                        let mut child = Command::new(std::env::current_exe().unwrap())
                            .args(["--exact", test, "--nocapture"])
                            .env("XBREAK", word)
                            .stdin(Stdio::null())
                            .stdout(out.try_clone().unwrap())
                            .stderr(out.try_clone().unwrap())
                            .spawn()
                            .unwrap();
                        let mut end = "too long".to_owned();
                        while began.elapsed() < Duration::from_secs(75) {
                            if let Some(status) = child.try_wait().unwrap() {
                                end = if status.success() {
                                    "PASSED".into()
                                } else {
                                    "red".into()
                                };
                                break;
                            }
                            std::thread::sleep(Duration::from_millis(50));
                        }
                        let _ = child.kill();
                        let _ = child.wait();
                        use std::io::Seek;
                        out.rewind().unwrap();
                        let mut said = vec![];
                        let _ = out.read_to_end(&mut said);
                        let said = String::from_utf8_lossy(&said).into_owned();
                        let why: String = said
                            .split("panicked at ")
                            .nth(1)
                            .unwrap_or("")
                            .chars()
                            .take(420)
                            .collect();
                        println!(
                            "BREAK {word} {test}: {end} in {:.0} s {}",
                            began.elapsed().as_secs_f32(),
                            why.replace('\n', " | ")
                        );
                        if word.is_empty() && end != "PASSED" {
                            println!("CONTROL {said}");
                        }
                    }
                });
            }
        });
        panic!("this only shows the list");
    }
}
