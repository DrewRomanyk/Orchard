//! A server that is reached only through a proxy, as in some companies. The proxy looks up the name
//! and decides where it leads. Orchard cannot check that and claims nothing about it.

use std::{
    io::{self, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpStream},
    time::Instant,
};

use super::{Here, Reach, head};
use crate::error::{Result, refused};

/// How Orchard gets to a confirmed server. There is never a second way.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// Straight to where the owner confirmed that it is.
    Direct(Reach),
    /// Through this proxy, a name with a port, which is where the owner confirmed it. The proxy is no
    /// server that a program may ask for.
    Proxy { server: String, reach: Reach },
}

/// What Orchard itself connects to.
pub(super) struct Next<'a> {
    pub server: &'a str,
    pub reach: Reach,
    pub is_proxy: bool,
}

impl Route {
    pub(super) fn next<'a>(&'a self, server: &'a str) -> Next<'a> {
        let (server, reach, is_proxy) = match self {
            Self::Direct(reach) => (server, reach, false),
            Self::Proxy { server, reach } => (server.as_str(), reach, true),
        };
        Next {
            server,
            reach: *reach,
            is_proxy,
        }
    }

    pub(super) fn shown(&self, server: &str) -> String {
        match self {
            Self::Direct(_) => server.into(),
            Self::Proxy { server: by, .. } => format!("{server} through your proxy {by}"),
        }
    }
}

impl Next<'_> {
    /// Inside of a sentence.
    pub fn shown(&self) -> String {
        let who = if self.is_proxy { "your proxy " } else { "" };
        format!("{who}{}", self.server)
    }
}

fn parts(server: &str) -> (String, &str) {
    let (name, port) = server.rsplit_once(':').unwrap_or((server, ""));
    (name.trim_end_matches('.').to_ascii_lowercase(), port)
}

/// Refuses the proxy itself as a server, because it would connect whoever reaches it to anything.
/// Only the name counts here. [`super::LeadsTo::meets`] knows more.
pub(crate) fn is_another(server: &str, proxy: &str) -> Result<()> {
    if parts(server) != parts(proxy) {
        return Ok(());
    }
    refused(format!(
        "{server} is your proxy itself, and no run may ask for that"
    ))
}

/// Refuses a server that is known to be near, because a proxy would look for it elsewhere. A name of
/// the own network cannot be told from others, and is not looked up here.
pub(super) fn fits(server: &str, proxy: &str) -> Result<()> {
    is_another(server, proxy)?;
    let (name, _) = parts(server);
    let last = name.rsplit('.').next().unwrap_or_default();
    let is_number = last.starts_with("0x") || last.bytes().all(|byte| byte.is_ascii_digit());
    let is_plain = |c: char| c.is_ascii_alphanumeric() || ".-_".contains(c);
    let address: Option<IpAddr> = match name.strip_prefix('[') {
        Some(six) => (six.strip_suffix(']'))
            .and_then(|six| six.parse::<Ipv6Addr>().ok())
            .map(Into::into),
        None if is_number => name.parse::<Ipv4Addr>().ok().map(Into::into),
        None if !name.chars().all(is_plain) => None,
        None if name == "localhost" || last == "localhost" => Some(Ipv4Addr::LOCALHOST.into()),
        None => return Ok(()),
    };
    let Some(address) = address else {
        // Such as 127.1 or 0x7f000001, which not every program reads the same way.
        return refused(format!(
            "{server} is not a name or an address in its usual form, so Orchard does not ask a proxy \
             for it"
        ));
    };
    if Here::now().unwrap_or_default().kind(address) == Some(Reach::Outside) {
        return Ok(());
    }
    refused(format!(
        "{server} is not on the internet, so Orchard does not ask a proxy for it"
    ))
}

