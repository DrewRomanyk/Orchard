-- Definitions shared by the five early schemas in go-back.rs, taken from sqlite_master.
CREATE TABLE designs (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    PRIMARY KEY (space, task)
) STRICT;

CREATE TABLE implementation_requests (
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

CREATE TABLE events (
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
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (space, seq),
    UNIQUE (space, connection, delivery),
    CHECK ((connection IS NULL) = (delivery IS NULL))
) STRICT;

CREATE INDEX events_by_artifact ON events (space, artifact, seq);

CREATE TABLE heads (
    space TEXT NOT NULL,
    artifact TEXT NOT NULL,
    revision TEXT NOT NULL CHECK (revision <> '' AND revision NOT GLOB '*[^A-Za-z0-9._/-]*'),
    version INTEGER NOT NULL CHECK (version > 0),
    PRIMARY KEY (space, artifact)
) STRICT;

CREATE TABLE subscriptions (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    artifact TEXT NOT NULL,
    kind TEXT NOT NULL,
    required_only INTEGER NOT NULL CHECK (required_only IN (0, 1)),
    PRIMARY KEY (space, artifact, phase, kind, required_only)
) STRICT;

CREATE TABLE ids (
    only INTEGER PRIMARY KEY CHECK (only = 1),
    last INTEGER NOT NULL
) STRICT;

CREATE TABLE commands (
    space TEXT NOT NULL,
    request TEXT NOT NULL CHECK (request <> ''),
    owner TEXT NOT NULL CHECK (trim(owner, ' ' || char(9, 10, 13)) <> ''),
    what TEXT NOT NULL,
    about TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, request)
) STRICT;

CREATE TABLE accounts (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('stand_in', 'codex', 'antigravity', 'claude')),
    budget TEXT NOT NULL DEFAULT 'not_set' CHECK (budget IN ('not_set', 'no_limit', 'left', 'spent')),
    balanced INTEGER NOT NULL DEFAULT 0 CHECK (balanced IN (0, 1)),
    PRIMARY KEY (space, id)
) STRICT;

CREATE TABLE tasks (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    project TEXT NOT NULL,
    title TEXT NOT NULL,
    outcome TEXT NOT NULL,
    workflow TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
    PRIMARY KEY (space, id),
    UNIQUE (space, id, project),
    FOREIGN KEY (space, project) REFERENCES projects (space, id)
) STRICT;

CREATE TABLE phases (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    project TEXT NOT NULL,
    task TEXT,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    proof TEXT NOT NULL,
    read_only INTEGER NOT NULL CHECK (read_only IN (0, 1)),
    skills TEXT NOT NULL CHECK (json_valid(skills)),
    redo_after INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (space, id),
    UNIQUE (space, task, position),
    FOREIGN KEY (space, project) REFERENCES projects (space, id),
    FOREIGN KEY (space, task, project) REFERENCES tasks (space, id, project),
    CHECK ((task IS NULL) = (position = 0))
) STRICT;

CREATE UNIQUE INDEX one_lead ON phases (space, project) WHERE task IS NULL;

CREATE TABLE revisions (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    number INTEGER NOT NULL CHECK (number > 0),
    text TEXT NOT NULL,
    author TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, task, number),
    FOREIGN KEY (space, task) REFERENCES tasks (space, id)
) STRICT;

CREATE TABLE publications (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    number INTEGER NOT NULL CHECK (number > 0),
    revision INTEGER NOT NULL,
    by TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, task, number),
    FOREIGN KEY (space, task, revision) REFERENCES revisions (space, task, number)
) STRICT;

CREATE TABLE workers (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation > 0),
    state TEXT NOT NULL CHECK (state IN ('active', 'fenced', 'replaced')),
    automatic INTEGER NOT NULL CHECK (automatic IN (0, 1)),
    own_logins INTEGER NOT NULL CHECK (own_logins IN (0, 1)),
    stopped INTEGER NOT NULL DEFAULT 0 CHECK (stopped IN (0, 1)),
    reviewed_by TEXT,
    PRIMARY KEY (space, phase, generation),
    FOREIGN KEY (space, phase) REFERENCES phases (space, id),
    CHECK (stopped = 0 OR state <> 'active'),
    CHECK (reviewed_by IS NULL OR (stopped = 1 AND trim(reviewed_by, ' ' || char(9, 10, 13)) <> ''))
) STRICT;

