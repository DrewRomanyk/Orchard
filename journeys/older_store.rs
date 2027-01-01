//! A store whose phases exist as soon as a case names one. The older cases are about one phase
//! with a name of its own. Each gets an approved task and an account with no limits of its own,
//! so the policy in the case decides.

use std::{
    ops::Deref,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use orchard_core::{AccountKind, Budget, RoutePolicy, handoff::Asker};
use orchard_store::{
    Approve, ChangesShown, NewPhase, NewProject, NewTask, Order, PauseShown, Progress, Reach,
    Replaced, Saving, Store, Tap, Tapped, Worker,
};
use sqlx::Result;

static TAPS: AtomicU64 = AtomicU64::new(0);

pub struct Host {
    store: Store,
    file: PathBuf,
}

impl Deref for Host {
    type Target = Store;

    fn deref(&self) -> &Store {
        &self.store
    }
}

pub fn done<T>(tapped: Tapped<T>) -> T {
    match tapped {
        Tapped::Done(done) => done,
        Tapped::Repeat(_) | Tapped::Refused(_) => panic!("the setup was refused"),
    }
}

pub fn order(policy: RoutePolicy, reach: Reach) -> Order<'static> {
    Order {
        account: "any",
        publication: 1,
        plan: 0,
        pause: PauseShown::default(),
        policy,
        reach,
        asks: &orchard_store::Asks::NOTHING,
    }
}

impl Host {
    pub async fn open(file: &Path) -> Result<Self> {
        Ok(Self {
            store: Store::open(file).await?,
            file: file.into(),
        })
    }

    /// Make an approved phase with this ID, through the store. Only the ID is then set by hand.
    pub async fn ready(&self, space: &str, phase: &str) -> Result<()> {
        if self.place(space, phase).await?.is_some() {
            return Ok(());
        }
        let number = TAPS.fetch_add(1, Ordering::Relaxed);
        let request = |step| format!("ready {} {number} {step}", std::process::id());
        let requests: Vec<_> = (0..5).map(request).collect();
        let tap = |step: usize| Tap {
            space,
            owner: "drew",
            request: &requests[step],
        };
        let codex = AccountKind::Codex;
        self.save_account(space, "any", "Any", codex).await?;
        let accounts = self.accounts(space).await?;
        let was = accounts.iter().find(|one| one.id == "any").unwrap();
        let no_limit = Budget::NoLimit;
        done(self.set_budget(tap(0), "any", no_limit, was.budget).await?);
        done(self.set_balanced(tap(1), "any", true, was.balanced).await?);
        let project = NewProject {
            name: "Orchard",
            repo: "/repo",
            git: "/repo/.git",
            base: "main",
            checks: &[],
            how_to_try: None,
        };
        let project = done(self.create_project(tap(2), project).await?);
        let only = NewPhase {
            name: phase,
            purpose: "",
            proof: "",
            read_only: false,
            review: false,
            part_of: None,
            parallel: false,
            shares_agent: false,
            designs: false,
            skills: &[],
        };
        let task = NewTask {
            project: &project,
            title: phase,
            outcome: "",
            design: "",
            workflow: "one",
            snapshot: "{}",
            phases: &[only],
            initiative: None,
            optional: &[],
            advice: &[],
        };
        let task = done(self.create_task(tap(3), task, None).await?);
        let approve = Approve {
            revision: 1,
            newest: 1,
            publication: 0,
            plan: 0,
            accepted: 0,
            closes: &[],
            stops: &[],
            outdates: &[],
            left_out: None,
            review: None,
            starts: None,
            drafts: None,
            optional: &[],
            rollouts: &[],
            changes: ChangesShown::default(),
        };
        done(self.approve(tap(4), &task, approve).await?);
        let raw = sqlx::SqlitePool::connect(&format!("sqlite://{}", self.file.display())).await?;
        sqlx::query("UPDATE phases SET id=? WHERE space=? AND task=?")
            .bind(phase)
            .bind(space)
            .bind(&task)
            .execute(&raw)
            .await?;
        raw.close().await;
        Ok(())
    }

    /// `None` if the owner's tap was refused.
    pub async fn start(&self, space: &str, phase: &str, reach: Reach) -> Result<Option<Worker>> {
        self.ready(space, phase).await?;
        let number = TAPS.fetch_add(1, Ordering::Relaxed);
        let tap = Tap {
            space,
            owner: "drew",
            request: &format!("start {} {number}", std::process::id()),
        };
        let policy = RoutePolicy {
            route: AccountKind::Codex.route(),
            source_allowed: true,
            provider_allowed: true,
            data_allowed: true,
            grant_active: true,
            budget: Budget::NoLimit,
            balanced: true,
        };
        let started = self
            .store
            .start(tap, phase, "base", &[], &[], order(policy, reach));
        Ok(match started.await? {
            Tapped::Done(handed) => Some(handed.worker),
            Tapped::Repeat(_) | Tapped::Refused(_) => None,
        })
    }

    pub async fn save(
        &self,
        worker: &Worker,
        after: i64,
        files: &str,
        handled: &[i64],
    ) -> Result<Progress> {
        let saving = Saving {
            after,
            files,
            note: "",
            handled,
        };
        self.store.save(worker, saving).await
    }

    pub async fn replace(
        &self,
        old: &Worker,
        asker: Asker,
        policy: RoutePolicy,
        reach: Reach,
    ) -> Result<Replaced> {
        let order = order(policy, reach);
        self.store.replace(old, asker, order).await
    }
}