/// Asks the proxy at the other end for this server. After that, everything comes from there. An
/// error says why not, and repeats nothing of the answer except its number.
pub(super) fn ask(
    mut proxy: &TcpStream,
    server: &str,
    end: Instant,
) -> std::result::Result<(), String> {
    // Nothing in it comes from the room, because the name is exactly the confirmed one.
    let question = format!("CONNECT {server} HTTP/1.1\r\nHost: {server}\r\n\r\n");
    let head = (proxy.write_all(question.as_bytes()))
        .and_then(|()| head(proxy, end))
        .and_then(|head| proxy.set_read_timeout(None).map(|()| head));
    let head = head.map_err(|why| match why.kind() {
        io::ErrorKind::TimedOut => "It did not answer in time.",
        io::ErrorKind::InvalidData => "Its answer was longer than 8 KB.",
        _ => "It closed the connection.",
    })?;
    match number(&head) {
        Some(200..=299) => Ok(()),
        Some(407) => Err("It asks for a sign-in, and Orchard cannot do that yet.".into()),
        Some(number) => Err(format!("It answered with {number}.")),
        None => Err("What it answered is not what a proxy says.".into()),
    }
}

/// The one in the first line of an answer.
fn number(head: &str) -> Option<u16> {
    let mut words = head.split("\r\n").next()?.split(' ');
    let is_right = matches!(words.next(), Some("HTTP/1.0" | "HTTP/1.1"));
    let number = words.next().filter(|word| is_right && word.len() == 3)?;
    number.parse().ok().filter(|number| *number >= 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROXY: &str = "proxy.example:3128";

    #[test]
    fn nobody_asks_a_proxy_for_itself() {
        for server in ["proxy.example:3128", "Proxy.Example.:3128"] {
            let said = fits(server, PROXY).unwrap_err().to_string();
            assert!(said.contains("is your proxy itself"), "{said}");
        }
        assert!(fits("proxy.example:443", PROXY).is_ok());
    }

    #[test]
    fn what_is_known_to_be_near_never_goes_through_a_proxy() {
        for server in [
            "gateway.example:443",
            "gateway.example.:443",
            "10.example:443",
            "0x7f.example:443",
            "gateway:4000",
            "1.1.1.1:443",
            "[2606:4700::1111]:443",
        ] {
            assert!(fits(server, PROXY).is_ok(), "{server}");
        }
        let near = "is not on the internet";
        let odd = "is not a name or an address in its usual form";
        for (server, why) in [
            ("localhost:4000", near),
            ("LOCALHOST.:4000", near),
            ("a.localhost:4000", near),
            ("127.0.0.1:4000", near),
            ("127.0.0.1.:4000", near),
            ("0.0.0.0:4000", near),
            ("10.1.2.3:443", near),
            ("192.168.1.2:443", near),
            ("100.64.0.1:443", near),
            ("169.254.169.254:80", near),
            ("[::1]:4000", near),
            ("[fd00::1]:443", near),
            ("[fe80::1]:443", near),
            ("[::127.0.0.1]:443", near),
            ("[::ffff:127.0.0.1]:443", near),
            ("[::ffff:7f00:1]:443", near),
            ("[64:ff9b::10.0.0.1]:443", near),
            ("[2002:7f00:1::1]:443", near),
            ("0x7f000001:443", odd),
            ("0X7F000001:443", odd),
            ("2130706433:443", odd),
            ("127.1:443", odd),
            ("0177.0.0.1:443", odd),
            ("127.0.0.0x1:443", odd),
            ("[fe80::1%lo]:443", odd),
            ("[::1:443", odd),
            ("127%2e0.0.1a:443", odd),
            ("１２７.0.0.a:443", odd),
            (":443", odd),
        ] {
            let said = fits(server, PROXY).unwrap_err().to_string();
            assert!(said.starts_with(server) && said.contains(why), "{said}");
        }
    }

    #[test]
    fn only_a_plain_answer_has_a_number() {
        let of = |line: &str| number(&format!("{line}\r\nx: 200\r\n\r\n"));
        assert_eq!(of("HTTP/1.1 200 Connection established"), Some(200));
        assert_eq!(of("HTTP/1.0 407"), Some(407));
        for line in [
            "",
            "HTTP/1.1",
            "HTTP/1.1 ",
            "HTTP/2 200",
            "HTTP/1.1  200",
            "HTTP/1.1 +20 OK",
            "HTTP/1.1 2000 OK",
            "HTTP/1.1 099 OK",
            "SSH-2.0 200 OK",
        ] {
            assert_eq!(of(line), None, "{line}");
        }
    }
}
