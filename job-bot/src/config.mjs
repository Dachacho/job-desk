import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Minimal .env loader (no dependency).
 * Loads job-bot/.env first, then the repo-root .env. Existing env wins, so
 * `VAR=... npm run dev` still overrides the file.
 */
function loadDotEnv() {
  const files = [path.join(ROOT, '.env'), path.join(ROOT, '..', '.env')];
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

loadDotEnv();

export const DATA_DIR = path.join(ROOT, 'data');
export const DB_FILE = process.env.JOBDESK_DB
  ? path.resolve(ROOT, process.env.JOBDESK_DB)
  : path.join(DATA_DIR, 'jobdesk.db');
export const CONFIG_FILE = process.env.JOBDESK_CONFIG
  ? path.resolve(ROOT, process.env.JOBDESK_CONFIG)
  : path.join(ROOT, 'config.json');

const DEFAULTS = {
  profile:
    'Backend engineer with 2 years of production experience. TypeScript/Node.js, PHP/Laravel, PostgreSQL, Redis, Docker, queues, and AI/LLM integrations.',
  rate: 'Flexible',
  hours: '20h/week',
  timezone: 'Remote (EU/US overlap)',
  minSalary: 1500,
  experienceYears: 2,
  maxRequiredYears: 3,
  gelToUsd: 0.37,
  quota: 10,
  shortlistSize: 5,
  shortlistScore: 68,
  shortlistScoreGeorgia: 36,
  maxResults: 40,
  opencodeModel: 'opencode-go/deepseek-v4.1-flash',
  sources: {
    mycv: true,
    jobsge: true,
    hrge: true,
    myjobs: true,
    remoteok: true,
    remotive: true,
    jobicy: true,
    himalayas: true,
    hn: true,
    larajobs: true,
    djinni: true,
    arbeitnow: true,
    workingnomads: true,
    euremote: true,
    nodesk: true,
    pyjobs: true,
  },
};

const numberEnv = (key) => {
  const raw = process.env[key];
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

function envOverrides() {
  const disabled = String(process.env.JOBDESK_DISABLED_SOURCES || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  const sources = disabled.length
    ? Object.fromEntries(disabled.map((key) => [key, false]))
    : {};
  return {
    ...(process.env.JOBDESK_PROFILE ? { profile: process.env.JOBDESK_PROFILE } : {}),
    ...(process.env.JOBDESK_RATE ? { rate: process.env.JOBDESK_RATE } : {}),
    ...(process.env.JOBDESK_HOURS ? { hours: process.env.JOBDESK_HOURS } : {}),
    ...(process.env.JOBDESK_TIMEZONE ? { timezone: process.env.JOBDESK_TIMEZONE } : {}),
    ...(process.env.JOBDESK_MIN_SALARY ? { minSalary: numberEnv('JOBDESK_MIN_SALARY') } : {}),
    ...(process.env.JOBDESK_EXPERIENCE_YEARS ? { experienceYears: numberEnv('JOBDESK_EXPERIENCE_YEARS') } : {}),
    ...(process.env.JOBDESK_MAX_YEARS ? { maxRequiredYears: numberEnv('JOBDESK_MAX_YEARS') } : {}),
    ...(process.env.JOBDESK_GEL_TO_USD ? { gelToUsd: numberEnv('JOBDESK_GEL_TO_USD') } : {}),
    ...(process.env.JOBDESK_QUOTA ? { quota: numberEnv('JOBDESK_QUOTA') } : {}),
    ...(process.env.JOBDESK_SHORTLIST_SIZE ? { shortlistSize: numberEnv('JOBDESK_SHORTLIST_SIZE') } : {}),
    ...(process.env.JOBDESK_SHORTLIST_SCORE ? { shortlistScore: numberEnv('JOBDESK_SHORTLIST_SCORE') } : {}),
    ...(process.env.JOBDESK_SHORTLIST_SCORE_GEORGIA ? { shortlistScoreGeorgia: numberEnv('JOBDESK_SHORTLIST_SCORE_GEORGIA') } : {}),
    ...(process.env.JOBDESK_MAX_RESULTS ? { maxResults: numberEnv('JOBDESK_MAX_RESULTS') } : {}),
    ...(process.env.JOBDESK_OPENCODE_MODEL ? { opencodeModel: process.env.JOBDESK_OPENCODE_MODEL } : {}),
    ...(Object.keys(sources).length ? { sources } : {}),
  };
}

export function loadConfig() {
  let user = {};
  try {
    user = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {}
  const env = envOverrides();
  return {
    ...DEFAULTS,
    ...user,
    ...env,
    sources: { ...DEFAULTS.sources, ...(user.sources || {}), ...(env.sources || {}) },
  };
}

export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
