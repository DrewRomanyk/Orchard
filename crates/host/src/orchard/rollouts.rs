//! Moves the flags of approved designs. What is outside is read here, and the store decides with it, see
//! decision 020.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
};

use orchard_core::{
    artifact::{Input, Measured, Type, Value, Values},
    effective::Effective,
    rollout::{
        self as rule, Ask, CleanUp, Crossed, Ended, Hold, Next, Schedule, Why, long, percent,
    },
};
use orchard_store::{
    self as store, ArtifactView, AtPlace, FlagMove, Looked, MayMove, MoveView, OfKind, RolloutEnd,
    RolloutTap, RolloutView, Tap,
};

use super::{
    Orchard, Reply, SPACE,
    acting::{Asked, Last, account_of, operation, words},
    fault,
    kinds::{AllKinds, Known},
    lock, nothing_here,
    owner::{Did, did, outdated, tap},
    plans,
    runs::now,
    show::moment,
};
use crate::types::*;

/// How often it reads the numbers of a flag that somebody has.
const EVERY: i64 = 60_000;
/// How often it decides in one go, such as before and after a move.
const IN_ONE_GO: usize = 6;

/// How the kind of a flag does what a schedule says.
struct Way {
    share: orchard_core::artifact::ByShare,
    with: Values,
    shows: BTreeMap<String, String>,
    set: Effective,
    digest: String,
}

fn way(known: &Known, there: &ArtifactView, schedule: &Schedule) -> Result<Way, String> {
    let title = &known.kind.title;
    if let Some(why) = known.why_not() {
        return Err(why);
    }
    let share = known.kind.share.clone();
    let share = share.ok_or_else(|| {
        format!("The kind {title} cannot give something to a share of the people.")
    })?;
    let find = |name: &str| {
        let action = known.action_at(there, name);
        let is_usable =
            |one: &Effective| one.rests.is_none() && one.later.is_none() && !one.may_differ;
        action.filter(is_usable).ok_or_else(|| {
            format!(
                "What is different for you at the kind {title} lets nobody use what a rollout needs \
                 there."
            )
        })
    };
    let (set, off) = (find(&share.set)?, find(&share.off)?);
    let (mut with, mut shows) = (Values::new(), BTreeMap::new());
    for (name, value) in &schedule.with {
        let asks = |one: &&Input| one.name == *name && one.name != share.input;
        let input = set.inputs.iter().find(asks).ok_or_else(|| {
            format!("The design says “with: {name}”, and the kind {title} asks for no such thing.")
        })?;
        let read = value_of(input, value);
        let read =
            read.ok_or_else(|| format!("“{}” at this flag cannot be “{value}”.", input.title))?;
        with.insert(name.clone(), read);
        if let Some(field) = &input.starts_with {
            shows.insert(name.clone(), field.clone());
        }
    }
    for step in &schedule.steps {
        let mut given = with.clone();
        given.insert(share.input.clone(), Value::Number(step.share));
        set.sent(&given, &there.version).map_err(|why| {
            format!("A line such as “with: name = value” is missing or wrong. {why}")
        })?;
    }
    off.sent(&share.off_input, &there.version)?;
    let digest = format!("{} {}", known.shown(&set), known.shown(&off));
    Ok(Way {
        share,
        with,
        shows,
        set,
        digest,
    })
}

fn value_of(input: &Input, text: &str) -> Option<Value> {
    let value = match input.of {
        Type::Number => Value::Number(text.parse().ok().filter(|n: &f64| n.is_finite())?),
        Type::YesNo => Value::YesNo(match text {
            "yes" => true,
            "no" => false,
            _ => return None,
        }),
        _ => Value::Text(text.into()),
    };
    input.takes(&value).then_some(value)
}

/// One flag of a design with everything that the owner's yes to it is about.
struct Planned {
    schedule: Schedule,
    /// `None` as long as something is missing.
    ready: Option<Ready>,
    shown: RolloutPlan,
}

pub(super) struct Ready {
    flag: String,
    name: Option<String>,
    place: Option<String>,
    numbers: Vec<String>,
    digest: String,
    share: f64,
}

/// Whether a design means this one. It names it as the kind does, or by its address.
fn is_called(there: &ArtifactView, text: &str) -> bool {
    let same = |one: &str| one.trim_end_matches('/') == text.trim_end_matches('/');
    same(&there.theirs) || there.link.as_deref().is_some_and(same)
}

