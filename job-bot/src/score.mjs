import { clamp, daysAgo, detectLanguage, lower, parseSalary } from './util.mjs';

const ENG_TITLE = /\b(engineer|developer|programmer|software|swe|sde|backend|back-end|frontend|front-end|full.?stack|platform|devops|sre|api|integration)\b|დეველოპერ|ინჟინერ|პროგრამისტ|ვებ|პროგრამულ|სისტემურ|მონაცემთ|ტესტერ|ადმინისტრატორ/i;
const NON_ENG = /\b(counsel|lawyer|attorney|assistant|office|sales|marketing|recruit|customer|support|designer|accountant|analyst|manager|director|head of|vp|vice president|writer|editor|coordinator|specialist|consultant|technician|scientist|researcher|architect|qa|quality assurance|test engineer|implementation|solutions|forward deployed|partner engineer|advocate|security|hardware|electrical|mechanical|civil|chemical|field engineer)\b|გაყიდვ|ბუღალტერ|მარკეტინგ|დიზაინერ|ოპერატორ|მიმტან|მზარეულ|ექიმ|მასწავლებ|იურისტ|მენეჯერ|დირექტორ|კონსულტანტ|სპეციალისტ|ანალიტიკოს|მკვლევარ|არქიტექტორ|ტექნიკოს/i;
const SENIOR = /\b(sr|senior|lead|principal|staff|head|director|vp|manager|architect)\b|უფროსი|ლიდი|მთავარი/i;
const INTERN = /\b(intern|internship|trainee)\b|სტაჟიორ|ინტერნ/i;
const RESTRICTED = /united states|usa|u\.s\.|canada|brazil|india|philippines|singapore|australia|japan|korea|china|latam|mexico|argentina|africa|nigeria|kenya|pakistan|bangladesh|indonesia|vietnam|thailand/i;
const WIDE = /worldwide|anywhere|global|europe|emea|\beu\b|united kingdom|\buk\b|germany|netherlands|spain|poland|portugal|cyprus|malta|armenia|azerbaijan|turkey|georgia|tbilisi|caucasus|eastern europe|\bcet\b|gmt\+[2-6]/i;

