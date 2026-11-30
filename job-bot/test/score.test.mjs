import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, rankJobs } from '../src/score.mjs';
import { parseSalary } from '../src/util.mjs';

const config = { minSalary: 1500 };

const base = {
  id: 't1',
  source: 'Test',
  title: 'Backend Engineer (Laravel)',
  company: 'Acme',
  url: 'https://example.com',
  location: 'Remote — Europe',
  salary: '$3,500/month',
  job_type: 'Part-time',
  tags: ['Laravel', 'PHP'],
  description: 'Laravel PHP Postgres Redis Docker APIs. 2+ years. Part-time 20h/week. English.',
  date: new Date().toISOString(),
};

test('strong Laravel remote role is eligible and scores well', () => {
  const ev = evaluate(base, config);
  assert.equal(ev.eligible, true);
  assert.equal(ev.shortlist, true);
  assert.ok(ev.score >= 60, `expected >=60, got ${ev.score}`);
  assert.ok(ev.reasons.some((r) => /Laravel|PHP/.test(r)));
});

test('senior titles are rejected', () => {
  const ev = evaluate({ ...base, title: 'Senior Backend Engineer' }, config);
  assert.equal(ev.eligible, false);
  assert.ok(ev.warnings.includes('Senior title'));
});

test('US-only roles are rejected', () => {
  const ev = evaluate({ ...base, location: 'United States' }, config);
  assert.equal(ev.eligible, false);
  assert.ok(ev.warnings.includes('Location restriction'));
});

test('UK-only roles are rejected for a Georgia-based candidate', () => {
  const ev = evaluate({ ...base, location: 'UK Only' }, config);
  assert.equal(ev.eligible, false);
});

test('US work authorization requirements are rejected', () => {
  const ev = evaluate({ ...base, description: `${base.description} Must be authorized to work in the US.` }, config);
  assert.equal(ev.eligible, false);
  assert.ok(ev.warnings.includes('Work authorization restriction'));
});

test('4+ years required is rejected for a 2-year profile', () => {
  const ev = evaluate({ ...base, description: `${base.description} 4+ years of experience.` }, { minSalary: 1500, maxRequiredYears: 3 });
  assert.equal(ev.eligible, false);
  assert.ok(ev.warnings.some((w) => /4\+ years/.test(w)));
});

test('3 years is allowed but flagged', () => {
  const ev = evaluate({ ...base, description: `${base.description} 3+ years of experience.` }, { minSalary: 1500, maxRequiredYears: 3 });
  assert.equal(ev.eligible, true);
  assert.equal(ev.shortlist, false);
  assert.ok(ev.warnings.includes('3 years asked'));
});

test('non-English descriptions stay in the pool but not the shortlist', () => {
  const ev = evaluate({ ...base, description: `${base.description} Ми шукаємо розробника.` }, config);
  assert.equal(ev.shortlist, false);
  assert.equal(ev.language, 'ua/ru');
});

test('GEL salaries are converted for the USD floor', () => {
  const ev = evaluate({ ...base, salary: '3000–5000 GEL/mo' }, { minSalary: 1500, gelToUsd: 0.37 });
  assert.ok(ev.salaryInfo.maxMonthly > 1500);
  assert.equal(ev.salaryInfo.currency, 'GEL');
  assert.equal(ev.belowFloor, false);
});

test('interns stay in the pool but not the shortlist', () => {
  const ev = evaluate({ ...base, title: 'Software Engineer Intern' }, config);
  assert.equal(ev.intern, true);
  assert.equal(ev.shortlist, false);
});

test('Georgian developer titles are recognized', () => {
  const ev = evaluate({
    ...base,
    title: 'Backend დეველოპერი',
    company: 'Example',
    location: 'Tbilisi, Georgia',
    region: 'georgia',
    description: 'Node.js TypeScript SQL PostgreSQL 2+ years. Georgian and English.',
  }, { minSalary: 1500, maxRequiredYears: 3 });
  assert.equal(ev.eligible, true);
  assert.ok(ev.isGeorgia);
});

test('salary below the floor is rejected', () => {
  const ev = evaluate({ ...base, salary: '$800/month' }, config);
  assert.equal(ev.eligible, false);
  assert.ok(ev.belowFloor);
});

test('iGaming experience is rewarded', () => {
  const plain = evaluate(base, config);
  const igaming = evaluate({ ...base, description: `${base.description} sportsbook odds settlement` }, config);
  assert.ok(igaming.fit > plain.fit);
  assert.ok(igaming.reasons.some((r) => /iGaming/.test(r)));
});

test('stack mismatch lowers fit but does not crash', () => {
  const laravel = evaluate(base, config);
  const ruby = evaluate({ ...base, title: 'Backend Engineer (Ruby)' }, config);
  assert.ok(ruby.fit < laravel.fit);
  assert.ok(ruby.warnings.includes('Stack mismatch'));
});

test('country-specific remote roles are restricted for a Georgia-based candidate', () => {
  for (const location of ['Ireland', 'Spain', 'Poland', 'Remote (Canada)', 'London, UK']) {
    const ev = evaluate({ ...base, location }, config);
    assert.equal(ev.locationBad, true, location);
  }
  for (const location of ['Worldwide', 'Europe', 'EMEA', 'Remote', 'Tbilisi, Georgia']) {
    const ev = evaluate({ ...base, location }, config);
    assert.equal(ev.locationBad, false, location);
  }
});

