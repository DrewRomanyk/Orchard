//! `prepare <new folder>` plays the demo to its end, through the Host's own operations and with
//! stand-ins, and leaves the project, the scripts and the Host's data there. The browser tests
//! start from copies of it.
//!
//! The data names the project's folder, so a copy only works at the place where it was made.

use std::{env, error::Error, path::Path, sync::Arc, time::Duration};

use orchard_host::{
    Files, Host, Limits, Settings,
    data::DataFolder,
    desk::{OwnerDesk, Reply},
    orchard::{Demo, Options, Orchard},
    own_parts,
    types::{CheckState, Lead, LeadStatus, PhaseStatus, Refusal},
};
use tokio::{
    sync::oneshot,
    time::{sleep, timeout},
};

const OWNER: &str = "Drew";
/// A busy computer may need long.
const LONGEST: Duration = Duration::from_secs(120);

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let folder = env::args_os().nth(1).ok_or("prepare <new folder>")?;
    let path = env::var("PATH")?;
    // Cargo puts an example one folder below the programs.
    let own = env::current_exe()?.canonicalize()?;
    let folder_of_programs = own.ancestors().nth(2).ok_or("This is not in `target`.")?;
    let program = folder_of_programs.join("orchard").canonicalize()?;
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2);
    let (own, _) = own_parts::beside(&program, repository.unwrap_or(folder_of_programs))?;

    let demo = Demo::at(Path::new(&folder), &path)?;
    let data = DataFolder::open(&demo.data())?;
    let key = data.host_key()?;
    let options = Options {
        data: data.path().into(),
        program,
        packs: vec![own.join("packs")],
        bundles: vec![],
        runners: vec![],
        room_proxy: None,
        own_pack: own.join("packs/orchard"),
        run_checks: own.join("extensions/run-checks"),
        own_kinds: demo.own_kinds(),
        path,
        stand_in: Some(demo.scripts()),
        demo: Some(demo.repository()),
    };
    let settings = Settings {
        port: 0,
        owner: OWNER.into(),
        files: Files::standard()?,
        limits: Limits::default(),
        key: key.clone(),
        demo: true,
    };
    let orchard = Orchard::open(options).await.map_err(words)?;
    let host = Host::bind(settings, Arc::new(orchard.clone())).await?;
    orchard.begin(&host, key).await.map_err(words)?;

    let (stop, stopped) = oneshot::channel::<()>();
    let host = tokio::spawn(host.run(async {
        let _ = stopped.await;
    }));
    let played = async {
        orchard.play(&demo.repository(), OWNER).await?;
        rest(&orchard).await
    };
    let played = timeout(LONGEST, played).await;
    let _ = stop.send(());
    let answered = host.await?;
    let closed = orchard.close(Duration::from_secs(20)).await;
    played
        .map_err(|_| "The stand-ins took too long.")?
        .map_err(words)?;
    if !(answered && closed) {
        return Err("Something was still running at the end.".into());
    }
    Ok(())
}

fn words(refusal: Refusal) -> String {
    refusal.message
}

/// Returns once nothing has worked for a while. Between two looks a check or the Lead can begin.
async fn rest(orchard: &Orchard) -> Reply<()> {
    let mut quiet = 0;
    while quiet < 5 {
        sleep(Duration::from_millis(200)).await;
        quiet = if works(orchard).await? { 0 } else { quiet + 1 };
    }
    Ok(())
}

async fn works(orchard: &Orchard) -> Reply<bool> {
    for project in orchard.projects().await? {
        let busy = |lead: &Lead| lead.status == LeadStatus::Working || !lead.waiting.is_empty();
        if project.lead.as_ref().is_some_and(busy) {
            return Ok(true);
        }
    }
    for task in orchard.tasks().await? {
        for phase in orchard.task(&task.id).await?.phase_details {
            let unfinished = [CheckState::Waiting, CheckState::Running];
            if phase.status == PhaseStatus::Working
                || phase.checks.iter().any(|c| unfinished.contains(&c.state))
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