CREATE UNIQUE INDEX one_worker ON workers (space, phase) WHERE state <> 'replaced';

CREATE TABLE saves (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    number INTEGER NOT NULL CHECK (number > 0),
    generation INTEGER NOT NULL,
    files TEXT NOT NULL,
    handled TEXT NOT NULL,
    note TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, phase, number),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE deliveries (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    seq INTEGER NOT NULL,
    -- A question is withdrawn if it was answered or moved before the Lead took it.
    state TEXT NOT NULL CHECK (state IN ('held', 'pending', 'leased', 'done', 'withdrawn')),
    generation INTEGER,
    -- A worker took this comment without a tap. A tap clears it.
    automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
    UNIQUE (space, phase, seq),
    CHECK ((generation IS NOT NULL) = (state IN ('leased', 'done'))),
    FOREIGN KEY (space, seq) REFERENCES events (space, seq),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE automatic_batches (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    artifact TEXT NOT NULL,
    at INTEGER NOT NULL
) STRICT;

CREATE TABLE grants (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (space, phase, kind)
) STRICT;

CREATE TABLE actions (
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

CREATE TABLE chosen_people (
    space TEXT NOT NULL,
    connection TEXT NOT NULL,
    author TEXT NOT NULL,
    everyone INTEGER NOT NULL CHECK (everyone IN (0, 1)),
    since INTEGER NOT NULL,
    PRIMARY KEY (space, connection, author),
    CHECK (everyone = 1 OR trim(author, ' ' || char(9, 10, 13)) <> '')
) STRICT;

CREATE VIEW chosen_events AS
SELECT e.space, e.seq FROM events e WHERE trim(e.author, ' ' || char(9, 10, 13)) <> '' AND EXISTS (
    SELECT 1 FROM chosen_people p WHERE p.space = e.space AND p.connection = e.connection
    AND (p.everyone = 1 OR p.author = e.author) AND e.seq > p.since);

CREATE VIEW new_commits AS
SELECT h.space, h.artifact, max(h.seq) AS seq FROM events h
WHERE h.kind = 'head_changed'
AND EXISTS (SELECT 1 FROM events o WHERE o.space = h.space AND o.artifact = h.artifact
    AND o.kind = h.kind AND o.seq < h.seq)
AND NOT EXISTS (SELECT 1 FROM events o WHERE o.space = h.space AND o.artifact = h.artifact
    AND o.kind = h.kind AND o.seq < h.seq AND o.revision = h.revision)
GROUP BY h.space, h.artifact;

CREATE TABLE runs (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    account TEXT NOT NULL,
    publication INTEGER NOT NULL,
    base TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    process_group INTEGER,
    process_started TEXT,
    ended_at TEXT,
    ending TEXT CHECK (ending IN ('finished', 'asked', 'stopped', 'failed', 'lost')),
    detail TEXT NOT NULL DEFAULT '',
    -- When a usage limit resets, in Unix seconds.
    limited_until INTEGER,
    owner_stopped INTEGER NOT NULL DEFAULT 0 CHECK (owner_stopped IN (0, 1)),
    aside_files INTEGER CHECK (aside_files >= 0),
    aside_ref TEXT,
    PRIMARY KEY (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation),
    FOREIGN KEY (space, account) REFERENCES accounts (space, id),
    CHECK ((ended_at IS NULL) = (ending IS NULL)),
    CHECK ((process_group IS NULL) = (process_started IS NULL)),
    CHECK ((aside_ref IS NOT NULL) = (coalesce(aside_files, 0) > 0))
) STRICT;

CREATE TABLE log_lines (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    n INTEGER NOT NULL CHECK (n > 0),
    generation INTEGER NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    kind TEXT NOT NULL CHECK (kind IN ('said', 'ran', 'edited', 'orchard', 'problem')),
    text TEXT NOT NULL,
    PRIMARY KEY (space, phase, n),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE evidence (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    save INTEGER NOT NULL,
    claim TEXT NOT NULL,
    method TEXT NOT NULL,
    observed TEXT NOT NULL,
    UNIQUE (space, phase, save, claim, method, observed),
    FOREIGN KEY (space, phase, save) REFERENCES saves (space, phase, number)
) STRICT;

CREATE TABLE checks (
    space TEXT NOT NULL,
    project TEXT NOT NULL,
    files TEXT NOT NULL,
    name TEXT NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN
        ('waiting', 'running', 'pass', 'fail', 'cancelled', 'skipped', 'unknown')),
    output TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (space, project, files, name),
    FOREIGN KEY (space, project) REFERENCES projects (space, id)
) STRICT;

CREATE TABLE results (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    save INTEGER NOT NULL,
    files TEXT NOT NULL,
    publication INTEGER NOT NULL,
    summary TEXT NOT NULL,
    gaps TEXT NOT NULL CHECK (json_valid(gaps)),
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    decision TEXT CHECK (decision IN ('accepted', 'sent_back')),
    decided_by TEXT,
    decided_at TEXT,
    note TEXT NOT NULL DEFAULT '',
    despite_checks INTEGER NOT NULL DEFAULT 0 CHECK (despite_checks IN (0, 1)),
    superseded INTEGER NOT NULL DEFAULT 0 CHECK (superseded IN (0, 1)),
    PRIMARY KEY (space, id),
    -- Finishing ends the run, so a worker has at most one result.
    UNIQUE (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation),
    FOREIGN KEY (space, phase, save) REFERENCES saves (space, phase, number),
    CHECK ((decision IS NULL) = (decided_by IS NULL) AND (decision IS NULL) = (decided_at IS NULL)),
    CHECK (decision IS NOT 'sent_back' OR note <> '')
) STRICT;

CREATE UNIQUE INDEX one_accepted ON results (space, phase)
WHERE decision = 'accepted' AND superseded = 0;

CREATE TABLE requests (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    task TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    publication INTEGER NOT NULL,
    kind TEXT NOT NULL,
    blocking INTEGER NOT NULL CHECK (blocking IN (0, 1)),
    requested_scope TEXT,
    section TEXT,
    content TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'closed')),
    closed_by INTEGER,
    with_lead INTEGER NOT NULL CHECK (with_lead IN (0, 1)),
    lead_deadline INTEGER,
    lead_by_owner INTEGER NOT NULL DEFAULT 0 CHECK (lead_by_owner IN (0, 1)),
    owner_because TEXT,
    lead_note TEXT,
    asked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, id),
    -- Asking ends the run, so a worker asks at most once.
    UNIQUE (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation),
    FOREIGN KEY (space, task, publication) REFERENCES publications (space, task, number),
    CHECK (state = 'closed' OR closed_by IS NULL),
    CHECK (with_lead = 0 OR lead_deadline IS NOT NULL)
) STRICT;

