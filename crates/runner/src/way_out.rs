//! The only way out of a room for an agent. The room has a network with nothing but itself. Its
//! ports are handed to the Host, and here is what answers there: a small proxy that opens a
//! connection to a confirmed server and to no other. It speaks what every program knows from
//! proxies, `CONNECT name:port`, and never looks at what goes through.
//!
//! All of it runs in the Host's process, on threads of its own and within limits, so that a room can
//! hold up only itself.

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{self, Read, Write},
    mem::take,
    net::{Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs},
    os::{
        fd::{AsFd, AsRawFd},
        unix::net::UnixListener,
    },
    path::{Path, PathBuf},
    sync::{
        Arc, Condvar, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicUsize, Ordering},
        mpsc::{Receiver, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    io::Errno,
    net::{SendFlags, send},
    process::{Resource, getrlimit},
};

use crate::{
    adapter::{LineKind, LogLine, WhyNot},
    error::{Result, refused},
};

#[cfg(target_os = "linux")]
pub(crate) mod hand_over;
mod proxy;
mod reach;
mod system;

use proxy::Next;
pub use proxy::Route;
pub(crate) use proxy::is_another;
use reach::Here;
pub use reach::{LeadsTo, Reach};

/// Where that folder is in every room.
pub(crate) const DOOR: &str = "/run/orchard";
/// The name of the socket in its folder. It is there only until the room has handed over its ports.
pub(crate) const SOCKET: &str = "out";
const LONGEST_HEAD: usize = 8 * 1024;
/// For all of what a program asks for, and for the system to find the addresses of a server.
const PATIENCE: Duration = Duration::from_secs(10);
/// What one side gets to take what is left, or to say something more, once the other has left.
/// Without an end, a server that never closes anything would soon have all places.
pub(crate) const LAST_WORDS: Duration = Duration::from_secs(10);
/// How often to ask whether somebody left whose bytes nobody takes.
const LOOK: Duration = Duration::from_secs(2);
/// What the system says of somebody who sends nothing any more. Only Linux has rooms with a way out
/// or in. Elsewhere this is only for the compiler.
#[cfg(target_os = "linux")]
const LEAVES: PollFlags = PollFlags::RDHUP;
#[cfg(not(target_os = "linux"))]
const LEAVES: PollFlags = PollFlags::HUP;
/// For that and for all addresses together.
const NO_ANSWER: Duration = Duration::from_secs(20);
/// From one room at the same time, however many files the Host may open. See [`share`].
const MOST: usize = 100;
/// The connections to the Host's tools, which the Host counts itself.
pub const MOST_TO_TOOLS: usize = 8;
/// How many names of one room the system looks for at the same time. Nothing can interrupt that, so
/// some can outlast the room. Each counts as an open file until the system has answered, so the ones
/// of many rooms cannot pile up without an end. Until then other rooms have less.
const MOST_LOOKUPS: usize = 8;
/// The log has a line for each connection up to this many. After that it has the sums at the end.
const MOST_LINES: usize = 200;
/// Different ones that the log names.
const MOST_REFUSED: usize = 20;
/// Of a name that was refused. Its end says whose it is.
const LONGEST_NAME: usize = 100;

/// The open files that all rooms together hold or may need at once. The other half is the Host's.
static FILES: AtomicUsize = AtomicUsize::new(0);

/// The most that [`FILES`] may be.
pub(crate) fn for_all() -> usize {
    let half = getrlimit(Resource::Nofile).current.unwrap_or(4096) / 2;
    usize::try_from(half).unwrap_or(usize::MAX)
}

/// How many connections one room may have at the same time, of these files for all rooms. Each takes
/// two, so a full room leaves most of them to the others.
pub(crate) fn share(for_all: usize) -> usize {
    (for_all / 16).clamp(1, MOST)
}

/// So many of them. Dropping this gives them back.
pub(crate) struct Files(usize);

impl Files {
    pub(crate) fn take(count: usize) -> Option<Self> {
        let most = for_all();
        let add = |now: usize| now.checked_add(count).filter(|now| *now <= most);
        let taken = FILES.fetch_update(Ordering::SeqCst, Ordering::SeqCst, add);
        // Only made if they were taken, because dropping it gives them back.
        taken.is_ok().then(|| Self(count))
    }
}

impl Drop for Files {
    fn drop(&mut self) {
        FILES.fetch_sub(self.0, Ordering::SeqCst);
    }
}

/// The Host's own tools for one run.
#[derive(Clone)]
pub struct Tools {
    /// Where the Host listens. In the room, this number leads to `take` and not to the Host.
    pub port: u16,
    /// Gets each connection. It must not wait, must answer nothing but the tools of this one run, and
    /// holds at most [`MOST_TO_TOOLS`] of them.
    pub take: Arc<dyn Fn(TcpStream) + Send + Sync>,
}

/// The variable with the secret of a room. Only the first program in there gets it.
pub(crate) const SECRET: &str = "ORCHARD_ROOM_SECRET";

/// What the Host tells the first program of one room, so that no other held program gets the way out
/// by coming first. Not in the arguments, because everybody can read those. An ordinary program of the
/// same user can read it all the same.
#[derive(Clone)]
pub(crate) struct Secret(String);

impl Secret {
    pub(crate) fn new() -> Result<Self> {
        let mut random = [0; 32];
        fs::File::open("/dev/urandom")?.read_exact(&mut random)?;
        Ok(Self(random.iter().map(|b| format!("{b:02x}")).collect()))
    }

