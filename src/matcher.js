import { config } from './config.js';

/**
 * Normalizes text by lowercasing and removing diacritics.
 */
export function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasKeyword(normalizedText, keyword) {
  const normKw = normalizeText(keyword);
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normKw)}(?:$|[^a-z0-9])`, 'i');
  return pattern.test(normalizedText);
}

const SPANISH_MONTHS = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

/**
 * Parses relative Spanish/English publication age strings into approximate hours.
 */
export function parsePublishedAgeHours(publishedText, now = new Date()) {
  const norm = normalizeText(publishedText);
  if (!norm) return null;

  if (
    norm.includes('recien') ||
    norm.includes('hoy') ||
    norm.includes('just posted') ||
    norm.includes('today') ||
    norm.includes('hace un momento')
  ) {
    return 0.5;
  }

  let m = norm.match(/(?:hace\s+)?(\d+)\s*(?:min|minuto|minutos|minute|minutes)/);
  if (m) return Math.max(0.1, Number.parseInt(m[1], 10) / 60);

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:hora|horas|hour|hours|hr|hrs)/);
  if (m) return Number.parseInt(m[1], 10);

  if (norm === 'ayer' || norm.includes('ayer') || norm.includes('yesterday')) {
    return 24;
  }

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:dia|dias|day|days)/);
  if (m) return Number.parseInt(m[1], 10) * 24;

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:semana|semanas|week|weeks)/);
  if (m) return Number.parseInt(m[1], 10) * 7 * 24;

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:mes|meses|month|months)/);
  if (m) return Number.parseInt(m[1], 10) * 30 * 24;

  m = norm.match(/(\d{1,2})\s+de\s+([a-z]+)/);
  if (m && Object.prototype.hasOwnProperty.call(SPANISH_MONTHS, m[2])) {
    const day = Number.parseInt(m[1], 10);
    const month = SPANISH_MONTHS[m[2]];
    let year = now.getFullYear();
    let date = new Date(year, month, day, 12, 0, 0);
    if (date.getTime() - now.getTime() > 24 * 3600 * 1000) {
      year -= 1;
      date = new Date(year, month, day, 12, 0, 0);
    }
    const diffHours = Math.max(0, (now.getTime() - date.getTime()) / (3600 * 1000));
    return Math.round(diffHours * 10) / 10;
  }

  return null;
}

/**
 * Extracts applicant count when visibly exposed in portal text; returns null otherwise.
 */
export function extractApplicantsCount(text) {
  const norm = normalizeText(text);
  if (!norm) return null;

  let m = norm.match(/(?:mas de|more than|>|\+)\s*(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|applicants?)/);
  if (m) return Number.parseInt(m[1], 10) + 1;

  m = norm.match(/(?:menos de|fewer than|less than|<)\s*(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|applicants?)/);
  if (m) return Math.max(0, Number.parseInt(m[1], 10) - 1);

  m = norm.match(/(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|applicants?)/);
  if (m) return Number.parseInt(m[1], 10);

  return null;
}

const STRICT_NOISE_TITLES = [
  'desarrollador de marca',
  'desarrolladora de marca',
  'desarrollador de negocios',
  'desarrolladora de negocios',
  'business developer',
  'desarrollador de variedades',
  'desarrolladora de variedades',
  'asesor comercial',
  'asesora comercial',
  'con moto',
];

const NOISE_KEYWORDS = [
  'seguros',
  'sales promoter',
  'asesor comercial',
  'vendedor',
  'impulsador',
  'cajero',
  'conductor',
  'vigilante',
  'enfermer',
  'odontolog',
  'psicolog',
  'mercaderista',
  'mesero',
  'cocinero',
  'auxiliar contable',
  'auxiliar administrativo',
  'call center',
  'cobranza',
  'bodega',
  'operario de produccion',
  'coordinador de calidad',
  'sistema de gestion de calidad',
  'sst',
  'hseq',
  'trade marketing',
  'comercial',
  'asesor',
  'asesora',
  'b2b',
  'ventas',
  'atencion al cliente',
  'servicio al cliente',
  'mecanico',
  'mecanica',
  'automotriz',
  'electricista',
  'electromecanic',
  'soldador',
  'plomero',
  'carpintero',
  'albanil',
  'operario',
  'tecnico de mantenimiento',
  'mantenimiento',
  'refrigeracion',
  'mensajero',
  'domiciliario',
  'recepcionista',
  'secretaria',
  'facturador',
  'cartera',
  'contador',
  'contabilidad',
  'abogado',
  'juridic',
  'logistica',
  'almacenista',
  'bodeguero',
  'auxiliar de cocina',
  'panadero',
  'barista',
  'camarero',
  'medico',
  'farmaceutic',
  'regente',
  'fisioterap',
  'nutricionist',
  'veterinari',
  'disenador grafico',
  'community manager',
  'pauta digital',
  'marketing',
  'mercadeo',
  'recursos humanos',
  'talento humano',
  'nomina',
  'compras',
  'tesoreria',
];

const STRONG_OVERRIDE_KEYWORDS = [
  'desarrollador',
  'software',
  'programador',
  'backend',
  'back-end',
  'fullstack',
  'full stack',
  'auxiliar de sistemas',
  'auxiliar sistemas',
  'base de datos',
  'bases de datos',
  'sql',
  'laravel',
  'java',
  'spring',
  'nestjs',
  'react',
];

const ROLE_KEYWORDS = [
  'desarrollador',
  'desarrollo de software',
  'developer',
  'programador',
  'ingeniero de software',
  'software engineer',
  'full stack',
  'fullstack',
  'backend',
  'back-end',
  'frontend',
  'front-end',
  'web developer',
  'auxiliar de sistemas',
  'auxiliar sistemas',
  'analista de sistemas',
  'analista de datos',
  'analisis de datos',
  'data analyst',
  'auxiliar de datos',
  'ciencia de datos',
  'cientifico de datos',
  'ingeniero de datos',
  'data engineer',
  'auxiliar de base de datos',
  'auxiliar de bases de datos',
  'administrador de base de datos',
  'administrador de bases de datos',
  'gestor de bases de datos',
  'base de datos',
  'bases de datos',
  'modelado de datos',
  'dba',
  'sql developer',
  'ingeniero de sistemas',
  'inteligencia de negocios',
  'business intelligence',
  'analista bi',
  'analista de informacion',
  'sistema de informacion',
  'analista ti',
  'auxiliar ti',
  'qa',
  'tester',
  'automatizacion de pruebas',
  'lider tecnico',
  'tech lead',
];

const STACK_KEYWORDS = [
  'laravel',
  'php',
  'java',
  'spring',
  'node',
  'nodejs',
  'nestjs',
  'typescript',
  'javascript',
  'react',
  'python',
  'postgresql',
  'postgres',
  'mysql',
  'mariadb',
  'mongodb',
  'oracle',
  'sql server',
  'sql',
  'etl',
  'power bi',
  'tableau',
  'looker',
  'excel',
  'docker',
  'git',
  'playwright',
  'api',
  'web',
  'software',
];

const GENERIC_STACK_KEYWORDS = new Set(['excel', 'web', 'software', 'api']);

const JUNIOR_KEYWORDS = [
  'junior',
  'jr',
  'trainee',
  'practicante',
  'pasante',
  'tecnologo',
  'auxiliar',
  'sin experiencia',
];

const SENIOR_KEYWORDS = [
  'senior',
  'sr',
  'staff',
  'principal',
  'arquitecto',
  'architect',
  'head of',
  'cto',
];

const SENIOR_LEVEL_META = ['senior', 'expert', 'staff', 'principal', 'director', 'manager'];

function isSeniorRole(titleNorm, seniorityNorm) {
  if (seniorityNorm) {
    const cleanSen = seniorityNorm.replace(/\bsemi[\s-]*senior\b/g, '').trim();
    if (SENIOR_LEVEL_META.some((kw) => hasKeyword(cleanSen, kw))) {
      return `Rol senior (${seniorityNorm})`;
    }
  }

  // Strip "semi senior" / "semi-senior" before checking standalone "senior"
  const titleWithoutSemi = titleNorm.replace(/\bsemi[\s-]*senior\b/g, ' ').replace(/\s+/g, ' ').trim();
  const matched = SENIOR_KEYWORDS.find((kw) => hasKeyword(titleWithoutSemi, kw));
  if (matched) {
    return `Rol senior (${matched})`;
  }
  return null;
}

const REMOTE_INDICATORS = [
  'remoto',
  'teletrabajo',
  'home office',
  'desde casa',
  '100% remoto',
];

const OTHER_CITIES = [
  'bogota',
  'medellin',
  'cali',
  'barranquilla',
  'bucaramanga',
  'pereira',
  'manizales',
  'cucuta',
  'ibague',
  'santa marta',
  'sincelejo',
  'monteria',
  'villavicencio',
  'neiva',
  'pasto',
  'armenia',
  'valledupar',
  'tunja',
  'popayan',
  'envigado',
  'itagui',
  'sabaneta',
  'chia',
  'soacha',
];

function validateLocation(job, titleNorm, locNorm, modNorm, snippetNorm) {
  const isCartagena = locNorm.includes('cartagena') || titleNorm.includes('cartagena');
  const mentionsOtherCityInLoc = OTHER_CITIES.some((city) => locNorm.includes(city));

  if (config.onlyCartagena && !job.allowRemoteInCartagenaMode) {
    if (mentionsOtherCityInLoc && !isCartagena) {
      return { ok: false, reason: `Fuera de Cartagena de Indias (${job.location})` };
    }
    if (!isCartagena) {
      return { ok: false, reason: `Fuera de Cartagena de Indias (${job.location || 'sin ubicación'})` };
    }
    return { ok: true };
  }

  const combined = `${titleNorm} ${locNorm} ${modNorm} ${snippetNorm}`;
  const isBolivar = locNorm.includes('bolivar');
  const isExplicitRemote = REMOTE_INDICATORS.some((ind) => combined.includes(ind));
  const explicitOtherOnsite = OTHER_CITIES.some(
    (city) =>
      combined.includes(`presencial en ${city}`) ||
      combined.includes(`sede ${city}`) ||
      combined.includes(`en ${city} presencial`),
  );

  if (explicitOtherOnsite && !isCartagena && !isExplicitRemote) {
    return { ok: false, reason: 'Otra ciudad presencial' };
  }
  if (isCartagena || isBolivar || isExplicitRemote) {
    if (explicitOtherOnsite && !isCartagena) {
      return { ok: false, reason: 'Presencial en otra ciudad' };
    }
    return { ok: true };
  }
  if (job.searchScope === 'remoto') {
    return explicitOtherOnsite ? { ok: false, reason: 'Presencial en otra ciudad' } : { ok: true };
  }
  if (mentionsOtherCityInLoc) {
    return { ok: false, reason: `Ubicación fuera de Cartagena/Remoto (${job.location})` };
  }

  return { ok: false, reason: `Sin ubicación Cartagena o Remoto (${job.location || 'vacía'})` };
}

/**
 * Evaluates a scraped job for noise exclusion, Cartagena location, publication age,
 * applicant count (when exposed), and CV relevance score.
 */
export function evaluateJob(job, minScore = config.minMatchScore) {
  const titleNorm = normalizeText(job.title);
  const locNorm = normalizeText(job.location);
  const modNorm = normalizeText(job.modality);
  const snippetNorm = normalizeText(job.snippet || '');
  const titleAndSnippet = `${titleNorm} ${snippetNorm}`.trim();

  // 1. Noise check
  if (STRICT_NOISE_TITLES.some((kw) => titleNorm.includes(kw))) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [],
      ageHours: null,
      applicantsCount: null,
      rejectReason: 'Rol comercial/marca no técnico',
    };
  }

  const hasNoise = NOISE_KEYWORDS.some((kw) => titleNorm.includes(normalizeText(kw)));
  const hasStrongOverride = STRONG_OVERRIDE_KEYWORDS.some((kw) => hasKeyword(titleNorm, kw));

  if (hasNoise && !hasStrongOverride) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [],
      ageHours: null,
      applicantsCount: null,
      rejectReason: 'Rol no técnico / ruido comercial o administrativo',
    };
  }

  // 1b. Seniority check (discard Senior / Lead / Staff / Principal / Architect roles)
  const seniorityNorm = normalizeText(job.seniority || '');
  const seniorRejectReason = isSeniorRole(titleNorm, seniorityNorm);
  if (seniorRejectReason) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [],
      ageHours: null,
      applicantsCount: null,
      rejectReason: seniorRejectReason,
    };
  }

  // 2. Location check
  const locResult = validateLocation(job, titleNorm, locNorm, modNorm, snippetNorm);
  if (!locResult.ok) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [],
      ageHours: null,
      applicantsCount: null,
      rejectReason: locResult.reason,
    };
  }

  // 3. Publication age check
  const ageHours =
    job.ageHours !== undefined && job.ageHours !== null
      ? Number(job.ageHours)
      : parsePublishedAgeHours(job.publishedText);

  if (ageHours !== null) {
    if (config.strictUnder24h && ageHours >= config.preferUnderHours) {
      return {
        accepted: false,
        score: 0,
        matchedKeywords: [],
        ageHours,
        applicantsCount: null,
        rejectReason: `Más de ${config.preferUnderHours}h (${job.publishedText})`,
      };
    }
    if (ageHours > config.maxAgeDays * 24) {
      return {
        accepted: false,
        score: 0,
        matchedKeywords: [],
        ageHours,
        applicantsCount: null,
        rejectReason: `Oferta antigua (> ${config.maxAgeDays} días)`,
      };
    }
  }

  // 4. Applicant count check (omitted silently when portal does not show it)
  const applicantsCount =
    job.applicantsCount !== undefined && job.applicantsCount !== null
      ? Number(job.applicantsCount)
      : extractApplicantsCount(`${job.snippet || ''} ${job.publishedText || ''}`);

  if (applicantsCount !== null && config.strictMaxApplicants && applicantsCount > config.maxApplicants) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [],
      ageHours,
      applicantsCount,
      rejectReason: `Más de ${config.maxApplicants} postulantes (${applicantsCount})`,
    };
  }

  // 5. Scoring
  let score = 0;
  const matchedKeywords = [];

  let roleHit = false;
  for (const kw of ROLE_KEYWORDS) {
    if (hasKeyword(titleNorm, kw)) {
      if (!roleHit) {
        score += 40;
        roleHit = true;
      }
      matchedKeywords.push(kw);
    }
  }

  let stackPoints = 0;
  let concreteStackHit = false;
  for (const kw of STACK_KEYWORDS) {
    if (hasKeyword(titleAndSnippet, kw)) {
      matchedKeywords.push(kw);
      if (!GENERIC_STACK_KEYWORDS.has(kw)) {
        concreteStackHit = true;
      }
      if (stackPoints < 60) {
        stackPoints += 15;
      }
    }
  }
  score += stackPoints;

  if (!roleHit && !concreteStackHit) {
    return {
      accepted: false,
      score: 0,
      matchedKeywords: [...new Set(matchedKeywords)],
      ageHours,
      applicantsCount,
      rejectReason: 'Sin rol ni stack técnico concreto',
    };
  }

  let juniorHit = false;
  for (const kw of JUNIOR_KEYWORDS) {
    if (hasKeyword(titleAndSnippet, kw)) {
      matchedKeywords.push(kw);
      if (!juniorHit) {
        score += 10;
        juniorHit = true;
      }
    }
  }

  if (/\bsemi[\s-]*senior\b|\bssr\b/.test(titleNorm) || /\bsemi[\s-]*senior\b/.test(seniorityNorm)) {
    score -= 10;
  }

  // Only add freshness/applicant bonuses when there is actual role/stack relevance
  if (score >= minScore) {
    if (ageHours !== null) {
      if (ageHours < config.preferUnderHours) {
        score += 25;
        matchedKeywords.push('menos-de-24h');
      } else if (ageHours <= 48) {
        score += 5;
      }
    }

    if (applicantsCount !== null) {
      if (applicantsCount <= config.maxApplicants) {
        score += 20;
        matchedKeywords.push(`<=20-postulantes`);
      } else {
        score -= 25;
      }
    }
  }

  const dedupedKeywords = [...new Set(matchedKeywords)];

  if (score < minScore) {
    return {
      accepted: false,
      score,
      matchedKeywords: dedupedKeywords,
      ageHours,
      applicantsCount,
      rejectReason: `Puntaje bajo (${score} < ${minScore})`,
    };
  }

  return {
    accepted: true,
    score,
    matchedKeywords: dedupedKeywords,
    ageHours,
    applicantsCount,
    rejectReason: null,
  };
}
