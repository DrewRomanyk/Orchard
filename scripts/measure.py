#!/usr/bin/env python3
# Guards nothing
"""Counts what this repository holds: code, comments, tests, words, long functions, repeated blocks, dependencies.

    python3 scripts/measure.py            the summary
    python3 scripts/measure.py --json     the same numbers for a comparison
    python3 scripts/measure.py --unused   public Rust names that nothing else, or only tests, use
    python3 scripts/measure.py --similar  Rust functions that are nearly the same
    python3 scripts/measure.py --comments <path>  every comment below a path

It reads only files Git tracks, so build output never counts. Needs Python 3.11 and nothing else.
"""
import collections, io, json, os, re, subprocess, sys, tokenize

ROOT = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip()
os.chdir(ROOT)
FILES = [f for f in subprocess.check_output(["git", "ls-files", "-z"], text=True).split("\0") if f and os.path.isfile(f)]
KIND = {".rs": "rust", ".ts": "web", ".tsx": "web", ".mjs": "js", ".js": "js", ".css": "css", ".py": "python", ".sh": "shell"}
BLOCK = 8          # code lines that must match before a block counts as repeated
LONG_FN = 60


def read(path):
    with open(path, encoding="utf-8", errors="replace") as handle:
        return handle.read()


def mask(text, kind):
    """Returns two texts as long as the input: code without comments and strings blanked, and comments only."""
    code, notes = list(text), [c if c == "\n" else " " for c in text]
    i, n = 0, len(text)

    def blank(a, b, note=False):
        for k in range(a, min(b, n)):
            if text[k] != "\n":
                code[k] = " " if note else "\u0001"
                if note:
                    notes[k] = text[k]

    while i < n:
        two = text[i:i + 2]
        c = text[i]
        if kind != "css" and two == "//" and not (kind != "rust" and i and text[i - 1] == ":"):
            j = text.find("\n", i); j = n if j < 0 else j
            blank(i, j, True); i = j; continue
        if two == "/*":
            depth, j = 1, i + 2
            while j < n and depth:
                if text[j:j + 2] == "/*" and kind == "rust": depth += 1; j += 2
                elif text[j:j + 2] == "*/": depth -= 1; j += 2
                else: j += 1
            blank(i, j, True); i = j; continue
        if kind == "rust":
            raw = re.compile(r'b?r(#*)"').match(text, i) if c in "br" and not (i and (text[i - 1].isalnum() or text[i - 1] == "_")) else None
            if raw:
                end = text.find('"' + raw.group(1), raw.end()); end = n if end < 0 else end + 1 + len(raw.group(1))
                blank(raw.end(), end - 1 - len(raw.group(1))); i = end; continue
            if c == "'":
                char = re.compile(r"'(\\u\{[^}]*\}|\\x..|\\.|[^\\'])'").match(text, i)
                if char: blank(i + 1, char.end() - 1); i = char.end(); continue
                i += 1; continue
        if c == '"' or (c in "'`" and kind != "rust"):
            j = i + 1
            while j < n and text[j] != c:
                if text[j] == "\\": j += 1
                elif c != "`" and kind != "rust" and text[j] == "\n": break   # an apostrophe in JSX text
                j += 1
            blank(i + 1, j); i = j + 1; continue
        i += 1
    return "".join(code), "".join(notes)


def mask_hash(text, python):
    if python:
        code, notes = text.split("\n"), [""] * (text.count("\n") + 1)
        try:
            for t in tokenize.generate_tokens(io.StringIO(text).readline):
                if t.type == tokenize.COMMENT:
                    notes[t.start[0] - 1] = t.string
                    code[t.start[0] - 1] = code[t.start[0] - 1][:t.start[1]]
        except (tokenize.TokenError, IndentationError):
            pass
        return "\n".join(code), "\n".join(notes)
    lines = text.split("\n")
    is_note = [l.lstrip().startswith("#") and not l.startswith("#!") for l in lines]
    return "\n".join("" if c else l for l, c in zip(lines, is_note)), "\n".join(l if c else "" for l, c in zip(lines, is_note))


def close(code, start):
    """The index after the brace that closes the one at start."""
    depth = 0
    for k in range(start, len(code)):
        if code[k] == "{": depth += 1
        elif code[k] == "}":
            depth -= 1
            if not depth: return k + 1
    return len(code)


def test_file(path):
    parts = path.split("/")
    return "tests" in parts or parts[0] == "journeys" or bool(re.search(r"\.(test|spec)\.|_test\.|(^|/)tests\.rs$", path))


