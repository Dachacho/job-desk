const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

const S = {
  data: null,
  jobs: [],
  view: 'today',
  selected: null,
  q: '',
  filter: 'queue',
  sort: 'score',
  theme: localStorage.getItem('jd-theme') || 'light',
  focusIds: [],
  focusIndex: 0,
  focusTimer: null,
  focusStarted: 0,
  paletteOpen: false,
  paletteIndex: 0,
  paletteItems: [],
  loading: true,
  saving: new Map(),
  drafting: false,
};

const STATUS = {
  new: 'new', applied: 'applied', interview: 'interview',
  offer: 'offer', rejected: 'rejected', skipped: 'skipped',
};

const STATUS_LABEL = {
  new: 'new', applied: 'filed', interview: 'interview',
  offer: 'offer', rejected: 'closed', skipped: 'skipped',
};

function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const daysAgo = (d) => {
  const t = Date.parse(d);
  if (!t) return 999;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
};

const fmtDate = (d = new Date()) =>
  new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const fmtTime = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const statusLabel = (s) => STATUS_LABEL[s] || s;

function scoreClass(n) {
  if (n >= 70) return 'score-high';
  if (n >= 55) return 'score-good';
  return '';
}

function relativeAge(d) {
  const n = daysAgo(d);
  if (n === 0) return 'today';
  if (n === 1) return '1d ago';
  if (n > 900) return '—';
  return `${n}d ago`;
}

function selectedJob() {
  return S.jobs.find((j) => j.id === S.selected) || null;
}

function visibleJobs() {
  let list = [...S.jobs];
  if (S.view === 'georgia') list = list.filter((j) => j.region === 'georgia');
  else list = list.filter((j) => j.region !== 'georgia');
  let queue = false;
  if (S.filter === 'queue') { list = list.filter((j) => j.status === 'new'); queue = true; }
  else if (S.filter === 'new') list = list.filter((j) => j.status === 'new');
  else if (S.filter === 'part') list = list.filter((j) => j.is_part || j.is_contract);
  else if (S.filter === 'fresh') list = list.filter((j) => daysAgo(j.date) <= 7);
  else if (S.filter === 'followups') list = (S.data?.followUps || []).slice();
  else if (S.filter === 'applied') list = list.filter((j) => ['applied', 'interview', 'offer'].includes(j.status));
  else if (S.filter === 'interview') list = list.filter((j) => j.status === 'interview');

  if (S.q) {
    const q = S.q.toLowerCase();
    list = list.filter((j) =>
      `${j.title} ${j.company} ${j.location} ${j.source} ${(j.skills || []).join(' ')}`.toLowerCase().includes(q));
  }
  if (S.sort === 'date') list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  else if (S.sort === 'company') list.sort((a, b) => String(a.company).localeCompare(String(b.company)));
  else list.sort((a, b) => b.score - a.score || daysAgo(a.date) - daysAgo(b.date));
  if (queue && !S.q) list = list.slice(0, S.data.settings.quota || 10);
  return list;
}

function quotaRuler(done, total) {
  const n = Math.max(total || 10, 1);
  const ticks = Array.from({ length: n }, (_, i) =>
    `<i class="${i < done ? 'on' : ''} ${i === Math.min(done, n - 1) ? 'today' : ''}"></i>`).join('');
  return `<div class="ruler">${ticks}</div>`;
}

function statsLine(stats) {
  return `
  <div class="statsline">
    <div class="stat"><b>${stats.todayApplied}</b><span>filed today</span></div>
    <div class="stat"><b>${stats.streak}</b><span>day streak</span></div>
    <div class="stat"><b>${stats.replyRate}%</b><span>reply rate</span></div>
    <div class="stat"><b>${stats.avgScore}</b><span>avg score</span></div>
    <div class="stat"><b>${stats.followUpsDue}</b><span>follow-ups due</span></div>
  </div>`;
}

function row(job) {
  const reasons = (job.reasons || []).slice(0, 4).map((r, i) =>
    `<span class="reason ${i === 0 ? 'hot' : ''}">${esc(r)}</span>`).join('');
  const pay = job.salary ? esc(job.salary) : (job.salaryInfo?.maxMonthly ? `~$${Math.round(job.salaryInfo.maxMonthly / 100) / 10}k/mo` : '');
  return `
  <div class="row ${scoreClass(job.score)} ${S.selected === job.id ? 'sel' : ''}" data-job="${esc(job.id)}" role="button" tabindex="0">
    <div class="stamp" title="Fit score">${job.score}</div>
    <div class="row-main">
      <div class="row-title">${job.region === 'georgia' ? '<span class="geo-tag">GE</span>' : ''}${esc(job.title)}</div>
      <div class="row-company"><b>${esc(job.company || 'Undisclosed')}</b><span class="sep">/</span><span>${esc(job.source)}</span><span class="sep">/</span><span>${esc(job.location || 'Remote')}</span>${job.proposal ? '<span class="sep">/</span><span title="Draft ready">draft ready</span>' : ''}</div>
      <div class="row-reasons">${reasons}</div>
    </div>
    <div class="row-side">
      <div class="row-pay">${pay}</div>
      <div class="row-age">${job.is_part ? 'part-time / ' : ''}${relativeAge(job.date)}</div>
    </div>
    <div class="status-cell"><span class="status ${job.status} ${S.justFiled === job.id ? 'stamp-in' : ''}">${statusLabel(job.status)}</span></div>
  </div>`;
}

/* ---------------- views ---------------- */

