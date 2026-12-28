use sqlx::Result;

use crate::{
    Store,
    commands::{Refusal, Tap, Tapped, Touches},
    values::json,
};

/// A model that the owner marked, by the name that its tool lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Favorite {
    pub account: String,
    pub model: String,
}

impl Store {
    /// In the order in which the owner marked them.
    pub async fn favorites(&self, space: &str) -> Result<Vec<Favorite>> {
        let all: Vec<(String, String)> =
            sqlx::query_as("SELECT account, model FROM favorites WHERE space=? ORDER BY number")
                .bind(space)
                .fetch_all(&self.0)
                .await?;
        let shown = |(account, model)| Favorite { account, model };
        Ok(all.into_iter().map(shown).collect())
    }

    /// The mark permits nothing. Whether the tool still lists the model does not matter, because one
    /// that is gone must lose its mark too.
    pub async fn set_favorite(
        &self,
        tap: Tap<'_>,
        account: &str,
        model: &str,
        is_on: bool,
    ) -> Result<Tapped<()>> {
        let what = json(&("favorite", account, model, is_on));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let is_there: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE space=? AND id=?)")
                .bind(tap.space)
                .bind(account)
                .fetch_one(&mut *tx)
                .await?;
        if !is_there {
            return Ok(Refusal::Missing.into());
        }
        let change = match is_on {
            true => "INSERT OR IGNORE INTO favorites(space,account,model) VALUES (?,?,?)",
            false => "DELETE FROM favorites WHERE space=? AND account=? AND model=?",
        };
        sqlx::query(change)
            .bind(tap.space)
            .bind(account)
            .bind(model)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }
}