fn plan(schedule: Schedule, task: &str, all: &AllKinds, linked: &[ArtifactView]) -> Planned {
    let mut missing = Vec::new();
    let mut find =
        |what: &str, text: &str, fits: &dyn Fn(&Known, &ArtifactView) -> Option<String>| {
            let there = linked.iter().find(|one| is_called(one, text));
            let link = there.and_then(|one| one.links.iter().find(|link| link.task == task));
            let (Some(there), Some(link)) = (there, link) else {
                missing.push(format!(
                    "Link {what} to this task. The design calls it {text}."
                ));
                return None;
            };
            let why = match all.named(&there.kind) {
                None => Some("Its kind is not here any more.".into()),
                _ if !link.confirmed => Some("You have not confirmed its link yet.".into()),
                Some(known) => known.why_not().or_else(|| fits(known, there)),
            };
            if let Some(why) = why {
                missing.push(format!("“{}”: {why}", there.title));
                return None;
            }
            Some(there)
        };
    let mut flag_way = None;
    let flag = find("the flag", &schedule.flag, &|known, there| {
        if there.gone {
            return Some("It is not there any more.".into());
        }
        match way(known, there, &schedule) {
            Err(why) => Some(why),
            Ok(way) if there.why.is_some() || way.share.now(&there.fields).is_none() => {
                Some("Nobody knows who gets it now. Look at it again.".into())
            }
            Ok(way) => known.impossible(there, &way.set),
        }
    });
    if let Some(there) = flag {
        flag_way = all
            .named(&there.kind)
            .and_then(|known| way(known, there, &schedule).ok());
    }
    let place = schedule.runs_in.as_ref().map(|text| {
        find("the place where it has to run", text, &|known, _| {
            let no = "Its kind cannot tell whether a change runs there.";
            (!known.kind.contains).then(|| no.into())
        })
    });
    let numbers: Vec<_> = (schedule.watch.iter())
        .map(|watch| {
            find("the number", &watch.of, &|known, _| {
                let no = "Its kind cannot say how a number was over a time.";
                (!known.kind.measures).then(|| no.into())
            })
        })
        .collect();
    let title = |there: Option<&ArtifactView>, text: &str| match there {
        Some(there) if !there.title.is_empty() => there.title.clone(),
        _ => text.to_owned(),
    };
    let flag_title = title(flag, &schedule.flag);
    let place_title = place.map(|there| {
        let text = schedule.runs_in.as_deref().unwrap_or_default();
        title(there, text)
    });
    let number_titles: Vec<_> = (numbers.iter().zip(&schedule.watch))
        .map(|(there, watch)| title(*there, &watch.of))
        .collect();
    let share = flag_way
        .as_ref()
        .zip(flag)
        .and_then(|(way, there)| way.share.now(&there.fields));
    let says = says(
        &schedule,
        &flag_title,
        place_title.as_deref(),
        &number_titles,
        share.unwrap_or(0.0),
    );
    let ready = match (flag, flag_way, share) {
        (Some(flag), Some(way), Some(share)) if missing.is_empty() => Some(Ready {
            flag: flag.id.clone(),
            name: plans::flag(&Some(flag.title.clone()))
                .ok()
                .flatten()
                .map(Into::into),
            place: place.flatten().map(|there| there.id.clone()),
            numbers: numbers.iter().flatten().map(|one| one.id.clone()).collect(),
            digest: way.digest,
            share,
        }),
        _ => None,
    };
    Planned {
        shown: RolloutPlan {
            flag: flag_title,
            steps: steps(&schedule, None),
            says,
            missing,
            clean_up: clean_up(&schedule),
            not_enough: schedule.not_enough.clone(),
        },
        schedule,
        ready,
    }
}

