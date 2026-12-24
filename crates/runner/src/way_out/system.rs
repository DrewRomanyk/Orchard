//! What the way out needs from Linux itself. No other system has such a room.

#[cfg(target_os = "linux")]
pub(super) use linux::{begin, interfaces};

/// One address of an interface of this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Interface {
    pub own: std::net::IpAddr,
    /// Whatever has this many first bits in common with `subnet` is on the same cable.
    pub subnet: std::net::IpAddr,
    pub bits: u8,
}

#[cfg(not(target_os = "linux"))]
pub(super) fn interfaces() -> std::io::Result<Vec<Interface>> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(not(target_os = "linux"))]
pub(super) fn begin(_: &std::net::SocketAddr) -> std::io::Result<std::net::TcpStream> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(target_os = "linux")]
mod linux {
    use std::{
        io,
        net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
        time::Duration,
    };

    use rustix::{
        io::Errno,
        net::{
            AddressFamily, RecvFlags, SendFlags, SocketFlags, SocketType, connect, recv, send,
            socket_with,
            sockopt::{Timeout, set_socket_timeout},
        },
    };

    use super::Interface;

    /// Starts to connect and does not wait for it.
    pub fn begin(to: &SocketAddr) -> io::Result<TcpStream> {
        let family = match to {
            SocketAddr::V4(_) => AddressFamily::INET,
            SocketAddr::V6(_) => AddressFamily::INET6,
        };
        let flags = SocketFlags::NONBLOCK | SocketFlags::CLOEXEC;
        let socket = socket_with(family, SocketType::STREAM, flags, None)?;
        match connect(&socket, to) {
            Ok(()) | Err(Errno::INPROGRESS) => Ok(socket.into()),
            Err(why) => Err(why.into()),
        }
    }

    /// The numbers of `rtnetlink(7)`.
    const ASK: u16 = 22;
    const ADDRESS: u16 = 20;
    const DONE: u16 = 3;
    const FAILED: u16 = 2;
    /// A request for the whole list.
    const ALL: u16 = 0x301;
    const CHANGED_MEANWHILE: u16 = 0x10;
    const THERE: u16 = 1;
    const OWN: u16 = 2;
    /// The kernel never gives more at once.
    const MOST: usize = 32 * 1024;

    /// From the kernel, which knows them also while no more file can be opened for each address. All of
    /// them, or an error.
    pub fn interfaces() -> io::Result<Vec<Interface>> {
        for _ in 0..3 {
            if let Some(all) = ask()? {
                return Ok(all);
            }
        }
        Err(io::Error::other("the list changes all the time"))
    }

