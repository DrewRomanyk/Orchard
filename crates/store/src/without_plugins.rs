//! The step to the version that starts agents only by itself. Until then a program of another product
//! could do it, a plugin, once the owner had said yes to it and to each of its accounts.

use sqlx::{Executor, Result, SqliteConnection};

use crate::{
    runs::{Ending, LogKind, Reason, add_lines, close_run_for},
    who_accepts::end_with_account,
    workers::Worker,
};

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
///
/// Its runs end here too. Such an agent can work on and still has its token, so there may be no moment, and
/// no failure of a later step, in which it still saves for a run that the owner is asked to look for.
pub(crate) async fn end_every_yes(tx: &mut SqliteConnection) -> Result<()> {
    let had_any = "SELECT EXISTS (SELECT 1 FROM plugins) OR EXISTS (SELECT 1 FROM plugin_accounts)
        OR EXISTS (SELECT 1 FROM plugin_runs)";
    // Most data never had one, and then the step leaves no trace in it.
    if !sqlx::query_scalar::<_, bool>(had_any)
        .fetch_one(&mut *tx)
        .await?
    {
        return Ok(());
    }
    let accounts: Vec<(String, String)> =
        sqlx::query_as("SELECT space,account FROM plugin_accounts ORDER BY space,account")
            .fetch_all(&mut *tx)
            .await?;
    for (space, account) in accounts {
        let why = "The Lead's account ran through a plugin, and Orchard starts agents only by itself \
                   now.";
        end_with_account(tx, &space, &account, why).await?;
    }
    for ends in [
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
    ] {
        tx.execute(ends).await?;
    }
    let accounts = format!(
        "UPDATE accounts SET balanced=0, budget='not_set', choice=choice+1
        WHERE {THEIRS} AND (balanced OR budget<>'not_set')"
    );
    tx.execute(&*accounts).await?;
    let at_work: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT space,phase,generation FROM workers JOIN plugin_runs USING(space,phase,generation)
        WHERE state='active' ORDER BY space,phase",
    )
    .fetch_all(&mut *tx)
    .await?;
    for (space, phase, generation) in at_work {
        let worker = Worker {
            space,
            phase,
            generation,
        };
        let why = "Orchard stopped while this was running.";
        if close_run_for(tx, &worker, Ending::Lost, Some(Reason::Lost), why, None).await? {
            add_lines(tx, &worker, &[(LogKind::Problem, why).into()]).await?;
        }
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
            VALUES ('s','open',1,'fenced',0,0,0), ('s','over',1,'fenced',0,0,1),
                ('s','left',1,'active',0,0,0), ('s','mine',1,'active',0,0,0);
        INSERT INTO runs(space,phase,generation,account,publication,base)
            VALUES ('s','left',1,'theirs',1,''), ('s','mine',1,'own',1,'');
        INSERT INTO plugin_runs(space,phase,generation,plugin,run,go_at) VALUES ('s','left',1,'g','r','then');
        INSERT INTO unproven_ends(space,phase,generation,accepted_at,why)
            VALUES ('s','open',1,'then',''), ('s','over',1,'then','');
        PRAGMA user_version = 73";

    /// What still counts, and for whom.
    const COUNTS: [(&str, &str); 13] = [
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
        ("SELECT phase FROM workers WHERE state='active'", "mine"),
        (
            "SELECT phase||' '||ending||' '||reason||' '||detail FROM runs WHERE ending IS NOT NULL",
            "left lost lost Orchard stopped while this was running.",
        ),
        (
            "SELECT phase||' '||text FROM log_lines",
            "left Orchard stopped while this was running.",
        ),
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
}
