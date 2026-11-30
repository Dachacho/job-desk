#!/usr/bin/env node
/**
 * job-bot — finds remote backend jobs, scores them, drafts proposals,
 * and builds a daily queue. It does NOT auto-submit anything.
 *
 * Usage:
 *   node bot.mjs fetch
 *   node bot.mjs draft [--ai] [--force]
 *   node bot.mjs today [--open]
 *   node bot.mjs proposal job.txt
 *   node bot.mjs stats
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec, execFile } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');
const CONFIG_FILE = path.join(ROOT, 'config.json');

const CONFIG = JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

const clean = (html) =>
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
    .replace(/\s+/g, ' ')
    .trim();

const lower = (s) => String(s ?? '').toLowerCase();
const stripFences = (t) => String(t ?? '').replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
const execFileAsync = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).slice(0, 500)));
      else resolve(stdout);
    });
  });
const daysAgo = (d) => {
  const t = Date.parse(d);
  if (!t) return 999;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
};

async function getJson(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'job-bot/1.0 (+personal job search)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const money = (min, max, currency = 'USD', period = 'year') => {
  const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const a = n(min), b = n(max);
  if (a == null && b == null) return '';
  const fmt = (v) => (period === 'hour' ? `$${v}` : `$${Math.round(v / 1000)}k`);
  const sym = currency === 'USD' || !currency ? '$' : `${currency} `;
  if (a != null && b != null) return `${sym}${fmt(a).replace('$', '')}–${fmt(b).replace('$', '')}${period === 'hour' ? '/hr' : ''}`;
  return `${sym}${fmt(a ?? b).replace('$', '')}${period === 'hour' ? '/hr' : ''}`;
};

// ---------- sources ----------

async function fetchRemoteOK() {
  const rows = await getJson('https://remoteok.com/api');
  return (Array.isArray(rows) ? rows : [])
    .filter((j) => j && j.id && j.position)
    .map((j) => ({
      id: `rok-${j.id}`,
      source: 'RemoteOK',
      title: j.position,
      company: j.company || '',
      url: j.apply_url || j.url || `https://remoteok.com/remote-jobs/${j.slug}`,
      location: j.location || 'Remote',
      salary: money(j.salary_min, j.salary_max),
      jobType: '',
      tags: Array.isArray(j.tags) ? j.tags : [],
      description: clean(j.description),
      date: j.date || '',
    }));
}

async function fetchRemotive() {
  const data = await getJson('https://remotive.com/api/remote-jobs?limit=200');
  return (data.jobs || []).map((j) => ({
    id: `rem-${j.id}`,
    source: 'Remotive',
    title: j.title,
    company: j.company_name || '',
    url: j.url,
    location: j.candidate_required_location || 'Remote',
    salary: j.salary || '',
    jobType: j.job_type || '',
    tags: Array.isArray(j.tags) ? j.tags : [],
    description: clean(j.description),
    date: j.publication_date || '',
  }));
}

async function fetchJobicy() {
  const data = await getJson('https://jobicy.com/api/v2/remote-jobs?count=100');
  return (data.jobs || []).map((j) => ({
    id: `job-${j.id}`,
    source: 'Jobicy',
    title: j.jobTitle,
    company: j.companyName || '',
    url: j.url,
    location: j.jobGeo || 'Remote',
    salary: money(j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod),
    jobType: Array.isArray(j.jobType) ? j.jobType.join(', ') : (j.jobType || ''),
    tags: Array.isArray(j.jobIndustry) ? j.jobIndustry : [],
    description: clean(j.jobDescription || j.jobExcerpt),
    date: j.pubDate || '',
  }));
}

async function fetchHimalayas() {
  const data = await getJson('https://himalayas.app/jobs/api?limit=200');
  return (data.jobs || []).map((j) => ({
    id: `him-${j.guid}`,
    source: 'Himalayas',
    title: j.title,
    company: j.companyName || '',
    url: j.applicationLink || j.guid,
    location: Array.isArray(j.locationRestrictions) ? j.locationRestrictions.join(', ') : 'Remote',
    salary: money(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
    jobType: j.employmentType || '',
    tags: Array.isArray(j.categories) ? j.categories : [],
    description: clean(j.description || j.excerpt),
    date: j.pubDate || '',
  }));
}

async function getText(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'job-bot/1.0 (+personal job search)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

const decodeXml = (s) =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');

const hash = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
};

function parseRss(xml, source) {
  const items = [...String(xml).matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((m) => m[0]);
  return items.map((item) => {
    const tag = (t) => {
      const m = item.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i'));
      return m ? decodeXml(m[1]).trim() : '';
    };
    let title = tag('title');
    let company = '';
    const colon = title.split(/:\s+/);
    if (colon.length > 1 && colon[0].length < 60) {
      company = colon.shift();
      title = colon.join(': ');
    }
    if (!company && / at /i.test(title)) {
      const [role, comp] = title.split(/\s+at\s+/i);
      if (comp) { title = role; company = comp; }
    }
    const link = tag('link');
    const desc = clean(tag('description') || tag('content:encoded'));
    return {
      id: `${source.toLowerCase().replace(/[^a-z]/g, '')}-${hash(link || title)}`,
      source,
      title,
      company,
      url: link,
      location: tag('location') || 'Remote',
      salary: '',
      jobType: '',
      tags: [],
      description: desc,
      date: tag('pubDate') || tag('dc:date') || '',
    };
  });
}

async function fetchWwr() {
  const urls = [
    'https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss',
    'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
  ];
  const texts = await Promise.all(urls.map((u) => getText(u)));
  return texts.flatMap((t) => parseRss(t, 'WWR'));
}

async function fetchLarajobs() {
  const xml = await getText('https://larajobs.com/feed');
  return parseRss(xml, 'Larajobs');
}

async function fetchDjinni() {
  const xml = await getText('https://djinni.co/jobs/rss/');
  return parseRss(xml, 'Djinni');
}

async function fetchArbeitnow() {
  const data = await getJson('https://arbeitnow.com/api/job-board-api');
  return (data.data || [])
    .filter((j) => j.remote)
    .map((j) => ({
      id: `arb-${j.slug}`,
      source: 'Arbeitnow',
      title: j.title,
      company: j.company_name || '',
      url: j.url,
      location: j.location || 'Remote',
      salary: '',
      jobType: Array.isArray(j.job_types) ? j.job_types.join(', ') : (j.job_types || ''),
      tags: Array.isArray(j.tags) ? j.tags : [],
      description: clean(j.description),
      date: j.created_at || '',
    }));
}

async function fetchWorkingNomads() {
  const data = await getJson('https://www.workingnomads.com/api/exposed_jobs/');
  return (data || []).map((j) => ({
    id: `wn-${hash(j.url || j.title)}`,
    source: 'WorkingNomads',
    title: j.title,
    company: j.company_name || '',
    url: j.url,
    location: j.location || 'Remote',
    salary: '',
    jobType: '',
    tags: Array.isArray(j.tags) ? j.tags : [],
    description: clean(j.description),
    date: j.pub_date || '',
  }));
}

async function fetchEuRemote() {
  const xml = await getText('https://euremotejobs.com/feed/');
  return parseRss(xml, 'EUREmote');
}

async function fetchNoDesk() {
  const xml = await getText('https://nodesk.co/remote-jobs/index.xml');
  return parseRss(xml, 'NoDesk');
}

async function fetchJobspresso() {
  const xml = await getText('https://jobspresso.co/feed/');
  return parseRss(xml, 'Jobspresso');
}

// ---------- scoring ----------

const ENG_TITLE = /\b(engineer|developer|programmer|software|swe|sde|backend|back-end|frontend|front-end|full.?stack|platform|devops|sre|api|integration)\b/i;
const NON_ENG_TITLE = /\b(counsel|lawyer|attorney|assistant|office|sales|marketing|recruit|customer|support|designer|accountant|analyst|manager|director|head of|vp|vice president|writer|editor|coordinator|specialist|consultant|technician|scientist|researcher|architect|qa|quality assurance|test engineer|implementation|solutions|forward deployed|partner engineer|advocate|security|hardware|electrical|mechanical|civil|chemical|field engineer)\b/i;
const SKILLS = ['typescript', 'javascript', 'node', 'php', 'laravel', 'python', 'java', 'c++', 'c#', 'sql', 'postgres', 'mysql', 'redis', 'mongodb', 'docker', 'react', 'api', 'rest', 'graphql', 'aws', 'linux', 'git', 'ai', 'llm', 'websocket', 'queue'];

function scoreJob(job) {
  const title = lower(job.title);
  const hay = `${job.title} ${job.company} ${job.jobType} ${(job.tags || []).join(' ')} ${job.description}`.toLowerCase();
  const loc = lower(job.location);

  const isEng = ENG_TITLE.test(title) && !NON_ENG_TITLE.test(title);
  const isPart = CONFIG.partTime.some((k) => hay.includes(k));
  const isContract = /contract|freelance|fractional/i.test(`${job.jobType} ${job.title} ${job.description}`);
  const worldwide = /worldwide|anywhere|global|europe|emea|remote/i.test(loc);
  const usOnly = /united states|usa|u\.s\.|us-only|us only/i.test(loc) && !/worldwide|anywhere|global|europe|emea/i.test(loc);
  const restricted = /united states|usa|u\.s\.|canada|brazil|india|philippines|singapore|australia|japan|korea|china|latam|mexico|argentina|africa|nigeria|kenya|pakistan|bangladesh|indonesia|vietnam|thailand/i.test(loc);
  const wide = /worldwide|anywhere|global|europe|emea|\beu\b|united kingdom|\buk\b|germany|netherlands|spain|poland|portugal|cyprus|malta|armenia|azerbaijan|turkey|georgia|tbilisi|caucasus|eastern europe|\bcet\b|gmt\+[2-6]/i.test(loc);
  const titleLocBad = /\b(india|usa|u\.s\.|canada|brazil|australia|japan|korea|china|singapore|philippines)\b/i.test(title) &&
    !/worldwide|global|europe|emea/i.test(title);
  const locBad = (restricted && !wide) || titleLocBad;
  const hybridBad = /\bhybrid\b/i.test(loc) && !/tbilisi/i.test(loc);
  const onsiteBad = /\bon-?site\b/i.test(loc) && !/tbilisi/i.test(loc);
  const yearsBad = /\b(5|6|7|8|9|10)\+?\s*(years|yrs)\b/i.test(hay);
  const badTitle = CONFIG.excludeTitle.some((k) => title.includes(k)) ||
    /\b(sr|senior|lead|principal|staff|head|director|vp|manager|architect|intern|internship|trainee)\b/i.test(title);
  const badText = CONFIG.excludeText.some((k) => hay.includes(k)) ||
    /\b(intern|internship|trainee)\b/i.test(hay);
  const hits = CONFIG.include.filter((k) => hay.includes(k));
  const skillHits = SKILLS.filter((k) => hay.includes(k)).length;
  const langMismatch = /\b(ruby|golang|rust|kotlin|swift|scala|elixir|haskell|clojure)\b/i.test(title);
  const lowValue = /\b(social media|creative|wordpress|marketing|sales)\b/i.test(title);

  let score = 0;
  score += Math.min(hits.length, 5) * 2;
  score += Math.min(skillHits, 6) * 2;
  if (hay.includes('laravel') || hay.includes('php')) score += 4;
  if (hay.includes('typescript') || hay.includes('node')) score += 3;
  if (/backend|back-end|full.?stack|platform|api|integration|founding|product engineer|software engineer/.test(title)) score += 6;
  else if (/frontend|front-end|devops|data engineer|ai engineer|ml engineer/.test(title)) score += 3;
  if (/igaming|sportsbook|betting|odds|casino/.test(hay)) score += 3;
  if (isPart) score += 8;
  if (isContract) score += 2;
  if (worldwide) score += 3;
  if (usOnly) score -= 10;
  if (locBad) score -= 10;
  if (hybridBad) score -= 10;
  if (onsiteBad) score -= 10;
  if (langMismatch) score -= 4;
  if (lowValue) score -= 6;
  if (badTitle) score -= 25;
  if (badText) score -= 15;
  if (yearsBad) score -= 20;
  if (daysAgo(job.date) <= 7) score += 2;
  if (job.salary) score += 1;
  if (!isEng) score -= 50;

  return { score, isEng, isPart, isContract, badTitle, badText, hits, skillHits, usOnly, locBad, hybridBad, onsiteBad, yearsBad, worldwide, langMismatch, lowValue };
}

function mergeAndRank(fresh, existing) {
  const old = new Map((existing || []).map((j) => [j.id, j]));
  const seen = new Set();
  const out = [];
  for (const job of fresh) {
    const key = `${lower(job.company).trim()}|${lower(job.title).replace(/[^a-z0-9]+/g, ' ').trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = old.get(job.id);
    const scored = scoreJob(job);
    if (!scored.isEng || scored.badTitle || scored.badText || scored.yearsBad) continue;
    if (scored.usOnly || scored.locBad || scored.hybridBad || scored.onsiteBad) continue;
    if (scored.skillHits < 1) continue;
    if (!scored.hits.length) continue;
    out.push({
      ...job,
      ...scored,
      proposal: prev?.proposal || '',
      draftedBy: prev?.draftedBy || '',
      fetchedAt: new Date().toISOString(),
    });
  }
  return out.sort((a, b) => b.score - a.score || daysAgo(a.date) - daysAgo(b.date));
}

// ---------- drafting ----------

function templateDraft(job) {
  const company = job.company || 'your team';
  const title = job.title || 'this role';
  const stack = (job.tags || []).slice(0, 5).join(', ');
  const ai = /\bai\b|llm|agent|rag|prompt/i.test(`${job.title} ${job.description}`);
  const plan = ai
    ? [
        'map the user job, the failure cases, and the current prompt/model path',
        'build the smallest working pipeline with logging, retries, and cost tracking',
        'add evals and a fallback before it goes near production',
      ]
    : [
        'read the codebase and map the critical paths and failure modes',
        'ship the highest-impact fix first, with a regression test',
        'leave a short runbook so the next person is not guessing',
      ];

  return `Hi — I saw ${company} is hiring a ${title}.

I'm a backend engineer with 2 years in production: TypeScript/Node and PHP/Laravel, Postgres, Redis, Docker. I built a BullMQ-style queue at 400+ jobs/sec and cut Gemini inference latency 67% in production, so I'm comfortable with the async, retry, and data-integrity parts of this work.${stack ? ` Your stack (${stack}) is close to what I use daily.` : ''}

For this role I'd:
1. ${plan[0]}
2. ${plan[1]}
3. ${plan[2]}

I'm available 20h/week, GMT+4, with EU/US morning overlap. What's the first thing you'd want fixed in the first two weeks?`;
}

async function aiDraft(job) {
  const prompt = `You are writing a short proposal for the candidate, a backend engineer.
Profile: ${CONFIG.profile}
Rate: ${CONFIG.rate}. Availability: ${CONFIG.hours}, ${CONFIG.timezone}.

Job:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Type: ${job.jobType}
Description: ${(job.description || '').slice(0, 1600)}

Write a proposal of 100-130 words. Rules:
- First line references something specific from the job.
- One proof point with a number.
- A 3-step plan for their problem.
- State availability and timezone.
- End with one question.
- No greeting clichés, no "I am the best fit", no markdown, no subject line.
Return only the proposal.`;

  try {
    // OpenCode Go subscription (no API key). Requires the local `opencode` CLI.
    if (process.env.OPENCODE_NO !== '1') {
      const model = process.env.OPENCODE_MODEL || CONFIG.opencodeModel || 'opencode-go/deepseek-v4.1-flash';
      const out = await execFileAsync(
        'opencode',
        ['run', '--model', model, '--format', 'json', '--archived', `${prompt}\n\nDo not use tools. Return only the proposal text.`],
        { cwd: ROOT, timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
      );
      const text = out
        .split('\n')
        .map((line) => { try { return JSON.parse(line); } catch { return null; } })
        .filter((e) => e && e.type === 'text')
        .map((e) => e.part?.text || '')
        .join('')
        .trim();
      if (text) return { text: stripFences(text), by: `opencode:${model}` };
    }

    if (process.env.OPENAI_API_KEY) {
      const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
      const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.4,
          max_tokens: 260,
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
      const data = await res.json();
      return { text: stripFences(data.choices?.[0]?.message?.content), by: `openai:${model}` };
    }

    if (process.env.GEMINI_API_KEY) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 300 },
          }),
          signal: AbortSignal.timeout(45000),
        },
      );
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
      return { text: stripFences(text), by: `gemini:${model}` };
    }
  } catch (err) {
    console.error(`  ! AI draft failed: ${err.message}`);
  }
  return null;
}

// ---------- commands ----------

async function cmdFetch() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  let existing = [];
  try {
    existing = JSON.parse(await fs.readFile(JOBS_FILE, 'utf8'));
  } catch {}

  const sources = [
    ['RemoteOK', fetchRemoteOK],
    ['Remotive', fetchRemotive],
    ['Jobicy', fetchJobicy],
    ['Himalayas', fetchHimalayas],
    ['WWR', fetchWwr],
    ['Larajobs', fetchLarajobs],
    ['Djinni', fetchDjinni],
    ['Arbeitnow', fetchArbeitnow],
    ['WorkingNomads', fetchWorkingNomads],
    ['EUREmote', fetchEuRemote],
    ['NoDesk', fetchNoDesk],
    ['Jobspresso', fetchJobspresso],
  ];

  const results = await Promise.allSettled(sources.map(async ([name, fn]) => {
    const rows = await fn();
    console.log(`  ${name}: ${rows.length} jobs`);
    return rows;
  }));

  const fresh = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!fresh.length) {
    console.error('No jobs fetched. Check your network.');
    process.exit(1);
  }

  const ranked = mergeAndRank(fresh, existing);
  await fs.writeFile(JOBS_FILE, JSON.stringify(ranked, null, 2));
  console.log(`\nSaved ${ranked.length} ranked jobs → data/jobs.json`);
  console.log(`Part-time/contract: ${ranked.filter((j) => j.isPart || j.isContract).length}`);
  console.log('\nTop 10:');
  for (const j of ranked.slice(0, 10)) {
    console.log(`  [${String(j.score).padStart(3)}] ${j.title} — ${j.company} (${j.source})`);
  }
}

async function cmdDraft(args) {
  const ai = args.includes('--ai');
  const force = args.includes('--force');
  const jobs = JSON.parse(await fs.readFile(JOBS_FILE, 'utf8'));
  const targets = jobs
    .filter((j) => (force || !j.proposal) && j.score >= 6)
    .slice(0, CONFIG.draftCount);

  if (!targets.length) {
    console.log('Nothing to draft. Run `node bot.mjs fetch` first, or use --force.');
    return;
  }

  console.log(`Drafting ${targets.length} proposals${ai ? ' with AI' : ' from template'}...`);
  for (const job of targets) {
    let draft = null;
    if (ai) draft = await aiDraft(job);
    if (!draft?.text) draft = { text: templateDraft(job), by: ai ? 'template-fallback' : 'template' };
    job.proposal = draft.text;
    job.draftedBy = draft.by;
    console.log(`  ✓ ${job.title} — ${job.company} (${draft.by})`);
  }

  await fs.writeFile(JOBS_FILE, JSON.stringify(jobs, null, 2));
  console.log('\nSaved proposals. Run `node bot.mjs today --open`.');
}

async function cmdProposal(file) {
  let text = '';
  if (file) text = await fs.readFile(file, 'utf8');
  else {
    console.log('Paste the job description, then Ctrl-D:\n');
    for await (const chunk of process.stdin) text += chunk;
  }
  if (!text.trim()) {
    console.error('No job description provided.');
    process.exit(1);
  }
  const job = { title: 'the role', company: 'your team', location: 'Remote', jobType: '', description: text, tags: [] };
  const draft = (await aiDraft(job)) || { text: templateDraft(job), by: 'template' };
  console.log(`\n--- ${draft.by} ---\n\n${draft.text}\n`);
}

function renderCard(job) {
  const excerpt = (job.description || '').slice(0, 420);
  const tags = (job.tags || []).slice(0, 8).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  const salary = job.salary ? `<span class="salary">${esc(job.salary)}</span>` : '';
  return `
  <article class="job" data-id="${esc(job.id)}" data-part="${job.isPart ? 1 : 0}" data-contract="${job.isContract ? 1 : 0}" data-fresh="${daysAgo(job.date) <= 7 ? 1 : 0}" data-text="${esc(`${job.title} ${job.company} ${job.location} ${(job.tags || []).join(' ')}`.toLowerCase())}">
    <div class="job-head">
      <div class="score">${job.score}</div>
      <div class="titles">
        <h2>${esc(job.title)}</h2>
        <div class="meta">${esc(job.company)} · ${esc(job.location)} · ${esc(job.source)} · ${daysAgo(job.date)}d ago ${salary}</div>
      </div>
      <div class="badges">
        ${job.isPart ? '<span class="badge part">part-time</span>' : ''}
        ${job.isContract ? '<span class="badge contract">contract</span>' : ''}
      </div>
    </div>
    <div class="tags">${tags}</div>
    <p class="excerpt">${esc(excerpt)}${job.description.length > 420 ? '…' : ''}</p>
    <textarea spellcheck="false" placeholder="No proposal yet. Run: node bot.mjs draft">${esc(job.proposal || '')}</textarea>
    <div class="actions">
      <a class="btn primary" href="${esc(job.url)}" target="_blank" rel="noopener">Open job ↗</a>
      <button class="btn" data-copy>Copy proposal</button>
      <button class="btn ok" data-status="applied">Applied</button>
      <button class="btn" data-status="interview">Interview</button>
      <button class="btn" data-status="skipped">Skip</button>
      <span class="status"></span>
    </div>
  </article>`;
}

async function cmdToday(args) {
  const jobs = JSON.parse(await fs.readFile(JOBS_FILE, 'utf8'));
  const list = jobs.slice(0, CONFIG.maxResults);
  const drafted = list.filter((j) => j.proposal).length;
  const part = list.filter((j) => j.isPart || j.isContract).length;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job queue — ${new Date().toISOString().slice(0, 10)}</title>
<style>
  :root { --bg:#0b0b0c; --card:#141416; --line:#26262a; --text:#e8e8ea; --muted:#94949c; --accent:#8b7cf6; --ok:#3ecf8e; --warn:#f5b35c; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
  header { position:sticky; top:0; z-index:5; background:rgba(11,11,12,.92); backdrop-filter:blur(8px); border-bottom:1px solid var(--line); padding:14px 20px; }
  .bar { display:flex; gap:12px; align-items:center; flex-wrap:wrap; max-width:1100px; margin:0 auto; }
  h1 { font-size:16px; margin:0 12px 0 0; font-weight:600; }
  .stat { color:var(--muted); font-size:12px; }
  .stat b { color:var(--text); }
  input[type=search] { background:#111114; border:1px solid var(--line); color:var(--text); border-radius:8px; padding:7px 10px; min-width:220px; }
  .tabs { display:flex; gap:6px; flex-wrap:wrap; }
  .tab { background:transparent; border:1px solid var(--line); color:var(--muted); border-radius:999px; padding:5px 10px; font-size:12px; cursor:pointer; }
  .tab.active { color:var(--text); border-color:var(--accent); }
  main { max-width:1100px; margin:0 auto; padding:18px 20px 80px; display:grid; gap:12px; }
  .job { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
  .job.applied { border-color:#1f5c43; }
  .job.skipped { opacity:.45; }
  .job.interview { border-color:#3b4ea8; }
  .job-head { display:flex; gap:12px; align-items:flex-start; }
  .score { min-width:42px; height:42px; border-radius:10px; display:grid; place-items:center; background:#1d1d22; color:var(--accent); font-weight:700; font-size:13px; }
  .titles { flex:1; min-width:0; }
  h2 { font-size:15px; margin:0 0 2px; font-weight:600; }
  .meta { color:var(--muted); font-size:12px; }
  .salary { color:var(--ok); }
  .badges { display:flex; gap:6px; }
  .badge { font-size:10px; text-transform:uppercase; letter-spacing:.04em; padding:3px 7px; border-radius:999px; border:1px solid var(--line); color:var(--muted); }
  .badge.part { color:var(--ok); border-color:#1f5c43; }
  .badge.contract { color:var(--warn); border-color:#5c4620; }
  .tags { display:flex; gap:6px; flex-wrap:wrap; margin:10px 0 8px; }
  .tag { font-size:11px; color:var(--muted); background:#1a1a1e; border-radius:6px; padding:2px 6px; }
  .excerpt { color:#b9b9c0; margin:0 0 10px; font-size:13px; }
  textarea { width:100%; min-height:120px; resize:vertical; background:#0f0f12; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:10px; font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace; }
  .actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:8px; }
  .btn { background:#1a1a1f; color:var(--text); border:1px solid var(--line); border-radius:7px; padding:6px 10px; font-size:12px; cursor:pointer; text-decoration:none; }
  .btn:hover { border-color:#3a3a42; }
  .btn.primary { background:var(--accent); border-color:var(--accent); color:#0b0b0c; font-weight:600; }
  .btn.ok { border-color:#1f5c43; }
  .status { color:var(--muted); font-size:12px; margin-left:4px; }
  .empty { color:var(--muted); text-align:center; padding:60px 0; }
  footer { color:var(--muted); font-size:12px; text-align:center; padding:20px; }
</style>
</head>
<body>
<header>
  <div class="bar">
    <h1>Job queue</h1>
    <span class="stat"><b>${list.length}</b> jobs</span>
    <span class="stat"><b>${drafted}</b> drafted</span>
    <span class="stat"><b>${part}</b> part-time/contract</span>
    <input type="search" id="q" placeholder="Filter title, company, tag…">
    <div class="tabs">
      <button class="tab active" data-filter="all">All</button>
      <button class="tab" data-filter="part">Part-time</button>
      <button class="tab" data-filter="contract">Contract</button>
      <button class="tab" data-filter="fresh">New</button>
      <button class="tab" data-filter="applied">Applied</button>
    </div>
    <button class="btn" id="export">Export</button>
  </div>
</header>
<main id="list">
${list.map(renderCard).join('') || '<div class="empty">No jobs. Run `node bot.mjs fetch`.</div>'}
</main>
<footer>Open the job → copy the proposal → paste → submit → mark Applied. The bot never auto-submits.</footer>
<script>
  const KEY = 'jobbot:status';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
  const statuses = load();

  function paint() {
    document.querySelectorAll('.job').forEach((el) => {
      const id = el.dataset.id;
      el.classList.remove('applied','skipped','interview');
      const s = statuses[id];
      if (s) el.classList.add(s);
      el.querySelector('.status').textContent = s ? s : '';
    });
  }

  document.querySelectorAll('[data-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = btn.closest('.job');
      const id = el.dataset.id;
      const val = btn.dataset.status;
      statuses[id] = statuses[id] === val ? '' : val;
      if (!statuses[id]) delete statuses[id];
      save(statuses); paint();
    });
  });

  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ta = btn.closest('.job').querySelector('textarea');
      try { await navigator.clipboard.writeText(ta.value); btn.textContent = 'Copied'; }
      catch { ta.select(); document.execCommand('copy'); btn.textContent = 'Copied'; }
      setTimeout(() => (btn.textContent = 'Copy proposal'), 1200);
    });
  });

  let filter = 'all';
  const q = document.getElementById('q');
  function apply() {
    const term = q.value.trim().toLowerCase();
    document.querySelectorAll('.job').forEach((el) => {
      const id = el.dataset.id;
      const s = statuses[id] || '';
      let ok = true;
      if (filter === 'part') ok = el.dataset.part === '1';
      if (filter === 'contract') ok = el.dataset.contract === '1';
      if (filter === 'fresh') ok = el.dataset.fresh === '1';
      if (filter === 'applied') ok = s === 'applied' || s === 'interview';
      if (term) ok = ok && el.dataset.text.includes(term);
      el.style.display = ok ? '' : 'none';
    });
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active'); filter = t.dataset.filter; apply();
  }));
  q.addEventListener('input', apply);

  document.getElementById('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ jobs: window.JOBS || [], statuses }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'job-queue-' + new Date().toISOString().slice(0,10) + '.json';
    a.click();
  });

  window.JOBS = ${JSON.stringify(list.map((j) => ({ id: j.id, title: j.title, company: j.company, url: j.url, score: j.score, source: j.source }))).replace(/</g, '\\u003c')};
  paint();
</script>
</body>
</html>`;

  await fs.mkdir(DATA_DIR, { recursive: true });
  const out = path.join(DATA_DIR, 'today.html');
  await fs.writeFile(out, html);
  console.log(`Wrote ${out} (${list.length} jobs, ${drafted} drafted)`);
  if (args.includes('--open')) exec(`open "${out}"`);
}

async function cmdStats() {
  const jobs = JSON.parse(await fs.readFile(JOBS_FILE, 'utf8'));
  const bySource = {};
  for (const j of jobs) bySource[j.source] = (bySource[j.source] || 0) + 1;
  console.log(`Total: ${jobs.length}`);
  console.log(`Drafted: ${jobs.filter((j) => j.proposal).length}`);
  console.log(`Part-time/contract: ${jobs.filter((j) => j.isPart || j.isContract).length}`);
  console.log(`Score >= 10: ${jobs.filter((j) => j.score >= 10).length}`);
  console.log('By source:', bySource);
}

// ---------- main ----------

const [cmd = 'help', ...args] = process.argv.slice(2);
try {
  if (cmd === 'fetch') await cmdFetch();
  else if (cmd === 'draft') await cmdDraft(args);
  else if (cmd === 'today') await cmdToday(args);
  else if (cmd === 'proposal') await cmdProposal(args[0]);
  else if (cmd === 'stats') await cmdStats();
  else {
    console.log(`job-bot

  node bot.mjs fetch              fetch + score jobs from 4 boards
  node bot.mjs draft [--ai]       draft proposals (template by default)
  node bot.mjs today [--open]     build the daily queue (data/today.html)
  node bot.mjs proposal job.txt   draft for a pasted job (Upwork/LinkedIn)
  node bot.mjs stats              counts

Optional AI: OPENAI_API_KEY / GEMINI_API_KEY in the environment.
`);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