/// What the owner agrees to, in Orchard's words. An agent wrote the design, and this says what Orchard
/// understood.
fn says(
    schedule: &Schedule,
    flag: &str,
    place: Option<&str>,
    numbers: &[String],
    share: f64,
) -> String {
    let mut says = vec![format!(
        "Orchard moves “{flag}” by itself: {}.",
        schedule.way()
    )];
    if !schedule.with.is_empty() {
        let with = schedule.with.iter();
        let with: Vec<_> = with
            .map(|(name, value)| format!("{name} is “{value}”"))
            .collect();
        says.push(format!("For them, {}.", with.join(" and ")));
    }
    if share > 0.0 {
        says.push(format!("{} have it already.", percent(share)));
    }
    says.push(match place {
        Some(place) => {
            format!("It begins once this change is merged and “{place}” says that it runs there.")
        }
        None => "It begins once this change is merged and you said that it runs.".into(),
    });
    if numbers.is_empty() {
        says.push("It asks you before each further step.".into());
    } else {
        let watch = numbers.iter().zip(&schedule.watch);
        let watch: Vec<_> = watch
            .map(|(title, watch)| format!("“{title}” {}", watch.says()))
            .collect();
        says.push(format!(
            "It goes up only if this was good for the whole time of a step: {}.",
            watch.join("; ")
        ));
        says.push("If a limit is crossed, it turns the flag off at once and asks you.".into());
    }
    if let Some(why) = &schedule.not_enough {
        says.push(format!("Turning it off is not enough: {why}."));
    }
    says.join(" ")
}

/// `at` is the share of now, and `None` before anybody approved it.
fn steps(schedule: &Schedule, at: Option<f64>) -> Vec<RolloutStep> {
    let now = at.and_then(|at| schedule.steps.iter().rposition(|step| step.share <= at));
    let one = |(place, step): (usize, &rule::Step)| RolloutStep {
        share: percent(step.share),
        lasts: long(step.lasts),
        is: at.map(|_| match now {
            Some(now) if place < now => StepIs::Over,
            Some(now) if place == now => StepIs::Now,
            _ => StepIs::Next,
        }),
    };
    schedule.steps.iter().enumerate().map(one).collect()
}

fn clean_up(schedule: &Schedule) -> String {
    match &schedule.clean_up {
        CleanUp::After(1) => "1 day after everyone has it".into(),
        CleanUp::After(days) => format!("{days} days after everyone has it"),
        CleanUp::Stays(why) => format!("The flag stays: {why}"),
    }
}

/// Why it is where it is.
fn now_says(one: &RolloutView, titles: &[String], said: &Next) -> String {
    let title = |watch: usize| titles.get(watch).map_or("a number", |title| &**title);
    match said {
        Next::Done => "All of its steps are over.".into(),
        Next::Up(to) => format!("Orchard moves it to {}.", percent(*to)),
        Next::Off(None) => "Orchard turns it off.".into(),
        Next::Off(Some(Crossed { watch, value })) => {
            format!("“{}” was {value}, so Orchard turns it off.", title(*watch))
        }
        Next::Stands(why) => match why {
            Why::Moving => "Orchard moves it, and waits until the flag shows that.".into(),
            Why::TriesAt(at) => format!(
                "The last try did not work.{} Orchard tries again at {}.",
                last_said(one),
                moment(*at)
            ),
            Why::FlagUnknown => "Nobody can say who gets the flag now, so it stands still.".into(),
            Why::Hold(Hold::Owner) => "You paused it. A crossed limit still turns it off.".into(),
            Why::Hold(Hold::Project) => {
                "Its project is paused. A crossed limit still turns it off.".into()
            }
            Why::Hold(Hold::NewerDesign) => {
                "There is a newer version of the design, and you have not approved it yet.".into()
            }
            Why::Hold(Hold::TaskIsOver) => "Its task is over.".into(),
            Why::Hold(Hold::KindChanged) => {
                "What Orchard would do at this flag is not what you agreed to any more. Approve the \
                 design again, or move the flag yourself."
                    .into()
            }
            Why::Hold(Hold::LinkEnded) => {
                "The flag, its place or a number is not linked to this task any more.".into()
            }
            Why::NotMerged => "It waits until this change is merged.".into(),
            Why::NotLive(says) => format!("The change does not run there yet. {says}"),
            Why::CannotTellLive(says) => {
                format!("Nobody can tell whether the change runs there. {says}")
            }
            Why::Watching { over, of } => {
                format!("{} of {} are over, and all was good.", long(*over), long(*of))
            }
            Why::NotGood(Crossed { watch, value }) => format!(
                "“{}” was {value}, which is not good. The time of this step begins again.",
                title(*watch)
            ),
            Why::NumberUnknown(watch) => format!(
                "Nobody knows “{}” right now, so it stands still.",
                title(*watch)
            ),
            Why::Gap(watch) => format!(
                "“{}” is unknown for a part of the time, so the time of this step begins after that.",
                title(*watch)
            ),
            Why::TooLittle { watch, has } => format!(
                "The time is over, but only {has} were measured for “{}”. It waits for more.",
                title(*watch)
            ),
            Why::ClockWentBack => {
                "The clock of this computer went back, so the time of this step begins again.".into()
            }
        },
        Next::Asks(ask) => match ask {
            Ask::IsLive => {
                "The change is merged. Say when it runs where people use it.".into()
            }
            Ask::NextStep(to) => format!(
                "The time of this step is over, and no number says how it went. Shall it go to {}?",
                percent(*to)
            ),
            Ask::Again(to) => {
                let crossed = one.moves.iter().find_map(|one| one.crossed);
                let why = crossed.map_or_else(String::new, |Crossed { watch, value }| {
                    format!(" “{}” was {value}.", title(watch))
                });
                format!(
                    "It is off for everyone.{why} Shall it begin again with {}?",
                    percent(*to)
                )
            }
            Ask::MovedByHand(share) => format!(
                "Somebody else moved it to {}. Shall Orchard go on from there?",
                percent(*share)
            ),
            Ask::ChangedByHand => {
                "Somebody changed the flag, and people do not get what the design says any more. \
                 Bring it back there, or leave it."
                    .into()
            }
            Ask::Unsure => format!(
                "Nobody knows whether the last move happened.{} Look at the flag first.",
                last_said(one)
            ),
            Ask::CannotMove => format!("It could not be moved.{}", last_said(one)),
        },
    }
}

