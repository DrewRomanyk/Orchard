// Guards tap, data: a name never leads to another task, and changes only from the one on screen
// Runs with: none
// In Orchard: yes
//! A project gets an icon, a color and a key, and each of its tasks a number. A name such as `RGW-14` never
//! leads to another task, whatever changes later. Over real connections to one SQLite file.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::collections::BTreeSet;

use desk::*;
use orchard_core::identity::{COLORS, ICONS};
use orchard_store::{Identity, NewProject, Refusal, SeenArchiving, Settings, Store, Tapped};
use sqlx::Result;

/// How data was that nobody had given names.
const BEFORE: &str = "DROP INDEX one_task_number; ALTER TABLE tasks DROP COLUMN number;
    DROP TABLE identities; DROP TABLE project_keys; PRAGMA user_version = 62;";

async fn called(store: &Store, name: &str) -> Result<String> {
    let project = NewProject {
        name,
        repo: "/repo",
        git: "/repo/.git",
        base: "main",
        checks: &[],
        how_to_try: None,
    };
    Ok(done(store.create_project(tap(), project).await?))
}

async fn identity(store: &Store, project: &str) -> Result<Identity> {
    let all = store.projects("home").await?;
    let found = all.into_iter().find(|one| one.id == project).unwrap();
    Ok(found.identity)
}

/// The owner changes only the key.
async fn rename(store: &Store, project: &str, key: &str) -> Result<Tapped<()>> {
    let was = identity(store, project).await?;
    let new = Identity {
        key: key.into(),
        ..was.clone()
    };
    store.set_identity(tap(), project, &new, &was).await
}

/// The names of all tasks by title, as a list shows them.
async fn names(store: &Store) -> Result<BTreeSet<(String, String)>> {
    let lines = store.task_lines("home", None).await?.into_iter();
    let names: BTreeSet<_> = lines.map(|one| (one.title, one.short_name)).collect();
    let whole = store.tasks("home").await?.into_iter();
    let whole: BTreeSet<_> = whole.map(|one| (one.title, one.short_name)).collect();
    assert_eq!(names, whole);
    Ok(names)
}

fn pairs(all: &[(&str, &str)]) -> BTreeSet<(String, String)> {
    let all = all.iter();
    all.map(|(a, b)| ((*a).into(), (*b).into())).collect()
}

async fn archive(store: &Store, project: &str) -> Result<i64> {
    let now = store.archiving("home", project).await?;
    let seen = SeenArchiving {
        newest: now.newest,
        open_tasks: now.open_tasks,
        ..SeenArchiving::default()
    };
    done(store.archive_project(tap(), project, seen).await?);
    Ok(store.archived_projects("home").await?[0].pause)
}

#[tokio::test]
async fn projects_and_tasks_of_today_get_their_names_in_the_order_they_were_made() -> Result<()> {
    let mut desk = Desk::open().await?;
    let first = desk.project.clone();
    let second = called(&desk.store, "Robot gripper warehouse").await?;
    let same = called(&desk.store, "Orchard").await?;
    // The two take turns, and a project that is archived has names too.
    for (project, title) in [
        (&first, "a"),
        (&second, "b"),
        (&first, "c"),
        (&second, "d"),
        (&same, "e"),
    ] {
        desk.project.clone_from(project);
        desk.task(title).await?;
    }
    archive(&desk.store, &second).await?;
    // Anything that changed since stands first in a list, and has no other number for that.
    sqlx::raw_sql(BEFORE).execute(&desk.raw).await?;
    desk.restart().await?;
    let is = pairs(&[
        ("a", "ORC-1"),
        ("b", "RGW-1"),
        ("c", "ORC-2"),
        ("d", "RGW-2"),
        ("e", "ORCH-1"),
    ]);
    assert_eq!(names(&desk.store).await?, is);
    let archived = desk.store.archived_projects("home").await?.remove(0);
    assert_eq!(archived.identity.key, "RGW");
    let looks = [
        identity(&desk.store, &first).await?,
        archived.identity,
        identity(&desk.store, &same).await?,
    ];
    for (n, look) in looks.iter().enumerate() {
        assert_eq!((&*look.icon, &*look.color), (ICONS[n], COLORS[n]));
        assert_eq!(look.emoji, None);
    }

    // The next start and the next task go on from there.
    let whole = whole(&desk.file).await?;
    desk.restart().await?;
    assert_eq!(self::whole(&desk.file).await?, whole);
    desk.project = first;
    desk.task("f").await?;
    let is = is.into_iter().chain(pairs(&[("f", "ORC-3")])).collect();
    assert_eq!(names(&desk.store).await?, is);
    Ok(())
}

