import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, DB_PATH, SCREENSHOTS_DIR } from './config.js';

let dbInstance = null;

/**
 * Returns the singleton SQLite database connection, initializing schema if needed.
 */
export function getDb() {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portal TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT,
      location TEXT,
      modality TEXT,
      salary TEXT,
      published_text TEXT,
      url TEXT NOT NULL,
      score INTEGER DEFAULT 0,
      matched_keywords TEXT,
      status TEXT DEFAULT 'new',
      note TEXT,
      telegram_message_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(portal, external_id)
    );

    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      total_scanned INTEGER DEFAULT 0,
      new_saved INTEGER DEFAULT 0,
      notified INTEGER DEFAULT 0,
      warnings TEXT
    );

    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  const existingCols = new Set(
    db.prepare('PRAGMA table_info(jobs)').all().map((col) => col.name),
  );
  if (!existingCols.has('applicants_count')) {
    db.exec('ALTER TABLE jobs ADD COLUMN applicants_count INTEGER');
  }
  if (!existingCols.has('age_hours')) {
    db.exec('ALTER TABLE jobs ADD COLUMN age_hours REAL');
  }
  if (!existingCols.has('summary')) {
    db.exec('ALTER TABLE jobs ADD COLUMN summary TEXT');
  }
  if (!existingCols.has('experience')) {
    db.exec('ALTER TABLE jobs ADD COLUMN experience TEXT');
  }

  dbInstance = db;
  return dbInstance;
}

/**
 * Inserts a job if unseen (portal, external_id); otherwise returns existing record.
 */
export function upsertJob(job) {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM jobs WHERE portal = ? AND external_id = ?')
    .get(job.portal, String(job.external_id));

  if (existing) {
    return { inserted: false, id: existing.id, job: existing };
  }

  const matchedText = Array.isArray(job.matchedKeywords)
    ? job.matchedKeywords.join(', ')
    : String(job.matchedKeywords || '');

  const result = db
    .prepare(`
      INSERT INTO jobs (
        portal, external_id, title, company, location, modality,
        salary, published_text, url, score, matched_keywords,
        applicants_count, age_hours, summary, experience, status, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      job.portal,
      String(job.external_id),
      job.title,
      job.company || null,
      job.location || null,
      job.modality || null,
      job.salary || null,
      job.publishedText || null,
      job.url,
      Number(job.score || 0),
      matchedText,
      job.applicantsCount ?? null,
      job.ageHours ?? null,
      job.summary || null,
      job.experience || null,
      job.status || 'new',
      job.note || null,
    );

  const id = Number(result.lastInsertRowid);
  const created = getJobById(id);
  return { inserted: true, id, job: created };
}

export function getJobById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id)) || null;
}

export function getJobByExternalId(portal, externalId) {
  const db = getDb();
  return (
    db
      .prepare('SELECT * FROM jobs WHERE portal = ? AND external_id = ?')
      .get(portal, String(externalId)) || null
  );
}

export function updateJobDetails(id, { summary, experience, applicantsCount } = {}) {
  const db = getDb();
  const fields = ['updated_at = CURRENT_TIMESTAMP'];
  const values = [];

  if (summary !== undefined) {
    fields.push('summary = ?');
    values.push(summary);
  }
  if (experience !== undefined) {
    fields.push('experience = ?');
    values.push(experience);
  }
  if (applicantsCount !== undefined) {
    fields.push('applicants_count = ?');
    values.push(applicantsCount);
  }

  values.push(Number(id));
  db.prepare(`UPDATE jobs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getJobById(id);
}

export function updateJobStatus(id, status, extra = {}) {
  const db = getDb();
  const fields = ['status = ?', 'updated_at = CURRENT_TIMESTAMP'];
  const values = [status];

  if (extra.note !== undefined) {
    fields.push('note = ?');
    values.push(extra.note);
  }
  if (extra.telegramMessageId !== undefined) {
    fields.push('telegram_message_id = ?');
    values.push(extra.telegramMessageId);
  }

  values.push(Number(id));
  db.prepare(`UPDATE jobs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getJobById(id);
}

export function getPendingJobs(limit = 15) {
  const db = getDb();
  return db
    .prepare(`
      SELECT * FROM jobs
      WHERE status IN ('new', 'notified')
      ORDER BY score DESC, id DESC
      LIMIT ?
    `)
    .all(Number(limit));
}

export function discardNonCartagenaPending() {
  const db = getDb();
  const res = db
    .prepare(`
      UPDATE jobs
      SET status = 'discarded',
          note = 'Descartada automáticamente al restringir búsqueda únicamente a Cartagena de Indias',
          updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('new', 'notified')
        AND LOWER(COALESCE(location, '') || ' ' || COALESCE(title, '')) NOT LIKE '%cartagena%'
    `)
    .run();
  return Number(res.changes || 0);
}

export function getStats() {
  const db = getDb();
  const rows = db
    .prepare('SELECT status, COUNT(*) AS count FROM jobs GROUP BY status')
    .all();

  const byStatus = {};
  let total = 0;
  for (const row of rows) {
    byStatus[row.status] = Number(row.count);
    total += Number(row.count);
  }

  const lastRun = db
    .prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1')
    .get() || null;

  return { total, byStatus, lastRun };
}

export function recordRun({ startedAt, finishedAt, totalScanned, newSaved, notified, warnings }) {
  const db = getDb();
  const warningsText = Array.isArray(warnings) ? warnings.join(' | ') : (warnings || '');
  const result = db
    .prepare(`
      INSERT INTO runs (started_at, finished_at, total_scanned, new_saved, notified, warnings)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(
      startedAt,
      finishedAt || new Date().toISOString(),
      Number(totalScanned || 0),
      Number(newSaved || 0),
      Number(notified || 0),
      warningsText,
    );
  return Number(result.lastInsertRowid);
}

export function getLastRunAt() {
  const db = getDb();
  const row = db
    .prepare('SELECT COALESCE(finished_at, started_at) AS ts FROM runs ORDER BY id DESC LIMIT 1')
    .get();
  if (!row || !row.ts) return null;
  const parsed = Date.parse(row.ts);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getKv(key) {
  const db = getDb();
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function setKv(key, value) {
  const db = getDb();
  db.prepare(`
    INSERT INTO kv (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value));
}
