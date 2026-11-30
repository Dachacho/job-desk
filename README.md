# Job Desk

A local-first, curated job board for remote engineering jobs and a dedicated Georgian feed. It pulls listings, scores them against your profile, tracks applications, and tailors a LaTeX resume per job.

No cloud account. No auto-apply. Your data stays on your machine.

## Layout

- `job-bot/` — Job Desk: server, SQLite store, web app, CLI, tests (see its README)
- `resume/main.tex` — generic LaTeX template; your real resume stays local and ignored
- `job-hunt/`, `archive/` — personal notes, kept local and gitignored

Only the app, generic templates, and docs are published. Your real resume, config, database, and notes never leave this machine.

## Current snapshot

Job Desk's scoring and scraping layers were rebuilt in December 2026:

```
906 raw fetched → 567 stored/scored → 610 jobs on the board
67 curated · 15 shortlist matches (4 global + 11 Georgia) · 21 internships
16/16 sources healthy
```

The scoring now uses weighted stack matching with word boundaries, requirement-only years, role families, real location parsing (including European/LATAM country-only roles and HN `REMOTE (Canada)` segments), and per-job “why not shortlisted” blockers. Scraping now paginates Himalayas, Jobicy, Arbeitnow, HR.ge's public search API, the full Jobs.ge page, and multi-query MyCV, with cross-source dedupe.

## Quick start

```bash
cd job-bot
cp ../.env.example ../.env
cp config.example.json config.json
cp ../resume/main.tex ../resume/main.local.tex
# edit ../.env and ../resume/main.local.tex
npm run dev
```

Then open <http://127.0.0.1:4317>.

```bash
npm run fetch      # pull + score from 16 sources (incl. Georgian boards)
npm test           # 43 tests
```

Everything stays local. Job data lives in `job-bot/data/jobdesk.db` and is gitignored.

## Secrets

- `.env`, `job-bot/config.json`, `job-bot/data/`, `resume/main.local.tex`, `resume/main.pdf`, and tailored resumes are **gitignored**.
- No API keys are committed. Optional `OPENAI_API_KEY` / `GEMINI_API_KEY` go in `.env` only; the default path uses the local OpenCode CLI.
- Personal notes stay local: `job-hunt/`, `archive/`, `.env`, `job-bot/config.json`, and `resume/main.local.tex` are gitignored.
- Scan before publishing: `git grep -n -E '(sk-|ghp_|github_pat_|AKIA|AIza|xox[baprs]-|BEGIN .*PRIVATE KEY)'`.
