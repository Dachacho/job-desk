import { clean, hash, lower } from './util.mjs';

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';

// Keep a lid on total outbound concurrency. Pagination can add ~100 requests
// per fetch; without this, boards start returning 429/timeouts.
const MAX_HTTP = 12;
let activeHttp = 0;
const httpWaiters = [];
async function withHttpSlot(fn) {
  if (activeHttp >= MAX_HTTP) await new Promise((resolve) => httpWaiters.push(resolve));
  activeHttp++;
  try { return await fn(); }
  finally {
    activeHttp--;
    const next = httpWaiters.shift();
    if (next) next();
  }
}

/** Run async work with bounded concurrency, preserving index + errors. */
async function mapSettled(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) }; }
      catch (reason) { out[i] = { status: 'rejected', reason }; }
    }
  });
  await Promise.all(workers);
  return out;
}

const dedupeById = (rows) => [...new Map(rows.map((j) => [j.id, j])).values()];

export const SOURCE_META = [
  { key: 'mycv', name: 'MyCV.ge (HR.ge + Jobs.ge)', kind: 'api', region: 'georgia', home: 'https://mycv.ge' },
  { key: 'jobsge', name: 'Jobs.ge', kind: 'html', region: 'georgia', home: 'https://jobs.ge' },
  { key: 'hrge', name: 'HR.ge', kind: 'html', region: 'georgia', home: 'https://hr.ge' },
  { key: 'myjobs', name: 'MyJobs.ge', kind: 'api', region: 'georgia', home: 'https://myjobs.ge' },
  { key: 'remoteok', name: 'RemoteOK', kind: 'api', region: 'global', home: 'https://remoteok.com' },
  { key: 'remotive', name: 'Remotive', kind: 'api', home: 'https://remotive.com' },
  { key: 'jobicy', name: 'Jobicy', kind: 'api', home: 'https://jobicy.com' },
  { key: 'himalayas', name: 'Himalayas', kind: 'api', home: 'https://himalayas.app' },
  { key: 'hn', name: 'HN Who is Hiring', kind: 'api', home: 'https://news.ycombinator.com' },
  { key: 'larajobs', name: 'LaraJobs', kind: 'rss', home: 'https://larajobs.com' },
  { key: 'djinni', name: 'Djinni', kind: 'rss', home: 'https://djinni.co' },
  { key: 'arbeitnow', name: 'Arbeitnow', kind: 'api', home: 'https://arbeitnow.com' },
  { key: 'workingnomads', name: 'Working Nomads', kind: 'api', home: 'https://www.workingnomads.com' },
  { key: 'euremote', name: 'EU Remote Jobs', kind: 'rss', home: 'https://euremotejobs.com' },
  { key: 'nodesk', name: 'NoDesk', kind: 'rss', home: 'https://nodesk.co' },
  { key: 'pyjobs', name: 'PyJobs', kind: 'rss', home: 'https://pyjobs.com' },
];

