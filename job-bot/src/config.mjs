import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const DB_FILE = process.env.JOBDESK_DB || path.join(DATA_DIR, 'jobdesk.db');
export const CONFIG_FILE = path.join(ROOT, 'config.json');

const DEFAULTS = {
  profile:
    'Backend engineer with 2 years of production experience. TypeScript/Node.js and PHP/Laravel, PostgreSQL, Redis, Docker. Built a BullMQ-style job queue at 400+ jobs/sec with retries and durable persistence. Cut Gemini inference latency 67%. Built third-party provider integrations and white-label configuration. Shipped a full AI SaaS with auth, billing, and 139 tests in ~48 hours.',
  rate: 'Flexible',
  hours: '20h/week',
  timezone: 'GMT+4 (Tbilisi), overlap with EU and US mornings',
  minSalary: 1500,
  experienceYears: 2,
  maxRequiredYears: 3,
  gelToUsd: 0.37,
  quota: 10,
  shortlistSize: 5,
  shortlistScore: 62,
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
    jobspresso: true,
  },
};

export function loadConfig() {
  let user = {};
  try {
    user = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {}
  return {
    ...DEFAULTS,
    ...user,
    sources: { ...DEFAULTS.sources, ...(user.sources || {}) },
  };
}

export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
