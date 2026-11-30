# million-dollar-ida

A private workspace for the job hunt. The product is **Job Desk**: a local, curated job board that pulls remote engineering jobs and a separate Georgian feed, scores them against your profile, and tailors your LaTeX resume per job.

## Layout

- `job-bot/` — Job Desk: server, SQLite store, web app, CLI, tests (see its README)
- `job-hunt/` — playbook, platform profiles, templates, tracker
- `resume/main.tex` — LaTeX source; `main.pdf` compiled
- `archive/` — earlier strategy drafts, kept for reference

## Quick start

```bash
cd job-bot
npm run dev
```

Then open <http://127.0.0.1:4317>.

```bash
npm run fetch      # pull + score from 16 sources (incl. Georgian boards)
npm test           # 30 tests
```

Everything stays local. Job data lives in `job-bot/data/jobdesk.db` and is gitignored.
