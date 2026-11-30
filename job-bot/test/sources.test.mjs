import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJobsGeHtml, parseHrGeHtml, normalizeMycvItem, normalizeMyjobsItem, parseHnComment } from '../src/sources.mjs';

test('jobs.ge rows parse title, company, and URL', () => {
  const html = `<table><tr>
    <td><a href="/en/?view=jobs&id=12345">Backend Developer</a></td>
    <td><a href="/en/?view=client&client=acme">Acme</a></td>
  </tr></table>`;
  const jobs = parseJobsGeHtml(html);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Backend Developer');
  assert.equal(jobs[0].company, 'Acme');
  assert.equal(jobs[0].region, 'georgia');
  assert.match(jobs[0].url, /id=12345/);
});

test('hr.ge tiles parse title, company, and location', () => {
  const html = `<div class="tile ng-star-inserted">
    <a class="tile__title" href="/en/announcement/503914/backend-developer">
      <span class="tile__title-underline">Backend Developer</span>
    </a>
    <span class="tile__location-name">Tbilisi</span>
    <a class="tile__company-name"><span class="tile__company-underline">Acme</span></a>
  </div>`;
  const jobs = parseHrGeHtml(html);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Backend Developer');
  assert.equal(jobs[0].company, 'Acme');
  assert.match(jobs[0].location, /Tbilisi/);
});

test('mycv items become annualized GEL jobs', () => {
  const job = normalizeMycvItem({
    id: 'hr.ge:1',
    source: 'hr.ge',
    sourceUrl: 'https://hr.ge/announcement/1',
    title: 'Backend Developer',
    company: 'Acme',
    locations: ['Tbilisi'],
    categories: ['it'],
    publishedAt: '2026-11-30T00:00:00Z',
    salaryFrom: 3000,
    salaryTo: 5000,
    currency: 'GEL',
    workMode: 'hybrid',
    excerpt: 'Laravel and Postgres.',
  });
  assert.equal(job.region, 'georgia');
  assert.equal(job.source, 'HR.ge');
  assert.match(job.salary, /3000–5000 GEL/);
  assert.match(job.location, /Hybrid/);
});

test('myjobs items keep the Georgian region and GEL salary', () => {
  const job = normalizeMyjobsItem({
    id: 42,
    title: 'Junior Backend Developer',
    description: '<p>Node.js and SQL</p>',
    salary_from: 2500,
    salary_to: 3500,
    show_salary: 1,
    job_type: 'remote',
    created_at: '2026-11-30T00:00:00Z',
    company: { brand_name: 'Acme', legal_city_title: 'Tbilisi' },
    category: { title: 'IT Technologies' },
  });
  assert.equal(job.region, 'georgia');
  assert.equal(job.source, 'MyJobs.ge');
  assert.match(job.salary, /2500–3500 GEL/);
  assert.match(job.location, /Remote/);
});

test('HN hiring comments parse into a job', () => {
  const job = parseHnComment({
    id: 99,
    created_at: '2026-11-30T00:00:00Z',
    text: 'Acme | Backend Engineer | Remote (EU) | TypeScript, Postgres | https://acme.test',
  });
  assert.equal(job.source, 'HN Who is Hiring');
  assert.equal(job.company, 'Acme');
  assert.match(job.title, /Backend Engineer/);
  assert.match(job.location, /Remote/);
  assert.match(job.url, /item\?id=99/);
});

test('HN comments keep the location segment', () => {
  const job = parseHnComment({
    id: 100,
    created_at: '2026-11-30T00:00:00Z',
    text: 'Acme | Software Engineer | REMOTE (Canada) | TypeScript, Node | https://acme.test',
  });
  assert.match(job.location, /Canada/i);
});
