//! What the two doors of a room share: bytes on their way through Orchard, between somebody who
//! opened a connection and a server.

use std::{
    io::{self, Read, Write},
    net::{Shutdown, TcpStream},
    sync::{
        Arc,
        mpsc::{RecvTimeoutError, channel},
    },
    thread,
    time::{Duration, Instant},
};

use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    io::Errno,
    net::{SendFlags, connect_unspec, send},
};

/// How often to ask [`Until::has_left`] while a server takes nothing.
pub(crate) const LOOK: Duration = Duration::from_secs(2);

/// How long the two sides have. As long as whoever sends is there, the server may pause however long
/// it likes.
pub(crate) struct Until<F> {
    /// What the system says of a sender that has left, besides that the connection failed.
    pub says: PollFlags,
    /// For what the system does not say by itself.
    pub has_left: F,
    /// Once the sender has left, the server has to take something in every such time.
    pub takes_something: Duration,
    /// For one side once the other one is done. Without it, one of them has to be over.
    pub last_words: Option<Duration>,
}

/// Comes back when nothing goes through any more, and says how much went to the server and back.
/// `all_sent` is called when the server has the whole upload, or its system will get it by itself.
pub(crate) fn both_ways<F: Fn(&TcpStream) -> bool + Send + 'static>(
    one: &Arc<TcpStream>,
    server: &Arc<TcpStream>,
    until: Until<F>,
    all_sent: impl FnOnce() + Send + 'static,
) -> io::Result<(u64, u64)> {
    let (last_words, (sends, sent)) = (until.last_words, channel::<()>());
    let (from, to) = (Arc::clone(one), Arc::clone(server));
    let there = thread::Builder::new().spawn(move || {
        let (count, is_all) = pass(&from, &to, |bytes| send_on(&from, &to, bytes, &until));
        if is_all {
            all_sent();
            drop(sends);
            // Nobody waits for the answer any more once this one has failed or is over.
            let _ = says(&from, last_words);
            let _ = (from.shutdown(Shutdown::Both), to.shutdown(Shutdown::Read));
        } else {
            cut(&to);
        }
        count
    })?;
    let mut is_gone = false;
    let (got, is_all) = pass(server, one, |bytes| {
        if !is_gone && let Err(why) = (&**one).write_all(bytes) {
            // The upload can still be on its way, so the rest of the answer goes nowhere.
            is_gone = true;
            // If it had ended in order before, the system calls that a broken pipe.
            if why.kind() != io::ErrorKind::BrokenPipe {
                cut(server);
            }
        }
        Ok(())
    });
    if !is_all {
        let _ = one.shutdown(Shutdown::Both);
    }
    if let Some(limit) = last_words
        && sent.recv_timeout(limit) == Err(RecvTimeoutError::Timeout)
    {
        cut(server);
        let _ = one.shutdown(Shutdown::Both);
    }
    Ok((there.join().unwrap_or_default(), got))
}

/// Passes everything on, one way. How much, and whether that is all: then `to` gets a proper end.
fn pass(
    mut from: &TcpStream,
    to: &TcpStream,
    mut send: impl FnMut(&[u8]) -> io::Result<()>,
) -> (u64, bool) {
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
                return (all, true);
            }
            Ok(count) => send(&buffer[..count]).map(|()| count),
            Err(error) => Err(error),
        };
        let Ok(count) = passed else {
            let _ = from.shutdown(Shutdown::Both);
            return (all, false);
        };
        all += count as u64;
    }
}

/// Breaks this connection off, so that nobody takes a part for the whole.
pub(crate) fn cut(to: &TcpStream) {
    if connect_unspec(to).is_err() {
        let _ = to.shutdown(Shutdown::Both);
    }
}

/// Waits until this connection has failed or is over in both directions, but at most so long.
fn says(from: &TcpStream, limit: Option<Duration>) -> io::Result<()> {
    let limit = limit.map(Timespec::try_from).transpose();
    let limit = limit.map_err(|_| io::ErrorKind::InvalidInput)?;
    // Of these the system tells without being asked.
    let mut one = [PollFd::new(from, PollFlags::empty())];
    while poll(&mut one, limit.as_ref()) == Err(Errno::INTR) {}
    Ok(())
}

fn send_on(
    from: &TcpStream,
    to: &TcpStream,
    mut rest: &[u8],
    until: &Until<impl Fn(&TcpStream) -> bool>,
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
            Some(since) => until.takes_something.saturating_sub(since.elapsed()),
            None => LOOK,
        };
        if left.is_zero() {
            // A list can miss somebody once, while others come and go.
            if is_told || (until.has_left)(from) {
                return Err(io::ErrorKind::TimedOut.into());
            }
            left_alone = None;
            continue;
        }
        let left = Timespec::try_from(left).map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut both = [
            PollFd::new(to, PollFlags::OUT),
            PollFd::new(from, until.says),
        ];
        // Whoever left stays gone, and asking for them again would come back at once every time.
        let asked = if left_alone.is_some() { 1 } else { 2 };
        let changes = match poll(&mut both[..asked], Some(&left)) {
            Err(Errno::INTR) => continue,
            changes => changes?,
        };
        is_told |= !both[1].revents().is_empty();
        if left_alone.is_none() && (is_told || changes == 0 && (until.has_left)(from)) {
            left_alone = Some(Instant::now());
        }
    }
    Ok(())
}

