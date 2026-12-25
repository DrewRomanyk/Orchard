//! The only way into a room, for a server in it that the owner opens in a browser. Linux only: there
//! a room has a network of its own, which nothing outside reaches.
//!
//! Orchard itself listens on this computer. For each connection it asks the first process of the
//! room for a new socket. That one belongs to the network of the room for ever, so it reaches the
//! server there and nothing else. Orchard connects it and passes the bytes. **It never hands a
//! socket or a file into the room:** a connection from outside would be a way out.
//!
//! They talk over a pair of sockets without a name, so no other program can find it. The first
//! process has its end as standard input and passes it on to nobody. What comes out of there is
//! still looked at like something from a stranger.

use std::{
    cell::Cell,
    collections::BTreeMap,
    env, fs,
    io::{self, BufRead, BufReader, IoSlice, IoSliceMut},
    mem::MaybeUninit,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream},
    ops::RangeInclusive,
    os::fd::{AsFd, OwnedFd},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError, TryLockError,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use rustix::{
    cmsg_space,
    event::{PollFd, PollFlags, Timespec, poll},
    io::{Errno, fcntl_dupfd_cloexec, retry_on_intr},
    net::{
        AddressFamily, RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, ReturnFlags,
        SendAncillaryBuffer, SendAncillaryMessage, SendFlags, SocketFlags, SocketType, connect,
        ipproto, recv, recvmsg, send, sendmsg, socket_with, socketpair,
        sockopt::{socket_acceptconn, socket_domain, socket_protocol, socket_type},
    },
    process::{DumpableBehavior, set_dumpable_behavior},
};

use crate::{
    error::{Result, refused},
    way_out::{Files, for_all, pass, pass_by, share, stands},
};

/// The variable with the port of the server. Only the first process in there gets it.
const WAY_IN: &str = "ORCHARD_WAY_IN";
/// For the first process of the room to answer. It only looks at a list and makes a socket.
const ANSWER: Duration = Duration::from_secs(2);
/// For the server to take a connection. It does not once too many wait for it.
const PATIENCE: Duration = Duration::from_secs(5);
const TICK: Duration = Duration::from_millis(2);
/// What one side gets to take what is left, or to say something more, once the other has left.
/// Without an end, a server that never closes anything would soon have all places.
const LAST_WORDS: Duration = Duration::from_secs(10);
/// How often to ask whether a browser left whose bytes nobody takes.
const LOOK: Duration = Duration::from_secs(2);

/// What the first process answers: the number of the question, and one of the words below.
type Said = [u8; 5];
const NOBODY: u8 = 0;
const FOUR: u8 = 4;
const SIX: u8 = 6;
const UNKNOWN: u8 = 255;

/// Orchard's side. Dropping this closes it with all that is open, and gives the port back.
pub struct WayIn {
    shared: Arc<Shared>,
    /// Until the room starts.
    listeners: Vec<Arc<TcpListener>>,
    of_the_room: Option<OwnedFd>,
    threads: Vec<JoinHandle<()>>,
}

struct Shared {
    port: u16,
    end: OwnedFd,
    /// The number of the last question. One at a time.
    asked: Mutex<u32>,
    state: Mutex<State>,
    /// For both ends and both addresses.
    _files: Files,
}

#[derive(Default)]
struct State {
    is_closed: bool,
    listeners: Vec<Arc<TcpListener>>,
    next: u64,
    open: BTreeMap<u64, Vec<Arc<TcpStream>>>,
}

impl WayIn {
    /// Takes the first of these ports that is free at every address where a browser looks for this
    /// computer. So from here on no other program can answer there. `None` if all are taken.
    pub fn open(among: RangeInclusive<u16>) -> Result<Option<Self>> {
        let Some(files) = Files::take(4) else {
            return refused("Orchard already uses as many open files for rooms as it may");
        };
        for port in among {
            let Some(listeners) = both(port)? else {
                continue;
            };
            let kind = SocketType::SEQPACKET;
            let (end, of_the_room) =
                socketpair(AddressFamily::UNIX, kind, SocketFlags::CLOEXEC, None)
                    .map_err(io::Error::from)?;
            let state = State {
                listeners: listeners.clone(),
                ..State::default()
            };
            let shared = Shared {
                port,
                end,
                asked: Mutex::default(),
                state: Mutex::new(state),
                _files: files,
            };
            return Ok(Some(Self {
                shared: Arc::new(shared),
                listeners,
                of_the_room: Some(of_the_room),
                threads: Vec::new(),
            }));
        }
        Ok(None)
    }

    /// The same number outside and in the room.
    pub fn port(&self) -> u16 {
        self.shared.port
    }

    /// Gives this room its end, before it starts. Not for the program in it.
    pub(crate) fn lead_into(&mut self, room: &mut Command) -> Result<()> {
        let Some(end) = self.of_the_room.take() else {
            return refused("This way in already leads into a room");
        };
        room.env(WAY_IN, self.port().to_string())
            .stdin(Stdio::from(end));
        Ok(())
    }