class Source:
    def __init__(self, path):
        self.path, self.kind, self.text = path, KIND[os.path.splitext(path)[1]] if os.path.splitext(path)[1] in KIND else "shell", read(path)
        self.code, self.notes = mask_hash(self.text, self.kind == "python") if self.kind in ("python", "shell") else mask(self.text, self.kind)
        self.lines, self.raw = self.code.split("\n"), self.text.split("\n")
        self.in_test = [test_file(path)] * len(self.lines)
        if self.kind == "rust" and not self.in_test[0]:
            for m in re.finditer(r"#\[cfg\((?:test|all\(test[^\]]*)\)\]\s*(?:pub(?:\([^)]*\))?\s+)?(mod|fn|impl)[^;{]*([;{])", self.code):
                if m.group(2) == "{":
                    a, b = self.code.count("\n", 0, m.start()), self.code.count("\n", 0, close(self.code, m.end() - 1))
                    for k in range(a, b + 1): self.in_test[k] = True
        self.functions = []
        if self.kind == "rust":
            for m in re.finditer(r"\bfn\s+(\w+)", self.code):
                depth, k = 0, m.end()
                while k < len(self.code):
                    ch = self.code[k]
                    if ch in "([": depth += 1
                    elif ch in ")]": depth -= 1
                    elif ch == ";" and not depth: k = -1; break
                    elif ch == "{" and not depth: break
                    k += 1
                if k < 0 or k >= len(self.code): continue
                end = close(self.code, k)
                a, b = self.code.count("\n", 0, m.start()), self.code.count("\n", 0, end)
                self.functions.append((b - a + 1, m.group(1), a + 1, self.code[m.end():end], self.in_test[a]))
        elif self.kind in ("web", "js"):
            for m in re.finditer(r"(?:function\s+(\w+)\s*(?:<[^>]*>)?\([^;]*?\)\s*(?::[^{;]*)?|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\([^;]*?\)\s*(?::[^{;=]*)?=>\s*)\{", self.code):
                end = close(self.code, m.end() - 1)
                a, b = self.code.count("\n", 0, m.start()), self.code.count("\n", 0, end)
                self.functions.append((b - a + 1, m.group(1) or m.group(2), a + 1, self.code[m.start():end], self.in_test[a]))

    def count(self):
        out = collections.Counter()
        for line, note, raw, test in zip(self.lines, self.notes.split("\n"), self.raw, self.in_test):
            if line.strip(): out["test" if test else "code"] += 1
            elif note.strip(): out["comment"] += 1
            elif not raw.strip(): out["blank"] += 1
            out["comment_words"] += len(re.findall(r"\w[\w'-]*", note))
        return out


def folder(path):
    parts = path.split("/")
    if parts[0] in ("crates", "docs", "packs", "contracts", "runners", "extensions", "web"): return "/".join(parts[:2]) if len(parts) > 2 else parts[0]
    return parts[0] if len(parts) > 1 else "."


def repeated(sources, tests):
    """Lines that stand in a run of BLOCK or more code lines found again elsewhere."""
    seen, rows = collections.defaultdict(list), {}
    for s in sources:
        rows[s.path] = kept = [(k, re.sub(r"\s+", " ", s.raw[k].strip())) for k, line in enumerate(s.lines)
                               if line.strip() and s.in_test[k] == tests and not re.match(r"\s*(use |import |pub use |mod )", line)]
        for a in range(len(kept) - BLOCK + 1):
            window = tuple(t for _, t in kept[a:a + BLOCK])
            if sum(len(t) > 3 for t in window) >= BLOCK - 3: seen[window].append((s.path, a))
    marked, starts = collections.defaultdict(set), []
    for places in seen.values():
        if len(places) > 1:
            for path, a in places: marked[path].update(range(a, a + BLOCK))
    for path, hits in marked.items():
        order = sorted(hits); a = 0
        for k in range(1, len(order) + 1):
            if k == len(order) or order[k] != order[k - 1] + 1:
                run = order[a:k]; first = rows[path][run[0]][0]
                window = tuple(t for _, t in rows[path][run[0]:run[0] + BLOCK])
                others = sorted({f"{p}:{rows[p][b][0] + 1}" for p, b in seen.get(window, []) if (p, b) != (path, run[0])})
                starts.append((len(run), f"{path}:{first + 1}", others[:4])); a = k
    return sum(len(v) for v in marked.values()), sorted(starts, reverse=True)


