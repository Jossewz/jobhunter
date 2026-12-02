import * as cheerio from 'cheerio';
import { extractApplicantsCount, normalizeText } from '../matcher.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts explicit Spanish/English experience requirements from offer text.
 */
export function extractExperienceFromText(text) {
  const raw = cleanText(text);
  if (!raw) return null;
  const norm = normalizeText(raw);

  if (
    norm.includes('sin experiencia') ||
    norm.includes('no requiere experiencia') ||
    norm.includes('no se requiere experiencia')
  ) {
    return 'Sin experiencia';
  }

  if (norm.includes('menos de 1 ano de experiencia') || norm.includes('menos de un ano de experiencia')) {
    return 'Menos de 1 año de experiencia';
  }

  // Case 1: "Experiencia mínima de 6 meses", "Experiencia profesional mínima de 3 años", "Experiencia de 1 a 2 años"
  let m = norm.match(
    /experiencia(?:\s+[a-z]+){0,3}\s+(?:de\s+)?(?:al menos\s+)?(\d+(?:\s*(?:a|-|y)\s*\d+)?\s*(?:anos|ano|meses|mes))/,
  );
  if (m) {
    const qty = m[1].replace(/\banos\b/g, 'años').replace(/\bano\b/g, 'año');
    return `${qty} de experiencia`;
  }

  // Case 2: "1 año de experiencia", "6 meses de experiencia", "2 a 3 años de experiencia"
  m = norm.match(/(\d+(?:\s*(?:a|-|y)\s*\d+)?\s*(?:anos|ano|meses|mes))\s+de\s+experiencia/);
  if (m) {
    const qty = m[1].replace(/\banos\b/g, 'años').replace(/\bano\b/g, 'año');
    return `${qty} de experiencia`;
  }

  // Case 3: English fallback e.g. "2 years of experience"
  m = norm.match(/(\d+(?:\s*(?:-|to)\s*\d+)?\s*(?:years|year|months|month))\s+(?:of\s+)?experience/);
  if (m) {
    return m[1]
      .replace(/\byears\b/g, 'años')
      .replace(/\byear\b/g, 'año')
      .replace(/\bmonths\b/g, 'meses')
      .replace(/\bmonth\b/g, 'mes') + ' de experiencia';
  }

  return null;
}

/**
 * Converts extracted experience label into minimum numeric years (e.g. 0, 0.5, 1, 3) or null.
 */
export function parseExperienceYears(expText) {
  const norm = normalizeText(expText);
  if (!norm) return null;
  if (norm.includes('sin experiencia') || norm.includes('no requiere')) return 0;
  if (norm.includes('menos de 1 ano') || norm.includes('menos de un ano')) return 0.5;

  let m = norm.match(/(\d+)\s*(?:a|-|y)?\s*\d*\s*(?:meses|mes)/);
  if (m) return Math.round((Number.parseInt(m[1], 10) / 12) * 100) / 100;

  m = norm.match(/(\d+)\s*(?:a|-|y)?\s*\d*\s*(?:anos|ano)/);
  if (m) return Number.parseInt(m[1], 10);

  return null;
}

const TECH_DEGREE_SIGNALS = [
  'ingenieria de sistemas',
  'ingeniero de sistemas',
  'ingenieria en sistemas',
  'ingeniero en sistemas',
  'ingenieria informatica',
  'ingeniero informatico',
  'ingenieria de software',
  'ingeniero de software',
  'desarrollo de software',
  'tecnologo en desarrollo',
  'tecnologia en desarrollo',
  'tecnologo en sistemas',
  'tecnologia en sistemas',
  'analisis y desarrollo de software',
  'adso',
  'adsi',
  'ciencias de la computacion',
  'ciencia de datos',
  'ingenieria de datos',
  'ingenieria telematica',
  'ingenieria en computacion',
  'tecnico en sistemas',
  'sistemas de informacion',
];

const NON_TECH_DEGREE_SIGNALS = [
  'ingenieria industrial',
  'ingeniero industrial',
  'administracion de empresas',
  'administrador de empresas',
  'economia',
  'economista',
  'mercadeo',
  'marketing',
  'contaduria',
  'contador publico',
  'psicologia',
  'derecho',
  'comunicacion social',
  'negocios internacionales',
  'finanzas',
];

/**
 * Validates that if a vacancy explicitly requires a degree, it includes Software / Systems / IT
 * (rejecting vacancies that exclusively require non-tech degrees like Industrial Eng., Economics, or Marketing).
 */
export function checkEducationFit(text) {
  const norm = normalizeText(text);
  if (!norm) return { ok: true, reason: null };

  const mentionsTechDegree = TECH_DEGREE_SIGNALS.some((kw) => norm.includes(kw));
  if (mentionsTechDegree) return { ok: true, reason: null };

  const nonTechMatch = NON_TECH_DEGREE_SIGNALS.find((kw) => norm.includes(kw));
  if (nonTechMatch) {
    return {
      ok: false,
      reason: `Formación fuera de software/sistemas (pide ${nonTechMatch})`,
    };
  }

  return { ok: true, reason: null };
}

/**
 * Builds a concise 1-2 sentence summary up to maxLen characters.
 */
