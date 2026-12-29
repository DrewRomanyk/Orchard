-- What the data 74 had in place of what knows a change of a task, copied from schema.sql at 0ff9646ee.
-- The columns and the table go in several-changes.rs.
DROP VIEW left_out_now;
CREATE VIEW left_out_now AS
SELECT o.*, p.position FROM left_out o
JOIN results r ON r.space = o.space AND r.id = o.result
    AND r.decision = 'accepted' AND r.superseded = 0
JOIN phases p ON p.space = r.space AND p.id = r.phase
WHERE o.taken_back IS NULL AND o.publication = (SELECT max(b.number) FROM publications b
    WHERE b.space = o.space AND b.task = o.task);

DROP VIEW task_results;
CREATE VIEW task_results AS
SELECT p.space, p.project, p.task, r.id AS result, r.files, r.rowid AS turn
FROM phases p JOIN results r ON r.space = p.space AND r.phase = p.id
    AND r.decision = 'accepted' AND r.superseded = 0
WHERE p.task IS NOT NULL AND p.designs = 0 AND (EXISTS (SELECT 1 FROM left_out_now o
        WHERE o.space = p.space AND o.result = r.id)
    OR NOT EXISTS (SELECT 1 FROM phases l
        WHERE l.space = p.space AND l.task = p.task AND l.position > p.position
        AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space = l.space AND x.phase = l.id)));

DROP VIEW phase_facts;
CREATE VIEW phase_facts AS
SELECT p.space, p.id AS phase, p.project, p.task, p.position, p.redo_after,
    NOT EXISTS (SELECT 1 FROM phases e WHERE e.space = p.space AND e.task = p.task
        AND e.position < p.position AND e.designs = p.designs
        AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space = e.space AND x.phase = e.id))
        AS is_first,
    -- The number of the yes that the step works from, or 0.
    (SELECT coalesce(max(b.number), 0) FROM step_yeses b
        WHERE b.space = p.space AND b.phase = p.id) AS publication,
    (SELECT r.files FROM phases q JOIN results r ON r.space = q.space AND r.phase = q.id
        WHERE q.space = p.space AND q.task = p.task AND q.position = (SELECT max(e.position)
            FROM phases e WHERE e.space = p.space AND e.task = p.task AND e.position < p.position
            -- Whoever designed changed nothing, so building begins at the newest base branch.
            AND e.designs = p.designs
            AND NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space = e.space AND x.phase = e.id))
        AND r.decision = 'accepted' AND r.superseded = 0
        UNION ALL SELECT v.version FROM reviews v
        WHERE v.space = p.space AND v.task = p.task AND p.position = 1) AS base,
    (SELECT max(w.generation) FROM workers w
        WHERE w.space = p.space AND w.phase = p.id) AS generation,
    EXISTS (SELECT 1 FROM workers w WHERE w.space = p.space AND w.phase = p.id
        AND w.state = 'active') AS active,
    (SELECT max(s.number) FROM current_saves s
        WHERE s.space = p.space AND s.phase = p.id) AS save,
    (SELECT s.files FROM current_saves s WHERE s.space = p.space AND s.phase = p.id
        ORDER BY s.number DESC LIMIT 1) AS files,
    coalesce((SELECT j.start FROM joined j JOIN current_saves s
            ON s.space = j.space AND s.phase = j.phase AND s.number = j.save
        WHERE j.space = p.space AND j.phase = p.id ORDER BY j.save DESC LIMIT 1),
    (SELECT n.base FROM runs n WHERE n.space = p.space AND n.phase = p.id
        AND n.generation > p.redo_after ORDER BY n.generation LIMIT 1)) AS started_from,
    (SELECT n.base FROM phases q JOIN runs n ON n.space = q.space AND n.phase = q.id
        WHERE q.space = p.space AND q.task = p.task AND q.position <= p.position
        AND q.designs = p.designs ORDER BY q.position, n.generation LIMIT 1) AS task_began,
    EXISTS (SELECT 1 FROM results r WHERE r.space = p.space AND r.phase = p.id
        AND r.decision = 'accepted' AND r.superseded = 0)
        -- The owner's yes to a design ends the phase that makes one, whoever wrote that design.
        OR p.designs = 1 AND EXISTS (SELECT 1 FROM publications b
            WHERE b.space = p.space AND b.task = p.task) AS accepted,
    EXISTS (SELECT 1 FROM left_out_now o WHERE o.space = p.space AND o.task = p.task
        AND o.position < p.position) AS left_out,
    EXISTS (SELECT 1 FROM results r WHERE r.space = p.space AND r.phase = p.id
        AND r.decision IS NULL AND r.superseded = 0 AND r.publication = (SELECT max(b.number)
            FROM step_yeses b WHERE b.space = p.space AND b.phase = p.id)) AS proposed,
    EXISTS (SELECT 1 FROM requests q WHERE q.space = p.space AND q.phase = p.id
        AND q.state = 'open') AS open_question,
    EXISTS (SELECT 1 FROM deliveries d JOIN events e ON e.space = d.space AND e.seq = d.seq
        WHERE d.space = p.space AND d.phase = p.id AND d.state IN ('pending', 'leased')
        AND e.kind IN ('decision', 'interpretation', 'note', 'design')) AS has_message,
    -- The wait that its newest worker began: whether it goes on, or is over.
    (SELECT iif(n.ended IS NULL, 'goes_on', 'over') FROM news_waits n WHERE n.space = p.space
        AND n.phase = p.id AND n.generation = (SELECT max(w.generation) FROM workers w
            WHERE w.space = p.space AND w.phase = p.id)) AS news_wait
