# Job Desk

A private, curated job board. It pulls remote engineering jobs and a separate Georgian feed, scores them against your profile, and tailors your LaTeX resume to each job. No outreach, no auto-apply.

No cloud account. No noise.

```
┌──────────────────────────────────────────────────────────────────┐
│  Today  ·  Georgia  ·  Pipeline  ·  Add  ·  Insights  ·  Settings │
│                                                                  │
│  72  Back-end Developer PHP (Laravel)          $3.5k/mo     new  │
│  42  [GE] უმცროსი IT ადმინისტრატორი             Tbilisi     new  │
│  71  Software Engineer, Payments                remote      new  │
│                                                                  │
│  [ Start applying ]   [ Surprise me ]                            │
└──────────────────────────────────────────────────────────────────┘
```

## Current snapshot

The scoring and scraping layers were rebuilt in December 2026. Current local run:

```
906 raw fetched → 567 stored/scored → 610 jobs on the board
67 curated · 15 shortlist matches (4 global + 11 Georgia) · 21 internships
16/16 sources healthy
```

Global shortlist at the time of writing: Laravel backend 84, Canonical security software engineer 76, Canonical microservices engineer 72, strong junior full-stack 71. The tight list is intentionally small; the full engineering pool stays in **All fetched**.

The old scoring bugs that were removed:

- `AI` no longer matches inside “said”, “email”, or “detail”.
- `Java` no longer matches inside “JavaScript”.
- Years are read only from requirement clauses, so “founded 12 years ago” and “5+ preferred” do not reject a 2-year role.
- Data Analyst, QA, sales/solutions engineering, DevRel, support, design, construction, and food-service titles no longer outrank backend/full-stack roles.
- Country-only remote roles (Ireland, Spain, Poland, Canada, Uruguay, EEA, and similar) are treated as restricted; Europe / EMEA / worldwide / Tbilisi stay eligible.
- HN location segments such as `REMOTE (Canada)` and `REMOTE (UK)` are parsed instead of being treated as worldwide.
- Georgian substring matches are fixed: `კვებისა` (food) no longer matches `ვებ` (web).

Scraping changes:

- Himalayas offset pagination, Jobicy industry/geo/tag queries, Arbeitnow multi-page with rate-limit backoff.
- HR.ge now uses its public search API instead of the broken SSR pagination.
- MyCV multi-query across backend/frontend/DevOps/QA/stack terms.
- Full Jobs.ge first page, PyJobs added, dead Jobspresso removed.
- Cross-source dedupe, retries, and a global HTTP concurrency cap.

## What it does

- **Pulls** from **16 sources**: RemoteOK, Remotive, Jobicy, Himalayas, HN Who is Hiring, LaraJobs, Djinni, Arbeitnow, Working Nomads, EU Remote Jobs, NoDesk, PyJobs, **plus a Georgian feed** from MyCV.ge, Jobs.ge, HR.ge, and MyJobs.ge.
- **Fetches deeper**: Himalayas offset pagination, Jobicy industry/geo/tag queries, Arbeitnow pages, HR.ge’s public search API, the full Jobs.ge first page, and multi-query MyCV — roughly **900 raw listings per fetch** instead of a few hundred.
- **Shows every engineering listing it can parse**: the **Shortlist** is deliberately tight (max 5); **All fetched** shows the full engineering pool, with warnings for “3 years asked,” “7+ years,” “UK only,” “stack mismatch,” and non-English descriptions so you can filter by hand. Sales, support, design, and other non-engineering listings are dropped.
- **Shortlist rules:** English or Georgian-local, ≤2 years required, no senior/lead, no stack mismatch, no location restriction, real skill overlap, and score ≥68 global / ≥36 Georgia. Everything else stays in All fetched.
- **Filters** to engineering roles that fit a **2-year profile**: remote/hybrid Tbilisi, **max 3 years required** (3 allowed but flagged), no US/India/UK-only, no senior/lead, salary floor. **Internships are kept in their own filter**, not shortlisted.
- **Shows the source truth**: a **Sources** page lists every adapter, last count, latency, and failures, plus what can still be missed and direct board links.
- **Scores 0–100** across role fit (22), skills (28), experience (15), domain (5), eligibility (15), compensation (8), and freshness (7) — with a visible breakdown, “why this fits” reasons, and **why it was not shortlisted** in the case file.
- **Matches skills on word boundaries**, not substrings (`AI` no longer matches “said”, `Java` no longer matches “JavaScript”), weights your real stack (Laravel, PHP, TypeScript, Node, Postgres, Redis, Docker, queues, AI/LLM) above generic keywords, and only counts years that sit in a requirement clause.
- **Curates** the board: only roles you can actually go for, with one queue, quota, streak, and a focus review mode.
- **Tailors your LaTeX resume** to each job with OpenCode Go, compiles it with Tectonic, and retries once if the PDF spills to two pages.
- **Queues** the day: a shortlist (default 5), quota ruler, streak, reply rate, follow-ups due, and a focus mode that walks you through one job at a time.
- **Has a Georgia desk**: local jobs from jobs.ge, hr.ge, MyJobs.ge and MyCV.ge, GEL salaries converted to your USD floor, plus a LinkedIn Georgia saved-search link (not scraped).
- **Tracks** the pipeline: filed → interview → offer / closed / skipped, with follow-up dates.
- **Adds** any job manually by pasting a description from Upwork or LinkedIn.
- **Stays local**: SQLite at `data/jobdesk.db`, no accounts, no telemetry.