async function getJson(url, timeoutMs = 25000) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withHttpSlot(async () => {
        const res = await fetch(url, {
          headers: { 'user-agent': 'job-desk/2.0 (+personal job search)' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return res.json();
        const err = new Error(`${res.status} ${url}`);
        err.status = res.status;
        throw err;
      });
    } catch (err) {
      last = err;
      if (err.status === 429 || err.status === 503) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      if (err.status && err.status < 500) break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw last;
}

async function getText(url, timeoutMs = 25000, ua = 'job-desk/2.0 (+personal job search)') {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withHttpSlot(async () => {
        const res = await fetch(url, {
          headers: { 'user-agent': ua },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return res.text();
        const err = new Error(`${res.status} ${url}`);
        err.status = res.status;
        throw err;
      });
    } catch (err) {
      last = err;
      if (err.status && err.status < 500) break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw last;
}

async function postJson(url, body, timeoutMs = 25000) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withHttpSlot(async () => {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'user-agent': 'job-desk/2.0 (+personal job search)',
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return res.json();
        const err = new Error(`${res.status} ${url}`);
        err.status = res.status;
        throw err;
      });
    } catch (err) {
      last = err;
      if (err.status && err.status < 500) break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw last;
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

const cleanLines = (html) =>
  String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const money = (min, max, currency = 'USD', period = 'year') => {
  const n = (v) => (v == null || v === '' || Number(v) === 0 || Number.isNaN(Number(v)) ? null : Number(v));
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
    if (!company && desc) {
      const first = desc.split(/\.\s/)[0] || '';
      const at = first.match(/\bat\s+([^.]{2,80})$/i);
      if (at) company = at[1].trim();
    }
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
  const urls = [
    'https://remotive.com/api/remote-jobs?limit=200',
    'https://remotive.com/api/remote-jobs?category=software-dev&limit=200',
  ];
  const pages = await mapSettled(urls, 2, (u) => getJson(u, 30000));
  const rows = pages
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value.jobs || []);
  if (!rows.length) throw new Error('Remotive returned nothing');
  return dedupeById(rows
    .filter((j) => SOFTWARE_TITLE.test(j.title || '') && !NON_SOFTWARE.test(j.title || ''))
    .map((j) => ({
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
    })));
}

async function jobicy() {
  const urls = [
    'https://jobicy.com/api/v2/remote-jobs?count=100',
    'https://jobicy.com/api/v2/remote-jobs?count=100&industry=engineering',
    'https://jobicy.com/api/v2/remote-jobs?count=100&geo=europe',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=node',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=php',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=laravel',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=javascript',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=python',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=react',
    'https://jobicy.com/api/v2/remote-jobs?count=100&tag=devops',
  ];
  const pages = await mapSettled(urls, 5, (u) => getJson(u, 30000));
  const rows = pages
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value.jobs || []);
  if (!rows.length) throw new Error('Jobicy returned nothing');
  return dedupeById(rows
    .filter((j) => SOFTWARE_TITLE.test(j.jobTitle || '') && !NON_SOFTWARE.test(j.jobTitle || ''))
    .map((j) => ({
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
    })));
}

async function himalayas() {
  // The API caps `limit` at 20 and supports offset; walk enough pages to cover
  // a few days of listings instead of only the first 20.
  const offsets = Array.from({ length: 30 }, (_, i) => i * 20);
  const pages = await mapSettled(offsets, 6, (offset) =>
    getJson(`https://himalayas.app/jobs/api?limit=20&offset=${offset}`, 30000));
  const rows = pages
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value.jobs || []);
  if (!rows.length) throw new Error('Himalayas returned nothing');
  return dedupeById(rows
    .filter((j) => SOFTWARE_TITLE.test(j.title || '') && !NON_SOFTWARE.test(j.title || ''))
    .map((j) => ({
      id: `him-${j.guid}`,
      source: 'Himalayas',
      title: j.title,
      company: j.companyName || '',
      url: j.applicationLink || j.guid,
      location: Array.isArray(j.locationRestrictions) && j.locationRestrictions.length
        ? j.locationRestrictions.join(', ')
        : 'Remote',
      salary: money(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
      job_type: j.employmentType || '',
      tags: Array.isArray(j.categories) ? j.categories : [],
      description: clean(j.description || j.excerpt),
      date: j.pubDate || '',
    })));
}

async function larajobs() {
  return parseRss(await getText('https://larajobs.com/feed'), 'LaraJobs');
}

async function djinni() {
  return parseRss(await getText('https://djinni.co/jobs/rss/'), 'Djinni');
}

async function arbeitnow() {
  const rows = [];
  for (let page = 1; page <= 6; page++) {
    try {
      const data = await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${page}`, 30000);
      const batch = data.data || [];
      rows.push(...batch);
      if (batch.length < 100) break;
    } catch (err) {
      if (!rows.length) throw new Error(`Arbeitnow unavailable (${String(err.message || err).slice(0, 80)})`);
      break;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return dedupeById(rows
    .filter((j) => j.remote)
    .filter((j) => SOFTWARE_TITLE.test(j.title || '') && !NON_SOFTWARE.test(j.title || ''))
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
    })));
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

async function pyjobs() {
  return parseRss(await getText('https://pyjobs.com/rss'), 'PyJobs');
}

const SOFTWARE_TITLE = /\b(developers?|engineers?|programmers?|software|backend|back-end|frontend|front-end|full.?stacks?|devops|sre|qa|testers?|test automation|data engineers?|data analysts?|business intelligence|bi developers?|python|javascript|typescript|node|react|php|laravel|java|unity|unreal|system administrators?|sysadmins?|database|sql|it support|erp|founding|product engineers?|technical staff|mts|swe|sde|ai|ml|machine learning|llm|platform|api|integration|cloud|security|mobile|ios|android|blockchain|web3)\b|\bIT\b|დეველოპერ|ინჟინერ|პროგრამისტ|ვებ[- ]?(?:დეველოპ|პროგრამ|ინჟინ|აპლ|გვერდ|საიტ|სერვის|ტექნოლოგ)|პროგრამულ|სისტემურ|მონაცემთ|ტესტერ|ადმინისტრატორ|ბაზის/i;
const NON_SOFTWARE = /\b(mechanical|electrical|civil|construction|hvac|welder|technician|sales|marketing|accountant|recruiter|teacher|driver|cook|waiter|nurse|doctor|design engineer|structural|logistics|pos terminal|service technician|field engineer|hardware|support)\b|ოპერატორ|მიმტან|მზარეულ|ბუღალტერ|გაყიდვ|მარკეტინგ|მენეჯერ|დირექტორ|მექანიკ|ელექტრ|მშენებ|ტექნიკოს|ლოგისტ|ფასად|პრისეილ|იტ პროდუქტ/i;

export function parseJobsGeHtml(html) {
  const rows = [...String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const out = [];
  for (const row of rows) {
    const link = row.match(/href="(\/en\/\?view=jobs&id=(\d+))"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const title = clean(link[3]);
    if (!title || title.length < 2 || title.length > 160) continue;
    const companies = [...row.matchAll(/href="\/en\/\?view=client&client=[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)]
      .map((m) => clean(m[1]))
      .filter((c) => c && !/^[\s\S]{0,2}$/.test(c));
    const company = companies[0] || '';
    out.push({
      id: `jobsge-${link[2]}`,
      source: 'Jobs.ge',
      region: 'georgia',
      title,
      company,
      url: `https://jobs.ge${link[1]}`,
      location: 'Tbilisi, Georgia',
      salary: '',
      job_type: '',
      tags: ['Georgia'],
      description: `${title}${company ? ` at ${company}` : ''}. Local Georgian listing — open the original post for the full description.`,
      date: new Date().toISOString(),
    });
  }
  return [...new Map(out.map((j) => [j.id, j])).values()].slice(0, 400);
}

export function parseHrGeHtml(html) {
  const tiles = String(html).split('class="tile ng-star-inserted"').slice(1);
  const out = [];
  for (const tile of tiles) {
    const link = tile.match(/href="(\/en\/announcement\/(\d+)\/[^"]+)"/);
    if (!link) continue;
    const grab = (cls) => {
      const m = tile.match(new RegExp(`class="${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>`, 'i'));
      return m ? clean(m[1]) : '';
    };
    const title = grab('tile__title-underline') || grab('tile__title-text');
    if (!title || title.length > 160) continue;
    const company = grab('tile__company-underline');
    const location = grab('tile__location-name') || 'Tbilisi';
    out.push({
      id: `hrge-${link[2]}`,
      source: 'HR.ge',
      region: 'georgia',
      title,
      company,
      url: `https://hr.ge${link[1]}`,
      location: `${location}, Georgia`,
      salary: '',
      job_type: '',
      tags: ['Georgia'],
      description: `${title}${company ? ` at ${company}` : ''}. Local Georgian listing — open the original post for the full description.`,
      date: new Date().toISOString(),
    });
  }
  return [...new Map(out.map((j) => [j.id, j])).values()].slice(0, 400);
}

