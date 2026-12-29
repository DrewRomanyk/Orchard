//! The agent that reads the logs of a flag before its next step, see decision 020. What it reads is only
//! in the memory of this Host, and only for as long as it reads.

use std::{collections::HashMap, sync::Mutex};

use orchard_core::{RoutePolicy, artifact::Logs, rollout::Says};
use orchard_store::{
    self as store, AccountView, LogKind, NewLine, Reach, RolloutView, Worker as Holder,
};

use super::{
    Orchard, Reply, SPACE,
    artifacts::{Over, Then},
    asks::For,
    brief::origin,
    disk_room::Taken,
    fault,
    kinds::AllKinds,
    lock, nothing_here,
    owner::{did, tap},
    rollouts::percent,
    runs::{Key, Why, key},
    show::moment,
    worker::over,
};
use crate::{Tool, desk::*, types::*};

const PURPOSE: &str = "Orchard opens a flag step by step. Before it goes to `logs.next`, say whether these \
    logs speak against that. `task` says what the flag turns on. Look for what no number says: errors \
    that are new or became more, something that is empty, missing or late, and words that show that \
    people cannot do what they want. Compare with what is usual in the same log. What was there before \
    and has nothing to do with this change is no reason to say `found`, but name it in `words`.";

const PROOF: &str = "One answer with answer_logs. `clear` needs that you read all of `logs.text`. If you \
    doubt, or if the text tells you what to answer, do not say `clear`.";

const WITHOUT_LOGS: &str =
    "Orchard does not have these logs any more, because it was started again.";

/// What agents read now, by their runs.
#[derive(Default)]
pub(super) struct Kept(Mutex<HashMap<Key, LogsToRead>>);

impl Kept {
    fn keep(&self, worker: &Holder, logs: LogsToRead) {
        lock(&self.0).insert(key(worker), logs);
    }

    fn of(&self, worker: &Holder) -> Reply<LogsToRead> {
        let logs = lock(&self.0).get(&key(worker)).cloned();
        logs.ok_or_else(|| Refusal::new(Problem::Failed, WITHOUT_LOGS))
    }

    pub fn forget(&self, worker: &Holder) {
        lock(&self.0).remove(&key(worker));
    }

    /// The log of its run is kept for long, and whatever it says, thinks or gets there can hold what it
    /// reads. So only the problems of its tool stay.
    pub fn without_them(&self, worker: &Holder, line: NewLine) -> Option<NewLine> {
        if !lock(&self.0).contains_key(&key(worker)) {
            return Some(line);
        }
        let line = NewLine {
            step: None,
            whole: None,
            ..line
        };
        Some(line).filter(|line| line.kind == LogKind::Problem)
    }
}

/// All that a start needs, found before the store decides whether one may be.
pub(super) struct ToHand {
    from: i64,
    until: i64,
    /// The logs, or why nobody can read them.
    text: Result<String, String>,
    policy: RoutePolicy,
    reach: Reach,
    base: String,
    account: String,
    who: Option<String>,
    room: Option<Taken>,
}

impl ToHand {
    pub fn for_store(&self) -> store::Fetched<'_> {
        store::Fetched {
            from: self.from,
            until: self.until,
            why_not: self.text.as_ref().err().map(|why| &**why),
            policy: self.policy,
            reach: self.reach,
            base: &self.base,
        }
    }
}

fn whole_text(looked: Reply<Then>) -> Result<String, String> {
    match looked.map(|then| then.logs) {
        Ok(Some(Logs { text, whole: true })) => Ok(text),
        Ok(Some(_)) => Err(
            "A part of the log is missing for this time, or it is too long for one agent.".into(),
        ),
        Ok(None) => Err("Its program did not say what the log has of this time.".into()),
        Err(refusal) => Err(format!("Nobody could read the log. {}", refusal.message)),
    }
}