def main():
    sources = [Source(f) for f in FILES if os.path.splitext(f)[1] in KIND or f in ("containers/check", "scripts/check")]
    want = sys.argv[1] if len(sys.argv) > 1 else ""
    rust = [s for s in sources if s.kind == "rust"]
    if want == "--comments":
        for s in sources:
            if s.path.startswith(sys.argv[2]):
                for k, note in enumerate(s.notes.split("\n")):
                    if note.strip(): print(f"{s.path}:{k + 1}: {note.strip()}")
        return
    if want == "--unused":
        words = {"live": collections.Counter(), "test": collections.Counter()}
        for s in rust:
            for line, test in zip(s.lines, s.in_test):
                words["test" if test else "live"].update(re.findall(r"\w+", line))
        for s in rust:
            for k, line in enumerate(s.lines):
                m = re.search(r"\bpub(?:\([^)]*\))?\s+(?:const\s+|async\s+)*(fn|struct|enum|const|static|type|trait)\s+(\w+)", line) or re.match(r"\s+pub(?:\([^)]*\))?\s+()(\w+):", line)
                if m and not s.in_test[k] and words["live"][m.group(2)] == 1:
                    print(f"{'tests only' if words['test'][m.group(2)] else 'nothing   '} {s.path}:{k + 1} {m.group(1) or 'field'} {m.group(2)}")
        return
    if want == "--similar":
        found = []
        for s in rust:
            for size, name, line, body, test in s.functions:
                if size >= 6:
                    t = [("i" if re.match(r"[a-z_]\w*$", w) and w not in ("let", "match", "if", "for", "return", "self", "mut", "ref", "else", "in") else w) for w in re.findall(r"\w+|[^\w\s\u0001]", body)]
                    full = re.findall(r"\w+", body)
                    found.append((size, name, f"{s.path}:{line}", test, collections.Counter(zip(t, t[1:], t[2:], t[3:])), collections.Counter(full)))
        found.sort(key=lambda f: -f[0])
        def same(a, b):
            both = sum((a & b).values()); return 2 * both / max(1, sum(a.values()) + sum(b.values()))
        for i, a in enumerate(found):
            for b in found[i + 1:]:
                if b[0] < a[0] * .7: break
                if a[3] == b[3] and same(a[5], b[5]) > .7 and same(a[4], b[4]) > .8:
                    print(f"{a[0]:4} {'test' if a[3] else 'live'} {a[2]} {a[1]}  ~  {b[2]} {b[1]}")
        return
    by, langs = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
    for s in sources:
        c = s.count(); c["files"] = 1
        by[folder(s.path)].update(c); langs[s.kind].update(c)
    words = collections.Counter(); data = collections.Counter()
    for f in FILES:
        if f.endswith(".md"): words[folder(f)] += len(read(f).split()); by[folder(f)]["doc_words"] += len(read(f).split())
        elif f.endswith((".json", ".jsonl", ".yaml", ".toml", ".sql", ".html")): data[folder(f)] += read(f).count("\n")
    total = sum(by.values(), collections.Counter())
    dup = {}
    for kind in ("rust", "web"):
        group = [s for s in sources if s.kind == kind]
        for tests in (False, True): dup[f"{kind} {'tests' if tests else 'code'}"] = repeated(group, tests)
    functions = sorted(((f[0], f"{s.path}:{f[2]}", f[1], f[4]) for s in sources for f in s.functions), reverse=True)
    lock = re.findall(r'^name = "(.+)"', read("Cargo.lock"), re.M)
    page = json.loads(read("web/package.json"))
    result = {
        "revision": subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True).strip(),
        "total": total, "folders": by, "languages": langs, "data_lines": data,
        "functions": {"count": len(functions), f"over_{LONG_FN}": sum(f[0] > LONG_FN and not f[3] for f in functions), "longest": [f[:3] for f in functions if not f[3]][:15], "longest_tests": [f[:3] for f in functions if f[3]][:10]},
        "files": sorted(((sum(1 for l, t in zip(s.lines, s.in_test) if l.strip() and not t), s.path) for s in sources), reverse=True)[:20],
        "repeated": {k: {"lines": v[0], "largest": v[1][:12]} for k, v in dup.items()},
        "dependencies": {"cargo_lock": len(lock), "npm_direct": len(page.get("dependencies", {})), "npm_dev": len(page.get("devDependencies", {}))},
    }
    if want == "--json": print(json.dumps(result, indent=1)); return
    print(f"revision {result['revision']}\n{'folder':28}{'files':>6}{'code':>8}{'tests':>8}{'comment':>8}{'cmt words':>10}{'doc words':>10}{'data':>8}")
    for name, c in sorted(by.items()) + [("TOTAL", total)] + [(f"[{k}]", v) for k, v in langs.items()]:
        print(f"{name:28}{c['files']:6}{c['code']:8}{c['test']:8}{c['comment']:8}{c['comment_words']:10}{c['doc_words']:10}{data.get(name, 0) if name != 'TOTAL' else sum(data.values()):8}")
    print(f"\nfunctions {len(functions)}, over {LONG_FN} lines outside tests: {result['functions'][f'over_{LONG_FN}']}")
    for size, place, name in result["functions"]["longest"]: print(f"{size:6} {place} {name}")
    print("longest files, code lines without tests")
    for size, path in result["files"]: print(f"{size:6} {path}")
    for k, v in dup.items():
        print(f"repeated in {k}: {v[0]} lines")
        for size, place, others in v[1][:12]: print(f"{size:6} {place}  =  {', '.join(others)}")
    print("dependencies", result["dependencies"])


main()
