# million-dollar-ida

Personal workspace for the job hunt and the job-bot.

## Layout

- `job-hunt/` — playbook, links, profiles, proposals, tracker
- `resume/main.tex` — LaTeX source; `main.pdf` compiled
- `job-bot/` — local job discovery + proposal queue (see its README)
- `archive/` — earlier strategy drafts, kept for reference

## Quick start

```bash
cd job-bot
npm run fetch
npm run draft:ai
npm run today
```

`draft:ai` uses the local `opencode` CLI and your OpenCode Go subscription.