test('Latin America-only and Go roles are filtered or downranked', () => {
  const uruguay = evaluate({ ...base, location: 'Remote in Uruguay' }, config);
  assert.equal(uruguay.locationBad, true);
  const go = evaluate({ ...base, title: 'Distributed Systems Engineer, Python / Go' }, config);
  assert.equal(go.stackMismatch, true);
});

test('bare Georgian administrator and MSc/PhD titles are not shortlisted', () => {
  const admin = evaluate({
    ...base,
    title: 'ადმინისტრატორი',
    region: 'georgia',
    location: 'Telavi, Georgia',
    description: 'სასტუმროს ადმინისტრატორი. Guest check-in and booking management.',
  }, { minSalary: 1500, shortlistScoreGeorgia: 36 });
  assert.equal(admin.isEng, false);
  assert.equal(admin.shortlist, false);

  const phd = evaluate({
    ...base,
    title: 'ML Engineer MSc/PhD',
    location: 'Remote',
    region: 'georgia',
    description: 'Python machine learning research. MSc/PhD required.',
  }, { minSalary: 1500, shortlistScoreGeorgia: 36 });
  assert.equal(phd.shortlist, false);
  assert.ok(phd.blockers.includes('MSc/PhD requirement'));
});

test('Georgian food-service titles are not treated as web roles', () => {
  const ev = evaluate({
    ...base,
    title: 'კვებისა და სასმელების სუპერვაიზერი',
    region: 'georgia',
    location: 'Tbilisi, Georgia',
    tags: [],
    job_type: '',
    description: 'სასტუმროს კვების სერვისი და გუნდის ზედამხედველობა.',
  }, { minSalary: 1500, shortlistScoreGeorgia: 36 });
  assert.equal(ev.isEng, false);
  assert.equal(ev.shortlist, false);
});

test('plural engineering titles and pay-rate "hr" are handled correctly', () => {
  const ai = evaluate({ ...base, title: 'AI/ML Engineer - Fully Remote | $85/hr' }, config);
  assert.equal(ai.isEng, true);
  assert.equal(ai.roleFamily, 'ai');
  const growth = evaluate({ ...base, title: 'Growth Engineer' }, config);
  assert.equal(growth.isEng, true);
  const plural = evaluate({ ...base, title: 'Software Engineers' }, config);
  assert.equal(plural.isEng, true);
  assert.equal(plural.roleFamily, 'backend');
});

test('manual jobs bypass hard filters', () => {
  const ev = evaluate({ ...base, title: 'Senior Staff Engineer' }, config, { manual: true });
  assert.equal(ev.eligible, true);
  assert.ok(ev.warnings.includes('Senior title'));
});

test('short words are matched on word boundaries, not substrings', () => {
  const ev = evaluate({
    ...base,
    title: 'Backend Engineer',
    description: 'Detail-oriented engineer. Said to be email friendly. We use PHP, Laravel and Postgres. 2+ years.',
  }, config);
  assert.ok(ev.skills.includes('PHP'));
  assert.ok(ev.skills.includes('Laravel'));
  assert.equal(ev.skills.includes('AI'), false);
});

test('JavaScript does not trigger a Java stack mismatch', () => {
  const ev = evaluate({
    ...base,
    title: 'JavaScript Engineer',
    description: 'TypeScript, Node.js, APIs, SQL. 2+ years.',
  }, config);
  assert.equal(ev.stackMismatch, false);
  assert.ok(ev.skills.includes('JavaScript'));
});

test('Java titles are flagged as a stack mismatch', () => {
  const ev = evaluate({ ...base, title: 'Backend Engineer (Java)' }, config);
  assert.equal(ev.stackMismatch, true);
  assert.ok(ev.warnings.includes('Stack mismatch'));
});

test('company age does not count as required experience', () => {
  const ev = evaluate({
    ...base,
    description: 'Acme was founded 12 years ago. We need 2+ years of backend experience with Laravel and PHP.',
  }, config);
  assert.equal(ev.reqYears, 2);
  assert.equal(ev.yearsBad, false);
});

test('preferred years do not override required years', () => {
  const ev = evaluate({
    ...base,
    description: 'Laravel PHP Postgres Redis Docker APIs. 2+ years required. 5+ years preferred.',
  }, config);
  assert.equal(ev.reqYears, 2);
  assert.equal(ev.yearsBad, false);
  assert.equal(ev.shortlist, true);
});

test('data analyst roles never outrank backend roles', () => {
  const backend = evaluate({ ...base, title: 'Backend Engineer (Laravel)' }, config);
  const analyst = evaluate({
    ...base,
    title: 'Data Analyst',
    description: 'SQL, Python, Excel, dashboards. 2+ years.',
  }, config);
  assert.ok(backend.score > analyst.score);
  assert.equal(analyst.shortlist, false);
  assert.ok(analyst.blockers.includes('Role family mismatch') || analyst.blockers.includes('Not an engineering role'));
});

test('score is bounded and the top score is not a generic listing', () => {
  const ev = evaluate(base, config);
  assert.ok(ev.score >= 0 && ev.score <= 100);
  assert.ok(ev.breakdown.fit.every((b) => b.points <= b.max));
});

test('rankJobs filters and sorts by score', () => {
  const good = { ...base, id: 'a' };
  const bad = { ...base, id: 'b', title: 'Senior Staff Engineer' };
  const ranked = rankJobs([bad, good], config);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, 'a');
});

test('parseSalary handles monthly, annual, and hourly formats', () => {
  assert.equal(parseSalary('$3,500/month').maxMonthly, 3500);
  assert.equal(parseSalary('$120k').maxMonthly, 10000);
  assert.equal(parseSalary('$50/hr').maxMonthly, 8000);
  assert.equal(parseSalary(''), null);
});