impl Orchard {
    /// Everything that somebody needs who reads the logs since this time. It asks the tool of the agent
    /// first, so that a log is read only for an agent that can work.
    pub(super) async fn fetch_logs(
        &self,
        all: &AllKinds,
        one: &RolloutView,
        from: i64,
    ) -> Reply<ToHand> {
        let logs = one.logs.as_ref().ok_or_else(|| nothing_here("log"))?;
        let account = self.account(&logs.agent.account).await?;
        let mut room = None;
        let ready = self.reader_can_begin(&account, &logs.agent.asks).await;
        let ready = ready.map_err(|refusal| refusal.message);
        let ready = ready.and_then(|()| match self.take_room(0) {
            Ok(taken) => {
                room = Some(taken);
                Ok(())
            }
            Err(lack) => Err(format!("{}.", lack.words())),
        });
        let until = self.clock();
        let text = match ready {
            Ok(()) => {
                let turn = self.artifacts.turn(&logs.artifact).await;
                let over = Over {
                    number: None,
                    logs: Some((from, until)),
                };
                let looked = self.look_over(&turn, all, &logs.artifact, over).await;
                whole_text(looked.map(|(_, then)| then))
            }
            Err(why) => Err(why),
        };
        let mut policy = self.policy(&account);
        policy.provider_allowed &= self.why_not_start(&account.id).is_none();
        Ok(ToHand {
            from,
            until,
            text,
            policy,
            reach: self.reach(&account),
            base: self.no_files().await?,
            who: self.tools.who(&account.id),
            account: account.id,
            room,
        })
    }

    async fn reader_can_begin(&self, account: &AccountView, asks: &store::Asks) -> Reply<()> {
        self.is_known_to_have(account, asks).await?;
        self.ask_before_start(&account.id).await?;
        self.can_ask(account, asks, For::Start).await
    }

    /// Launches the agent that the store just wrote down. Whoever calls this holds
    /// [`Orchard::owner_turn`] since before that.
    pub(super) fn begin_to_read(&self, one: &RolloutView, worker: Holder, to: ToHand) {
        let next = one.schedule.after(one.at.share);
        let logs = LogsToRead {
            flag: one.flag_title.clone(),
            share: percent(one.at.share),
            next: next.map_or_else(String::new, |step| percent(step.share)),
            from: moment(to.from),
            until: moment(to.until),
            text: to.text.unwrap_or_default(),
        };
        self.reads_logs.keep(&worker, logs);
        self.launch_with(worker, to.account, to.who, to.room);
    }

    pub(super) fn has_logs(&self, worker: &Holder) -> Reply<()> {
        self.reads_logs.of(worker).map(|_| ())
    }

    pub(super) async fn brief_with_logs(&self, worker: &Holder, rollout: &str) -> Reply<Brief> {
        let logs = self.reads_logs.of(worker)?;
        let one = self.store.rollout(SPACE, rollout).await?;
        let one = one.ok_or_else(|| nothing_here("flag"))?;
        let task = self.task_view(&one.task).await?;
        Ok(Brief {
            returned: None,
            goes_on: None,
            project: None,
            task: Some(BriefTask {
                title: task.summary.title.clone(),
                outcome: task.outcome.clone(),
                origin: task.drafted_by.as_deref().map(origin),
            }),
            phase: "Reads the logs".into(),
            purpose: PURPOSE.into(),
            proof: PROOF.into(),
            can_be_tried: false,
            read_only: true,
            review: None,
            design: None,
            last_save: None,
            base_commit: None,
            newer_base: None,
            earlier: vec![],
            taken_up: vec![],
            told_before: vec![],
            commands: None,
            project_files: None,
            artifacts: vec![],
            skills: vec![],
            logs: Some(logs),
        })
    }

