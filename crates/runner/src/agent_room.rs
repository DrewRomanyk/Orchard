//! A closed room around the program of a plugin, held by a guard of Orchard's own. See the README
//! of the runner contract for what belongs in it.

use std::{
    collections::BTreeMap,
    env, fs, io,
    path::{Path, PathBuf},
    sync::mpsc::Receiver,
    time::Duration,
};

use serde::{Deserialize, Serialize};

use crate::{
    adapter::{Ending, Exit, LineKind, LogLine, Reader, Stream},
    contract::{NoAnswer, RoomPlan, is_not_home, stays_out},
    error::{Error, Result, failed, refused},
    group::{Recorded, Seen, Stopped, this_start},
    guard::{COUNTS_APART, HOLDS, stop_guarded},
    in_room::{Inside, environment},
    limits::InRoom,
    private::RunFolder,
    run::{Event, GuardCommand, Launch, Run, Waiting},
    sandbox::{Sandbox, text},
    way_out::{DOOR, Route, Secret, Tools, WayOut, allows, is_another, local, proxies},
};

/// In the run's private folder. Written before anything starts, and never replaced. So a run gets
/// one room at most, and none once it was ended.
const NOTE: &str = "room.json";

#[derive(Serialize, Deserialize)]
struct Note {
    /// The folder of the run, so that no other run's note counts here.
    run: PathBuf,
    /// `None` if the run was ended before it had a room.
    guard: Option<Recorded>,
}

impl Note {
    fn read(run: &RunFolder) -> Result<Option<Self>> {
        let bytes = match fs::read(run.path().join(NOTE)) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            read => read?,
        };
        match serde_json::from_slice::<Self>(&bytes) {
            Ok(note) if note.run == run.path() => Ok(Some(note)),
            Ok(_) => failed("The note about this room is about another run"),
            Err(_) => failed("The note about this room cannot be read"),
        }
    }

    /// `false` if there is one already.
    fn create(run: &RunFolder, guard: Option<Recorded>) -> Result<bool> {
        let run_folder = run.path().into();
        let note = Self {
            run: run_folder,
            guard,
        };
        let note = serde_json::to_vec(&note);
        run.create(
            NOTE,
            &note.or_else(|_| refused("Every path must be plain text"))?,
        )
    }
}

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
    /// What this run may read besides: its tools, and the folder with its token. The folders around a
    /// single file are not the owner's own in there. See [`RunFolder::write_token_for_room`].
    pub readable: &'a [PathBuf],
    /// For each server of the plan, the way that the owner confirmed.
    pub routes: &'a BTreeMap<String, Route>,
    /// The owner's proxy, a name with a port, also if all servers are reached without it. No program
    /// in the room gets there.
    pub proxy: Option<&'a str>,
    pub tools: Tools,
}

/// That this computer can build such rooms.
#[derive(Debug, Clone)]
pub struct AgentRoom(Sandbox);

impl AgentRoom {
    /// Builds one, and refuses with one reason if that does not work. `private` is Orchard's private
    /// folder. `helper` is the same as for [`AgentRoom::start`].
    pub fn try_out(private: &Path, helper: &GuardCommand) -> Result<Self> {
        Sandbox::for_agents(private, helper).map(Self)
    }

    /// Looks at the plan and at what is on the disk now. A start does it too, and the owner should
    /// hear it before they agree to such a room. Returns their real home folder.
    pub fn allows(
        plan: &RoomPlan,
        closed: &[&Path],
        confirmed: Option<&RoomPlan>,
    ) -> Result<PathBuf> {
        let home = env::home_dir().and_then(|home| fs::canonicalize(home).ok());
        let Some(home) = home else {
            return refused("Orchard does not know the owner's home folder");
        };
        plan.check(&home, closed, confirmed)
            .map_err(not_in_a_room)?;
        plan.check_disk(&home, closed).map_err(not_in_a_room)?;
        Ok(home)
    }

    /// Whether a room can reach a server that way. `own` is the port of the Host.
    pub fn allows_server(server: &str, route: &Route, own: u16) -> Result<()> {
        allows(server, route, own)
    }

