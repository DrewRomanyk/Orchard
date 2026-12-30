-- The rest of schema.sql and host.sql at c57875757, with its data number.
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

CREATE TRIGGER feedback_insert AFTER INSERT ON feedback BEGIN
    INSERT INTO changes (space, project) SELECT space, project FROM phases
        WHERE space = new.space AND id = new.phase;
END;

CREATE TABLE given (
    space TEXT NOT NULL,
    result TEXT NOT NULL,
    at TEXT,
    problem TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (space, result),
    FOREIGN KEY (space, result) REFERENCES results (space, id)
) STRICT;

CREATE TABLE given_elsewhere (
    space TEXT NOT NULL,
    result TEXT NOT NULL,
    branch TEXT NOT NULL,
    PRIMARY KEY (space, result),
    FOREIGN KEY (space, result) REFERENCES given (space, result)
) STRICT;

CREATE VIEW last_given AS
SELECT r.space, r.phase, r.files, e.branch FROM results r
JOIN given g ON g.space = r.space AND g.result = r.id
LEFT JOIN given_elsewhere e ON e.space = r.space AND e.result = r.id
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

PRAGMA user_version=0;