    pub(crate) fn variable(&self) -> (String, String) {
        (SECRET.into(), self.0.clone())
    }
}

/// Dropping this closes it, with all that is open.
pub(crate) struct WayOut {
    shared: Arc<Shared>,
    news: Receiver<LogLine>,
}

struct Shared {
    /// By name and port, exactly as they were confirmed. A proxy on the way to one is none of them.
    servers: BTreeMap<String, Route>,
    /// Where nobody in the room may get to, by whatever name, because each would connect them to
    /// anything.
    proxies: BTreeSet<String>,
    /// This computer is set up to reach others through a proxy.
    behind_a_proxy: bool,
    state: Mutex<State>,
    /// Something in there changed that a connection may wait for.
    changed: Condvar,
    news: Sender<LogLine>,
    /// For its ports and for the Host's tools, from before the room starts.
    _files: Files,
}

#[derive(Default)]
struct State {
    is_closed: bool,
    door: Option<Arc<UnixListener>>,
    ports: Vec<Arc<TcpListener>>,
    next: u64,
    /// Also the ones that do not stand yet, so that the end of the room ends them too.
    open: BTreeMap<u64, Vec<Arc<TcpStream>>>,
    looks_up: usize,
    /// What the system found for each of them.
    found: BTreeMap<u64, io::Result<Vec<SocketAddr>>>,
    refused: BTreeSet<String>,
    /// How often something else was asked for than a server.
    nameless: usize,
    /// What the log needs only once.
    said: BTreeSet<String>,
    /// Connections, bytes sent and bytes received, by server.
    sums: BTreeMap<String, (usize, u64, u64)>,
}

/// Where a port of the room leads.
#[derive(Clone)]
enum To {
    Tools(Tools),
    /// One of this computer, which programs go to directly.
    Server(String),
    Asked,
}

impl WayOut {
    /// What [`open`](Self::open) needs, so that a room for which nothing is left is refused before
    /// anything of it exists.
    pub(crate) fn files(servers: &BTreeMap<String, Route>, tools: Option<&Tools>) -> Result<Files> {
        // The door with its end, the ports with the last one, and what the Host's tools can have.
        let files = Files::take(2 + ports(servers, tools).len() + 1 + MOST_TO_TOOLS);
        files.map_or_else(
            || {
                refused(
                    "All closed rooms together already use as many open files as they may. Try again \
                     when a run has ended",
                )
            },
            Ok,
        )
    }

    /// Waits in `folder`, which has to be new, for the ports of the room: those of [`local`], and one
    /// for everything else. `proxy` is the owner's, also if it is on the way to none of the servers.
    pub(crate) fn open(
        folder: &Path,
        servers: BTreeMap<String, Route>,
        proxy: Option<&str>,
        tools: Option<Tools>,
        files: Files,
        secret: Secret,
    ) -> Result<Self> {
        let ports = ports(&servers, tools.as_ref());
        // What is there already is somebody else's.
        let door = Arc::new(through(folder, UnixListener::bind)?);
        let (send, news) = channel();
        let shared = Arc::new(Shared {
            proxies: proxies(&servers, proxy).map(str::to_owned).collect(),
            servers,
            behind_a_proxy: behind_a_proxy(),
            state: Mutex::new(State {
                door: Some(Arc::clone(&door)),
                ..State::default()
            }),
            changed: Condvar::new(),
            news: send,
            _files: files,
        });
        let way = Self {
            shared: Arc::clone(&shared),
            news,
        };
        let socket = folder.join(SOCKET);
        thread::Builder::new().spawn(move || {
            if let Err(why) = shared.answer(&door, &socket, ports, &secret)
                && !shared.state().is_closed
            {
                shared.say_once(format!("The room did not hand over its ports: {why}"));
            }
        })?;
        Ok(way)
    }

    /// Lines for the log. With `over` it closes everything first, and these are the last ones.
    pub(crate) fn news(&self, over: bool) -> Vec<LogLine> {
        if over {
            self.shared.close();
            let state = self.shared.state();
            let (changed, all) = (&self.shared.changed, Duration::from_secs(1));
            drop(changed.wait_timeout_while(state, all, |state| !state.open.is_empty()));
            self.shared.sum_up();
        }
        self.news.try_iter().collect()
    }
}

impl Drop for WayOut {
    fn drop(&mut self) {
        self.shared.close();
    }
}

/// The ports that the room has to hand over besides the last one, in this order.
pub(crate) fn local(servers: &BTreeMap<String, Route>, tools: Option<&Tools>) -> Vec<u16> {
    ports(servers, tools).into_keys().collect()
}

/// All proxies that belong to a room.
pub(crate) fn proxies<'a>(
    servers: &'a BTreeMap<String, Route>,
    named: Option<&'a str>,
) -> impl Iterator<Item = &'a str> {
    let on_the_way = servers.values().filter_map(|route| match route {
        Route::Proxy { server, .. } => Some(&**server),
        Route::Direct(_) => None,
    });
    on_the_way.chain(named)
}

fn port_of(server: &str) -> Option<u16> {
    let (_, port) = server.rsplit_once(':')?;
    port.parse().ok()
}