## Quick start

Requires **Node 22.5+** (for `node:sqlite`) and **Tectonic** (for resume compilation: `brew install tectonic`). No npm dependencies.

```bash
cd job-bot
cp ../.env.example ../.env          # local settings; gitignored
cp config.example.json config.json  # optional overrides; gitignored
cp ../resume/main.tex ../resume/main.local.tex
# edit ../.env and ../resume/main.local.tex with your details

npm run dev        # http://127.0.0.1:4317
npm run fetch      # pull + score from 16 sources
npm test           # score, source, and API tests
```

`resume/main.tex` is a generic template. Job Desk prefers `resume/main.local.tex` when it exists, so your real resume never has to be committed.

The first run seeds from `data/jobs.json` if it exists, then switches to `data/jobdesk.db`.

## The loop

1. **Fetch** in the morning (button or `npm run fetch`).
2. Open **Today**. The **Shortlist** is the tight top 5 (configurable); **All fetched** shows everything, and **Internships** shows intern roles.
3. Open **Georgia** for the local feed (jobs.ge, hr.ge, MyJobs.ge via MyCV). The strip at the top links to the boards and a LinkedIn Georgia search.
4. Hit **Start applying**. Focus mode gives you one job, the description, a timer, and two choices: file it or skip.
5. **Open posting** opens the original listing in a new tab. Apply there, then mark **File**.
6. Open the case file and **Tailor resume** when a job deserves it. Download the one-page PDF or the `.tex`.
7. Follow-ups appear automatically two days after filing, then every three days.
8. Check **Insights** once a week: applications, reply rate, streak, sources, score distribution.
9. Open **Sources** when you want to audit coverage: per-source counts, latency, failures, and manual board links.

## Keyboard

| Key | Action |
|---|---|
| `j` / `k` | Move down / up the ledger |
| `enter` | Open the selected posting |
| `o` | Open the selected posting |
| `f` | Start a focus run |
| `a` | Mark the selected job filed |
| `s` | Skip the selected job |
| `/` | Search |
| `⌘K` / `Ctrl+K` | Command palette |
| `1`–`5` | Today / Pipeline / Add / Insights / Settings |
| `6` | Georgia desk |
| `7` | Sources / coverage |
| `esc` | Close focus, case file, or palette |
| `r` | Fetch |

In focus mode: `a` file, `s` skip, `j`/`k` move, `⌘↵` file, `esc` close.

## Architecture

```
src/config.mjs    .env loader + optional config.json (both local-only)
        │
src/sources.mjs   16 adapters → one normalized job shape (4 Georgian)
        │
src/score.mjs     hard filters → 0–100 score + breakdown + reasons + blockers
        │
src/store.mjs     SQLite (node:sqlite): jobs, settings, events, tailored resumes
        │
server.mjs        HTTP API + static files on 127.0.0.1:4317
        │
public/           vanilla SPA: Today, Georgia, Pipeline, Add, Insights, Sources, Settings
        │
src/resume.mjs    opencode run → tailored .tex → Tectonic → one-page PDF
```