export function normalizeMycvItem(item) {
  const locs = Array.isArray(item.locations) ? item.locations.filter(Boolean).join(', ') : '';
  const mode = String(item.workMode || '').toLowerCase();
  const location = mode === 'remote'
    ? `Remote (Georgia${locs ? ` / ${locs}` : ''})`
    : mode === 'hybrid'
      ? `Hybrid — ${locs || 'Tbilisi'}, Georgia`
      : `${locs || 'Tbilisi'}, Georgia`;
  const salary = item.salaryFrom || item.salaryTo
    ? `${item.salaryFrom ?? ''}${item.salaryFrom && item.salaryTo ? '–' : ''}${item.salaryTo ?? ''} GEL/mo`
    : '';
  const source = String(item.source || '').toLowerCase() === 'jobs.ge' ? 'Jobs.ge' : 'HR.ge';
  return {
    id: `mycv-${item.id}`,
    source,
    region: 'georgia',
    title: item.title || 'Untitled role',
    company: item.company || '',
    url: item.sourceUrl || 'https://mycv.ge',
    location,
    salary,
    job_type: mode,
    tags: [...(item.categories || []), ...(mode ? [mode] : []), 'Georgia'],
    description: item.excerpt || `${item.title || ''}${item.company ? ` at ${item.company}` : ''}.`,
    date: item.publishedAt || new Date().toISOString(),
  };
}

