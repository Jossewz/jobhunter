import * as cheerio from 'cheerio';
import { SEARCH_DEFINITIONS } from '../config.js';
import { extractApplicantsCount } from '../matcher.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function extractIdFromHref(href) {
  const pathOnly = String(href || '').split('?')[0].split('#')[0];
  const match = pathOnly.match(/-(\d+)\/?$/);
  if (match) return match[1];
  return pathOnly.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32);
}

export async function scrapeElempleo() {
  const { baseUrl, queries, scopes } = SEARCH_DEFINITIONS.elempleo;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const scopeDef of scopes) {
    for (const query of queries) {
      const url = `${baseUrl}${scopeDef.path}?trabajo=${encodeURIComponent(query)}`;
      try {
        const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
        if (!res.ok) {
          warnings.push(`ElEmpleo HTTP ${res.status} en "${query}" (${scopeDef.scope})`);
          await sleep(800);
          continue;
        }
        const html = await res.text();
        const $ = cheerio.load(html);

        $('.result-item').each((_, el) => {
          const card = $(el);
          const linkEl = card.find('a.js-offer-title').first();
          const title = cleanText(linkEl.text() || linkEl.attr('title'));
          let href = cleanText(linkEl.attr('href'));
          if (!title || !href) return;

          href = href.split('?')[0].split('#')[0];
          const externalId = extractIdFromHref(href);
          if (!externalId || seenIds.has(externalId)) return;

          const fullUrl = href.startsWith('http') ? href : `${baseUrl}${href}`;
          const company = cleanText(card.find('.js-offer-company').first().text());
          const city = cleanText(card.find('.js-offer-city').first().text());
          const salary = cleanText(card.find('.js-offer-salary').first().text());
          const publishedText = cleanText(card.find('.js-offer-date').first().text());
          let modality = cleanText(card.find('.js-work-modality').first().text()).replace(/^-\s*/, '');
          if (!modality) {
            modality = scopeDef.scope === 'remoto' ? 'Remoto' : 'Presencial / por definir';
          }
          const cardText = cleanText(card.text());
          const applicantsCount = extractApplicantsCount(cardText);

          seenIds.add(externalId);
          jobs.push({
            portal: 'elempleo',
            external_id: externalId,
            title,
            company: company || 'Empresa confidencial',
            location: city || (scopeDef.scope === 'remoto' ? 'Remoto Colombia' : ''),
            modality,
            salary,
            publishedText,
            applicantsCount,
            url: fullUrl,
            searchScope: scopeDef.scope,
            snippet: `${title} ${modality} ${city}`.trim(),
          });
        });
      } catch (err) {
        warnings.push(`ElEmpleo error ("${query}"/${scopeDef.scope}): ${err.message}`);
      }
      await sleep(800);
    }
  }

  return { jobs, warnings };
}