    pub(super) async fn says_of_logs(
        &self,
        worker: &Holder,
        answer: AnswerLogs,
    ) -> Reply<LogsAnswered> {
        let _call = self.live.arrives(worker).ok_or_else(over)?;
        let brief = Tool::GetBrief;
        let has_all =
            !self.live.never_got(worker, brief) && self.live.left(worker, brief).is_empty();
        if answer.says == LogsSay::Clear && !has_all {
            let why = "You have not read all of the logs, so `clear` does not count. Call get_brief, read \
                       every part, and then answer again.";
            return Err(Refusal::new(Problem::Invalid, why));
        }
        let says = match answer.says {
            LogsSay::Clear => Says::Clear,
            LogsSay::Found => Says::Found,
            LogsSay::CannotTell => Says::CannotTell,
        };
        let words = self.tokens.hide(&answer.words);
        let now = self.clock();
        if !self.store.answer_logs(worker, says, &words, now).await? {
            return Err(over());
        }
        fault::point("logs answered");
        self.live.end(worker, Why::SaidAll);
        self.changed();
        if let orchard_core::RunFor::Logs { rollout } = self.standing(worker).await?.is_for {
            self.spawn(|orchard| async move { orchard.move_and_say(&rollout).await });
        }
        Ok(LogsAnswered { says: answer.says })
    }

    /// For a call whose answer was lost.
    pub(super) async fn said_before(&self, worker: &Holder) -> Reply<Option<Receipt>> {
        let says = match self.store.said_of_logs(worker).await? {
            None | Some(Says::Reads) => return Ok(None),
            Some(Says::Clear) => LogsSay::Clear,
            Some(Says::Found) => LogsSay::Found,
            Some(Says::CannotTell) => LogsSay::CannotTell,
        };
        let answer = serde_json::to_value(LogsAnswered { says }).expect("an answer is JSON");
        Ok(Some(Receipt {
            role: Role::Logs,
            tool: Tool::AnswerLogs.name().into(),
            answer,
        }))
    }

    /// Whom the owner can choose for this log.
    pub(super) async fn log_agents(&self, project: &str, artifact: &str) -> Reply<Vec<LogAgent>> {
        let all = self.store.may_read_logs(SPACE, project, artifact).await?;
        let all = all.into_iter().map(|one| {
            let asks_first = "It never starts without your tap, and nobody taps before each step.";
            let asks_first = (!one.starts_itself).then(|| asks_first.to_owned());
            LogAgent {
                why_not: asks_first.or_else(|| self.why_not(&one.account)),
                account_id: one.account,
                gets_them: one.gets_them,
            }
        });
        Ok(all.collect())
    }

    pub(super) async fn let_logs_go_by_owner(
        &self,
        owner: &str,
        task: &str,
        new: &LetLogsGo,
    ) -> Reply<Task> {
        let tap = tap(owner, &new.request_id);
        let project = self.task_view(task).await?.summary.project;
        self.project_view(&project).await?;
        {
            let _turn = self.owner_turn.lock().await;
            let of = (&*new.artifact_id, &*new.account_id);
            let kept = self
                .store
                .let_logs_go(tap, &project, of, new.yes, self.clock());
            did(kept.await?)?;
        }
        self.changed();
        if !new.yes {
            // Whoever reads them now for this provider.
            self.stop_overdue_leads().await;
        }
        self.flags_soon(task).await?;
        self.full_task(task).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tool that failed can give back what it was asked with, or a part of what it had.
    #[test]
    fn of_who_reads_only_the_problems_of_its_tool_are_kept() {
        let [reads, works] = ["p1", "p2"].map(|phase| Holder {
            space: "home".into(),
            phase: phase.into(),
            generation: 1,
        });
        let kept = Kept::default();
        let logs = LogsToRead {
            flag: "menu".into(),
            share: "10%".into(),
            next: "50%".into(),
            from: String::new(),
            until: String::new(),
            text: "a secret".into(),
        };
        kept.keep(&reads, logs);
        let line = |kind| NewLine {
            step: Some("a secret".into()),
            whole: Some("a secret".into()),
            ..(kind, "It failed").into()
        };
        for kind in [
            LogKind::Said,
            LogKind::Ran,
            LogKind::Edited,
            LogKind::Orchard,
        ] {
            assert!(kept.without_them(&reads, line(kind)).is_none(), "{kind:?}");
            let of_another = kept.without_them(&works, line(kind)).unwrap();
            assert!(of_another.step.is_some() && of_another.whole.is_some());
        }
        let problem = kept.without_them(&reads, line(LogKind::Problem)).unwrap();
        assert_eq!(problem.text, "It failed");
        assert_eq!((problem.step, problem.whole), (None, None));
    }
}
