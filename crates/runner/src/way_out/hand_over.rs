//! How the ports of a room get out of it. The first program there opens them, before anything of the
//! plugin runs, and hands them through a socket to the Host. That socket is gone before the program
//! starts, so nothing in the room leads outside but these ports. They belong to the network of the
//! room, so a network inside that one does not have them either.

use std::{
    fs,
    io::{self, IoSlice, IoSliceMut, Read, Write},
    mem::MaybeUninit,
    net::{Ipv4Addr, SocketAddr, TcpListener},
    os::{
        fd::{AsFd, OwnedFd},
        unix::net::UnixStream,
    },
    path::Path,
    time::Duration,
};

use rustix::{
    cmsg_space,
    net::{
        RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, SendAncillaryBuffer,
        SendAncillaryMessage, SendFlags, recvmsg, sendmsg,
        sockopt::{socket_acceptconn, socket_peercred},
    },
};

use super::through;

/// The Host has them.
const DONE: &[u8] = b"k";
const PATIENCE: Duration = Duration::from_secs(10);
/// A plan has at most 20 servers. The Host's tools and the way to all others come besides.
const MOST: usize = 22;

/// In the room: opens these ports and another one, the number of which it returns, and gives all of
/// them away.
pub(crate) fn give(ports: &[u16], door: &Path) -> io::Result<u16> {
    let listen = |port| TcpListener::bind((Ipv4Addr::LOCALHOST, port));
    // Last, or it could take one of those with a number.
    let all: io::Result<Vec<_>> = ports.iter().copied().chain([0]).map(listen).collect();
    let all = all?;
    let own = all[all.len() - 1].local_addr()?.port();
    let mut to = through(door, |socket| UnixStream::connect(socket))?;
    to.set_read_timeout(Some(PATIENCE))?;
    let files: Vec<_> = all.iter().map(AsFd::as_fd).collect();
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(MOST))];
    let mut with = SendAncillaryBuffer::new(&mut space);
    if !with.push(SendAncillaryMessage::ScmRights(&files)) {
        return Err(io::Error::other("it has too many ports"));
    }
    sendmsg(&to, &[IoSlice::new(DONE)], &mut with, SendFlags::empty())?;
    let mut said = [0];
    to.read_exact(&mut said)?;
    match said == DONE {
        true => Ok(own),
        false => Err(io::ErrorKind::InvalidData.into()),
    }
}

/// In the Host: takes exactly these ports and another one, which comes last.
pub(super) fn take(from: &UnixStream, ports: &[u16]) -> io::Result<Vec<TcpListener>> {
    let refuse = |why: &str| Err(io::Error::other(why));
    if network(socket_peercred(from)?.pid.as_raw_nonzero().get())? == network("self")? {
        return refuse("it is not in a network of its own");
    }
    from.set_read_timeout(Some(PATIENCE))?;
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(MOST))];
    let mut with = RecvAncillaryBuffer::new(&mut space);
    let mut said = [0];
    let flags = RecvFlags::CMSG_CLOEXEC;
    recvmsg(from, &mut [IoSliceMut::new(&mut said)], &mut with, flags)?;
    let files: Vec<OwnedFd> = with
        .drain()
        .filter_map(|one| match one {
            RecvAncillaryMessage::ScmRights(files) => Some(files),
            _ => None,
        })
        .flatten()
        .collect();
    if said != DONE || files.len() != ports.len() + 1 {
        return refuse("it handed over something else");
    }
    let mut all = Vec::new();
    for (file, port) in files.into_iter().zip(ports.iter().map(Some).chain([None])) {
        let listens = socket_acceptconn(&file)?;
        let one = TcpListener::from(file);
        let is_right = match one.local_addr()? {
            SocketAddr::V4(at) => {
                *at.ip() == Ipv4Addr::LOCALHOST && port.is_none_or(|port| *port == at.port())
            }
            SocketAddr::V6(_) => false,
        };
        if !listens || !is_right {
            return refuse("it handed over another port");
        }
        all.push(one);
    }
    Ok(all)
}

/// Now the plugin's program may start.
pub(super) fn done(mut to: UnixStream) -> io::Result<()> {
    to.write_all(DONE)
}

fn network(process: impl std::fmt::Display) -> io::Result<std::path::PathBuf> {
    fs::read_link(format!("/proc/{process}/ns/net"))
}
