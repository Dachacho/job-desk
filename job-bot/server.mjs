import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, ensureDataDir } from './src/config.mjs';
import { fetchAll, SOURCE_META } from './src/sources.mjs';
import { evaluate, rankJobs } from './src/score.mjs';
import { draftJob } from './src/draft.mjs';
import { tailorAndCompile } from './src/resume.mjs';
import { hash, isoNow } from './src/util.mjs';
import * as store from './src/store.mjs';

const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || '127.0.0.1';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.tex': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

store.init();
store.reconcile(store.getSettings());

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 2_000_000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveFile(res, file) {
  const ext = path.extname(file);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=60',
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

function toStored(job) {
  return {
    ...job,
    is_part: job.partTime ? 1 : job.is_part ? 1 : 0,
    is_contract: job.contract ? 1 : job.is_contract ? 1 : 0,
  };
}

function bootstrap() {
  const settings = store.getSettings();
  return {
    settings,
    stats: store.stats(),
    jobs: store.listJobs({ limit: 500 }),
    analytics: store.analytics(),
    followUps: store.dueFollowUps(),
    sources: SOURCE_META,
    now: isoNow(),
  };
}

async function api(req, res, url) {
  const { pathname, searchParams } = url;
  const settings = store.getSettings();

  if (pathname === '/api/health') return sendJson(res, 200, { ok: true, at: isoNow() });
  if (pathname === '/api/bootstrap') return sendJson(res, 200, bootstrap());

  if (pathname === '/api/jobs' && req.method === 'GET') {
    const jobs = store.listJobs({
      status: searchParams.get('status') || undefined,
      q: searchParams.get('q') || undefined,
      source: searchParams.get('source') || undefined,
      region: searchParams.get('region') || undefined,
      sort: searchParams.get('sort') || 'score',
    });
    return sendJson(res, 200, { jobs });
  }

  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (jobMatch && req.method === 'GET') {
    const job = store.getJob(decodeURIComponent(jobMatch[1]));
    return job ? sendJson(res, 200, { job }) : sendError(res, 404, 'Job not found');
  }

  if (jobMatch && req.method === 'PATCH') {
    const body = await readBody(req);
    const job = store.updateJob(decodeURIComponent(jobMatch[1]), body);
    return job ? sendJson(res, 200, { job, stats: store.stats() }) : sendError(res, 404, 'Job not found');
  }

  const draftMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/draft$/);
  if (draftMatch && req.method === 'POST') {
    const id = decodeURIComponent(draftMatch[1]);
    const job = store.getJob(id);
    if (!job) return sendError(res, 404, 'Job not found');
    const result = await draftJob(job, settings);
    const updated = store.updateJob(id, { proposal: result.text, drafted_by: result.by });
    return sendJson(res, 200, { job: updated, by: result.by });
  }

  const tailorMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/tailor$/);
  if (tailorMatch && req.method === 'POST') {
    const id = decodeURIComponent(tailorMatch[1]);
    const job = store.getJob(id);
    if (!job) return sendError(res, 404, 'Job not found');
    try {
      const result = await tailorAndCompile(job, settings);
      const updated = store.saveTailored(id, {
        tex: result.tex,
        pdf: result.pdfPath,
        by: result.by,
      });
      return sendJson(res, 200, {
        job: updated,
        texUrl: `/api/jobs/${encodeURIComponent(id)}/resume.tex`,
        pdfUrl: `/api/jobs/${encodeURIComponent(id)}/resume.pdf`,
        pages: result.pages,
        warning: result.warning || '',
      });
    } catch (err) {
      return sendError(res, 500, `Resume tailoring failed: ${err.message}`);
    }
  }

  const tailoredTexMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/resume\.tex$/);
  if (tailoredTexMatch && req.method === 'GET') {
    const job = store.getJob(decodeURIComponent(tailoredTexMatch[1]));
    if (!job?.tailored_tex) return sendError(res, 404, 'No tailored resume yet');
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': 'inline; filename="tailored-resume.tex"',
    });
    return res.end(job.tailored_tex);
  }

  const tailoredPdfMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/resume\.pdf$/);
  if (tailoredPdfMatch && req.method === 'GET') {
    const job = store.getJob(decodeURIComponent(tailoredPdfMatch[1]));
    if (!job?.tailored_pdf) return sendError(res, 404, 'No tailored resume yet');
    if (serveFile(res, job.tailored_pdf)) return;
    return sendError(res, 404, 'Tailored PDF missing');
  }

  if (pathname === '/api/fetch' && req.method === 'POST') {
    const { jobs, reports } = await fetchAll(settings);
    const ranked = rankJobs(jobs, settings).map(toStored);
    const result = store.upsertJobs(ranked);
    store.reconcile(settings);
    return sendJson(res, 200, {
      ...result,
      fetched: jobs.length,
      eligible: ranked.length,
      reports,
      stats: store.stats(),
    });
  }

  if (pathname === '/api/manual' && req.method === 'POST') {
    const body = await readBody(req);
    const text = String(body.description || body.text || '').trim();
    if (text.length < 40) return sendError(res, 400, 'Paste at least a few lines of the job description.');
    const title = String(body.title || text.split('\n')[0] || 'Untitled role').slice(0, 140);
    const job = {
      id: `manual-${hash(`${title}|${text}`)}`,
      source: 'Manual',
      region: body.region === 'georgia' ? 'georgia' : 'global',
      title,
      company: String(body.company || '').slice(0, 120),
      url: String(body.url || '').slice(0, 500),
      location: String(body.location || 'Remote').slice(0, 120),
      salary: String(body.salary || '').slice(0, 120),
      job_type: String(body.job_type || body.type || '').slice(0, 80),
      tags: [],
      description: text,
      date: isoNow(),
    };
    const ev = evaluate(job, settings, { manual: true });
    const scored = toStored({ ...job, ...ev });
    store.upsertJobs([scored]);
    let saved = store.getJob(job.id);
    if (body.draft) {
      const result = await draftJob(saved, settings);
      saved = store.updateJob(job.id, { proposal: result.text, drafted_by: result.by });
    }
    return sendJson(res, 200, { job: saved, stats: store.stats() });
  }

  if (pathname === '/api/analytics' && req.method === 'GET') {
    return sendJson(res, 200, store.analytics());
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    return sendJson(res, 200, { settings });
  }

  if (pathname === '/api/settings' && req.method === 'PUT') {
    const body = await readBody(req);
    const next = store.saveSettings(body);
    store.reconcile(next);
    return sendJson(res, 200, { settings: next });
  }

  if (pathname === '/api/export' && req.method === 'GET') {
    if (searchParams.get('format') === 'csv') {
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="job-desk.csv"',
      });
      return res.end(store.exportCsv());
    }
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="job-desk.json"',
    });
    return res.end(JSON.stringify(store.exportAll(), null, 2));
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    const body = await readBody(req);
    if (body.confirm !== 'reset') return sendError(res, 400, 'Send {"confirm":"reset"} to confirm.');
    store.resetJobs();
    return sendJson(res, 200, { ok: true, stats: store.stats() });
  }

  if (pathname === '/api/resume' && req.method === 'GET') {
    const file = path.join(ROOT, '..', 'resume', 'main.pdf');
    if (serveFile(res, file)) return;
    return sendError(res, 404, 'Resume PDF not found');
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      const handled = await api(req, res, url);
      if (handled !== false) return;
      return sendError(res, 404, 'Not found');
    }

    let file = path.join(PUBLIC, decodeURIComponent(url.pathname));
    if (!file.startsWith(PUBLIC)) return sendError(res, 403, 'Forbidden');
    if (url.pathname === '/') file = path.join(PUBLIC, 'index.html');
    if (serveFile(res, file)) return;
    serveFile(res, path.join(PUBLIC, 'index.html'));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendError(res, 500, err.message || 'Server error');
    else res.end();
  }
});

ensureDataDir();
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use. Stop the other Job Desk or run with PORT=4318 npm run dev.\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`\n  Job Desk  →  http://${HOST}:${PORT}\n`);
  console.log(`  Data: ${path.join(ROOT, 'data', 'jobdesk.db')}`);
  console.log(`  Model: ${store.getSettings().opencodeModel}\n`);
});