function requiredYears(hay) {
  let max = null;
  const patterns = [
    /(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/gi,
    /(\d{1,2})\s*\+?\s*(?:წელი|წლის|წლიანი)/gi,
  ];
  for (const re of patterns) {
    for (const m of hay.matchAll(re)) {
      const n = Number(m[1]);
      if (n > 0 && (max == null || n > max)) max = n;
    }
  }
  return max;
}

const SKILLS = [
  ['typescript', 'TypeScript'], ['node', 'Node'], ['php', 'PHP'], ['laravel', 'Laravel'],
  ['python', 'Python'], ['java', 'Java'], ['sql', 'SQL'], ['postgres', 'Postgres'],
  ['mysql', 'MySQL'], ['redis', 'Redis'], ['mongodb', 'MongoDB'], ['docker', 'Docker'],
  ['react', 'React'], ['api', 'APIs'], ['graphql', 'GraphQL'], ['aws', 'AWS'],
  ['linux', 'Linux'], ['queue', 'queues'], ['websocket', 'WebSockets'], ['ai', 'AI'],
  ['llm', 'LLM'], ['c++', 'C++'], ['c#', 'C#'],
];

const ROLE_STRONG = /backend|back-end|full.?stack|platform|api|integration|founding|product engineer|software engineer|developer|დეველოპერ|პროგრამისტ/i;
const ROLE_MED = /frontend|front-end|devops|data engineer|ai engineer|ml engineer|site reliability|sre|ადმინისტრატორ|მონაცემთ|ტესტერ/i;

export function salaryInfo(job, config = {}) {
  return parseSalary(job.salary, config.gelToUsd ?? 0.37);
}

export function evaluate(job, config = {}, { manual = false } = {}) {
  const title = lower(job.title);
  const hay = `${job.title} ${job.company} ${job.job_type || ''} ${(job.tags || []).join(' ')} ${job.description || ''}`.toLowerCase();
  const loc = lower(job.location);
  const salary = parseSalary(job.salary, config.gelToUsd ?? 0.37);
  const isGeorgia = job.region === 'georgia' || /tbilisi|georgia/i.test(loc);
  const language = job.language || detectLanguage(job.description);

  const isEng = ENG_TITLE.test(title) && !NON_ENG.test(title);
  const senior = SENIOR.test(title);
  const intern = INTERN.test(title);
  const reqYears = requiredYears(hay);
  const maxYears = config.maxRequiredYears ?? 3;
  const yearsBad = reqYears != null && reqYears > maxYears;
  const authBad = /\b(must be (a )?us citizen|authorized to work in the us|us work authorization|must reside in the us|us-based only|only considering us-based|security clearance)\b/i.test(hay);
  const restricted = RESTRICTED.test(loc) || (
    /\b(india|usa|u\.s\.|canada|brazil|australia|japan|korea|china|singapore|philippines)\b/i.test(title) &&
    !/worldwide|global|europe|emea/i.test(title)
  );
  const wide = WIDE.test(loc);
  const only = /\b(uk|eu|us|usa|india|canada|australia|germany|france|poland|spain|portugal|netherlands)\s+only\b/i.test(loc) ||
    /\bonly\s+(uk|eu|us|usa|india)\b/i.test(loc);
  const georgiaOk = /georgia|tbilisi|caucasus|emea|worldwide|anywhere|global/i.test(loc);
  const hybrid = /\bhybrid\b/i.test(loc);
  const onsite = /\bon-?site\b/i.test(loc);
  const locationBad = !manual && ((restricted && !wide) || (only && !georgiaOk) || (hybrid && !/tbilisi/i.test(loc)) || (onsite && !/tbilisi/i.test(loc)));
  const partTime = /part-time|part time|contract|contractor|freelance|fractional|20 hours|10-20|15-20|hourly/i.test(`${job.job_type || ''} ${job.title} ${job.description || ''}`);
  const contract = /contract|freelance|fractional/i.test(`${job.job_type || ''} ${job.title} ${job.description || ''}`);

  const skillHits = SKILLS.filter(([k]) => hay.includes(k));
  const domain = /igaming|sportsbook|betting|odds|casino/i.test(hay)
    ? { points: 6, label: 'iGaming domain' }
    : /saas|fintech|developer tool|marketplace|b2b/i.test(hay)
      ? { points: 4, label: 'SaaS / product domain' }
      : { points: 0, label: '' };

  const rolePoints = ROLE_STRONG.test(title) ? 14 : ROLE_MED.test(title) ? 9 : isEng ? 5 : 0;
  const skillPoints = Math.min(skillHits.length * 2, 16);
  const seniority = senior ? 0 : reqYears != null ? (reqYears <= 2 ? 4 : reqYears === 3 ? 2 : 0) : 2;
  const stackMismatch = /\b(ruby|golang|rust|kotlin|swift|scala|elixir|android|ios)\b/i.test(title);
  const fit = clamp(rolePoints + skillPoints + domain.points + seniority - (stackMismatch ? 8 : 0), 0, 40);

  const locPoints = restricted && !wide ? 0 : /worldwide|anywhere|global/i.test(loc) ? 15 : /europe|emea|\beu\b|united kingdom|\buk\b|\bcet\b|gmt\+[2-6]/i.test(loc) ? 14 : /tbilisi|georgia/i.test(loc) ? 12 : /remote/i.test(loc) ? 12 : hybrid && /tbilisi/i.test(loc) ? 12 : 6;
  const tzPoints = /europe|emea|\beu\b|united kingdom|\buk\b|\bcet\b|gmt\+[2-6]|remote|worldwide/i.test(loc) ? 5 : 3;
  const langPoints = /english/i.test(hay) ? 5 : 4;
  const eligibility = clamp(locPoints + tzPoints + langPoints, 0, 25);

  let money = 9;
  let belowFloor = false;
  if (salary) {
    if (salary.maxMonthly >= (config.minSalary || 1500) * 2) money = 20;
    else if (salary.maxMonthly >= (config.minSalary || 1500) * 1.5) money = 17;
    else if (salary.maxMonthly >= (config.minSalary || 1500)) money = 14;
    else { money = 0; belowFloor = true; }
  }
  if (partTime) money = clamp(money + 2, 0, 20);

  const age = daysAgo(job.date);
  const fresh = age <= 2 ? 7 : age <= 5 ? 6 : age <= 7 ? 5 : age <= 14 ? 3 : 1;
  const speed = clamp(fresh + (partTime ? 5 : 0) + (salary ? 3 : 0), 0, 15);

  const score = clamp(Math.round(fit + eligibility + money + speed), 0, 100);

  const warnings = [];
  if (belowFloor) warnings.push(`Salary below $${(config.minSalary || 1500).toLocaleString()}/mo floor`);
  if (senior) warnings.push('Senior title');
  if (yearsBad) warnings.push(`${reqYears}+ years required`);
  else if (reqYears === 3) warnings.push('3 years asked');
  if (locationBad) warnings.push('Location restriction');
  if (authBad) warnings.push('Work authorization restriction');
  if (!salary) warnings.push('No salary listed');
  if (!skillHits.length) warnings.push('Low skill overlap');
  if (intern) warnings.push('Internship');
  if (stackMismatch) warnings.push('Stack mismatch');

  const reasons = [];
  if (skillHits.length) reasons.push(skillHits.slice(0, 4).map((x) => x[1]).join(' · '));
  if (partTime) reasons.push('Part-time / contract');
  if (/worldwide|anywhere|global/i.test(loc)) reasons.push('Worldwide');
  else if (/tbilisi|georgia/i.test(loc)) reasons.push('Tbilisi / Georgia');
  else if (/europe|emea|\beu\b|uk|germany|netherlands|spain|poland|portugal|cyprus|malta/i.test(loc)) reasons.push('EU / EMEA');
  else if (/remote/i.test(loc)) reasons.push('Remote');
  if (domain.label) reasons.push(domain.label);
  if (age <= 7) reasons.push(`Fresh (${age}d)`);
  if (salary) reasons.push(`~$${Math.round(salary.maxMonthly / 100) / 10}k/mo`);

  const hardFail = !manual && (!isEng || senior || intern || yearsBad || locationBad || authBad || belowFloor);
  const softFail = !skillHits.length && !manual && job.region !== 'georgia';
  const shortlist = !hardFail
    && !softFail
    && !senior
    && !intern
    && !yearsBad
    && !locationBad
    && !authBad
    && !belowFloor
    && !stackMismatch
    && (language === 'en' || (isGeorgia && language === 'ka'))
    && (reqYears == null || reqYears <= 2)
    && skillHits.length >= (isGeorgia ? 0 : 2)
    && (isGeorgia ? (ROLE_STRONG.test(title) || ROLE_MED.test(title)) : ROLE_STRONG.test(title))
    && score >= (isGeorgia ? (config.shortlistScoreGeorgia ?? 36) : (config.shortlistScore ?? 62));

  return {
    score,
    fit,
    eligibility,
    money,
    speed,
    authBad,
    breakdown: {
      fit: [
        { label: 'Role fit', points: rolePoints, max: 14 },
        { label: 'Skills', points: skillPoints, max: 16 },
        { label: 'Domain', points: domain.points, max: 6 },
        { label: 'Seniority', points: seniority, max: 4 },
      ],
      eligibility: [
        { label: 'Location', points: locPoints, max: 15 },
        { label: 'Timezone', points: tzPoints, max: 5 },
        { label: 'Language', points: langPoints, max: 5 },
      ],
      money: [{ label: 'Compensation', points: money, max: 20 }],
      speed: [{ label: 'Freshness', points: fresh, max: 7 }, { label: 'Flexibility', points: partTime ? 5 : 0, max: 5 }, { label: 'Transparency', points: salary ? 3 : 0, max: 3 }],
    },
    isEng,
    isGeorgia,
    language,
    intern,
    reqYears,
    partTime,
    contract,
    stackMismatch,
    salaryInfo: salary,
    belowFloor,
    locationBad,
    senior,
    yearsBad,
    skills: skillHits.map((x) => x[1]),
    reasons,
    warnings,
    eligible: !hardFail && !softFail,
    curated: !hardFail && !softFail,
    shortlist,
    manual,
  };
}

export function scoreJobs(jobs, config) {
  return jobs
    .map((job) => ({ ...job, ...evaluate(job, config) }))
    .filter((job) => job.isEng || job.intern || job.skills.length >= 3)
    .sort((a, b) => b.score - a.score || daysAgo(a.date) - daysAgo(b.date));
}

export function rankJobs(jobs, config) {
  return scoreJobs(jobs, config).filter((job) => job.curated);
}