    /// Lets connections in from now on.
    pub(crate) fn begin(&mut self) -> io::Result<()> {
        for listener in std::mem::take(&mut self.listeners) {
            let shared = Arc::clone(&self.shared);
            let listens = thread::Builder::new().spawn(move || shared.listen(&listener))?;
            self.threads.push(listens);
        }
        Ok(())
    }

    /// Whether a server in the room listens on the port. An error means that nobody knows.
    pub(crate) fn is_answered(&self) -> io::Result<bool> {
        Ok(self.shared.ask()?.is_some())
    }

    /// Once this is back, others can have the port.
    pub(crate) fn close(&mut self) {
        self.shared.close();
        self.listeners.clear();
        for listens in self.threads.drain(..) {
            let _ = listens.join();
        }
    }
}

impl Drop for WayIn {
    fn drop(&mut self) {
        self.close();
    }
}

/// A browser looks for a name under `localhost` at both. `None` if somebody has one of them.
fn both(port: u16) -> io::Result<Option<Vec<Arc<TcpListener>>>> {
    let mut all = Vec::new();
    for address in [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()] {
        match TcpListener::bind(SocketAddr::new(address, port)) {
            Ok(listener) => all.push(Arc::new(listener)),
            Err(why) if why.kind() == io::ErrorKind::AddrInUse => return Ok(None),
            // This computer has no such address, so no other program can have it either.
            Err(why) if address.is_ipv6() && has_no_six(&why) => {}
            Err(why) => return Err(why),
        }
    }
    Ok(Some(all))
}

fn has_no_six(why: &io::Error) -> bool {
    let known = [Errno::ADDRNOTAVAIL, Errno::AFNOSUPPORT];
    known
        .map(|one| Some(one.raw_os_error()))
        .contains(&why.raw_os_error())
}

fn local(family: u8, port: u16) -> SocketAddr {
    match family {
        FOUR => (Ipv4Addr::LOCALHOST, port).into(),
        _ => (Ipv6Addr::LOCALHOST, port).into(),
    }
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        // Nothing panics halfway through a change.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn close(&self) {
        let mut state = self.state();
        state.is_closed = true;
        for listener in state.listeners.drain(..) {
            let _ = rustix::net::shutdown(&*listener, rustix::net::Shutdown::Both);
        }
        for one in state.open.values().flatten() {
            let _ = one.shutdown(Shutdown::Both);
        }
        drop(state);
        // Whoever waits for an answer of the room gets none.
        let _ = rustix::net::shutdown(&self.end, rustix::net::Shutdown::Both);
    }

    fn listen(self: &Arc<Self>, listener: &TcpListener) {
        loop {
            let from = listener.accept();
            if self.state().is_closed {
                return;
            }
            let place = from.map(|(from, _)| self.enter(Arc::new(from)));
            let Ok(Some(place)) = place else {
                // Too many connections or files. Trying again at once would keep this busy.
                thread::sleep(Duration::from_millis(10));
                continue;
            };
            // Without a thread the place is dropped, and that closes it.
            let _ = thread::Builder::new().spawn(move || place.lead());
        }
    }

    /// `None` if there is no place for it. Then it is closed at once.
    fn enter(self: &Arc<Self>, from: Arc<TcpStream>) -> Option<Placed> {
        let mut state = self.state();
        if state.is_closed || state.open.len() >= share(for_all()) {
            return None;
        }
        let files = Files::take(2)?;
        let number = state.next;
        state.next += 1;
        state.open.insert(number, vec![Arc::clone(&from)]);
        Some(Placed {
            shared: Arc::clone(self),
            number,
            from,
            _files: files,
        })
    }

    /// A new socket of the room and where the server listens. `None` if nobody does.
    fn ask(&self) -> io::Result<Option<(OwnedFd, SocketAddr)>> {
        let end = Instant::now() + ANSWER;
        // Not an ordinary wait: whoever comes last would have to wait for all the others.
        let mut asked = loop {
            match self.asked.try_lock() {
                Ok(asked) => break asked,
                Err(TryLockError::Poisoned(asked)) => break asked.into_inner(),
                Err(TryLockError::WouldBlock) if Instant::now() < end => thread::sleep(TICK),
                Err(TryLockError::WouldBlock) => return Err(io::ErrorKind::TimedOut.into()),
            }
        };
        *asked = asked.wrapping_add(1);
        let number = asked.to_ne_bytes();
        let flags = SendFlags::DONTWAIT | SendFlags::NOSIGNAL;
        send(&self.end, &number, flags)?;
        loop {
            readable(&self.end, end)?;
            let (said, files) = hear(&self.end)?;
            // An answer that came too late for its question.
            if said[..4] != number {
                continue;
            }
            return judge(said[4], files, self.port);
        }
    }
}

/// Nothing is read after `end`, also if there always is something.
fn readable(from: &OwnedFd, end: Instant) -> io::Result<()> {
    loop {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        let left = Timespec::try_from(left).map_err(|_| io::ErrorKind::InvalidInput)?;
        match poll(&mut [PollFd::new(from, PollFlags::IN)], Some(&left)) {
            Ok(0) | Err(Errno::INTR) => {}
            Ok(_) => return Ok(()),
            Err(why) => return Err(why.into()),
        }
    }
}

fn something_else() -> io::Error {
    io::Error::other("the room answered something else than a new connection")
}