async function mycv() {
  const urls = [
    'https://nxnest.mycv.ge/api/jobs?category=it&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?category=technical&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=developer&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=engineer&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=programmer&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=software&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=backend&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=frontend&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=fullstack&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=devops&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=data&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=qa&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=php&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=node&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=javascript&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=typescript&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=react&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=laravel&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=python&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=junior&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=intern&pageSize=100',
  ];
  const pages = await mapSettled(urls, 4, (u) => getJson(u, 30000));
  const items = pages
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value.items || []);
  if (!items.length) throw new Error('MyCV API returned nothing');
  const filtered = items.filter((item) => {
    const title = String(item.title || '');
    return item.active !== false
      && SOFTWARE_TITLE.test(title)
      && !NON_SOFTWARE.test(title);
  });
  return dedupeById(filtered.map(normalizeMycvItem)).slice(0, 400);
}

async function jobsge() {
  return parseJobsGeHtml(await getText('https://jobs.ge/en', 30000, BROWSER_UA))
    .filter((j) => SOFTWARE_TITLE.test(j.title) && !NON_SOFTWARE.test(j.title));
}

const HRGE_API = 'https://api.p.hr.ge/public-portal/tenant/1/api/v3';

export function normalizeHrGeItem(item, detail = null) {
  const id = item.announcementId || item.id;
  const locs = detail?.addresses || item.locations || [];
  const remote = item.isWorkFromHome || /remote/i.test(String(item.employmentForm || ''));
  const location = remote
    ? `Remote (Georgia${locs.length ? ` / ${locs[0]}` : ''})`
    : `${locs[0] || 'Tbilisi'}, Georgia`;
  const salary = detail?.salaryFrom || detail?.salaryTo
    ? `${detail.salaryFrom ?? ''}${detail.salaryFrom && detail.salaryTo ? '–' : ''}${detail.salaryTo ?? ''} GEL/mo`
    : '';
  const cats = (detail?.categories || []).map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);
  return {
    id: `hrge-${id}`,
    source: 'HR.ge',
    region: 'georgia',
    title: detail?.title || item.title || 'Untitled role',
    company: item.customerName || detail?.customerName || '',
    url: `https://hr.ge/en/announcement/${id}`,
    location,
    salary,
    job_type: remote ? 'remote' : '',
    tags: [...cats, ...(remote ? ['remote'] : []), 'Georgia'],
    description: clean(detail?.description || `${item.title || ''}${item.customerName ? ` at ${item.customerName}` : ''}.`),
    date: detail?.publishDate || item.publishDate || new Date().toISOString(),
  };
}

async function hrge() {
  // HR.ge's public search API is far more reliable than scraping its Angular
  // SSR page, which ignores ?pg= and returns the same 100 tiles every time.
  const queries = [
    'developer', 'engineer', 'programmer', 'software', 'backend', 'frontend',
    'fullstack', 'devops', 'qa', 'php', 'node', 'javascript', 'typescript',
    'react', 'laravel', 'python', 'data', 'junior', 'intern',
  ];
  const searches = await mapSettled(queries, 5, (query) =>
    postJson(`${HRGE_API}/announcement-search`, { Query: query, Page: 1, Limit: 100, Start: 0 }, 30000));
  const items = searches
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value.data?.announcements?.items || []);
  if (!items.length) throw new Error('HR.ge search returned nothing');

  const unique = [...new Map(items.map((x) => [x.announcementId, x])).values()];
  const filtered = unique
    .filter((x) => SOFTWARE_TITLE.test(x.title || '') && !NON_SOFTWARE.test(x.title || ''))
    .slice(0, 120);

  const details = await mapSettled(filtered, 5, (item) =>
    getJson(`${HRGE_API}/announcement/${item.announcementId}`, 25000));
  return filtered.map((item, i) => normalizeHrGeItem(
    item,
    details[i]?.status === 'fulfilled' ? details[i].value.data?.announcement : null,
  ));
}

export function normalizeMyjobsItem(item) {
  const mode = String(item.job_type || '').toLowerCase();
  const city = item.company?.legal_city_title || 'Tbilisi';
  const location = mode === 'remote'
    ? `Remote (Georgia / ${city})`
    : mode === 'hybrid'
      ? `Hybrid — ${city}, Georgia`
      : `${city}, Georgia`;
  const salary = (item.show_salary && (item.salary_from || item.salary_to))
    ? `${item.salary_from ?? ''}${item.salary_from && item.salary_to ? '–' : ''}${item.salary_to ?? ''} GEL/mo`
    : '';
  return {
    id: `myjobs-${item.id}`,
    source: 'MyJobs.ge',
    region: 'georgia',
    title: item.title || 'Untitled role',
    company: item.company?.brand_name || item.recruiter_company_name || '',
    url: `https://myjobs.ge/vacancy/${item.id}`,
    location,
    salary,
    job_type: mode,
    tags: [item.category?.title, mode, 'Georgia'].filter(Boolean),
    description: clean(item.description || `${item.title || ''}`),
    date: item.created_at || new Date().toISOString(),
  };
}

