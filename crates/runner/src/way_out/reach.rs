//! Where a name leads. The address decides, and never how a name is written: `127.1` is this
//! computer too.

use std::{
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs},
    sync::mpsc::channel,
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};

use super::system::{Interface, interfaces};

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

impl Reach {
    pub(super) fn shown(self) -> &'static str {
        match self {
            Self::Outside => "a server on the internet",
            Self::OwnNetwork => "a server in your own network",
            Self::ThisComputer => "a server on this computer",
        }
    }

    /// The kind that [`LeadsTo::of`] names, also where there are no rooms. There only the address tells. `None` also if nobody
    /// finds the server within `limit`.
    pub fn within(limit: Duration, server: &str) -> Option<Self> {
        farthest(&Self::all_within(limit, server)?)
    }

    /// The kind of each address of this server. `None` for all if nobody finds it within `limit`.
    pub(super) fn all_within(limit: Duration, server: &str) -> Option<Vec<Option<Self>>> {
        let server = server.to_owned();
        let all = in_time(limit, move || {
            server.to_socket_addrs().map(Iterator::collect::<Vec<_>>)
        });
        let all = all?.ok()?;
        // A room asks for the list itself and connects to nothing without it.
        Some(Here::now().unwrap_or_default().kinds(&all))
    }
}

/// Where a server, a name with a port, leads now. For the owner, before they agree to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeadsTo {
    /// With addresses of several kinds it is the farthest one, and then only those are ever used.
    /// `None` if a room can reach none of them.
    pub reach: Option<Reach>,
    pub addresses: Vec<SocketAddr>,
}

impl LeadsTo {
    /// `None` if nobody here knows the name. An error means that nobody can tell where it leads.
    pub fn of(server: &str) -> io::Result<Option<Self>> {
        let here = Here::now()?;
        let Ok(all) = server.to_socket_addrs() else {
            return Ok(None);
        };
        let addresses: Vec<_> = all.collect();
        let reach = farthest(&here.kinds(&addresses));
        Ok(Some(Self { reach, addresses }))
    }

    /// Whether both can be the same program, whatever their names are.
    pub fn meets(&self, other: &Self) -> bool {
        let here = Some(Reach::ThisComputer);
        let are_here = self.reach == here && other.reach == here;
        let mut pairs = (self.addresses.iter())
            .flat_map(|one| other.addresses.iter().map(move |other| (one, other)));
        pairs.any(|(one, other)| can_be_one(one, other, are_here))
    }
}

/// On this computer the port decides, because one program can listen at all its addresses.
fn can_be_one(one: &SocketAddr, other: &SocketAddr, are_here: bool) -> bool {
    let plain = |address: IpAddr| match address {
        IpAddr::V6(six) => four_in(six).map_or(address, IpAddr::V4),
        four @ IpAddr::V4(_) => four,
    };
    one.port() == other.port() && (are_here || plain(one.ip()) == plain(other.ip()))
}

/// Which addresses this computer has, and which are on a cable with it. A device at home usually has
/// one of the internet too, and some offices use nothing else. So the address alone does not tell.
#[derive(Debug, Default)]
pub(super) struct Here(Vec<Interface>);

impl Here {
    /// Without the whole list nobody can tell where anything is.
    pub fn now() -> io::Result<Self> {
        interfaces().map(Self)
    }

    /// Those of the confirmed kind. Whoever connects uses exactly these, so a second answer cannot
    /// lead elsewhere.
    pub fn only(&self, confirmed: Reach, all: Vec<SocketAddr>) -> Vec<SocketAddr> {
        let fits = |one: &SocketAddr| self.kind(one.ip()) == Some(confirmed);
        all.into_iter().filter(fits).collect()
    }

    /// Those that cannot be the program at any of these `others`.
    pub fn apart_from(&self, others: &[SocketAddr], all: Vec<SocketAddr>) -> Vec<SocketAddr> {
        let is_here = |one: &SocketAddr| self.kind(one.ip()) == Some(Reach::ThisComputer);
        let is_one = |one: &SocketAddr, other: &SocketAddr| {
            can_be_one(one, other, is_here(one) && is_here(other))
        };
        let is_apart = |one: &SocketAddr| !others.iter().any(|other| is_one(one, other));
        all.into_iter().filter(is_apart).collect()
    }

    fn kinds(&self, all: &[SocketAddr]) -> Vec<Option<Reach>> {
        all.iter().map(|one| self.kind(one.ip())).collect()
    }

    /// `None` for what no room ever reaches: the addresses of a single cable, where clouds answer
    /// with sign-ins, those of many computers at once, and those that nobody has.
    pub fn kind(&self, address: IpAddr) -> Option<Reach> {
        let known = match address {
            IpAddr::V4(four) => kind_of_four(four),
            IpAddr::V6(six) => match four_in(six) {
                // Where the inner one is says also where this one leads.
                Some(four) => self.kind(four.into()),
                None => kind_of_six(six),
            },
        }?;
        let is_near = |one: &Interface| shares(address, one.subnet, one.bits);
        Some(match known {
            _ if self.0.iter().any(|one| one.own == address) => Reach::ThisComputer,
            Reach::Outside if self.0.iter().any(is_near) => Reach::OwnNetwork,
            known => known,
        })
    }
}