/// Exactly one answer. The system closes whatever does not fit.
fn hear(from: &OwnedFd) -> io::Result<(Said, Vec<OwnedFd>)> {
    let mut said = Said::default();
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(1))];
    let mut with = RecvAncillaryBuffer::new(&mut space);
    let flags = RecvFlags::CMSG_CLOEXEC | RecvFlags::DONTWAIT;
    let got = recvmsg(from, &mut [IoSliceMut::new(&mut said)], &mut with, flags)?;
    let files = with.drain().filter_map(|one| match one {
        RecvAncillaryMessage::ScmRights(files) => Some(files),
        _ => None,
    });
    let files: Vec<OwnedFd> = files.flatten().collect();
    if got.bytes == 0 {
        return Err(io::ErrorKind::NotConnected.into());
    }
    let cut = ReturnFlags::TRUNC | ReturnFlags::CTRUNC;
    match got.bytes == said.len() && !got.flags.intersects(cut) {
        true => Ok((said, files)),
        false => Err(something_else()),
    }
}

fn judge(
    word: u8,
    mut files: Vec<OwnedFd>,
    port: u16,
) -> io::Result<Option<(OwnedFd, SocketAddr)>> {
    let file = files.pop();
    match (word, file, files.is_empty()) {
        (NOBODY, None, true) => Ok(None),
        (UNKNOWN, None, true) => Err(io::Error::other(
            "the room could not say whether a program listens there",
        )),
        (FOUR | SIX, Some(file), true) if is_new(&file, word)? => {
            Ok(Some((file, local(word, port))))
        }
        _ => Err(something_else()),
    }
}

/// Nothing but a TCP socket that was never used. Then only Orchard says where it leads, and that is
/// a number on which Orchard itself has every address of this computer. So not even a socket from
/// outside the room could reach another program of the owner.
fn is_new(file: &OwnedFd, family: u8) -> io::Result<bool> {
    let right = match family {
        FOUR => AddressFamily::INET,
        _ => AddressFamily::INET6,
    };
    if socket_domain(file)? != right
        || socket_type(file)? != SocketType::STREAM
        || socket_protocol(file)? != Some(ipproto::TCP)
        || socket_acceptconn(file)?
    {
        return Ok(false);
    }
    let socket = TcpStream::from(file.try_clone()?);
    Ok(socket.peer_addr().is_err() && socket.local_addr()?.port() == 0)
}

/// One connection. Dropping this closes it and makes place for another.
struct Placed {
    shared: Arc<Shared>,
    number: u64,
    from: Arc<TcpStream>,
    _files: Files,
}

impl Drop for Placed {
    fn drop(&mut self) {
        self.shared.state().open.remove(&self.number);
    }
}

impl Placed {
    /// Whatever fails, the browser finds a closed connection, as at any other server.
    fn lead(&self) {
        if let Ok(Some((to, address))) = self.shared.ask()
            && let Ok(to) = self.connect(to, &address)
        {
            both_ways(&self.from, &to);
        }
    }

    fn connect(&self, to: OwnedFd, address: &SocketAddr) -> io::Result<Arc<TcpStream>> {
        let to = Arc::new(TcpStream::from(to));
        to.set_nonblocking(true)?;
        self.begin(&to, || connect(&to, address))?;
        stands(&to, Instant::now() + PATIENCE)?;
        Ok(to)
    }

    /// `connects` can wait long, because whoever made the socket can still change how it behaves. So
    /// nobody waits for that: the end of the way in finds the socket before it, and this looks once
    /// more after it.
    fn begin(
        &self,
        to: &Arc<TcpStream>,
        connects: impl FnOnce() -> rustix::io::Result<()>,
    ) -> io::Result<()> {
        let ended = || io::Error::from(io::ErrorKind::NotConnected);
        let mut state = self.shared.state();
        if state.is_closed {
            return Err(ended());
        }
        let own = state.open.get_mut(&self.number).ok_or_else(ended)?;
        own.push(Arc::clone(to));
        drop(state);
        let begun = connects();
        if self.shared.state().is_closed {
            let _ = to.shutdown(Shutdown::Both);
            return Err(ended());
        }
        match begun {
            Ok(()) | Err(Errno::INPROGRESS) => Ok(()),
            Err(why) => Err(why.into()),
        }
    }
}

/// Comes back when nothing goes through any more. `one` is the browser.
fn both_ways(one: &Arc<TcpStream>, other: &Arc<TcpStream>) {
    let ((there, is_there), (back, is_back)) = (channel(), channel());
    let (from, to) = (Arc::clone(one), Arc::clone(other));
    let sends = thread::Builder::new().spawn(move || {
        let was_found = Cell::new(false);
        let send = |bytes: &[u8]| send_on(&from, &to, bytes, |one| has_left(one, &was_found));
        pass_by(&from, &to, send);
        last_words(&from, &to, there, &is_back);
    });
    if let Ok(sends) = sends {
        // If the browser leaves with something unread, the system ends this by itself.
        pass(other, one);
        last_words(one, other, back, &is_there);
        let _ = sends.join();
    }
    let _ = (one.shutdown(Shutdown::Both), other.shutdown(Shutdown::Both));
}