async function myjobs() {
  const data = await getJson('https://api.myjobs.ge/api/en/public/vacancies?categories[]=726&page=1', 30000);
  return (data.data || [])
    .map(normalizeMyjobsItem)
    .filter((j) => SOFTWARE_TITLE.test(j.title) && !NON_SOFTWARE.test(j.title));
}

export function parseHnComment(comment) {
  const text = cleanLines(comment.text || '');
  if (text.length < 40) return null;
  const firstLine = text.split(/\n/)[0];
  const segments = firstLine.split('|').map((s) => s.trim()).filter(Boolean);
  const parts = segments.length > 1 ? segments : text.split('|').map((s) => s.trim()).filter(Boolean);
  const locSegment = segments.find((s) => /\b(remote|hybrid|on-?site|worldwide|anywhere)\b/i.test(s))
    || segments.find((s) => /\b(US|USA|UK|EU|EMEA|Canada|Europe|Germany|Poland|Spain|Ireland|Romania|India|Australia)\b/.test(s))
    || segments.find((s) => /,\s*[A-Z]{2}\b/.test(s));
  const remote = /\bremote|anywhere|worldwide\b/i.test(text);
  const onsite = /\bon-?site\b/i.test(locSegment || text);
  const location = locSegment
    ? `${locSegment}${onsite && !/on-?site/i.test(locSegment) ? ' · on-site' : ''}`
    : remote ? 'Remote / worldwide' : 'See HN post';
  const company = (parts[0] || '')
    .replace(/\s+is hiring.*$/i, '')
    .replace(/\(\s*https?:\/\/[^)]*\)/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .trim()
    .slice(0, 90);
  const title = (parts.find((p) => SOFTWARE_TITLE.test(p)) || parts[1] || parts[0] || 'Engineering role').slice(0, 150);
  return {
    id: `hn-${comment.id}`,
    source: 'HN Who is Hiring',
    region: 'global',
    title,
    company,
    url: `https://news.ycombinator.com/item?id=${comment.id}`,
    location,
    salary: '',
    job_type: remote ? 'remote' : '',
    tags: ['HN'],
    description: text.slice(0, 8000),
    date: comment.created_at || new Date().toISOString(),
  };
}

async function hn() {
  const search = await getJson('https://hn.algolia.com/api/v1/search_by_date?query=Ask%20HN%3A%20Who%20is%20hiring%3F&tags=story&hitsPerPage=10', 30000);
  const hit = (search.hits || []).find((h) => /^Ask HN: Who is hiring\?/.test(h.title || ''));
  if (!hit) return [];
  const thread = await getJson(`https://hn.algolia.com/api/v1/items/${hit.objectID}`, 30000);
  const jobs = (thread.children || [])
    .map(parseHnComment)
    .filter(Boolean)
    .filter((j) => SOFTWARE_TITLE.test(j.title) && !NON_SOFTWARE.test(j.title));
  return jobs.slice(0, 100);
}

const FETCHERS = {
  mycv, jobsge, hrge, myjobs,
  remoteok, remotive, jobicy, himalayas, hn, larajobs,
  djinni, arbeitnow, workingnomads, euremote, nodesk, pyjobs,
};

/** Remove the same role repeated across boards, keeping the first source's copy. */
function dedupeAcrossSources(jobs) {
  const seen = new Set();
  const out = [];
  for (const job of jobs) {
    const title = lower(job.title || '')
      .replace(/\s*[\(\[][^)\]]*[)\]]\s*/g, ' ')
      .replace(/[^a-z0-9+]+/g, ' ')
      .trim();
    const company = lower(job.company || '').replace(/[^a-z0-9]+/g, ' ').trim();
    const key = company && title.length > 8 ? `${company}|${title}` : '';
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(job);
  }
  return out;
}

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
  const withRegion = jobs.map((j) => ({ ...j, region: j.region || 'global' }));
  return { jobs: dedupeAcrossSources(withRegion), reports };
}
