use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    path::Path,
};

use serde::{Deserialize, Serialize};

use crate::{HostKey, data, proof::is_key};

/// How `orchard mcp` finds the Host and proves which run it belongs to. It is passed as a private
/// file, because other programs can read arguments and the environment.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunFile {
    pub host: SocketAddr,
    pub token: String,
    /// Only the Host that wrote this file can make an answer that fits.
    pub proof_key: String,
}

impl RunFile {
    pub fn new(port: u16, token: String, key: &HostKey) -> Self {
        Self {
            host: (Ipv4Addr::LOCALHOST, port).into(),
            proof_key: key.for_run(&token),
            token,
        }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).expect("a run file is JSON")
    }

    /// Refuses a file that someone else could read or replace.
    pub fn read(path: &Path) -> io::Result<Self> {
        let text = data::read_private(path)?;
        let invalid = |why: &str| io::Error::new(io::ErrorKind::InvalidData, why);
        // The reason could quote the token, so it is left out.
        let run: Self = serde_json::from_str(&text).map_err(|_| invalid("it is not a run file"))?;
        let plain = run.token.bytes().all(|b| b.is_ascii_graphic());
        if !is_key(&run.proof_key) {
            return Err(invalid("it has no key to recognize Orchard with"));
        }
        if run.host.ip() != Ipv4Addr::LOCALHOST || run.token.is_empty() || !plain {
            return Err(invalid("it does not name a run on this computer"));
        }
        Ok(run)
    }
}
