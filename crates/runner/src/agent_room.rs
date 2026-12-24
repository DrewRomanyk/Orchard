//! A closed room around the program of a plugin, held by a guard of Orchard's own. See the README
//! of the runner contract for what belongs in it.

use std::{
    collections::BTreeMap,
    env, fs, io,
    path::{Path, PathBuf},
    sync::mpsc::Receiver,
    time::Duration,
};

use crate::{
    adapter::{Ending, Exit, LineKind, LogLine, Reader, Stream},
    contract::{NoAnswer, RoomPlan},
    error::{Error, Result, failed, refused},
    group::{Recorded, Seen, Stopped},
    guard::{HOLDS, stop_guarded},
    in_room::environment,
    private::RunFolder,
    run::{Event, GuardCommand, Launch, Run, Waiting},
    sandbox::{Sandbox, text},
};

/// Which process guards the room, in the run's private folder. Written before anything starts.
const RECORD: &str = "room.json";

/// What one room is made of. All paths are real ones.
pub struct Needs<'a> {
    pub plan: &'a RoomPlan,
    /// What the owner agreed to.
    pub confirmed: &'a RoomPlan,
    /// Orchard's own folders and those of the other plugins.
    pub closed: &'a [&'a Path],
    pub run: &'a RunFolder,
    /// The worker's own.
    pub folder: &'a Path,
    pub scratch: &'a Path,
    /// What the plugin prepared as the home folder of the program.
    pub home: &'a Path,
    /// What this run may read besides: its tools, and the file with its token.
    pub readable: &'a [PathBuf],
}

/// That this computer can build such rooms.
#[derive(Debug, Clone)]
pub struct AgentRoom(Sandbox);

impl AgentRoom {
    /// Builds one, and refuses with one reason if that does not work. `private` is Orchard's private
    /// folder.
    pub fn try_out(private: &Path) -> Result<Self> {
        Sandbox::for_agents(private).map(Self)
    }

    /// Looks at everything again and starts the room. `helper` is how to run
    /// [`crate::in_room::main`], such as `orchard room`. Whatever comes of it, [`end_room`] says
    /// afterwards whether something is left.
    pub fn start(
        &self,
        needs: &Needs<'_>,
        guard: &GuardCommand,
        helper: &GuardCommand,
    ) -> Result<(Run, Receiver<Event>)> {
        let Needs { plan, run, .. } = needs;
        let home = env::home_dir().and_then(|home| fs::canonicalize(home).ok());
        let Some(home) = home else {
            return refused("Orchard does not know the owner's home folder");
        };
        let why = |error| match error {
            NoAnswer::Contradiction(why) => Error::Refused(format!("Not into a room: {why}")),
            _ => Error::Refused("Nobody can tell what is in this room".into()),
        };
        plan.check(&home, needs.closed, Some(needs.confirmed))
            .map_err(why)?;
        plan.check_disk().map_err(why)?;

        if !plan.servers.is_empty() {
            return refused("Orchard cannot let a room reach a server yet");
        }

        let program = helper.program.canonicalize()?;
        let readable = plan.readable.iter().map(|path| Path::new(&**path));
        let readable = readable.chain(needs.readable.iter().map(PathBuf::as_path));
        let readable = readable.chain([Path::new(&*plan.program), &program]);
        let writable = [needs.folder, needs.scratch, needs.home];
        // The run's own come last, so they win. Sorted, so none covers one inside it.
        let shown: BTreeMap<&Path, &str> = readable
            .map(|path| (path, "--ro-bind"))
            .chain(writable.map(|path| (path, "--bind")))
            .collect();
        let shown: Vec<_> = shown.into_iter().map(|(path, how)| (how, path)).collect();
        let (bwrap, mut args, made_of) = self.0.around_agent(&shown, needs.folder)?;
        let made_of = serde_json::to_string(&made_of);
        let made_of = made_of.or_else(|_| refused("Every path must be plain text"))?;
        args.push(text(&program)?);
        args.extend(helper.args.iter().cloned());
        args.extend([made_of, plan.program.to_string()]);
        args.extend(plan.args.iter().map(|word| word.to_string()));
        let launch = Launch {
            program: bwrap,
            args,
            env: environment(&text(needs.home)?),
            folder: needs.folder.into(),
            stdin: None,
        };

        let mut guard = guard.clone();
        guard.args.push(HOLDS.into());
        let waiting = Waiting::start(&guard, &run.guard_record())?;
        let recorded = serde_json::to_vec(waiting.recorded());
        let recorded = recorded.or_else(|_| failed("The guard has no number"))?;
        run.write(RECORD, &recorded)?;
        waiting.go(&launch, Box::<Said>::default())
    }
}

/// Ends the room of this run, whoever started it, and says what is left. Nothing if there never was
/// one. An error means that nobody knows, and then nobody may take its place.
/// `known` is what an earlier try returned.
pub fn end_room(run: &RunFolder, known: &[Seen], grace: Duration) -> Result<Stopped> {
    let recorded = match fs::read(run.path().join(RECORD)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Stopped::left(vec![])),
        read => read?,
    };
    let Ok(recorded) = serde_json::from_slice::<Recorded>(&recorded) else {
        return failed("The note about this room cannot be read");
    };
    Ok(stop_guarded(&recorded, &run.guard_record(), known, grace)?)
}

/// What the program printed, which is for whoever looks for a fault.
#[derive(Default)]
struct Said(String);

impl Reader for Said {
    fn line(&mut self, _: Stream, line: &[u8]) -> Vec<LogLine> {
        self.0 = String::from_utf8_lossy(line).into_owned();
        vec![LogLine::new(LineKind::Problem, &*self.0)]
    }

    fn end(&mut self, exit: Exit) -> Ending {
        match exit.code {
            Some(0) => Ending::Finished,
            _ => Ending::unexplained(exit, &self.0),
        }
    }
}
