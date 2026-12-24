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
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    os::{fd::AsRawFd, unix::net::UnixListener},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicUsize, Ordering},
        mpsc::{Receiver, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::process::{Resource, getrlimit};

use crate::{
    adapter::{LineKind, LogLine},
    error::Result,
};

#[cfg(target_os = "linux")]
pub(crate) mod hand_over;
mod reach;

pub use reach::Reach;

/// Where that folder is in every room.
pub(crate) const DOOR: &str = "/run/orchard";
/// The name of the socket in its folder. It is there only until the room has handed over its ports.
pub(crate) const SOCKET: &str = "out";
const LONGEST_HEAD: usize = 8 * 1024;
/// For all of what a program asks for.
const PATIENCE: Duration = Duration::from_secs(10);
/// For all addresses of a server together.
const NO_ANSWER: Duration = Duration::from_secs(20);
/// From one room at the same time.
const MOST: usize = 100;
/// The log has a line for each connection up to this many. After that it has the sums at the end.
const MOST_LINES: usize = 200;
/// Different ones that the log names.
const MOST_REFUSED: usize = 20;
/// Of a name that was refused. Its end says whose it is.
const LONGEST_NAME: usize = 100;
/// How often to look whether the last connections are closed.
const TICK: Duration = Duration::from_millis(5);

/// The connections of all rooms. Each needs two open files, and the Host needs some too.
static ALL: AtomicUsize = AtomicUsize::new(0);

fn most_of_all() -> usize {
    let files = getrlimit(Resource::Nofile).current.unwrap_or(4096);
    usize::try_from(files / 4).unwrap_or(MOST).max(1)
}

/// The Host's own tools for one run.
#[derive(Clone)]
pub struct Tools {
    /// Where the Host listens. In the room, this number leads to `take` and not to the Host.
    pub port: u16,
    /// Gets each connection. It must not wait, must answer nothing but the tools of this one run, and
    /// has a limit of its own.
    pub take: Arc<dyn Fn(TcpStream) + Send + Sync>,
}

/// Dropping this closes it, with all that is open.
pub(crate) struct WayOut {
    shared: Arc<Shared>,
    news: Receiver<LogLine>,
}

struct Shared {
    /// By name and port, exactly as they were confirmed.
    servers: BTreeMap<String, Reach>,
    tools: Option<Tools>,
    /// This computer is set up to reach others through a proxy.
    behind_a_proxy: bool,
    state: Mutex<State>,
    news: Sender<LogLine>,
}

#[derive(Default)]
struct State {
    is_closed: bool,
    door: Option<Arc<UnixListener>>,
    ports: Vec<Arc<TcpListener>>,
    next: u64,
    open: BTreeMap<u64, Vec<Arc<TcpStream>>>,
    refused: BTreeSet<String>,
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
    /// Waits in `folder`, which has to be new, for the ports of the room: those of [`local`], and one
    /// for everything else.
    pub(crate) fn open(
        folder: &Path,
        servers: BTreeMap<String, Reach>,
        tools: Option<Tools>,
    ) -> Result<Self> {
        // What is there already is somebody else's.
        let door = Arc::new(through(folder, UnixListener::bind)?);
        let (send, news) = channel();
        let shared = Arc::new(Shared {
            servers,
            tools,
            behind_a_proxy: behind_a_proxy(),
            state: Mutex::new(State {
                door: Some(Arc::clone(&door)),
                ..State::default()
            }),
            news: send,
        });
        let way = Self {
            shared: Arc::clone(&shared),
            news,
        };
        let socket = folder.join(SOCKET);
        thread::Builder::new().spawn(move || {
            if let Err(why) = shared.answer(&door, &socket)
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
            let end = Instant::now() + Duration::from_secs(1);
            while !self.shared.state().open.is_empty() && Instant::now() < end {
                thread::sleep(TICK);
            }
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
pub(crate) fn local(servers: &BTreeMap<String, Reach>, tools: Option<&Tools>) -> Vec<u16> {
    ports(servers, tools).into_keys().collect()
}

fn ports(servers: &BTreeMap<String, Reach>, tools: Option<&Tools>) -> BTreeMap<u16, To> {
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
    fn answer(self: &Arc<Self>, door: &UnixListener, socket: &Path) -> io::Result<()> {
        let room = door.accept();
        fs::remove_file(socket)?;
        self.state().door = None;
        let (room, _) = room?;
        let ports = ports(&self.servers, self.tools.as_ref());
        let numbers: Vec<_> = ports.keys().copied().collect();
        let taken = hand_over::take(&room, &numbers)?;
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
        hand_over::done(room)
    }

    #[cfg(not(target_os = "linux"))]
    fn answer(self: &Arc<Self>, _: &UnixListener, _: &Path) -> io::Result<()> {
        let _ = (Self::listen, ports, To::Asked);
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
            let _ = one.shutdown(Shutdown::Both);
        }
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
                self.say_once(format!(
                    "The room had more than {MOST} connections at once, or all rooms together had too \
                     many. Orchard closed the new ones."
                ));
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

    fn enter(self: &Arc<Self>, from: &Arc<TcpStream>) -> Option<Placed> {
        let mut state = self.state();
        if state.is_closed || state.open.len() >= MOST {
            return None;
        }
        if ALL.fetch_add(1, Ordering::SeqCst) >= most_of_all() {
            ALL.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        let number = state.next;
        state.next += 1;
        state.open.insert(number, vec![Arc::clone(from)]);
        Some(Placed {
            shared: Arc::clone(self),
            number,
        })
    }

    fn refuse(&self, server: &str) {
        let name = shown(server);
        let mut state = self.state();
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
        let sums = std::mem::take(&mut self.state().sums);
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
}

impl Drop for Placed {
    fn drop(&mut self) {
        self.shared.state().open.remove(&self.number);
        ALL.fetch_sub(1, Ordering::SeqCst);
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
                let head = head(from)?;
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
        let there = thread::Builder::new().spawn(move || pass(&one, &other));
        // Without that thread nothing could be sent.
        let there = there.inspect_err(|_| drop(to.shutdown(Shutdown::Both)))?;
        let got = pass(&to, from);
        let sent = there.join().unwrap_or_default();
        self.shared.passed(&server, began, sent, got);
        Ok(())
    }

    fn connect(&self, server: &str) -> std::result::Result<Arc<TcpStream>, No> {
        let shared = &self.shared;
        // Before any question for the name, because the question itself could carry something out.
        let Some(&confirmed) = shared.servers.get(server) else {
            shared.refuse(server);
            return Err(No::NotConfirmed);
        };
        let found = reach::addresses(server, confirmed);
        let Ok(mut found) = found else {
            shared.say_once(self.no_answer(server, "has no address here"));
            return Err(No::NotThere);
        };
        let is_host = |at: &SocketAddr| {
            let own = shared.tools.as_ref().map(|tools| tools.port);
            confirmed == Reach::ThisComputer && own == Some(at.port())
        };
        found.retain(|at| !is_host(at));
        if found.is_empty() {
            let what = match confirmed {
                Reach::Outside => "a server on the internet",
                Reach::OwnNetwork => "a server in your own network",
                Reach::ThisComputer => "a server on this computer",
            };
            shared.say_once(format!(
                "You confirmed {server} as {what}. It leads elsewhere now, so Orchard did not connect."
            ));
            return Err(No::NotConfirmed);
        }
        let end = Instant::now() + NO_ANSWER;
        for address in found {
            let left = end.saturating_duration_since(Instant::now()).min(PATIENCE);
            if left.is_zero() || shared.state().is_closed {
                break;
            }
            if let Ok(to) = TcpStream::connect_timeout(&address, left) {
                return self.keep(to).ok_or(No::NotThere);
            }
        }
        shared.say_once(self.no_answer(server, "did not answer"));
        Err(No::NotThere)
    }

    /// `None` if the room has ended meanwhile.
    fn keep(&self, to: TcpStream) -> Option<Arc<TcpStream>> {
        let mut state = self.shared.state();
        if state.is_closed {
            return None;
        }
        let to = Arc::new(to);
        state.open.get_mut(&self.number)?.push(Arc::clone(&to));
        Some(to)
    }

    fn no_answer(&self, server: &str, what: &str) -> String {
        let outside = self.shared.servers.get(server) == Some(&Reach::Outside);
        no_answer(server, what, outside && self.shared.behind_a_proxy)
    }
}

fn no_answer(server: &str, what: &str, needs_a_proxy: bool) -> String {
    let hint = match needs_a_proxy {
        true => {
            " This computer is set up to reach the internet through a proxy, and a closed room \
                 cannot use that yet."
        }
        false => "",
    };
    format!("{server} {what}.{hint}")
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

/// Up to the empty line, byte by byte, because what follows is for the other side.
fn head(mut from: &TcpStream) -> io::Result<String> {
    let end = Instant::now() + PATIENCE;
    let mut head = Vec::new();
    let mut one = [0];
    while !head.ends_with(b"\r\n\r\n") {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        from.set_read_timeout(Some(left))?;
        if head.len() == LONGEST_HEAD || from.read(&mut one)? == 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        head.push(one[0]);
    }
    String::from_utf8(head).map_err(|_| io::ErrorKind::InvalidData.into())
}

/// An agent chose this text. Only what names are made of is left, and the end if it is long.
fn shown(server: &str) -> String {
    let is_plain = |c: char| c.is_ascii_alphanumeric() || ".-_:[]".contains(c);
    let plain: String = server
        .chars()
        .map(|c| if is_plain(c) { c } else { '?' })
        .collect();
    match plain.len().checked_sub(LONGEST_NAME) {
        None | Some(0) => plain,
        Some(more) => format!("…{}", &plain[more..]),
    }
}

/// Passes everything on, one way, and says how much. A reader that is slow holds up only this.
fn pass(mut from: &TcpStream, mut to: &TcpStream) -> u64 {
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
            Ok(count) => to.write_all(&buffer[..count]).map(|()| count),
            Err(error) => Err(error),
        };
        let Ok(count) = passed else {
            let _ = (from.shutdown(Shutdown::Both), to.shutdown(Shutdown::Both));
            return all;
        };
        all += count as u64;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn a_proxy_on_the_way_out_is_named_as_the_reason() {
        let said = |needs| no_answer("a.example:443", "did not answer", needs);
        assert_eq!(said(false), "a.example:443 did not answer.");
        assert!(said(true).contains("through a proxy, and a closed room cannot use that yet"));
    }

    #[test]
    fn a_refused_name_is_inert_and_keeps_its_end() {
        assert_eq!(shown("a.example:443"), "a.example:443");
        assert_eq!(shown("a\u{1b}[31m<b>\n\u{202e}/x"), "a?[31m?b????x");
        let long = shown(&format!("{}.evil.example:443", "a".repeat(500)));
        assert!(long.starts_with("…a") && long.ends_with(".evil.example:443"));
        assert_eq!(long.chars().count(), LONGEST_NAME + 1);
    }
}