/// Whether a room can reach a server that way. `tools` is the port of the Host.
pub(crate) fn allows(server: &str, route: &Route, tools: u16) -> Result<()> {
    let Next {
        server: next,
        reach,
        is_proxy,
    } = route.next(server);
    if is_proxy {
        proxy::fits(server, next)?;
        // Only there can a proxy lead to this computer, by a name that nobody else knows.
        if reach == Reach::ThisComputer && port_of(server) == Some(tools) {
            return refused(format!(
                "{server} has the number of Orchard itself, and your proxy is on this computer. So \
                 it could lead to Orchard"
            ));
        }
    }
    let server = next;
    if let Some(port) = port_of(server).filter(|_| reach == Reach::ThisComputer) {
        if port == tools {
            return refused(format!(
                "{server} is Orchard itself. A room reaches only its tools"
            ));
        }
        // Orchard itself connects to a proxy, so no program in the room needs that number.
        if port < 1024 && !is_proxy {
            return refused(format!(
                "{server} has a number below 1024, which no program in a room can have"
            ));
        }
    }
    Ok(())
}

fn ports(servers: &BTreeMap<String, Route>, tools: Option<&Tools>) -> BTreeMap<u16, To> {
    let mut all = BTreeMap::new();
    for server in servers.keys() {
        if let Some(("localhost" | "127.0.0.1", port)) = server.rsplit_once(':')
            && let Ok(port) = port.parse()
        {
            all.insert(port, To::Server(server.clone()));
        }
    }
    // Last, so that it wins. No server has this number, see `AgentRoom::start`.
    all.extend(tools.map(|tools| (tools.port, To::Tools(tools.clone()))));
    all
}

/// The name of a socket has to be shorter than many paths are, so this goes over an open folder.
fn through<T>(folder: &Path, act: impl FnOnce(PathBuf) -> io::Result<T>) -> io::Result<T> {
    if !cfg!(target_os = "linux") {
        return act(folder.join(SOCKET));
    }
    let held = fs::File::open(folder)?;
    act(format!("/proc/self/fd/{}/{SOCKET}", held.as_raw_fd()).into())
}