CREATE INDEX requests_by_task ON requests (space, task);

CREATE TABLE wordings (
    space TEXT NOT NULL,
    request TEXT NOT NULL,
    number INTEGER NOT NULL CHECK (number > 0),
    version INTEGER NOT NULL,
    by_lead INTEGER NOT NULL CHECK (by_lead IN (0, 1)),
    goal TEXT NOT NULL,
    situation TEXT NOT NULL,
    ask TEXT NOT NULL,
    safe_default TEXT NOT NULL,
    recommendation TEXT,
    can_continue TEXT,
    attempts TEXT NOT NULL CHECK (json_valid(attempts)),
    PRIMARY KEY (space, request, number),
    FOREIGN KEY (space, request) REFERENCES requests (space, id)
) STRICT;

CREATE TABLE responses (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    request TEXT NOT NULL,
    wording INTEGER NOT NULL,
    position INTEGER NOT NULL,
    label TEXT NOT NULL,
    consequence TEXT NOT NULL,
    PRIMARY KEY (space, id),
    UNIQUE (space, request, wording, position),
    FOREIGN KEY (space, request, wording) REFERENCES wordings (space, request, number)
) STRICT;

CREATE TABLE answers (
    space TEXT NOT NULL,
    request TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('decision', 'interpretation')),
    version INTEGER NOT NULL,
    wording INTEGER NOT NULL,
    publication INTEGER NOT NULL,
    response TEXT,
    label TEXT NOT NULL,
    note TEXT NOT NULL,
    basis TEXT NOT NULL,
    by TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, request, kind),
    FOREIGN KEY (space, request, wording) REFERENCES wordings (space, request, number),
    FOREIGN KEY (space, response) REFERENCES responses (space, id),
    CHECK (response IS NOT NULL OR note <> ''),
    CHECK ((kind = 'interpretation') = (basis <> ''))
) STRICT;