/// Only Linux has rooms, and a Mac takes much more than this for a server that reads nothing.
#[cfg(all(test, target_os = "linux"))]
pub(crate) mod tests {
    use std::{
        net::TcpListener,
        sync::atomic::{AtomicUsize, Ordering},
        thread::JoinHandle,
    };

    use rustix::net::sockopt::{
        set_socket_linger, set_socket_recv_buffer_size, set_socket_send_buffer_size,
    };

    use super::*;

    const SHORT: Duration = Duration::from_secs(3);

    /// Two ends of one connection. If it is narrow, a pause of the second one is soon felt.
    pub(crate) fn pair(is_narrow: bool) -> (TcpStream, TcpStream) {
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

    pub(crate) fn ended<T>(one: JoinHandle<T>) -> T {
        let end = Instant::now() + 10 * SHORT;
        while !one.is_finished() {
            assert!(Instant::now() < end, "it goes on");
            thread::sleep(Duration::from_millis(20));
        }
        one.join().unwrap()
    }

    /// Too much for the server to take at once, and little enough that all of it leaves the client.
    pub(crate) const UPLOAD: usize = 110 * 1024;

    fn browser<F>(has_left: F) -> Until<F> {
        Until {
            says: PollFlags::RDHUP,
            has_left,
            takes_something: SHORT,
            last_words: Some(SHORT),
        }
    }

    fn program() -> Until<fn(&TcpStream) -> bool> {
        Until {
            says: PollFlags::empty(),
            has_left: |_| false,
            takes_something: SHORT,
            last_words: None,
        }
    }

    type Passed = JoinHandle<(u64, u64)>;

    /// Something is on its way from the first to the last, and the last one reads nothing yet.
    fn upload<F: Fn(&TcpStream) -> bool + Send + 'static>(
        until: Until<F>,
        is_narrow: bool,
    ) -> (TcpStream, Passed, TcpStream) {
        let ((mut client, from), (to, server)) = (pair(false), pair(is_narrow));
        let passes =
            thread::spawn(move || both_ways(&Arc::new(from), &Arc::new(to), until, || {}).unwrap());
        client.write_all(&[7; UPLOAD]).unwrap();
        thread::sleep(Duration::from_millis(300));
        (client, passes, server)
    }

    /// It breaks off when it is dropped, instead of ending in order.
    fn breaks_off(client: TcpStream) {
        set_socket_linger(&client, Some(Duration::ZERO)).unwrap();
    }

    fn is_cut(mut server: TcpStream) {
        let why = server.read_to_end(&mut Vec::new()).unwrap_err();
        assert_eq!(why.kind(), io::ErrorKind::ConnectionReset);
    }

    #[test]
    fn whoever_leaves_during_an_upload_is_noticed_and_the_server_knows_that_it_is_cut() {
        let (client, passes, server) = upload(browser(|_: &TcpStream| false), true);
        let left = Instant::now();
        drop(client);
        assert!(ended(passes).0 < UPLOAD as u64);
        assert!(left.elapsed() >= SHORT);
        is_cut(server);

        let (client, passes, server) = upload(program(), true);
        breaks_off(client);
        assert!(ended(passes).0 < UPLOAD as u64);
        is_cut(server);
    }

