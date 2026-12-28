//! The methods of the store that write, read from its own source, so that a new one is noticed.

use std::collections::BTreeMap;

/// Their names, and whether a tap of the owner is what they need.
pub fn writers() -> BTreeMap<String, bool> {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let mut names = BTreeMap::new();
    for file in std::fs::read_dir(folder).unwrap() {
        let text = std::fs::read_to_string(file.unwrap().path()).unwrap_or_default();
        for method in text.split("\n    pub async fn ").skip(1) {
            let body = method.split("\n    }\n").next().unwrap();
            let writes = ["INSERT", "UPDATE", "DELETE", ".commit()"];
            let code: String = body.split_whitespace().collect();
            let locks =
                code.contains("self.write()") && writes.iter().any(|word| body.contains(word));
            let locks = locks || code.contains("self.before_request(");
            let by_tap = body.contains("tap: Tap<'_>");
            if locks || code.contains("self.change(") || by_tap {
                names.insert(body.split(['(', '<']).next().unwrap().to_owned(), by_tap);
            }
        }
    }
    names
}
