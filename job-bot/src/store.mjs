import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_FILE, DATA_DIR, ensureDataDir, loadConfig } from './config.mjs';
import { addDays, dayKey, detectLanguage, isoNow } from './util.mjs';
import { evaluate } from './score.mjs';

let db;
let cachedSettings;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  source TEXT,
  region TEXT DEFAULT 'global',
  title TEXT NOT NULL,
  company TEXT DEFAULT '',
  url TEXT DEFAULT '',
  location TEXT DEFAULT '',
  salary TEXT DEFAULT '',
  job_type TEXT DEFAULT '',
  tags TEXT DEFAULT '[]',
  description TEXT DEFAULT '',
  date TEXT DEFAULT '',
  score INTEGER DEFAULT 0,
  fit INTEGER DEFAULT 0,
  eligibility INTEGER DEFAULT 0,
  money INTEGER DEFAULT 0,
  speed INTEGER DEFAULT 0,
  breakdown TEXT DEFAULT '{}',
  reasons TEXT DEFAULT '[]',
  warnings TEXT DEFAULT '[]',
  blockers TEXT DEFAULT '[]',
  role_family TEXT DEFAULT '',
  skills TEXT DEFAULT '[]',
  is_part INTEGER DEFAULT 0,
  is_contract INTEGER DEFAULT 0,
  hidden INTEGER DEFAULT 0,
  curated INTEGER DEFAULT 0,
  shortlist INTEGER DEFAULT 0,
  intern INTEGER DEFAULT 0,
  language TEXT DEFAULT 'en',
  status TEXT DEFAULT 'new',
  notes TEXT DEFAULT '',
  tailored_tex TEXT,
  tailored_pdf TEXT,
  tailored_by TEXT,
  tailored_at TEXT,
  created_at TEXT,
  updated_at TEXT,
  applied_at TEXT,
  follow_up_at TEXT,
  follow_up_count INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT,
  type TEXT NOT NULL,
  meta TEXT DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS source_runs (
  key TEXT PRIMARY KEY,
  name TEXT,
  region TEXT DEFAULT 'global',
  count INTEGER DEFAULT 0,
  ms INTEGER DEFAULT 0,
  ok INTEGER DEFAULT 1,
  error TEXT DEFAULT '',
  fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_score ON jobs(score DESC);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, created_at);
