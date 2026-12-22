"""Disposable model for the Initiative C proposal. Not Orchard code.

One journey, the council's counterexamples and random interleavings run against
file-backed SQLite. Then each rule is switched off to see whether a case notices.

    python3 docs/proposals/initiative-c/model.py
"""

import json
import random
import sqlite3
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

RULES = {
    "dedupe": "a repeated source delivery is one event",
    "cursor": "watching starts from the Host's cursor, so nothing falls in the gap",
    "snapshot": "a read returns the state and cursor of one moment",
    "resync": "an unknown cursor sends the current state",
    "fetch_head": "the head comes from the source, not from event order",
    "filter": "a phase only receives what it asked for",
    "partition": "a digest line covers one artifact, revision and check",
    "keep_each": "answers and comments are never collapsed",
    "each_watch": "every subscription of a phase is matched on its own",
    "hold_text": "other people's text waits for the owner unless the owner's setting lets it through",
    "plan_lock": "on a Claude plan, no setting sends other people's text by itself",
    "chosen": "text sends itself only for people the owner chose",
    "auto_limit": "automatic batches stop at a limit until there is a new commit",
    "exact_send": "the owner sends the text they saw and nothing newer",
    "ack_owner": "a worker can only acknowledge what its own phase handed it",
    "one_worker": "a phase has one worker at a time",
    "fence": "a fenced worker cannot save, act or take messages",
    "save_order": "a save builds on the latest one, and a repeat returns its receipt",
    "atomic": "progress and acknowledgements land together",
    "known_effects": "progress cannot be saved over an unknown outcome",
    "same_action": "the Host names an action by phase, kind and content",
    "hold_unknown": "an unknown outcome blocks a new worker",
    "review_outside": "a worker with its own logins needs a person's review",
    "owner_restart": "on a Claude plan, only the owner starts another worker",
    "saved_files": "a new worker starts from the last save, never from a later edit",
    "head_proof": "proof belongs to the current head",
    "publisher": "only the design approver publishes",
    "protected": "an edit to what the approver decided always goes to the approver",
    "allowed": "the Lead passes a small edit only as far as the approver's setting allows",
    "own_edit": "whoever wrote an edit cannot pass it",
    "edit_wait": "actions relying on a design wait while an edit to it is unchecked",
    "retire": "publishing retires questions about the earlier publication",
    "open_only": "a retired or answered question stays closed",
    "current": "a question is asked and answered on the current publication",
    "lead_limit": "only the design approver answers a design question",
    "wording": "an answer names the latest wording",
    "response": "an answer names a response the Host offered",
    "address": "an answer names the Host and space that asked",
    "replay": "a repeated answer returns its receipt, a changed one is refused",
    "late_answer": "an answer is rechecked on delivery and before an effect",
    "stay_out": "Orchard adds no automatic restarts on a Claude plan",
    "never_retry": "sign-in, permission and refusal errors always go to a person",
    "live_access": "a person who lost access cannot answer",
    "grant": "every effect needs a live grant for its own phase",
    "caller": "a person sees only their own questions",
    "redact": "a count-only space never sends titles",
    "purge": "losing access clears the cache",
    "age": "titles from an unreachable Host expire",
}

LATEST = {"head_changed", "check_changed"}
PROTECTED = {"cases", "scope", "answers", "money", "permissions", "data", "release"}
PEOPLE = {"comment_added", "review_submitted"}  # The event key is the sender, as the source reports it.
AUTO_LIMIT = 10

SCHEMA = """
CREATE TABLE IF NOT EXISTS event(seq INTEGER PRIMARY KEY, space, source, artifact, kind, revision,
  key, value, required, UNIQUE(space, source));
CREATE TABLE IF NOT EXISTS head(space, artifact, revision, PRIMARY KEY(space, artifact));
CREATE TABLE IF NOT EXISTS sub(space, phase, artifact, kinds, required_only);
CREATE TABLE IF NOT EXISTS delivery(id INTEGER PRIMARY KEY, space, phase, seq, state, gen,
  batch, auto DEFAULT 0, UNIQUE(space, phase, seq));
CREATE TABLE IF NOT EXISTS attempt(space, phase, gen, state, outside, stopped, live_files);
CREATE TABLE IF NOT EXISTS recovery(space, phase, version, gen, files, acks);
CREATE TABLE IF NOT EXISTS effect(space, action, phase, kind, state, receipt,
  PRIMARY KEY(space, action));
CREATE TABLE IF NOT EXISTS grants(space, phase, kind, answer);
CREATE TABLE IF NOT EXISTS design(space, id, publication, revision, observed, PRIMARY KEY(space, id));
CREATE TABLE IF NOT EXISTS question(id INTEGER PRIMARY KEY, space, phase, design, publication, state);
CREATE TABLE IF NOT EXISTS wording(question, version, author, text, responses,
  PRIMARY KEY(question, version));
CREATE TABLE IF NOT EXISTS answer(space, command, question, version, response, label, account,
  publication, PRIMARY KEY(space, command));
"""
ONE_WORKER = "CREATE UNIQUE INDEX IF NOT EXISTS live ON attempt(space, phase) WHERE state<>'closed'"


class Refused(Exception):
    pass


class Denied(Exception):
    pass


class Lost(Exception):
    """The process died or the reply never came."""