    /// `None` if it changed meanwhile.
    fn ask() -> io::Result<Option<Vec<Interface>>> {
        let flags = SocketFlags::CLOEXEC;
        let family = AddressFamily::NETLINK;
        // Of the kernel's lists, the one about networks has no number.
        let kernel = socket_with(family, SocketType::RAW, flags, None)?;
        set_socket_timeout(&kernel, Timeout::Recv, Some(Duration::from_secs(2)))?;
        let mut question = Vec::new();
        question.extend(24u32.to_ne_bytes());
        question.extend(ASK.to_ne_bytes());
        question.extend(ALL.to_ne_bytes());
        // Its number, no sender, and any address of any interface.
        question.extend([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        send(&kernel, &question, SendFlags::empty())?;
        let mut all = Vec::new();
        let mut buffer = vec![0; MOST];
        loop {
            // With this flag it says how long the answer is, also if that is more than was read.
            let (_, length) = recv(&kernel, &mut buffer[..], RecvFlags::TRUNC)?;
            let part = buffer.get(..length).filter(|part| !part.is_empty());
            match read(part.ok_or_else(unreadable)?, &mut all)? {
                Part::More => {}
                Part::Last => return Ok(Some(all)),
                Part::Changed => return Ok(None),
            }
        }
    }

    enum Part {
        More,
        Last,
        Changed,
    }

    fn unreadable() -> io::Error {
        io::Error::other("the system's list of addresses cannot be read")
    }

    fn number(bytes: &[u8], at: usize) -> io::Result<u16> {
        let two = bytes.get(at..at + 2).and_then(|two| two.try_into().ok());
        two.map(u16::from_ne_bytes).ok_or_else(unreadable)
    }

    /// The first thing in `bytes`, of which `length` counts its own head, and what comes after it.
    fn split(bytes: &[u8], length: usize, head: usize) -> io::Result<(&[u8], &[u8])> {
        let one = bytes.get(..length).filter(|one| one.len() >= head);
        let rest = bytes.get(length.next_multiple_of(4)..).unwrap_or(&[]);
        Ok((one.ok_or_else(unreadable)?, rest))
    }

    fn read(mut bytes: &[u8], all: &mut Vec<Interface>) -> io::Result<Part> {
        while !bytes.is_empty() {
            let four = bytes.first_chunk().ok_or_else(unreadable)?;
            let length = usize::try_from(u32::from_ne_bytes(*four)).map_err(|_| unreadable())?;
            let (one, rest) = split(bytes, length, 16)?;
            if number(one, 6)? & CHANGED_MEANWHILE != 0 {
                return Ok(Part::Changed);
            }
            match number(one, 4)? {
                // It ends with 0, or with what went wrong.
                DONE if one[16..].iter().all(|byte| *byte == 0) => return Ok(Part::Last),
                DONE | FAILED => return Err(unreadable()),
                ADDRESS => all.extend(interface(&one[16..])?),
                _ => {}
            }
            bytes = rest;
        }
        Ok(Part::More)
    }

    /// `None` for an address of another kind.
    fn interface(bytes: &[u8]) -> io::Result<Option<Interface>> {
        let bits = *bytes.get(1).ok_or_else(unreadable)?;
        let mut parts = bytes.get(8..).ok_or_else(unreadable)?;
        let (mut there, mut own) = (None, None);
        while !parts.is_empty() {
            let (one, rest) = split(parts, number(parts, 0)?.into(), 4)?;
            match number(one, 2)? {
                THERE => there = address(&one[4..]),
                OWN => own = address(&one[4..]),
                _ => {}
            }
            parts = rest;
        }
        // Where only two are on a cable, `there` is the other one.
        let (Some(subnet), Some(own)) = (there.or(own), own.or(there)) else {
            return Ok(None);
        };
        Ok(Some(Interface { own, subnet, bits }))
    }

    fn address(bytes: &[u8]) -> Option<IpAddr> {
        let four = <[u8; 4]>::try_from(bytes).map(|one| Ipv4Addr::from(one).into());
        let six = <[u8; 16]>::try_from(bytes).map(|one| Ipv6Addr::from(one).into());
        four.or(six).ok()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_list_of_the_system_is_read_whole_or_not_at_all() {
            let all = interfaces().unwrap();
            let this = Interface {
                own: Ipv4Addr::LOCALHOST.into(),
                subnet: Ipv4Addr::LOCALHOST.into(),
                bits: 8,
            };
            assert!(all.contains(&this), "{all:?}");
            // One message with an address where only two are on a cable, as the kernel writes it.
            let mut one = vec![40, 0, 0, 0, 20, 0, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0];
            one.extend([2, 30, 0, 0, 5, 0, 0, 0]);
            one.extend([8, 0, 1, 0, 8, 9, 9, 2, 8, 0, 2, 0, 8, 9, 9, 1]);
            let mut found = vec![];
            assert!(matches!(read(&one, &mut found), Ok(Part::More)));
            assert_eq!(found[0].own, IpAddr::from([8, 9, 9, 1]));
            assert_eq!((found[0].subnet, found[0].bits), ([8, 9, 9, 2].into(), 30));
            for cut in 1..one.len() {
                assert!(read(&one[..cut], &mut vec![]).is_err(), "{cut}");
            }
            // The list changed while it was read, and the system gave up.
            one[6] |= 0x10;
            assert!(matches!(read(&one, &mut found), Ok(Part::Changed)));
            let last = |why: u8| {
                [
                    20, 0, 0, 0, 3, 0, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0, why, 0, 0, 0,
                ]
            };
            assert!(matches!(read(&last(0), &mut found), Ok(Part::Last)));
            assert!(read(&last(9), &mut found).is_err());
        }
    }
}
