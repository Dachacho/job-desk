import { clamp, daysAgo, detectLanguage, lower, parseSalary } from './util.mjs';

/**
 * Scoring model
 * -------------
 * fit          role (0-22) + skills (0-28) + experience (0-15) + domain (0-5)   => 0-70
 * eligibility  location (0-10) + timezone (0-3) + language (0-2)                => 0-15
 * money        compensation vs floor (0-8)
 * speed        freshness (0-7)
 * total        = 100
 *
 * The previous version used substring matching (`hay.includes('ai')` matched
 * “said”, `java` matched “javascript”, etc.) and took the maximum year count
 * from the whole description, so company history could reject a good job.
 * This version uses word-boundary regexes, weighted stack knowledge, and only
 * counts years that sit in a requirement clause.
 */

const SENIOR = /\b(senior|sr\.?|leads?|principal|staff|head|director|vp|vice president|chief|manager|architect|supervisor)\b|უფროსი|ლიდი|მთავარი|ხელმძღვანელ/i;
const INTERN = /\b(intern|internship|trainee|apprentice|graduate program|working student)\b|სტაჟიორ|სტაჟირებ|ინტერნ|პრაქტიკანტ/i;
const JUNIOR = /\b(juniors?|jr\.?|entry.level|entry|graduate|new grad|associate|trainee)\b|უმცროსი|დამწყებ/i;
const MID = /\b(mid.level|mid|intermediate)\b/i;

/** Roles that are not software engineering at all. */
const NON_ENG = /\b(sales|marketing|recruit|people ops|talent acquisition|talent partner|talent manager|customer success|customer support|support engineer|solutions engineer|solutions engineering|solutions architect|sales engineer|sales engineering|pre-sales|presales|developer advocate|developer relations|devrel|account manager|project manager|product manager|program manager|operations manager|office manager|business analyst|data analyst|financial|accountant|finance|legal|counsel|lawyer|writer|editor|content|designer|ux|ui designer|graphic|social media|community manager|coordinator|assistant|specialist|consultant|technician|nurse|doctor|teacher|driver|mechanic|electrician|plumber|mechanical|electrical|plumbing|hvac|construction|civil|structural|mep engineer|procurement|inventory|logistics|supply chain|warehouse)\b|გაყიდვ|ბუღალტერ|მარკეტინგ|დიზაინერ|ოპერატორ|მიმტან|მზარეულ|ექიმ|მასწავლებ|იურისტ|მენეჯერ|დირექტორ|კონსულტანტ|სპეციალისტ|ანალიტიკოს|მკვლევარ|არქიტექტორ|ტექნიკოს|მშენებ|კონსტრუქციულ|კონსტრუქტორ|მექანიკ|ელექტრ|შესყიდვ|მარაგ|ლოგისტ/i;

