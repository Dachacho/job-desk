import { execFile } from 'node:child_process';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

export const clean = (html) =>
  String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

export const lower = (s) => String(s ?? '').toLowerCase();

export const stripFences = (t) =>
  String(t ?? '').replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();

export const daysAgo = (d) => {
  const t = Date.parse(d);
  if (!t) return 999;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
};

export const isoNow = () => new Date().toISOString();

export const addDays = (iso, n) => {
  const d = new Date(iso || Date.now());
  d.setDate(d.getDate() + n);
  return d.toISOString();
};

export const dayKey = (iso = new Date().toISOString()) => String(iso).slice(0, 10);

export function hash(s) {
  let h = 0;
  const str = String(s ?? '');
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

export const execFileAsync = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).slice(0, 600)));
      else resolve(stdout);
    });
  });

export function parseSalary(text, gelRate = 0.37) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const isGel = /gel|₾|ლარი|\blari\b/i.test(raw);
  const s = raw.toLowerCase().replace(/,/g, '').replace(/–|—/g, '-');
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(k|m)?/g)]
    .map((m) => ({ n: Number(m[1]) * (m[2] === 'k' ? 1000 : m[2] === 'm' ? 1_000_000 : 1), suffix: m[2] || '' }))
    .filter((x) => x.n > 0);
  if (!nums.length) return null;

  const hourly = /\/\s*(hr|hour)|\bper hour\b|\bhourly\b/.test(s);
  const monthly = /\/\s*(mo|month)|\bper month\b|\bmonthly\b|міс/.test(s);
  const annual = /\/\s*(yr|year)|\bper year\b|\bannual\b|\byearly\b/.test(s);

  let min = nums[0].n;
  let max = nums.length > 1 ? nums[1].n : nums[0].n;

  // "120k" without an explicit period is almost always annual.
  if (!hourly && !monthly && !annual && nums.every((x) => x.n >= 10_000)) {
    min /= 12;
    max /= 12;
  } else if (annual) {
    min /= 12;
    max /= 12;
  } else if (hourly) {
    min *= 160;
    max *= 160;
  } else if (!monthly && nums.every((x) => x.n >= 1_000 && x.n <= 12_000)) {
    // 1,500–4,000 with no period: treat as monthly.
  } else if (!monthly && nums.every((x) => x.n >= 12_000)) {
    min /= 12;
    max /= 12;
  }

  if (isGel) {
    min *= gelRate;
    max *= gelRate;
  }

  return { raw, minMonthly: Math.round(min), maxMonthly: Math.round(max), currency: isGel ? 'GEL' : 'USD' };
}

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function detectLanguage(text = '') {
  const t = String(text);
  if (/[\u10A0-\u10FF]/.test(t)) return 'ka';
  if (/[\u0400-\u04FF]/.test(t)) return 'ua/ru';
  return 'en';
}