FROM phases p
WHERE NOT EXISTS (SELECT 1 FROM steps_off x WHERE x.space = p.space AND x.phase = p.id);

DROP INDEX sent_once;
CREATE UNIQUE INDEX sent_once ON sendings (space, task)
    WHERE state <> 'set_aside' AND later IS NULL;

DROP INDEX one_wish;
CREATE UNIQUE INDEX one_wish ON create_wishes (space, task) WHERE state = 'open';

DROP TRIGGER drafts_accepted;
CREATE TRIGGER drafts_accepted AFTER UPDATE OF decision ON results
WHEN new.decision = 'accepted' BEGIN
    UPDATE sendings SET result = (SELECT t.result FROM task_results t
        WHERE t.space = sendings.space AND t.task = sendings.task)
    WHERE space = new.space AND by_design IS NOT NULL AND state <> 'set_aside' AND later IS NULL
        AND task = (SELECT p.task FROM phases p WHERE p.space = new.space AND p.id = new.phase)
        AND files = (SELECT t.files FROM task_results t
            WHERE t.space = sendings.space AND t.task = sendings.task);
END;

DROP TRIGGER drafts_left_out;
CREATE TRIGGER drafts_left_out AFTER INSERT ON left_out BEGIN
    UPDATE sendings SET result = new.result
    WHERE space = new.space AND by_design IS NOT NULL AND state <> 'set_aside' AND later IS NULL
        AND task = new.task
        AND files = (SELECT t.files FROM task_results t
            WHERE t.space = new.space AND t.task = new.task AND t.result = new.result);
END;

DROP TRIGGER drafts_insert;
CREATE TRIGGER drafts_insert AFTER INSERT ON sendings WHEN new.by_design IS NOT NULL BEGIN
    UPDATE sendings SET result = coalesce((SELECT t.result FROM task_results t
        WHERE t.space = new.space AND t.task = new.task AND t.files = new.files), result)
    WHERE space = new.space AND id = new.id;
END;

DROP TRIGGER draft_yes_sent_back;
CREATE TRIGGER draft_yes_sent_back AFTER UPDATE OF decision, superseded ON results
WHEN new.superseded > old.superseded OR new.decision = 'sent_back' BEGIN
    UPDATE draft_yeses SET ended = 'opened_again' WHERE space = new.space AND ended IS NULL AND artifact IN
        (SELECT t.artifact FROM artifacts_of_tasks t JOIN phases p ON p.space = t.space AND p.task = t.task
            WHERE p.space = new.space AND p.id = new.phase);
END;

DROP TRIGGER draft_yes_brought_back;
CREATE TRIGGER draft_yes_brought_back AFTER UPDATE OF taken_back ON left_out
WHEN new.taken_back IS NOT NULL AND old.taken_back IS NULL BEGIN
    UPDATE draft_yeses SET ended = 'opened_again' WHERE space = new.space AND ended IS NULL AND artifact IN
        (SELECT artifact FROM artifacts_of_tasks WHERE space = new.space AND task = new.task);
END;

DROP VIEW changes_of_artifacts;
