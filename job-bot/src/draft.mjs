import { execFileAsync, stripFences } from './util.mjs';
import { ROOT } from './config.mjs';

export function templateDraft(job, settings = {}) {
  const company = job.company || 'your team';
  const title = job.title || 'this role';
  const skills = (job.skills || job.tags || []).slice(0, 4).join(', ');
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

I'm a backend engineer with 2 years in production: TypeScript/Node and PHP/Laravel, Postgres, Redis, Docker. I built a BullMQ-style queue at 400+ jobs/sec and cut Gemini inference latency 67% in production, so I'm comfortable with the async, retry, and data-integrity parts of this work.${skills ? ` Your stack (${skills}) is close to what I use daily.` : ''}

For this role I'd:
1. ${plan[0]}
2. ${plan[1]}
3. ${plan[2]}

I'm available ${settings.hours || '20h/week'}, ${settings.timezone || 'GMT+4'}. What's the first thing you'd want fixed in the first two weeks?`;
}

function buildPrompt(job, settings) {
  return `You are writing a short proposal for the candidate, a backend engineer.
Profile: ${settings.profile}
Rate: ${settings.rate}. Availability: ${settings.hours}, ${settings.timezone}.

Job:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Type: ${job.job_type || job.jobType || ''}
Match notes: ${(job.reasons || []).join('; ')}
Description: ${(job.description || '').slice(0, 1800)}

Write a proposal of 100-130 words. Rules:
- First line references something specific from the job.
- One proof point with a number.
- A 3-step plan for their problem.
- State availability and timezone.
- End with one question.
- No greeting clichés, no "I am the best fit", no markdown, no subject line.
Return only the proposal. Do not use tools.`;
}

async function opencodeDraft(job, settings) {
  const model = settings.opencodeModel || 'opencode-go/deepseek-v4.1-flash';
  const prompt = `${buildPrompt(job, settings)}\n\nDo not use tools. Return only the proposal text.`;
  const out = await execFileAsync(
    'opencode',
    ['run', '--model', model, '--format', 'json', '--archived', prompt],
    { cwd: ROOT, timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
  );
  const text = out
    .split('\n')
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((e) => e && e.type === 'text')
    .map((e) => e.part?.text || '')
    .join('')
    .trim();
  return text ? { text: stripFences(text), by: `opencode:${model}` } : null;
}

async function openaiDraft(job, settings) {
  const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: buildPrompt(job, settings) }], temperature: 0.4, max_tokens: 260 }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content;
  return text ? { text: stripFences(text), by: `openai:${model}` } : null;
}

async function geminiDraft(job, settings) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: buildPrompt(job, settings) }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 300 } }),
      signal: AbortSignal.timeout(45000),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('');
  return text ? { text: stripFences(text), by: `gemini:${model}` } : null;
}

export async function draftJob(job, settings = {}) {
  const chain = [];
  if (process.env.OPENCODE_NO !== '1') chain.push(['opencode', opencodeDraft]);
  if (process.env.OPENAI_API_KEY) chain.push(['openai', openaiDraft]);
  if (process.env.GEMINI_API_KEY) chain.push(['gemini', geminiDraft]);

  for (const [name, fn] of chain) {
    try {
      const result = await fn(job, settings);
      if (result?.text) return result;
    } catch (err) {
      console.error(`[draft] ${name} failed: ${err.message}`);
    }
  }
  return { text: templateDraft(job, settings), by: 'template' };
}
