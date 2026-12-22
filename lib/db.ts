import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_DIR, DATA_DIR, DB_FILE, MEDIA_DIR } from './config';
import { DEFAULT_RULES } from './rules';
import { DEFAULT_OPTS } from './questions';
import { SAMPLE_QUESTIONS } from './seed';
import { DEFAULT_TEAMS } from './teams';

/**
 * One SQLite file holds everything: questions, uploads, teams, rules, shows and every show's event log.
 * Schema changes are numbered migrations tracked in PRAGMA user_version.
 */

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE teams (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL,
    ink         TEXT NOT NULL,
    sound       INTEGER NOT NULL CHECK (sound BETWEEN 1 AND 4),
    sort        INTEGER NOT NULL,
    buzz_code   TEXT NOT NULL UNIQUE,
    device      TEXT,
    device_info TEXT NOT NULL DEFAULT '',
    paired_at   TEXT,
    pair_open   INTEGER NOT NULL DEFAULT 1
  );

  -- Uploaded clips and pictures. The file itself is media/<id>.<ext> in the data folder; it never changes under its id.
  CREATE TABLE media (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('audio','video','image')),
    name        TEXT NOT NULL,
    file        TEXT NOT NULL,
    mime        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    sha256      TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    width       INTEGER NOT NULL DEFAULT 0,
    height      INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX media_sha ON media(sha256);

  CREATE TABLE questions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    round      INTEGER NOT NULL CHECK (round BETWEEN 0 AND 5),
    pos        INTEGER NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('text','dialogue','song','video','picture')),
    text       TEXT NOT NULL DEFAULT '',
    answer     TEXT NOT NULL DEFAULT '',
    sub        TEXT NOT NULL DEFAULT '',
    also       TEXT NOT NULL DEFAULT '[]',
    clue       TEXT NOT NULL DEFAULT '',
    fact       TEXT NOT NULL DEFAULT '',
    note       TEXT NOT NULL DEFAULT '',
    buzz_sec   INTEGER,
    media_id   TEXT REFERENCES media(id) ON DELETE SET NULL,
    opts       TEXT NOT NULL DEFAULT '{}',
    version    INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX questions_order ON questions(round, pos);

  -- Every change to a question, with the row before and after, so any change (a delete too) can be taken back.
  CREATE TABLE changes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          TEXT NOT NULL,
    question_id INTEGER NOT NULL,
    summary     TEXT NOT NULL,
    before      TEXT,
    after       TEXT,
    undone      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX changes_q ON changes(question_id, id);

  CREATE TABLE shows (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    ended_at   TEXT
  );

  -- The show's event log. Undo marks events undone instead of deleting them, so the full record stays.
  CREATE TABLE events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    seq     INTEGER NOT NULL,
    at      INTEGER NOT NULL,
    type    TEXT NOT NULL,
    payload TEXT NOT NULL,
    undone  INTEGER NOT NULL DEFAULT 0,
    UNIQUE (show_id, seq)
  );

  CREATE TABLE audit (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    at     TEXT NOT NULL,
    who    TEXT NOT NULL,
    action TEXT NOT NULL
  );
  `,
];

let handle: DatabaseSync | null = null;

export function buzzCode(team: string): string {
  return `${team}-${String(1000 + Math.floor(Math.random() * 9000))}`;
}

function seedDefaults(d: DatabaseSync) {
  const now = new Date().toISOString();
  const has = (sql: string) => (d.prepare(sql).get() as { n: number }).n > 0;
  if (!has('SELECT COUNT(*) AS n FROM teams')) {
    const ins = d.prepare('INSERT INTO teams (id, name, color, ink, sound, sort, buzz_code) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const t of DEFAULT_TEAMS) ins.run(t.id, t.name, t.color, t.ink, t.sound, t.sort, buzzCode(t.id));
  }
  if (!has("SELECT COUNT(*) AS n FROM settings WHERE key = 'rules'")) {
    d.prepare("INSERT INTO settings (key, value) VALUES ('rules', ?)").run(JSON.stringify(DEFAULT_RULES));
  }
  // Sample questions come once, with a brand-new database: an emptied question bank stays empty.
  if (!has("SELECT COUNT(*) AS n FROM settings WHERE key = 'seeded'")) {
    d.prepare("INSERT INTO settings (key, value) VALUES ('seeded', ?)").run(now);
    const ins = d.prepare('INSERT INTO questions (round, pos, kind, text, answer, sub, also, clue, fact, opts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const pos: Record<number, number> = {};
    for (const q of SAMPLE_QUESTIONS) {
      pos[q.round] = (pos[q.round] ?? 0) + 1;
      ins.run(q.round, pos[q.round], 'text', q.text, q.answer, q.sub, JSON.stringify(q.also), q.clue, q.fact, JSON.stringify(DEFAULT_OPTS), now, now);
    }
  }
  if (!has('SELECT COUNT(*) AS n FROM shows')) {
    const r = d.prepare('INSERT INTO shows (name, created_at) VALUES (?, ?)').run('Christmas party', now);
    d.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('current_show', ?)").run(String(r.lastInsertRowid));
  }
}

export function openDb(file = DB_FILE): DatabaseSync {
  if (file !== ':memory:') {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const v = (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let i = v; i < MIGRATIONS.length; i++) {
    d.exec('BEGIN');
    try {
      d.exec(MIGRATIONS[i]);
      d.exec(`PRAGMA user_version = ${i + 1}`);
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  }
  seedDefaults(d);
  return d;
}

/** The shared connection for this process (the realtime hub and the admin routes each open one). */
export function db(): DatabaseSync {
  if (!handle) handle = openDb();
  return handle;
}

const inTx = new WeakSet<DatabaseSync>();
/** All or nothing. Inside another tx on the same connection, it simply joins that one. */
export function tx<T>(d: DatabaseSync, f: () => T): T {
  if (inTx.has(d)) return f();
  d.exec('BEGIN IMMEDIATE');
  inTx.add(d);
  try {
    const r = f();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  } finally {
    inTx.delete(d);
  }
}
