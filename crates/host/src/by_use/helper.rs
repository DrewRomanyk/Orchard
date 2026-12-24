//! `orchard token`: the program that an agent tool runs whenever it needs a token. It asks the Host
//! and proves its run with the same private file as `orchard mcp`.

use std::time::Duration;

use tokio::time::timeout;

use crate::{
    RunFile,
    bridge::{Link, Speaks},
};

/// The Host gives up earlier, unless it is away.
const LIMIT: Duration = Duration::from_secs(100);

/// The error is for the tool, and can end up in its log. The owner reads the reason from the Host.
pub async fn token_of(run: RunFile) -> Result<String, String> {
    let link = Link::new(Speaks::Run(run));
    let asked = timeout(LIMIT, link.token(link.until())).await;
    let token = asked.ok().and_then(Result::ok);
    token.ok_or_else(|| "Orchard has no token for this run.".into())
}