CREATE TABLE worker_sessions (
    hash TEXT PRIMARY KEY CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    UNIQUE (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE VIEW current_saves AS
SELECT s.* FROM saves s JOIN phases p ON p.space = s.space AND p.id = s.phase
WHERE s.generation > p.redo_after;

CREATE VIEW phase_facts AS
SELECT p.space, p.id AS phase, p.project, p.task, p.position, p.redo_after,
    (SELECT coalesce(max(b.number), 0) FROM publications b
        WHERE b.space = p.space AND b.task = p.task) AS publication,
    (SELECT r.files FROM phases q JOIN results r ON r.space = q.space AND r.phase = q.id
        WHERE q.space = p.space AND q.task = p.task AND q.position = p.position - 1
        AND r.decision = 'accepted' AND r.superseded = 0) AS base,
    (SELECT max(w.generation) FROM workers w
        WHERE w.space = p.space AND w.phase = p.id) AS generation,
    EXISTS (SELECT 1 FROM workers w WHERE w.space = p.space AND w.phase = p.id
        AND w.state = 'active') AS active,
    (SELECT max(s.number) FROM current_saves s
        WHERE s.space = p.space AND s.phase = p.id) AS save,
    (SELECT s.files FROM current_saves s WHERE s.space = p.space AND s.phase = p.id
        ORDER BY s.number DESC LIMIT 1) AS files,
    (SELECT n.base FROM runs n WHERE n.space = p.space AND n.phase = p.id
        AND n.generation > p.redo_after ORDER BY n.generation LIMIT 1) AS started_from,
    EXISTS (SELECT 1 FROM results r WHERE r.space = p.space AND r.phase = p.id
        AND r.decision = 'accepted' AND r.superseded = 0) AS accepted,
    EXISTS (SELECT 1 FROM results r WHERE r.space = p.space AND r.phase = p.id
        AND r.decision IS NULL AND r.superseded = 0 AND r.publication = (SELECT max(b.number)
            FROM publications b WHERE b.space = p.space AND b.task = p.task)) AS proposed,
    EXISTS (SELECT 1 FROM requests q WHERE q.space = p.space AND q.phase = p.id
        AND q.state = 'open') AS open_question,
    EXISTS (SELECT 1 FROM deliveries d JOIN events e ON e.space = d.space AND e.seq = d.seq
        WHERE d.space = p.space AND d.phase = p.id AND d.state IN ('pending', 'leased')
        AND e.kind IN ('decision', 'interpretation', 'note', 'design')) AS has_message
FROM phases p;

CREATE TABLE changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    project TEXT NOT NULL DEFAULT '',
    task TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK (project = '' OR task = '')
) STRICT;

CREATE INDEX changes_by_task ON changes (space, task, project);

CREATE TRIGGER only_the_latest_change AFTER INSERT ON changes BEGIN
    DELETE FROM changes WHERE space = new.space AND task = new.task AND project = new.project
        AND seq < new.seq;
END;

CREATE TRIGGER accounts_insert AFTER INSERT ON accounts BEGIN
    INSERT INTO changes (space) VALUES (new.space);
END;

CREATE TRIGGER accounts_update AFTER UPDATE ON accounts BEGIN
    INSERT INTO changes (space) VALUES (new.space);
END;

CREATE TRIGGER tasks_insert AFTER INSERT ON tasks BEGIN
    INSERT INTO changes (space, task) VALUES (new.space, new.id);
    INSERT INTO changes (space, project) VALUES (new.space, new.project);
END;

CREATE TRIGGER revisions_insert AFTER INSERT ON revisions BEGIN
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE TRIGGER publications_insert AFTER INSERT ON publications BEGIN
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE TRIGGER requests_insert AFTER INSERT ON requests BEGIN
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE TRIGGER requests_update AFTER UPDATE ON requests BEGIN
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE VIEW phase_owners AS
SELECT space, id AS phase, iif(task IS NULL, project, '') AS project, coalesce(task, '') AS task
FROM phases;

CREATE TRIGGER workers_insert AFTER INSERT ON workers BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER workers_update AFTER UPDATE ON workers BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER runs_insert AFTER INSERT ON runs BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER runs_update AFTER UPDATE ON runs BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER saves_insert AFTER INSERT ON saves BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER deliveries_insert AFTER INSERT ON deliveries BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER deliveries_update AFTER UPDATE ON deliveries BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER actions_insert AFTER INSERT ON actions BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER actions_update AFTER UPDATE ON actions BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER evidence_insert AFTER INSERT ON evidence BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER results_insert AFTER INSERT ON results BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER log_lines_insert AFTER INSERT ON log_lines BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
END;

CREATE TRIGGER results_update AFTER UPDATE ON results BEGIN
    INSERT INTO changes (space, project, task) SELECT space, project, task
        FROM phase_owners WHERE space = new.space AND phase = new.phase;
    INSERT INTO changes (space, project) SELECT space, project FROM phases
        WHERE space = new.space AND id = new.phase;
END;

CREATE TRIGGER checks_update AFTER UPDATE ON checks BEGIN
    INSERT INTO changes (space, task) SELECT DISTINCT p.space, p.task FROM phases p
        JOIN saves s ON s.space = p.space AND s.phase = p.id
        WHERE p.space = new.space AND p.project = new.project AND s.files = new.files
        AND p.task IS NOT NULL;
END;

CREATE TABLE calls (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    call TEXT NOT NULL CHECK (call <> ''),
    tool TEXT NOT NULL,
    extra TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extra)),
    save INTEGER,
    result TEXT,
    request TEXT,
    feedback TEXT,
    PRIMARY KEY (space, phase, generation, call),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation),
    FOREIGN KEY (space, phase, save) REFERENCES saves (space, phase, number),
    FOREIGN KEY (space, result) REFERENCES results (space, id),
    FOREIGN KEY (space, request) REFERENCES requests (space, id)
) STRICT;

