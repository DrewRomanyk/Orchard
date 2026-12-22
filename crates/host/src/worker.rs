use axum::{
    Extension, Json,
    extract::{Path, State},
    http::Method,
};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::{
    desk::{Receipt, Reply, Role, Worker, WorkerDesk},
    guard::Sent,
    schema,
    server::{Access, App, Route},
    tools::Tool,
    types::{Problem, Refusal, RequestId},
};

pub(crate) fn routes<D: WorkerDesk>() -> Vec<Route<D>> {
    vec![
        Route::new(Access::Worker, Method::GET, "/worker/tools", list),
        Route::new(Access::Worker, Method::POST, "/worker/tools/{tool}", call),
    ]
}

async fn list(Extension(worker): Extension<Worker>) -> Json<Value> {
    let own = Tool::ALL.into_iter().filter(|t| t.is_for(worker.role));
    Json(json!({ "tools": own.map(|tool| tool.listed(worker.role)).collect::<Vec<_>>() }))
}

/// What the model reads, and whether its run is over.
#[derive(Debug, Serialize)]
pub(crate) struct Said {
    text: String,
    ended: bool,
}

async fn call<D: WorkerDesk>(
    State(app): State<App<D>>,
    Extension(worker): Extension<Worker>,
    Path(name): Path<String>,
    Extension(call): Extension<RequestId>,
    Sent(arguments): Sent<Value>,
) -> Reply<Json<Said>> {
    app.desk.reach(&worker).await?;
    let Some(tool) = Tool::named(&name, worker.role) else {
        return Err(Refusal::new(
            Problem::NotFound,
            "This run has no such tool.",
        ));
    };
    let arguments = schema::whole_numbers(arguments);
    schema::check(&tool.contract(), &arguments)
        .map_err(|why| Refusal::new(Problem::Invalid, format!("{why}. Nothing was done.")))?;
    let told = perform(&*app.desk, &worker, call.as_str(), tool, arguments).await?;
    Ok(Json(said(told, tool, worker.role)))
}

fn said(told: String, tool: Tool, role: Role) -> Said {
    let next = next_step(tool, role);
    Said {
        text: format!("{told}\n\n{next}"),
        ended: tool.ends_the_run(),
    }
}

/// The answer from before, if the call at this address is the one it was for.
pub(crate) fn again(path: &str, receipt: &Receipt) -> Option<Json<Said>> {
    let tool = Tool::named(&receipt.tool, receipt.role)?;
    let told = tell(Ok(&receipt.answer)).ok()?;
    let same = path == format!("/worker/tools/{}", tool.name());
    same.then(|| Json(said(told, tool, receipt.role)))
}

async fn perform<D: WorkerDesk>(
    desk: &D,
    worker: &Worker,
    call: &str,
    tool: Tool,
    given: Value,
) -> Reply<String> {
    match tool {
        Tool::GetBrief => tell(desk.brief(worker).await),
        Tool::TakeMessages => tell(desk.take_messages(worker).await),
        Tool::SaveProgress => tell(desk.save_progress(worker, call, read(given)?).await),
        Tool::RequestHelp => tell(desk.request_help(worker, call, read(given)?).await),
        Tool::AttachEvidence => tell(desk.attach_evidence(worker, call, read(given)?).await),
        Tool::AnswerQuestion => tell(desk.answer_question(worker, call, read(given)?).await),
        Tool::PassUp => tell(desk.pass_up(worker, call, read(given)?).await),
        Tool::SubmitFeedback => tell(desk.submit_feedback(worker, call, read(given)?).await),
        Tool::FinishPhase => tell(desk.finish_phase(worker, call, read(given)?).await),
        Tool::Finish => tell(desk.finish(worker, call, read(given)?).await),
    }
}

fn read<T: DeserializeOwned>(arguments: Value) -> Reply<T> {
    serde_json::from_value(arguments).map_err(|error| {
        Refusal::new(
            Problem::Invalid,
            format!("Orchard cannot read this: {error}."),
        )
    })
}

fn tell<T: Serialize>(answer: Reply<T>) -> Reply<String> {
    let value = answer?;
    Ok(serde_json::to_string_pretty(&value).expect("an answer is JSON"))
}