function viewToday() {
  const stats = S.data.stats;
  const isGeorgia = S.view === 'georgia';
  const list = visibleJobs();
  const quota = S.data.settings.quota || 10;
  const regionJobs = S.jobs.filter((j) => j.region === (isGeorgia ? 'georgia' : 'global'));
  const totalNew = regionJobs.filter((j) => j.status === 'new').length;
  const title = isGeorgia ? 'Georgia desk' : "Today's desk";
  const sub = S.filter === 'queue'
    ? (list.length ? `${list.length} in ${isGeorgia ? 'the local queue' : "today's queue"} / ${totalNew} new` : 'Queue clear.')
    : `${list.length} shown / ${totalNew} new`;
  return `
  <header class="masthead">
    <div class="masthead-top">
      <div>
        <div class="date">${fmtDate()}</div>
        <div class="title-row"><h1>${title}</h1><span class="sub">${sub}</span></div>
      </div>
      <div class="masthead-actions">
        <button class="btn primary" data-action="focus" ${list.length ? '' : 'disabled'}>Start applying</button>
        <button class="btn ghost" data-action="surprise" ${list.length ? '' : 'disabled'}>Surprise me</button>
      </div>
    </div>
    <div class="quota">
      ${quotaRuler(stats.todayApplied, quota)}
      <div class="quota-label"><b>${stats.todayApplied}</b> / ${quota} filed</div>
    </div>
    ${statsLine(stats)}
  </header>
  ${isGeorgia ? georgiaStrip() : ''}
  ${toolbar(list.length)}
  <div class="ledger" id="ledger">${list.map(row).join('') || emptyLedger()}</div>
  ${list.length ? `<div class="keyhints"><span><kbd>j</kbd><kbd>k</kbd> move</span><span><kbd>enter</kbd> open</span><span><kbd>f</kbd> focus</span><span><kbd>c</kbd> copy</span><span><kbd>a</kbd> file</span><span><kbd>⌘K</kbd> commands</span></div>` : ''}`;
}

function georgiaStrip() {
  return `<div class="source-strip">
    <span class="source-label">Local sources</span>
    <a href="https://jobs.ge/en" target="_blank" rel="noopener">jobs.ge ↗</a>
    <a href="https://hr.ge/en/search-posting" target="_blank" rel="noopener">hr.ge ↗</a>
    <a href="https://myjobs.ge" target="_blank" rel="noopener">myjobs.ge ↗</a>
    <a href="https://mycv.ge/en/jobs" target="_blank" rel="noopener">mycv.ge ↗</a>
    <a class="linkedin" href="https://www.linkedin.com/jobs/search/?keywords=software%20engineer&location=Georgia&f_TPR=r604800&f_E=2%2C3" target="_blank" rel="noopener">LinkedIn Georgia search ↗</a>
  </div>`;
}

function toolbar(count) {
  const chips = [
    ['queue', 'Queue'], ['fresh', 'Fresh'], ['part', 'Part-time'],
    ...(S.data.stats.followUpsDue ? [['followups', `Follow-ups ${S.data.stats.followUpsDue}`]] : []),
    ['all', 'Desk'],
  ];
  return `
  <div class="toolbar">
    <input class="search" id="search" type="search" placeholder="Search the desk…" value="${esc(S.q)}" aria-label="Search jobs">
    ${chips.map(([k, label]) => `<button class="chip ${S.filter === k ? 'on' : ''}" data-filter="${k}">${label}</button>`).join('')}
    <select class="chip" id="sort" aria-label="Sort">
      <option value="score" ${S.sort === 'score' ? 'selected' : ''}>Score</option>
      <option value="date" ${S.sort === 'date' ? 'selected' : ''}>Newest</option>
      <option value="company" ${S.sort === 'company' ? 'selected' : ''}>Company</option>
    </select>
    <button class="btn ghost sm" data-action="fetch">Fetch</button>
    <button class="btn sm" data-action="draft-missing" ${S.drafting ? 'disabled' : ''} title="Draft up to 5 proposals">${S.drafting ? 'Drafting…' : 'Draft 5'}</button>
    <span class="hint" style="margin-left:auto;font-family:var(--mono);font-size:10px">${count} shown</span>
  </div>`;
}

function emptyLedger() {
  if (S.view === 'georgia') {
    return `<div class="empty">
      <h3>No local matches yet.</h3>
      <p>Fetch again, or open the local boards directly. LinkedIn is a search link, not scraped — filter it for entry/associate.</p>
      <button class="btn primary" data-action="fetch">Fetch jobs</button>
      <a class="btn ghost" href="https://jobs.ge/en" target="_blank" rel="noopener">jobs.ge</a>
      <a class="btn ghost" href="https://hr.ge/en/search-posting" target="_blank" rel="noopener">hr.ge</a>
      <a class="btn ghost" href="https://www.linkedin.com/jobs/search/?keywords=software%20engineer&location=Georgia&f_TPR=r604800&f_E=2%2C3" target="_blank" rel="noopener">LinkedIn</a>
    </div>`;
  }
  return `<div class="empty">
    <h3>The queue is clear.</h3>
    <p>Fetch a new batch, or paste a job you found on Upwork or LinkedIn. Nothing gets submitted until you say so.</p>
    <button class="btn primary" data-action="fetch">Fetch jobs</button>
    <a class="btn ghost" href="#/add">Add a job</a>
    <button class="btn ghost" data-filter="all">Show the full desk</button>
  </div>`;
}

function viewPipeline() {
  const cols = [
    ['applied', 'Filed'], ['interview', 'Interview'], ['offer', 'Offer'], ['rejected', 'Closed'], ['skipped', 'Skipped'],
  ];
  const total = cols.reduce((n, [s]) => n + S.jobs.filter((j) => j.status === s).length, 0);
  const header = `
  <header class="masthead">
    <div class="date">${fmtDate()}</div>
    <div class="title-row"><h1>Pipeline</h1><span class="sub">Everything you have touched.</span></div>
    ${statsLine(S.data.stats)}
  </header>`;
  if (!total) return `${header}
    <div class="empty">
      <h3>Nothing filed yet.</h3>
      <p>When you file an application it lands here, with its follow-up date and outcome. Start with the desk.</p>
      <a class="btn primary" href="#/today">Go to Today</a>
    </div>`;
  return `${header}
  <div class="pipeline">
    ${cols.map(([status, label]) => {
      const items = S.jobs.filter((j) => j.status === status);
      return `<div class="col">
        <div class="col-head"><span>${label}</span><b>${items.length}</b></div>
        ${items.map((j) => `<div class="mini" data-job="${esc(j.id)}">
          <div class="stamp">${j.score}</div>
          <h4>${esc(j.title)}</h4>
          <p>${esc(j.company || '—')}<br>${relativeAge(j.applied_at || j.date)}</p>
        </div>`).join('') || '<p class="hint" style="padding:10px 0">Empty.</p>'}
      </div>`;
    }).join('')}
  </div>`;
}