- **Hard filters:** engineering title, location eligibility, **max required years (default 3)**, seniority, salary floor, skill overlap. GEL salaries are converted with `gelToUsd` before the USD floor.
- **Score:** role 22 · skills 28 · experience 15 · domain 5 · location 15 · money 8 · freshness 7. iGaming gets a domain bonus; stack mismatches are penalized and blocked from the shortlist.
- **State:** jobs, statuses, notes, tailored resumes, events, settings. `data/` is gitignored.
- **Resume:** `opencode run --model opencode-go/deepseek-v4.1-flash --format json --archived`, then Tectonic. Change the model in Settings or `.env`.
- **Resume base:** `../resume/main.local.tex` if present, else `../resume/main.tex`; tailored files live in `data/tailored/`.

### API

| Route | What it does |
|---|---|
| `GET /api/bootstrap` | settings, stats, jobs, analytics, follow-ups |
| `GET /api/jobs?status=&q=&source=&region=` | filtered list (`region=georgia` for local) |
| `PATCH /api/jobs/:id` | status, notes, follow-up |
| `POST /api/jobs/:id/tailor` | tailor + compile the resume (OpenCode Go + Tectonic) |
| `GET /api/jobs/:id/resume.tex` | tailored LaTeX |
| `GET /api/jobs/:id/resume.pdf` | tailored one-page PDF |
| `POST /api/fetch` | fetch + score + reconcile |
| `POST /api/manual` | add a pasted job |
| `GET /api/analytics` | chart data |
| `GET /api/export?format=json\|csv` | export |
| `POST /api/reset` | clear jobs + events (`{"confirm":"reset"}`) |

## Tests

```bash
npm test
```

43 tests: scoring hard filters (including 4+ years, GEL salaries, Georgian titles, shortlist), word-boundary skill matching, Java vs JavaScript, company-age vs required years, preferred vs required years, Data Analyst ranking, European/LATAM location restrictions, Go stack mismatch, Georgian administrator filter, source parsers for jobs.ge / hr.ge / MyCV / MyJobs / HN, salary parsing, iGaming bonus, manual bypass, rank order, plus an API integration test that boots the server on a temp DB and exercises bootstrap, manual add, file, follow-up, **resume tailor + PDF**, region filter, export, settings, and reset.

## Secrets and privacy

- **Never committed:** `.env`, `job-bot/config.json`, `job-bot/data/`, `resume/main.local.tex`, `resume/main.pdf`, and tailored resumes.
- **No keys in the repo.** The default path uses the local OpenCode CLI. Optional OpenAI/Gemini fallbacks read `OPENAI_API_KEY` / `GEMINI_API_KEY` from `.env` only.
- **Local by default.** The server binds to `127.0.0.1`, uses a local SQLite file, and has no telemetry.
- **Private by default.** Personal notes under `job-hunt/` and `archive/` are gitignored and stay local. Keep the GitHub repository private unless you intentionally publish a cleaned copy.
- **Scrub check:** `git grep -n -E '(sk-|ghp_|github_pat_|AKIA|AIza|xox[baprs]-|BEGIN .*PRIVATE KEY)'` should return nothing.

If you change a setting, prefer `.env` or the Settings page. `config.json` is optional and local-only.

## Guardrails

- **No auto-submit.** It opens the posting in a new tab; you apply there. Upwork/LinkedIn automation gets accounts banned.
- **No scraping behind logins.** Public APIs, RSS, and public job-board HTML only. LinkedIn is a saved-search link, not scraped.
- **Local only.** Bind to `127.0.0.1`; everything stays on this machine.
- **Links back** to the original posting. RemoteOK’s API terms require attribution; the queue links to the source.

## Roadmap

- More local boards and curated niche feeds.
- Follow-up reminders with copyable nudge text.
- Salary normalization for more currencies.
- Optional weekly digest.
- A tiny “interview prep” note per job.

---

Built for one person. If it proves useful, the bot can be opened up; the data never should be.