fn last_said(one: &RolloutView) -> String {
    let says = one.moves.first().and_then(|one| one.says.as_deref());
    says.map_or_else(String::new, |says| format!(" Its program said: “{says}”"))
}

fn yes_to(said: &Next) -> Option<String> {
    let Next::Asks(ask) = said else { return None };
    Some(match ask {
        Ask::IsLive => "It runs".into(),
        Ask::NextStep(to) => format!("Go to {}", percent(*to)),
        Ask::Again(to) => format!("Begin again with {}", percent(*to)),
        Ask::MovedByHand(share) => format!("Go on from {}", percent(*share)),
        Ask::Unsure => "I looked, go on".into(),
        Ask::CannotMove => "Try again".into(),
        Ask::ChangedByHand => return None,
    })
}

fn state(one: &RolloutView) -> RolloutState {
    if let Some((end, ..)) = &one.ended {
        return match end {
            RolloutEnd::Done => RolloutState::Done,
            RolloutEnd::Replaced => RolloutState::Replaced,
            RolloutEnd::Left => RolloutState::Left,
            RolloutEnd::Over => RolloutState::Over,
        };
    }
    let said = one.stands.as_ref().map(|(said, _)| said);
    match said {
        _ if one.at.off && one.at.share > 0.0 => RolloutState::Off,
        Some(Next::Asks(_)) => RolloutState::Asks,
        _ if one.at.share <= 0.0 => RolloutState::Waits,
        Some(Next::Stands(Why::Watching { .. } | Why::Moving) | Next::Up(_)) => RolloutState::Opens,
        _ => RolloutState::Stands,
    }
}

fn can(one: &RolloutView) -> Vec<RolloutDoes> {
    if one.ended.is_some() {
        return vec![];
    }
    let said = one.stands.as_ref().map(|(said, _)| said);
    let asks = matches!(said, Some(Next::Asks(_)));
    let all = [
        (RolloutDoes::Yes, said.and_then(yes_to).is_some()),
        (RolloutDoes::GoOn, one.paused),
        (RolloutDoes::Pause, !one.paused && !one.at.off && !asks),
        (RolloutDoes::Off, one.may_be_open()),
        (RolloutDoes::Leave, true),
    ];
    let all = all.into_iter().filter(|(_, can)| *can);
    all.map(|(does, _)| does).collect()
}

fn move_says(one: &MoveView, titles: &[String]) -> RolloutMove {
    let becomes = match one.becomes > 0.0 {
        true => percent(one.becomes),
        false => "off".into(),
    };
    let crossed = one.crossed.map(|Crossed { watch, value }| {
        let title = titles.get(watch).map_or("A number", |title| title);
        format!("{title} was {value}")
    });
    let ended = match one.ended {
        _ if one.seen_at.is_some() => None,
        Ended::Running | Ended::Did => None,
        Ended::Refused => Some("It did not happen."),
        Ended::Unsure => Some("Nobody knows whether it happened."),
    };
    let ended = ended.map(|ended| match &one.says {
        Some(says) => format!("{ended} Its program said: “{says}”"),
        None => ended.into(),
    });
    RolloutMove {
        action_id: one.action.clone(),
        says: format!("{} → {becomes}", percent(one.was)),
        at: moment(one.at),
        seen: one.seen_at.is_some(),
        why: match (crossed, ended) {
            (Some(crossed), Some(ended)) => Some(format!("{crossed}. {ended}")),
            (crossed, ended) => crossed.or(ended),
        },
    }
}