/// `own` is dropped when this side is done. The other one does the same.
fn last_words(one: &TcpStream, two: &TcpStream, own: Sender<()>, other: &Receiver<()>) {
    drop(own);
    if other.recv_timeout(LAST_WORDS) == Err(RecvTimeoutError::Timeout) {
        let _ = (one.shutdown(Shutdown::Both), two.shutdown(Shutdown::Both));
    }
}

/// As long as the browser is there, the server may pause however long it likes. Once the browser has
/// left, nobody would see that any more. Then the server has to take something in every
/// [`LAST_WORDS`], or this ends. The system tells who left only after everything that they had sent
/// before was taken, so `has_left` is asked too.
fn send_on(
    browser: &TcpStream,
    server: &TcpStream,
    mut rest: &[u8],
    has_left: impl Fn(&TcpStream) -> bool,
) -> io::Result<()> {
    let mut left_alone: Option<Instant> = None;
    // By the system, which never takes it back.
    let mut is_told = false;
    while !rest.is_empty() {
        match send(server, rest, SendFlags::DONTWAIT) {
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
            if is_told || has_left(browser) {
                return Err(io::ErrorKind::TimedOut.into());
            }
            left_alone = None;
            continue;
        }
        let left = Timespec::try_from(left).map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut both = [
            PollFd::new(server, PollFlags::OUT),
            PollFd::new(browser, PollFlags::RDHUP),
        ];
        // Whoever left stays gone, and asking for them again would come back at once every time.
        let asked = if left_alone.is_some() { 1 } else { 2 };
        let changes = match poll(&mut both[..asked], Some(&left)) {
            Err(Errno::INTR) => continue,
            changes => changes?,
        };
        is_told |= !both[1].revents().is_empty();
        if left_alone.is_none() && (is_told || changes == 0 && has_left(browser)) {
            left_alone = Some(Instant::now());
        }
    }
    Ok(())
}

/// Whether the browser sends nothing any more. The kernel's list has its end only if it is in the
/// same network as Orchard, which is not so for one in a container, for example. So whoever is
/// missing has left only if they were found before. If nobody knows, the browser counts as there.
fn has_left(browser: &TcpStream, was_found: &Cell<bool>) -> bool {
    let sends = || {
        let (own, other) = (browser.local_addr()?, browser.peer_addr()?);
        let list = match own {
            SocketAddr::V4(_) => "/proc/self/net/tcp",
            SocketAddr::V6(_) => "/proc/self/net/tcp6",
        };
        still_sends(BufReader::new(fs::File::open(list)?), &other, &own)
    };
    match sends() {
        Ok(Some(sends)) => {
            was_found.set(true);
            !sends
        }
        Ok(None) => was_found.get(),
        Err(_) => false,
    }
}

/// The end at `from` that is connected with `to`. `None` if the list does not have it.
fn still_sends(list: impl BufRead, from: &SocketAddr, to: &SocketAddr) -> io::Result<Option<bool>> {
    // It stands, or only the other side is done.
    const SENDS: [&str; 2] = ["01", "08"];
    let shown = |at: &SocketAddr| match at.ip() {
        IpAddr::V4(ip) => format!("{}:{:04X}", words(&ip.octets()), at.port()),
        IpAddr::V6(ip) => format!("{}:{:04X}", words(&ip.octets()), at.port()),
    };
    let ends = [shown(from), shown(to)];
    for line in list.lines().skip(1) {
        let line = line?;
        let mut parts = line.split_whitespace().skip(1);
        if ends.iter().all(|end| parts.next() == Some(end)) {
            return Ok(Some(
                parts.next().is_some_and(|state| SENDS.contains(&state)),
            ));
        }
    }
    Ok(None)
}

/// The side of the first process of the room.
pub(crate) struct Inside {
    port: u16,
    end: OwnedFd,
}

impl Inside {
    /// `None` in every room without a way in, such as the one of a check.
    pub(crate) fn find() -> io::Result<Option<Self>> {
        let Some(port) = env::var_os(WAY_IN) else {
            return Ok(None);
        };
        let port = port.to_str().and_then(|port| port.parse().ok());
        let port = port.ok_or_else(|| io::Error::other("Orchard starts this itself"))?;
        let end = fcntl_dupfd_cloexec(io::stdin(), 3)?;
        Ok(Some(Self { port, end }))
    }

    /// Answers from now on, and until this process ends. `program` gets nothing of it.
    pub(crate) fn give(self, program: &mut Command) -> io::Result<()> {
        // Otherwise a program of the same user could take the open files of this process where the
        // system lets it look into others, and then answer in its name.
        set_dumpable_behavior(DumpableBehavior::NotDumpable)?;
        program.env_remove(WAY_IN).stdin(Stdio::null());
        thread::Builder::new().spawn(move || while self.answer().is_ok() {})?;
        Ok(())
    }