fn behind_a_proxy() -> bool {
    ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .iter()
        .any(|name| env::var_os(name).is_some_and(|value| !value.is_empty()))
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        // Nothing panics halfway through a change.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Until there is what `find` looks for. `None` if it takes too long or the room ends.
    fn wait<T>(&self, end: Instant, mut find: impl FnMut(&mut State) -> Option<T>) -> Option<T> {
        let mut state = self.state();
        loop {
            let left = end.saturating_duration_since(Instant::now());
            if state.is_closed || left.is_zero() {
                return None;
            }
            if let Some(found) = find(&mut state) {
                return Some(found);
            }
            let waited = self.changed.wait_timeout(state, left);
            state = waited.unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    fn say(&self, text: impl Into<String>) {
        // Kept also when the log is full, because an agent could fill it first. There are few.
        let line = LogLine {
            always: true,
            ..LogLine::new(LineKind::Orchard, text)
        };
        let _ = self.news.send(line);
    }

    fn say_once(&self, text: String) {
        if self.state().said.insert(text.clone()) {
            self.say(text);
        }
    }

    /// The first that comes is the room, or nothing starts: whoever comes later finds nobody.
    #[cfg(target_os = "linux")]
    fn answer(
        self: &Arc<Self>,
        door: &UnixListener,
        socket: &Path,
        ports: BTreeMap<u16, To>,
        secret: &Secret,
    ) -> io::Result<()> {
        let room = door.accept();
        fs::remove_file(socket)?;
        self.state().door = None;
        let (room, _) = room?;
        let numbers: Vec<_> = ports.keys().copied().collect();
        let (taken, answer) = hand_over::take(&room, &numbers, &secret.0)?;
        for (port, to) in taken
            .into_iter()
            .zip(ports.into_values().chain([To::Asked]))
        {
            let port = Arc::new(port);
            let mut state = self.state();
            if state.is_closed {
                return Ok(());
            }
            state.ports.push(Arc::clone(&port));
            drop(state);
            let shared = Arc::clone(self);
            thread::Builder::new().spawn(move || shared.listen(&port, &to))?;
        }
        hand_over::done(room, &answer)
    }

    #[cfg(not(target_os = "linux"))]
    fn answer(
        self: &Arc<Self>,
        _: &UnixListener,
        _: &Path,
        _: BTreeMap<u16, To>,
        _: &Secret,
    ) -> io::Result<()> {
        let _ = (Self::listen, To::Asked);
        Err(io::ErrorKind::Unsupported.into())
    }

    /// Ends every thread that waits here, and what each connection of the room still does.
    fn close(&self) {
        let mut state = self.state();
        state.is_closed = true;
        if let Some(door) = state.door.take() {
            let _ = rustix::net::shutdown(&*door, rustix::net::Shutdown::Both);
        }
        for port in state.ports.drain(..) {
            let _ = rustix::net::shutdown(&*port, rustix::net::Shutdown::Both);
        }
        for one in state.open.values().flatten() {
            // One that does not stand yet is given up.
            let _ = one.shutdown(Shutdown::Both);
        }
        drop(state);
        self.changed.notify_all();
    }

    fn listen(self: &Arc<Self>, port: &TcpListener, to: &To) {
        loop {
            let from = port.accept();
            if self.state().is_closed {
                return;
            }
            let Ok((from, _)) = from else {
                // Such as too many open files. Trying again at once would not help.
                thread::sleep(Duration::from_millis(100));
                continue;
            };
            if let To::Tools(tools) = to {
                (tools.take)(from);
                continue;
            }
            let from = Arc::new(from);
            let Some(place) = self.enter(&from) else {
                drop(from);
                // Or a room that opens one after another would keep this busy.
                thread::sleep(Duration::from_millis(10));
                continue;
            };
            let to = to.clone();
            // Without a thread the place is dropped, and that closes it.
            let _ = thread::Builder::new().spawn(move || {
                let _ = place.lead(&from, to);
            });
        }
    }

    /// `None` if there is no place for it, and then the log says why.
    fn enter(self: &Arc<Self>, from: &Arc<TcpStream>) -> Option<Placed> {
        let most = share(for_all());
        let mut state = self.state();
        if state.is_closed {
            return None;
        }
        if state.open.len() >= most {
            drop(state);
            self.say_once(format!(
                "This run already had {most} connections at once, the most that one run may have. \
                 Orchard closed the new ones. It can open others once it closes some."
            ));
            return None;
        }
        let Some(files) = Files::take(2) else {
            drop(state);
            self.say_once(
                "All runs together had too many connections at once, so Orchard closed the new ones \
                 of this run."
                    .into(),
            );
            return None;
        };
        let number = state.next;
        state.next += 1;
        state.open.insert(number, vec![Arc::clone(from)]);
        Some(Placed {
            shared: Arc::clone(self),
            number,
            _files: files,
        })
    }

    fn refuse(&self, server: &str) {
        let mut state = self.state();
        let Some(name) = named(server) else {
            state.nameless += 1;
            return;
        };
        if state.refused.len() >= MOST_REFUSED || !state.refused.insert(name.clone()) {
            return;
        }
        let is_last = state.refused.len() == MOST_REFUSED;
        drop(state);
        self.say(format!(
            "Something in the room asked for a server that you did not confirm: {name}"
        ));
        if is_last {
            self.say("Orchard names no more of these for this run.");
        }
    }

    fn passed(&self, server: &str, began: Instant, sent: u64, got: u64) {
        let mut state = self.state();
        let sum = state.sums.entry(server.into()).or_default();
        *sum = (sum.0 + 1, sum.1 + sent, sum.2 + got);
        let lines: usize = state.sums.values().map(|sum| sum.0).sum();
        drop(state);
        if lines <= MOST_LINES {
            let time = began.elapsed().as_secs_f32();
            self.say(format!(
                "Connected to {server} for {time:.1} seconds, {sent} bytes sent, {got} received"
            ));
        }
        if lines == MOST_LINES {
            self.say("Orchard lists no more single connections of this run, only their sum.");
        }
    }

    fn sum_up(&self) {
        let mut state = self.state();
        let (sums, nameless) = (take(&mut state.sums), take(&mut state.nameless));
        drop(state);
        if nameless > 0 {
            self.say(format!(
                "Questions from the room without the name of a server and a port: {nameless}. Orchard \
                 refused them and does not repeat them here."
            ));
        }
        if sums.values().map(|sum| sum.0).sum::<usize>() < MOST_LINES {
            return;
        }
        for (server, (count, sent, got)) in sums {
            self.say(format!(
                "In all {count} connections to {server}, {sent} bytes sent, {got} received"
            ));
        }
    }
}

/// One connection of the room. Dropping this makes place for another.
struct Placed {
    shared: Arc<Shared>,
    number: u64,
    _files: Files,
}

impl Drop for Placed {
    fn drop(&mut self) {
        let mut state = self.shared.state();
        state.open.remove(&self.number);
        state.found.remove(&self.number);
        drop(state);
        self.shared.changed.notify_all();
    }
}

/// What a program gets that this does not connect.
enum No {
    NotConfirmed,
    NotThere,
}

impl Placed {
    fn lead(&self, from: &Arc<TcpStream>, to: To) -> io::Result<()> {
        let asked = matches!(to, To::Asked);
        let server = match to {
            To::Server(server) => server,
            _ => {
                let head = match head(from, Instant::now() + PATIENCE) {
                    Ok(head) => head,
                    Err(why) => return self.cut_off(&why),
                };
                let Some(server) = wanted(&head) else {
                    self.shared.say_once(
                        "Something in the room asked for a page without encryption, or for \
                         something else than a connection. Orchard refused it."
                            .into(),
                    );
                    return answer(from, "405 Only CONNECT");
                };
                server.into()
            }
        };
        let began = Instant::now();
        let to = match self.connect(&server) {
            Ok(to) => to,
            Err(_) if !asked => return Ok(()),
            Err(No::NotConfirmed) => return answer(from, "403 Not a server of this room"),
            Err(No::NotThere) => return answer(from, "502 No answer"),
        };
        if asked {
            (&**from).write_all(b"HTTP/1.1 200 Connected\r\n\r\n")?;
        }
        from.set_read_timeout(None)?;
        let (one, other) = (Arc::clone(from), Arc::clone(&to));
        let there = thread::Builder::new().spawn(move || pass(&one, &other, nobody_knows));
        // Without that thread nothing could be sent.
        let there = there.inspect_err(|_| drop(to.shutdown(Shutdown::Both)))?;
        let got = pass(&to, from, nobody_knows);
        let sent = there.join().unwrap_or_default();
        let route = self.shared.servers.get(&server);
        let shown = route.map_or(server.clone(), |route| route.shown(&server));
        self.shared.passed(&shown, began, sent, got);
        Ok(())
    }

    /// A program that leaves by itself is not worth a word.
    fn cut_off(&self, why: &io::Error) -> io::Result<()> {
        let what = match why.kind() {
            io::ErrorKind::TimedOut => "was not complete after 10 seconds",
            io::ErrorKind::InvalidData => "was longer than 8 KB",
            _ => return Ok(()),
        };
        if !self.shared.state().is_closed {
            let line = format!("What a program in the room asked for {what}. Orchard closed it.");
            self.shared.say_once(line);
        }
        Ok(())
    }

    fn connect(&self, server: &str) -> std::result::Result<Arc<TcpStream>, No> {
        let shared = &self.shared;
        // Before any question for the name, because the question itself could carry something out.
        let Some(route) = shared.servers.get(server) else {
            shared.refuse(server);
            return Err(No::NotConfirmed);
        };
        let end = Instant::now() + NO_ANSWER;
        let next = route.next(server);
        let to = self.reach(&next, end)?;
        // If the proxy fails, there is no other way.
        if next.is_proxy
            && let Err(why) = proxy::ask(&to, server, end)
        {
            if !shared.state().is_closed {
                let proxy = next.server;
                shared.say_once(format!(
                    "Your proxy {proxy} did not connect to {server}. {why}"
                ));
            }
            return Err(No::NotThere);
        }
        Ok(to)
    }

    fn reach(&self, next: &Next<'_>, end: Instant) -> std::result::Result<Arc<TcpStream>, No> {
        let shared = &self.shared;
        let shown = next.shown();
        let all = match self.look_up(next.server, Instant::now() + PATIENCE) {
            Ok(all) => all,
            Err(why) => {
                if why.kind() == io::ErrorKind::QuotaExceeded {
                    shared.say_once(format!(
                        "All rooms together had too many open files, so Orchard did not look for \
                         {shown}."
                    ));
                } else if !shared.state().is_closed {
                    shared.say_once(no_answer(
                        next,
                        "has no address here",
                        shared.behind_a_proxy,
                    ));
                }
                return Err(No::NotThere);
            }
        };
        let Ok(here) = Here::now() else {
            shared.say_once(format!(
                "Orchard could not read which networks this computer is in. So nobody can tell where \
                 {shown} is, and Orchard did not connect."
            ));
            return Err(No::NotThere);
        };
        let found = here.only(next.reach, all);
        if found.is_empty() {
            let what = next.reach.shown();
            shared.say_once(format!(
                "You confirmed {shown} as {what}. It leads elsewhere now, so Orchard did not connect."
            ));
            return Err(No::NotConfirmed);
        }
        let found = match next.is_proxy {
            true => found,
            false => self.not_a_proxy(&shown, found, &here, end)?,
        };
        for (others, address) in (0..found.len()).rev().zip(&found) {
            // Each gets the same share of what is left, so a silent one leaves time for the others.
            let left = end.saturating_duration_since(Instant::now());
            let share = left / u32::try_from(others + 1).unwrap_or(u32::MAX);
            match self.open(address, Instant::now() + share.min(PATIENCE)) {
                Ok(to) => return Ok(to),
                Err(_) if shared.state().is_closed => return Err(No::NotThere),
                Err(_) => {}
            }
        }
        shared.say_once(no_answer(next, "did not answer", shared.behind_a_proxy));
        Err(No::NotThere)
    }

    /// Leaves out where the owner's proxy is by now. A name can come to lead there while the room
    /// is open.
    fn not_a_proxy(
        &self,
        shown: &str,
        mut found: Vec<SocketAddr>,
        here: &Here,
        end: Instant,
    ) -> std::result::Result<Vec<SocketAddr>, No> {
        let shared = &self.shared;
        for proxy in &shared.proxies {
            // Another number is another program, whatever the addresses are.
            if !found.iter().any(|one| port_of(proxy) == Some(one.port())) {
                continue;
            }
            let Ok(its) = self.look_up(proxy, end.min(Instant::now() + PATIENCE)) else {
                if !shared.state().is_closed {
                    shared.say_once(format!(
                        "Orchard could not find your proxy {proxy}. So nobody can tell whether \
                         {shown} leads to it now, and Orchard did not connect."
                    ));
                }
                return Err(No::NotThere);
            };
            found = here.apart_from(&its, found);
            if found.is_empty() {
                shared.say_once(format!(
                    "{shown} leads to your proxy {proxy} now, so Orchard did not connect."
                ));
                return Err(No::NotConfirmed);
            }
        }
        Ok(found)
    }

    /// All addresses of this server, asked for once. The system looks for them on a thread of its
    /// own, because nothing can interrupt it.
    fn look_up(&self, server: &str, end: Instant) -> io::Result<Vec<SocketAddr>> {
        let shared = &self.shared;
        let late = || io::Error::from(io::ErrorKind::TimedOut);
        let place = shared.wait(end, |state| {
            let has_place = state.looks_up < MOST_LOOKUPS;
            has_place.then(|| state.looks_up += 1)
        });
        place.ok_or_else(late)?;
        let file = Files::take(1).ok_or_else(|| {
            shared.state().looks_up -= 1;
            io::Error::from(io::ErrorKind::QuotaExceeded)
        })?;
        let (name, number, room) = (server.to_owned(), self.number, Arc::downgrade(shared));
        let looks = thread::Builder::new().spawn(move || {
            let found = name.to_socket_addrs().map(Iterator::collect);
            drop(file);
            let Some(shared) = room.upgrade() else {
                return;
            };
            let mut state = shared.state();
            state.looks_up -= 1;
            // Maybe nobody waits for it any more.
            if state.open.contains_key(&number) {
                state.found.insert(number, found);
            }
            drop(state);
            shared.changed.notify_all();
        });
        if let Err(why) = looks {
            shared.state().looks_up -= 1;
            return Err(why);
        }
        let found = shared.wait(end, |state| state.found.remove(&number));
        found.ok_or_else(late)?
    }

    /// The room knows of it before it stands, so the end of the room ends it at once.
    fn open(&self, address: &SocketAddr, end: Instant) -> io::Result<Arc<TcpStream>> {
        let to = Arc::new(system::begin(address)?);
        let ends = || io::Error::from(io::ErrorKind::NotConnected);
        let mut state = self.shared.state();
        if state.is_closed {
            return Err(ends());
        }
        let own = state.open.get_mut(&self.number).ok_or_else(ends)?;
        own.push(Arc::clone(&to));
        drop(state);
        let stands = stands(&to, end);
        if stands.is_err()
            && let Some(own) = self.shared.state().open.get_mut(&self.number)
        {
            own.pop();
        }
        stands.map(|()| to)
    }
}

/// Waits until this connection stands.
pub(crate) fn stands(to: &TcpStream, end: Instant) -> io::Result<()> {
    loop {
        let left = end.saturating_duration_since(Instant::now());
        let left = Timespec::try_from(left).map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut one = [PollFd::from_borrowed_fd(to.as_fd(), PollFlags::OUT)];
        match poll(&mut one, Some(&left)) {
            Ok(0) => return Err(io::ErrorKind::TimedOut.into()),
            Ok(_) => break,
            Err(rustix::io::Errno::INTR) => {}
            Err(why) => return Err(why.into()),
        }
    }
    match to.take_error()? {
        Some(why) => return Err(why),
        // Also an error if it was given up.
        None => to.peer_addr()?,
    };
    to.set_nonblocking(false)
}

/// Why a room could not get to this server now. Whoever asks before a start costs no run. The room
/// looks again at each connection. Of a server behind a proxy this says nothing, because only the
/// proxy knows where that is.
pub(crate) fn why_not_there(server: &str, route: &Route, limit: Duration) -> Option<WhyNot> {
    let next = route.next(server);
    let Some(kinds) = Reach::all_within(limit, next.server) else {
        let what = format!("was not found within {} seconds", limit.as_secs());
        let text = no_answer(&next, &what, behind_a_proxy());
        return Some(WhyNot {
            text: text.trim_end_matches('.').into(),
            passing: true,
        });
    };
    elsewhere(&next, &kinds)
}

/// One address of the confirmed kind is enough, because the room uses only that one.
fn elsewhere(next: &Next<'_>, kinds: &[Option<Reach>]) -> Option<WhyNot> {
    if kinds.contains(&Some(next.reach)) {
        return None;
    }
    let now = kinds.iter().flatten().next();
    let now = now.map_or("nothing that a run may reach", |now| now.shown());
    Some(WhyNot {
        text: format!(
            "You confirmed {} as {}. Now it leads to {now}",
            next.shown(),
            next.reach.shown()
        ),
        passing: false,
    })
}

fn no_answer(next: &Next<'_>, what: &str, behind_a_proxy: bool) -> String {
    let hint = match behind_a_proxy && !next.is_proxy && next.reach == Reach::Outside {
        true => {
            " This computer is set up to reach the internet through a proxy. An account that is \
                 paid by use can name it with `--proxy`. For closed rooms, start Orchard with \
                 `--room-proxy`."
        }
        false => "",
    };
    let who = if next.is_proxy { "Your proxy " } else { "" };
    format!("{who}{} {what}.{hint}", next.server)
}

fn answer(mut to: &TcpStream, what: &str) -> io::Result<()> {
    to.write_all(
        format!("HTTP/1.1 {what}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").as_bytes(),
    )
}

/// The server in the first line of a request.
fn wanted(head: &str) -> Option<&str> {
    let mut words = head.split("\r\n").next()?.split(' ');
    let is_right = words.next() == Some("CONNECT");
    let server = words.next().filter(|server| !server.is_empty())?;
    let is_right = is_right && words.next()?.starts_with("HTTP/1.") && words.next().is_none();
    is_right.then_some(server)
}

/// Up to the empty line, byte by byte, because what follows is for the other side. It says apart
/// what took too long, what was too long and who left.
fn head(mut from: &TcpStream, end: Instant) -> io::Result<String> {
    let mut head = Vec::new();
    let mut one = [0];
    while !head.ends_with(b"\r\n\r\n") {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        from.set_read_timeout(Some(left))?;
        if head.len() == LONGEST_HEAD {
            return Err(io::ErrorKind::InvalidData.into());
        }
        match from.read(&mut one) {
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(_) => head.push(one[0]),
            // The time is over, and the next look at it says so.
            Err(why) if why.kind() == io::ErrorKind::WouldBlock => {}
            Err(why) => return Err(why),
        }
    }
    // What is no text is no name either.
    Ok(String::from_utf8_lossy(&head).into_owned())
}

/// An agent chose this text, so the log repeats it only if it has the form of a name or an address
/// with a port. If it is long, that is its end. Whatever else it is could be a password.
fn named(server: &str) -> Option<String> {
    let (name, port) = server.rsplit_once(':')?;
    let is_port = port.bytes().all(|byte| byte.is_ascii_digit()) && port.parse::<u16>().is_ok();
    let inside = |name: &str| Some(name.strip_prefix('[')?.strip_suffix(']')?.to_owned());
    let is_name = match inside(name) {
        Some(six) => six.parse::<Ipv6Addr>().is_ok(),
        None => {
            let is_plain = |c: char| c.is_ascii_alphanumeric() || ".-_".contains(c);
            (1..=253).contains(&name.len()) && name.chars().all(is_plain)
        }
    };
    (is_port && is_name).then(|| match server.len().checked_sub(LONGEST_NAME) {
        None | Some(0) => server.into(),
        Some(more) => format!("…{}", &server[more..]),
    })
}

/// Passes everything on, one way, and says how much. A reader that is slow holds up only this, and
/// not for ever once `from` has left. `has_left` is asked while `to` takes nothing: the system tells
/// that by itself only after everything that `from` had sent before was taken.
pub(crate) fn pass(
    mut from: &TcpStream,
    to: &TcpStream,
    has_left: impl Fn(&TcpStream) -> bool,
) -> u64 {
    let mut buffer = [0; 16 * 1024];
    let mut all = 0;
    loop {
        let read = match from.read(&mut buffer) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            read => read,
        };
        let passed = match read {
            // The other direction can go on.
            Ok(0) => {
                let _ = to.shutdown(Shutdown::Write);
                return all;
            }
            Ok(count) => send_on(from, to, &buffer[..count], &has_left).map(|()| count),
            Err(error) => Err(error),
        };
        let Ok(count) = passed else {
            let _ = (from.shutdown(Shutdown::Both), to.shutdown(Shutdown::Both));
            return all;
        };
        all += count as u64;
    }
}

/// The other end is in a room or on another computer, so Orchard has no list with it.
fn nobody_knows(_: &TcpStream) -> bool {
    false
}

/// As long as `from` is there, `to` may pause however long it likes. Once `from` has left, nobody
/// would see that any more. Then `to` has to take something in every [`LAST_WORDS`], or this ends.
fn send_on(
    from: &TcpStream,
    to: &TcpStream,
    mut rest: &[u8],
    has_left: impl Fn(&TcpStream) -> bool,
) -> io::Result<()> {
    let mut left_alone: Option<Instant> = None;
    // By the system, which never takes it back.
    let mut is_told = false;
    while !rest.is_empty() {
        match send(to, rest, SendFlags::DONTWAIT) {
            Ok(count) => {
                rest = &rest[count..];
                left_alone = left_alone.map(|_| Instant::now());
                continue;
            }
            Err(Errno::INTR) => continue,
            Err(Errno::AGAIN) => {}
            Err(why) => return Err(why.into()),
        }
        let left = match left_alone {
            Some(since) => LAST_WORDS.saturating_sub(since.elapsed()),
            None => LOOK,
        };
        if left.is_zero() {
            // A list can miss somebody once, while others come and go.
            if is_told || has_left(from) {
                return Err(io::ErrorKind::TimedOut.into());
            }
            left_alone = None;
            continue;
        }
        let left = Timespec::try_from(left).map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut both = [PollFd::new(to, PollFlags::OUT), PollFd::new(from, LEAVES)];
        // Whoever left stays gone, and asking for them again would come back at once every time.
        let asked = if left_alone.is_some() { 1 } else { 2 };
        let changes = match poll(&mut both[..asked], Some(&left)) {
            Err(Errno::INTR) => continue,
            changes => changes?,
        };
        is_told |= !both[1].revents().is_empty();
        if left_alone.is_none() && (is_told || changes == 0 && has_left(from)) {
            left_alone = Some(Instant::now());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use rustix::net::sockopt::{set_socket_recv_buffer_size, set_socket_send_buffer_size};

    use super::*;

    /// Two ends of one connection. If it is narrow, a pause of the second one is soon felt.
    fn pair(is_narrow: bool) -> (TcpStream, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        if is_narrow {
            set_socket_recv_buffer_size(&listener, 16 * 1024).unwrap();
        }
        let one = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        if is_narrow {
            set_socket_send_buffer_size(&one, 16 * 1024).unwrap();
        }
        (one, listener.accept().unwrap().0)
    }

    /// Too much for the server to take at once, and little enough that all of it leaves the client.
    const UPLOAD: usize = 110 * 1024;

    /// Something is on its way from the first to the last, and the last one reads nothing yet.
    fn upload() -> (TcpStream, thread::JoinHandle<u64>, TcpStream) {
        let ((mut client, from), (to, server)) = (pair(false), pair(true));
        let passes = thread::spawn(move || pass(&from, &to, nobody_knows));
        client.write_all(&[7; UPLOAD]).unwrap();
        thread::sleep(Duration::from_millis(300));
        (client, passes, server)
    }

    #[test]
    fn whoever_leaves_during_an_upload_is_noticed() {
        let (client, passes, _server) = upload();
        let left = Instant::now();
        drop(client);
        assert!(passes.join().unwrap() < UPLOAD as u64);
        let took = left.elapsed();
        assert!(took >= LAST_WORDS && took < LAST_WORDS * 2, "{took:?}");
    }

    #[test]
    fn a_server_that_only_pauses_is_not_cut_off() {
        let (client, passes, mut server) = upload();
        // Longer than any limit that begins with the first look.
        thread::sleep(LOOK + LAST_WORDS + Duration::from_secs(2));
        assert!(!passes.is_finished());
        client.shutdown(Shutdown::Write).unwrap();
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        assert_eq!((all.len(), passes.join().unwrap()), (UPLOAD, UPLOAD as u64));
    }

    /// The kernel's list missed it once.
    #[test]
    fn whoever_only_seemed_to_leave_is_not_cut_off() {
        let ((mut client, from), (to, mut server)) = (pair(false), pair(true));
        let asked = Arc::new(AtomicUsize::new(0));
        let asks = Arc::clone(&asked);
        let once = move |_: &TcpStream| asks.fetch_add(1, Ordering::SeqCst) == 0;
        let passes = thread::spawn(move || pass(&from, &to, once));
        client.write_all(&[7; UPLOAD]).unwrap();
        thread::sleep(LOOK + LAST_WORDS + Duration::from_secs(1));
        assert!(asked.load(Ordering::SeqCst) >= 2 && !passes.is_finished());
        drop(client);
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        assert_eq!((all.len(), passes.join().unwrap()), (UPLOAD, UPLOAD as u64));
    }

    /// Also if that takes longer altogether than a silent one would have, and in one piece.
    #[test]
    fn a_slow_server_gets_everything_after_the_client_has_left() {
        let ((client, from), (to, mut server)) = (pair(false), pair(true));
        drop(client);
        let sends = thread::spawn(move || send_on(&from, &to, &[7; 2 * UPLOAD], nobody_knows));
        let (mut all, began) = (0, Instant::now());
        while began.elapsed() < LAST_WORDS + Duration::from_secs(4) {
            all += server.read(&mut [0; 4096]).unwrap();
            thread::sleep(Duration::from_millis(500));
        }
        assert!(!sends.is_finished(), "too fast to tell");
        let mut rest = Vec::new();
        server.read_to_end(&mut rest).unwrap();
        assert_eq!(all + rest.len(), 2 * UPLOAD);
        sends.join().unwrap().unwrap();
    }

    #[test]
    fn full_rooms_leave_enough_for_another_one() {
        for (for_all, most) in [(8, 1), (120, 7), (512, 32), (2048, 100), (usize::MAX, 100)] {
            assert_eq!(share(for_all), most);
        }
        // With the usual 1024 files. What a room with one server has from its start, its
        // connections, and the names that the system looks for.
        let full = 2 + 2 + MOST_TO_TOOLS + 2 * share(512) + MOST_LOOKUPS;
        assert!(6 * full <= 512, "{full}");
    }

    #[test]
    fn only_a_plain_question_for_a_connection_names_a_server() {
        let name =
            |line: &str| wanted(&format!("{line}\r\nhost: b.example:1\r\n\r\n")).map(str::to_owned);
        assert_eq!(
            name("CONNECT a.example:443 HTTP/1.1"),
            Some("a.example:443".into())
        );
        for line in [
            "GET http://a.example/ HTTP/1.1",
            "connect a.example:443 HTTP/1.1",
            "CONNECT a.example:443",
            "CONNECT a.example:443 HTTP/2",
            "CONNECT a.example:443 b.example:443 HTTP/1.1",
            "CONNECT  a.example:443 HTTP/1.1",
            "",
        ] {
            assert_eq!(name(line), None, "{line}");
        }
    }

    #[test]
    fn of_several_addresses_one_at_the_confirmed_place_is_enough() {
        let why = |confirmed, kinds: &[Option<Reach>]| {
            let route = Route::Direct(confirmed);
            elsewhere(&route.next("a.example:443"), kinds).map(|why| (why.text, why.passing))
        };
        let (far, near) = (Some(Reach::Outside), Some(Reach::OwnNetwork));
        assert_eq!(why(Reach::OwnNetwork, &[None, far, near]), None);
        let moved = "You confirmed a.example:443 as a server in your own network. Now it leads to";
        assert_eq!(
            why(Reach::OwnNetwork, &[None, far]),
            Some((format!("{moved} a server on the internet"), false))
        );
        assert_eq!(
            why(Reach::OwnNetwork, &[None]),
            Some((format!("{moved} nothing that a run may reach"), false))
        );
    }

    #[test]
    fn a_proxy_on_the_way_out_is_named_as_the_reason() {
        let said = |route: &Route, behind| {
            no_answer(&route.next("a.example:443"), "did not answer", behind)
        };
        let far = Route::Direct(Reach::Outside);
        assert_eq!(said(&far, false), "a.example:443 did not answer.");
        let hint = "through a proxy. An account that is paid by use can name it with `--proxy`.";
        assert!(said(&far, true).contains(hint));
        assert!(!said(&Route::Direct(Reach::OwnNetwork), true).contains(hint));
        let proxy = Route::Proxy {
            server: "p.example:3128".into(),
            reach: Reach::Outside,
        };
        assert_eq!(
            said(&proxy, true),
            "Your proxy p.example:3128 did not answer."
        );
    }

    #[test]
    fn only_what_can_be_a_server_is_repeated_and_keeps_its_end() {
        for name in [
            "a.example:443",
            "A_b-1.example.:0443",
            "10.255.0.1:80",
            "[fd00::1]:443",
        ] {
            assert_eq!(named(name).as_deref(), Some(name));
        }
        let long = format!("{}.evil.example:443", "a".repeat(200));
        let shown = named(&long).unwrap();
        assert!(shown.starts_with("…a") && shown.ends_with(".evil.example:443"));
        assert_eq!(shown.chars().count(), LONGEST_NAME + 1);
        for other in [
            "name:secret@a.example:443",
            "a.example:443@b",
            "a.example",
            "a.example:",
            "a.example:+443",
            "a.example:70000",
            ":443",
            "a:b:443",
            "[secret]:443",
            "https://a.example:443",
            "a.example/x:443",
            "a\u{1b}[31m:443",
            "\u{202e}a:443",
            &format!("{}:443", "a".repeat(254)),
        ] {
            assert_eq!(named(other), None, "{other}");
        }
    }
}