fn number(watch: &rule::Watch, id: &str, title: &str, last: Option<Measured>) -> RolloutNumber {
    RolloutNumber {
        artifact_id: id.into(),
        title: title.into(),
        limits: watch.says(),
        is: match last {
            None => NumberIs::Unknown,
            Some(last) if watch.crosses(&last) => NumberIs::Crossed,
            Some(last) if watch.goes(&last) => NumberIs::Good,
            Some(_) => NumberIs::Between,
        },
        value: last.map(|last| {
            let value = watch.worst(&last);
            format!("{value} at worst, {} measured", last.samples)
        }),
    }
}

pub(super) fn shown(one: &RolloutView, titles: &BTreeMap<String, String>) -> Rollout {
    let title = |id: &String| titles.get(id).unwrap_or(id).clone();
    let numbers: Vec<_> = one.numbers.iter().map(title).collect();
    let said = one.stands.as_ref().filter(|_| one.ended.is_none());
    let state = state(one);
    let now = match (&said, state) {
        (Some((said, _)), _) => now_says(one, &numbers, said),
        (None, RolloutState::Done) => "Everyone in its last step has it, and all was good.".into(),
        (None, RolloutState::Left) => "You move this flag yourself now.".into(),
        (None, RolloutState::Replaced) => "You approved another design.".into(),
        (None, RolloutState::Over) => "Orchard does not move it any more.".into(),
        (None, _) => "Orchard has not looked at it yet.".into(),
    };
    let measured = one.measured.iter().copied().chain(std::iter::repeat(None));
    let watched = one.schedule.watch.iter().zip(&one.numbers).zip(&numbers);
    let watched = watched.zip(measured);
    Rollout {
        id: one.id.clone(),
        artifact_id: one.flag.clone(),
        flag: one.flag_title.clone(),
        state,
        share: percent(one.at.share),
        steps: steps(&one.schedule, Some(one.at.share)),
        now,
        numbers: watched
            .map(|(((watch, id), title), last)| number(watch, id, title, last))
            .collect(),
        moves: one
            .moves
            .iter()
            .map(|one| move_says(one, &numbers))
            .collect(),
        clean_up: clean_up(&one.schedule),
        says: one.says.clone(),
        by: one.by.clone(),
        at: moment(one.set_at),
        paused: one.paused,
        can: can(one),
        since: said.map(|(_, since)| moment(*since)),
        asks: said.and_then(|(said, _)| {
            Some(RolloutAsks {
                id: store::asks(said)?,
                yes: yes_to(said),
            })
        }),
        not_enough: one.schedule.not_enough.clone(),
    }
}

/// What the owner reads in the Inbox, if this needs them.
pub(super) fn asks_owner(one: &RolloutView, titles: &BTreeMap<String, String>) -> Option<String> {
    let (said, _) = one.stands.as_ref()?;
    let numbers = one.numbers.iter();
    let numbers: Vec<_> = numbers
        .map(|id| titles.get(id).unwrap_or(id).clone())
        .collect();
    let is_stuck = matches!(
        said,
        Next::Stands(Why::Hold(Hold::KindChanged | Hold::LinkEnded))
    );
    (matches!(said, Next::Asks(_)) || is_stuck && one.at.share > 0.0)
        .then(|| now_says(one, &numbers, said))
}

impl Orchard {
    /// The time that counts for a rollout. A demo and a test can turn it forward by the milliseconds in
    /// this file, because nobody waits for days there. Without stand-ins there is no such file.
    fn clock(&self) -> i64 {
        let turned = self.options.stand_in.as_ref();
        let turned = turned.and_then(|place| fs::read_to_string(place.join("clock")).ok());
        now()
            + turned
                .and_then(|text| text.trim().parse().ok())
                .unwrap_or(0)
    }

