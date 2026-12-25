//! An input of an action can name an entry, such as the comment that it answers. Orchard knows which ones
//! there are, so nobody can act on one that is not in the reading that they decided on.

use orchard_core::artifact::{Values, check_entries};
use orchard_packs::KindAction;
use orchard_store::EntryView;

use super::{Orchard, Reply, SPACE, nothing_here, owner::outdated};

pub(super) fn names_entries(
    action: &KindAction,
    input: &Values,
    there: &[EntryView],
) -> Result<(), String> {
    let sort_of = |id: &str| there.iter().find(|one| one.id == id).map(|one| &*one.sort);
    check_entries(&action.inputs, input, sort_of)
}

impl Orchard {
    /// For the owner, right before the action begins. Nobody looks while its turn is held, so what is
    /// there now is what the action finds in the store.
    pub(super) async fn still_named(
        &self,
        artifact: &str,
        action: &KindAction,
        input: &Values,
    ) -> Reply<()> {
        if action.inputs.iter().all(|one| one.entries.is_empty()) {
            return Ok(());
        }
        let whole = self.store.artifact(SPACE, artifact).await?;
        let whole = whole.ok_or_else(|| nothing_here("artifact"))?;
        names_entries(action, input, &whole.entries).map_err(|why| outdated(&why))
    }
}