    fn answer(&self) -> io::Result<()> {
        let mut number = [0; 4];
        let flags = RecvFlags::empty();
        let (_, length) = retry_on_intr(|| recv(&self.end, &mut number[..], flags))?;
        if length != number.len() {
            return Err(io::ErrorKind::NotConnected.into());
        }
        let new = || {
            let word = listens(self.port)?;
            let family = match word {
                NOBODY => return Ok((word, None)),
                FOUR => AddressFamily::INET,
                _ => AddressFamily::INET6,
            };
            let (kind, flags) = (SocketType::STREAM, SocketFlags::CLOEXEC);
            Ok::<_, io::Error>((word, Some(socket_with(family, kind, flags, None)?)))
        };
        let (word, file) = new().unwrap_or((UNKNOWN, None));
        reply(&self.end, number, word, file.as_ref())
    }
}

fn reply(to: &OwnedFd, number: [u8; 4], word: u8, file: Option<&OwnedFd>) -> io::Result<()> {
    let files: Vec<_> = file.iter().map(|file| file.as_fd()).collect();
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(1))];
    let mut with = SendAncillaryBuffer::new(&mut space);
    if !files.is_empty() && !with.push(SendAncillaryMessage::ScmRights(&files)) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let said = [&number[..], &[word]].concat();
    let flags = SendFlags::NOSIGNAL;
    retry_on_intr(|| sendmsg(to, &[IoSlice::new(&said)], &mut with, flags))?;
    Ok(())
}

/// Where a server listens that the address of this family reaches, from the kernel's own list. So
/// no server has to answer a connection that nobody uses.
fn listens(port: u16) -> io::Result<u8> {
    let list = |name| fs::File::open(name).map(BufReader::new);
    in_lists(
        list("/proc/self/net/tcp"),
        list("/proc/self/net/tcp6"),
        port,
    )
}

/// A kernel without the longer addresses has no second list.
fn in_lists<L: BufRead>(four: io::Result<L>, six: io::Result<L>, port: u16) -> io::Result<u8> {
    let any = (Ipv4Addr::UNSPECIFIED, Ipv6Addr::UNSPECIFIED);
    let this = (Ipv4Addr::LOCALHOST, Ipv6Addr::LOCALHOST);
    let short = [any.0, this.0].map(|address| (words(&address.octets()), FOUR));
    let long = [any.1, this.1].map(|address| (words(&address.octets()), SIX));
    let mapped = [any.0, this.0].map(|address| (words(&address.to_ipv6_mapped().octets()), FOUR));
    let found = in_list(four?, &short, port)?;
    match six {
        _ if found != NOBODY => Ok(found),
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(NOBODY),
        six => in_list(six?, &[long, mapped].concat(), port),
    }
}

/// As the kernel writes an address there: four bytes at a time, as a number of this processor.
fn words(address: &[u8]) -> String {
    let word = |four: &[u8]| {
        let four = four.try_into().unwrap_or_default();
        format!("{:08X}", u32::from_ne_bytes(four))
    };
    address.chunks(4).map(word).collect()
}

/// The ones that listen come first. So connections, however many, cost nothing here.
fn in_list(list: impl BufRead, addresses: &[(String, u8)], port: u16) -> io::Result<u8> {
    const LISTENS: &str = "0A";
    for line in list.lines().skip(1) {
        let line = line?;
        let mut parts = line.split_whitespace().skip(1);
        let (own, state) = (parts.next(), parts.nth(1));
        let (Some(own), Some(state)) = (own, state) else {
            return Err(io::Error::other("the list of ports cannot be read"));
        };
        if state != LISTENS {
            return Ok(NOBODY);
        }
        let known = |(address, _): &&(String, u8)| own == format!("{address}:{port:04X}");
        if let Some((_, family)) = addresses.iter().find(known) {
            return Ok(*family);
        }
    }
    Ok(NOBODY)
}

#[cfg(test)]
mod tests {
    use std::{
        fs::File,
        io::{Read, Write},
        net::UdpSocket,
        os::unix::net::UnixStream,
        sync::atomic::{AtomicUsize, Ordering},
    };

    use rustix::net::{
        bind, listen,
        sockopt::{set_socket_recv_buffer_size, set_socket_send_buffer_size},
    };

    use super::*;

    /// What a first process that somebody took over could answer.
    fn ask(answer: impl FnOnce(&OwnedFd, [u8; 4]) + Send + 'static) -> io::Result<Option<u16>> {
        let mut way_in = WayIn::open(24000..=24999).unwrap().unwrap();
        let end = way_in.of_the_room.take().unwrap();
        let answers = thread::spawn(move || {
            let mut number = [0; 4];
            recv(&end, &mut number[..], RecvFlags::empty()).unwrap();
            answer(&end, number);
            end
        });
        let port = way_in.port();
        let got = way_in.shared.ask();
        drop(answers.join().unwrap());
        got.map(|got| {
            got.map(|(_, address)| {
                assert!(address.ip().is_loopback() && address.port() == port);
                port
            })
        })
    }

    fn new(family: AddressFamily) -> OwnedFd {
        socket_with(family, SocketType::STREAM, SocketFlags::CLOEXEC, None).unwrap()
    }

