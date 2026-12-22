//! Lets a bridge notice that whoever answers is not its Host. Another program could take the port
//! once the Host is gone, and it must not be able to tell a worker anything.

use axum::{
    body::to_bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::secret::{from_hex, hex, random};

/// Chosen anew by the bridge for every request.
pub const NONCE: HeaderName = HeaderName::from_static("x-orchard-nonce");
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

fn over(run_key: &str, nonce: &str, status: StatusCode, body: &[u8]) -> Hmac<Sha256> {
    keyed(
        run_key,
        &[nonce.as_bytes(), status.as_str().as_bytes(), body],
    )
}

pub fn holds(run_key: &str, nonce: &str, status: StatusCode, body: &[u8], proof: &str) -> bool {
    from_hex(proof).is_some_and(|proof| {
        let expected = over(run_key, nonce, status, body);
        expected.verify_slice(&proof).is_ok()
    })
}

/// What a bridge asked the Host to prove.
pub struct Asked {
    run_key: String,
    nonce: String,
}

impl Asked {
    pub fn from(headers: &HeaderMap, key: &HostKey) -> Option<Self> {
        let nonce = headers.get(NONCE)?.to_str().ok()?;
        let token = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
        Some(Self {
            run_key: key.for_run(token.strip_prefix("Bearer ")?),
            nonce: nonce.into(),
        })
    }

    /// Works for a refusal too, because "this run has ended" also has to come from the Host.
    pub async fn prove(self, response: Response) -> Response {
        let (mut head, body) = response.into_parts();
        let Ok(body) = to_bytes(body, usize::MAX).await else {
            return Response::from_parts(head, axum::body::Body::empty());
        };
        let proof = over(&self.run_key, &self.nonce, head.status, &body);
        let proof = hex(&proof.finalize().into_bytes());
        let proof = HeaderValue::from_str(&proof).expect("hex is a header");
        head.headers.insert(PROOF, proof);
        Response::from_parts(head, body.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proof_is_for_one_run_nonce_status_and_body() {
        let host = HostKey::new();
        let key = host.for_run("token");
        let proof = hex(&over(&key, "n", StatusCode::OK, b"body")
            .finalize()
            .into_bytes());
        let ok = StatusCode::OK;
        assert!(holds(&key, "n", ok, b"body", &proof));
        assert!(!holds(&key, "n", ok, b"bodY", &proof));
        assert!(!holds(&key, "m", ok, b"body", &proof));
        assert!(!holds(&key, "n", StatusCode::UNAUTHORIZED, b"body", &proof));
        assert!(!holds(&host.for_run("other"), "n", ok, b"body", &proof));
        assert!(!holds(
            &HostKey::new().for_run("token"),
            "n",
            ok,
            b"body",
            &proof
        ));
        for wrong in ["", "00", "zz", &proof[2..]] {
            assert!(!holds(&key, "n", ok, b"body", wrong), "{wrong}");
        }
    }
}
