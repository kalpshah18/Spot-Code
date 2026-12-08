"""Learner store: one SQLite file holding engineers, skill scores, tasks, learning cards and file stats."""
import json
import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS engineers (
    id TEXT PRIMARY KEY,
    k_teach REAL NOT NULL,
    k_partial REAL NOT NULL,
    weekly_hours REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS mastery (
    engineer_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    m REAL NOT NULL,
    last_seen TEXT,
    times_taught INTEGER NOT NULL DEFAULT 0,
    times_solo INTEGER NOT NULL DEFAULT 0,
    hints_last INTEGER,
    PRIMARY KEY (engineer_id, topic)
);
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    engineer_id TEXT NOT NULL,
    description TEXT NOT NULL,
    deadline TEXT NOT NULL,
    created TEXT NOT NULL,
    topics TEXT NOT NULL,
    inputs TEXT NOT NULL,
    risk_level TEXT NOT NULL,
    risk_reasons TEXT NOT NULL,
    risk_stage TEXT NOT NULL DEFAULT 'pre',
    risk_escalated INTEGER NOT NULL DEFAULT 0,
    t_do REAL NOT NULL,
    t_do_source TEXT NOT NULL,
    ideal_mode TEXT,
    mode TEXT,
    decision_path TEXT,
    learning_cost REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    actual_hours REAL,
    actual_learning_cost REAL,
    hints_used INTEGER,
    wrote_solo INTEGER,
    tests_passed INTEGER,
    stepped_down INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    engineer_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    task_id INTEGER,
    created TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS file_stats (
    path TEXT PRIMARY KEY,
    bugfix_commits_90d INTEGER NOT NULL DEFAULT 0,
    coverage_pct REAL
);
"""

JSON_COLUMNS = {"topics", "inputs", "risk_reasons", "decision_path"}


class Store:
    def __init__(self, path):
        # The MCP server runs tools on worker threads; server.py serialises calls with a lock.
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    # engineers
    def engineer(self, engineer_id, cfg):
        row = self.db.execute("SELECT * FROM engineers WHERE id = ?", (engineer_id,)).fetchone()
        if row is None:
            self.db.execute(
                "INSERT INTO engineers (id, k_teach, k_partial, weekly_hours) VALUES (?, ?, ?, ?)",
                (engineer_id, cfg["k_teach_default"], cfg["k_partial_default"], cfg["weekly_working_hours"]),
            )
            self.db.commit()
            row = self.db.execute("SELECT * FROM engineers WHERE id = ?", (engineer_id,)).fetchone()
        return dict(row)

    def set_k(self, engineer_id, column, value):
        assert column in ("k_teach", "k_partial")
        self.db.execute(f"UPDATE engineers SET {column} = ? WHERE id = ?", (value, engineer_id))
        self.db.commit()

    # mastery
    def mastery(self, engineer_id, topic):
        row = self.db.execute(
            "SELECT * FROM mastery WHERE engineer_id = ? AND topic = ?", (engineer_id, topic)
        ).fetchone()
        return dict(row) if row else None

    def all_mastery(self, engineer_id):
        rows = self.db.execute("SELECT * FROM mastery WHERE engineer_id = ? ORDER BY topic", (engineer_id,))
        return [dict(r) for r in rows]

    def upsert_mastery(self, engineer_id, topic, m, last_seen, taught_inc=0, solo_inc=0, hints_last=None):
        self.db.execute(
            """INSERT INTO mastery (engineer_id, topic, m, last_seen, times_taught, times_solo, hints_last)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT (engineer_id, topic) DO UPDATE SET
                 m = excluded.m,
                 last_seen = COALESCE(excluded.last_seen, mastery.last_seen),
                 times_taught = mastery.times_taught + ?,
                 times_solo = mastery.times_solo + ?,
                 hints_last = COALESCE(excluded.hints_last, mastery.hints_last)""",
            (engineer_id, topic, m, last_seen, taught_inc, solo_inc, hints_last, taught_inc, solo_inc),
        )
        self.db.commit()

    # tasks
    def insert_task(self, **fields):
        fields = {k: (json.dumps(v) if k in JSON_COLUMNS else v) for k, v in fields.items()}
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        cur = self.db.execute(f"INSERT INTO tasks ({cols}) VALUES ({marks})", tuple(fields.values()))
        self.db.commit()
        return cur.lastrowid

    def update_task(self, task_id, **fields):
        fields = {k: (json.dumps(v) if k in JSON_COLUMNS else v) for k, v in fields.items()}
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.db.execute(f"UPDATE tasks SET {sets} WHERE id = ?", (*fields.values(), task_id))
        self.db.commit()

    def task(self, task_id):
        row = self.db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if row is None:
            raise ValueError(f"No task with id {task_id}")
        out = dict(row)
        for k in JSON_COLUMNS:
            if out.get(k) is not None:
                out[k] = json.loads(out[k])
        return out

    def recent_tasks(self, engineer_id, limit=10):
        rows = self.db.execute(
            "SELECT id, description, mode, risk_level, status, created FROM tasks WHERE engineer_id = ? ORDER BY id DESC LIMIT ?",
            (engineer_id, limit),
        )
        return [dict(r) for r in rows]

    def learning_hours_spent(self, engineer_id, since_iso):
        """Planned cost for open tasks, actual cost for finished ones, since the start of the period."""
        row = self.db.execute(
            """SELECT COALESCE(SUM(CASE WHEN status = 'done' THEN COALESCE(actual_learning_cost, 0)
                                       WHEN status IN ('open', 'awaiting_quick_check') THEN learning_cost
                                       ELSE 0 END), 0)
               FROM tasks WHERE engineer_id = ? AND created >= ?""",
            (engineer_id, since_iso),
        ).fetchone()
        return float(row[0])

    # learning cards
    def add_card(self, engineer_id, topic, task_id, created):
        cur = self.db.execute(
            "INSERT INTO cards (engineer_id, topic, task_id, created) VALUES (?, ?, ?, ?)",
            (engineer_id, topic, task_id, created),
        )
        self.db.commit()
        return cur.lastrowid

    def open_cards(self, engineer_id):
        rows = self.db.execute(
            "SELECT id, topic, task_id, created FROM cards WHERE engineer_id = ? AND status = 'open' ORDER BY id",
            (engineer_id,),
        )
        return [dict(r) for r in rows]

    def close_cards(self, engineer_id, topic):
        cur = self.db.execute(
            "UPDATE cards SET status = 'done' WHERE engineer_id = ? AND topic = ? AND status = 'open'",
            (engineer_id, topic),
        )
        self.db.commit()
        return cur.rowcount

    # file stats
    def file_stat(self, path):
        row = self.db.execute("SELECT * FROM file_stats WHERE path = ?", (path,)).fetchone()
        return dict(row) if row else None

    def set_file_stat(self, path, bugfix_commits_90d, coverage_pct):
        self.db.execute(
            """INSERT INTO file_stats (path, bugfix_commits_90d, coverage_pct) VALUES (?, ?, ?)
               ON CONFLICT (path) DO UPDATE SET bugfix_commits_90d = excluded.bugfix_commits_90d,
                                                coverage_pct = excluded.coverage_pct""",
            (path, bugfix_commits_90d, coverage_pct),
        )
        self.db.commit()