/** Stacks the candidate does not work in. Only used when they dominate the title. */
const MISMATCH_STACK = /(?:\bruby\b|\brails\b|\bgolang\b|\bgo\s*\/|\/\s*go\b|\(\s*go\s*\)|\bgo\s+developer\b|\brust\b|\bkotlin\b|\bswift\b|\bscala\b|\belixir\b|\berlang\b|\bclojure\b|\bhaskell\b|\bperl\b|\.net\b|\bdotnet\b|\bc#|\bjava\b|\bandroid\b|\bios\b|\bunity\b|\bunreal\b|\bembedded\b|\bfirmware\b|\bfpga\b|\bsalesforce\b|\bsap\b|\babap\b|\bcobol\b|\bfortran\b)/i;

const COUNTRY_RESTRICTED = /\b(united states|u\.s\.a?|usa|us|canada|brazil|mexico|argentina|chile|colombia|uruguay|paraguay|peru|ecuador|bolivia|venezuela|costa rica|panama|guatemala|honduras|el salvador|nicaragua|cuba|dominican republic|puerto rico|latam|india|pakistan|bangladesh|philippines|indonesia|vietnam|thailand|singapore|australia|new zealand|japan|korea|china|nigeria|ghana|kenya|ethiopia|uganda|tanzania|rwanda|senegal|morocco|tunisia|algeria|south africa|egypt|israel|uae|saudi|qatar|ireland|spain|poland|romania|germany|france|portugal|netherlands|italy|greece|cyprus|malta|czech|czechia|slovakia|hungary|austria|belgium|denmark|sweden|norway|finland|switzerland|estonia|latvia|lithuania|ukraine|moldova|bulgaria|croatia|serbia|slovenia|albania|north macedonia|bosnia|montenegro|turkey|armenia|azerbaijan|belarus|russia|kazakhstan|uzbekistan|kyrgyzstan|tajikistan|turkmenistan|mongolia)\b/i;
const REGION_RESTRICTED = /\b(americas|north america|south america|apac|asia pacific|asia|middle east|africa)\b/i;
const EU_ONLY = /\b(eu|e\.u\.|eea|e\.e\.a\.|european union|european economic area)\b/i;
const UK_ONLY = /\b(uk|u\.k\.|united kingdom|britain|england|scotland|wales|northern ireland)\b/i;
const WIDE = /\b(worldwide|anywhere|global|europe|emea|eastern europe|caucasus|cet|gmt\s*\+?\s*[2-6]|tbilisi|georgia)\b/i;
const ONLY = /\b(?:us|usa|united states|canada|uk|united kingdom|eu|european union|germany|france|poland|spain|portugal|netherlands|ireland|india|australia|brazil|israel|singapore|japan)\s*(?:only|based|residents?|citizens?)\b|\bonly\s+(?:us|usa|uk|eu|canada|india)\b|\bremote\s*\((?:us|usa|uk|eu|canada|india)\)/i;

const AUTH = /\b(must be (?:a )?(?:us|u\.s\.|uk|eu|canadian|australian) citizen|us citizens?|citizens? only|authori[sz]ed to work in the (?:us|usa|united states|uk|eu)|must (?:be )?(?:authori[sz]ed|eligible) to work|right to work in the (?:uk|eu|us)|security clearance|clearance required|must reside in the (?:us|usa|uk|eu|canada)|us work authorization|work permit (?:required|needed)|no (?:visa )?sponsorship|unable to sponsor|must be based in (?:the )?(?:us|usa|uk|eu|canada))\b/i;

const RESTRICTED_TITLE_COUNTRY = /\b(india|usa|u\.s\.|united states|canada|brazil|australia|japan|korea|china|singapore|philippines)\b/i;

const SKILLS = [
  // Candidate's core stack
  ['Laravel', /\blaravel\b/i, 5, true],
  ['TypeScript', /\btypescript\b/i, 4, true],
  ['Node.js', /\bnode(?:\.?\s*js)?\b|\bnodejs\b/i, 4, true],
  ['PHP', /\bphp\b/i, 4, true],
  ['PostgreSQL', /\bpostgres(?:ql)?\b|\bpsql\b/i, 4, true],
  ['Redis', /\bredis\b/i, 3, true],
  ['Docker', /\bdocker\b/i, 3, true],
  ['Queues', /\b(bullmq|rabbitmq|kafka|sqs|celery|sidekiq|message queue|job queue|queues?)\b/i, 3, true],
  ['AI', /\b(a\.?i\.?|artificial intelligence)\b/i, 3, true],
  ['LLMs', /\b(llms?|large language models?|genai|generative ai|openai|anthropic|gemini|prompt engineering|rag)\b/i, 3, true],

  // Strong / adjacent
  ['JavaScript', /\bjavascript\b/i, 2, true],
  ['REST APIs', /\bapis?\b|\brest(?:ful)?\b|\bapi design\b|\bintegrations?\b/i, 2, true],
  ['GraphQL', /\bgraphql\b/i, 2, true],
  ['SQL', /\bsql\b/i, 2, true],
  ['AWS', /\baws\b|amazon web services/i, 2, false],
  ['Linux', /\blinux\b/i, 2, false],
  ['MySQL', /\bmysql\b/i, 2, false],
  ['MongoDB', /\bmongo(?:db)?\b/i, 2, false],
  ['Microservices', /\bmicroservices?\b/i, 2, false],
  ['CI/CD', /\bci\s*\/\s*cd\b|\bcontinuous (?:integration|delivery|deployment)\b/i, 2, false],
  ['Kubernetes', /\bkubernetes\b|\bk8s\b/i, 2, false],
  ['Python', /\bpython\b/i, 2, false],
  ['NestJS', /\bnest(?:\.?js)?\b/i, 2, true],
  ['Express', /\bexpress(?:\.?js)?\b/i, 2, true],
  ['React', /\breact(?:\.?js)?\b/i, 2, false],
  ['Vue', /\bvue(?:\.?js)?\b/i, 1, false],
  ['Angular', /\bangular\b/i, 1, false],
  ['Next.js', /\bnext(?:\.?js)?\b/i, 1, false],
  ['Testing', /\b(jest|vitest|playwright|cypress|phpunit|pytest|unit tests?|integration tests?)\b/i, 1, false],
  ['Git', /\bgit\b/i, 1, false],
  ['Agile', /\b(agile|scrum|kanban)\b/i, 1, false],
  ['HTML/CSS', /\b(html|css)\b/i, 1, false],
];

const ROLE_RULES = [
  ['fullstack', /\bfull[\s-]?stacks?\b/i],
  ['ai', /\b(ai|ml|machine learning|llm|genai)(?:\s*\/\s*(?:ai|ml|machine learning|llm|genai))?\s+(?:product |software |platform )?engineers?\b|\bai developers?\b|\bml engineers?\b/i],
  ['data', /\b(data analysts?|data scientists?|business intelligence|bi analysts?|analytics analysts?|research scientists?)\b/i],
  ['data-eng', /\b(data engineers?|analytics engineers?|etl developers?|data platform)\b/i],
  ['devops', /\b(devops|sres?|site reliability engineers?|platform engineers?|infrastructure engineers?|cloud engineers?|system administrators?|sysadmins?|it administrators?)\b/i],
  ['qa', /\b(qa|quality assurance|test automation|sdet|testers?|test engineers?)\b/i],
  ['mobile', /\b(ios|android|react native|flutter|swift|kotlin)\b|\b(?:ios|android) developers?\b/i],
  ['game', /\b(unity|unreal|game|gamedev)\b/i],
  ['embedded', /\b(embedded|firmware|fpga|rtos|microcontroller|hardware)\b/i],
  ['security', /\b(security engineers?|pentest|penetration|soc analysts?|appsec|infosec)\b/i],
  ['frontend', /\b(frontend|front-end|front end|react|vue|angular|ui engineers?|web developers?|javascript engineers?)\b/i],
  ['backend', /\b(backend|back-end|back end|api engineers?|server engineers?|software engineers?|software developers?|founding engineers?|product engineers?|platform developers?|web engineers?|developers?|programmers?)\b/i],
  ['generic', /\b(engineers?|swe|sde|mts|member of technical staff|technical staff)\b/i],
  ['backend', /დეველოპერ|პროგრამისტ|ვებ[- ]?(?:დეველოპ|პროგრამ|ინჟინ|აპლ|გვერდ|საიტ|სერვის|ტექნოლოგ)|პროგრამულ/i],
  ['devops', /ადმინისტრატორ|სისტემურ/i],
  ['data-eng', /მონაცემთ/i],
  ['qa', /ტესტერ/i],
  ['generic', /ინჟინერ/i],
];

const ROLE_POINTS = {
  fullstack: 22,
  backend: 22,
  ai: 20,
  generic: 18,
  dataeng: 15,
  frontend: 15,
  devops: 13,
  qa: 8,
  data: 6,
  mobile: 7,
  game: 6,
  embedded: 5,
  security: 7,
  none: 0,
};

function roleFamily(title = '') {
  for (const [family, re] of ROLE_RULES) {
    if (re.test(title)) return family === 'data-eng' ? 'dataeng' : family;
  }
  return 'none';
}

function skillHits(hay) {
  const hits = [];
  for (const [name, re, weight, core] of SKILLS) {
    if (re.test(hay)) hits.push({ name, re, weight, core });
  }
  return hits;
}

/**
 * Extract required years from requirement clauses.
 * - skips “preferred / nice to have / bonus” clauses
 * - skips company-age phrases (“founded 12 years ago”)
 * - takes the highest requirement among clauses that actually ask for experience
 */
function requiredYears(text = '') {
  const clauses = String(text).replace(/\u00a0/g, ' ').split(/[\n•·.;!?()]+/).map((s) => s.trim()).filter(Boolean);
  const yearRe = /(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?|წელი|წლის|წლიანი)/gi;
  const preferred = /\b(preferred|nice to have|bonus|a plus|plus|ideally|advantage|desirable|not required|no need)\b/i;
  const required = /\b(require[sd]?|must|minimum|at least|need|expect|looking for)\b/i;
  const ignore = /\b(company|founded|established|since|over the (?:last|past)|in the (?:last|past)|history|warranty|contract length)\b/i;
  const found = [];

  for (const clause of clauses) {
    if (!yearRe.test(clause)) continue;
    yearRe.lastIndex = 0;
    if (ignore.test(clause)) continue;
    if (preferred.test(clause) && !required.test(clause)) continue;
    for (const m of clause.matchAll(yearRe)) {
      const lo = Number(m[1]);
      const hi = m[2] ? Number(m[2]) : null;
      if (Number.isFinite(lo) && lo >= 0 && lo <= 25) found.push(hi != null ? Math.min(lo, hi) : lo);
    }
  }
  return found.length ? Math.max(...found) : null;
}

function titleYears(title = '') {
  if (JUNIOR.test(title)) return 0;
  if (MID.test(title)) return 2;
  return null;
}

function locationSignals(loc = '', title = '') {
  const raw = lower(loc).replace(/\b(?:us|eu|uk)\s*(?:time\s*zones?|hours|overlap)\b/gi, ' ');
  const wide = WIDE.test(raw);
  const globalWide = /\b(worldwide|anywhere|global)\b/i.test(raw);
  const regionRestricted = REGION_RESTRICTED.test(raw);
  const specific =
    COUNTRY_RESTRICTED.test(raw) ||
    EU_ONLY.test(raw) ||
    UK_ONLY.test(raw) ||
    ONLY.test(raw) ||
    (RESTRICTED_TITLE_COUNTRY.test(title) && !wide);
  const only = ONLY.test(raw);
  const hybrid = /\bhybrid\b/i.test(raw);
  const onsite = /\bon-?site\b/i.test(raw);
  const tbilisi = /\btbilisi\b|\bgeorgia\b|\bcaucasus\b/i.test(raw);
  const restricted = (specific && !wide) || (regionRestricted && !globalWide);
  return {
    raw,
    wide,
    globalWide,
    regionRestricted,
    specific,
    only,
    hybrid,
    onsite,
    tbilisi,
    restricted,
    bad: restricted || (hybrid && !tbilisi) || (onsite && !tbilisi),
  };
}

export function salaryInfo(job, config = {}) {
  return parseSalary(job.salary, config.gelToUsd ?? 0.37);
}

export function evaluate(job, config = {}, { manual = false } = {}) {
  const title = String(job.title || '');
  const titleLower = lower(title);
  const hay = `${title} ${job.company || ''} ${job.job_type || ''} ${(job.tags || []).join(' ')} ${job.description || ''}`.toLowerCase();
  const loc = lower(job.location);
  const salary = parseSalary(job.salary, config.gelToUsd ?? 0.37);
  const isGeorgia = job.region === 'georgia' || /\btbilisi\b|\bgeorgia\b/i.test(loc);
  const language = job.language || detectLanguage(job.description);

  const nonEngTitle = NON_ENG.test(titleLower)
    || (/ადმინისტრატორ/i.test(title) && !/\bIT\b|სისტემ|სერვერ|network|მონაცემ|პროგრამულ/i.test(title));
  const family = roleFamily(titleLower);
  const hits = skillHits(hay);
  const coreHits = hits.filter((h) => h.core);
  const titleStack = hits.some((h) => h.core && h.re.test(title));
  const descEng = coreHits.length >= 2 && /\b(engineers?|developers?|software|backend|frontend|api|platform)\b/i.test(hay);
  const isEng = !nonEngTitle && (family !== 'none' || descEng);

  const senior = SENIOR.test(titleLower);
  const intern = INTERN.test(titleLower);
  const junior = JUNIOR.test(titleLower);
  const phdAsked = /\b(?:msc|m\.?sc\.?)\s*\/\s*ph\.?d\b|\bph\.?d\.?\s+(?:is\s+)?(?:required|mandatory|only)\b|\bdoctorate\s+(?:required|only)\b/i.test(`${title} ${job.description || ''}`);

  const explicitYears = requiredYears(`${title}. ${job.description || ''}`);
  const reqYears = explicitYears ?? titleYears(titleLower);
  const maxYears = config.maxRequiredYears ?? 3;
  const yearsBad = reqYears != null && reqYears > maxYears;

  const mismatchTitle = MISMATCH_STACK.test(titleLower) && !titleStack;
  const stackMismatch = mismatchTitle;

  const locs = locationSignals(loc, titleLower);
  const authBad = AUTH.test(hay);
  const locationBad = !manual && (locs.bad || (authBad && /\bmust be based in\b/i.test(hay)));
  const wideloc = locs.wide || (!locs.specific && /\bremote\b/i.test(locs.raw));
  const georgiaOk = wideloc || locs.tbilisi || !locs.specific;

  const partTime = /part-time|part time|contract|contractor|freelance|fractional|20 hours|10-20|15-20|hourly/i.test(`${job.job_type || ''} ${title} ${job.description || ''}`);
  const contract = /contract|freelance|fractional/i.test(`${job.job_type || ''} ${title} ${job.description || ''}`);

  const domain = /\b(igaming|sportsbook|betting|odds|casino|sports betting)\b/i.test(hay)
    ? { points: 5, label: 'iGaming domain' }
    : /\b(saas|fintech|developer tool|devtool|marketplace|b2b|payments?)\b/i.test(hay)
      ? { points: 3, label: 'SaaS / product domain' }
      : { points: 0, label: '' };

  // Role fit
  let rolePoints = ROLE_POINTS[family] ?? 0;
  if (family === 'backend' || family === 'fullstack' || family === 'generic') {
    if (titleStack) rolePoints += 3;
    if (junior) rolePoints += 2;
    else if (MID.test(titleLower)) rolePoints += 1;
    if (/\b(founding|product)\b/i.test(titleLower)) rolePoints += 1;
  }
  if (stackMismatch) rolePoints -= 12;
  rolePoints = clamp(rolePoints, 0, 22);

  const skillPoints = Math.min(hits.reduce((n, h) => n + h.weight, 0), 28);

  let expPoints;
  if (senior) expPoints = 0;
  else if (reqYears == null) expPoints = junior ? 15 : 10;
  else if (reqYears <= 2) expPoints = 15;
  else if (reqYears === 3) expPoints = 10;
  else if (reqYears === 4) expPoints = 3;
  else expPoints = 0;

  const fit = clamp(rolePoints + skillPoints + expPoints + domain.points, 0, 70);

  // Eligibility
  const locPoints = locationBad ? 0 : locs.wide ? 10 : locs.tbilisi ? 10 : /\bremote\b/i.test(locs.raw) ? 9 : 6;
  const tzPoints = /\b(europe|emea|eu|cet|gmt\s*\+?\s*[2-6]|remote|worldwide|anywhere|global|tbilisi|georgia)\b/i.test(locs.raw) ? 3 : 1;
  const langPoints = /\benglish\b/i.test(hay) ? 2 : (isGeorgia && language === 'ka' ? 2 : 1);
  const eligibility = clamp(locPoints + tzPoints + langPoints, 0, 15);

  // Money
  const floor = config.minSalary || 1500;
  let money = 4;
  let belowFloor = false;
  if (salary) {
    if (salary.maxMonthly >= floor * 3) money = 8;
    else if (salary.maxMonthly >= floor * 2) money = 7;
    else if (salary.maxMonthly >= floor * 1.5) money = 6;
    else if (salary.maxMonthly >= floor) money = 5;
    else { money = 0; belowFloor = true; }
  }
  if (partTime) money = clamp(money + 1, 0, 8);

  // Freshness
  const parsed = Date.parse(job.date);
  const age = Number.isFinite(parsed) ? daysAgo(job.date) : 999;
  const fresh = !Number.isFinite(parsed) ? 3 : age <= 2 ? 7 : age <= 5 ? 6 : age <= 7 ? 5 : age <= 14 ? 4 : age <= 30 ? 2 : 1;

  const score = clamp(rolePoints + skillPoints + expPoints + domain.points + eligibility + money + fresh, 0, 100);

  // Warnings and shortlist blockers
  const warnings = [];
  const blockers = [];

  if (!isEng) blockers.push('Not an engineering role');
  if (senior) { warnings.push('Senior title'); blockers.push('Senior/lead title'); }
  if (intern) { warnings.push('Internship'); blockers.push('Internship'); }
  if (yearsBad) { warnings.push(`${reqYears}+ years required`); blockers.push(`${reqYears}+ years required`); }
  else if (reqYears === 3) { warnings.push('3 years asked'); blockers.push('3 years asked'); }
  if (locationBad) { warnings.push('Location restriction'); blockers.push('Location restricted'); }
  else if (locs.only && !georgiaOk) { warnings.push('Location restriction'); blockers.push('Location restricted'); }
  if (authBad) { warnings.push('Work authorization restriction'); blockers.push('Work authorization restricted'); }
  if (belowFloor) warnings.push(`Salary below $${floor.toLocaleString()}/mo floor`);
  if (stackMismatch) { warnings.push('Stack mismatch'); blockers.push('Different stack'); }
  if (phdAsked) { warnings.push('MSc/PhD asked'); blockers.push('MSc/PhD requirement'); }
  if (language !== 'en' && !(isGeorgia && language === 'ka')) { warnings.push(`Non-English description (${language})`); blockers.push('Non-English description'); }
  if (!salary) warnings.push('No salary listed');
  if (!hits.length) warnings.push('Low skill overlap');
  else if (hits.length < 2 && !isGeorgia) warnings.push('Thin skill overlap');
  if (age > 30) warnings.push('Stale (30d+)');

  const allowedLanguage = language === 'en' || (isGeorgia && language === 'ka');
  const minSkills = isGeorgia ? 0 : 2;
  const targetRoles = new Set(['backend', 'fullstack', 'ai', 'generic', 'frontend', 'dataeng', 'devops', 'qa']);
  const targetRole = targetRoles.has(family) && (family !== 'generic' || coreHits.length >= 1 || titleStack);
  if (hits.length < minSkills) blockers.push('Thin skill overlap');
  if (!targetRole) blockers.push('Not a target software role');
  if (belowFloor) blockers.push('Below salary floor');
  if (!allowedLanguage) blockers.push('Language mismatch');

  const shortlistScore = isGeorgia ? (config.shortlistScoreGeorgia ?? 36) : (config.shortlistScore ?? 68);
  if (score < shortlistScore) blockers.push(`Score ${score} below ${shortlistScore}`);

  const hardFail = !manual && (!isEng || senior || intern || yearsBad || locationBad || authBad || belowFloor);
  const softFail = !manual && !isGeorgia && hits.length < 2;
  const shortlist = !hardFail
    && !softFail
    && !senior
    && !intern
    && !yearsBad
    && !locationBad
    && !authBad
    && !belowFloor
    && !stackMismatch
    && !phdAsked
    && allowedLanguage
    && (reqYears == null || reqYears <= 2)
    && hits.length >= minSkills
    && (isGeorgia || coreHits.length >= 1 || titleStack)
    && targetRole
    && score >= shortlistScore;

  const reasons = [];
  if (hits.length) reasons.push(hits.slice(0, 4).map((h) => h.name).join(' · '));
  if (reqYears != null && reqYears <= 2) reasons.push('Junior-friendly (≤2 yrs)');
  if (isGeorgia) reasons.push('Tbilisi / Georgia');
  else if (locs.wide) reasons.push(/worldwide|anywhere|global/i.test(locs.raw) ? 'Worldwide' : 'EU / EMEA');
  else if (/\bremote\b/i.test(locs.raw) || !locs.specific) reasons.push('Remote');
  if (domain.label) reasons.push(domain.label);
  if (age <= 7) reasons.push(`Fresh (${age}d)`);
  if (salary) reasons.push(`~$${Math.round(salary.maxMonthly / 100) / 10}k/mo`);
  if (titleStack) reasons.push('Title stack match');

  return {
    score,
    fit,
    eligibility,
    money,
    speed: fresh,
    authBad,
    breakdown: {
      fit: [
        { label: 'Role', points: rolePoints, max: 22 },
        { label: 'Skills', points: skillPoints, max: 28 },
        { label: 'Experience', points: expPoints, max: 15 },
        { label: 'Domain', points: domain.points, max: 5 },
      ],
      eligibility: [
        { label: 'Location', points: locPoints, max: 10 },
        { label: 'Timezone', points: tzPoints, max: 3 },
        { label: 'Language', points: langPoints, max: 2 },
      ],
      money: [{ label: 'Compensation', points: money, max: 8 }],
      speed: [{ label: 'Freshness', points: fresh, max: 7 }],
    },
    isEng,
    isGeorgia,
    language,
    intern,
    reqYears,
    partTime,
    contract,
    stackMismatch,
    roleFamily: family,
    salaryInfo: salary,
    belowFloor,
    locationBad,
    senior,
    yearsBad,
    skills: hits.map((h) => h.name),
    coreSkills: coreHits.map((h) => h.name),
    reasons,
    warnings: [...new Set(warnings)],
    blockers: [...new Set(blockers)],
    eligible: !hardFail && !softFail,
    curated: !hardFail && !softFail,
    shortlist,
    manual,
  };
}

export function scoreJobs(jobs, config) {
  return jobs
    .map((job) => ({ ...job, ...evaluate(job, config) }))
    .filter((job) => job.isEng || job.intern)
    .sort((a, b) => b.score - a.score || daysAgo(a.date) - daysAgo(b.date));
}

export function rankJobs(jobs, config) {
  return scoreJobs(jobs, config).filter((job) => job.curated);
}
