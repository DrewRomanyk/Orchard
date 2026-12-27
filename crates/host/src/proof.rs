//! Lets a bridge notice that whoever answers is not its Host. Another program could take the port
//! once the Host is gone, and it must not be able to tell a worker anything.

use axum::{
    body::to_bytes,
    http::{HeaderName, HeaderValue, Request, StatusCode, header},
    response::Response,
};
use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::secret::{from_hex, hex, random};

/// Chosen anew by the bridge for every request.
pub const NONCE: HeaderName = HeaderName::from_static("x-orchard-nonce");
/// The bridge's ID of one tool call, the same on every attempt.
pub const CALL: HeaderName = HeaderName::from_static("x-orchard-call");
/// Which session of the product calls, as a hash of what it says itself. It has the form of a key.
/// Missing if it says nothing.
pub const SESSION: HeaderName = HeaderName::from_static("x-orchard-session");
/// The calls for a brief whose answers this bridge had handed to its tool before the tool asked for this,
/// with a comma between two. The Host cannot know that by itself: an answer can get lost, and the bridge
/// drops that of a cancelled call.
pub const HAS_BRIEF: HeaderName = HeaderName::from_static("x-orchard-has-brief");
pub const PROOF: HeaderName = HeaderName::from_static("x-orchard-proof");

/// The Host's own secret. It stays in the private data folder, so a Host that restarted can
/// still prove itself and tell an old worker that its run is over.
#[derive(Clone)]
pub struct HostKey(String);

impl HostKey {
    pub fn new() -> Self {
        Self(random::<32>())
    }

    pub fn from_text(text: &str) -> Option<Self> {
        is_key(text).then(|| Self(text.into()))
    }

    pub fn as_text(&self) -> &str {
        &self.0
    }

    /// What one run checks answers with. It says nothing about the key of another run.
    pub fn for_run(&self, token: &str) -> String {
        hex(&keyed(&self.0, &[token.as_bytes()]).finalize().into_bytes())
    }
}

impl Default for HostKey {
    fn default() -> Self {
        Self::new()
    }
}

/// Anyone could make a proof with an empty key.
pub fn is_key(text: &str) -> bool {
    from_hex(text).is_some_and(|bytes| bytes.len() == 32)
}

fn keyed(key: &str, parts: &[&[u8]]) -> Hmac<Sha256> {
    let mut mac = Hmac::new_from_slice(key.as_bytes()).expect("any length is a key");
    for part in parts {
        // The length first, so no two lists of parts look the same.
        mac.update(&(part.len() as u64).to_be_bytes());
        mac.update(part);
    }
    mac
}

/// The request an answer is for. Without it, the answer to one request could be passed off as the
/// answer to another.
pub struct Question {
    method: String,
    path: String,
    call: String,
    nonce: String,
}

impl Question {
    pub fn of<B>(request: &Request<B>) -> Option<Self> {
        let text = |name| request.headers().get(name)?.to_str().ok().map(String::from);
        Some(Self {
            method: request.method().to_string(),
            path: request.uri().path().into(),
            call: text(CALL).unwrap_or_default(),
            nonce: text(NONCE)?,
        })
    }

    fn with(&self, run_key: &str, status: StatusCode, body: &[u8]) -> Hmac<Sha256> {
        let asked = [&self.method, &self.path, &self.call, &self.nonce].map(|part| part.as_bytes());
        let answered = [status.as_str().as_bytes(), body];
        keyed(run_key, &[&asked[..], &answered].concat())
    }

    pub fn is_answered(&self, run_key: &str, status: StatusCode, body: &[u8], proof: &str) -> bool {
        from_hex(proof).is_some_and(|proof| {
            let expected = self.with(run_key, status, body);
            expected.verify_slice(&proof).is_ok()
        })
    }
}

/// What a bridge asked the Host to prove.
pub struct Asked {
    run_key: String,
    question: Question,
}

impl Asked {
    pub fn from<B>(request: &Request<B>, key: &HostKey) -> Option<Self> {
        let token = request
            .headers()
            .get(header::AUTHORIZATION)?
            .to_str()
            .ok()?;
        Some(Self {
            run_key: key.for_run(token.strip_prefix("Bearer ")?),
            question: Question::of(request)?,
        })
    }

    /// Works for a refusal too, because "this run has ended" also has to come from the Host.
    pub async fn prove(self, response: Response) -> Response {
        let (mut head, body) = response.into_parts();
        let Ok(body) = to_bytes(body, usize::MAX).await else {
            return Response::from_parts(head, axum::body::Body::empty());
        };
        let proof = self.question.with(&self.run_key, head.status, &body);
        let proof = hex(&proof.finalize().into_bytes());
        let proof = HeaderValue::from_str(&proof).expect("hex is a header");
        head.headers.insert(PROOF, proof);
        Response::from_parts(head, body.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question(method: &str, path: &str, call: &str, nonce: &str) -> Question {
        let request = Request::builder().method(method).uri(path);
        let request = request.header(CALL, call).header(NONCE, nonce);
        Question::of(&request.body(()).unwrap()).unwrap()
    }

    #[test]
    fn a_proof_is_for_one_run_question_and_answer() {
        let host = HostKey::new();
        let key = host.for_run("token");
        let ok = StatusCode::OK;
        let asked = question("POST", "/a", "c", "n");
        let proof = hex(&asked.with(&key, ok, b"body").finalize().into_bytes());
        assert!(asked.is_answered(&key, ok, b"body", &proof));
        assert!(!asked.is_answered(&key, ok, b"bodY", &proof));
        assert!(!asked.is_answered(&key, StatusCode::UNAUTHORIZED, b"body", &proof));
        for other in [
            question("GET", "/a", "c", "n"),
            question("POST", "/b", "c", "n"),
            question("POST", "/a", "d", "n"),
            question("POST", "/a", "c", "m"),
            question("POST", "/a", "cn", ""),
        ] {
            assert!(!other.is_answered(&key, ok, b"body", &proof));
        }
        for other in [host.for_run("other"), HostKey::new().for_run("token")] {
            assert!(!asked.is_answered(&other, ok, b"body", &proof));
        }
        for wrong in ["", "00", "zz", &proof[2..]] {
            assert!(!asked.is_answered(&key, ok, b"body", wrong), "{wrong}");
        }
    }
}
