#!/usr/bin/env node
/**
 * Job Desk CLI. The web app is the main interface; this is for cron and quick checks.
 *
 *   node bot.mjs fetch
 *   node bot.mjs stats
 *   node bot.mjs export
 */

import fs from 'node:fs/promises';
import { fetchAll, SOURCE_META } from './src/sources.mjs';
import { scoreJobs } from './src/score.mjs';
import { isoNow } from './src/util.mjs';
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
  const ranked = scoreJobs(jobs, settings).map(toStored);
  const result = store.upsertJobs(ranked);
  store.reconcile(settings);
  store.saveSourceRuns(reports, SOURCE_META);
  store.saveSettings({
    lastFetch: {
      at: isoNow(),
      raw: jobs.length,
      scored: ranked.length,
      curated: ranked.filter((j) => j.curated).length,
      shortlist: ranked.filter((j) => j.shortlist).length,
      internships: ranked.filter((j) => j.intern).length,
    },
  });
  console.log(`\nFetched ${jobs.length}. ${ranked.length} stored/scored. ${result.added} new.`);
  console.log('\nTop 10:');
  for (const j of ranked.slice(0, 10)) {
    console.log(`  [${String(j.score).padStart(3)}] ${j.title} — ${j.company || j.source}`);
  }
  const bad = reports.filter((r) => !r.ok);
  if (bad.length) console.log(`\nFailed: ${bad.map((r) => r.name).join(', ')}`);
}

function cmdStats() {
  console.log(JSON.stringify(store.stats(), null, 2));
}

async function cmdExport() {
  const data = store.exportAll();
  const file = 'data/job-desk-export.json';
  await fs.writeFile(file, JSON.stringify(data, null, 2));
  console.log(`Wrote ${file} (${data.jobs.length} jobs)`);
}

const [cmd = 'help'] = process.argv.slice(2);
try {
  if (cmd === 'fetch') await cmdFetch();
  else if (cmd === 'stats') cmdStats();
  else if (cmd === 'export') await cmdExport();
  else {
    console.log(`Job Desk CLI

  node bot.mjs fetch     fetch + score into data/jobdesk.db
  node bot.mjs stats     pipeline counters
  node bot.mjs export    JSON export

  Web app: npm run dev`);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