    pub(super) async fn titles_of_artifacts(&self) -> Reply<BTreeMap<String, String>> {
        let all = self.store.artifacts(SPACE).await?.into_iter();
        Ok(all.map(|one| (one.id, one.title)).collect())
    }

    /// Looks at each flag that is due, side by side, so that a slow source of one holds up no other.
    pub(super) async fn move_flags(&self) -> Reply<()> {
        let all = self.store.rollouts(SPACE).await?;
        if all.is_empty() {
            return Ok(());
        }
        let (kinds, now) = (self.all_kinds().await?, self.clock());
        for one in all {
            let every = match one.may_be_open() || one.at.off {
                true => EVERY,
                false => self.every_of(&kinds, &one.flag).await?.max(EVERY),
            };
            // One in the future is from before the clock was set back.
            let is_due = one.at.asked_at + every <= now || one.at.asked_at > now;
            let is_new = one.stands.is_none();
            if (is_due || is_new) && lock(&self.moving).insert(one.id.clone()) {
                self.spawn(|orchard| async move {
                    orchard.move_and_say(&one.id).await;
                    lock(&orchard.moving).remove(&one.id);
                });
            }
        }
        Ok(())
    }

    async fn every_of(&self, all: &AllKinds, artifact: &str) -> Reply<i64> {
        let there = self.store.artifact(SPACE, artifact).await?;
        let known = there.and_then(|there| all.named(&there.artifact.kind).cloned());
        let every = known.map(|known| known.kind.every.as_millis());
        Ok(every
            .and_then(|every| i64::try_from(every).ok())
            .unwrap_or(0))
    }

    /// Something about the flags of this task is different now, such as after a tap.
    pub(super) async fn flags_soon(&self, task: &str) -> Reply<()> {
        for one in self.store.rollouts_of(SPACE, task).await? {
            self.spawn(|orchard| async move { orchard.move_and_say(&one.id).await });
        }
        Ok(())
    }

    async fn move_and_say(&self, id: &str) {
        if let Err(refusal) = self.move_flag(id).await {
            eprintln!("A flag could not be moved: {}", refusal.message);
        }
        if let Err(error) = self.store.report_flags(SPACE, id).await {
            eprintln!("How far a flag is on was not kept: {error}");
        }
        self.changed();
        self.maybe_free.notify_one();
    }

    async fn move_flag(&self, id: &str) -> Reply<()> {
        // Nobody else waits for this one, so whoever has it can wait for the turn of an artifact.
        let _own = self.artifacts.turn(&format!("rollout {id}")).await;
        let (mut place, mut may_be_open) = (AtPlace::NotYet, false);
        for _ in 0..IN_ONE_GO {
            if self.is_closing() {
                return Ok(());
            }
            let one = self.store.rollout(SPACE, id).await?;
            let Some(one) = one.filter(|one| one.ended.is_none()) else {
                return Ok(());
            };
            let (all, now) = (self.all_kinds().await?, self.clock());
            // As long as nobody has it, a number says nothing about it.
            let mut measured = None;
            if may_be_open || one.may_be_open() {
                let from = one.at.read_to.min(now);
                let mut found = Vec::with_capacity(one.numbers.len());
                for number in &one.numbers {
                    found.push(self.measure(&all, number, from, now).await);
                }
                measured = Some(found);
            }
            fault::point("read for a flag");
            let turn = self.artifacts.turn(&one.flag).await;
            let look = match self.look_with(&turn, &all, &one.flag).await {
                Ok(look) => Some(look),
                Err(refusal) => {
                    eprintln!("Nobody could look at a flag: {}", refusal.message);
                    None
                }
            };
            let there = self.store.artifact(SPACE, &one.flag).await?;
            let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
            let known = all.named(&there.kind);
            let way = known.and_then(|known| way(known, &there, &one.schedule).ok());
            let of_kind = known.map_or_else(OfKind::default, |known| known.of_kind(&there));
            let action_of = |name: &str| known.and_then(|known| known.action_at(&there, name));
            let said = |name: &str, given: &Values, version: &str| {
                let action = action_of(name).ok_or("Its kind cannot do this any more.")?;
                let input = action.sent(given, version)?;
                let words = words(&action, &input, there.acts_as.clone());
                Ok((input, words))
            };
            let operation = operation();
            let looked = Looked {
                rollout: id,
                turn: one.turn,
                flag: look,
                place,
                measured: measured.as_deref(),
                way: way.as_ref().map(|way| store::Way {
                    share: &way.share,
                    with: &way.with,
                    shows: &way.shows,
                }),
                kind: &of_kind,
                digest: way.as_ref().map_or("", |way| &way.digest),
                operation: &operation,
                words: &said,
            };
            let moved = self.store.move_on(SPACE, looked, now).await?;
            let (id, action, version, input) = match moved {
                FlagMove::Stands => return Ok(()),
                FlagMove::Stale | FlagMove::LookAgain => continue,
                FlagMove::LookAtNumbers => {
                    may_be_open = true;
                    continue;
                }
                FlagMove::LookAtPlace => {
                    drop(turn);
                    let Some(at) = &one.place else { return Ok(()) };
                    let turn = self.artifacts.turn(at).await;
                    place = match self.look_with(&turn, &all, at).await {
                        Ok(look) => AtPlace::Looked(look),
                        Err(refusal) => {
                            eprintln!("Nobody could look at a place: {}", refusal.message);
                            AtPlace::Failed
                        }
                    };
                    continue;
                }
                FlagMove::Now {
                    id,
                    action,
                    version,
                    input,
                } => (id, action, version, input),
            };
            fault::point("a flag moves");
            let (Some(known), Some(action)) = (known, action_of(&action)) else {
                return Ok(());
            };
            let asked = Asked {
                id: Some(id),
                last: Last::Rollout,
                account: account_of(&there),
                theirs: there.theirs.clone(),
                version,
                runs: action.runs,
                did_it: action.did_it,
                only_asks: false,
                input,
                settings: of_kind.settings.clone(),
                operation: operation.clone(),
            };
            self.carry_out(known, asked, &one.flag, turn).await;
            may_be_open = true;
        }
        Ok(())
    }

