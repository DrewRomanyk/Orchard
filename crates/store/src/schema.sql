CREATE TABLE IF NOT EXISTS designs (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    PRIMARY KEY (space, task)
) STRICT;

CREATE TABLE IF NOT EXISTS implementation_requests (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    revision INTEGER NOT NULL,
    actor TEXT NOT NULL,
    command TEXT NOT NULL,
    acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
    UNIQUE (space, command),
    UNIQUE (space, task, revision),
    FOREIGN KEY (space, task) REFERENCES designs (space, task)
) STRICT;

-- Sequence numbers are cursors, so they are never reused. SQLite commits writers one at a
-- time, which keeps commit order equal to sequence order. Another backend must ensure that.
CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    connection TEXT,
    delivery TEXT,
    artifact TEXT NOT NULL,
    kind TEXT NOT NULL,
    revision TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    required INTEGER NOT NULL CHECK (required IN (0, 1)),
    author TEXT NOT NULL DEFAULT '',
    UNIQUE (space, seq),
    UNIQUE (space, connection, delivery),
    CHECK ((connection IS NULL) = (delivery IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS events_by_artifact ON events (space, artifact, seq);

CREATE TABLE IF NOT EXISTS heads (
    space TEXT NOT NULL,
    artifact TEXT NOT NULL,
    revision TEXT NOT NULL CHECK (revision <> '' AND revision NOT GLOB '*[^A-Za-z0-9._/-]*'),
    version INTEGER NOT NULL CHECK (version > 0),
    PRIMARY KEY (space, artifact)
) STRICT;

CREATE TABLE IF NOT EXISTS subscriptions (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    artifact TEXT NOT NULL,
    kind TEXT NOT NULL,
    required_only INTEGER NOT NULL CHECK (required_only IN (0, 1)),
    PRIMARY KEY (space, artifact, phase, kind, required_only)
) STRICT;

-- A phase has one worker. A fenced worker keeps its place until someone replaces it.
CREATE TABLE IF NOT EXISTS workers (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation > 0),
    state TEXT NOT NULL CHECK (state IN ('active', 'fenced', 'replaced')),
    automatic INTEGER NOT NULL CHECK (automatic IN (0, 1)),
    own_logins INTEGER NOT NULL CHECK (own_logins IN (0, 1)),
    stopped INTEGER NOT NULL DEFAULT 0 CHECK (stopped IN (0, 1)),
    reviewed_by TEXT,
    PRIMARY KEY (space, phase, generation),
    CHECK (stopped = 0 OR state <> 'active'),
    CHECK (reviewed_by IS NULL OR (stopped = 1 AND trim(reviewed_by, ' ' || char(9, 10, 13)) <> ''))
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_worker ON workers (space, phase) WHERE state <> 'replaced';

-- `files` names a frozen copy of the workspace, such as a commit. `handled` is a sorted list of
-- delivery IDs, kept so that a repeated save can be recognized.
CREATE TABLE IF NOT EXISTS saves (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    number INTEGER NOT NULL CHECK (number > 0),
    generation INTEGER NOT NULL,
    files TEXT NOT NULL,
    handled TEXT NOT NULL,
    PRIMARY KEY (space, phase, number),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE IF NOT EXISTS deliveries (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    seq INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('held', 'pending', 'leased', 'done')),
    generation INTEGER,
    -- A worker took this comment without a tap. A tap clears it.
    automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
    UNIQUE (space, phase, seq),
    CHECK ((generation IS NOT NULL) = (state IN ('leased', 'done'))),
    FOREIGN KEY (space, seq) REFERENCES events (space, seq),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

-- One row each time a worker took new comments without a tap. `at` is the latest event then.
CREATE TABLE IF NOT EXISTS automatic_batches (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    artifact TEXT NOT NULL,
    at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS grants (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (space, phase, kind)
) STRICT;

-- An action is its phase, kind and exact content, so a new worker that repeats it finds this row.
-- `sent` means it may have happened. Only an outcome moves it on.
CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('sent', 'landed', 'never_landed', 'abandoned')),
    receipt TEXT,
    UNIQUE (space, phase, kind, content),
    CHECK ((receipt IS NOT NULL) = (state = 'landed'))
) STRICT;

-- Whose comments may send themselves. Choosing covers what is written from then on.
-- Everyone is its own flag, so a missing name can never mean everyone.
CREATE TABLE IF NOT EXISTS chosen_people (
    space TEXT NOT NULL,
    connection TEXT NOT NULL,
    author TEXT NOT NULL,
    everyone INTEGER NOT NULL CHECK (everyone IN (0, 1)),
    since INTEGER NOT NULL,
    PRIMARY KEY (space, connection, author),
    CHECK (everyone = 1 OR trim(author, ' ' || char(9, 10, 13)) <> '')
) STRICT;

CREATE VIEW IF NOT EXISTS chosen_events AS
SELECT e.space, e.seq FROM events e WHERE trim(e.author, ' ' || char(9, 10, 13)) <> '' AND EXISTS (
    SELECT 1 FROM chosen_people p WHERE p.space = e.space AND p.connection = e.connection
    AND (p.everyone = 1 OR p.author = e.author) AND e.seq > p.since);

-- When each artifact last got a commit it never had before. The first head the Host reads is
-- not news, and neither is a force push back to an old one.
CREATE VIEW IF NOT EXISTS new_commits AS
SELECT h.space, h.artifact, max(h.seq) AS seq FROM events h
WHERE h.kind = 'head_changed'
AND EXISTS (SELECT 1 FROM events o WHERE o.space = h.space AND o.artifact = h.artifact
    AND o.kind = h.kind AND o.seq < h.seq)
AND NOT EXISTS (SELECT 1 FROM events o WHERE o.space = h.space AND o.artifact = h.artifact
    AND o.kind = h.kind AND o.seq < h.seq AND o.revision = h.revision)
GROUP BY h.space, h.artifact;
