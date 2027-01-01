// Decides: data, rights
use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Now,
    Since,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Discover {
    pub selector: String,
    pub mode: Mode,
}

pub struct Search<'a> {
    pub account: &'a str,
    pub scope: &'a str,
    pub selector: &'a str,
    pub after: Option<&'a str>,
}

#[derive(Debug)]
pub struct Match {
    pub found: Named,
    pub entry: Option<(Entry, Signed)>,
}

#[derive(Debug)]
pub struct Scan {
    pub selection: String,
    pub pages: usize,
    pub matches: Vec<Match>,
    pub through: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ScanProblem {
    pub problem: String,
    pub not_before: Option<i64>,
}

impl Kind {
    pub fn discover(&self, ask: Ask<'_>, search: &Search<'_>) -> Result<Scan, ScanProblem> {
        let failed = || ScanProblem {
            problem: "unknown".into(),
            not_before: None,
        };
        let question = self.question(search).map_err(|_| failed())?;
        let answer = self.ask(ask, &question).map_err(|_| failed())?;
        self.scan(search, answer.lines).map_err(|_| failed())?
    }

    fn question(&self, search: &Search<'_>) -> Result<Json, String> {
        let mode = self.discover.as_ref().ok_or("No discovery")?.mode;
        check_line("account", search.account, 200)?;
        check_line("scope", search.scope, 200)?;
        check_line("selector", search.selector, 2000)?;
        let mut q = json!({"question":"discover","account":search.account,"scope":search.scope,"selector":search.selector});
        match (mode, search.after) {
            (Mode::Now, None) => q["mode"] = json!("now"),
            (Mode::Since, Some(after)) => {
                check_line("after", after, 200)?;
                q["mode"] = json!("since");
                q["after"] = json!(after);
            }
            _ => return Err("Wrong boundary".into()),
        }
        Ok(q)
    }

    fn scan(
        &self,
        search: &Search<'_>,
        lines: Vec<Line>,
    ) -> Result<Result<Scan, ScanProblem>, String> {
        let [line] = lines.try_into().map_err(|_| "Expected one scan")?;
        let value = Json::Object(line);
        if let Some(problem) = value.get("problem") {
            fields_of(&value, &["problem", "notBefore"])?;
            let problem = problem.as_str().ok_or("Missing problem")?;
            ensure(
                matches!(
                    problem,
                    "unknown"
                        | "denied"
                        | "partial"
                        | "expired"
                        | "too_many"
                        | "changed"
                        | "limited"
                ),
                || "Unknown problem".into(),
            )?;
            return Ok(Err(ScanProblem {
                problem: problem.into(),
                not_before: value.get("notBefore").map(changed_at).transpose()?,
            }));
        }
        let line = fields_of(
            &value,
            &[
                "account",
                "scope",
                "selection",
                "pages",
                "matches",
                "through",
            ],
        )?;
        if value["account"] != search.account || value["scope"] != search.scope {
            return Ok(Err(ScanProblem {
                problem: "changed".into(),
                not_before: None,
            }));
        }
        let selection = line_of(line.get("selection"), "selection", 200)?;
        let through = line
            .get("through")
            .map(|_| line_of(line.get("through"), "through", 200))
            .transpose()?;
        ensure(through.is_some() == search.after.is_some(), || {
            "Wrong boundary".into()
        })?;
        let pages = value["pages"].as_u64().ok_or("No page count")?;
        let rows = value["matches"].as_array().ok_or("No matches")?;
        if pages > 10 || rows.len() > 1000 {
            return Ok(Err(ScanProblem {
                problem: "too_many".into(),
                not_before: None,
            }));
        }
        let pages = usize::try_from(pages).map_err(|_| "Too many pages")?;
        ensure(pages > 0 && rows.len() <= pages * 100, || {
            "Incomplete scan".into()
        })?;
        let mut matches = Vec::new();
        let mut seen = BTreeSet::new();
        for row in rows {
            let mut fields = fields_of(row, &["id", "title", "link", "entry"])?.clone();
            let entry = fields.remove("entry").map(|e| self.entry(&e)).transpose()?;
            ensure(
                text_of(fields.get("title"), "title")?.chars().count() <= TITLE,
                || "Long title".into(),
            )?;
            let found = self.named(&Json::Object(fields))?;
            ensure(seen.insert(found.id.clone()), || "Repeated match".into())?;
            matches.push(Match { found, entry });
        }
        Ok(Ok(Scan {
            selection,
            through,
            pages,
            matches,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_requires_a_whole_scan_at_the_requested_place() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/artifact");
        let read = |file: &str| -> Json {
            serde_json::from_slice(&std::fs::read(base.join(file)).unwrap()).unwrap()
        };
        for name in ["proposal", "filter", "channel", "review", "team"] {
            let case = read(&format!("discovery/{name}.json"));
            let mut manifest = read("readings/pull-request.json")["manifest"].clone();
            manifest["discover"] = case["discover"].clone();
            manifest["entries"]
                .as_array_mut()
                .unwrap()
                .push(json!({"name":"post","title":"Post"}));
            let folder = tempfile::tempdir().unwrap();
            let kind = Kind::of(
                serde_json::from_value(manifest).unwrap(),
                Folder::open(folder.path()).unwrap(),
            )
            .unwrap();
            let q = &case["ask"];
            let search = Search {
                account: q["account"].as_str().unwrap(),
                scope: q["scope"].as_str().unwrap(),
                selector: q["selector"].as_str().unwrap(),
                after: q["after"].as_str(),
            };
            let mut question = kind.question(&search).unwrap();
            question["format"] = json!(1);
            assert_eq!(&question, q);
            let scan = |v: &Json| kind.scan(&search, vec![v.as_object().unwrap().clone()]);
            let answer = &case["answer"];
            let ok = scan(answer).unwrap().unwrap();
            assert_eq!(ok.matches.len(), 1);
            assert_eq!(ok.matches[0].found.id, answer["matches"][0]["id"]);
            for (key, bad) in [
                ("pages", json!(0)),
                ("pages", json!(11)),
                ("account", json!("else")),
                ("scope", json!("else")),
                ("through", Json::Null),
                ("selection", json!("\u{202e}")),
                (
                    "matches",
                    json!([answer["matches"][0], answer["matches"][0]]),
                ),
            ] {
                let mut broken = answer.clone();
                broken[key] = bad;
                assert!(!matches!(scan(&broken), Ok(Ok(_))), "{key}");
            }
            assert!(kind.scan(&search, vec![]).is_err());
            assert_eq!(
                scan(&json!({"problem":"limited","notBefore":"2027-01-01T00:00:00Z"}))
                    .unwrap()
                    .unwrap_err()
                    .not_before,
                Some(1798761600000)
            );
        }
    }
}