#[tokio::test]
async fn an_old_name_finds_its_task_and_never_another_one() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.task("Bells").await?;
    let other = called(store, "Tide timer").await?;
    let find = async |key: &str, number| store.task_called("home", key, number).await;
    let refused = |key: &str, by: Option<&str>, now| {
        let (key, by) = (key.into(), by.map(Into::into));
        Tapped::Refused(Refusal::KeyTaken { key, by, now })
    };
    assert_eq!(find("ORC", 1).await?.as_ref(), Some(&task));
    assert_eq!(find("ORC", 2).await?, None);
    assert_eq!(find("TT", 1).await?, None);

    done(rename(store, &desk.project, "BEL").await?);
    for key in ["ORC", "BEL"] {
        assert_eq!(find(key, 1).await?.as_ref(), Some(&task), "{key}");
    }
    assert_eq!(names(store).await?, pairs(&[("Bells", "BEL-1")]));
    let shown = store.projects("home").await?.remove(0);
    assert_eq!(shown.earlier_keys, ["ORC"]);

    // Nobody else gets either of them, and the project can have its first one back.
    let taken = rename(store, &other, "BEL").await?;
    assert_eq!(taken, refused("BEL", Some("Orchard"), true));
    let had = rename(store, &other, "ORC").await?;
    assert_eq!(had, refused("ORC", Some("Orchard"), false));
    called(store, "Orchard").await?;
    let third = store.projects("home").await?.pop().unwrap();
    assert_eq!(third.identity.key, "ORCH", "a suggestion takes no old one");
    done(rename(store, &desk.project, "ORC").await?);
    assert_eq!(find("BEL", 1).await?.as_ref(), Some(&task));
    let shown = store.projects("home").await?.remove(0);
    assert_eq!(shown.earlier_keys, ["BEL"]);

    // Its name does not change with the project's, and what the archive has is still found.
    let settings = |name| Settings {
        name,
        base: "main",
        checks: &[],
    };
    let changed =
        store.change_project(tap(), &desk.project, settings("Pears"), settings("Orchard"));
    done(changed.await?);
    assert_eq!(names(store).await?, pairs(&[("Bells", "ORC-1")]));
    let pause = archive(store, &desk.project).await?;
    assert_eq!(find("BEL", 1).await?.as_ref(), Some(&task));
    let no = rename_archived(store, &desk.project).await?;
    assert_eq!(no, Tapped::Refused(Refusal::ProjectArchived));

    // Once it is deleted, its names lead nowhere and nobody gets them.
    let gone = store.delete_project(tap(), &desk.project, pause, "Pears", 0, Default::default());
    done(gone.await?);
    for key in ["ORC", "BEL"] {
        assert_eq!(find(key, 1).await?, None, "{key}");
        let taken = rename(store, &other, key).await?;
        assert_eq!(taken, refused(key, None, false));
    }
    Ok(())
}

async fn rename_archived(store: &Store, project: &str) -> Result<Tapped<()>> {
    let was = store.archived_projects("home").await?.remove(0).identity;
    let new = Identity {
        key: "NEW".into(),
        ..was.clone()
    };
    store.set_identity(tap(), project, &new, &was).await
}

