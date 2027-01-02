from pathlib import Path
import os, sys

assert Path.cwd() in [Path(os.environ["D"]) / name for name in ("src", "small", "bz")]
scenario = sys.argv[1]
base = Path(os.environ['ROOT'])
rust = 'crates/host/src/types.rs'
web = 'web/src/talk/steps.ts'
lib = 'crates/store/src/lib.rs'
sql = 'crates/store/src/schema.sql'
fixture = 'contracts/waits/cases.json'
files = {p: (base/p).read_text() for p in [rust, web, lib, sql, fixture]}

def edit(p, old, new):
    assert files[p].count(old) == 1
    files[p] = files[p].replace(old, new)

if scenario in ('contract', 'both', 'bad-contract'):
    new = 'The owner wrote to you and waits for an answer.' if scenario == 'bad-contract' else 'There is an unread message.'
    edit(rust, 'A message came for you that you have not read.', new)
if scenario in ('web', 'both'):
    edit(web, 'answer?.includes(refusal)', 'answer?.includes(refusal.trimEnd().replace(/^There is /, "Here is "))')
if scenario in ('bad-web', 'redbase'):
    edit(web, 'const NEWEST = 5;', 'const NEWEST = 4;')
if scenario in ('migration', 'bad-migration'):
    edit(lib, 'VERSION: i64 = 117;', 'VERSION: i64 = 118;')
    column = 'missing_column' if scenario == 'bad-migration' else 'revision'
    files[sql] += f'\nCREATE INDEX IF NOT EXISTS events_by_revision ON events (space, {column}, seq);\n'
if scenario == 'scan':
    files[rust] += '\n#[allow(dead_code)]\nfn extra_use() { let _ = "review_rights"; }\n'
if scenario == 'delete':
    files[fixture] = None
for name, value in files.items():
    path = Path(name)
    if value is None:
        path.unlink(missing_ok=True)
    elif not path.exists() or path.read_text() != value:
        path.write_text(value)
