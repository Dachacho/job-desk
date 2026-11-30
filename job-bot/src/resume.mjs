import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { DATA_DIR, ROOT } from './config.mjs';
import { execFileAsync, hash, stripFences } from './util.mjs';

const BASE_TEX = path.resolve(ROOT, '..', process.env.JOBDESK_RESUME || 'resume/main.local.tex');
const FALLBACK_TEX = path.resolve(ROOT, '..', 'resume/main.tex');

export async function readBaseResume() {
  for (const file of [BASE_TEX, FALLBACK_TEX]) {
    try { return await fs.readFile(file, 'utf8'); } catch {}
  }
  throw new Error('No resume found. Copy resume/main.tex to resume/main.local.tex and edit it.');
}

export function normalizeTex(text) {
  const cleaned = stripFences(String(text || ''));
  const start = cleaned.indexOf('\\documentclass');
  const end = cleaned.lastIndexOf('\\end{document}');
  if (start === -1 || end === -1) return cleaned.trim();
  return cleaned.slice(start, end + '\\end{document}'.length).trim();
}

export function validateTex(tex) {
  const t = String(tex || '');
  if (!/\\documentclass/.test(t)) throw new Error('Tailored resume is missing \\documentclass.');
  if (!/\\begin\{document\}/.test(t)) throw new Error('Tailored resume is missing \\begin{document}.');
  if (!/\\end\{document\}/.test(t)) throw new Error('Tailored resume is missing \\end{document}.');
  if (t.length < 800) throw new Error('Tailored resume looks too short.');
  if (t.length > 80_000) throw new Error('Tailored resume is unexpectedly large.');
  return true;
}

function promptFor(job, baseTex, extra = '') {
  return `You are tailoring a LaTeX resume for one specific job.

Rules:
- Never invent employers, dates, degrees, metrics, projects, or technologies.
- Keep every factual claim that already exists; you may reorder, condense, and rephrase.
- Rewrite the summary and the order of skills/bullets to match this job.
- Keep the same LaTeX structure, packages, and one-page layout.
- The final PDF must be exactly one page. Remove or tighten less relevant bullets rather than adding content.
- Write in English, even if the job description is in Georgian.
- Return only the complete .tex file, starting with \\documentclass and ending with \\end{document}.
${extra ? `- ${extra}` : ''}

BASE RESUME:
${baseTex}

JOB:
Title: ${job.title}
Company: ${job.company || 'Unknown'}
Location: ${job.location || 'Unknown'}
Description:
${(job.description || '').slice(0, 5000)}
`;
}

async function opencodeTailor(job, settings, baseTex, extra = '') {
  const model = settings.opencodeModel || 'opencode-go/deepseek-v4.1-flash';
  const out = await execFileAsync(
    'opencode',
    ['run', '--model', model, '--format', 'json', '--archived', `${promptFor(job, baseTex, extra)}\n\nDo not use tools. Return only the .tex file.`],
    { cwd: ROOT, timeout: 180000, maxBuffer: 20 * 1024 * 1024 },
  );
  const text = out
    .split('\n')
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((e) => e && e.type === 'text')
    .map((e) => e.part?.text || '')
    .join('')
    .trim();
  return text ? normalizeTex(text) : null;
}

async function openaiTailor(job, settings, baseTex, extra = '') {
  const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: promptFor(job, baseTex, extra) }], temperature: 0.3, max_tokens: 6000 }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = await res.json();
  return normalizeTex(data.choices?.[0]?.message?.content || '');
}

async function geminiTailor(job, settings, baseTex, extra = '') {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptFor(job, baseTex, extra) }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 7000 },
      }),
      signal: AbortSignal.timeout(90000),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = await res.json();
  return normalizeTex(data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '');
}

export async function tailorResume(job, settings = {}, { extra = '' } = {}) {
  const baseTex = await readBaseResume();
  const chain = [];
  if (process.env.OPENCODE_NO !== '1') chain.push(['opencode', opencodeTailor]);
  if (process.env.OPENAI_API_KEY) chain.push(['openai', openaiTailor]);
  if (process.env.GEMINI_API_KEY) chain.push(['gemini', geminiTailor]);

  for (const [name, fn] of chain) {
    try {
      const tex = await fn(job, settings, baseTex, extra);
      if (tex) {
        validateTex(tex);
        return { tex, by: name, warning: '' };
      }
    } catch (err) {
      console.error(`[resume] ${name} failed: ${err.message}`);
    }
  }

  validateTex(baseTex);
  return {
    tex: baseTex,
    by: 'base',
    warning: 'AI tailoring was unavailable, so this is the original resume. Add an OpenCode model or API key, then retry.',
  };
}

export async function countPdfPages(pdfPath) {
  const buf = await fs.readFile(pdfPath);
  const text = buf.toString('latin1');
  let all = text;
  const re = /stream\r?\n/g;
  let match;
  while ((match = re.exec(text))) {
    const start = match.index + match[0].length;
    const end = text.indexOf('endstream', start);
    if (end < 0) continue;
    const raw = Buffer.from(text.slice(start, end), 'latin1');
    try { all += zlib.inflateSync(raw).toString('latin1'); } catch {}
  }
  const pages = all.match(/\/Type\s*\/Page\b(?!s)/g);
  return pages ? pages.length : null;
}

export async function compileTex(tex, jobId) {
  validateTex(tex);
  const dir = path.join(DATA_DIR, 'tailored', hash(jobId));
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const texPath = path.join(dir, 'main.tex');
  const pdfPath = path.join(dir, 'main.pdf');
  await fs.writeFile(texPath, tex, 'utf8');
  await execFileAsync('tectonic', ['--outdir', dir, texPath], {
    timeout: 120000,
    maxBuffer: 10 * 1024 * 1024,
  });
  await fs.access(pdfPath);
  const pages = await countPdfPages(pdfPath);
  return { dir, texPath, pdfPath, pages };
}

export async function tailorAndCompile(job, settings) {
  let result = await tailorResume(job, settings);
  let files = await compileTex(result.tex, job.id);

  if (result.by !== 'base' && files.pages && files.pages > 1) {
    result = await tailorResume(job, settings, {
      extra: `The previous attempt compiled to ${files.pages} pages. Cut it to one page: remove or condense the least relevant bullets, keep all employers and dates.`,
    });
    files = await compileTex(result.tex, job.id);
  }

  const warning = result.warning || (files.pages && files.pages > 1 ? `The PDF is ${files.pages} pages; trim it before sending.` : '');
  return { ...result, ...files, warning };
}