function viewAdd() {
  return `
  <header class="masthead">
    <div class="date">${fmtDate()}</div>
    <div class="title-row"><h1>Add a job</h1><span class="sub">Paste anything. It gets scored and drafted.</span></div>
  </header>
  <div class="panel">
    <p class="lede">Found something on Upwork, LinkedIn, or a company page? Paste the description. The desk will score it against your profile and write a proposal.</p>    <form id="add-form" class="form-grid">
      <div class="field"><label for="add-title">Role title</label><input id="add-title" name="title" placeholder="Backend Engineer"></div>
      <div class="field"><label for="add-company">Company</label><input id="add-company" name="company" placeholder="Acme"></div>
      <div class="field"><label for="add-url">Job URL</label><input id="add-url" name="url" placeholder="https://…"></div>
      <div class="field"><label for="add-salary">Salary (optional)</label><input id="add-salary" name="salary" placeholder="$3,500/mo"></div>
      <div class="field"><label for="add-location">Location</label><input id="add-location" name="location" value="Remote" placeholder="Remote / EU"></div>
      <div class="field"><label for="add-type">Type</label><input id="add-type" name="job_type" placeholder="Part-time / contract"></div>
      <div class="field"><label for="add-region">Feed</label><select id="add-region" name="region"><option value="global">Global / remote</option><option value="georgia">Georgia</option></select></div>
      <div class="field full"><label for="add-desc">Job description</label><textarea id="add-desc" name="description" placeholder="Paste the full job description here…"></textarea></div>
      <div class="field full" style="flex-direction:row;align-items:center;gap:10px">
        <button class="btn primary" type="submit" id="add-submit">Score & draft</button>
        <span class="hint">Drafting uses OpenCode Go and can take ~10 seconds.</span>
      </div>
    </form>
  </div>`;
}

function viewInsights() {
  const a = S.data.analytics;
  const max = Math.max(1, ...a.days.map((d) => d.applied));
  const stats = S.data.stats;
  const hasApplied = a.days.some((d) => d.applied > 0);
  const totalApplied = stats.applied + stats.interview + stats.offer + stats.rejected;
  return `
  <header class="masthead">
    <div class="date">${fmtDate()}</div>
    <div class="title-row"><h1>Insights</h1><span class="sub">The hunt, measured.</span></div>
  </header>
  <div class="bigline">
    <div><b>${totalApplied}</b><span>applications</span></div>
    <div><b>${stats.replyRate}%</b><span>reply rate</span></div>
    <div><b>${stats.streak}</b><span>day streak</span></div>
    <div><b>${stats.avgScore}</b><span>avg fit</span></div>
  </div>
  <div class="grid2">
    <div class="card-flat">
      <h3>Last 14 days</h3>
      ${hasApplied ? `<div class="chart">${a.days.map((d) => `<i style="height:${Math.max(4, Math.round((d.applied / max) * 100))}%" title="${d.day}: ${d.applied}"></i>`).join('')}</div>
      <div class="chart-labels"><span>${a.days[0]?.day.slice(5)}</span><span>today</span></div>` : `<div class="empty-chart"><span>No applications yet.</span><a href="#/today">File one from Today</a></div>`}
    </div>
    <div class="card-flat">
      <h3>Where the jobs come from</h3>
      ${a.sources.map((s) => `<div class="kv"><span>${esc(s.source)}</span><b>${s.n}</b></div>`).join('')}
    </div>
    <div class="card-flat">
      <h3>Score distribution</h3>
      ${a.buckets.map((b) => `<div class="kv"><span>${esc(b.bucket)}</span><b>${b.n}</b></div>`).join('')}
    </div>
    <div class="card-flat">
      <h3>Follow-ups due</h3>
      ${(S.data.followUps || []).map((j) => `<div class="mini" data-job="${esc(j.id)}"><h4>${esc(j.title)}</h4><p>${esc(j.company)} · filed ${relativeAge(j.applied_at)}</p></div>`).join('') || '<p class="hint">Nothing due. Good.</p>'}
    </div>
  </div>`;
}