/// Nothing can interrupt the system while it looks for a name, so that has a thread of its own, which
/// ends when the system answers.
fn in_time<T: Send + 'static>(
    limit: Duration,
    look: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let (send, found) = channel();
    let looks = thread::Builder::new().spawn(move || {
        // Whoever asked may be gone.
        let _ = send.send(look());
    });
    looks.ok()?;
    found.recv_timeout(limit).ok()
}

fn farthest(kinds: &[Option<Reach>]) -> Option<Reach> {
    let far = [Reach::Outside, Reach::OwnNetwork, Reach::ThisComputer];
    far.into_iter().find(|one| kinds.contains(&Some(*one)))
}

/// Whether the first `bits` are the same. A network of version 6 has at least 64 for its devices, and
/// one of them can have its own address alone in the list. So more than the first 64 say nothing.
fn shares(one: IpAddr, other: IpAddr, bits: u8) -> bool {
    let bits = if one.is_ipv6() { bits.min(64) } else { bits };
    let differ = match (one, other) {
        (IpAddr::V4(one), IpAddr::V4(other)) => (one.to_bits() ^ other.to_bits()).leading_zeros(),
        (IpAddr::V6(one), IpAddr::V6(other)) => (one.to_bits() ^ other.to_bits()).leading_zeros(),
        _ => return false,
    };
    differ >= bits.into()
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

/// An address of version 4 in one of version 6: written so, through a translator, in a tunnel.
fn four_in(address: Ipv6Addr) -> Option<Ipv4Addr> {
    let (high, low) = match address.segments() {
        [0, 0, 0, 0, 0, 0xffff, high, low]
        | [0x64, 0xff9b, 0, 0, 0, 0, high, low]
        | [0x2002, high, low, ..] => (high, low),
        _ => return None,
    };
    let ([a, b], [c, d]) = (high.to_be_bytes(), low.to_be_bytes());
    Some(Ipv4Addr::new(a, b, c, d))
}

fn kind_of_six(address: Ipv6Addr) -> Option<Reach> {
    match address.segments() {
        [0, 0, 0, 0, 0, 0, 0, 0 | 1] => Some(Reach::ThisComputer),
        [0x64, 0xff9b, 1, ..] | [0xfc00..=0xfdff | 0xfec0..=0xfeff, ..] => Some(Reach::OwnNetwork),
        // All that is left below 2000, tunnels through others, one cable, many computers.
        [0..=0x1fff, ..] | [0x2001, 0, ..] | [0x4000..=0xffff, ..] => None,
        _ => Some(Reach::Outside),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// This computer is in a network with addresses of the internet, once for each version.
    fn here() -> Here {
        let one = |own: &str, bits| {
            let own = own.parse().unwrap();
            let subnet = own;
            Interface { own, subnet, bits }
        };
        Here(vec![
            one("127.0.0.1", 8),
            one("10.255.0.7", 24),
            one("8.9.9.1", 30),
            one("2a00:1:2:3::1", 64),
            one("2a00:1:2:5::1", 128),
            one("2002:101:101:7::1", 64),
        ])
    }

    fn of(address: &str) -> Option<Reach> {
        here().kind(address.parse().unwrap())
    }

    #[test]
    fn an_address_has_one_kind_however_it_is_written() {
        use Reach::{Outside, OwnNetwork, ThisComputer};
        for (kind, all) in [
            (
                Some(Outside),
                "8.9.9.4 2a00:1:2:4::2 1.1.1.1 172.15.0.1 172.32.0.1 100.63.0.1 100.128.0.1 192.0.1.1 2606:4700::1111 \
                 ::ffff:1.1.1.1 64:ff9b::1.1.1.1 2002:101:101::1 2a00:1:2:6::1",
            ),
            (
                Some(OwnNetwork),
                "10.255.0.1 172.16.0.9 172.31.9.9 192.168.77.1 100.64.0.1 100.127.255.1 198.18.0.1 \
                 fc00::1 fd12:3456::1 fec0::1 8.9.9.2 2a00:1:2:3::2 2a00:1:2:3:ffff::9 \
                 ::ffff:8.9.9.2 ::ffff:10.255.0.1 64:ff9b::10.255.0.1 2002:aff:1::1 \
                 64:ff9b:1::1 2a00:1:2:5::2 2a00:1:2:5:ffff::9 2002:101:101:7::2",
            ),
            (
                Some(ThisComputer),
                "10.255.0.7 8.9.9.1 2a00:1:2:3::1 ::ffff:8.9.9.1 127.0.0.1 127.9.9.9 0.0.0.0 ::1 :: ::ffff:127.0.0.1 ::ffff:0.0.0.0 \
                 64:ff9b::127.0.0.1 2002:7f00:1::1 2a00:1:2:5::1 2002:101:101:7::1",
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
    fn a_server_that_is_not_found_in_time_has_no_place() {
        let limit = Duration::from_secs(5);
        let near = Some(Reach::ThisComputer);
        assert_eq!(Reach::within(limit, "127.0.0.1:1"), near);
        assert_eq!(Reach::within(limit, "127.0.0.1"), None, "it has no port");
        let hangs = || thread::sleep(Duration::from_secs(5));
        assert_eq!(in_time(Duration::from_millis(20), hangs), None);
        let clouds = "169.254.169.254:80";
        assert_eq!(Reach::all_within(limit, clouds), Some(vec![None]));
        assert_eq!(Reach::within(limit, clouds), None);
    }

    #[test]
    fn two_names_of_one_program_meet() {
        let found = |reach, address: &str| LeadsTo {
            reach: Some(reach),
            addresses: vec![address.parse().unwrap()],
        };
        let near = found(Reach::ThisComputer, "127.0.0.1:3128");
        assert!(near.meets(&found(Reach::ThisComputer, "10.255.0.7:3128")));
        assert!(!near.meets(&found(Reach::ThisComputer, "127.0.0.1:4000")));
        let far = found(Reach::OwnNetwork, "10.255.0.1:3128");
        assert!(far.meets(&found(Reach::OwnNetwork, "[::ffff:10.255.0.1]:3128")));
        assert!(!far.meets(&found(Reach::OwnNetwork, "10.255.0.2:3128")));
        assert!(!far.meets(&near));
    }

    #[test]
    fn a_name_that_leads_to_the_proxy_by_now_loses_that_address() {
        let of = |all: &str| -> Vec<SocketAddr> {
            let all = all.split_whitespace();
            all.map(|one| one.parse().unwrap()).collect()
        };
        for (proxy, all, left) in [
            (
                "10.1.1.1:3128",
                "10.1.1.1:3128 10.1.1.2:3128",
                "10.1.1.2:3128",
            ),
            (
                "10.1.1.1:3128",
                "[::ffff:10.1.1.1]:3128 [64:ff9b::10.1.1.1]:3128",
                "",
            ),
            ("10.1.1.1:3128", "10.1.1.1:443", "10.1.1.1:443"),
            // This computer has several addresses, and the proxy can listen at each.
            (
                "127.0.0.1:3128",
                "[::1]:3128 10.255.0.7:3128 127.0.0.1:4000",
                "127.0.0.1:4000",
            ),
            ("10.1.1.3:3128 [::1]:3128", "127.0.0.1:3128", ""),
        ] {
            assert_eq!(here().apart_from(&of(proxy), of(all)), of(left), "{all}");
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
        let found = |kind| here().only(kind, all.iter().map(|one| one.parse().unwrap()).collect());
        let shown = |kind| {
            found(kind)
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
        };
        assert_eq!(shown(Reach::Outside), all[..1]);
        assert_eq!(shown(Reach::OwnNetwork), [all[1], all[4]]);
        assert_eq!(shown(Reach::ThisComputer), all[2..3]);
        let farthest = |some: &[usize]| {
            let some: Vec<_> = some.iter().map(|n| all[*n].parse().unwrap()).collect();
            super::farthest(&here().kinds(&some))
        };
        assert_eq!(farthest(&[2, 4, 0]), Some(Reach::Outside));
        assert_eq!(farthest(&[2, 3, 1]), Some(Reach::OwnNetwork));
        assert_eq!(farthest(&[2, 3]), Some(Reach::ThisComputer));
        assert_eq!(farthest(&[3]), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_name_leads_only_to_the_kind_that_was_confirmed() {
        use std::net::UdpSocket;
        let here = Here::now().unwrap();
        // Many spellings of this computer pass as the name of a server.
        for name in ["localhost", "127.0.0.1", "127.1", "2130706433", "0"] {
            let all: Vec<_> = format!("{name}:443").to_socket_addrs().unwrap().collect();
            assert_eq!(here.only(Reach::Outside, all.clone()), [], "{name}");
            assert_eq!(here.only(Reach::OwnNetwork, all.clone()), [], "{name}");
            assert!(!here.only(Reach::ThisComputer, all).is_empty(), "{name}");
        }
        for (own, far) in [("0.0.0.0", "192.0.2.1"), ("::", "2001:db8::1")] {
            let asks = UdpSocket::bind((own, 0));
            // This sends nothing. It only says which address would be used.
            let found = asks.and_then(|one| one.connect((far, 9)).and_then(|()| one.local_addr()));
            match found {
                Ok(found) => {
                    assert_eq!(here.kind(found.ip()), Some(Reach::ThisComputer), "{found}")
                }
                Err(why) => eprintln!("no such network here: {why}"),
            }
        }
    }
}