    /// Looks at everything again and starts the room. `helper` is how to run
    /// [`crate::in_room::main`], such as `orchard room`. Whatever comes of it, [`end_room`] says
    /// afterwards whether something is left. That this worked does not mean that the program is
    /// ready. A run gets one room at most.
    pub fn start(
        &self,
        needs: &Needs<'_>,
        guard: &GuardCommand,
        helper: &GuardCommand,
    ) -> Result<(Run, Receiver<Event>)> {
        let Needs { plan, run, .. } = needs;
        let home = Self::allows(plan, needs.closed, Some(needs.confirmed))?;
        // These may be written to, so they matter even more. That they are no links is seen below.
        for own in [needs.folder, needs.scratch, needs.home] {
            stays_out(own, &home).map_err(not_in_a_room)?;
            is_not_home(own, &home).map_err(not_in_a_room)?;
        }

        let servers = servers(needs)?;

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
        let door = run.folder("door")?;
        let (bwrap, mut args, made_of) = self.0.around_agent(&shown, &door, needs.folder)?;
        let inside = serde_json::to_string(&Inside {
            made_of,
            door: DOOR.into(),
            ports: local(&servers, Some(&needs.tools)),
            reads: false,
            processes: Some(InRoom::now()?),
        });
        let inside = inside.or_else(|_| refused("Every path must be plain text"))?;
        args.push(text(&program)?);
        args.extend(helper.args.iter().cloned());
        args.extend([inside, plan.program.to_string()]);
        args.extend(plan.args.iter().map(|word| word.to_string()));
        let secret = Secret::new()?;
        let mut env = environment(&text(needs.home)?);
        env.push(secret.variable());
        let launch = Launch {
            program: bwrap,
            args,
            env,
            folder: needs.folder.into(),
            stdin: None,
        };

        // Before the note, because this can be refused only for now.
        let files = WayOut::files(&servers, Some(&needs.tools))?;
        let mut guard = guard.clone();
        guard.args.extend([HOLDS, COUNTS_APART].map(String::from));
        let waiting = Waiting::start(&guard, &run.guard_record())?;
        // If not, dropping the guard ends it. It has started nothing.
        if !Note::create(run, Some(waiting.recorded().clone()))? {
            return refused("This run had a room already, or was ended before it got one");
        }
        // Only now, so that no second start gets as far as this.
        let way_out = WayOut::open(
            &door,
            servers,
            needs.proxy,
            Some(needs.tools.clone()),
            files,
            secret,
        )?;
        let said = Said {
            last: String::new(),
            way_out,
        };
        waiting.go(&launch, Box::new(said))
    }
}

fn not_in_a_room(error: NoAnswer) -> Error {
    match error {
        NoAnswer::Contradiction(why) => Error::Refused(format!("Not into a room: {why}")),
        _ => Error::Refused("Nobody can tell what is in this room".into()),
    }
}

/// Every server of the plan with the way there.
fn servers(needs: &Needs<'_>) -> Result<BTreeMap<String, Route>> {
    let one = |server: &str| {
        let Some(route) = needs.routes.get(server) else {
            return refused(format!("The owner did not confirm where {server} is"));
        };
        allows(server, route, needs.tools.port)?;
        // Also one that a program would get to directly.
        for proxy in proxies(needs.routes, needs.proxy) {
            is_another(server, proxy)?;
        }
        Ok((server.to_owned(), route.clone()))
    };
    let servers = needs.plan.servers.iter();
    servers.map(|server| one(server)).collect()
}

/// Ends the room of this run, whoever started it, and says what is left. If there never was one,
/// none can start any more. An error means that nobody knows, and then nobody may take its place.
/// The run's token is written before, so without it and without a note something was removed.
/// `since` is what [`this_start`] said right before the room was about to begin. A room from another
/// start of the computer has ended, whatever became of the notes about it.
/// It asks nothing in the room to end: a guard without its Host has done that, and only the Host that
/// started it can say so earlier. After `grace` it ends what is left.
/// `known` is what an earlier try returned.
pub fn end_room(run: &RunFolder, since: &str, known: &[Seen], grace: Duration) -> Result<Stopped> {
    if this_start()? != since {
        return Ok(Stopped::left(vec![]));
    }
    let mut note = Note::read(run)?;
    if note.is_none() && !run.has_token_for_room()? {
        return failed("Somebody removed files of this run, so nobody knows whether it had a room");
    }
    if note.is_none() && !Note::create(run, None)? {
        // A start was faster.
        note = Note::read(run)?;
    }
    let guard_record = run.guard_record();
    if let Some(guard) = note.and_then(|note| note.guard) {
        return Ok(stop_guarded(&guard, &guard_record, known, grace)?);
    }
    // A guard's record without a note is from something that nobody can find.
    Ok(Stopped {
        confirmed: !guard_record.try_exists()?,
        ..Stopped::left(vec![])
    })
}

/// What the program printed, which is for whoever looks for a fault, and what went out.
struct Said {
    last: String,
    way_out: WayOut,
}

impl Reader for Said {
    fn line(&mut self, _: Stream, line: &[u8]) -> Vec<LogLine> {
        self.last = String::from_utf8_lossy(line).into_owned();
        vec![LogLine::new(LineKind::Problem, &*self.last)]
    }

    fn besides(&mut self, over: bool) -> Vec<LogLine> {
        self.way_out.news(over)
    }

    fn end(&mut self, exit: Exit) -> Ending {
        match exit.code {
            Some(0) => Ending::Finished,
            _ => Ending::with_last_line(exit, &self.last),
        }
    }
}
