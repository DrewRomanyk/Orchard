//! An input of an action can name an entry, such as the comment that it answers. It has to be one that
//! Orchard has read and that is not known to be gone. A source gives only its newest ones, and an old
//! comment has to stay answerable.

use std::collections::BTreeMap;

use orchard_core::{
    artifact::{Values, check_entries},
    effective::Effective,
};

use super::{Orchard, Reply, SPACE, owner::outdated};

/// The entries that an action could name now, with their sorts.
pub(super) struct Nameable(BTreeMap<String, String>);

impl Nameable {
    pub fn check(&self, action: &Effective, input: &Values) -> Result<(), String> {
        let sort_of = |id: &str| self.0.get(id).map(String::as_str);
        check_entries(&action.inputs, input, sort_of)
    }
}

impl Orchard {
    pub(super) async fn nameable(&self, artifact: &str) -> Reply<Nameable> {
        Ok(Nameable(self.store.entries_there(SPACE, artifact).await?))
    }

    /// For the owner, right before the action begins. Nobody looks while its turn is held, so what is
    /// there now is what the action finds in the store.
    pub(super) async fn still_named(
        &self,
        artifact: &str,
        action: &Effective,
        input: &Values,
    ) -> Reply<()> {
        let there = self.nameable(artifact).await?;
        there.check(action, input).map_err(|why| outdated(&why))
    }
}
