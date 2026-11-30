#!/usr/bin/env node
/**
 * Job Desk CLI. The web app is the main interface; this is for cron and quick checks.
 *
 *   npm run fetch
 *   npm run draft:ai
 *   npm run stats
 *   node bot.mjs proposal job.txt
 */

import fs from 'node:fs/promises';
import { loadConfig } from './src/config.mjs';
import { fetchAll, SOURCE_META } from './src/sources.mjs';
import { rankJobs, evaluate } from './src/score.mjs';
import { draftJob, templateDraft } from './src/draft.mjs';
import { hash, isoNow } from './src/util.mjs';
import * as store from './src/store.mjs';

store.init();
const settings = store.getSettings();

const toStored = (job) => ({
  ...job,
  is_part: job.partTime ? 1 : job.is_part ? 1 : 0,
  is_contract: job.contract ? 1 : job.is_contract ? 1 : 0,
});

async function cmdFetch() {
  console.log(`Fetching ${SOURCE_META.length} sources…`);
  const { jobs, reports } = await fetchAll(settings);
  const ranked = rankJobs(jobs, settings).map(toStored);
  const result = store.upsertJobs(ranked);
  store.reconcile(settings);
  console.log(`\nFetched ${jobs.length}. ${ranked.length} passed the filter. ${result.added} new.`);
  console.log('\nTop 10:');
  for (const j of ranked.slice(0, 10)) {
    console.log(`  [${String(j.score).padStart(3)}] ${j.title} — ${j.company || j.source}`);
  }
  const bad = reports.filter((r) => !r.ok);
  if (bad.length) console.log(`\nFailed: ${bad.map((r) => r.name).join(', ')}`);
}

async function cmdDraft(args) {
  const template = args.includes('--template');
  const force = args.includes('--force');
  const limit = Number(args.find((a) => a.startsWith('--limit='))?.split('=')[1] || settings.draftCount || 12);
  const jobs = store.listJobs({ status: 'new', limit: 500 })
    .filter((j) => (force || !j.proposal) && j.score >= 30)
    .slice(0, limit);
  if (!jobs.length) return console.log('Nothing to draft. Run `npm run fetch` first.');
  console.log(`Drafting ${jobs.length} proposal${jobs.length === 1 ? '' : 's'}…`);
  for (const job of jobs) {
    const result = template ? { text: templateDraft(job, settings), by: 'template' } : await draftJob(job, settings);
    store.updateJob(job.id, { proposal: result.text, drafted_by: result.by });
    console.log(`  ✓ ${job.title} — ${job.company || job.source} (${result.by})`);
  }
  console.log('\nDone. Open the desk: npm run dev');
}

async function cmdProposal(file) {
  let text = '';
  if (file) text = await fs.readFile(file, 'utf8');
  else {
    console.log('Paste the job description, then Ctrl-D:\n');
    for await (const chunk of process.stdin) text += chunk;
  }
  if (!text.trim()) throw new Error('No job description provided.');
  const title = text.split('\n')[0].slice(0, 140) || 'the role';
  const job = { id: `cli-${hash(text)}`, title, company: '', url: '', location: 'Remote', salary: '', job_type: '', tags: [], description: text, date: isoNow() };
  const ev = evaluate(job, settings, { manual: true });
  const result = await draftJob({ ...job, ...ev }, settings);
  console.log(`\n--- ${result.by} · fit ${ev.score} ---\n\n${result.text}\n`);
}

function cmdStats() {
  const s = store.stats();
  console.log(JSON.stringify(s, null, 2));
}

async function cmdExport() {
  const data = store.exportAll();
  const file = 'data/job-desk-export.json';
  await fs.writeFile(file, JSON.stringify(data, null, 2));
  console.log(`Wrote ${file} (${data.jobs.length} jobs)`);
}

const [cmd = 'help', ...args] = process.argv.slice(2);
try {
  if (cmd === 'fetch') await cmdFetch();
  else if (cmd === 'draft') await cmdDraft(args);
  else if (cmd === 'proposal') await cmdProposal(args[0]);
  else if (cmd === 'stats') cmdStats();
  else if (cmd === 'export') await cmdExport();
  else {
    console.log(`Job Desk CLI

  node bot.mjs fetch              fetch + score into data/jobdesk.db
  node bot.mjs draft [--template] draft proposals (OpenCode Go by default)
  node bot.mjs proposal job.txt   draft one proposal from a pasted job
  node bot.mjs stats              pipeline counters
  node bot.mjs export             JSON export

  Web app: npm run dev`);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