function viewSettings() {
  const st = S.data.settings;
  const sources = S.data.sources;
  return `
  <header class="masthead">
    <div class="date">${fmtDate()}</div>
    <div class="title-row"><h1>Settings</h1><span class="sub">Your profile, your rules.</span></div>
  </header>
  <div class="panel">
    <form id="settings-form" class="form-grid">
      <div class="field full" style="flex-direction:row;gap:8px;flex-wrap:wrap">
        <button class="btn primary" type="submit">Save settings</button>
        <a class="btn ghost" href="/api/export?format=json">Export JSON</a>
        <a class="btn ghost" href="/api/export?format=csv">Export CSV</a>
        <button class="btn danger" type="button" data-action="reset">Reset jobs</button>
      </div>
      <div class="field full"><label for="s-profile">Profile used in proposals</label><textarea id="s-profile" name="profile">${esc(st.profile)}</textarea></div>
      <div class="field"><label for="s-rate">Rate</label><input id="s-rate" name="rate" value="${esc(st.rate)}"></div>
      <div class="field"><label for="s-hours">Hours</label><input id="s-hours" name="hours" value="${esc(st.hours)}"></div>
      <div class="field"><label for="s-exp">Your experience (years)</label><input id="s-exp" name="experienceYears" type="number" min="0" max="20" value="${st.experienceYears ?? 2}"></div>
      <div class="field"><label for="s-maxexp">Max required years</label><input id="s-maxexp" name="maxRequiredYears" type="number" min="0" max="20" value="${st.maxRequiredYears ?? 3}"></div>
      <div class="field"><label for="s-tz">Timezone</label><input id="s-tz" name="timezone" value="${esc(st.timezone)}"></div>
      <div class="field"><label for="s-model">OpenCode model</label><input id="s-model" name="opencodeModel" value="${esc(st.opencodeModel)}"></div>
      <div class="field"><label for="s-min">Salary floor (USD/month)</label><input id="s-min" name="minSalary" type="number" min="0" value="${st.minSalary}"></div>
      <div class="field"><label for="s-quota">Daily quota</label><input id="s-quota" name="quota" type="number" min="1" max="30" value="${st.quota}"></div>
      <div class="field full">
        <label>Sources</label>
        ${sources.map((s) => `<div class="toggle-row"><label for="src-${s.key}">${esc(s.name)}</label><button type="button" class="toggle ${st.sources?.[s.key] !== false ? 'on' : ''}" data-source="${s.key}" id="src-${s.key}" aria-label="${esc(s.name)}"></button></div>`).join('')}
      </div>
    </form>
    <p class="hint" style="margin-top:14px">Everything stays on this machine. Job data lives in <code>data/jobdesk.db</code>; secrets are never stored here.</p>
  </div>`;
}

/* ---------------- case file ---------------- */

function renderCase() {
  const el = $('#case');
  const job = selectedJob();
  if (!job) {
    el.classList.remove('open');
    el.innerHTML = `<div class="case-empty">
      <div class="case-tab">Case file</div>
      <p>Pick a job from the ledger.</p>
      <p>Press <kbd>j</kbd> / <kbd>k</kbd> to move, <kbd>enter</kbd> to open, <kbd>f</kbd> to start a focus run.</p>
      <p style="margin-top:22px"><a class="btn ghost sm" href="#/add">Add a job manually</a></p>
    </div>`;
    return;
  }
  el.classList.add('open');
  if (S.caseId !== job.id) {
    el.scrollTop = 0;
    S.caseId = job.id;
  }
  const b = job.breakdown || {};
  const bars = [...(b.fit || []), ...(b.eligibility || []), ...(b.money || []), ...(b.speed || [])];
  const barRows = bars.map((x) => `<div class="bar-row"><span>${esc(x.label)}</span><div class="bar"><i style="width:${Math.round((x.points / x.max) * 100)}%"></i></div><b>${x.points}</b></div>`).join('');
  const warnings = (job.warnings || []).filter((w) => w !== 'No salary listed').map((w) => `<span class="warn">${esc(w)}</span>`).join('');
  const due = job.follow_up_at && new Date(job.follow_up_at) <= new Date();

  el.innerHTML = `
    <div class="case-tab">Case file</div>
    <span class="status ${job.status}">${statusLabel(job.status)}</span>
    <button class="icon-btn" data-case="close" style="float:right" aria-label="Close">✕</button>
    <h2>${esc(job.title)}</h2>
    <div class="company">${esc(job.company || 'Undisclosed')} / ${esc(job.source)}</div>
    <div class="case-meta">
      <span>${esc(job.location || 'Remote')}</span>
      <span>${job.salary ? esc(job.salary) : 'salary not listed'}</span>
      <span>${relativeAge(job.date)}</span>
      ${job.url ? `<a href="${esc(job.url)}" target="_blank" rel="noopener">Open posting ↗</a>` : ''}
    </div>
    ${due ? `<div class="followup">Follow-up due. Send a short nudge and mark it.</div>` : ''}
    <div class="score-block">
      <div class="score-big">${job.score}</div>
      <div class="score-caption">Fit score<br>${job.fit} fit · ${job.eligibility} eligibility<br>${job.money} money · ${job.speed} speed</div>
    </div>
    <div class="bars">${barRows}</div>
    <div class="warn-list">${warnings}</div>
    <div class="section-label">The role</div>
    <div class="case-desc">${esc(job.description || 'No description.')}</div>
    <div class="section-label">Proposal</div>
    <textarea class="proposal" id="case-proposal" placeholder="No draft yet. Press Re-draft.">${esc(job.proposal || '')}</textarea>
    <div class="draft-by">${job.drafted_by ? `Drafted by ${esc(job.drafted_by)}` : job.proposal ? 'Saved draft' : 'No draft yet'}</div>
    <div class="case-actions">
      <button class="btn primary" data-case="copy-open">Copy & open</button>
      <button class="btn" data-case="draft">${job.proposal ? 'Re-draft' : 'Draft'}</button>
      <button class="btn" data-case="applied">File</button>
      <button class="btn ghost" data-case="interview">Interview</button>
      <button class="btn ghost" data-case="skip">Skip</button>
      ${job.status === 'applied' ? '<button class="btn ghost" data-case="followup">Follow-up sent</button>' : ''}
    </div>
    <div class="status-row">
      <span class="section-label" style="margin:0">Move to</span>
      <select id="case-status" aria-label="Change status">
        ${['new', 'applied', 'interview', 'offer', 'rejected', 'skipped'].map((s) => `<option value="${s}" ${job.status === s ? 'selected' : ''}>${statusLabel(s)}</option>`).join('')}
      </select>
    </div>
    <div class="section-label">Resume</div>
    <div class="resume-box">
      ${job.tailored_tex
        ? `<div class="resume-links"><a class="btn ghost sm" href="/api/jobs/${encodeURIComponent(job.id)}/resume.pdf" target="_blank" rel="noopener">Tailored PDF ↗</a><a class="btn ghost sm" href="/api/jobs/${encodeURIComponent(job.id)}/resume.tex" target="_blank" rel="noopener">.tex</a></div>`
        : '<span class="hint">No tailored version yet.</span>'}
      <button class="btn sm" data-case="tailor">${job.tailored_tex ? 'Re-tailor resume' : 'Tailor resume'}</button>
      <span class="draft-by">${job.tailored_by ? `by ${esc(job.tailored_by)}` : ''}</span>
    </div>
    <div class="section-label">Notes</div>
    <textarea class="notes" id="case-notes" placeholder="Anything worth remembering…">${esc(job.notes || '')}</textarea>
  `;

  $('#case-proposal')?.addEventListener('input', (e) => scheduleSave(job.id, { proposal: e.target.value }));
  $('#case-notes')?.addEventListener('input', (e) => scheduleSave(job.id, { notes: e.target.value }));
  $('#case-status')?.addEventListener('change', (e) => setStatus(job.id, e.target.value));
}