#[tokio::test]
async fn a_number_is_given_once() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (one, two) = tokio::join!(desk.task("a"), desk.task("b"));
    let (one, two) = (one?, two?);
    let (last, id) = if one < two { ("b", two) } else { ("a", one) };
    let given = names(store).await?;
    let numbers: BTreeSet<_> = given.iter().map(|(_, name)| &**name).collect();
    assert_eq!(numbers, BTreeSet::from(["ORC-1", "ORC-2"]));
    assert!(given.contains(&(last.into(), "ORC-2".into())));
    // Nothing deletes one task today. If something does, its number is not given again.
    let mut tx = desk.raw.begin().await?;
    for table in ["phases", "lines", "plans", "revisions", "tasks"] {
        let column = if table == "tasks" { "id" } else { "task" };
        let of = format!("DELETE FROM {table} WHERE space='home' AND {column}=?");
        let gone = sqlx::query(&of).bind(&id).execute(&mut *tx).await?;
        assert!(gone.rows_affected() > 0, "{table}");
    }
    tx.commit().await?;
    desk.task("c").await?;
    assert!(names(store).await?.contains(&("c".into(), "ORC-3".into())));
    Ok(())
}

#[tokio::test]
async fn a_look_changes_only_from_the_one_on_screen() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let was = identity(store, &desk.project).await?;
    let new = Identity {
        icon: "leaf".into(),
        emoji: Some("🌱".into()),
        color: "#123456".into(),
        key: "PEA".into(),
    };
    let once = named("once");
    done(store.set_identity(once, &desk.project, &new, &was).await?);
    assert_eq!(identity(store, &desk.project).await?, new);
    let again = store.set_identity(once, &desk.project, &new, &was).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    let other = store.set_identity(once, &desk.project, &was, &new).await?;
    assert_eq!(other, Tapped::Refused(Refusal::Conflict));
    let late = store.set_identity(tap(), &desk.project, &was, &was).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    let nobody = store.set_identity(tap(), "j99", &new, &was).await?;
    assert_eq!(nobody, Tapped::Refused(Refusal::Missing));
    assert_eq!(identity(store, &desk.project).await?, new);
    Ok(())
}

#[tokio::test]
async fn independent_preferences_never_restore_a_key_or_change_work() -> Result<()> {
    let desk = Desk::open().await?;
    let (store, id) = (&desk.store, &desk.project);
    let was = identity(store, id).await?;
    let pink = Identity {
        color: "#be185d".into(),
        ..was.clone()
    };
    let mark = Identity {
        emoji: Some("🌱".into()),
        ..was.clone()
    };
    let before = store.projects("home").await?.remove(0);
    done(rename(store, id, "BEL").await?);
    done(store.set_identity(tap(), id, &pink, &was).await?);
    done(store.set_identity(tap(), id, &mark, &was).await?);
    let other = Identity {
        color: "#123456".into(),
        ..was.clone()
    };
    assert_eq!(
        store.set_identity(tap(), id, &other, &was).await?,
        Tapped::Refused(Refusal::Outdated)
    );
    let once = named("rename-once");
    done(store.rename_project(once, id, "Bells", "Orchard").await?);
    assert!(matches!(
        store.rename_project(once, id, "Bells", "Orchard").await?,
        Tapped::Repeat(_)
    ));
    assert_eq!(
        store.rename_project(tap(), id, "Late", "Orchard").await?,
        Tapped::Refused(Refusal::Outdated)
    );
    let after = store.projects("home").await?.remove(0);
    assert_eq!(after.name, "Bells");
    assert_eq!(after.identity.key, "BEL");
    assert_eq!(after.earlier_keys, ["ORC"]);
    assert_eq!(after.identity.emoji, mark.emoji);
    assert_eq!(after.identity.color, pink.color);
    assert_eq!(after.base, before.base);
    assert_eq!(after.checks, before.checks);
    assert_eq!(after.agent, before.agent);
    Ok(())
}
