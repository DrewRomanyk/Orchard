-- The rest of schema.sql and host.sql at 375fca5fc, with its data number.
CREATE TABLE projects (
    space TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    repo TEXT NOT NULL,
    base TEXT NOT NULL,
    checks TEXT NOT NULL CHECK (json_valid(checks)),
    lead_account TEXT,
    lead_starts_itself INTEGER NOT NULL DEFAULT 0 CHECK (lead_starts_itself IN (0, 1)),
    lead_questions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (space, id),
    FOREIGN KEY (space, lead_account) REFERENCES accounts (space, id),
    CHECK (lead_account IS NOT NULL OR lead_starts_itself = 0)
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

CREATE TRIGGER projects_insert AFTER INSERT ON projects BEGIN
    INSERT INTO changes (space, project) VALUES (new.space, new.id);
END;

CREATE TRIGGER projects_update AFTER UPDATE OF lead_account, lead_starts_itself, lead_questions ON projects WHEN old.lead_account IS NOT new.lead_account OR old.lead_starts_itself <> new.lead_starts_itself
    OR old.lead_questions <> new.lead_questions BEGIN
    INSERT INTO changes (space, project) VALUES (new.space, new.id);
END;

CREATE TABLE given (
    space TEXT NOT NULL,
    result TEXT NOT NULL,
    at TEXT,
    problem TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (space, result),
    FOREIGN KEY (space, result) REFERENCES results (space, id)
) STRICT;

PRAGMA user_version=0;
