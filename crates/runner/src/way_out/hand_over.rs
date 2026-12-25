//! How the ports of a room get out of it. The first program there opens them, before anything of the
//! plugin runs, and hands them through a socket to the Host. That socket is gone before the program
//! starts, so nothing in the room leads outside but these ports. They belong to the network of the
//! room, so a network inside that one does not have them either.
//!
//! Any program of the owner can find that socket, also the one of another run. So each side proves
//! that it knows the secret of this room, and says it together with the network that the ports are
//! from. Somebody in between could pass such a word on, but not from another network.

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

use sha2::{Digest, Sha256};

use super::through;

/// The proof of one side. It has always this length.
type Proof = [u8; 32];

fn proof(side: &str, network: &str, secret: &str) -> Proof {
    Sha256::digest(format!("{side} {network} {secret}")).into()
}

const PATIENCE: Duration = Duration::from_secs(10);
/// A plan has at most 20 servers. The Host's tools and the way to all others come besides.
const MOST: usize = 22;

/// In the room: opens these ports and another one, the number of which it returns, and gives all of
/// them away.
pub(crate) fn give(ports: &[u16], door: &Path, secret: &str) -> io::Result<u16> {
    let network = network("self")?;
    let listen = |port| TcpListener::bind((Ipv4Addr::LOCALHOST, port));
    // Last, or it could take one of those with a number.
    let all: io::Result<Vec<_>> = ports.iter().copied().chain([0]).map(listen).collect();
    let all = all?;
    let own = all[all.len() - 1].local_addr()?.port();
    let mut to = through(door, UnixStream::connect)?;
    to.set_read_timeout(Some(PATIENCE))?;
    let files: Vec<_> = all.iter().map(AsFd::as_fd).collect();
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(MOST))];
    let mut with = SendAncillaryBuffer::new(&mut space);
    if !with.push(SendAncillaryMessage::ScmRights(&files)) {
        return Err(io::Error::other("it has too many ports"));
    }
    let own_proof = proof("room", &network, secret);
    sendmsg(
        &to,
        &[IoSlice::new(&own_proof)],
        &mut with,
        SendFlags::empty(),
    )?;
    let mut said = Proof::default();
    to.read_exact(&mut said)?;
    match said == proof("host", &network, secret) {
        true => Ok(own),
        false => Err(io::Error::other("somebody else than Orchard took them")),
    }
}

/// In the Host: takes exactly these ports and another one, which comes last. Also what [`done`] has to
/// answer.
pub(super) fn take(
    from: &UnixStream,
    ports: &[u16],
    secret: &str,
) -> io::Result<(Vec<TcpListener>, Proof)> {
    let refuse = |why: &str| Err(io::Error::other(why));
    let theirs = network(socket_peercred(from)?.pid.as_raw_nonzero().get())?;
    if theirs == network("self")? {
        return refuse("it is not in a network of its own");
    }
    from.set_read_timeout(Some(PATIENCE))?;
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(MOST))];
    let mut with = RecvAncillaryBuffer::new(&mut space);
    let mut said = Proof::default();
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
    if said != proof("room", &theirs, secret) {
        return refuse("it is not the room that Orchard started");
    }
    if files.len() != ports.len() + 1 {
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
    Ok((all, proof("host", &theirs, secret)))
}

/// Now the plugin's program may start.
pub(super) fn done(mut to: UnixStream, answer: &Proof) -> io::Result<()> {
    to.write_all(answer)
}

/// Such as `net:[4026531840]`.
fn network(process: impl std::fmt::Display) -> io::Result<String> {
    let link = fs::read_link(format!("/proc/{process}/ns/net"))?;
    Ok(link.to_string_lossy().into_owned())
}