    /// How a number was in this time. `None` if nobody can say it, whatever the reason.
    async fn measure(&self, all: &AllKinds, id: &str, from: i64, until: i64) -> Option<Measured> {
        let turn = self.artifacts.turn(id).await;
        let looked = self
            .look_measuring(&turn, all, id, Some((from, until)))
            .await;
        match looked {
            Ok((_, measured)) => measured,
            Err(refusal) => {
                eprintln!("Nobody could look at a number: {}", refusal.message);
                None
            }
        }
    }

    async fn planned(&self, task: &str, schedules: Vec<Schedule>) -> Reply<Vec<Planned>> {
        if schedules.is_empty() {
            return Ok(vec![]);
        }
        let mut linked = self.store.artifacts(SPACE).await?;
        linked.retain(|one| one.links.iter().any(|link| link.task == task));
        let all = self.all_kinds().await?;
        let plans = schedules.into_iter();
        Ok(plans.map(|one| plan(one, task, &all, &linked)).collect())
    }

    /// The part of a task about its flags.
    pub(super) async fn with_rollouts(&self, mut task: Task) -> Reply<Task> {
        let id = task.summary.id.clone();
        let all = self.store.rollouts_of(SPACE, &id).await?;
        let (design, approved) = (&task.design.latest, &task.design.publication);
        let approved = approved
            .as_ref()
            .filter(|one| one.revision == design.number);
        let mut given = all.iter().filter(|one| {
            let counts = matches!(one.ended, None | Some((RolloutEnd::Done, ..)));
            counts && approved.is_some_and(|approved| approved.number == one.publication)
        });
        if given.next().is_none() {
            task.rollout_plans = match rule::named(&design.text) {
                Ok(all) if all.is_empty() => None,
                Ok(all) => Some(RolloutPlans {
                    plans: (self.planned(&id, all).await?.into_iter())
                        .map(|one| one.shown)
                        .collect(),
                    wrong: None,
                }),
                Err(why) => Some(RolloutPlans {
                    plans: vec![],
                    wrong: Some(why),
                }),
            };
        }
        if !all.is_empty() {
            let titles = self.titles_of_artifacts().await?;
            task.rollouts = all.iter().map(|one| shown(one, &titles)).collect();
        }
        Ok(task)
    }

