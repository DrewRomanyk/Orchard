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