function scheduleSave(id, patch) {
  const job = S.jobs.find((j) => j.id === id);
  if (job) Object.assign(job, patch);
  const key = `${id}:${Object.keys(patch).sort().join(',')}`;
  clearTimeout(S.saving.get(key));
  S.saving.set(key, setTimeout(async () => {
    try {
      await api(`/api/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
    } catch (e) { toast(e.message); }
  }, 600));
}

/* ---------------- focus mode ---------------- */

function startFocus() {
  const list = visibleJobs().filter((j) => j.status === 'new');
  if (!list.length) return toast('Nothing new to work through.');
  S.focusIds = list.slice(0, S.data.settings.quota || 10).map((j) => j.id);
  S.focusIndex = 0;
  S.focusStarted = Date.now();
  $('#focus').classList.add('open');
  $('#focus').setAttribute('aria-hidden', 'false');
  clearInterval(S.focusTimer);
  S.focusTimer = setInterval(() => {
    const el = $('#focus-timer');
    if (el) el.textContent = fmtTime(Date.now() - S.focusStarted);
  }, 1000);
  renderFocus();
}

function closeFocus() {
  $('#focus').classList.remove('open');
  $('#focus').setAttribute('aria-hidden', 'true');
  clearInterval(S.focusTimer);
  S.focusTimer = null;
  render();
}

function focusJob() {
  return S.jobs.find((j) => j.id === S.focusIds[S.focusIndex]);
}

function renderFocus() {
  const job = focusJob();
  if (!job) return closeFocus();
  const total = S.focusIds.length;
  const n = S.focusIndex + 1;
  $('#focus').innerHTML = `
  <div class="focus-inner">
    <div class="focus-top">
      <div class="focus-progress">Run · ${n} / ${total} · ${S.data.settings.quota - S.data.stats.todayApplied > 0 ? `${S.data.settings.quota - S.data.stats.todayApplied} to quota` : 'quota hit'}</div>
      <div class="focus-timer" id="focus-timer">${fmtTime(Date.now() - S.focusStarted)}</div>
      <button class="icon-btn" data-focus="close" aria-label="Close focus">✕</button>
    </div>
    <div class="focus-job">
      <div class="focus-score"><b>${job.score}</b><div class="score-caption">fit</div></div>
      <h1>${esc(job.title)}</h1>
      <div class="company">${esc(job.company || 'Undisclosed')} / ${esc(job.location || 'Remote')} ${job.salary ? `/ ${esc(job.salary)}` : ''} ${job.url ? `<a href="${esc(job.url)}" target="_blank" rel="noopener" style="border-bottom:1px solid var(--rule)">open posting ↗</a>` : ''}</div>
    </div>
    <textarea class="proposal focus-proposal" id="focus-proposal" spellcheck="false">${esc(job.proposal || '')}</textarea>
    <div class="focus-actions">
      <button class="btn primary" data-focus="copy-open">Copy & open</button>
      <button class="btn" data-focus="draft">${job.proposal ? 'Re-draft' : 'Draft'}</button>
      ${job.tailored_tex ? `<a class="btn ghost" href="/api/jobs/${encodeURIComponent(job.id)}/resume.pdf" target="_blank" rel="noopener">Resume PDF</a>` : ''}
      <button class="btn" data-focus="applied">File it</button>
      <button class="btn ghost" data-focus="skip">Skip</button>
      <button class="btn ghost" data-focus="next">Next →</button>
    </div>
    <div class="focus-hints">
      <span><kbd>C</kbd> copy</span><span><kbd>A</kbd> file</span><span><kbd>⌘↵</kbd> file</span><span><kbd>S</kbd> skip</span><span><kbd>J</kbd>/<kbd>K</kbd> move</span><span><kbd>esc</kbd> close</span>
    </div>
  </div>`;
  $('#focus-proposal')?.addEventListener('input', (e) => scheduleSave(job.id, { proposal: e.target.value }));
}

async function advanceFocus(action) {
  const job = focusJob();
  if (!job) return;
  if (action === 'applied') {
    await setStatus(job.id, 'applied', true);
    toast('Filed. Next.');
  }
  if (action === 'skip') {
    await setStatus(job.id, 'skipped', true);
  }
  S.focusIndex++;
  if (S.focusIndex >= S.focusIds.length) {
    closeFocus();
    toast('Run complete.');
    return;
  }
  renderFocus();
}

/* ---------------- actions ---------------- */

async function setStatus(id, status, silent = false) {
  try {
    const before = S.jobs.find((j) => j.id === id)?.status;
    const { job, stats } = await api(`/api/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    const idx = S.jobs.findIndex((j) => j.id === id);
    if (idx >= 0) S.jobs[idx] = job;
    S.data.stats = stats;
    try { S.data.analytics = await api('/api/analytics'); } catch {}
    const quota = S.data.settings.quota || 10;
    if (status === 'applied' && before !== 'applied') {
      S.justFiled = id;
      setTimeout(() => { S.justFiled = null; }, 1200);
    }
    if (status === 'applied' && before !== 'applied' && stats.todayApplied >= quota) {
      toast(`Quota hit — ${stats.todayApplied} filed today. Go outside.`, 4200);
    } else if (!silent) {
      toast(`${statusLabel(status)}.`);
    }
    render();
    if (S.paletteOpen) renderPalette();
    return job;
  } catch (e) { toast(e.message); }
}

async function patchJob(id, patch) {
  try {
    const { job, stats } = await api(`/api/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
    const idx = S.jobs.findIndex((j) => j.id === id);
    if (idx >= 0) S.jobs[idx] = job;
    if (stats) S.data.stats = stats;
    return job;
  } catch (e) { toast(e.message); }
}

async function draftOne(id) {
  const btn = $(`[data-job="${CSS.escape(id)}"]`);
  try {
    const { job } = await api(`/api/jobs/${encodeURIComponent(id)}/draft`, { method: 'POST' });
    const idx = S.jobs.findIndex((j) => j.id === id);
    if (idx >= 0) S.jobs[idx] = job;
    render();
    return job;
  } catch (e) { toast(e.message); throw e; }
}

async function draftMissing() {
  if (S.drafting) return;
  const ids = visibleJobs().filter((j) => j.status === 'new' && !j.proposal).slice(0, 5).map((j) => j.id);
  if (!ids.length) return toast('Everything visible already has a draft.');
  S.drafting = true;
  render();
  let done = 0;
  for (const id of ids) {
    toast(`Drafting ${done + 1} / ${ids.length}…`, 60000);
    try {
      const { job } = await api(`/api/jobs/${encodeURIComponent(id)}/draft`, { method: 'POST' });
      const idx = S.jobs.findIndex((j) => j.id === id);
      if (idx >= 0) S.jobs[idx] = job;
      done++;
    } catch (e) { toast(e.message); }
  }
  S.drafting = false;
  render();
  toast(`Drafted ${done} proposal${done === 1 ? '' : 's'}.`);
}

async function fetchJobs() {
  const btns = $$('[data-action="fetch"]');
  btns.forEach((b) => { b.disabled = true; b.textContent = 'Fetching…'; });
  toast('Fetching 12 sources…', 60000);
  try {
    const data = await api('/api/fetch', { method: 'POST' });
    await load();
    toast(`Fetched ${data.fetched}. ${data.eligible} passed the filter, ${data.added} new.`);
  } catch (e) { toast(e.message); }
  finally { btns.forEach((b) => { b.disabled = false; b.textContent = 'Fetch'; }); }
}

function copyProposal(job) {
  const text = job?.proposal || '';
  if (!text) return toast('No draft yet. Press Draft first.');
  navigator.clipboard.writeText(text).then(() => toast('Proposal copied.')).catch(() => toast('Could not copy.'));
}

function copyAndOpen(job) {
  if (!job) return;
  const text = job.proposal || '';
  if (text) navigator.clipboard.writeText(text).catch(() => {});
  if (job.url) window.open(job.url, '_blank', 'noopener');
  toast(text ? 'Copied. Opening the posting.' : 'No draft. Opening the posting.');
}

async function surprise() {
  const list = visibleJobs();
  if (!list.length) return;
  const pick = list[Math.floor(Math.random() * list.length)];
  S.selected = pick.id;
  render();
  toast(`Try ${pick.company || 'this one'}.`);
}

/* ---------------- palette ---------------- */

function paletteActions() {
  const job = selectedJob();
  const actions = [
    { label: 'Go to Today', hint: '1', run: () => go('today') },
    { label: 'Go to Georgia desk', hint: '6', run: () => go('georgia') },
    { label: 'Go to Pipeline', hint: '2', run: () => go('pipeline') },
    { label: 'Add a job', hint: '3', run: () => go('add') },
    { label: 'Go to Insights', hint: '4', run: () => go('insights') },
    { label: 'Go to Settings', hint: '5', run: () => go('settings') },
    { label: 'Fetch jobs from all sources', hint: 'R', run: fetchJobs },
    { label: 'Start a focus run', hint: 'F', run: startFocus },
    { label: 'Draft missing proposals', hint: '', run: draftMissing },
    { label: 'Toggle night desk', hint: 'T', run: toggleTheme },
    { label: 'Open resume PDF', hint: '', run: () => window.open('/api/resume', '_blank') },
    { label: 'Export JSON', hint: '', run: () => { location.href = '/api/export?format=json'; } },
  ];
  if (job) {
    actions.unshift(
      { label: `Copy proposal — ${job.title}`, hint: 'C', run: () => copyProposal(job) },
      { label: `Copy & open — ${job.title}`, hint: 'O', run: () => copyAndOpen(job) },
      { label: `Mark filed — ${job.title}`, hint: 'A', run: () => setStatus(job.id, 'applied') },
      { label: `Skip — ${job.title}`, hint: 'S', run: () => setStatus(job.id, 'skipped') },
    );
  }
  S.jobs.filter((j) => j.status === 'new').slice(0, 8).forEach((j) => {
    actions.push({ label: `Open: ${j.title} · ${j.company || j.source}`, hint: `${j.score}`, run: () => openJob(j.id) });
  });
  return actions;
}

function renderPalette() {
  const q = ($('#palette-input')?.value || '').toLowerCase();
  const all = paletteActions();
  S.paletteItems = q ? all.filter((a) => a.label.toLowerCase().includes(q)) : all;
  S.paletteIndex = Math.min(S.paletteIndex, Math.max(0, S.paletteItems.length - 1));
  $('#palette-list').innerHTML = S.paletteItems.map((a, i) =>
    `<div class="palette-item ${i === S.paletteIndex ? 'active' : ''}" data-palette="${i}">${esc(a.label)}<span>${esc(a.hint)}</span></div>`).join('')
    || '<div class="palette-item">No match.</div>';
}

function openPalette() {
  S.paletteOpen = true;
  S.paletteIndex = 0;
  $('#palette').classList.add('open');
  $('#palette').setAttribute('aria-hidden', 'false');
  $('#palette-input').value = '';
  renderPalette();
  setTimeout(() => $('#palette-input').focus(), 30);
}

function closePalette() {
  S.paletteOpen = false;
  $('#palette').classList.remove('open');
  $('#palette').setAttribute('aria-hidden', 'true');
}

function runPalette() {
  const a = S.paletteItems[S.paletteIndex];
  if (!a) return;
  closePalette();
  a.run();
}

/* ---------------- routing ---------------- */

function go(view) {
  location.hash = `#/${view}`;
}

function openJob(id) {
  S.selected = id;
  render();
  if (window.innerWidth < 1180) $('#case').classList.add('open');
}

function route() {
  const hash = location.hash.replace(/^#\/?/, '') || 'today';
  const [view, id] = hash.split('/');
  S.view = ['today', 'georgia', 'pipeline', 'add', 'insights', 'settings'].includes(view) ? view : 'today';
  if (view === 'job' && id) {
    S.selected = decodeURIComponent(id);
    S.view = 'today';
  } else if (window.innerWidth < 1180) {
    S.selected = null;
  }
  render();
}

/* ---------------- render ---------------- */

function render() {
  if (!S.data) return;
  const view = S.view;
  $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === view || (view === 'today' && a.dataset.nav === 'today')));
  const html = view === 'today' || view === 'georgia' ? viewToday()
    : view === 'pipeline' ? viewPipeline()
    : view === 'add' ? viewAdd()
    : view === 'insights' ? viewInsights()
    : viewSettings();
  $('#view').innerHTML = html;
  renderCase();
  bindView();
  $('#model-badge').textContent = (S.data.settings.opencodeModel || 'OpenCode Go').split('/').pop();
}

function bindView() {
  if (S.view === 'today') {
    $('#search')?.addEventListener('input', (e) => { S.q = e.target.value; render(); $('#search')?.focus(); });
    $('#sort')?.addEventListener('change', (e) => { S.sort = e.target.value; render(); });
  }
  if (S.view === 'add') {
    $('#add-form')?.addEventListener('submit', submitAdd);
  }
  if (S.view === 'settings') {
    $('#settings-form')?.addEventListener('submit', saveSettings);
    $$('[data-source]').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
  }
  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => { S.filter = b.dataset.filter; render(); }));
  $$('[data-action]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.action;
    if (a === 'focus') startFocus();
    if (a === 'surprise') surprise();
    if (a === 'fetch') fetchJobs();
    if (a === 'draft-missing') draftMissing();
    if (a === 'reset') resetAll();
  }));
  $$('[data-job]').forEach((el) => {
    el.addEventListener('click', () => openJob(el.dataset.job));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openJob(el.dataset.job); });
  });
  $$('[data-case]').forEach((b) => b.addEventListener('click', () => caseAction(b.dataset.case)));
  $$('[data-focus]').forEach((b) => b.addEventListener('click', () => focusAction(b.dataset.focus)));
}