`;

const parse = (s, fallback) => {
  try { return JSON.parse(s); } catch { return fallback; }
};

function rowToJob(row) {
  if (!row) return null;
  const { proposal, drafted_by, ...rest } = row;
  return {
    ...rest,
    tags: parse(row.tags, []),
    breakdown: parse(row.breakdown, {}),
    reasons: parse(row.reasons, []),
    warnings: parse(row.warnings, []),
    blockers: parse(row.blockers, []),
    roleFamily: row.role_family || '',
    skills: parse(row.skills, []),
    is_part: !!row.is_part,
    is_contract: !!row.is_contract,
    hidden: !!row.hidden,
    curated: !!row.curated,
    shortlist: !!row.shortlist,
    intern: !!row.intern,
    language: row.language || 'en',
  };
}

export function init() {
  ensureDataDir();
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);

  const cols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name));
  for (const [col, def] of [['is_part', 'INTEGER DEFAULT 0'], ['is_contract', 'INTEGER DEFAULT 0'], ['hidden', 'INTEGER DEFAULT 0'], ['curated', 'INTEGER DEFAULT 0'], ['shortlist', 'INTEGER DEFAULT 0'], ['intern', 'INTEGER DEFAULT 0'], ['language', "TEXT DEFAULT 'en'"], ['region', "TEXT DEFAULT 'global'"], ['blockers', "TEXT DEFAULT '[]'"], ['role_family', "TEXT DEFAULT ''"], ['tailored_tex', 'TEXT'], ['tailored_pdf', 'TEXT'], ['tailored_by', 'TEXT'], ['tailored_at', 'TEXT']]) {
    if (!cols.has(col)) db.exec(`ALTER TABLE jobs ADD COLUMN ${col} ${def}`);
  }

  const row = db.prepare('SELECT data FROM settings WHERE id = 1').get();
  if (!row) {
    cachedSettings = loadConfig();
    db.prepare('INSERT INTO settings (id, data) VALUES (1, ?)').run(JSON.stringify(cachedSettings));
  } else {
    cachedSettings = { ...loadConfig(), ...parse(row.data, {}) };
  }

  seedFromJson();
  if (!cachedSettings.seededAt) {
    cachedSettings.seededAt = isoNow();
    db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify(cachedSettings));
  }
  return db;
}

function seedFromJson() {
  if (cachedSettings.seededAt) return;
  const count = db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n;
  if (count > 0) return;
  const file = path.join(DATA_DIR, 'jobs.json');
  if (!fs.existsSync(file)) return;
  try {
    const jobs = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(jobs) && jobs.length) upsertJobs(jobs);
  } catch {}
}

export function upsertJobs(jobs) {
  const now = isoNow();
  const stmt = db.prepare(`
    INSERT INTO jobs (
      id, source, region, title, company, url, location, salary, job_type, tags, description, date,
      score, fit, eligibility, money, speed, breakdown, reasons, warnings, blockers, role_family, skills,
      is_part, is_contract, curated, shortlist, intern, language,
      status, notes, created_at, updated_at, applied_at, follow_up_at, follow_up_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, NULL, NULL, 0)
    ON CONFLICT(id) DO UPDATE SET
      source = excluded.source,
      region = excluded.region,
      title = excluded.title,
      company = excluded.company,
      url = excluded.url,
      location = excluded.location,
      salary = excluded.salary,
      job_type = excluded.job_type,
      tags = excluded.tags,
      description = excluded.description,
      date = excluded.date,
      score = excluded.score,
      fit = excluded.fit,
      eligibility = excluded.eligibility,
      money = excluded.money,
      speed = excluded.speed,
      breakdown = excluded.breakdown,
      reasons = excluded.reasons,
      warnings = excluded.warnings,
      blockers = excluded.blockers,
      role_family = excluded.role_family,
      skills = excluded.skills,
      is_part = excluded.is_part,
      is_contract = excluded.is_contract,
      curated = excluded.curated,
      shortlist = excluded.shortlist,
      intern = excluded.intern,
      language = excluded.language,
      hidden = 0,
      updated_at = excluded.updated_at
  `);

  let added = 0;
  for (const j of jobs) {
    const exists = db.prepare('SELECT id FROM jobs WHERE id = ?').get(j.id);
    if (!exists) added++;
    stmt.run(
      j.id,
      j.source || 'Unknown',
      j.region || 'global',
      j.title || 'Untitled',
      j.company || '',
      j.url || '',
      j.location || 'Remote',
      j.salary || '',
      j.job_type || j.jobType || '',
      JSON.stringify(j.tags || []),
      j.description || '',
      j.date || '',
      Math.round(j.score || 0),
      Math.round(j.fit || 0),
      Math.round(j.eligibility || 0),
      Math.round(j.money || 0),
      Math.round(j.speed || 0),
      JSON.stringify(j.breakdown || {}),
      JSON.stringify(j.reasons || []),
      JSON.stringify(j.warnings || []),
      JSON.stringify(j.blockers || []),
      j.roleFamily || '',
      JSON.stringify(j.skills || []),
      j.is_part ? 1 : 0,
      j.is_contract ? 1 : 0,
      j.curated ? 1 : 0,
      j.shortlist ? 1 : 0,
      j.intern ? 1 : 0,
      j.language || detectLanguage(j.description),
      j.notes || '',
      now,
      now,
    );
  }
  return { added, total: jobs.length };
}

export function listJobs({ status, q, source, region, sort = 'score', limit = 2000, includeHidden = false } = {}) {
  const where = includeHidden ? [] : ['hidden = 0'];
  const args = [];
  if (status && status !== 'all') {
    if (status === 'active') where.push("status IN ('new','applied','interview')");
    else { where.push('status = ?'); args.push(status); }
  }
  if (source) { where.push('source = ?'); args.push(source); }
  if (region) { where.push('region = ?'); args.push(region); }
  if (q) {
    where.push('(lower(title) LIKE ? OR lower(company) LIKE ? OR lower(description) LIKE ?)');
    const term = `%${String(q).toLowerCase()}%`;
    args.push(term, term, term);
  }
  const order = sort === 'date' ? 'date DESC, score DESC' : sort === 'company' ? 'company COLLATE NOCASE ASC' : 'score DESC, date DESC';
  const sql = `SELECT * FROM jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order} LIMIT ?`;
  return db.prepare(sql).all(...args, limit).map(rowToJob);
}

export function getJob(id) {
  return rowToJob(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id));
}

export function updateJob(id, patch) {
  const job = getJob(id);
  if (!job) return null;
  const now = isoNow();
  const next = {
    status: patch.status ?? job.status,
    notes: patch.notes ?? job.notes,
    applied_at: patch.applied_at ?? job.applied_at,
    follow_up_at: patch.follow_up_at ?? job.follow_up_at,
    follow_up_count: patch.follow_up_count ?? job.follow_up_count,
  };

  if (patch.status && patch.status !== job.status) {
    addEvent(id, `status:${patch.status}`, { from: job.status, to: patch.status });
    if (patch.status === 'applied' && !job.applied_at) {
      next.applied_at = now;
      next.follow_up_at = addDays(now, 2);
      addEvent(id, 'applied', {});
    }
    if (patch.status === 'followed_up') {
      next.follow_up_count = (job.follow_up_count || 0) + 1;
      next.follow_up_at = addDays(now, 3);
      next.status = 'applied';
      addEvent(id, 'followed_up', {});
    }
  }

  db.prepare(`
    UPDATE jobs SET status = ?, notes = ?, applied_at = ?, follow_up_at = ?, follow_up_count = ?, updated_at = ?
    WHERE id = ?
  `).run(next.status, next.notes, next.applied_at, next.follow_up_at, next.follow_up_count, now, id);

  return getJob(id);
}

export function addEvent(jobId, type, meta = {}) {
  db.prepare('INSERT INTO events (job_id, type, meta, created_at) VALUES (?, ?, ?, ?)')
    .run(jobId, type, JSON.stringify(meta), isoNow());
}

export function saveTailored(id, { tex, pdf, by }) {
  db.prepare(`
    UPDATE jobs SET tailored_tex = ?, tailored_pdf = ?, tailored_by = ?, tailored_at = ?, updated_at = ?
    WHERE id = ?
  `).run(tex, pdf, by, isoNow(), isoNow(), id);
  return getJob(id);
}

export function saveSourceRuns(reports = [], meta = []) {
  const byKey = Object.fromEntries(meta.map((s) => [s.key, s]));
  const now = isoNow();
  const stmt = db.prepare(`
    INSERT INTO source_runs (key, name, region, count, ms, ok, error, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      name = excluded.name, region = excluded.region, count = excluded.count,
      ms = excluded.ms, ok = excluded.ok, error = excluded.error, fetched_at = excluded.fetched_at
  `);
  for (const r of reports) {
    const m = byKey[r.key] || {};
    stmt.run(r.key, r.name || m.name || r.key, m.region || 'global', r.count || 0, r.ms || 0, r.ok ? 1 : 0, r.error || '', now);
  }
  // Drop adapters that no longer exist (e.g. a retired source), so the
  // Sources page cannot report a stale failure forever.
  const keys = reports.map((r) => r.key);
  if (keys.length) {
    db.prepare(`DELETE FROM source_runs WHERE key NOT IN (${keys.map(() => '?').join(',')})`).run(...keys);
  }
  return getSourceRuns();
}

export function getSourceRuns() {
  return db.prepare('SELECT * FROM source_runs ORDER BY region DESC, name ASC').all()
    .map((r) => ({ ...r, ok: !!r.ok }));
}

export function getSettings() {
  return cachedSettings;
}

export function saveSettings(patch) {
  cachedSettings = { ...cachedSettings, ...patch, sources: { ...cachedSettings.sources, ...(patch.sources || {}) } };
  db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify(cachedSettings));
  return cachedSettings;
}

export function reconcile(settings = cachedSettings) {
  const rows = db.prepare("SELECT * FROM jobs WHERE status = 'new'").all();
  const upd = db.prepare(`
    UPDATE jobs SET score = ?, fit = ?, eligibility = ?, money = ?, speed = ?,
      breakdown = ?, reasons = ?, warnings = ?, blockers = ?, role_family = ?, skills = ?, is_part = ?, is_contract = ?,
      curated = ?, shortlist = ?, intern = ?, hidden = ?, updated_at = ? WHERE id = ?
  `);
  for (const row of rows) {
    const job = rowToJob(row);
    const ev = evaluate(job, settings, { manual: job.source === 'Manual' });
    const hide = job.source !== 'Manual' && !ev.isEng && !ev.intern ? 1 : 0;
    upd.run(
      Math.round(ev.score), Math.round(ev.fit), Math.round(ev.eligibility), Math.round(ev.money), Math.round(ev.speed),
      JSON.stringify(ev.breakdown || {}), JSON.stringify(ev.reasons || []), JSON.stringify(ev.warnings || []),
      JSON.stringify(ev.blockers || []), ev.roleFamily || '', JSON.stringify(ev.skills || []),
      ev.partTime ? 1 : 0, ev.contract ? 1 : 0,
      ev.curated ? 1 : 0, ev.shortlist ? 1 : 0, ev.intern ? 1 : 0, hide, isoNow(), job.id,
    );
  }
}

export function stats() {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM jobs WHERE hidden = 0 GROUP BY status').all();
  const counts = Object.fromEntries(rows.map((r) => [r.status, r.n]));
  const total = db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE hidden = 0').get().n;
  const avg = db.prepare('SELECT AVG(score) AS a FROM jobs WHERE hidden = 0').get().a || 0;
  const appliedEvents = db.prepare("SELECT created_at FROM events WHERE type = 'applied' ORDER BY created_at DESC").all();
  const appliedDays = [...new Set(appliedEvents.map((e) => dayKey(e.created_at)))];
  const today = dayKey();
  const todayApplied = appliedEvents.filter((e) => dayKey(e.created_at) === today).length;

  let streak = 0;
  const set = new Set(appliedDays);
  const cursor = new Date();
  if (!set.has(dayKey(cursor.toISOString()))) cursor.setDate(cursor.getDate() - 1);
  while (set.has(dayKey(cursor.toISOString()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const interviewed = (counts.interview || 0) + (counts.offer || 0);
  const applied = (counts.applied || 0) + interviewed + (counts.rejected || 0);
  const replyRate = applied ? Math.round((interviewed / applied) * 100) : 0;

  return {
    total,
    new: counts.new || 0,
    curated: db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'new' AND curated = 1 AND hidden = 0").get().n,
    shortlist: db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'new' AND shortlist = 1 AND hidden = 0").get().n,
    internships: db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'new' AND intern = 1 AND hidden = 0").get().n,
    applied: counts.applied || 0,
    interview: counts.interview || 0,
    offer: counts.offer || 0,
    rejected: counts.rejected || 0,
    skipped: counts.skipped || 0,
    avgScore: Math.round(avg),
    todayApplied,
    streak,
    replyRate,
    followUpsDue: db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'applied' AND follow_up_at IS NOT NULL AND follow_up_at <= ?").get(isoNow()).n,
  };
}

export function analytics() {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(dayKey(d.toISOString()));
  }
  const events = db.prepare("SELECT created_at FROM events WHERE type = 'applied'").all();
  const byDay = Object.fromEntries(days.map((d) => [d, 0]));
  for (const e of events) {
    const k = dayKey(e.created_at);
    if (k in byDay) byDay[k]++;
  }
  const sources = db.prepare('SELECT source, COUNT(*) AS n FROM jobs WHERE hidden = 0 GROUP BY source ORDER BY n DESC').all();
  const buckets = db.prepare(`
    SELECT CASE
      WHEN score >= 80 THEN '80-100'
      WHEN score >= 60 THEN '60-79'
      WHEN score >= 40 THEN '40-59'
      WHEN score >= 20 THEN '20-39'
      ELSE '0-19' END AS bucket, COUNT(*) AS n
    FROM jobs WHERE hidden = 0 GROUP BY bucket
  `).all();
  return {
    days: days.map((d) => ({ day: d, applied: byDay[d] })),
    sources,
    buckets,
    stats: stats(),
  };
}

export function exportAll() {
  return {
    exportedAt: isoNow(),
    settings: cachedSettings,
    jobs: db.prepare('SELECT * FROM jobs ORDER BY score DESC').all().map(rowToJob),
    events: db.prepare('SELECT * FROM events ORDER BY created_at DESC').all(),
  };
}

export function exportCsv() {
  const jobs = db.prepare('SELECT title, company, source, location, salary, score, status, url, applied_at, follow_up_at FROM jobs ORDER BY score DESC').all();
  const header = ['title', 'company', 'source', 'location', 'salary', 'score', 'status', 'url', 'applied_at', 'follow_up_at'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [header.join(','), ...jobs.map((j) => header.map((h) => esc(j[h])).join(','))].join('\n');
}

export function resetJobs() {
  db.exec('DELETE FROM jobs; DELETE FROM events;');
}

export function dueFollowUps() {
  return db.prepare("SELECT * FROM jobs WHERE status = 'applied' AND follow_up_at IS NOT NULL AND follow_up_at <= ? ORDER BY follow_up_at ASC").all(isoNow()).map(rowToJob);
}
