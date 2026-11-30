# Job Desk

A private ledger for the job hunt. It pulls remote engineering jobs and a separate Georgian feed, scores them against your profile, drafts tailored proposals with your **OpenCode Go** subscription, and tailors your LaTeX resume to each job.

No cloud account. No auto-submit. No noise.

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

## What it does

- **Pulls** from **16 sources**: RemoteOK, Remotive, Jobicy, Himalayas, We Work Remotely, LaraJobs, Djinni, Arbeitnow, Working Nomads, EU Remote Jobs, NoDesk, Jobspresso, **plus a Georgian feed** from MyCV.ge, Jobs.ge, HR.ge, and MyJobs.ge.
- **Filters** to engineering roles that fit a **2-year profile**: remote/hybrid Tbilisi, **max 3 years required** (3 allowed but flagged), no US/India/UK-only, no senior/lead, no internships, salary floor.
- **Scores 0–100** across fit, eligibility, money, and freshness — with a visible breakdown and “why this fits” reasons.
- **Drafts** a 100–130 word proposal per job through the local `opencode` CLI, using the same OpenCode Go subscription as your session. Template fallback if OpenCode is unavailable.
- **Tailors your LaTeX resume** to each job with OpenCode Go, compiles it with Tectonic, and retries once if the PDF spills to two pages.
- **Queues** the day: a quota ruler, streak, reply rate, follow-ups due, and a focus mode that walks you through one job at a time.
- **Has a Georgia desk**: local jobs from jobs.ge, hr.ge, MyJobs.ge and MyCV.ge, GEL salaries converted to your USD floor, plus a LinkedIn Georgia saved-search link (not scraped).
- **Tracks** the pipeline: filed → interview → offer / closed / skipped, with follow-up dates.
- **Adds** any job manually by pasting a description from Upwork or LinkedIn.
- **Stays local**: SQLite at `data/jobdesk.db`, no accounts, no telemetry.

## Quick start

Requires **Node 22.5+** (for `node:sqlite`) and **Tectonic** (for resume compilation: `brew install tectonic`). No npm dependencies.

```bash
npm run dev        # http://127.0.0.1:4317
npm run fetch      # pull + score from 16 sources
npm run draft:ai   # draft with OpenCode Go (or use the Draft button in the UI)
npm run daily      # fetch, then draft the first five
```

The first run seeds from `data/jobs.json` if it exists, then switches to `data/jobdesk.db`.

## The loop

1. **Fetch** in the morning (button or `npm run fetch`).
2. Open **Today**. The queue is the top `quota` jobs (default 10), sorted by score. Hit **Desk** to see everything.
3. Open **Georgia** for the local feed (jobs.ge, hr.ge, MyJobs.ge via MyCV). The strip at the top links to the boards and a LinkedIn Georgia search.
4. Hit **Start applying**. Focus mode gives you one job, the proposal, a timer, and two choices: file it or skip.
5. **Copy & open** puts the proposal on your clipboard and opens the posting. Paste, submit, mark **File**.
6. Open the case file and **Tailor resume** when a job deserves it. Download the one-page PDF or the `.tex`.
7. Follow-ups appear automatically two days after filing, then every three days.
8. Check **Insights** once a week: applications, reply rate, streak, sources, score distribution.

## Keyboard

| Key | Action |
|---|---|
| `j` / `k` | Move down / up the ledger |
| `enter` | Focus the proposal editor |
| `f` | Start a focus run |
| `c` | Copy the selected proposal |
| `a` | Mark the selected job filed |
| `s` | Skip the selected job |
| `/` | Search |
| `⌘K` / `Ctrl+K` | Command palette |
| `1`–`5` | Today / Pipeline / Add / Insights / Settings |
| `6` | Georgia desk |
| `esc` | Close focus, case file, or palette |
| `r` | Fetch |

In focus mode: `c` copy, `a` file, `s` skip, `j`/`k` move, `esc` close.

## Architecture

```
src/sources.mjs   16 adapters → one normalized job shape (4 Georgian)
        │
src/score.mjs     hard filters → 0–100 score + breakdown + reasons
        │
src/store.mjs     SQLite (node:sqlite): jobs, settings, events, tailored resumes
        │
server.mjs        HTTP API + static files on 127.0.0.1:4317
        │
public/           vanilla SPA: Today, Georgia, Pipeline, Add, Insights, Settings
        │
src/draft.mjs     opencode run → proposal (template fallback)
src/resume.mjs    opencode run → tailored .tex → Tectonic → one-page PDF
```

- **Hard filters:** engineering title, location eligibility, **max required years (default 3)**, seniority, salary floor, skill overlap. GEL salaries are converted with `gelToUsd` before the USD floor.
- **Score:** fit 40 · eligibility 25 · money 20 · freshness 15. iGaming gets a domain bonus; stack mismatches are penalized but not excluded.
- **State:** jobs, statuses, proposals, notes, tailored resumes, events, settings. `data/` is gitignored.
- **Drafting:** `opencode run --model opencode-go/deepseek-v4.1-flash --format json --archived`. Change the model in Settings or `config.json`.
- **Resume:** the base is `../resume/main.tex`; tailored files live in `data/tailored/`.

### API

| Route | What it does |
|---|---|
| `GET /api/bootstrap` | settings, stats, jobs, analytics, follow-ups |
| `GET /api/jobs?status=&q=&source=&region=` | filtered list (`region=georgia` for local) |
| `PATCH /api/jobs/:id` | status, proposal, notes, follow-up |
| `POST /api/jobs/:id/draft` | draft one proposal |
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

28 tests: scoring hard filters (including 4+ years, GEL salaries, Georgian titles), source parsers for jobs.ge / hr.ge / MyCV / MyJobs, salary parsing, iGaming bonus, manual bypass, rank order, plus an API integration test that boots the server on a temp DB and exercises bootstrap, manual add, file, draft fallback, follow-up, **resume tailor + PDF**, region filter, export, settings, and reset.

## Guardrails

- **No auto-submit.** It opens the posting and copies the proposal; you click send. Upwork/LinkedIn automation gets accounts banned, and auto-proposals get ignored.
- **No scraping behind logins.** Public APIs, RSS, and public job-board HTML only. LinkedIn is a saved-search link, not scraped.
- **Local only.** Bind to `127.0.0.1`; everything stays on this machine.
- **Links back** to the original posting. RemoteOK’s API terms require attribution; the queue links to the source.

## Roadmap

- Follow-up email drafting (copy, not send).
- Hacker News “Who is hiring?” source.
- Salary normalization for more currencies.
- Optional weekly digest.
- A tiny “interview prep” note per job.

---

Built for one person: the candidate. If it proves useful, the bot can be opened up; the data never should be.
