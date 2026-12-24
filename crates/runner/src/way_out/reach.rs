//! Where a name leads. The address decides, and never how a name is written: `127.1` is this
//! computer too.

use std::{
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs, UdpSocket},
};

use serde::{Deserialize, Serialize};

/// What the owner agreed to, besides the name and the port of a server.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    /// Somewhere on the internet.
    Outside,
    /// The owner's own network, also one at work or behind a tunnel.
    OwnNetwork,
    ThisComputer,
}

/// The addresses of `server`, asked for once, of which only those of the confirmed kind are left.
/// Whoever connects uses exactly these, so a second answer cannot lead elsewhere.
pub(super) fn addresses(server: &str, confirmed: Reach) -> io::Result<Vec<SocketAddr>> {
    Ok(only(confirmed, server.to_socket_addrs()?))
}

fn only(confirmed: Reach, all: impl Iterator<Item = SocketAddr>) -> Vec<SocketAddr> {
    all.filter(|one| kind(one.ip()) == Some(confirmed))
        .collect()
}

/// `None` for what no room ever reaches: the addresses of a single cable, where clouds answer with
/// sign-ins, those of many computers at once, and those that nobody has.
fn kind(address: IpAddr) -> Option<Reach> {
    let known = match address {
        IpAddr::V4(four) => kind_of_four(four),
        IpAddr::V6(six) => kind_of_six(six),
    };
    match known {
        // Last, because this asks the system.
        Some(_) if is_own(address) => Some(Reach::ThisComputer),
        known => known,
    }
}

fn kind_of_four(address: Ipv4Addr) -> Option<Reach> {
    match address.octets() {
        [127, ..] | [0, 0, 0, 0] => Some(Reach::ThisComputer),
        [0, ..] | [169, 254, ..] | [224..=255, ..] => None,
        [10, ..] | [172, 16..=31, ..] | [192, 168, ..] => Some(Reach::OwnNetwork),
        // Tunnels and providers use these, and nobody on the internet has them.
        [100, 64..=127, ..] | [192, 0, 0, _] | [198, 18 | 19, ..] => Some(Reach::OwnNetwork),
        _ => Some(Reach::Outside),
    }
}

fn kind_of_six(address: Ipv6Addr) -> Option<Reach> {
    let four = |high: u16, low: u16| {
        let ([a, b], [c, d]) = (high.to_be_bytes(), low.to_be_bytes());
        kind(Ipv4Addr::new(a, b, c, d).into())
    };
    match address.segments() {
        [0, 0, 0, 0, 0, 0, 0, 0 | 1] => Some(Reach::ThisComputer),
        // An address of version 4 in one of version 6: written so, through a translator, in a tunnel.
        [0, 0, 0, 0, 0, 0xffff, high, low]
        | [0x64, 0xff9b, 0, 0, 0, 0, high, low]
        | [0x2002, high, low, ..] => four(high, low),
        [0x64, 0xff9b, 1, ..] | [0xfc00..=0xfdff | 0xfec0..=0xfeff, ..] => Some(Reach::OwnNetwork),
        // All that is left below 2000, tunnels through others, one cable, many computers.
        [0..=0x1fff, ..] | [0x2001, 0, ..] | [0x4000..=0xffff, ..] => None,
        _ => Some(Reach::Outside),
    }
}

/// Whether one of the network interfaces of this computer has it. Only then can a program take it.
fn is_own(address: IpAddr) -> bool {
    UdpSocket::bind((address, 0)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(address: &str) -> Option<Reach> {
        kind(address.parse().unwrap())
    }

    #[test]
    fn an_address_has_one_kind_however_it_is_written() {
        use Reach::{Outside, OwnNetwork, ThisComputer};
        for (kind, all) in [
            (
                Some(Outside),
                "1.1.1.1 172.15.0.1 172.32.0.1 100.63.0.1 100.128.0.1 192.0.1.1 2606:4700::1111 \
                 ::ffff:1.1.1.1 64:ff9b::1.1.1.1 2002:101:101::1",
            ),
            (
                Some(OwnNetwork),
                "10.255.0.1 172.16.0.9 172.31.9.9 192.168.77.1 100.64.0.1 100.127.255.1 198.18.0.1 \
                 fc00::1 fd12:3456::1 fec0::1 ::ffff:10.255.0.1 64:ff9b::10.255.0.1 2002:aff:1::1 \
                 64:ff9b:1::1",
            ),
            (
                Some(ThisComputer),
                "127.0.0.1 127.9.9.9 0.0.0.0 ::1 :: ::ffff:127.0.0.1 ::ffff:0.0.0.0 \
                 64:ff9b::127.0.0.1 2002:7f00:1::1",
            ),
            (
                None,
                "169.254.169.254 0.1.2.3 224.0.0.1 239.1.1.1 240.0.0.1 255.255.255.255 fe80::1 \
                 febf::1 ff02::1 ::ffff:169.254.169.254 64:ff9b::169.254.169.254 ::127.0.0.1 \
                 ::10.0.0.1 2001:0:1::1 2002:a9fe:a9fe::1 4000::1 100::1",
            ),
        ] {
            for address in all.split_whitespace() {
                assert_eq!(of(address), kind, "{address}");
            }
        }
    }

    #[test]
    fn an_address_of_an_own_interface_is_this_computer() {
        for (own, far) in [("0.0.0.0", "192.0.2.1"), ("::", "2001:db8::1")] {
            let asks = UdpSocket::bind((own, 0));
            // This sends nothing. It only says which address would be used.
            let found = asks.and_then(|one| one.connect((far, 9)).and_then(|()| one.local_addr()));
            match found {
                Ok(found) => assert_eq!(kind(found.ip()), Some(Reach::ThisComputer), "{found}"),
                Err(why) => eprintln!("no such network here: {why}"),
            }
        }
    }

    #[test]
    fn of_several_addresses_only_those_of_the_confirmed_kind_are_left() {
        let all = [
            "1.1.1.1:1",
            "10.255.0.1:1",
            "127.0.0.1:1",
            "169.254.169.254:1",
            "[fd00::1]:1",
        ];
        let found = |kind| only(kind, all.iter().map(|one| one.parse().unwrap()));
        let shown = |kind| {
            found(kind)
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
        };
        assert_eq!(shown(Reach::Outside), all[..1]);
        assert_eq!(shown(Reach::OwnNetwork), [all[1], all[4]]);
        assert_eq!(shown(Reach::ThisComputer), all[2..3]);
    }

    #[test]
    fn a_name_leads_only_to_the_kind_that_was_confirmed() {
        // Many spellings of this computer pass as the name of a server.
        for name in ["localhost", "127.0.0.1", "127.1", "2130706433", "0"] {
            let server = format!("{name}:443");
            let found = |kind| addresses(&server, kind).unwrap_or_default();
            assert_eq!(found(Reach::Outside), [], "{name}");
            assert_eq!(found(Reach::OwnNetwork), [], "{name}");
            assert!(!found(Reach::ThisComputer).is_empty(), "{name}");
        }
    }
}
