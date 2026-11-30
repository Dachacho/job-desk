import { clean, hash } from './util.mjs';

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';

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
  { key: 'jobspresso', name: 'Jobspresso', kind: 'rss', home: 'https://jobspresso.co' },
];

async function getJson(url, timeoutMs = 25000) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'job-desk/2.0 (+personal job search)' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res.json();
      last = new Error(`${res.status} ${url}`);
      if (res.status < 500) break;
    } catch (err) { last = err; }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw last;
}

async function getText(url, timeoutMs = 25000, ua = 'job-desk/2.0 (+personal job search)') {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': ua },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res.text();
      last = new Error(`${res.status} ${url}`);
      if (res.status < 500) break;
    } catch (err) { last = err; }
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

const SOFTWARE_TITLE = /\b(developer|engineer|programmer|software|backend|back-end|frontend|front-end|full.?stack|devops|sre|qa|tester|test automation|data engineer|data analyst|business intelligence|bi developer|python|javascript|typescript|node|react|php|laravel|java|unity|unreal|system administrator|sysadmin|database|sql|it support|erp)\b|\bIT\b|დეველოპერ|ინჟინერ|პროგრამისტ|ვებ|პროგრამულ|სისტემურ|მონაცემთ|ტესტერ|ადმინისტრატორ|ბაზის/i;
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
  return [...new Map(out.map((j) => [j.id, j])).values()].slice(0, 120);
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
  return [...new Map(out.map((j) => [j.id, j])).values()].slice(0, 120);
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
    'https://nxnest.mycv.ge/api/jobs?q=junior&pageSize=100',
    'https://nxnest.mycv.ge/api/jobs?q=intern&pageSize=100',
  ];
  const pages = (await Promise.allSettled(urls.map((u) => getJson(u, 30000))))
    .filter((r) => r.status === 'fulfilled')
    .map((r) => r.value);
  if (!pages.length) throw new Error('MyCV API returned nothing');
  const items = pages.flatMap((p) => p.items || []);
  const filtered = items.filter((item) => {
    const title = String(item.title || '');
    return item.active !== false
      && SOFTWARE_TITLE.test(title)
      && !NON_SOFTWARE.test(title);
  });
  return [...new Map(filtered.map((item) => [item.id, normalizeMycvItem(item)])).values()].slice(0, 200);
}

async function jobsge() {
  return parseJobsGeHtml(await getText('https://jobs.ge/en', 30000, BROWSER_UA))
    .filter((j) => SOFTWARE_TITLE.test(j.title) && !NON_SOFTWARE.test(j.title));
}

async function hrge() {
  const pages = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pg) =>
    getText(`https://hr.ge/en/search-posting?pg=${pg}`, 30000, BROWSER_UA)));
  return pages
    .flatMap((html) => parseHrGeHtml(html))
    .filter((j) => SOFTWARE_TITLE.test(j.title) && !NON_SOFTWARE.test(j.title));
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
  const text = clean(comment.text || '');
  if (text.length < 40) return null;
  const parts = text.split('|').map((s) => s.trim()).filter(Boolean);
  const company = (parts[0] || '')
    .replace(/\s+is hiring.*$/i, '')
    .replace(/\(\s*https?:\/\/[^)]*\)/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .trim()
    .slice(0, 90);
  const title = (parts.find((p) => SOFTWARE_TITLE.test(p)) || parts[1] || parts[0] || 'Engineering role').slice(0, 150);
  const remote = /\bremote|anywhere|worldwide\b/i.test(text);
  return {
    id: `hn-${comment.id}`,
    source: 'HN Who is Hiring',
    region: 'global',
    title,
    company,
    url: `https://news.ycombinator.com/item?id=${comment.id}`,
    location: remote ? 'Remote / worldwide' : 'See HN post',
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
  return { jobs: jobs.map((j) => ({ ...j, region: j.region || 'global' })), reports };
}
