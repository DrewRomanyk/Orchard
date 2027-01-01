//! An open pull request at the project's place, for the owner to look at before
//! anything is made of it. It writes nothing down and starts nothing. See decision 016 and
//! [`super::reviews`].

use orchard_core::loose_words::seen;
use orchard_core::room::A_LOOK;
use orchard_runner::incoming::{self, FileKind, How, Source};
use orchard_store::ProjectView;

use super::{
    Orchard, Reply, disk_room::refused as no_room, reviews::link, runner, runs::now, sending,
    show::moment,
};
use crate::{
    secret,
    types::{FileHolds, FileWas, Incoming, Problem, Refusal, TheirFile, VersionOf, Whose},
};

/// A page shows no more. Those that steer a tool come first, so none of them hides behind these.
const SHOWN: usize = 500;

impl Orchard {
    pub(super) async fn read_incoming(&self, project: &ProjectView, link: &str) -> Reply<Incoming> {
        let (shown, held, read_at) = self.fresh_incoming(project, link).await?;
        self.offer_review(project, shown, read_at, held).await
    }

    pub(super) async fn fresh_incoming(
        &self,
        project: &ProjectView,
        link: &str,
    ) -> Reply<(Incoming, incoming::Held, i64)> {
        let upstream = sending::named(project)?;
        let place = self.place_of(upstream)?;
        let number = incoming::Incoming::number(&place, link)
            .map_err(|why| Refusal::new(Problem::Invalid, why.to_string()))?;
        let sign_in = self.sign_in_for(&upstream.host).ok_or_else(|| {
            let why =
                "GitHub's program gh is not installed, so Orchard has no sign-in to read with.";
            Refusal::new(Problem::Blocked, why)
        })?;
        let copy = self.copy_of(&project.id).await?;
        // Each can take a minute and 200 MB, so somebody who taps twice gets one after the other.
        let reading = self.reading(&format!("{} incoming", project.id));
        let _reading = reading.lock().await;
        let _room = self.take_room(A_LOOK).map_err(no_room)?;
        let read_at = now();
        let read = runner(move || copy.read_pull_request(&place, &sign_in, number));
        let (read, held) = read.await?;
        let (host, repository) = (&upstream.host, &upstream.repository);
        let shown = shown(read, host, repository, number, read_at);
        Ok((shown, held, read_at))
    }
}

fn shown(
    read: incoming::Incoming,
    host: &str,
    repository: &str,
    number: u64,
    read_at: i64,
) -> Incoming {
    let steering = read.files.iter().filter(|file| file.steers).count() as i64;
    let mut files = read.files;
    files.sort_by_key(|file| !file.steers);
    let more = files.len().saturating_sub(SHOWN) as i64;
    files.truncate(SHOWN);
    let (whose, copy) = match read.from {
        Source::Here => (Whose::Place, None),
        Source::OwnCopy(name) => (Whose::OwnCopy, Some(name)),
        Source::OthersCopy(name) => (Whose::OthersCopy, name),
    };
    Incoming {
        look: secret::random::<16>(),
        host: host.into(),
        id: VersionOf {
            scope: repository.into(),
            name: number.to_string(),
        },
        version: read.commit.to_string(),
        base: read.base.to_string(),
        read_at: moment(read_at),
        link: link(host, repository, &number.to_string()),
        // Whatever nobody can see is not in the design either, which is made of these.
        title: seen(&read.title),
        text: seen(&read.text.text),
        text_cut: read.text.cut,
        author: read.author,
        onto: read.onto,
        whose,
        copy,
        files: files.into_iter().map(file).collect(),
        more,
        steering,
        // Only known with the project. See [`Orchard::offer_review`].
        design: String::new(),
        checks: vec![],
        kept_out: vec![],
        earlier: None,
        follow: None,
        following_task: None,
    }
}

fn file(one: incoming::Changed) -> TheirFile {
    TheirFile {
        path: one.path,
        was: match one.how {
            How::Added => FileWas::Added,
            How::Changed => FileWas::Changed,
            How::Removed => FileWas::Removed,
        },
        holds: match one.kind {
            FileKind::Ordinary => FileHolds::Ordinary,
            FileKind::Program => FileHolds::Program,
            FileKind::Link => FileHolds::Link,
            FileKind::Submodule => FileHolds::Submodule,
        },
        steers: one.steers,
    }
}
