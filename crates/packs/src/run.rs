use std::{ffi::OsString, path::Path, sync::atomic::AtomicBool, time::Duration};

use serde::Deserialize;

use crate::{
    Extension, Request, check_line, ensure, not_null, object,
    program::{Call, Log, Problem, Why, inert},
};

/// The one kind whose reports mean something to Orchard.
pub const CHECK_CHANGED: &str = "check_changed";
const RESULTS: [&str; 6] = ["queued", "running", "pass", "fail", "cancelled", "skipped"];

const LONGEST_CHECK_OUTPUT: usize = 16_000;

/// Everything about one run that the extension does not choose.
#[derive(Clone, Copy, Debug)]
pub struct Job<'a> {
    /// The working directory.
    pub folder: &'a Path,
    /// Put before the extension's own command, to run all of it inside something such as a
    /// sandbox. Program and arguments. Empty to run the extension directly.
    pub wrapper: &'a [OsString],
    pub request: &'a Request,
    /// The whole environment. Nothing is inherited from this process. It needs a `PATH`, whose
    /// relative entries are left out.
    pub env: &'a [(String, String)],
    /// Set it to end the run early, for example when the Host shuts down.
    pub stop: &'a AtomicBool,
}

impl Job<'_> {
    /// How long [`Extension::run`] waits for a program that was asked to end. A wrapper may first
    /// have to end what the program left running. See [`Extension::run_with_patience`].
    pub const PATIENCE: Duration = Duration::from_secs(25);
}

/// One thing the extension saw, about an item and a revision the Host asked for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub about: String,
    pub kind: String,
    /// A result Orchard knows for a check. For any other kind this is untrusted text.
    pub value: String,
    /// The end of what a check printed. Untrusted text, and never a reason to change `value`.
    pub output: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Observation {
    /// Final reports. For checks there is exactly one for every item.
    pub reports: Vec<Report>,
    /// The end of what it wrote to standard error. Untrusted text.
    pub log: String,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Line {
    #[serde(deserialize_with = "not_null")]
    about: Option<String>,
    #[serde(deserialize_with = "not_null")]
    kind: Option<String>,
    #[serde(deserialize_with = "not_null")]
    value: Option<String>,
    #[serde(deserialize_with = "not_null")]
    output: Option<String>,
    #[serde(deserialize_with = "not_null")]
    done: Option<bool>,
}

impl Extension {
    /// Run once and wait. `progress` hears about checks that are queued or running. Final
    /// results are returned only after the run ended well, so a crash after "pass" is no pass.
    pub fn run(
        &self,
        job: &Job<'_>,
        progress: &mut dyn FnMut(&Report),
    ) -> Result<Observation, Problem> {
        self.run_with_patience(job, Job::PATIENCE, progress)
    }

    /// The same for a wrapper that needs another time to end. After `patience` the whole group is
    /// killed, and then nobody ends what only the wrapper knew.
    pub fn run_with_patience(
        &self,
        job: &Job<'_>,
        patience: Duration,
        progress: &mut dyn FnMut(&Report),
    ) -> Result<Observation, Problem> {
        let mut log = Log::default();
        let outcome = self.watch(job, patience, progress, &mut log);
        let log = log.into_text();
        match outcome {
            Ok(reports) => Ok(Observation { reports, log }),
            Err(why) => Err(Problem { why, log }),
        }
    }

    fn watch(
        &self,
        job: &Job<'_>,
        patience: Duration,
        progress: &mut dyn FnMut(&Report),
        log: &mut Log,
    ) -> Result<Vec<Report>, Why> {
        let input = job.request.to_json().map_err(Why::NotStarted)?;
        let own = self.program();
        let own = own.map_err(|invalid| Why::NotStarted(invalid.to_string()))?;
        let mut reports = Reports::new(self, job.request, progress);
        Call {
            program: [job.wrapper, &own].concat(),
            wrapped: !job.wrapper.is_empty(),
            folder: job.folder,
            input,
            env: job.env,
            stop: job.stop,
            limit: self.time_limit,
            patience,
        }
        .run(log, &mut |line| reports.line(line))?;
        reports.finish()
    }
}

struct Reports<'a> {
    extension: &'a Extension,
    request: &'a Request,
    progress: &'a mut dyn FnMut(&Report),
    ready: Vec<Report>,
    done: bool,
}

impl<'a> Reports<'a> {
    fn new(
        extension: &'a Extension,
        request: &'a Request,
        progress: &'a mut dyn FnMut(&Report),
    ) -> Self {
        Self {
            extension,
            request,
            progress,
            ready: Vec::new(),
            done: false,
        }
    }

    fn line(&mut self, line: &str) -> Result<(), String> {
        ensure(!self.done, || "it wrote a line after done".into())?;
        match object(line)? {
            Line {
                about: None,
                kind: None,
                value: None,
                output: None,
                done: Some(true),
            } => {
                self.done = true;
                Ok(())
            }
            Line {
                about: Some(about),
                kind: Some(kind),
                value: Some(value),
                output,
                done: None,
            } => self.report(Report {
                about,
                kind,
                value,
                output: output.as_deref().map(inert),
            }),
            _ => Err("a line needs about, kind and value, or only done".into()),
        }
    }

    fn report(&mut self, new: Report) -> Result<(), String> {
        let Report {
            about,
            kind,
            value,
            output,
        } = &new;
        ensure(self.extension.reports.contains(kind), || {
            format!("it did not declare the kind {kind:?}")
        })?;
        ensure(self.request.items.iter().any(|i| i.name == *about), || {
            format!("nobody asked about {about:?}")
        })?;
        ensure(!self.has(about, kind), || {
            format!("it already reported {kind} for {about:?}")
        })?;
        if kind != CHECK_CHANGED {
            check_line("value", value, 500)?;
            ensure(output.is_none(), || "only a check has output".into())?;
            self.ready.push(new);
            return Ok(());
        }
        ensure(RESULTS.contains(&&**value), || {
            format!("{value:?} is not the result of a check")
        })?;
        let length = output.as_ref().map_or(0, |text| text.chars().count());
        ensure(length <= LONGEST_CHECK_OUTPUT, || {
            format!("output is longer than {LONGEST_CHECK_OUTPUT} characters")
        })?;
        if ["queued", "running"].contains(&value.as_str()) {
            (self.progress)(&new);
        } else {
            self.ready.push(new);
        }
        Ok(())
    }

    fn has(&self, about: &str, kind: &str) -> bool {
        self.ready
            .iter()
            .any(|r| r.about == about && r.kind == kind)
    }

    fn finish(self) -> Result<Vec<Report>, Why> {
        ensure(self.done, || "it never said it was done".into())
            .and_then(|()| self.every_check_ended())
            .map_err(Why::Unfinished)?;
        Ok(self.ready)
    }

    fn every_check_ended(&self) -> Result<(), String> {
        if !self.extension.reports.iter().any(|k| k == CHECK_CHANGED) {
            return Ok(());
        }
        let mut items = self.request.items.iter();
        match items.find(|item| !self.has(&item.name, CHECK_CHANGED)) {
            Some(item) => Err(format!("{:?} has no result", item.name)),
            None => Ok(()),
        }
    }
}
