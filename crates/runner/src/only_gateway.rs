//! Holds the program of a run to the gateway of its account. It sees the same files as without this,
//! but its network has nothing in it except one way out to the gateway and one to Orchard's tools
//! for this run. The sandbox that a tool makes for its commands stands inside of it. Linux only.
//!
//! What this does not close: other programs on this computer. A program could ask a service that
//! listens on a socket that is a file to do something outside, or change a file that another program
//! runs later.

use std::{collections::BTreeMap, path::Path, time::Duration};

use crate::{
    adapter::{Answered, Ending, Exit, LogLine, Reader, Stream, WhyNot},
    error::{Result, refused},
    guard::HOLDS,
    in_room::Inside,
    private::RunFolder,
    run::{GuardCommand, Launch},
    sandbox::{Sandbox, text},
    way_out::{Route, Secret, Tools, WayOut, allows, local, why_not_there},
};

/// Where the program of a run may go.
pub struct Goal<'a> {
    /// The name and the port of the gateway, in small letters.
    pub server: &'a str,
    /// How the owner confirmed that it is reached.
    pub route: Route,
    /// Those of this run, with what else its program asks of Orchard.
    pub tools: Tools,
    pub run: &'a RunFolder,
}

/// That this computer can hold a program to one server.
#[derive(Debug, Clone)]
pub struct OnlyGateway(Sandbox);

impl OnlyGateway {
    /// Whether this kind of system can do it at all.
    pub const EXISTS: bool = cfg!(target_os = "linux");

    /// Why no run could ever reach this server that way, however the computer is set up. `tools` is
    /// the port of the Host.
    pub fn never(server: &str, route: &Route, tools: u16) -> Option<String> {
        allows(server, route, tools)
            .err()
            .map(|why| why.to_string())
    }

    /// Why a run could not get to this server now, looked up once and within `limit`. Behind a proxy
    /// it looks up the proxy and never the server.
    pub fn why_not_there(server: &str, route: &Route, limit: Duration) -> Option<WhyNot> {
        why_not_there(server, route, limit)
    }

    /// Builds such a network and a sandbox in it, and refuses with the reason and the next step if
    /// that does not work. `private` is Orchard's private folder. `helper` is how to run
    /// [`crate::in_room::main`], such as `orchard room`.
    pub fn try_out(private: &Path, helper: &GuardCommand) -> Result<Self> {
        Sandbox::for_tools(private, helper).map(Self)
    }

    /// The same program in that network. Start it with a guard from [`Self::guard`]. The reader has
    /// to stay with the run, because the way out ends with it.
    pub fn around(
        &self,
        mut launch: Launch,
        reader: Box<dyn Reader>,
        helper: &GuardCommand,
        goal: Goal<'_>,
    ) -> Result<(Launch, Box<dyn Reader>)> {
        let Goal {
            server,
            route,
            tools,
            run,
        } = goal;
        allows(server, &route, tools.port)?;
        let servers = BTreeMap::from([(server.to_owned(), route)]);
        let door = run.folder("door")?;
        let program = helper.program.canonicalize()?;
        let (bwrap, mut args) = self.0.around_tool(&launch.folder)?;
        let inside = serde_json::to_string(&Inside {
            made_of: vec![],
            door: door.clone(),
            ports: local(&servers, Some(&tools)),
            reads: launch.stdin.is_some(),
            // It sees the process list of the computer, so nothing could be counted apart.
            processes: None,
        });
        let inside = inside.or_else(|_| refused("Every path must be plain text"))?;
        args.push(text(&program)?);
        args.extend(helper.args.iter().cloned());
        args.extend([inside, text(&launch.program)?]);
        args.extend(launch.args);
        let files = WayOut::files(&servers, Some(&tools))?;
        let secret = Secret::new()?;
        launch.env.push(secret.variable());
        let way_out = WayOut::open(&door, servers, None, Some(tools), files, secret)?;
        let launch = Launch {
            program: bwrap,
            args,
            ..launch
        };
        Ok((launch, Box::new(Both { reader, way_out })))
    }

    pub fn guard(mut guard: GuardCommand) -> GuardCommand {
        guard.args.push(HOLDS.into());
        guard
    }
}

/// What the tool says, and what went out.
struct Both {
    reader: Box<dyn Reader>,
    way_out: WayOut,
}

impl Reader for Both {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        self.reader.line(stream, line)
    }

    fn answered(&mut self) -> Option<Answered> {
        self.reader.answered()
    }

    fn besides(&mut self, over: bool) -> Vec<LogLine> {
        let mut all = self.reader.besides(over);
        all.extend(self.way_out.news(over));
        all
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.reader.end(exit)
    }
}
