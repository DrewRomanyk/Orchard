//! A block of fixed lines in a design, which Orchard reads without a model. The owner approves what it
//! says, so a text that only looks like one is refused, and nobody approves a block that is none.

const ENDS: &str = "```";

/// One sort of block.
pub(crate) struct Sort {
    /// How one begins, with nothing else in that line.
    pub begins: &'static str,
    /// What it is, at the beginning of a sentence, and the sentence about one that does not end.
    pub is: &'static str,
    pub no_end: &'static str,
    /// Whether this line would be taken for one or for a part of one. It gets the line without the marks
    /// of a list or a quote before it, and the words behind three or more marks of code.
    pub looks_like_one: fn(line: &str, words: Option<&str>) -> bool,
}

/// The text of each block of this sort.
pub(crate) fn all(design: &str, sort: &Sort) -> Result<Vec<String>, String> {
    // The page draws each of these as the end of a line.
    let design = design.replace("\r\n", "\n");
    let design = design.replace(['\r', '\u{2028}', '\u{2029}'], "\n");
    let mut all = Vec::new();
    let mut open: Option<Vec<&str>> = None;
    for line in design.lines() {
        match &mut open {
            Some(_) if line.trim_end() == ENDS => {
                all.extend(open.take().map(|lines| lines.join("\n")));
            }
            Some(lines) => lines.push(line),
            None if line.trim_end() == sort.begins => open = Some(Vec::new()),
            None if looks_like_one(line, sort) => {
                return Err(format!(
                    "{} begins with a line that is only “{}”, and this has “{}”.",
                    sort.is,
                    sort.begins,
                    line.trim()
                ));
            }
            None => {}
        }
    }
    match open {
        Some(_) => Err(sort.no_end.into()),
        None => Ok(all),
    }
}

/// Also one in a list, with another word beside it, or with no word at all.
fn looks_like_one(line: &str, sort: &Sort) -> bool {
    let of_a_list = |c: char| c.is_whitespace() || c.is_ascii_digit() || ">-*+.)".contains(c);
    let line = line.trim_start_matches(of_a_list);
    let words = line.trim_start_matches(['`', '~']);
    (sort.looks_like_one)(line, (line.len() - words.len() >= 3).then_some(words))
}