    /// The rights that this tap gives. The owner read a sentence for each, and it has to be the one of now.
    pub(super) async fn rights<'a>(
        &self,
        tap: Tap<'_>,
        task: &str,
        revision: i64,
        read: &'a [String],
    ) -> Reply<Rights<'a>> {
        if read.is_empty() || self.store.was_made(tap).await? {
            return Ok(Rights::ReadBefore(read));
        }
        let design = self.store.revision(SPACE, task, revision).await?;
        let design = design.ok_or_else(|| nothing_here("revision"))?;
        let schedules = rule::named(&design);
        let schedules = schedules.map_err(|why| Refusal::new(Problem::Invalid, why))?;
        let mut all = Vec::new();
        for one in self.planned(task, schedules).await? {
            let ready = one.ready.ok_or_else(|| {
                let why = one.shown.missing.join(" ");
                Refusal::new(Problem::Blocked, why)
            })?;
            all.push((one.schedule, ready, one.shown.says));
        }
        if !read.iter().eq(all.iter().map(|(.., says)| says)) {
            return Err(outdated("What Orchard would do with a flag has changed."));
        }
        Ok(Rights::New(all, self.clock()))
    }

    /// The yes for a design that is approved already, such as when the flag was made later.
    pub(super) async fn let_move_by_owner(
        &self,
        owner: &str,
        task: &str,
        new: LetMove,
    ) -> Reply<Task> {
        let tap = tap(owner, &new.request_id);
        if new.rollouts.is_empty() {
            return Err(Refusal::new(
                Problem::Invalid,
                "This says nothing about a flag.",
            ));
        }
        let _turn = self.owner_turn.lock().await;
        let rights = self.rights(tap, task, new.revision, &new.rollouts).await?;
        let shown = (new.publication, new.revision);
        did(self
            .store
            .let_move(tap, task, shown, &rights.given())
            .await?)?;
        self.changed();
        self.flags_soon(task).await?;
        self.full_task(task).await
    }

    pub(super) async fn move_by_owner(
        &self,
        owner: &str,
        rollout: &str,
        new: MoveRollout,
    ) -> Reply<Task> {
        let tap = tap(owner, &new.request_id);
        let known = self.store.rollout(SPACE, rollout).await?;
        let known = known.ok_or_else(|| nothing_here("flag"))?;
        self.project_view(&known.project).await?;
        let wants = match (new.does, &new.asks) {
            (RolloutDoes::Pause, None) => RolloutTap::Pause,
            (RolloutDoes::GoOn, None) => RolloutTap::GoOn,
            (RolloutDoes::Off, None) => RolloutTap::Off,
            (RolloutDoes::Leave, None) => RolloutTap::Leave,
            (RolloutDoes::Yes, Some(asks)) => RolloutTap::Yes(asks),
            _ => {
                let why = "Only a yes says what it is an answer to.";
                return Err(Refusal::new(Problem::Invalid, why));
            }
        };
        let did = did(self
            .store
            .tap_rollout(tap, rollout, wants, self.clock())
            .await?)?;
        if matches!(did, Did::Now(())) {
            self.changed();
            fault::point("a flag was tapped");
            match wants {
                // Off is what somebody waits for at the page, so it answers once that was tried.
                RolloutTap::Off => self.move_and_say(rollout).await,
                _ => self.flags_soon(&known.task).await?,
            }
        }
        self.full_task(&known.task).await
    }
}

pub(super) enum Rights<'a> {
    New(Vec<(Schedule, Ready, String)>, i64),
    /// For the same tap once more. Only what the owner read says whether it is the same.
    ReadBefore(&'a [String]),
}

impl Rights<'_> {
    pub fn given(&self) -> Vec<MayMove<'_>> {
        let (all, now) = match self {
            Self::New(all, now) => (all.iter(), *now),
            Self::ReadBefore(read) => {
                let one = |says| MayMove {
                    schedule: "",
                    flag: "",
                    name: None,
                    place: None,
                    numbers: &[],
                    says,
                    digest: "",
                    share: 0.0,
                    now: 0,
                };
                return read.iter().map(|says| one(says)).collect();
            }
        };
        all.map(|(schedule, ready, says)| MayMove {
            schedule: &schedule.text,
            flag: &ready.flag,
            name: ready.name.as_deref(),
            place: ready.place.as_deref(),
            numbers: &ready.numbers,
            says,
            digest: &ready.digest,
            share: ready.share,
            now,
        })
        .collect()
    }
}

/// The actions that a rollout asks about itself, so the Inbox has one question and not two.
pub(super) fn own_actions(all: &[RolloutView]) -> BTreeSet<&str> {
    let moves = all.iter().filter(|one| one.ended.is_none());
    let moves = moves.flat_map(|one| &one.moves);
    moves.map(|one| &*one.action).collect()
}
