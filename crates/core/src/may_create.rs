//! What the owner says yes to when somebody else may open a pull request without a tap, and what speaks
//! against doing it. Nothing of it is a condition that anybody can choose. See decision 014.

use crate::artifact::Who;

/// Everything that the sentence names. If one of these is different later, the owner decides again.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Bound {
    pub host: String,
    pub repository: String,
    pub base: String,
    pub public: bool,
    /// Everybody in the company that owns the repository can read it, and nobody else.
    pub internal: bool,
    pub author: String,
    /// The titles of what then happens by itself, by other choices of the owner.
    pub by_itself: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Right {
    pub who: Who,
    pub draft: bool,
    /// Title and text can be those of an agent, which the owner did not read.
    pub words: bool,
    pub bound: Bound,
}

/// How the owner's yes to the result stands, and what would leave.
#[derive(Clone, Copy, Debug)]
pub struct Work<'a> {
    pub lead_accepted: bool,
    pub any_check: bool,
    pub all_passed: bool,
    /// Files that GitHub can run, also those that are gone now.
    pub programs: &'a [String],
    pub programs_unsure: bool,
    /// Its own branch was taken, so it would get another name.
    pub other_branch: bool,
    pub title_problem: Option<&'a str>,
    pub now: &'a Bound,
}

impl Right {
    /// Why this waits for the owner although they gave the right, in a sentence.
    pub fn speaks_against(&self, work: Work<'_>) -> Option<String> {
        let (said, now) = (&self.bound, work.now);
        let place = |one: &Bound| (one.host.clone(), one.repository.clone(), one.base.clone());
        let new: Vec<_> = (now.by_itself.iter())
            .filter(|title| !said.by_itself.contains(title))
            .map(|title| format!("“{title}”"))
            .collect();
        Some(if work.lead_accepted {
            "The Lead accepted a result of it, and not you.".into()
        } else if !work.any_check {
            "No check ran on it.".into()
        } else if !work.all_passed {
            "Not every check had passed when you accepted it.".into()
        } else if !work.programs.is_empty() {
            format!(
                "It changes files that GitHub can run: {}.",
                work.programs.join(", ")
            )
        } else if work.programs_unsure {
            "It changes files that GitHub can run.".into()
        } else if place(said) != place(now) {
            format!(
                "You allowed this for {} at {}/{}, and it would go to {} at {}/{}.",
                said.base, said.host, said.repository, now.base, now.host, now.repository
            )
        } else if reads(now) > reads(said) {
            format!(
                "More people can read {} now than when you allowed this.",
                now.repository
            )
        } else if said.author != now.author {
            format!(
                "Its author would be {}, and you allowed {}.",
                now.author, said.author
            )
        } else if !new.is_empty() {
            format!(
                "Since you allowed this, {} can happen by itself there too.",
                new.join(" and ")
            )
        } else if work.other_branch {
            "There is a branch or a pull request already that is not from here.".into()
        } else {
            work.title_problem?.into()
        })
    }

    /// For the page, for the record of each one that it opens, and for the owner to say yes to.
    pub fn says(&self) -> String {
        let one = &self.bound;
        let who = match self.who {
            Who::Owner => return "Each pull request waits for your tap.".into(),
            Who::Lead => "If the Lead asks for it, Orchard opens a pull request",
            Who::Worker => "If the worker of a task asks for it, Orchard opens its pull request",
            Who::ByItself => "Orchard opens a pull request by itself",
        };
        let readers = match reads(one) {
            0 => "It is private",
            1 => "Everybody in the company that owns it can read it",
            _ => "Everybody can read it",
        };
        let draft = match (self.draft, self.words) {
            (true, _) => "It is a draft",
            (false, true) => "It is no draft, unless the agent wants one",
            (false, false) => "It is no draft",
        };
        let words = match self.words {
            true => "Its title and text can be words of the agent that you did not read",
            false => "Its title and text are Orchard’s own: the task, its phases and the checks",
        };
        let then = match &*one.by_itself {
            [] => String::new(),
            all => format!(
                " Once it is open, {} can happen by {}, as you chose it.",
                all.iter()
                    .map(|title| format!("“{title}”"))
                    .collect::<Vec<_>>()
                    .join(" and "),
                if all.len() > 1 {
                    "themselves"
                } else {
                    "itself"
                },
            ),
        };
        format!(
            "{who} without asking you, once you accepted every result of the task yourself and all \
             checks passed. It goes to {}/{} for {}. {readers}. The author is {}. {draft}. {words}.{then} \
             Everything else waits for you.",
            one.host, one.repository, one.base, one.author
        )
    }
}

