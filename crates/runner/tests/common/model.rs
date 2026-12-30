//! A server in the place of OpenAI's or Anthropic's models, so nobody signs in and nothing is paid.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc,
        mpsc::{Receiver, Sender, channel},
    },
    thread,
};

use serde_json::{Value, json};

/// Its address, and every request that comes there. `next` is what the model says to one, in the words
/// of whoever asks: an item for Codex, a block of content for Claude Code.
pub fn in_place_of_a_model(
    next: impl Fn(&Value) -> Value + Send + Sync + 'static,
) -> (String, Receiver<Value>) {
    answered_by("", next)
}

/// The same, and the server says in its head that this model answers instead.
pub fn answered_by(
    model: &'static str,
    next: impl Fn(&Value) -> Value + Send + Sync + 'static,
) -> (String, Receiver<Value>) {
    let named = match model {
        "" => String::new(),
        model => format!("OpenAI-Model: {model}\r\n"),
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (send, asked) = channel();
    let next = Arc::new(next);
    thread::spawn(move || {
        for stream in listener.incoming() {
            // Claude Code can open one and say nothing there for a minute.
            let (next, send, named) = (next.clone(), send.clone(), named.clone());
            thread::spawn(move || answer(stream.unwrap(), &*next, &send, &named));
        }
    });
    (address, asked)
}

fn answer(stream: TcpStream, next: &dyn Fn(&Value) -> Value, asked: &Sender<Value>, named: &str) {
    let mut stream = BufReader::new(stream);
    let (mut head, mut length) = (String::new(), 0);
    while !head.ends_with("\r\n\r\n") {
        let mut line = String::new();
        if stream.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        if let Some((name, value)) = line.split_once(": ")
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().unwrap();
        }
        head.push_str(&line);
    }
    let mut body = vec![0; length];
    stream.read_exact(&mut body).unwrap();
    // It also asks for a list of models, which many gateways do not have.
    let (status, said) = match serde_json::from_slice::<Value>(&body) {
        Ok(body) => {
            let said = match body["messages"].is_array() {
                true => anthropics(&next(&body)),
                false => openais(&next(&body)),
            };
            // The test may have failed already.
            let _ = asked.send(body);
            (200, said)
        }
        Err(_) => (404, String::new()),
    };
    let _ = write!(
        stream.get_mut(),
        "HTTP/1.1 {status} So\r\nContent-Type: text/event-stream\r\n{named}\
         Connection: close\r\nContent-Length: {}\r\n\r\n{said}",
        said.len()
    );
}

fn openais(item: &Value) -> String {
    let usage = json!({ "input_tokens": 1, "output_tokens": 1, "total_tokens": 2 });
    events(&[
        json!({ "type": "response.created", "response": { "id": "r" } }),
        json!({ "type": "response.output_item.done", "output_index": 0, "item": item }),
        json!({ "type": "response.completed", "response": { "id": "r", "usage": usage } }),
    ])
}

/// `block` is a text or the use of a tool.
fn anthropics(block: &Value) -> String {
    let uses = block["type"] == "tool_use";
    let (mut begins, usage) = (
        block.clone(),
        json!({ "input_tokens": 1, "output_tokens": 1 }),
    );
    let (rest, stop) = match uses {
        true => {
            begins["input"] = json!({});
            let input = block["input"].to_string();
            let rest = json!({ "type": "input_json_delta", "partial_json": input });
            (rest, "tool_use")
        }
        false => {
            begins["text"] = "".into();
            let rest = json!({ "type": "text_delta", "text": block["text"] });
            (rest, "end_turn")
        }
    };
    let message = json!({ "id": "msg_1", "type": "message", "role": "assistant", "model": "m",
        "content": [], "stop_reason": null, "stop_sequence": null, "usage": usage });
    events(&[
        json!({ "type": "message_start", "message": message }),
        json!({ "type": "content_block_start", "index": 0, "content_block": begins }),
        json!({ "type": "content_block_delta", "index": 0, "delta": rest }),
        json!({ "type": "content_block_stop", "index": 0 }),
        json!({ "type": "message_delta", "usage": { "output_tokens": 1 },
            "delta": { "stop_reason": stop, "stop_sequence": null } }),
        json!({ "type": "message_stop" }),
    ])
}

fn events(all: &[Value]) -> String {
    let line = |event: &Value| {
        let kind = event["type"].as_str().unwrap();
        format!("event: {kind}\ndata: {event}\n\n")
    };
    all.iter().map(line).collect()
}