    /// One answer with these files, however long and however many.
    fn send_all(to: &OwnedFd, said: &[u8], files: &[OwnedFd]) {
        let files: Vec<_> = files.iter().map(AsFd::as_fd).collect();
        let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(9))];
        let mut with = SendAncillaryBuffer::new(&mut space);
        assert!(files.is_empty() || with.push(SendAncillaryMessage::ScmRights(&files)));
        sendmsg(to, &[IoSlice::new(said)], &mut with, SendFlags::empty()).unwrap();
    }

    #[test]
    fn a_new_connection_or_nobody_is_all_that_the_host_takes() {
        for (word, family) in [(FOUR, AddressFamily::INET), (SIX, AddressFamily::INET6)] {
            let got = ask(move |end, number| {
                reply(end, number, word, Some(&new(family))).unwrap();
            });
            assert!(got.unwrap().is_some());
        }
        let got = ask(|end, number| reply(end, number, NOBODY, None).unwrap());
        assert_eq!(got.unwrap(), None);
        assert!(ask(|end, number| reply(end, number, UNKNOWN, None).unwrap()).is_err());
    }

    #[test]
    fn another_kind_of_file_is_refused() {
        let listener = || TcpListener::bind("127.0.0.1:0").unwrap();
        let there = listener();
        let connected = TcpStream::connect(there.local_addr().unwrap()).unwrap();
        let bound = UdpSocket::bind("127.0.0.1:0").unwrap();
        let others: [(&str, OwnedFd); 6] = [
            ("a server", listener().into()),
            ("a connection that stands", connected.into()),
            ("a socket without connections", bound.into()),
            (
                "a socket of this computer",
                UnixStream::pair().unwrap().0.into(),
            ),
            ("a file", File::open("/dev/null").unwrap().into()),
            ("the other kind of address", new(AddressFamily::INET6)),
        ];
        for (what, file) in others {
            let got = ask(move |end, number| reply(end, number, FOUR, Some(&file)).unwrap());
            assert!(got.is_err(), "{what}");
        }
    }

    #[test]
    fn another_number_of_files_or_another_length_is_refused() {
        let four = || new(AddressFamily::INET);
        for (word, count) in [
            (FOUR, 0),
            (FOUR, 2),
            (FOUR, 9),
            (NOBODY, 1),
            (UNKNOWN, 1),
            (7, 1),
        ] {
            let files: Vec<_> = (0..count).map(|_| four()).collect();
            let got = ask(move |end, number| {
                send_all(end, &[&number[..], &[word]].concat(), &files);
            });
            assert!(got.is_err(), "{word} with {count}");
        }
        for length in [1, 4, 6, 60_000] {
            let file = four();
            let got = ask(move |end, number| {
                let mut said = [&number[..], &[FOUR]].concat();
                said.resize(length, 0);
                send_all(end, &said, &[file]);
            });
            assert!(got.is_err(), "{length}");
        }
    }

    /// A way in, and what the first process of its room does on a thread of its own.
    fn played(first: impl FnOnce(OwnedFd) + Send + 'static) -> (WayIn, JoinHandle<()>) {
        let mut way_in = WayIn::open(24000..=24999).unwrap().unwrap();
        let end = way_in.of_the_room.take().unwrap();
        (way_in, thread::spawn(move || first(end)))
    }

    fn question(end: &OwnedFd) -> [u8; 4] {
        let mut number = [0; 4];
        recv(end, &mut number[..], RecvFlags::empty()).unwrap();
        number
    }

    /// The first process answers the first question only after the second.
    #[test]
    fn an_answer_that_comes_too_late_is_not_taken_for_the_next_one() {
        let (way_in, answers) = played(|end| {
            let (first, second) = (question(&end), question(&end));
            reply(&end, first, FOUR, Some(&new(AddressFamily::INET))).unwrap();
            reply(&end, second, NOBODY, None).unwrap();
            // Until the other side is gone.
            question(&end);
        });
        let first = way_in.shared.ask().unwrap_err();
        assert_eq!(first.kind(), io::ErrorKind::TimedOut);
        assert!(way_in.shared.ask().unwrap().is_none());
        drop(way_in);
        answers.join().unwrap();
    }

    #[test]
    fn neither_silence_nor_a_flood_of_old_answers_takes_more_than_the_time_for_one() {
        let in_time = |(way_in, answers): (WayIn, JoinHandle<()>)| {
            let began = Instant::now();
            let got = way_in.shared.ask();
            assert_eq!(got.unwrap_err().kind(), io::ErrorKind::TimedOut);
            let took = began.elapsed();
            assert!(
                took >= ANSWER && took < ANSWER + Duration::from_secs(1),
                "{took:?}"
            );
            drop(way_in);
            answers.join().unwrap();
        };
        in_time(played(|end| {
            question(&end);
            question(&end);
        }));
        // Until nobody reads them any more.
        in_time(played(|end| {
            let mut earlier = question(&end);
            earlier[0] = earlier[0].wrapping_sub(1);
            while reply(&end, earlier, NOBODY, None).is_ok() {}
        }));
    }

    #[test]
    fn a_first_process_that_ends_right_after_a_question_is_known_at_once() {
        let (way_in, ends) = played(|end| {
            question(&end);
        });
        let began = Instant::now();
        assert!(way_in.shared.ask().is_err());
        ends.join().unwrap();
        // Also for whoever asks later.
        assert!(way_in.shared.ask().is_err());
        assert!(began.elapsed() < ANSWER / 2, "{:?}", began.elapsed());
    }

    /// A way in, and a browser that has a place there.
    fn placed() -> (WayIn, TcpStream, Placed) {
        let way_in = WayIn::open(24000..=24999).unwrap().unwrap();
        let (browser, from) = pair(false);
        let place = way_in.shared.enter(Arc::new(from)).unwrap();
        (way_in, browser, place)
    }

    #[test]
    fn no_connection_stands_after_the_end() {
        let (mut way_in, _browser, place) = placed();
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        server.set_nonblocking(true).unwrap();
        let there = server.local_addr().unwrap();
        let cut_off = |mut one: &TcpStream| matches!(one.read(&mut [0]), Ok(0) | Err(_));
        let first = place.connect(new(AddressFamily::INET), &there).unwrap();
        assert!(server.accept().is_ok());
        // The end comes right before this one connects.
        let late = Arc::new(TcpStream::from(new(AddressFamily::INET)));
        let begun = place.begin(&late, || {
            way_in.close();
            connect(&late, &there)
        });
        assert_eq!(begun.unwrap_err().kind(), io::ErrorKind::NotConnected);
        assert!(cut_off(&first) && cut_off(&late));
        assert!(server.accept().is_ok());
        // From then on none begins.
        assert!(place.connect(new(AddressFamily::INET), &there).is_err());
        let nobody = server.accept().unwrap_err();
        assert_eq!(nobody.kind(), io::ErrorKind::WouldBlock);
    }

    /// A first process that somebody took over can make the socket wait.
    #[test]
    fn a_connection_that_waits_holds_up_neither_others_nor_the_end() {
        let (mut way_in, _browser, place) = placed();
        let full = new(AddressFamily::INET);
        bind(&full, &local(FOUR, 0)).unwrap();
        listen(&full, 0).unwrap();
        let full = TcpListener::from(full);
        let there = full.local_addr().unwrap();
        let short = Duration::from_millis(300);
        let came = |_| TcpStream::connect_timeout(&there, short).ok();
        let came: Vec<_> = (0..5).map_while(came).collect();
        assert!(came.len() < 5, "it takes everybody");
        let waits = thread::spawn(move || {
            let to = Arc::new(TcpStream::from(new(AddressFamily::INET)));
            place.begin(&to, || connect(&to, &there)).is_err()
        });
        thread::sleep(short);
        assert!(!waits.is_finished());
        let began = Instant::now();
        assert!(way_in.shared.enter(Arc::new(pair(false).0)).is_some());
        way_in.close();
        assert!(ended(waits));
        assert!(began.elapsed() < Duration::from_secs(1));
    }

    /// Also one that nobody can tell anything about.
    #[test]
    fn the_end_gives_every_place_back() {
        let (mut way_in, mut browser, place) = placed();
        let (to, _server) = pair(true);
        let to = Arc::new(to);
        place.begin(&to, || Ok(())).unwrap();
        let goes = thread::spawn(move || both_ways(&place.from, &to));
        browser.write_all(&[7; UPLOAD]).unwrap();
        thread::sleep(Duration::from_millis(300));
        assert!(!goes.is_finished() && way_in.shared.state().open.len() == 1);
        let began = Instant::now();
        way_in.close();
        ended(goes);
        assert!(began.elapsed() < Duration::from_secs(1));
        assert!(way_in.shared.state().open.is_empty());
    }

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

    fn ended<T>(one: JoinHandle<T>) -> T {
        let end = Instant::now() + 3 * LAST_WORDS;
        while !one.is_finished() {
            assert!(Instant::now() < end, "it goes on");
            thread::sleep(Duration::from_millis(20));
        }
        one.join().unwrap()
    }

    /// Too much for the server to take at once, and little enough that all of it leaves the client.
    const UPLOAD: usize = 110 * 1024;

    /// Something is on its way from the first to the last, and the last one reads nothing yet.
    fn upload(
        has_left: impl Fn(&TcpStream) -> bool + Send + 'static,
    ) -> (TcpStream, JoinHandle<u64>, TcpStream) {
        let ((mut client, from), (to, server)) = (pair(false), pair(true));
        let passes = thread::spawn(move || {
            pass_by(&from, &to, |bytes| send_on(&from, &to, bytes, &has_left))
        });
        client.write_all(&[7; UPLOAD]).unwrap();
        thread::sleep(Duration::from_millis(300));
        (client, passes, server)
    }

    #[test]
    fn whoever_leaves_during_an_upload_is_noticed() {
        let (client, passes, _server) = upload(|_| false);
        let left = Instant::now();
        drop(client);
        assert!(ended(passes) < UPLOAD as u64);
        let took = left.elapsed();
        assert!(took >= LAST_WORDS && took < LAST_WORDS * 2, "{took:?}");
    }

    #[test]
    fn a_server_that_only_pauses_is_not_cut_off() {
        let (client, passes, mut server) = upload(|_| false);
        // Longer than any limit that begins with the first look.
        thread::sleep(LOOK + LAST_WORDS + Duration::from_secs(2));
        assert!(!passes.is_finished());
        client.shutdown(Shutdown::Write).unwrap();
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        assert_eq!((all.len(), ended(passes)), (UPLOAD, UPLOAD as u64));
    }

    /// The kernel's list missed it once.
    #[test]
    fn whoever_only_seemed_to_leave_is_not_cut_off() {
        let asked = Arc::new(AtomicUsize::new(0));
        let asks = Arc::clone(&asked);
        let once = move |_: &TcpStream| asks.fetch_add(1, Ordering::SeqCst) == 0;
        let (client, passes, mut server) = upload(once);
        thread::sleep(LOOK + LAST_WORDS + Duration::from_secs(1));
        assert!(asked.load(Ordering::SeqCst) >= 2 && !passes.is_finished());
        drop(client);
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        assert_eq!((all.len(), ended(passes)), (UPLOAD, UPLOAD as u64));
    }

    /// Also if that takes longer altogether than a silent one would have, and in one piece.
    #[test]
    fn a_slow_server_gets_everything_after_the_client_has_left() {
        let ((client, from), (to, mut server)) = (pair(false), pair(true));
        drop(client);
        let sends = thread::spawn(move || send_on(&from, &to, &[7; 2 * UPLOAD], |_| false));
        let (mut all, began) = (0, Instant::now());
        while began.elapsed() < LAST_WORDS + Duration::from_secs(4) {
            all += server.read(&mut [0; 4096]).unwrap();
            thread::sleep(Duration::from_millis(500));
        }
        assert!(!sends.is_finished(), "too fast to tell");
        let mut rest = Vec::new();
        server.read_to_end(&mut rest).unwrap();
        assert_eq!(all + rest.len(), 2 * UPLOAD);
        ended(sends).unwrap();
    }

    #[test]
    fn a_browser_that_left_is_known_although_its_last_words_are_not_read() {
        for address in ["127.0.0.1", "::1"] {
            let server = TcpListener::bind((address, 0)).unwrap();
            let mut browser = TcpStream::connect(server.local_addr().unwrap()).unwrap();
            let own = server.accept().unwrap().0;
            let second = Duration::from_secs(1);
            browser.set_write_timeout(Some(second)).unwrap();
            while browser.write(&[7; 64 * 1024]).is_ok() {}
            let found = Cell::new(false);
            assert!(!has_left(&own, &found), "{address}");
            // Done with one side, this server still gets what the browser sends.
            own.shutdown(Shutdown::Write).unwrap();
            assert!(!has_left(&own, &found), "{address}");
            drop(browser);
            assert!(has_left(&own, &found), "{address}");
            // The system does not tell this by itself.
            let mut one = [PollFd::new(&own, PollFlags::RDHUP)];
            let now = Timespec::try_from(Duration::ZERO).unwrap();
            assert_eq!(poll(&mut one, Some(&now)).unwrap(), 0, "{address}");
        }
    }

    /// Whoever the list never had can be there all the time.
    #[test]
    fn whoever_is_missing_in_the_list_has_left_only_if_it_had_them() {
        // This one stands in the other list, under its longer name.
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let long = Ipv4Addr::LOCALHOST.to_ipv6_mapped();
        let _browser = TcpStream::connect((long, server.local_addr().unwrap().port())).unwrap();
        let own = server.accept().unwrap().0;
        let found = Cell::new(false);
        assert!(!has_left(&own, &found) && !found.get());
        found.set(true);
        assert!(has_left(&own, &found));
    }

    #[test]
    fn the_kernels_lists_name_who_listens_and_where() {
        let line = |own: &str, state: &str| format!("   0: {own} 00000000:0000 {state} 00000000\n");
        let list = |lines: &str| Ok(io::Cursor::new(format!("  sl  local_address\n{lines}")));
        let who = |one, other| in_lists(one, other, 21800);
        let four = words(&[127, 0, 0, 1]);
        let own = line(&format!("{four}:5528"), "0A");
        let after_another = format!("{}{own}", line("00000000:1F90", "0A"));
        assert_eq!(who(list(&after_another), list("")).unwrap(), FOUR);
        // Another port, another address, and one that only is connected.
        for other in [
            line(&format!("{four}:5529"), "0A"),
            line("0100000A:5528", "0A"),
            line(&format!("{four}:5528"), "01"),
        ] {
            assert_eq!(who(list(&other), list("")).unwrap(), NOBODY, "{other}");
        }
        for (address, family) in [
            (Ipv6Addr::LOCALHOST, SIX),
            (Ipv6Addr::UNSPECIFIED, SIX),
            (Ipv4Addr::LOCALHOST.to_ipv6_mapped(), FOUR),
        ] {
            let long = line(&format!("{}:5528", words(&address.octets())), "0A");
            assert_eq!(who(list(""), list(&long)).unwrap(), family, "{address}");
        }
        assert!(who(list("something else\n"), list("")).is_err());
        // Only a kernel without the longer addresses has no second list.
        let error = |kind: io::ErrorKind| Err(io::Error::from(kind));
        let missing = io::ErrorKind::NotFound;
        assert_eq!(who(list(""), error(missing)).unwrap(), NOBODY);
        assert_eq!(who(list(&own), error(missing)).unwrap(), FOUR);
        assert!(who(list(""), error(io::ErrorKind::PermissionDenied)).is_err());
        assert!(who(error(missing), list("")).is_err());
    }
}