fn reads(one: &Bound) -> u8 {
    match (one.public, one.internal) {
        (true, _) => 2,
        (false, true) => 1,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bound() -> Bound {
        Bound {
            host: "github.com".into(),
            repository: "tide/timer".into(),
            base: "main".into(),
            public: false,
            internal: false,
            author: "Kim <kim@example.com>".into(),
            by_itself: vec!["Merge".into()],
        }
    }

    fn right(who: Who) -> Right {
        Right {
            who,
            draft: true,
            words: false,
            bound: bound(),
        }
    }

    #[test]
    fn everything_that_the_owner_did_not_say_yes_to_waits_for_them() {
        let now = bound();
        let fine = Work {
            lead_accepted: false,
            any_check: true,
            all_passed: true,
            programs: &[],
            programs_unsure: false,
            other_branch: false,
            title_problem: None,
            now: &now,
        };
        let right = right(Who::ByItself);
        assert_eq!(right.speaks_against(fine), None);
        let none = Bound {
            by_itself: vec![],
            ..bound()
        };
        assert_eq!(right.speaks_against(Work { now: &none, ..fine }), None);

        let with = |change: fn(&mut Bound)| {
            let mut now = bound();
            change(&mut now);
            now
        };
        let places = [
            (
                with(|one| one.host = "git.acme.test".into()),
                "you allowed this for main",
            ),
            (
                with(|one| one.repository = "tide/clock".into()),
                "tide/clock",
            ),
            (with(|one| one.base = "next".into()), "go to next"),
            (with(|one| one.public = true), "more people"),
            (with(|one| one.internal = true), "more people"),
            (
                with(|one| one.author = "Lee <lee@example.com>".into()),
                "author would be lee",
            ),
            (
                with(|one| one.by_itself.push("Close".into())),
                "“close” can happen",
            ),
        ];
        let programs = [".github/workflows/ci.yml".to_owned()];
        let work = [
            (
                Work {
                    lead_accepted: true,
                    ..fine
                },
                "the lead accepted",
            ),
            (
                Work {
                    any_check: false,
                    ..fine
                },
                "no check ran",
            ),
            (
                Work {
                    all_passed: false,
                    ..fine
                },
                "not every check",
            ),
            (
                Work {
                    programs: &programs,
                    ..fine
                },
                "ci.yml",
            ),
            (
                Work {
                    programs_unsure: true,
                    ..fine
                },
                "github can run",
            ),
            (
                Work {
                    other_branch: true,
                    ..fine
                },
                "not from here",
            ),
            (
                Work {
                    title_problem: Some("It says “fixes #1”."),
                    ..fine
                },
                "fixes #1",
            ),
        ];
        let places = places.iter().map(|(now, why)| (Work { now, ..fine }, *why));
        for (work, why) in work.into_iter().chain(places) {
            let said = right.speaks_against(work).expect(why).to_lowercase();
            assert!(said.contains(why), "{why}: {said}");
        }
    }

    /// Whoever could read it before may still, so nobody has to agree again.
    #[test]
    fn fewer_readers_are_no_reason_to_ask() {
        let mut said = right(Who::Lead);
        said.bound.public = true;
        let now = bound();
        let work = Work {
            lead_accepted: false,
            any_check: true,
            all_passed: true,
            programs: &[],
            programs_unsure: false,
            other_branch: false,
            title_problem: None,
            now: &now,
        };
        assert_eq!(said.speaks_against(work), None);
    }

    #[test]
    fn the_sentence_names_everything_that_it_is_bound_to() {
        let mut one = right(Who::Worker);
        for part in [
            "If the worker of a task asks",
            "github.com/tide/timer for main",
            "It is private",
            "Kim <kim@example.com>",
            "It is a draft",
            "Orchard’s own",
            "“Merge” can happen by itself",
        ] {
            assert!(one.says().contains(part), "{part}: {}", one.says());
        }
        one.words = true;
        assert!(
            one.says()
                .contains("words of the agent that you did not read")
        );
        one.bound.public = true;
        assert!(one.says().contains("Everybody can read it"));
        one.who = Who::Owner;
        assert_eq!(one.says(), "Each pull request waits for your tap.");
    }
}