async function submitAdd(e) {
  e.preventDefault();
  const form = new FormData(e.target);
  const body = Object.fromEntries(form.entries());
  body.description = String(body.description || '');
  if (body.description.trim().length < 40) return toast('Paste the job description first.');
  body.draft = true;
  const btn = $('#add-submit');
  btn.disabled = true;
  btn.textContent = 'Scoring & drafting…';
  try {
    const { job } = await api('/api/manual', { method: 'POST', body: JSON.stringify(body) });
    await load();
    S.selected = job.id;
    go(body.region === 'georgia' ? 'georgia' : 'today');
    toast(`Added. Score ${job.score}. Draft ready.`);
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Score & draft';
  }
}

async function saveSettings(e) {
  e.preventDefault();
  const form = new FormData(e.target);
  const body = Object.fromEntries(form.entries());
  body.minSalary = Number(body.minSalary) || 1500;
  body.experienceYears = Number(body.experienceYears) || 2;
  body.maxRequiredYears = Number(body.maxRequiredYears) || 3;
  body.quota = Number(body.quota) || 10;
  body.sources = {};
  $$('[data-source]').forEach((b) => { body.sources[b.dataset.source] = b.classList.contains('on'); });
  try {
    const { settings } = await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    S.data.settings = settings;
    toast('Settings saved.');
    render();
  } catch (err) { toast(err.message); }
}

