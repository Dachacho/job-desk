import { clean, hash } from './util.mjs';

export const SOURCE_META = [
  { key: 'remoteok', name: 'RemoteOK', kind: 'api', home: 'https://remoteok.com' },
  { key: 'remotive', name: 'Remotive', kind: 'api', home: 'https://remotive.com' },
  { key: 'jobicy', name: 'Jobicy', kind: 'api', home: 'https://jobicy.com' },
  { key: 'himalayas', name: 'Himalayas', kind: 'api', home: 'https://himalayas.app' },
  { key: 'wwr', name: 'We Work Remotely', kind: 'rss', home: 'https://weworkremotely.com' },
  { key: 'larajobs', name: 'LaraJobs', kind: 'rss', home: 'https://larajobs.com' },
  { key: 'djinni', name: 'Djinni', kind: 'rss', home: 'https://djinni.co' },
  { key: 'arbeitnow', name: 'Arbeitnow', kind: 'api', home: 'https://arbeitnow.com' },
  { key: 'workingnomads', name: 'Working Nomads', kind: 'api', home: 'https://www.workingnomads.com' },
  { key: 'euremote', name: 'EU Remote Jobs', kind: 'rss', home: 'https://euremotejobs.com' },
  { key: 'nodesk', name: 'NoDesk', kind: 'rss', home: 'https://nodesk.co' },
  { key: 'jobspresso', name: 'Jobspresso', kind: 'rss', home: 'https://jobspresso.co' },
];

async function getJson(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'job-desk/2.0 (+personal job search)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function getText(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'job-desk/2.0 (+personal job search)' },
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

const money = (min, max, currency = 'USD', period = 'year') => {
  const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const a = n(min), b = n(max);
  if (a == null && b == null) return '';
  const fmt = (v) => (period === 'hour' ? `$${v}` : `$${Math.round(v / 1000)}k`);
  const sym = currency === 'USD' || !currency ? '$' : `${currency} `;
  if (a != null && b != null) return `${sym}${fmt(a).replace('$', '')}–${fmt(b).replace('$', '')}${period === 'hour' ? '/hr' : ''}`;
  return `${sym}${fmt(a ?? b).replace('$', '')}${period === 'hour' ? '/hr' : ''}`;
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
      location: 'Remote',
      salary: '',
      job_type: '',
      tags: [],
      description: desc,
      date: tag('pubDate') || tag('dc:date') || '',
    };
  });
}

async function remoteok() {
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
      job_type: '',
      tags: Array.isArray(j.tags) ? j.tags : [],
      description: clean(j.description),
      date: j.date || '',
    }));
}

async function remotive() {
  const data = await getJson('https://remotive.com/api/remote-jobs?limit=200');
  return (data.jobs || []).map((j) => ({
    id: `rem-${j.id}`,
    source: 'Remotive',
    title: j.title,
    company: j.company_name || '',
    url: j.url,
    location: j.candidate_required_location || 'Remote',
    salary: j.salary || '',
    job_type: j.job_type || '',
    tags: Array.isArray(j.tags) ? j.tags : [],
    description: clean(j.description),
    date: j.publication_date || '',
  }));
}

async function jobicy() {
  const data = await getJson('https://jobicy.com/api/v2/remote-jobs?count=100');
  return (data.jobs || []).map((j) => ({
    id: `job-${j.id}`,
    source: 'Jobicy',
    title: j.jobTitle,
    company: j.companyName || '',
    url: j.url,
    location: j.jobGeo || 'Remote',
    salary: money(j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod),
    job_type: Array.isArray(j.jobType) ? j.jobType.join(', ') : (j.jobType || ''),
    tags: Array.isArray(j.jobIndustry) ? j.jobIndustry : [],
    description: clean(j.jobDescription || j.jobExcerpt),
    date: j.pubDate || '',
  }));
}

async function himalayas() {
  const data = await getJson('https://himalayas.app/jobs/api?limit=200');
  return (data.jobs || []).map((j) => ({
    id: `him-${j.guid}`,
    source: 'Himalayas',
    title: j.title,
    company: j.companyName || '',
    url: j.applicationLink || j.guid,
    location: Array.isArray(j.locationRestrictions) ? j.locationRestrictions.join(', ') : 'Remote',
    salary: money(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
    job_type: j.employmentType || '',
    tags: Array.isArray(j.categories) ? j.categories : [],
    description: clean(j.description || j.excerpt),
    date: j.pubDate || '',
  }));
}

async function wwr() {
  const urls = [
    'https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss',
    'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
  ];
  const texts = await Promise.all(urls.map((u) => getText(u)));
  return texts.flatMap((t) => parseRss(t, 'WWR'));
}

async function larajobs() {
  return parseRss(await getText('https://larajobs.com/feed'), 'LaraJobs');
}

async function djinni() {
  return parseRss(await getText('https://djinni.co/jobs/rss/'), 'Djinni');
}

async function arbeitnow() {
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
      job_type: Array.isArray(j.job_types) ? j.job_types.join(', ') : (j.job_types || ''),
      tags: Array.isArray(j.tags) ? j.tags : [],
      description: clean(j.description),
      date: j.created_at || '',
    }));
}

async function workingnomads() {
  const data = await getJson('https://www.workingnomads.com/api/exposed_jobs/');
  return (data || []).map((j) => ({
    id: `wn-${hash(j.url || j.title)}`,
    source: 'Working Nomads',
    title: j.title,
    company: j.company_name || '',
    url: j.url,
    location: j.location || 'Remote',
    salary: '',
    job_type: '',
    tags: Array.isArray(j.tags) ? j.tags : [],
    description: clean(j.description),
    date: j.pub_date || '',
  }));
}

async function euremote() {
  return parseRss(await getText('https://euremotejobs.com/feed/'), 'EU Remote');
}

async function nodesk() {
  return parseRss(await getText('https://nodesk.co/remote-jobs/index.xml'), 'NoDesk');
}

async function jobspresso() {
  return parseRss(await getText('https://jobspresso.co/feed/'), 'Jobspresso');
}

const FETCHERS = {
  remoteok, remotive, jobicy, himalayas, wwr, larajobs,
  djinni, arbeitnow, workingnomads, euremote, nodesk, jobspresso,
};

export async function fetchAll(config) {
  const enabled = SOURCE_META.filter((s) => config.sources?.[s.key] !== false);
  const reports = [];
  const jobs = [];
  const results = await Promise.allSettled(
    enabled.map(async (meta) => {
      const started = Date.now();
      const rows = await FETCHERS[meta.key]();
      reports.push({ key: meta.key, name: meta.name, count: rows.length, ms: Date.now() - started, ok: true });
      return rows;
    }),
  );
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled') jobs.push(...r.value);
    else reports.push({ key: enabled[i].key, name: enabled[i].name, count: 0, ok: false, error: String(r.reason?.message || r.reason) });
  }
  return { jobs, reports };
}