export function buildShortSummary(rawText, maxLen = 280) {
  let text = cleanText(rawText)
    .replace(/^(?:descripci[oó]n\s+de\s+la\s+oferta|descripci[oó]n\s+del\s+cargo|prop[oó]sito\s+del\s+cargo)\s*:?\s*/i, '')
    .trim();
  if (!text) return null;

  // Split cleanly at sentence boundaries without dropping abbreviations like S.A.S.
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  let result = '';
  if (sentences.length > 0) {
    for (const s of sentences) {
      const candidate = result ? `${result} ${s}` : s;
      if (candidate.length <= maxLen) {
        result = candidate;
        if (result.length >= 140) break;
      } else {
        if (!result) result = s;
        break;
      }
    }
  } else {
    result = text;
  }

  if (result.length > maxLen) {
    const sliced = result.slice(0, maxLen - 1);
    const lastSpace = sliced.lastIndexOf(' ');
    result = (lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trimEnd() + '…';
  }

  return result || null;
}

async function fetchComputrabajoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: null };

  const html = await res.text();
  const $ = cheerio.load(html);

  const offerBox = $('div[div-link="oferta"]').first();
  let descEl = offerBox.find('p.mbB').first();
  if (!descEl.length) {
    descEl = offerBox.find('p').first();
  }
  const descClone = descEl.clone();
  descClone.find('br').replaceWith(' ');
  const descText = cleanText(descClone.text());

  let experience = null;
  offerBox.find('ul.disc li').each((_, li) => {
    if (experience) return;
    const itemText = cleanText($(li).text());
    if (/experiencia/i.test(itemText)) {
      const parsed = extractExperienceFromText(itemText);
      if (parsed) {
        experience = parsed;
      }
    }
  });
  if (!experience) {
    experience = extractExperienceFromText(descText);
  }

  const summary = buildShortSummary(descText);
  const fullText = cleanText(offerBox.text());
  const applicantsCount = job.applicantsCount ?? extractApplicantsCount(fullText);
  const educationFit = checkEducationFit(descText);

  return { summary, experience, applicantsCount, educationFit };
}

async function fetchElempleoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: null };

  const html = await res.text();
  const $ = cheerio.load(html);

  const paragraphs = [];
  $('.description-block p').each((_, p) => {
    const pClone = $(p).clone();
    pClone.find('br').replaceWith(' ');
    const pText = cleanText(pClone.text());
    if (pText) paragraphs.push(pText);
  });
  const descText = cleanText(paragraphs.join(' '));

  let experience = null;
  $('.info-label').each((_, el) => {
    if (experience) return;
    const labelText = cleanText($(el).text());
    if (/experiencia/i.test(labelText)) {
      const parentClone = $(el).parent().clone();
      parentClone.find('.info-label').remove();
      const val = cleanText(parentClone.text());
      if (val) {
        const parsed = extractExperienceFromText(val);
        if (parsed) {
          experience = parsed;
        }
      }
    }
  });

  if (!experience) {
    const dlMatch = html.match(/experience\s*:\s*'([^']+)'/i);
    if (dlMatch) {
      experience = extractExperienceFromText(dlMatch[1]);
    }
  }
  if (!experience) {
    experience = extractExperienceFromText(descText);
  }

  const summary = buildShortSummary(descText);
  const applicantsCount = job.applicantsCount ?? extractApplicantsCount($('body').text());
  const educationFit = checkEducationFit(descText);

  return { summary, experience, applicantsCount, educationFit };
}

async function fetchMagnetoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: job.applicantsCount ?? null };

  const html = await res.text();
  const $ = cheerio.load(html);

  let descText = '';
  let experience = null;

  $('script[type="application/ld+json"]').each((_, el) => {
    if (descText) return;
    try {
      const parsed = JSON.parse($(el).text() || '{}');
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const jp = items.find((item) => item?.['@type'] === 'JobPosting');
      if (jp) {
        if (jp.description) {
          descText = cleanText(cheerio.load(String(jp.description))('body').text());
        }
        if (jp.experienceRequirements) {
          const expRaw =
            typeof jp.experienceRequirements === 'string'
              ? jp.experienceRequirements
              : JSON.stringify(jp.experienceRequirements);
          experience = extractExperienceFromText(expRaw);
        }
      }
    } catch {
      // Ignore malformed LD+JSON
    }
  });

  if (!experience && descText) {
    experience = extractExperienceFromText(descText);
  }
  const summary = buildShortSummary(descText);
  const applicantsCount = job.applicantsCount ?? extractApplicantsCount(descText);
  const educationFit = checkEducationFit(descText);

  return { summary, experience, applicantsCount, educationFit };
}

/**
 * Fetches and extracts summary + experience for an accepted job without throwing.
 */
export async function enrichJobDetails(job) {
  try {
    if (job.portal === 'computrabajo') {
      return await fetchComputrabajoDetails(job);
    }
    if (job.portal === 'elempleo') {
      return await fetchElempleoDetails(job);
    }
    if (job.portal === 'magneto') {
      return await fetchMagnetoDetails(job);
    }
    if (
      job.portal === 'mitrabajo' ||
      job.portal === 'spe' ||
      job.portal === 'getonbrd' ||
      job.portal === 'talent'
    ) {
      const raw = job.snippet || job.summary || '';
      return {
        summary: job.summary || buildShortSummary(raw),
        experience: job.experience || extractExperienceFromText(raw),
        applicantsCount: job.applicantsCount ?? null,
        educationFit: checkEducationFit(raw),
      };
    }
    if (job.portal === 'indeed') {
      const snippet = cleanText(job.snippet || '');
      return {
        summary: buildShortSummary(snippet),
        experience: extractExperienceFromText(snippet),
        applicantsCount: job.applicantsCount ?? null,
        educationFit: checkEducationFit(snippet),
      };
    }
    return {
      summary: null,
      experience: null,
      applicantsCount: job.applicantsCount ?? null,
      educationFit: { ok: true, reason: null },
    };
  } catch {
    return {
      summary: null,
      experience: null,
      applicantsCount: job.applicantsCount ?? null,
      educationFit: { ok: true, reason: null },
    };
  }
}