async function resetAll() {
  if (!confirm('Delete every job and event? Settings stay. This cannot be undone.')) return;
  try {
    await api('/api/reset', { method: 'POST', body: JSON.stringify({ confirm: 'reset' }) });
    await load();
    toast('Desk reset.');
  } catch (e) { toast(e.message); }
}

async function caseAction(action) {
  const job = selectedJob();
  if (!job) return;
  if (action === 'close') { S.selected = null; S.caseId = null; render(); return; }
  if (action === 'copy-open') return copyAndOpen(job);
  if (action === 'copy') return copyProposal(job);
  if (action === 'draft') {
    toast('Drafting…', 60000);
    try { await draftOne(job.id); toast('Draft ready.'); } catch {}
    return;
  }
  if (action === 'tailor') {
    toast('Tailoring resume…', 120000);
    try {
      const { job: updated, warning } = await api(`/api/jobs/${encodeURIComponent(job.id)}/tailor`, { method: 'POST' });
      const idx = S.jobs.findIndex((j) => j.id === job.id);
      if (idx >= 0) S.jobs[idx] = updated;
      render();
      toast(warning || 'Resume tailored and compiled.', warning ? 8000 : 3200);
    } catch (e) { toast(e.message, 6000); }
    return;
  }
  if (action === 'applied') return setStatus(job.id, 'applied');
  if (action === 'interview') return setStatus(job.id, 'interview');
  if (action === 'skip') return setStatus(job.id, 'skipped');
  if (action === 'followup') {
    await patchJob(job.id, { status: 'followed_up' });
    await load();
    toast('Follow-up logged. Next one in 3 days.');
  }
}