CREATE TRIGGER calls_save AFTER INSERT ON saves BEGIN
    UPDATE calls SET save=new.number WHERE space=new.space AND phase=new.phase
        AND generation=new.generation AND save IS NULL AND request IS NULL AND feedback IS NULL
        AND tool IN ('save_progress','request_help','finish_phase','finish');
END;

CREATE TRIGGER calls_evidence AFTER INSERT ON evidence BEGIN
    UPDATE calls SET save=new.save WHERE space=new.space AND phase=new.phase
        AND save IS NULL AND tool='attach_evidence'
        AND generation=(SELECT max(generation) FROM workers
            WHERE space=new.space AND phase=new.phase);
END;

CREATE TRIGGER calls_result AFTER INSERT ON results BEGIN
    UPDATE calls SET result=new.id WHERE space=new.space AND phase=new.phase
        AND generation=new.generation AND save=new.save AND tool='finish_phase';
END;

CREATE TRIGGER calls_question AFTER INSERT ON requests BEGIN
    UPDATE calls SET request=new.id WHERE space=new.space AND phase=new.phase
        AND generation=new.generation AND request IS NULL AND tool='request_help';
END;

CREATE VIEW lead_calls AS
SELECT c.*, r.id AS about FROM requests r
JOIN tasks t ON t.space=r.space AND t.id=r.task
JOIN phases p ON p.space=t.space AND p.project=t.project AND p.task IS NULL
JOIN workers w ON w.space=p.space AND w.phase=p.id AND w.state='active'
JOIN calls c ON c.space=w.space AND c.phase=w.phase AND c.generation=w.generation
WHERE c.request IS NULL AND c.tool IN ('answer_question','pass_up');

CREATE TRIGGER calls_answer AFTER INSERT ON answers
WHEN new.kind='interpretation' BEGIN
    UPDATE calls SET request=new.request WHERE rowid IN (SELECT c.rowid FROM calls c
        JOIN lead_calls l USING(space,phase,generation,call)
        WHERE l.space=new.space AND l.about=new.request AND l.tool='answer_question');
END;

CREATE TRIGGER calls_pass_up AFTER UPDATE OF lead_note ON requests
WHEN new.lead_note IS NOT NULL AND old.with_lead=1 AND new.with_lead=0 BEGIN
    UPDATE calls SET request=new.id WHERE rowid IN (SELECT c.rowid FROM calls c
        JOIN lead_calls l USING(space,phase,generation,call)
        WHERE l.space=new.space AND l.about=new.id AND l.tool='pass_up');
END;

CREATE TABLE reached (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    PRIMARY KEY (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE feedback (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    content TEXT NOT NULL CHECK (json_valid(content)),
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (space, id),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TABLE left_running (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    process INTEGER NOT NULL,
    started TEXT NOT NULL,
    PRIMARY KEY (space, phase, generation, process, started),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;
