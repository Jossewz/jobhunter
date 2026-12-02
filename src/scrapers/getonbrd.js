import * as cheerio from 'cheerio';
import { SEARCH_DEFINITIONS, config } from '../config.js';
import { buildShortSummary, extractExperienceFromText } from './details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function htmlToPlain(html) {
  if (!html) return '';
  return cheerio.load(String(html))('body').text().replace(/\s+/g, ' ').trim();
}

function formatAgeFromUnix(unixSec) {
  const sec = Number(unixSec);
  if (!Number.isFinite(sec) || sec <= 0) return { ageHours: null, publishedText: 'Reciente' };
  const ageHours = Math.max(0, Math.round(((Date.now() - sec * 1000) / (3600 * 1000)) * 10) / 10);
  if (ageHours < 1) return { ageHours, publishedText: `Hace ${Math.max(1, Math.round(ageHours * 60))} minutos` };
  if (ageHours < 24) {
    const h = Math.round(ageHours);
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

function toStringList(val) {
  if (!val) return [];
  const raw = Array.isArray(val)
    ? val
    : Array.isArray(val.data)
      ? val.data
      : typeof val === 'string'
        ? [val]
        : [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        return String(item.attributes?.name || item.name || item.id || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

function isEligibleFromColombia(attrs) {
  const countries = toStringList(attrs.countries).map((c) => c.toLowerCase());
  const cities = toStringList(attrs.location_cities).map((c) => c.toLowerCase());
  const zone = String(attrs.remote_zone || '').toLowerCase();

  if (cities.some((c) => c.includes('cartagena'))) return true;
  if (!attrs.remote) return false;

  if (
    countries.some(
      (c) =>
        c.includes('colombia') ||
        c.includes('remote') ||
        c.includes('remoto') ||
        c.includes('latam') ||
        c.includes('latin america') ||
        c.includes('anywhere')
    )
  ) {
    return true;
  }
  if (
    !zone ||
    zone.includes('colombia') ||
    zone.includes('latam') ||
    zone.includes('latin america') ||
    zone.includes('americas') ||
    zone.includes('anywhere')
  ) {
    return (
      countries.length === 0 ||
      countries.some((c) => c.includes('remote') || c.includes('remoto') || c.includes('colombia'))
    );
  }
  return false;
}

function formatUsdSalary(minSal, maxSal) {
  const min = Number(minSal);
  const max = Number(maxSal);
  if (Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0) {
    return `USD $${min.toLocaleString('en-US')} - $${max.toLocaleString('en-US')}`;
  }
  if (Number.isFinite(min) && min > 0) return `USD $${min.toLocaleString('en-US')}+`;
  if (Number.isFinite(max) && max > 0) return `Hasta USD $${max.toLocaleString('en-US')}`;
  return '';
}

export async function scrapeGetonbrd() {
  const { apiUrl, queries } = SEARCH_DEFINITIONS.getonbrd;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  for (const query of queries) {
    const url = `${apiUrl}?query=${encodeURIComponent(query)}&per_page=20&page=1&expand=${encodeURIComponent('["company","seniority"]')}`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Get on Board HTTP ${res.status} en "${query}"`);
        await sleep(500);
        continue;
      }

      const json = await res.json();
      const items = json?.data || [];

      for (const item of items) {
        const externalId = String(item.id || '').trim();
        const attrs = item.attributes || {};
        const title = String(attrs.title || '').trim();
        if (!externalId || !title || seenIds.has(externalId)) continue;

        if (!isEligibleFromColombia(attrs)) continue;

        const { ageHours, publishedText } = formatAgeFromUnix(attrs.published_at);
        if (ageHours !== null && ageHours > maxAgeHours) continue;

        const descPlain = htmlToPlain(attrs.description);
        const funcsPlain = htmlToPlain(attrs.functions);
        const combinedDesc = [descPlain, funcsPlain].filter(Boolean).join(' ');

        const company =
          attrs.company?.data?.attributes?.name ||
          'Empresa en Get on Board';
        const seniority = String(attrs.seniority?.data?.attributes?.name || '').trim();
        const cities = toStringList(attrs.location_cities).join(', ');
        const location = cities || (attrs.remote ? 'Remoto (Colombia / LATAM)' : 'Colombia');
        const modality = attrs.remote ? 'Remoto' : (attrs.modality || 'Presencial / híbrido');
        const salary = formatUsdSalary(attrs.min_salary, attrs.max_salary);
        const applicantsCount =
          Number.isFinite(Number(attrs.applications_count))
            ? Number(attrs.applications_count)
            : null;
        const experience = extractExperienceFromText(combinedDesc);
        const summary = buildShortSummary(combinedDesc);
        const publicUrl =
          item.links?.public_url ||
          `https://www.getonbrd.com/jobs/${encodeURIComponent(externalId)}`;

        seenIds.add(externalId);
        jobs.push({
          portal: 'getonbrd',
          external_id: externalId,
          title,
          company,
          location,
          modality,
          salary,
          publishedText,
          ageHours,
          summary,
          experience,
          applicantsCount,
          url: publicUrl,
          seniority,
          searchScope: 'remoto',
          allowRemoteInCartagenaMode: true,
          snippet: combinedDesc.slice(0, 600),
        });
      }
    } catch (err) {
      warnings.push(`Get on Board error ("${query}"): ${err.message}`);
    }
    await sleep(400);
  }

  return { jobs, warnings };
}