async function focusAction(action) {
  const job = focusJob();
  if (!job) return;
  if (action === 'close') return closeFocus();
  if (action === 'copy-open') return copyAndOpen(job);
  if (action === 'draft') {
    toast('Drafting…', 60000);
    try {
      const { job: updated } = await api(`/api/jobs/${encodeURIComponent(job.id)}/draft`, { method: 'POST' });
      const idx = S.jobs.findIndex((j) => j.id === job.id);
      if (idx >= 0) S.jobs[idx] = updated;
      renderFocus();
      toast('Draft ready.');
    } catch (e) { toast(e.message); }
    return;
  }
  if (action === 'applied') return advanceFocus('applied');
  if (action === 'skip') return advanceFocus('skip');
  if (action === 'next') { S.focusIndex = Math.min(S.focusIndex + 1, S.focusIds.length - 1); renderFocus(); }
  if (action === 'prev') { S.focusIndex = Math.max(0, S.focusIndex - 1); renderFocus(); }
}

/* ---------------- keyboard ---------------- */

function isTyping() {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

function moveSelection(delta) {
  const list = visibleJobs();
  if (!list.length) return;
  const i = list.findIndex((j) => j.id === S.selected);
  const next = list[Math.min(Math.max(i + delta, 0), list.length - 1)];
  if (next) openJob(next.id);
}

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    S.paletteOpen ? closePalette() : openPalette();
    return;
  }
  if (S.paletteOpen) {
    if (e.key === 'Escape') return closePalette();
    if (e.key === 'ArrowDown') { e.preventDefault(); S.paletteIndex = Math.min(S.paletteIndex + 1, S.paletteItems.length - 1); renderPalette(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); S.paletteIndex = Math.max(S.paletteIndex - 1, 0); renderPalette(); }
    if (e.key === 'Enter') { e.preventDefault(); runPalette(); }
    return;
  }
  if ($('#focus').classList.contains('open')) return;
  if (e.key === 'Escape') {
    if ($('#focus').classList.contains('open')) return closeFocus();
    if ($('#case').classList.contains('open')) { $('#case').classList.remove('open'); return; }
    if (S.selected) { S.selected = null; render(); return; }
  }
  if (isTyping()) return;

  const k = e.key.toLowerCase();
  if (k === 'f') { e.preventDefault(); startFocus(); }
  if (k === 'j') { e.preventDefault(); moveSelection(1); }
  if (k === 'k') { e.preventDefault(); moveSelection(-1); }
  if (k === 'enter' && S.selected) { e.preventDefault(); $('#case-proposal')?.focus(); }
  if (k === 'c' && S.selected) { e.preventDefault(); copyProposal(selectedJob()); }
  if (k === 'a' && S.selected) { e.preventDefault(); setStatus(S.selected, 'applied'); }
  if (k === 's' && S.selected) { e.preventDefault(); setStatus(S.selected, 'skipped'); }
  if (k === 'r') { e.preventDefault(); fetchJobs(); }
  if (k === '/') { e.preventDefault(); $('#search')?.focus(); }
  if (k === '?' ) { e.preventDefault(); openPalette(); }
  if (k === '1') go('today');
  if (k === '6') go('georgia');
  if (k === '2') go('pipeline');
  if (k === '3') go('add');
  if (k === '4') go('insights');
  if (k === '5') go('settings');
});

/* focus keyboard is separate so it works while textarea is focused */
document.addEventListener('keydown', (e) => {
  if (!$('#focus').classList.contains('open')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') return;
  const k = e.key.toLowerCase();
  const typing = isTyping();
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); advanceFocus('applied'); }
  if (e.key === 'Escape') { e.preventDefault(); closeFocus(); }
  if (!typing && k === 'a') { e.preventDefault(); advanceFocus('applied'); }
  if (!typing && k === 's') { e.preventDefault(); advanceFocus('skip'); }
  if (!typing && k === 'c') { e.preventDefault(); copyProposal(focusJob()); }
  if (!typing && k === 'j') { e.preventDefault(); S.focusIndex = Math.min(S.focusIndex + 1, S.focusIds.length - 1); renderFocus(); }
  if (!typing && k === 'k') { e.preventDefault(); S.focusIndex = Math.max(0, S.focusIndex - 1); renderFocus(); }
});

/* ---------------- boot ---------------- */

async function load() {
  const data = await api('/api/bootstrap');
  S.data = data;
  S.jobs = data.jobs;
  if (S.selected && !S.jobs.find((j) => j.id === S.selected)) S.selected = null;
  S.loading = false;
  if (!location.hash) location.hash = '#/today';
  render();
}

function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  const b = $('#theme-toggle');
  if (b) b.textContent = S.theme === 'dark' ? 'Day desk' : 'Night desk';
}

function toggleTheme() {
  S.theme = S.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('jd-theme', S.theme);
  applyTheme();
}

function bindShell() {
  $('#theme-toggle').addEventListener('click', toggleTheme);
  $('#palette-open').addEventListener('click', openPalette);
  $('#palette-input').addEventListener('input', () => { S.paletteIndex = 0; renderPalette(); });
  $('#palette').addEventListener('click', (e) => {
    if (e.target.id === 'palette') closePalette();
    const item = e.target.closest('[data-palette]');
    if (item) { S.paletteIndex = Number(item.dataset.palette); runPalette(); }
  });
  window.addEventListener('hashchange', route);
}

(async () => {
  applyTheme();
  bindShell();
  try {
    await load();
    route();
  } catch (e) {
    $('#view').innerHTML = `<div class="empty"><h3>Could not reach the desk.</h3><p>${esc(e.message)}</p><p>Run <code>npm run dev</code> and refresh.</p></div>`;
  }
})();
