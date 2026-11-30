# job-bot

Find remote engineering jobs, score them against your profile, draft proposals, and build a daily application queue.

It does **not** auto-submit anything. It opens the job, copies the proposal, and tracks what you sent.

---

## Quick start

```bash
node bot.mjs fetch        # pull + score jobs from 11 sources
node bot.mjs draft        # template proposals for the top 12
node bot.mjs today --open # build and open the daily queue
```

With your OpenCode Go subscription (no API key needed):

```bash
node bot.mjs draft --ai
```

It shells out to `opencode run --model opencode-go/deepseek-v4.1-flash`, so it uses the same subscription as your OpenCode session. Change the model in `config.json` → `opencodeModel`, or override with `OPENCODE_MODEL`.

Optional fallbacks:

```bash
GEMINI_API_KEY=... node bot.mjs draft --ai
OPENAI_API_KEY=... node bot.mjs draft --ai
```

Draft for a job you found on Upwork/LinkedIn:

```bash
node bot.mjs proposal job.txt
```

---

## Commands

| Command | What it does |
|---|---|
| `fetch` | Pulls jobs, normalizes, hard-filters, scores, dedupes, saves `data/jobs.json` |
| `draft` | Writes a proposal for the top N undrafted jobs (template) |
| `draft --ai` | Same, but uses Gemini/OpenAI if a key is present; falls back to template |
| `today --open` | Builds `data/today.html` and opens it |
| `proposal <file>` | Drafts one proposal from a pasted job description (stdin if no file) |
| `stats` | Counts by source, score, part-time/contract |

---

## Architecture

```
sources (JSON/RSS)
  RemoteOK · Remotive · Jobicy · Himalayas · WWR · Larajobs
  Djinni · Arbeitnow · WorkingNomads · EU Remote · NoDesk · Jobspresso
        │
        ▼
normalize → hard filters → score (0–100) → dedupe
        │
        ▼
data/jobs.json
        │
        ├── draft (template | Gemini | OpenAI)
        │
        ▼
data/today.html  →  open job → copy proposal → submit → mark applied
```

**Hard filters:** engineering title only; remote/hybrid Tbilisi; no US/India-only; no 5+ years; no senior/lead/principal; no intern; no onsite outside Tbilisi.

**Score:** fit (skills + role family + domain) · eligibility · money · freshness. iGaming gets a domain bonus.

**State:** JSON for now. Status lives in the dashboard's `localStorage`; export to JSON. SQLite is the next step.

---

## AI options

| Option | Cost | Quality | How |
|---|---|---|---|
| Template | $0 | Decent, deterministic | default |
| **OpenCode Go** | **Included in your sub** | **Good** | `node bot.mjs draft --ai` (shells out to `opencode run`) |
| Gemini API | Free tier / cheap | Good | `GEMINI_API_KEY` |
| OpenAI API | Pay per token | Good | `OPENAI_API_KEY` |

The bot cannot call the agent that built it directly. It uses the local `opencode` CLI, which authenticates through your OpenCode Go subscription — same account, separate session.

---

## Config

Edit `config.json`:

- `profile` — the paragraph used in AI prompts.
- `rate`, `hours`, `timezone` — inserted into proposals.
- `maxResults`, `draftCount` — queue size.
- `include`, `excludeTitle`, `excludeText`, `partTime` — filters.

---

## Guardrails

- No auto-submit. Upwork/LinkedIn automation gets accounts banned, and auto-proposals get ignored.
- No scraping behind logins.
- Links back to the original job post. RemoteOK's API terms require attribution; the queue links to the source.
- Your data stays local in `data/`.

---

## Roadmap

1. SQLite for jobs + status + follow-ups (day 2/5/10).
2. Manual-paste mode UI for Upwork/LinkedIn links.
3. Hacker News "Who is hiring?" source.
4. Salary parsing + $1.5K/month hard floor.
5. Daily scheduler (launchd/cron) that fetches, drafts, and opens the queue.
6. Application autofill (name/email/links) — still manual submit.
