//! What a worker shows of its result. Everything here comes from an agent, so a file counts only as
//! what its bytes are. An SVG is active content and has no place here.

use orchard_runner::NotRead;

use crate::types::{Chart, EvidenceSort};

/// The longest side of a picture, and the most pixels of one. A small file can hold a picture that
/// takes gigabytes to draw.
const LONGEST_SIDE: i64 = 20_000;
const MOST_PIXELS: i64 = 40_000_000;

const MOST_COLUMNS: usize = 30;
/// More than a chart has room for, and a browser takes long to draw them.
const MOST_DRAWN: usize = 2000;

const TYPES: &str = "PNG, JPEG, WebP, GIF, MP4, WebM, Markdown, CSV, JSON and HTML";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Png,
    Jpeg,
    Webp,
    Gif,
    Mp4,
    Webm,
    Markdown,
    Csv,
    Json,
    Html,
}

use Format::*;

impl Format {
    const ALL: [Self; 10] = [Png, Jpeg, Webp, Gif, Mp4, Webm, Markdown, Csv, Json, Html];

    /// As the store keeps it.
    pub fn name(self) -> &'static str {
        match self {
            Png => "png",
            Jpeg => "jpeg",
            Webp => "webp",
            Gif => "gif",
            Mp4 => "mp4",
            Webm => "webm",
            Markdown => "md",
            Csv => "csv",
            Json => "json",
            Html => "html",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|one| one.name() == name)
    }

    fn of_file(name: &str) -> Option<Self> {
        let ending = name.rsplit_once('.')?.1.to_ascii_lowercase();
        match &*ending {
            "jpg" => Some(Jpeg),
            "markdown" => Some(Markdown),
            "htm" => Some(Html),
            other => Self::named(other),
        }
    }

    pub fn sort(self) -> EvidenceSort {
        match self {
            Png | Jpeg | Webp | Gif => EvidenceSort::Picture,
            Mp4 | Webm => EvidenceSort::Video,
            Markdown => EvidenceSort::Text,
            Csv => EvidenceSort::Table,
            Json => EvidenceSort::Data,
            Html => EvidenceSort::Page,
        }
    }

    /// `None` for a page. It is only ever given out closed, see [`crate::panel::closed`].
    pub fn media_type(self) -> Option<&'static str> {
        match self {
            Png => Some("image/png"),
            Jpeg => Some("image/jpeg"),
            Webp => Some("image/webp"),
            Gif => Some("image/gif"),
            Mp4 => Some("video/mp4"),
            Webm => Some("video/webm"),
            Markdown | Csv | Json => Some("text/plain; charset=utf-8"),
            Html => None,
        }
    }

    fn most(self) -> u64 {
        const MB: u64 = 1024 * 1024;
        match self.sort() {
            EvidenceSort::Picture => 10 * MB,
            EvidenceSort::Video => 30 * MB,
            EvidenceSort::Page => 5 * MB,
            _ => MB,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Looked {
    pub format: Format,
    /// In pixels, only of a picture.
    pub size: Option<(i64, i64)>,
    pub bytes: Vec<u8>,
}

/// Takes one file of a worker's folder as it is now. The words are for the worker.
pub fn take(
    name: &str,
    read: impl FnOnce(u64) -> Result<Vec<u8>, NotRead>,
) -> Result<Looked, String> {
    let format = Format::of_file(name)
        .ok_or_else(|| format!("Its name has to end like one of these types: {TYPES}."))?;
    let most = format.most();
    let bytes = read(most).map_err(|why| match why {
        NotRead::Elsewhere => {
            "Name a file inside your folder, by its path from the top of the folder.".into()
        }
        NotRead::Missing => "There is no such file in your folder.".into(),
        NotRead::Link => "It is a link. Copy the file itself into your folder.".into(),
        NotRead::NotAFile => "It is not a file.".into(),
        NotRead::TooLarge => format!(
            "It is larger than {} MB, the most for this type.",
            most / 1024 / 1024
        ),
        NotRead::Unreadable => "Orchard cannot read it.".to_owned(),
    })?;
    look(format, bytes)
}

fn look(format: Format, bytes: Vec<u8>) -> Result<Looked, String> {
    let size = match format.sort() {
        EvidenceSort::Picture | EvidenceSort::Video => {
            let (is, size) = begins(&bytes).ok_or(format!(
                "It holds nothing that Orchard can show. It takes only {TYPES}."
            ))?;
            if is != format {
                let (is, says) = (is.name(), format.name());
                return Err(format!("Its name says {says}, but it holds {is}."));
            }
            size
        }
        _ => {
            let text = std::str::from_utf8(&bytes)
                .ok()
                .filter(|text| !text.contains('\0') && !text.trim().is_empty())
                .ok_or("It is no text in UTF-8.")?;
            match format {
                Csv => _ = table(text)?,
                Json => {
                    let read = serde_json::from_str::<serde_json::Value>(text);
                    read.map_err(|error| format!("It is no JSON: {error}."))?;
                }
                _ => {}
            }
            None
        }
    };
    if let Some((width, height)) = size
        && (width.max(height) > LONGEST_SIDE || width * height > MOST_PIXELS)
    {
        return Err(format!(
            "A picture of {width} × {height} is too large. It can have {} million pixels, and \
             {LONGEST_SIDE} on a side.",
            MOST_PIXELS / 1_000_000
        ));
    }
    Ok(Looked {
        format,
        size,
        bytes,
    })
}

type Size = Option<(i64, i64)>;

/// What a picture or a video says of itself at its beginning.
fn begins(bytes: &[u8]) -> Option<(Format, Size)> {
    let big = |at: usize| Some(i64::from(u32::from_be_bytes(four(bytes, at)?)));
    let little = |at: usize| Some(i64::from(u16::from_le_bytes(two(bytes, at)?)));
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let first = bytes.get(12..16)? == b"IHDR";
        return first.then_some((Png, real(big(16)?, big(20)?)?));
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some((Gif, real(little(6)?, little(8)?)?));
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Some((Jpeg, jpeg(bytes)?));
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12)? == b"WEBP" {
        return Some((Webp, webp(bytes)?));
    }
    // The names of pictures and of Apple's own format stand in the same place.
    let brand = bytes.get(8..12)?;
    let known = [&b"iso"[..], b"mp4", b"avc1", b"M4V ", b"dash"];
    if bytes.get(4..8)? == b"ftyp" && known.iter().any(|name| brand.starts_with(name)) {
        return Some((Mp4, None));
    }
    let head = bytes.get(..bytes.len().min(64))?;
    let webm = head.starts_with(b"\x1a\x45\xdf\xa3") && head.windows(4).any(|part| part == b"webm");
    webm.then_some((Webm, None))
}

fn real(width: i64, height: i64) -> Option<Size> {
    (width > 0 && height > 0).then_some(Some((width, height)))
}

fn two(bytes: &[u8], at: usize) -> Option<[u8; 2]> {
    bytes.get(at..at + 2)?.try_into().ok()
}

fn four(bytes: &[u8], at: usize) -> Option<[u8; 4]> {
    bytes.get(at..at + 4)?.try_into().ok()
}

/// Its size stands in the first part that begins a frame.
fn jpeg(bytes: &[u8]) -> Option<Size> {
    let mut at = 2;
    loop {
        let [mark, kind] = two(bytes, at)?;
        if mark != 0xff {
            return None;
        }
        // Any number of these can stand before a part.
        if kind == 0xff {
            at += 1;
            continue;
        }
        let long = usize::from(u16::from_be_bytes(two(bytes, at + 2)?));
        if matches!(kind, 0xc0..=0xcf) && !matches!(kind, 0xc4 | 0xc8 | 0xcc) {
            let side = |at| Some(i64::from(u16::from_be_bytes(two(bytes, at)?)));
            return real(side(at + 7)?, side(at + 5)?);
        }
        // The picture itself begins, and nothing said how large it is.
        if kind == 0xda || long < 2 {
            return None;
        }
        at += 2 + long;
    }
}

fn webp(bytes: &[u8]) -> Option<Size> {
    let short = |at: usize| Some(i64::from(u16::from_le_bytes(two(bytes, at)?)));
    let three = |at: usize| Some(short(at)? + (i64::from(*bytes.get(at + 2)?) << 16));
    match bytes.get(12..16)? {
        b"VP8X" => real(three(24)? + 1, three(27)? + 1),
        b"VP8L" if bytes.get(20) == Some(&0x2f) => {
            let bits = i64::from(u32::from_le_bytes(four(bytes, 21)?));
            real((bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1)
        }
        b"VP8 " if bytes.get(23..26)? == b"\x9d\x01\x2a" => {
            real(short(26)? & 0x3fff, short(28)? & 0x3fff)
        }
        _ => None,
    }
}

/// The rows of a CSV, the names of its columns first. The page reads it in the same way, see
/// `contracts/worker-tools/tables.json`.
fn table(text: &str) -> Result<Vec<Vec<String>>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut rows, mut row, mut cell) = (vec![], vec![], String::new());
    let (mut quoted, mut signs) = (false, text.chars().peekable());
    while let Some(sign) = signs.next() {
        match sign {
            '"' if quoted && signs.peek() == Some(&'"') => {
                signs.next();
                cell.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if cell.is_empty() => quoted = true,
            ',' if !quoted => row.push(std::mem::take(&mut cell)),
            '\r' if !quoted && signs.peek() == Some(&'\n') => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            other => cell.push(other),
        }
    }
    if quoted {
        return Err("A quoted cell of the table does not end.".into());
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    // An empty line holds one empty cell.
    rows.retain(|row| row.len() > 1 || !row[0].is_empty());
    let columns = rows.first().map_or(0, Vec::len);
    if rows.len() < 2 {
        return Err("The table needs a line with the names of its columns and one below.".into());
    }
    if columns > MOST_COLUMNS {
        return Err(format!(
            "The table can have at most {MOST_COLUMNS} columns."
        ));
    }
    match rows.iter().position(|row| row.len() != columns) {
        Some(n) => Err(format!(
            "Row {} of the table has {} cells, and the first has {columns}.",
            n + 1,
            rows[n].len()
        )),
        None => Ok(rows),
    }
}

/// Whether the table has what its chart names. Else only the owner would find out.
pub fn can_draw(chart: &Chart, file: &Looked) -> Result<(), String> {
    let text = std::str::from_utf8(&file.bytes).unwrap_or_default();
    if file.format != Csv {
        return Err("Only a CSV can have a `chart`.".into());
    }
    let rows = table(text)?;
    if rows.len() - 1 > MOST_DRAWN {
        return Err(format!(
            "A chart can have at most {MOST_DRAWN} rows, and this table has {}. Attach one that \
             sums them up.",
            rows.len() - 1
        ));
    }
    let column = |name: &str| {
        let all = rows[0].iter().position(|one| one == name);
        all.ok_or_else(|| format!("The table has no column {name:?} for the chart."))
    };
    column(&chart.x)?;
    if let Some(before) = &chart.before
        && !chart.y.contains(before)
    {
        return Err("`before` of the chart has to be one of its `y`.".into());
    }
    for name in &chart.y {
        let at = column(name)?;
        let is_number = |cell: &str| {
            let read = cell.trim().parse::<f64>();
            cell.trim().is_empty() || read.is_ok_and(f64::is_finite)
        };
        if let Some(row) = rows[1..].iter().find(|row| !is_number(&row[at])) {
            return Err(format!(
                "The chart needs numbers in the column {name:?}, and {:?} is none.",
                row[at].chars().take(40).collect::<String>()
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ChartKind;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes
    }

    fn taken(name: &str, bytes: &[u8]) -> Result<Looked, String> {
        take(name, |most| match bytes.len() as u64 > most {
            true => Err(NotRead::TooLarge),
            false => Ok(bytes.to_vec()),
        })
    }

    #[test]
    fn a_picture_says_how_large_it_is() {
        let jpeg = b"\xff\xd8\xff\xe0\0\x04ab\xff\xff\xc2\0\x0b\x08\0\x02\0\x03\x01\0";
        let extended = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\x02\0\0\x01\0\0";
        let lossless = b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f\x02\x40\0\0";
        let lossy = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9d\x01\x2a\x03\0\x02\0";
        for (name, bytes) in [
            ("a/shot.png", &png(3, 2)[..]),
            ("shot.JPG", jpeg),
            ("shot.gif", b"GIF89a\x03\0\x02\0"),
            ("shot.webp", extended),
            ("shot.webp", lossless),
            ("shot.webp", lossy),
        ] {
            let looked = taken(name, bytes).unwrap_or_else(|why| panic!("{name}: {why}"));
            assert_eq!(looked.size, Some((3, 2)), "{name}");
            assert_eq!(looked.format.sort(), EvidenceSort::Picture);
            // Cut off anywhere, it is refused or still says the same.
            for end in 0..bytes.len() {
                if let Ok(part) = taken(name, &bytes[..end]) {
                    assert_eq!(part.size, looked.size, "{name}, {end}");
                }
            }
        }
    }

    #[test]
    fn a_file_counts_only_as_what_it_holds() {
        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>1</script></svg>";
        let refused = |name: &str, bytes: &[u8], word: &str| {
            let why = taken(name, bytes).unwrap_err();
            assert!(why.contains(word), "{name}: {why}");
        };
        refused("a.svg", svg, "end like");
        refused("a.png", svg, "nothing that Orchard can show");
        refused("a.png", b"GIF89a\x03\0\x02\0", "says png, but it holds gif");
        refused("a.mp4", &png(3, 2), "says mp4, but it holds png");
        refused("a.mp4", b"\0\0\0\x20ftypheic", "nothing");
        refused("a.mp4", b"\0\0\0\x20ftypqt  ", "nothing");
        refused("noending", b"x", "end like");
        refused("a.md", b"\xff\xfe", "UTF-8");
        refused("a.html", b"a\0b", "UTF-8");
        refused("a.md", b" \n", "UTF-8");
        refused("a.json", b"{", "no JSON");
        refused("a.json", "[".repeat(100_000).as_bytes(), "no JSON");
        refused("a.csv", b"a,b\n", "one below");
        refused("a.png", &png(0, 2), "nothing");
        refused("a.png", &png(20_001, 1), "too large");
        refused("a.png", &png(9_000, 9_000), "too large");
        refused("a.md", &vec![b'a'; 1024 * 1024 + 1], "larger than 1 MB");
        for (name, bytes, sort) in [
            ("a.mp4", &b"\0\0\0\x20ftypisom"[..], EvidenceSort::Video),
            (
                "a.webm",
                b"\x1a\x45\xdf\xa3\x01\x42\x82\x84webm",
                EvidenceSort::Video,
            ),
            ("a.md", b"# It works", EvidenceSort::Text),
            ("a.htm", b"<p>Hi</p>", EvidenceSort::Page),
            ("a.json", b"{\"a\":[1]}", EvidenceSort::Data),
            ("a.csv", b"a,b\n1,2", EvidenceSort::Table),
        ] {
            assert_eq!(taken(name, bytes).unwrap().format.sort(), sort, "{name}");
        }
    }

    /// Nothing that a browser could run has a type under which it would.
    #[test]
    fn no_file_is_given_out_as_active_content() {
        for format in Format::ALL {
            assert_eq!(Format::named(format.name()), Some(format));
            let harmless = |of: &str| ["image/", "video/", "text/plain"].map(|a| of.starts_with(a));
            match format.media_type() {
                None => assert_eq!(format, Html),
                Some(of) => assert!(harmless(of).contains(&true) && !of.contains("svg"), "{of}"),
            }
        }
    }

    #[test]
    fn a_table_is_read_as_the_page_reads_it() {
        let file = include_str!("../../../contracts/worker-tools/tables.json");
        let cases: Vec<serde_json::Value> = serde_json::from_str(file).unwrap();
        assert!(cases.len() > 5);
        for case in cases {
            let read = table(case["text"].as_str().unwrap());
            match case.get("rows") {
                Some(rows) => assert_eq!(&serde_json::json!(read.unwrap()), rows),
                None => assert!(read.is_err(), "{case}"),
            }
        }
        let wide = format!("{0}\n{0}", "a,".repeat(MOST_COLUMNS));
        assert!(table(&wide).unwrap_err().contains("at most 30"));
    }

    #[test]
    fn a_chart_names_columns_with_numbers() {
        let file = taken("a.csv", b"run,before,now,note\n1,1200,420,x\n2,1100,,y\n").unwrap();
        let chart = |x: &str, y: &[&str], before: Option<&str>| {
            let chart = Chart {
                kind: ChartKind::Bar,
                x: x.into(),
                y: y.iter().map(|name| (*name).into()).collect(),
                before: before.map(Into::into),
            };
            can_draw(&chart, &file)
        };
        assert_eq!(chart("run", &["before", "now"], Some("before")), Ok(()));
        assert!(
            chart("day", &["now"], None)
                .unwrap_err()
                .contains("\"day\"")
        );
        assert!(chart("run", &["then"], None).unwrap_err().contains("then"));
        assert!(chart("run", &["note"], None).unwrap_err().contains("none"));
        let other = chart("run", &["now"], Some("before"));
        assert!(other.unwrap_err().contains("one of its `y`"));
        let text = taken("a.md", b"run,now\n1,2\n").unwrap();
        let named = Chart {
            kind: ChartKind::Line,
            x: "run".into(),
            y: vec!["now".into()],
            before: None,
        };
        assert!(can_draw(&named, &text).unwrap_err().contains("Only a CSV"));
    }
}
