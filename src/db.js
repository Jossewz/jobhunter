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

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portal TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT,
      location TEXT,
      url TEXT,
      source TEXT DEFAULT 'portal_sync',
      portal_status TEXT NOT NULL,
      previous_status TEXT,
      applied_text TEXT,
      extra_info TEXT,
      is_active INTEGER DEFAULT 1,
      job_id INTEGER,
      last_checked_at TEXT DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(portal, external_id)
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

function normAppText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Matches a tracked application to any existing scraped job and marks it as applied.
 */
export function linkJobFromApplication({ portal, externalId, url, title, company, portalStatus }) {
  const db = getDb();
  let job = null;

  if (externalId) {
    job = db
      .prepare('SELECT * FROM jobs WHERE portal = ? AND external_id = ?')
      .get(portal, String(externalId));
  }
  if (!job && url) {
    const cleanUrl = String(url).split('#')[0].split('?')[0];
    job = db
      .prepare("SELECT * FROM jobs WHERE portal = ? AND url LIKE ? LIMIT 1")
      .get(portal, `${cleanUrl}%`);
  }
  if (!job && title) {
    const candidates = db
      .prepare('SELECT * FROM jobs WHERE portal = ? ORDER BY id DESC LIMIT 80')
      .all(portal);
    const nTitle = normAppText(title);
    const nComp = normAppText(company);
    job =
      candidates.find((c) => {
        const cTitle = normAppText(c.title);
        const cComp = normAppText(c.company);
        const titleMatch = cTitle === nTitle || (nTitle.length >= 8 && (cTitle.includes(nTitle) || nTitle.includes(cTitle)));
        const compMatch = !nComp || !cComp || cComp.includes(nComp) || nComp.includes(cComp);
        return titleMatch && compMatch;
      }) || null;
  }

  if (job && !['applied', 'already_applied'].includes(job.status)) {
    db.prepare(`
      UPDATE jobs
      SET status = 'applied',
          note = COALESCE(note, '') || CASE WHEN COALESCE(note, '') = '' THEN '' ELSE ' | ' END || ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(`Sincronizado desde portal (${portalStatus || 'Postulado'})`, job.id);
  }

  return job ? job.id : null;
}

/**
 * Upserts a tracked application (bot, portal sync, or manual log) and reports status changes.
 */
export function upsertApplication(app) {
  const db = getDb();
  const portal = String(app.portal || '').trim();
  const externalId = String(app.externalId || app.external_id || '').trim();
  if (!portal || !externalId || !app.title) {
    return { isNew: false, statusChanged: false, previousStatus: null, record: null };
  }

  const existing = db
    .prepare('SELECT * FROM applications WHERE portal = ? AND external_id = ?')
    .get(portal, externalId);

  const portalStatus = String(app.portalStatus || app.portal_status || 'Postulado').trim();
  const isActive = app.isActive === undefined ? 1 : app.isActive ? 1 : 0;
  const linkedJobId =
    app.jobId ??
    existing?.job_id ??
    linkJobFromApplication({
      portal,
      externalId,
      url: app.url,
      title: app.title,
      company: app.company,
      portalStatus,
    });

  if (!existing) {
    const res = db
      .prepare(`
        INSERT INTO applications (
          portal, external_id, title, company, location, url,
          source, portal_status, applied_text, extra_info, is_active, job_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        portal,
        externalId,
        String(app.title).trim(),
        app.company || null,
        app.location || null,
        app.url || null,
        app.source || 'portal_sync',
        portalStatus,
        app.appliedText || null,
        app.extraInfo || null,
        isActive,
        linkedJobId || null,
      );
    const created = db.prepare('SELECT * FROM applications WHERE id = ?').get(Number(res.lastInsertRowid));
    return { isNew: true, statusChanged: false, previousStatus: null, record: created };
  }

  const prevStatus = existing.portal_status;
  const statusChanged =
    normAppText(prevStatus) !== normAppText(portalStatus) && Boolean(portalStatus);

  db.prepare(`
    UPDATE applications
    SET title = COALESCE(?, title),
        company = COALESCE(?, company),
        location = COALESCE(?, location),
        url = COALESCE(?, url),
        portal_status = ?,
        previous_status = CASE WHEN ? THEN ? ELSE previous_status END,
        applied_text = COALESCE(?, applied_text),
        extra_info = COALESCE(?, extra_info),
        is_active = ?,
        job_id = COALESCE(?, job_id),
        last_checked_at = CURRENT_TIMESTAMP,
        updated_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE updated_at END
    WHERE id = ?
  `).run(
    app.title ? String(app.title).trim() : null,
    app.company || null,
    app.location || null,
    app.url || null,
    portalStatus,
    statusChanged ? 1 : 0,
    prevStatus,
    app.appliedText || null,
    app.extraInfo || null,
    isActive,
    linkedJobId || null,
    statusChanged ? 1 : 0,
    existing.id,
  );

  const updated = db.prepare('SELECT * FROM applications WHERE id = ?').get(existing.id);
  return {
    isNew: false,
    statusChanged,
    previousStatus: prevStatus,
    record: updated,
  };
}

export function listApplications({ activeOnly = false, limit = 40 } = {}) {
  const db = getDb();
  const where = activeOnly ? 'WHERE is_active = 1' : '';
  return db
    .prepare(`
      SELECT * FROM applications
      ${where}
      ORDER BY is_active DESC, updated_at DESC, id DESC
      LIMIT ?
    `)
    .all(Number(limit));
}

export function countApplications() {
  const db = getDb();
  const total = db.prepare('SELECT COUNT(*) AS n FROM applications').get()?.n || 0;
  const active = db.prepare('SELECT COUNT(*) AS n FROM applications WHERE is_active = 1').get()?.n || 0;
  return { total: Number(total), active: Number(active) };
}

export function getApplicationById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM applications WHERE id = ?').get(Number(id)) || null;
}

const CLOSED_APP_WORDS = ['vencid', 'finaliz', 'cerrad', 'descart', 'rechaz', 'cancel'];

export function updateManualApplicationStatus(id, newStatus) {
  const db = getDb();
  const existing = getApplicationById(id);
  if (!existing) return null;
  const cleanStatus = String(newStatus || '').trim();
  if (!cleanStatus) return existing;
  const lower = normAppText(cleanStatus);
  const isActive = CLOSED_APP_WORDS.some((w) => lower.includes(w)) ? 0 : 1;

  db.prepare(`
    UPDATE applications
    SET previous_status = portal_status,
        portal_status = ?,
        is_active = ?,
        last_checked_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(cleanStatus, isActive, existing.id);

  return getApplicationById(existing.id);
}
