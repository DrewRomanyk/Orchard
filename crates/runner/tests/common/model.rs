//! A server in the place of OpenAI's models, so nobody signs in and nothing is paid.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::mpsc::{Receiver, channel},
    thread,
};

use serde_json::{Value, json};

/// Its address, and every request that comes there. `next` is what the model says to one.
pub fn in_place_of_a_model(
    next: impl Fn(&Value) -> Value + Send + 'static,
) -> (String, Receiver<Value>) {
    answered_by("", next)
}

/// The same, and the server says in its head that this model answers instead.
pub fn answered_by(
    model: &'static str,
    next: impl Fn(&Value) -> Value + Send + 'static,
) -> (String, Receiver<Value>) {
    let named = match model {
        "" => String::new(),
        model => format!("OpenAI-Model: {model}\r\n"),
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (send, asked) = channel();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = BufReader::new(stream.unwrap());
            let (mut head, mut length) = (String::new(), 0);
            while !head.ends_with("\r\n\r\n") {
                let mut line = String::new();
                if stream.read_line(&mut line).unwrap() == 0 {
                    break;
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
                    let said = events(&next(&body));
                    // The test may have failed already.
                    let _ = send.send(body);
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
    });
    (address, asked)
}

fn events(item: &Value) -> String {
    let usage = json!({ "input_tokens": 1, "output_tokens": 1, "total_tokens": 2 });
    let all = [
        json!({ "type": "response.created", "response": { "id": "r" } }),
        json!({ "type": "response.output_item.done", "output_index": 0, "item": item }),
        json!({ "type": "response.completed", "response": { "id": "r", "usage": usage } }),
    ];
    let line = |event: &Value| {
        format!(
            "event: {}\ndata: {event}\n\n",
            event["type"].as_str().unwrap()
        )
    };
    all.iter().map(line).collect()
}