class Host:
    def __init__(self, path, name="home", owner="drew", off=(), claude=True):
        self.path, self.name, self.owner, self.off = path, name, owner, off
        self.claude, self.online, self.revoked = claude, True, set()
        self.combine, self.source, self.lead_passes = {}, {}, {"wording", "detail"}
        self.comments, self.auto_from = "balanced", set()  # Nobody is chosen at first, so it asks.
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=OFF")  # Crashes here are exceptions, not power loss.
        self.db.executescript(SCHEMA)
        if self.on("one_worker"):
            self.db.execute(ONE_WORKER)

    def on(self, rule):
        return rule not in self.off

    def need(self, rule, ok, why):
        if self.on(rule) and not ok:
            raise Refused(why)

    @contextmanager
    def tx(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        self.db.execute("COMMIT")

    def all(self, sql, *args):
        return self.db.execute(sql, args).fetchall()

    def one(self, sql, *args):
        row = self.db.execute(sql, args).fetchone()
        return row if row is None or len(row) > 1 else row[0]

    # Sources and delivery

    def ingest(self, space, source, artifact, kind, revision="", key="", value="", required=1):
        with self.tx():
            if self.one("SELECT 1 FROM event WHERE space=? AND source=?", space, source):
                if self.on("dedupe"):
                    return
                source += "+again"
            if kind == "head_changed":
                if self.on("fetch_head"):
                    revision = self.source[artifact]
                if revision == self.head(space, artifact):
                    return
                self.db.execute("INSERT OR REPLACE INTO head VALUES (?,?,?)", (space, artifact, revision))
            seq = self._event(space, source, artifact, kind, revision, key, value, required)
            for (phase,) in self.all("SELECT DISTINCT phase FROM sub WHERE space=? AND artifact=?", space, artifact):
                self._route(space, phase, seq)

    def _event(self, *row):
        return self.db.execute("INSERT INTO event(space,source,artifact,kind,revision,key,value,"
                               "required) VALUES (?,?,?,?,?,?,?,?)", row).lastrowid

    def _route(self, space, phase, seq):
        artifact, kind, required = self.one("SELECT artifact,kind,required FROM event WHERE seq=?", seq)
        subs = self.all("SELECT kinds,required_only FROM sub WHERE space=? AND phase=? AND artifact=?",
                        space, phase, artifact)
        for kinds, only in subs if self.on("each_watch") else subs[:1]:
            if kind in json.loads(kinds) and (required or not only) or not self.on("filter"):
                auto = kind in PEOPLE and self._sends_itself(space, phase, seq)
                held = kind in PEOPLE and self.on("hold_text") and not auto
                self._deliver(space, phase, seq, "held" if held else "pending", auto)

    def _sends_itself(self, space, phase, seq):
        if self.comments == "ask" or self.claude and self.on("plan_lock"):
            return False
        artifact, sender = self.one("SELECT artifact,key FROM event WHERE seq=?", seq)
        # One batch is everything a worker takes at once. Redelivery keeps its first batch.
        sent = self.one("SELECT count(DISTINCT batch) FROM delivery d JOIN event e ON e.seq=d.seq WHERE "
                        "d.space=? AND d.phase=? AND d.auto AND e.artifact=? AND "
                        "e.seq>(SELECT coalesce(max(seq),0) FROM event WHERE space=d.space AND "
                        "artifact=e.artifact AND kind='head_changed')", space, phase, artifact)
        return ((sender in self.auto_from or not self.on("chosen")) and
                (sent < AUTO_LIMIT or not self.on("auto_limit")))

    def _deliver(self, space, phase, seq, state="pending", auto=False):
        self.db.execute("INSERT OR IGNORE INTO delivery(space,phase,seq,state,auto) VALUES (?,?,?,?,?)",
                        (space, phase, seq, state, auto))

    def held(self, space, phase):
        """What the owner sees waiting."""
        return [id for (id,) in self.all("SELECT id FROM delivery WHERE space=? AND phase=? AND "
                                         "state='held'", space, phase)]

    def send_held(self, space, phase, account, shown):
        if account != self.owner:
            raise Refused("only the owner can send this")
        for id in shown if self.on("exact_send") else self.held(space, phase):
            self.db.execute("UPDATE delivery SET state='pending' WHERE id=? AND space=? AND phase=? "
                            "AND state='held'", (id, space, phase))

    def head(self, space, artifact):
        return self.one("SELECT revision FROM head WHERE space=? AND artifact=?", space, artifact)

    def read(self, space, artifact, meanwhile=lambda: None):
        """An artifact and the Host's own cursor for "everything after this"."""
        if self.on("snapshot"):
            self.db.execute("BEGIN")
        revision = self.head(space, artifact)
        meanwhile()
        cursor = self.one("SELECT coalesce(max(seq),0) FROM event")
        if self.on("snapshot"):
            self.db.execute("COMMIT")
        return revision, cursor

    def watch(self, space, phase, artifact, kinds, cursor, required_only=False):
        with self.tx():
            self.db.execute("INSERT INTO sub VALUES (?,?,?,?,?)",
                            (space, phase, artifact, json.dumps(kinds), required_only))
            known = cursor is not None and cursor <= self.one("SELECT coalesce(max(seq),0) FROM event")
            if known and self.on("cursor"):
                for (seq,) in self.all("SELECT seq FROM event WHERE space=? AND artifact=? AND seq>?",
                                       space, artifact, cursor):
                    self._route(space, phase, seq)
            elif not known and self.on("resync"):
                self._deliver(space, phase, self._event(space, f"resync:{phase}:{artifact}:{kinds}",
                                                        artifact, "resync", self.head(space, artifact), "", "", 1))

    # Workers. A worker is (space, phase, gen), taken from its session.

    def start(self, space, phase, account, outside=False):
        with self.tx():
            self.need("owner_restart", account == self.owner, "only the owner starts work here")
            return self._start(space, phase, outside, "empty")

    def _start(self, space, phase, outside, files):
        gen = 1 + self.one("SELECT coalesce(max(gen),0) FROM attempt WHERE space=? AND phase=?",
                           space, phase)
        try:
            self.db.execute("INSERT INTO attempt VALUES (?,?,?,'active',?,0,?)",
                            (space, phase, gen, outside, files))
        except sqlite3.IntegrityError:
            raise Refused("this phase already has a worker") from None
        return space, phase, gen

    def _live(self, worker):
        state = self.one("SELECT state FROM attempt WHERE space=? AND phase=? AND gen=?", *worker)
        self.need("fence", state == "active", "this worker was fenced")

    def fence(self, worker):
        """Takes effect at once, whether or not a new worker may start yet."""
        self.db.execute("UPDATE attempt SET state='fenced' WHERE space=? AND phase=? AND gen=? AND "
                        "state='active'", worker)

    def stopped(self, worker):
        self.db.execute("UPDATE attempt SET stopped=1 WHERE space=? AND phase=? AND gen=?", worker)

    def edit(self, worker, files):
        """Editing happens in the worker's own workspace. Fencing cannot prevent it."""
        self.db.execute("UPDATE attempt SET live_files=? WHERE space=? AND phase=? AND gen=?",
                        (files, *worker))

    def resume(self, worker, by, reviewed=False):
        space, phase, gen = worker
        with self.tx():
            state, outside, stopped, live = self.one(
                "SELECT state,outside,stopped,live_files FROM attempt WHERE space=? AND phase=? AND "
                "gen=?", *worker)
            if state != "fenced":
                raise Refused("fence the current worker first")
            unknown = self.one("SELECT action FROM effect WHERE space=? AND phase=? AND state='sent'",
                               space, phase)
            self.need("hold_unknown", not unknown, "unknown outcome")
            self.need("review_outside", not outside or (stopped and reviewed and by == self.owner),
                      "check what it did with its own logins")
            self.need("owner_restart", by == self.owner or not self.claude,
                      "the owner starts work here")
            saved = self.one("SELECT files FROM recovery WHERE space=? AND phase=? ORDER BY version "
                             "DESC", space, phase) or "empty"
            files = saved if self.on("saved_files") else live
            self.db.execute("UPDATE attempt SET state='closed' WHERE space=? AND phase=? AND gen=?", worker)
            self.db.execute("UPDATE delivery SET state='pending', gen=NULL WHERE space=? AND phase=? "
                            "AND state='leased'", (space, phase))
            return self._start(space, phase, False, files), files

    def lease(self, worker):
        """Everything outstanding as one digest. Safe to repeat."""
        space, phase, gen = worker
        with self.tx():
            self._live(worker)
            batch = 1 + self.one("SELECT coalesce(max(batch),0) FROM delivery")
            self.db.execute("UPDATE delivery SET state='leased', gen=?, batch=coalesce(batch,?) WHERE "
                            "space=? AND phase=? AND state='pending'", (gen, batch, space, phase))
            lines, ids = {}, []
            for id, artifact, kind, revision, key, value in self.all(
                    "SELECT d.id,artifact,kind,revision,key,value FROM delivery d JOIN event USING(seq) "
                    "WHERE d.space=? AND phase=? AND state='leased' AND gen=? ORDER BY seq", *worker):
                ids.append(id)
                if kind == "answer" and not self.applies(space, value):
                    value = "retired " + value
                if kind in LATEST or not self.on("keep_each"):
                    where = (artifact, revision, key) if self.on("partition") else (key,)
                    slot = (kind, *where)
                else:
                    slot = (kind, id)
                lines.setdefault(slot, []).append(value or revision)
            return ids, lines

    def commit(self, worker, files, acks, after=None, crash=False):
        """Save progress on top of save number `after`. Defaults to the latest, for brevity."""
        space, phase, gen = worker
        with self.tx():
            self._live(worker)
            unknown = self.one("SELECT 1 FROM effect WHERE space=? AND phase=? AND state='sent'",
                               space, phase)
            self.need("known_effects", not unknown, "unknown outcome")
            latest = self.one("SELECT count(*) FROM recovery WHERE space=? AND phase=?", space, phase)
            after = latest if after is None or not self.on("save_order") else after
            if after != latest:
                same = self.one("SELECT 1 FROM recovery WHERE space=? AND phase=? AND version=? AND gen=? "
                                "AND files=? AND acks=?", space, phase, after + 1, gen, files,
                                json.dumps(acks))
                if same:
                    return after + 1
                raise Refused("a later save exists")
            for id in acks:
                mine = self.one("SELECT 1 FROM delivery WHERE id=? AND space=? AND phase=? AND gen=? "
                                "AND state='leased'", id, *worker)
                self.need("ack_owner", mine, "not handed to this worker")
                self.db.execute("UPDATE delivery SET state='done' WHERE id=?", (id,))
            if crash:
                if not self.on("atomic"):
                    self.db.execute("COMMIT")
                    self.db.execute("BEGIN")
                raise Lost
            self.db.execute("INSERT INTO recovery VALUES (?,?,?,?,?,?)",
                            (space, phase, latest + 1, gen, files, json.dumps(acks)))
            return latest + 1

    def prove(self, worker, artifact, revision):
        self._live(worker)
        self.need("head_proof", revision == self.head(worker[0], artifact), "the head moved")

    def grant(self, space, phase, kind, answer=None):
        """The Host, not the worker, records which answer an action depends on."""
        self.db.execute("INSERT INTO grants VALUES (?,?,?,?)", (space, phase, kind, answer))

    def act(self, worker, kind, content, send, key=""):
        """The only path to an outside effect. Marking it sent is the point of no return.

        A fence, revoked grant or publication committed before that stops the action. One
        committed after it does not, and the action's outcome must be found first.
        """
        space, phase, _ = worker
        action = f"{phase}:{kind}:{content}" + ("" if self.on("same_action") or not key else ":" + key)
        with self.tx():
            self._live(worker)
            known = self.one("SELECT state,receipt FROM effect WHERE space=? AND action=?", space, action)
            if known:
                return known
            grant = self.one("SELECT 1,answer FROM grants WHERE space=? AND phase=? AND kind=?",
                             space, phase, kind)
            self.need("grant", grant, "no grant to " + kind)
            if grant and grant[1] and not self.applies(space, grant[1], phase):
                raise Refused("the answer it relies on does not apply")
            if grant and grant[1]:
                settled = self.one("SELECT d.revision=d.observed FROM answer a JOIN question q ON "
                                   "q.id=a.question JOIN design d ON d.space=q.space AND d.id=q.design "
                                   "WHERE a.space=? AND command=?", space, grant[1])
                self.need("edit_wait", settled, "an edit is unchecked")
            self.db.execute("INSERT INTO effect VALUES (?,?,?,?,'sent',NULL)", (space, action, phase, kind))
        send(action)
        self.settle(space, action, "sent")
        return "done", "sent"

    def settle(self, space, action, receipt):
        self.db.execute("UPDATE effect SET state='done', receipt=? WHERE space=? AND action=?",
                        (receipt, space, action))

    def after_failure(self, error, revived=0):
        """What happens once the runtime's own retries are over."""
        if error not in ("connection", "overloaded", "server") and self.on("never_retry"):
            return "wait for reset" if error == "limit" else "ask"
        if self.claude and self.on("stay_out"):
            return "ask"
        return "ask" if revived else "revive"

    # Designs, questions and answers

    def publish(self, space, design, revision, account):
        """A publication gets a new number even if its content is an old revision."""
        with self.tx():
            self.need("publisher", account == self.owner, "only the design approver publishes")
            number = 1 + (self.one("SELECT publication FROM design WHERE space=? AND id=?", space, design) or 0)
            self.db.execute("INSERT OR REPLACE INTO design VALUES (?,?,?,?,?)",
                            (space, design, number, revision, revision))
            if self.on("retire"):
                self.db.execute("UPDATE question SET state='retired' WHERE space=? AND design=? AND "
                                "state='open'", (space, design))

    def observe(self, space, design, revision):
        self.db.execute("UPDATE design SET observed=? WHERE space=? AND id=?", (revision, space, design))

    def pass_edit(self, space, design, revision, touched, by, author):
        """Extend the current approval to an edited revision. Open questions stay open."""
        with self.tx():
            self.need("own_edit", by != author, "someone else must check this edit")
            if by != self.owner:
                self.need("protected", not touched & PROTECTED, "the approver decides this")
                self.need("allowed", touched - PROTECTED <= self.lead_passes, "the setting says ask")
            self.db.execute("UPDATE design SET revision=? WHERE space=? AND id=? AND observed=?",
                            (revision, space, design, revision))

    def ask(self, worker, design, revision, text, options):
        space, phase, _ = worker
        with self.tx():
            self._live(worker)
            number, current = self.one("SELECT publication,revision FROM design WHERE space=? AND id=?",
                                       space, design)
            self.need("current", revision == current, "the design changed")
            id = self.db.execute("INSERT INTO question(space,phase,design,publication,state) VALUES "
                                 "(?,?,?,?,'open')", (space, phase, design, number)).lastrowid
            self._word(id, "worker", text, options)
            return id

    def _word(self, question, author, text, options):
        version = 1 + self.one("SELECT count(*) FROM wording WHERE question=?", question)
        responses = {f"v{version}-{i}": label for i, label in enumerate(options)}
        self.db.execute("INSERT INTO wording VALUES (?,?,?,?,?)",
                        (question, version, author, text, json.dumps(responses)))

    def reword(self, question, text, options):
        with self.tx():
            state = self.one("SELECT state FROM question WHERE id=?", question)
            self.need("open_only", state == "open", "this question is closed")
            self._word(question, "lead", text, options)

    def answer(self, account, card, response, command):
        """`account` is the signed-in caller. `card` is exactly what was on screen."""
        with self.tx():
            self.need("address", card["host"] == self.name, "asked by another Host")
            self.need("live_access", account not in self.revoked, "no access")
            space, question, version = card["space"], card["question"], card["version"]
            before = self.one("SELECT question,version,response,account FROM answer WHERE space=? AND "
                              "command=?", space, command)
            if before:
                self.need("replay", before == (question, version, response, account),
                          "this command carried a different answer")
                return "replay"
            home, phase, design, number, state = self.one(
                "SELECT space,phase,design,publication,state FROM question WHERE id=?", question)
            self.need("address", home == space, "asked in another space")
            self.need("lead_limit", account == self.owner, "only the design approver answers")
            self.need("open_only", state == "open", "this question is closed")
            latest, responses = self.one("SELECT version,responses FROM wording WHERE question=? "
                                         "ORDER BY version DESC", question)
            self.need("wording", version == latest, "the wording changed")
            responses = json.loads(responses)
            self.need("response", response in responses, "not an offered response")
            current = self.one("SELECT publication FROM design WHERE space=? AND id=?", space, design)
            self.need("current", number == current, "the design changed")
            label = responses.get(response, "?")
            self.db.execute("INSERT INTO answer VALUES (?,?,?,?,?,?,?,?)",
                            (space, command, question, version, response, label, account, number))
            self.db.execute("UPDATE question SET state='answered' WHERE id=?", (question,))
            seq = self._event(space, "answer:" + command, design, "answer", number, "", command, 1)
            self._deliver(space, phase, seq)
            return "recorded"

    def applies(self, space, command, phase=None):
        """Is this answer current and, for an effect, about this phase's own question?"""
        found = self.one("SELECT q.phase,a.publication=d.publication FROM answer a JOIN question q ON "
                         "q.id=a.question JOIN design d ON d.space=q.space AND d.id=q.design WHERE "
                         "a.space=? AND command=?", space, command)
        return bool(found) and phase in (None, found[0]) and bool(found[1] or not self.on("late_answer"))

    def snapshot(self, account):
        if account in self.revoked:
            raise Denied
        out = {}
        for id, space, design, revision, observed in self.all(
                "SELECT q.id,q.space,q.design,d.revision,d.observed FROM question q JOIN design d ON "
                "d.space=q.space AND d.id=q.design WHERE q.state='open'"):
            if self.on("caller") and account != self.owner:
                continue
            group = out.setdefault(space, {"count": 0, "cards": []})
            group["count"] += 1
            if self.combine.get(space, "titles") == "titles" or not self.on("redact"):
                version, text, responses = self.one("SELECT version,text,responses FROM wording WHERE "
                                                    "question=? ORDER BY version DESC", id)
                group["cards"].append({
                    "host": self.name, "space": space, "question": id, "version": version, "text": text,
                    "design": f"{design} {revision}", "responses": json.loads(responses),
                    "draft": observed if observed != revision else None})
        return out


class Client:
    """One window over several Hosts. It keeps no authority of its own."""

    KEEP = 60

    def __init__(self, *signed_in):
        self.sessions = {(h.name, account): h for h, account in signed_in}
        self.cache, self.now = {}, 0

    def inbox(self):
        view = {}
        for (name, account), host in self.sessions.items():
            mine = (name, account)
            try:
                if host.online:
                    self.cache[mine] = (self.now, host.snapshot(account))
            except Denied:
                if host.on("purge"):
                    self.cache.pop(mine, None)
            seen, spaces = self.cache.get(mine, (0, {}))
            old = host.on("age") and self.now - seen > self.KEEP
            for space, group in spaces.items():
                view[(name, space, account)] = {"count": group["count"], "live": host.online,
                                                "cards": [] if old else group["cards"]}
        return view

    def decide(self, card, account, response, command):
        host = self.sessions[(card["host"], account)]
        if not host.online:
            raise Refused("this Host is offline")
        return host.answer(account, card, response, command)


# A saved panel is shown only if it is exactly one new surface made of literal text.
# No data model or bindings, because a value reached through a binding can be a function.

CATALOG = "orchard-read-only-v0"
TEXT_PARTS = {"PlainText": {"text"}, "Option": {"label", "consequence"}, "Event": {"time", "text"}}
GROUPS = {"Column", "Row"}


def inert(messages, surface):
    try:
        create, update = messages
        if create != {"version": "1.0", "createSurface": {"surfaceId": surface, "catalogId": CATALOG}}:
            return False
        if set(update) != {"version", "updateComponents"} or update["version"] != "1.0":
            return False
        body = update["updateComponents"]
        if set(body) != {"surfaceId", "components"} or body["surfaceId"] != surface:
            return False
        parts = {p["id"]: p for p in body["components"]}
        if len(parts) != len(body["components"]) or len(parts) > 200:
            return False
        reached = set()

        def walk(id):
            part = parts[id]
            if id in reached:
                return False
            reached.add(id)
            fields = {k: v for k, v in part.items() if k not in ("id", "component")}
            if part["component"] in GROUPS:
                return set(fields) == {"children"} and all(walk(c) for c in fields["children"])
            return set(fields) == TEXT_PARTS[part["component"]] and all(
                type(v) is str for v in fields.values())

        return walk("root") and reached == set(parts)
    except (AttributeError, KeyError, RecursionError, TypeError, ValueError):
        return False


# Cases


def check(label, ok):
    if not ok:
        raise AssertionError(label)


def refused(reason, call):
    try:
        call()
    except Refused as e:
        check(reason, reason in str(e))
    else:
        raise AssertionError("allowed: " + reason)


def lost(call):
    try:
        call()
    except Lost:
        return
    raise AssertionError("expected a crash")


def die(_action):
    raise Lost


OPTIONS = ["Keep snoozed", "Wake on every hold"]


def card_for(client, host="home", space="main", account="drew"):
    return client.inbox()[(host, space, account)]["cards"][0]


def opened(host, phase="verify", design="inbox-design", space="main"):
    """A phase with one question that has reached the human."""
    host.combine[space] = "titles"
    host.publish(space, design, "r7", "drew")
    worker = host.start(space, phase, "drew")
    question = host.ask(worker, design, "r7", "A hold?", OPTIONS)
    host.reword(question, "Should a contained hold wake a snoozed task?", OPTIONS)
    return worker, question, Client((host, "drew"))


def journey(new):
    host, sent = new(), []
    host.combine["main"] = "titles"
    host.grant("main", "verify", "comment")
    host.publish("main", "inbox-design", "r7", "drew")

    # Noise becomes one digest. A teammate's comment waits for the owner.
    host.source["pr-b"] = "h1"
    host.ingest("main", "1", "pr-b", "head_changed")
    _, cursor = host.read("main", "pr-b")
    host.ingest("main", "2", "pr-b", "check_changed", "h1", "unit", "pass")
    kinds = ["head_changed", "check_changed", "comment_added"]
    host.watch("main", "verify", "pr-b", kinds, cursor, required_only=True)
    host.watch("main", "merge", "pr-b", ["merged"], cursor)
    first = host.start("main", "verify", "drew")
    host.ingest("main", "3", "pr-b", "check_changed", "h1", "ui", "fail")
    for _ in range(2):
        host.ingest("main", "4", "pr-b", "check_changed", "h1", "ui", "pass")
    host.ingest("main", "5", "pr-b", "check_changed", "h1", "spelling", "fail", required=0)
    host.source["pr-b"] = "h2"
    host.ingest("main", "6", "pr-b", "head_changed")
    host.ingest("main", "7", "pr-b", "comment_added", value="Try quiet hours")
    host.ingest("main", "8", "pr-b", "comment_added", value="Check the ramp")
    batch, digest = host.lease(first)
    check("digest", sorted(digest.values()) == [["fail", "pass"], ["h2"], ["pass"]])
    check("merge sleeps", not host.lease(host.start("main", "merge", "drew"))[0])
    host.prove(first, "pr-b", "h2")
    refused("head moved", lambda: host.prove(first, "pr-b", "h1"))

    # The worker comments, dies and is replaced once the comment is found.
    lost(lambda: host.act(first, "comment", "c1", lambda a: (sent.append(a), die(a))))
    host.fence(first)
    host.stopped(first)
    refused("unknown outcome", lambda: host.resume(first, "drew"))
    host.settle("main", "verify:comment:c1", "found by its ID")
    second, _ = host.resume(first, "drew")
    check("same digest", host.lease(second) == (batch, digest))
    host.act(second, "comment", "c1", sent.append, key="new")
    check("one comment", sent == ["verify:comment:c1"])
    shown = host.held("main", "verify")
    host.ingest("main", "9", "pr-b", "comment_added", value="Arrived after the screen")
    host.send_held("main", "verify", "drew", shown)
    batch, digest = host.lease(second)
    check("both comments", sum(k[0] == "comment_added" for k in digest) == 2)
    host.commit(second, "saved", batch)

    # The question, an unpublished draft, a publication and one answer.
    question = host.ask(second, "inbox-design", "r7", "A hold?", OPTIONS)
    client = Client((host, "drew"))
    old = card_for(client)
    host.observe("main", "inbox-design", "r8-draft")
    check("draft noted", card_for(client)["draft"] == "r8-draft")
    host.publish("main", "inbox-design", "r8", "drew")
    check("retired", not client.inbox())
    refused("closed", lambda: client.decide(old, "drew", "v1-0", "tap-1"))
    question = host.ask(second, "inbox-design", "r8", "A hold?", OPTIONS)
    host.reword(question, "Should a contained hold wake a snoozed task?", OPTIONS)
    now = card_for(client)
    check("recorded", client.decide(now, "drew", "v2-0", "tap-2") == "recorded")
    check("replay", client.decide(now, "drew", "v2-0", "tap-2") == "replay")
    _, digest = host.lease(second)
    check("answer arrives", list(digest.values()) == [["tap-2"]])
    refused("no grant", lambda: host.act(second, "release", "ship", sent.append))
    check("nothing shipped", len(sent) == 1)


# Council counterexamples and stated preferences. A is Astra on C1, B is Astra on C2, N is Neon on C1.
# D is a preference Drew stated.


def a1_other_phase_takes_the_answer(new):
    host = new()
    a = host.start("main", "a", "drew")
    b, _, client = opened(host, "b")
    client.decide(card_for(client), "drew", "v2-0", "tap")
    ids, _ = host.lease(b)
    refused("not handed", lambda: host.commit(a, "x", ids))
    host.fence(b)
    check("still delivered", host.lease(host.resume(b, "drew")[0])[0] == ids)


def a2_two_schedulers(new):
    one, two = new(), new()
    first = one.start("main", "v", "drew")
    refused("already has a worker", lambda: two.start("main", "v", "drew"))
    one.fence(first)
    two.resume(first, "drew")
    refused("fence the current", lambda: one.resume(first, "drew"))


def a2_answer_lands_during_a_blocked_handoff(new):
    host = new()
    worker, _, client = opened(host)
    host.grant("main", "verify", "comment")
    lost(lambda: host.act(worker, "comment", "note", die))
    refused("unknown outcome", lambda: host.commit(worker, "x", []))
    host.fence(worker)
    client.decide(card_for(client), "drew", "v2-0", "tap")
    refused("fenced", lambda: host.lease(worker))
    refused("fenced", lambda: host.act(worker, "comment", "again", die))
    refused("unknown outcome", lambda: host.resume(worker, "drew"))
    host.settle("main", "verify:comment:note", "found")
    check("answer kept", len(host.lease(host.resume(worker, "drew")[0])[0]) == 1)


def a2_crash_while_saving(new):
    host = new()
    worker, _, client = opened(host)
    client.decide(card_for(client), "drew", "v2-0", "tap")
    ids, _ = host.lease(worker)
    lost(lambda: host.commit(worker, "x", ids, crash=True))
    check("not half saved", new().one("SELECT state FROM delivery") == "leased")


def a3_unseen_work_and_moving_files(new):
    host = new()
    worker = host.start("main", "v", "drew", outside=True)
    host.fence(worker)
    refused("own logins", lambda: host.resume(worker, "drew"))
    host.stopped(worker)
    refused("own logins", lambda: host.resume(worker, "drew"))
    worker, _ = host.resume(worker, "drew", reviewed=True)
    host.commit(worker, "saved", [])
    host.edit(worker, "half an edit")
    host.fence(worker)
    host.stopped(worker)
    check("saved files only", host.resume(worker, "drew")[1] == "saved")


def a4_first_event_and_unknown_cursor(new):
    host = new()
    _, cursor = host.read("main", "p")
    host.ingest("main", "1", "p", "check_changed", "h", "unit", "pass")
    host.watch("main", "v", "p", ["check_changed"], cursor)
    host.watch("main", "w", "p", ["check_changed"], None)
    check("first event", host.lease(host.start("main", "v", "drew"))[0])
    check("resync", "resync" in {k[0] for k in host.lease(host.start("main", "w", "drew"))[1]})


def a4_late_head_and_same_check_name(new):
    host = new()
    host.source.update(p="h2", q="h2")
    for artifact in "pq":
        host.watch("main", "v", artifact, ["check_changed"], 0)
        host.ingest("main", "new" + artifact, artifact, "head_changed", "h2")
    host.ingest("main", "late", "p", "head_changed", "h1")
    check("head", host.head("main", "p") == "h2")
    host.ingest("main", "cp", "p", "check_changed", "h2", "unit", "fail")
    host.ingest("main", "cq", "q", "check_changed", "h2", "unit", "pass")
    check("two lines", len(host.lease(host.start("main", "v", "drew"))[1]) == 2)


def a5_effect_after_the_answer_retires(new):
    host, sent = new(), []
    worker, _, client = opened(host)
    client.decide(card_for(client), "drew", "v2-0", "tap")
    for phase in ("verify", "other"):
        host.grant("main", phase, "comment", answer="tap")
    host.act(worker, "comment", "before", sent.append)
    other = host.start("main", "other", "drew")
    refused("does not apply", lambda: host.act(other, "comment", "x", die))
    refused("approver publishes", lambda: host.publish("main", "inbox-design", "r8", "lead"))
    host.publish("main", "inbox-design", "r8", "drew")
    refused("does not apply", lambda: host.act(worker, "comment", "after", die))
    check("marked", list(host.lease(worker)[1].values()) == [["retired tap"]])


def a6_answer_keeps_its_meaning(new):
    host = new()
    _, question, client = opened(host)
    card = card_for(client)
    refused("offered", lambda: client.decide(card, "drew", "v2--1", "neg"))
    host.reword(question, "Reversed", OPTIONS[::-1])
    refused("wording", lambda: client.decide(card, "drew", "v3-0", "mixed"))
    refused("wording", lambda: client.decide(card, "drew", "v2-0", "old"))
    client.decide(card_for(client), "drew", "v3-0", "tap")
    check("label", host.one("SELECT label FROM answer") == "Wake on every hold")
    refused("different answer", lambda: client.decide(card_for_saved(host, question), "drew", "v3-1", "tap"))
    refused("closed", lambda: host.reword(question, "Again", OPTIONS))


def card_for_saved(host, question):
    version = host.one("SELECT max(version) FROM wording WHERE question=?", question)
    return {"host": host.name, "space": "main", "question": question, "version": version}


def a6_republished_and_misrouted(new):
    host = new()
    worker, _, client = opened(host)
    card = card_for(client)
    refused("approver answers", lambda: host.answer("lead", card, "v2-0", "lead"))
    host.publish("main", "inbox-design", "r8", "drew")
    refused("design changed", lambda: host.ask(worker, "inbox-design", "r7", "Old?", OPTIONS))
    host.publish("main", "inbox-design", "r7", "drew")
    refused("closed", lambda: client.decide(card, "drew", "v2-0", "tap"))
    other = new("work")
    opened(other, design="payroll")
    refused("another Host", lambda: other.answer("drew", card, "v2-0", "tap"))
    refused("another space", lambda: other.answer(
        "drew", {**card, "host": "work", "space": "else"}, "v2-0", "tap"))


def b1_change_during_a_read(new):
    host, other = new(), new()
    host.source["p"] = other.source["p"] = "h1"
    host.ingest("main", "1", "p", "head_changed")

    def meanwhile():
        other.source["p"] = "h2"
        other.ingest("main", "2", "p", "head_changed")

    seen, cursor = host.read("main", "p", meanwhile)
    host.watch("main", "v", "p", ["head_changed"], cursor)
    ids, _ = host.lease(host.start("main", "v", "drew"))
    check("saw it or was sent it", seen == "h2" or ids)


def b2_a_repeated_save(new):
    host = new()
    worker, _, client = opened(host)
    first = host.commit(worker, "before", [], after=0)
    client.decide(card_for(client), "drew", "v2-0", "tap")
    host.commit(worker, "with the answer", host.lease(worker)[0], after=first)
    check("receipt", host.commit(worker, "before", [], after=0) == first)
    refused("later save", lambda: host.commit(worker, "different", [], after=0))
    host.fence(worker)
    check("kept", host.resume(worker, "drew")[1] == "with the answer")


def b3_a_fence_either_side_of_sending(new):
    host, other, sent = new(), new(), []
    host.grant("main", "v", "comment")
    worker = host.start("main", "v", "drew")

    def fenced_after(action):
        other.fence(worker)
        refused("unknown outcome", lambda: other.resume(worker, "drew"))
        sent.append(action)

    host.act(worker, "comment", "x", fenced_after)
    check("known afterwards", len(sent) == 1 and other.resume(worker, "drew"))
    refused("fenced", lambda: host.act(worker, "comment", "y", sent.append))


def b4_two_watches_and_a_review(new):
    host = new()
    host.watch("main", "v", "p", ["check_changed"], 0)
    host.watch("main", "v", "p", ["review_submitted"], 0)
    host.ingest("main", "1", "p", "review_submitted", value="Sam's review")
    check("held", len(host.held("main", "v")) == 1)
    check("not sent", not host.lease(host.start("main", "v", "drew"))[0])


def b5_access_lost_with_the_card_open(new):
    host = new()
    _, _, client = opened(host)
    card = card_for(client)
    host.revoked.add("drew")
    refused("no access", lambda: client.decide(card, "drew", "v2-0", "tap"))


def d1_small_and_large_edits(new):
    host = new()
    worker, _, client = opened(host)
    old = card_for(client)
    host.observe("main", "inbox-design", "r8")
    host.pass_edit("main", "inbox-design", "r8", {"wording"}, "lead", "sam")
    check("still open, new revision shown", card_for(client)["design"] == "inbox-design r8")
    client.decide(old, "drew", "v2-0", "tap")
    host.grant("main", "verify", "comment", answer="tap")
    host.observe("main", "inbox-design", "r9")
    refused("unchecked", lambda: host.act(worker, "comment", "x", die))
    refused("approver decides", lambda: host.pass_edit(
        "main", "inbox-design", "r9", {"wording", "cases"}, "lead", "sam"))
    refused("someone else", lambda: host.pass_edit(
        "main", "inbox-design", "r9", {"wording"}, "lead", "lead"))
    host.lead_passes = {"wording"}
    refused("setting", lambda: host.pass_edit("main", "inbox-design", "r9", {"detail"}, "lead", "sam"))
    host.pass_edit("main", "inbox-design", "r9", {"cases"}, "drew", "sam")
    host.act(worker, "comment", "x", lambda _: None)


def d2_which_failures_are_retried(new):
    mine, managed = new(), new("managed", claude=False)
    check("mine", [mine.after_failure(e) for e in ("overloaded", "limit", "refusal")] ==
          ["ask", "wait for reset", "ask"])
    check("managed", [managed.after_failure("overloaded", n) for n in (0, 1)] == ["revive", "ask"])
    check("never", {managed.after_failure(e) for e in ("sign-in", "permission", "refusal")} == {"ask"})


def d3_whose_comments_send_themselves(new):
    mine, managed = new(), new("managed", claude=False)
    for host in (mine, managed):
        host.watch("main", "v", "p", ["comment_added"], 0)
        host.ingest("main", "1", "p", "comment_added", key="sam", value="Nobody chosen yet")
        check("asks until someone is chosen", len(host.held("main", "v")) == 1)
        host.auto_from = {"sam"}
        host.ingest("main", "2", "p", "comment_added", key="sam", value="Chosen")
        host.ingest("main", "3", "p", "comment_added", key="stranger", value="Not chosen")
    check("a Claude plan still asks", len(mine.held("main", "v")) == 3)
    check("only Sam's goes", len(managed.held("main", "v")) == 2)
    mine.send_held("main", "v", "drew", mine.held("main", "v"))
    check("one tap sends all on screen", len(mine.lease(mine.start("main", "v", "drew"))[0]) == 3)
    worker = managed.start("main", "v", "drew")
    for n in range(12):
        managed.ingest("main", f"review{n}", "p", "comment_added", key="sam", value="One big review")
    managed.lease(worker)
    managed.fence(worker)
    worker, _ = managed.resume(worker, "host")
    managed.lease(worker)
    check("a big review is one batch, even redelivered", len(managed.held("main", "v")) == 2)
    for n in range(AUTO_LIMIT):
        managed.ingest("main", f"more{n}", "p", "comment_added", key="sam", value="Again")
        managed.lease(worker)
    check("asks after ten batches", len(managed.held("main", "v")) == 3)
    managed.source["p"] = "h2"
    managed.ingest("main", "push", "p", "head_changed")
    managed.ingest("main", "after", "p", "comment_added", key="sam", value="On the new commit")
    check("a new commit resets it", len(managed.held("main", "v")) == 3)
    managed.comments = "ask"
    managed.ingest("main", "asked", "p", "comment_added", key="sam", value="Now ask me")
    check("ask me always asks", len(managed.held("main", "v")) == 4)


def n3_accounts_caches_and_counts(new):
    home, work = new(), new("work")
    opened(home)
    opened(work, design="payroll")
    check("caller", not Client((work, "sam")).inbox())
    client = Client((home, "drew"), (work, "drew"))
    check("same id, two Hosts", len(client.inbox()) == 2)
    work.online = False
    card = card_for(client, "work")
    refused("offline", lambda: client.decide(card, "drew", "v2-0", "tap"))
    client.now = 61
    at = ("work", "main", "drew")
    check("aged", client.inbox()[at] == {"count": 1, "live": False, "cards": []})
    work.online = True
    work.combine["main"] = "count"
    check("count only", client.inbox()[at] == {"count": 1, "live": True, "cards": []})
    work.combine["main"] = "titles"
    client.inbox()
    work.revoked.add("drew")
    check("purged", at not in client.inbox())


def n4_nothing_restarts_itself_on_a_claude_plan(new):
    host = new()
    worker = host.start("main", "v", "drew")
    host.fence(worker)
    refused("owner starts", lambda: host.resume(worker, "host"))
    managed = new("managed", claude=False)
    worker = managed.start("main", "v", "drew")
    managed.fence(worker)
    managed.resume(worker, "host")


CASES = [journey] + [f for name, f in list(globals().items()) if name[:3] in
                     ("a1_", "a2_", "a3_", "a4_", "a5_", "a6_", "b1_", "b2_", "b3_", "b4_",
                      "b5_", "d1_", "d2_", "d3_", "n3_", "n4_")]


def interleavings(new, seed, steps=120):
    """Random orders of two schedulers, two phases, crashes, publications and answers."""
    pick = random.Random(seed)
    hosts, sent, fenced, workers = [new(), new()], [], set(), []
    host = hosts[0]
    host.combine["main"] = hosts[1].combine["main"] = "titles"
    for phase in "ab":
        host.grant("main", phase, "comment")
    host.publish("main", "d", "r1", "drew")
    cards, leased = [], []

    def unknown(worker):
        return host.one("SELECT 1 FROM effect WHERE phase=? AND state='sent'", worker[1])

    def step():
        h, n = pick.choice(hosts), len(cards) + len(leased) + len(workers)
        w = pick.choice(workers[-4:]) if workers else None
        op = pick.choice(["start", "fence", "resume", "resume", "ask", "ask", "word", "see", "see",
                          "answer", "answer", "answer", "lease", "lease", "lease", "save", "save",
                          "act", "settle", "settle"] + ["publish"] * (pick.random() < 0.5))
        if op == "start":
            workers.append(h.start("main", pick.choice("ab"), "drew"))
        elif op == "publish":
            h.publish("main", "d", f"r{pick.randrange(3)}", "drew")
        elif op == "see":
            for group in h.snapshot("drew").values():
                cards.extend(group["cards"])
        elif op == "answer" and cards:
            card = pick.choice(cards[-4:])
            choice = pick.choice(sorted(card["responses"]))
            command = f"t{pick.randrange(30)}"
            if h.answer("drew", card, choice, command) == "recorded":
                check("label shown", h.one("SELECT label FROM answer WHERE command=?", command)
                      == card["responses"][choice])
                number, shown = h.one("SELECT publication,revision FROM design")
                check("answered on current design", card["design"] == "d " + shown and number ==
                      h.one("SELECT publication FROM answer WHERE command=?", command))
        elif w is None:
            return
        elif op == "fence":
            h.fence(w)
            fenced.add(w)
        elif op == "resume":
            workers.append(h.resume(w, "drew")[0])
            check("replaced over an unknown outcome", not unknown(w))
        elif op == "ask":
            h.ask(w, "d", h.one("SELECT revision FROM design"), "?", ["x", "y"])
        elif op == "word":
            q = h.one("SELECT max(id) FROM question")
            if q:
                h.reword(q, "?", pick.sample(["x", "y"], 2))
        elif op == "lease":
            leased.append(h.lease(w)[0])
            check("fenced worker leased", w not in fenced)
        elif op == "save" and leased:
            before = h.one("SELECT count(*) FROM recovery WHERE phase=?", w[1])
            h.commit(w, f"f{n}", pick.choice(leased[-3:]), after=max(0, before - pick.randrange(2)))
            check("fenced worker saved", w not in fenced)
            check("saved over an unknown outcome", not unknown(w))
        elif op == "act":
            def send(a):
                sent.append(a)
                if pick.random() < 0.5:
                    raise Lost

            h.act(w, "comment", f"c{pick.randrange(4)}", send, key=str(n))
        elif op == "settle":
            h.settle("main", f"{pick.choice('ab')}:comment:c{pick.randrange(4)}", "found")

    for _ in range(steps):
        try:
            step()
        except (Refused, Lost):
            pass
        check("one worker", not host.all("SELECT 1 FROM attempt WHERE state<>'closed' GROUP BY phase "
                                         "HAVING count(*)>1"))
        check("sent once", len(sent) == len({":".join(a.split(":")[:3]) for a in sent}))
        check("answer has one delivery, in its own phase", host.one("SELECT count(*) FROM answer") ==
              host.one("SELECT count(*) FROM answer a JOIN question q ON q.id=a.question JOIN event e "
                       "ON e.source='answer:'||a.command JOIN delivery d ON d.seq=e.seq AND "
                       "d.phase=q.phase"))
        check("handled means saved by the same worker", not host.all(
            "SELECT 1 FROM delivery d WHERE state='done' AND NOT EXISTS (SELECT 1 FROM recovery r "
            "WHERE r.phase=d.phase AND r.gen=d.gen)"))


def run(root, off=(), seeds=300):
    for case in [*CASES, *range(seeds)]:
        with tempfile.TemporaryDirectory(dir=root) as folder:
            made = []

            def new(name="home", claude=True):
                made.append(Host(Path(folder) / f"{name}.db", name, off=off, claude=claude))
                return made[-1]

            try:
                interleavings(new, case) if isinstance(case, int) else case(new)
            except Exception as e:
                name = f"random order {case}" if isinstance(case, int) else case.__name__
                return f"{name}: {type(e).__name__}: {e}"
            finally:
                for host in made:
                    host.db.close()
    return None


def panels():
    create = {"version": "1.0", "createSurface": {"surfaceId": "s", "catalogId": CATALOG}}

    def show(*parts, surface="s", **extra):
        return [create, {"version": "1.0", "updateComponents": {
            "surfaceId": surface, "components": list(parts), **extra}}]

    def text(value, **extra):
        return {"id": "root", "component": "PlainText", "text": value, **extra}

    option = {"id": "o", "component": "Option", "label": "Wake", "consequence": "Sooner"}
    group = {"id": "root", "component": "Column", "children": ["o"]}
    check("text", inert(show(text("Snoozed until morning")), "s"))
    check("option", inert(show(group, option), "s"))
    data = {"version": "1.0", "updateDataModel": {
        "surfaceId": "s", "path": "/t", "value": {"@call": "startRun"}}}
    bad = {
        "function in text": show(text({"@call": "startRun", "args": {}})),
        "function behind a binding": [create, data, show(text({"@path": "/t"}))[1]],
        "binding alone": show(text({"@path": "/t"})),
        "button": show({"id": "root", "component": "Button", "action": {"event": {"name": "approve"}}}),
        "other catalog": show(text("x", **{"@catalogId": "basic"})),
        "stock Markdown text": show({"id": "root", "component": "Text", "text": "![x](https://e.test)"}),
        "another card's surface": show(text("Approved"), surface="other"),
        "existing surface": show(text("Approved"))[1:],
        "loop": show({**group, "children": ["root"]}),
        "unreached part": show(text("x"), option),
        "missing parts": [create, {"version": "1.0", "updateComponents": {"surfaceId": "s"}}],
        "agent call": [create, {"version": "1.0", "callRendererFunction": {}}],
        "data upload": [{"version": "1.0", "createSurface": {
            "surfaceId": "s", "catalogId": CATALOG, "sendDataModel": True}}, show(text("x"))[1]],
        "not a list": None,
    }
    for label, messages in bad.items():
        check(label, not inert(messages, "s"))
    return len(bad)


def main():
    with tempfile.TemporaryDirectory() as root:
        failed = run(root)
        if failed:
            sys.exit("FAILED with every rule on. " + failed)
        print(f"passed: 1 journey, {len(CASES) - 1} named cases, 300 random orders")
        missed = []
        for rule, meaning in RULES.items():
            noticed = run(root, off={rule})
            print(f"  {rule:15} {noticed or 'NOT NOTICED'}")
            if not noticed:
                missed.append(rule)
        print(f"{panels()} unsafe panels rejected, 2 plain ones accepted")
        if missed:
            sys.exit("Removing these went unnoticed: " + ", ".join(missed))
        print(f"{len(RULES)} rules, each noticed when removed")


if __name__ == "__main__":
    main()
