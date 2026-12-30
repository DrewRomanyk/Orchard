//! The methods of the store that write, read from its own source, so that a new one is noticed.

use std::collections::BTreeMap;

/// Their names, and whether a tap of the owner is what they need. A private one with a tap is a part of
/// those that are here.
pub fn writers() -> BTreeMap<String, bool> {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let mut names = BTreeMap::new();
    for file in std::fs::read_dir(folder).unwrap() {
        let text = std::fs::read_to_string(file.unwrap().path()).unwrap_or_default();
        for (start, _) in text.match_indices("\n    ") {
            let line = &text[start + 5..];
            let of_crate = line.strip_prefix("pub(crate) async fn ");
            let method = (line.strip_prefix("pub async fn ").or(of_crate))
                .map(|method| (true, method))
                .or_else(|| Some((false, line.strip_prefix("async fn ")?)));
            let Some((is_public, method)) = method else {
                continue;
            };
            let body = method.split("\n    }\n").next().unwrap();
            let name = body.split(['(', '<']).next().unwrap();
            // The ways to the lock themselves, and the end of all of it.
            if ["write", "change", "before_request", "close"].contains(&name) {
                continue;
            }
            let code: String = body.split_whitespace().collect();
            // Without one of these the lock is given back, and nothing is different.
            let keeps = [".commit()", "(tx,", "(tx)"];
            let locks = code.contains("self.write()") && keeps.iter().any(|way| code.contains(way));
            let others = ["self.before_request(", "self.change(", "self.1."];
            let locks = locks || others.iter().any(|way| code.contains(way));
            let by_tap = body.contains("tap: Tap<'_>");
            if by_tap && is_public || locks && !by_tap {
                names.insert(name.to_owned(), by_tap);
            }
        }
    }
    names
}