fn next_step(tool: Tool, role: Role) -> &'static str {
    match (tool, role) {
        (Tool::GetBrief, _) => "Next: call take_messages.",
        (Tool::TakeMessages, _) => {
            "Next: deal with these, then name their IDs in `handled` when you save."
        }
        (Tool::SaveProgress, Role::Worker) => {
            "Saved. The project's checks run on this commit, and take_messages brings the results."
        }
        (Tool::SaveProgress, Role::Lead) => "Saved.",
        (Tool::AttachEvidence, _) => "Recorded for this commit.",
        (Tool::SubmitFeedback, _) => "Recorded. Nobody answers it.",
        (Tool::AnswerQuestion, _) => "Answered. The owner can correct it.",
        (Tool::PassUp, _) => "The owner has it now.",
        (Tool::RequestHelp, _) => {
            "Your work is saved and the question is sent. This run has ended. End your turn now."
        }
        (Tool::FinishPhase, _) => {
            "Your work is saved and proposed. This run has ended. End your turn now."
        }
        (Tool::Finish, _) => "Your notes are saved. This run has ended. End your turn now.",
    }
}

#[cfg(test)]
pub(crate) async fn refused_call(desk: crate::orchard::Orchard, worker: Worker) -> Refusal {
    use crate::{Door, Files, HostKey, Limits};
    use std::sync::Arc;
    let limits = Limits::default();
    let app = App {
        desk: Arc::new(desk),
        door: Arc::new(Door::new(String::new(), &limits)),
        feed: Arc::default(),
        files: Arc::new(Files::read(std::path::Path::new("unused")).unwrap()),
        streams: Arc::new(tokio::sync::Semaphore::new(limits.event_streams)),
        limits: Arc::new(limits),
        key: HostKey::new(),
        demo: false,
        turns: Arc::default(),
        changes: tokio::sync::watch::Sender::new(()),
        stopping: tokio::sync::watch::channel(false).1,
        port: 0,
    };
    call(
        State(app),
        Extension(worker),
        Path("save_progress".into()),
        Extension(RequestId::try_from(String::from("first")).unwrap()),
        Sent(json!({"note": "x".repeat(1201)})),
    )
    .await
    .unwrap_err()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desk::*;

    fn example(path: &str) -> Value {
        let path = format!("{}/../../contracts/{path}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    /// The type behind a tool has to take everything its contract allows.
    fn fits<T: DeserializeOwned>(tool: Tool, full: Value) {
        assert_eq!(
            schema::check(&tool.contract(), &full),
            Ok(()),
            "{}",
            tool.name()
        );
        let known = tool.contract()["properties"].as_object().unwrap().clone();
        for name in known.keys() {
            assert!(full.get(name).is_some(), "{}: try {name} too", tool.name());
        }
        read::<T>(full.clone()).unwrap();
        let mut least = full;
        let required = tool.contract()["required"].clone();
        let fields = least.as_object_mut().unwrap();
        fields.retain(|name, _| required.as_array().unwrap().contains(&json!(name)));
        read::<T>(least).unwrap();
    }

    #[test]
    fn every_contract_fits_its_type() {
        let mut help = example("request-help/decision.json");
        help["attempts"] = json!(["Read the design."]);
        help["requestedScope"] = json!("None");
        fits::<RequestHelp>(Tool::RequestHelp, help);
        fits::<SubmitFeedback>(
            Tool::SubmitFeedback,
            example("submit-feedback/example.json"),
        );
        let saving = json!({"note": "Parser works.", "handled": ["m-1"]});
        fits::<SaveProgress>(Tool::SaveProgress, saving.clone());
        fits::<crate::desk::Finish>(Tool::Finish, saving);
        fits::<AttachEvidence>(
            Tool::AttachEvidence,
            json!({"claim": "It works.", "method": "cargo test", "observed": "12 passed"}),
        );
        fits::<FinishPhase>(
            Tool::FinishPhase,
            json!({"summary": "Done.", "gaps": ["Windows"], "handled": ["m-1"]}),
        );
        fits::<AnswerQuestion>(
            Tool::AnswerQuestion,
            json!({
                "requestId": "q-1", "version": 1, "responseId": "a",
                "note": "In journeys/.", "basis": "Publication 2, Scope",
            }),
        );
        fits::<PassUp>(
            Tool::PassUp,
            json!({
                "requestId": "q-1", "version": 1, "note": "I recommend the first.",
                "reworded": {
                    "goal": "g", "situation": "s", "ask": "a", "safeDefault": "d",
                    "recommendation": "r",
                    "options": [
                        {"label": "a", "consequence": "b"}, {"label": "c", "consequence": "d"}
                    ],
                },
            }),
        );
    }
}
