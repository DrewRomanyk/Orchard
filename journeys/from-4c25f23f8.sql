-- The rest of schema.sql and host.sql at 4c25f23f8, with its data number.
CREATE TABLE projects (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    repo TEXT NOT NULL,
    git TEXT NOT NULL,
    base TEXT NOT NULL,
    checks TEXT NOT NULL CHECK (json_valid(checks)),
    lead_account TEXT,
    lead_starts_itself INTEGER NOT NULL DEFAULT 0 CHECK (lead_starts_itself IN (0, 1)),
    lead_questions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (space, id),
    FOREIGN KEY (space, lead_account) REFERENCES accounts (space, id),
    CHECK (lead_account IS NOT NULL OR lead_starts_itself = 0)
) STRICT;

CREATE TABLE run_deadlines (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES runs (space, phase, generation)
) STRICT;

CREATE VIEW lead_queue AS
SELECT r.space, p.project, p.id AS lead, r.id AS request, r.lead_deadline AS deadline,
    max(d.seq) AS seq, d.state <> 'pending' AS taken
FROM requests r
JOIN tasks t ON t.space = r.space AND t.id = r.task
JOIN phases p ON p.space = r.space AND p.project = t.project AND p.task IS NULL
JOIN deliveries d ON d.space = r.space AND d.phase = p.id
JOIN events e ON e.space = d.space AND e.seq = d.seq AND e.kind = 'question' AND e.artifact = r.id
WHERE r.state = 'open' AND r.with_lead = 1
GROUP BY r.space, r.id;

CREATE VIEW attempt_saves AS
SELECT s.* FROM current_saves s WHERE NOT EXISTS (
    SELECT 1 FROM results r JOIN phases p ON p.space = r.space AND p.id = r.phase
    WHERE r.space = s.space AND r.phase = s.phase AND r.save >= s.number
    AND (r.superseded = 1 OR r.decision = 'sent_back' OR (r.decision IS NULL
        AND r.publication < (SELECT max(b.number) FROM publications b
            WHERE b.space = p.space AND b.task = p.task))));

CREATE TRIGGER projects_insert AFTER INSERT ON projects BEGIN
    INSERT INTO changes (space, project) VALUES (new.space, new.id);
END;

CREATE TRIGGER projects_update AFTER UPDATE OF lead_account, lead_starts_itself, lead_questions ON projects WHEN old.lead_account IS NOT new.lead_account OR old.lead_starts_itself <> new.lead_starts_itself
    OR old.lead_questions <> new.lead_questions BEGIN
    INSERT INTO changes (space, project) VALUES (new.space, new.id);
END;

CREATE TABLE clock (
    only INTEGER PRIMARY KEY CHECK (only = 1),
    last INTEGER NOT NULL
) STRICT;

CREATE TABLE plans (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0,
    flag TEXT CHECK (flag <> ''),
    flag_by_owner INTEGER NOT NULL DEFAULT 0 CHECK (flag_by_owner IN (0, 1)),
    flag_at INTEGER,
    announced TEXT,
    step TEXT,
    free INTEGER NOT NULL DEFAULT 0 CHECK (free IN (0, 1)),
    done INTEGER,
    PRIMARY KEY (space, task),
    FOREIGN KEY (space, task) REFERENCES tasks (space, id)
) STRICT;

CREATE TABLE waits (
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    place INTEGER NOT NULL,
    step TEXT NOT NULL,
    other TEXT NOT NULL CHECK (other <> task),
    until TEXT NOT NULL,
    why TEXT NOT NULL,
    by_owner INTEGER NOT NULL CHECK (by_owner IN (0, 1)),
    PRIMARY KEY (space, task, place),
    UNIQUE (space, task, step, other, until),
    FOREIGN KEY (space, task) REFERENCES plans (space, task),
    FOREIGN KEY (space, other) REFERENCES tasks (space, id)
) STRICT;

CREATE INDEX waits_by_other ON waits (space, other);

