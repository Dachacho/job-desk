import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4399;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(os.tmpdir(), `job-desk-test-${process.pid}.db`);
let child;
let manualId;

async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not start: ${url}`);
}

before(async () => {
  child = spawn(process.execPath, ['server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', JOBDESK_DB: DB, OPENCODE_NO: '1' },
    stdio: 'ignore',
  });
  await waitFor(`${BASE}/api/health`);
});

after(() => {
  child?.kill();
  try { fs.rmSync(DB, { force: true }); } catch {}
  try { fs.rmSync(`${DB}-wal`, { force: true }); } catch {}
  try { fs.rmSync(`${DB}-shm`, { force: true }); } catch {}
});

test('bootstrap returns settings, jobs, and stats', async () => {
  const r = await fetch(`${BASE}/api/bootstrap`);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(d.settings);
  assert.ok(Array.isArray(d.jobs));
  assert.ok(d.stats.total >= 0);
});

test('manual job is scored, stored, and can be filed', async () => {
  const r = await fetch(`${BASE}/api/manual`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Backend Engineer (Laravel)',
      company: 'Acme Test',
      description: 'Laravel PHP Postgres Redis Docker. 2+ years. Remote Europe. Part-time 20h/week. $3,500/month.',
      salary: '$3,500/month',
      draft: false,
    }),
  });
  assert.equal(r.status, 200);
  const { job } = await r.json();
  manualId = job.id;
  assert.ok(job.score > 0);
  assert.equal(job.status, 'new');

  const p = await fetch(`${BASE}/api/jobs/${encodeURIComponent(job.id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'applied' }),
  });
  assert.equal(p.status, 200);
  const updated = await p.json();
  assert.equal(updated.job.status, 'applied');
  assert.ok(updated.job.applied_at);
  assert.ok(updated.job.follow_up_at);
  assert.ok(updated.stats.todayApplied >= 1);
});

test('draft endpoint falls back to the template when OpenCode is disabled', async () => {
  const r = await fetch(`${BASE}/api/jobs/${encodeURIComponent(manualId)}/draft`, { method: 'POST' });
  assert.equal(r.status, 200);
  const { job } = await r.json();
  assert.ok(job.proposal.length > 80);
  assert.match(job.drafted_by, /template/);
});

test('follow-up advances the date and keeps the job filed', async () => {
  const r = await fetch(`${BASE}/api/jobs/${encodeURIComponent(manualId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'followed_up' }),
  });
  assert.equal(r.status, 200);
  const { job } = await r.json();
  assert.equal(job.status, 'applied');
  assert.equal(job.follow_up_count, 1);
  assert.ok(job.follow_up_at);
});

test('tailor endpoint returns a compiled PDF', async () => {
  const r = await fetch(`${BASE}/api/jobs/${encodeURIComponent(manualId)}/tailor`, { method: 'POST' });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(d.job.tailored_tex.length > 800);
  assert.ok(d.pdfUrl);
  const pdf = await fetch(`${BASE}${d.pdfUrl}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type') || '', /application\/pdf/);
});

test('Georgian region filter works', async () => {
  const r = await fetch(`${BASE}/api/jobs?region=georgia`);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(Array.isArray(d.jobs));
  assert.ok(d.jobs.every((j) => j.region === 'georgia'));
});

test('csv export contains the manual job', async () => {
  const r = await fetch(`${BASE}/api/export?format=csv`);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /Acme Test/);
});

test('settings can be read and updated', async () => {
  const r = await fetch(`${BASE}/api/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quota: 7, minSalary: 2000 }),
  });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.settings.quota, 7);
  assert.equal(d.settings.minSalary, 2000);
});

test('reset requires confirmation and clears jobs', async () => {
  const bad = await fetch(`${BASE}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 400);

  const r = await fetch(`${BASE}/api/reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirm: 'reset' }),
  });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.stats.total, 0);
});