    #[test]
    fn a_server_that_only_pauses_is_not_cut_off() {
        fn pauses<F: Fn(&TcpStream) -> bool + Send + 'static>(until: Until<F>, ends: bool) {
            let (client, passes, mut server) = upload(until, true);
            if ends {
                client.shutdown(Shutdown::Write).unwrap();
            }
            // Longer than any limit that begins with the first look.
            thread::sleep(LOOK + SHORT + Duration::from_secs(2));
            assert!(!passes.is_finished());
            client.shutdown(Shutdown::Write).unwrap();
            let mut all = Vec::new();
            server.read_to_end(&mut all).unwrap();
            // A program can still wait for the answer, however long that takes.
            server.write_all(b"yes").unwrap();
            drop(server);
            let mut answer = String::new();
            (&client).read_to_string(&mut answer).unwrap();
            assert_eq!((all.len(), &*answer), (UPLOAD, "yes"));
            assert_eq!(ended(passes), (UPLOAD as u64, 3));
        }
        let each = [
            thread::spawn(|| pauses(browser(|_: &TcpStream| false), false)),
            thread::spawn(|| pauses(program(), false)),
            thread::spawn(|| pauses(program(), true)),
        ];
        each.into_iter().for_each(ended);
    }

    /// The kernel's list missed it once.
    #[test]
    fn whoever_only_seemed_to_leave_is_not_cut_off() {
        let asked = Arc::new(AtomicUsize::new(0));
        let asks = Arc::clone(&asked);
        let once = move |_: &TcpStream| asks.fetch_add(1, Ordering::SeqCst) == 0;
        let (client, passes, mut server) = upload(browser(once), true);
        thread::sleep(LOOK + SHORT + Duration::from_secs(1));
        assert!(asked.load(Ordering::SeqCst) >= 2 && !passes.is_finished());
        drop(client);
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        drop(server);
        assert_eq!((all.len(), ended(passes).0), (UPLOAD, UPLOAD as u64));
    }

    /// Also if that takes longer altogether than a silent one would have, and in one piece.
    #[test]
    fn a_slow_server_gets_everything_after_the_client_has_left() {
        fn slowly<F: Fn(&TcpStream) -> bool + Send + 'static>(until: Until<F>, breaks: bool) {
            let ((client, from), (to, mut server)) = (pair(false), pair(true));
            if breaks {
                breaks_off(client);
            } else {
                drop(client);
            }
            let sends = thread::spawn(move || send_on(&from, &to, &[7; 2 * UPLOAD], &until));
            let (mut all, began) = (0, Instant::now());
            while began.elapsed() < 2 * SHORT {
                all += server.read(&mut [0; 4096]).unwrap();
                thread::sleep(Duration::from_millis(300));
            }
            assert!(!sends.is_finished(), "too fast to tell");
            let mut rest = Vec::new();
            server.read_to_end(&mut rest).unwrap();
            assert_eq!(all + rest.len(), 2 * UPLOAD);
            ended(sends).unwrap();
        }
        let each = [
            thread::spawn(|| slowly(browser(|_: &TcpStream| false), false)),
            thread::spawn(|| slowly(program(), true)),
        ];
        each.into_iter().for_each(ended);
    }

    /// As after a proper end that the client's system forgot while the server was still busy.
    #[test]
    fn an_upload_that_ended_in_order_is_never_cut_while_the_server_takes_something() {
        let (client, passes, mut server) = upload(program(), true);
        client.shutdown(Shutdown::Write).unwrap();
        thread::sleep(Duration::from_millis(300));
        breaks_off(client);
        let (mut all, began) = (0, Instant::now());
        while began.elapsed() < SHORT + Duration::from_secs(1) {
            all += server.read(&mut [0; 2048]).unwrap();
            thread::sleep(Duration::from_millis(300));
        }
        assert!(!passes.is_finished(), "too fast to tell");
        let mut rest = Vec::new();
        server.read_to_end(&mut rest).unwrap();
        assert_eq!(all + rest.len(), UPLOAD);
        assert_eq!(ended(passes), (UPLOAD as u64, 0));
    }

    /// With the ordinary buffers, all of it is out of Orchard's hands long before.
    #[test]
    fn whoever_breaks_off_while_waiting_for_the_answer_is_noticed() {
        let (client, passes, server) = upload(program(), false);
        client.shutdown(Shutdown::Write).unwrap();
        thread::sleep(Duration::from_secs(1));
        assert!(!passes.is_finished());
        let left = Instant::now();
        breaks_off(client);
        assert_eq!(ended(passes), (UPLOAD as u64, 0));
        assert!(left.elapsed() < SHORT);
        // The upload had ended in order before that.
        let mut all = Vec::new();
        (&server).read_to_end(&mut all).unwrap();
        assert_eq!(all.len(), UPLOAD);
    }

    #[test]
    fn whoever_waits_for_an_answer_hears_that_the_server_broke_off() {
        for is_sent in [false, true] {
            let (client, passes, mut server) = upload(program(), false);
            if is_sent {
                client.shutdown(Shutdown::Write).unwrap();
            }
            server.read_exact(&mut [0; UPLOAD]).unwrap();
            set_socket_linger(&server, Some(Duration::ZERO)).unwrap();
            drop(server);
            client.set_read_timeout(Some(SHORT)).unwrap();
            assert_eq!((&client).read(&mut [0]).unwrap(), 0);
            assert_eq!(ended(passes), (UPLOAD as u64, 0));
        }
    }

    #[test]
    fn an_answer_that_nobody_takes_any_more_does_not_cut_the_upload() {
        let (client, passes, mut server) = upload(program(), true);
        drop(client);
        for _ in 0..3 {
            server.write_all(b"too early").unwrap();
            thread::sleep(Duration::from_millis(100));
        }
        let mut all = Vec::new();
        server.read_to_end(&mut all).unwrap();
        drop(server);
        assert_eq!((all.len(), ended(passes).0), (UPLOAD, UPLOAD as u64));
    }
}