CREATE TABLE words (
    id INTEGER PRIMARY KEY,
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('repository', 'connector', 'owner')),
    name TEXT NOT NULL,
    point TEXT NOT NULL,
    reached INTEGER NOT NULL CHECK (reached IN (0, 1)),
    result TEXT NOT NULL,
    flag TEXT,
    at INTEGER NOT NULL,
    read_at INTEGER NOT NULL,
    fresh INTEGER NOT NULL DEFAULT 1 CHECK (fresh IN (0, 1)),
    on_for TEXT,
    proof TEXT NOT NULL,
    FOREIGN KEY (space, task) REFERENCES plans (space, task),
    FOREIGN KEY (space, result) REFERENCES results (space, id),
    CHECK ((source = 'repository') = (name = '')),
    CHECK (source <> 'repository' OR point = 'merged'),
    CHECK (source <> 'owner' OR fresh = 1),
    CHECK ((flag IS NULL) = (point = 'merged')),
    CHECK (on_for IS NULL OR point <> 'merged')
) STRICT;

CREATE INDEX words_by_task ON words (space, task);

CREATE TABLE news (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    space TEXT NOT NULL,
    says TEXT NOT NULL,
    at INTEGER NOT NULL
) STRICT;

CREATE TABLE news_tasks (
    seq INTEGER NOT NULL,
    space TEXT NOT NULL,
    task TEXT NOT NULL,
    PRIMARY KEY (seq, task),
    FOREIGN KEY (seq) REFERENCES news (seq),
    FOREIGN KEY (space, task) REFERENCES tasks (space, id)
) STRICT;

CREATE TRIGGER plans_update AFTER UPDATE ON plans BEGIN
    INSERT INTO changes (space, task) SELECT DISTINCT space, task FROM waits
        WHERE space = new.space AND other = new.task;
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE TRIGGER words_update AFTER UPDATE OF fresh, on_for ON words
WHEN old.fresh <> new.fresh OR old.on_for IS NOT new.on_for BEGIN
    INSERT INTO changes (space, task) SELECT DISTINCT space, task FROM waits
        WHERE space = new.space AND other = new.task;
    INSERT INTO changes (space, task) VALUES (new.space, new.task);
END;

CREATE TRIGGER feedback_insert AFTER INSERT ON feedback BEGIN
    INSERT INTO changes (space, project) SELECT space, project FROM phases
        WHERE space = new.space AND id = new.phase;
END;

CREATE TABLE given (
    space TEXT NOT NULL,
    result TEXT NOT NULL,
    branch TEXT NOT NULL,
    at TEXT,
    problem TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (space, result),
    FOREIGN KEY (space, result) REFERENCES results (space, id)
) STRICT;

CREATE VIEW last_given AS
SELECT r.space, r.phase, r.files, g.branch FROM results r
JOIN given g ON g.space = r.space AND g.result = r.id
WHERE g.at IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM results n JOIN given h ON h.space = n.space AND h.result = n.id
    WHERE n.space = r.space AND n.phase = r.phase AND n.generation > r.generation
    AND h.at IS NOT NULL);

CREATE TABLE kept (
    space TEXT NOT NULL,
    phase TEXT NOT NULL,
    generation INTEGER NOT NULL,
    PRIMARY KEY (space, phase, generation),
    FOREIGN KEY (space, phase, generation) REFERENCES workers (space, phase, generation)
) STRICT;

CREATE TRIGGER kept_insert AFTER INSERT ON kept BEGIN
    INSERT INTO changes (space, project, task)
        SELECT space, iif(task IS NULL, project, ''), coalesce(task, '') FROM phases
        WHERE space = new.space AND id = new.phase;
END;

CREATE TRIGGER given_insert AFTER INSERT ON given BEGIN
    INSERT INTO changes (space, task) SELECT p.space, p.task FROM phases p
        JOIN results r ON r.space = p.space AND r.phase = p.id
        WHERE r.space = new.space AND r.id = new.result;
END;

CREATE TRIGGER given_update AFTER UPDATE ON given BEGIN
    INSERT INTO changes (space, task) SELECT p.space, p.task FROM phases p
        JOIN results r ON r.space = p.space AND r.phase = p.id
        WHERE r.space = new.space AND r.id = new.result;
END;

PRAGMA user_version=1;
