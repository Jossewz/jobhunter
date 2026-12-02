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

function detectModality(cardText, scope) {
  const lower = cleanText(cardText).toLowerCase();
  if (lower.includes('remoto') || lower.includes('teletrabajo') || lower.includes('desde casa')) {
    return 'Remoto';
  }
  if (lower.includes('híbrido') || lower.includes('hibrido')) {
    return 'Híbrido';
  }
  return scope === 'remoto' ? 'Remoto' : 'Presencial / por definir';
}

export async function scrapeComputrabajo() {
  const { baseUrl, slugs, scopes } = SEARCH_DEFINITIONS.computrabajo;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const scopeDef of scopes) {
    for (const slug of slugs) {
      const url = `${baseUrl}/trabajo-de-${slug}${scopeDef.suffix}`;
      try {
        const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
        if (!res.ok) {
          warnings.push(`Computrabajo HTTP ${res.status} en ${slug} (${scopeDef.scope})`);
          await sleep(800);
          continue;
        }
        const html = await res.text();
        const $ = cheerio.load(html);

        $('article.box_offer').each((_, el) => {
          const card = $(el);
          const externalId = cleanText(card.attr('data-id') || card.attr('id'));
          if (!externalId || seenIds.has(externalId)) return;

          const appliedTag = card.find('[applied-offer-tag]');
          if (appliedTag.length && !appliedTag.hasClass('hide')) {
            return;
          }

          const linkEl = card.find('a.js-o-link').first();
          const title = cleanText(linkEl.text());
          let href = cleanText(linkEl.attr('href'));
          if (!title || !href) return;

          href = href.split('#')[0];
          const fullUrl = href.startsWith('http') ? href : `${baseUrl}${href}`;

          let company = cleanText(card.find('a[offer-grid-article-company-url]').first().text());
          if (!company) {
            const pCompany = card.find('p.dFlex').first().clone();
            pCompany.find('.star, .fx_none, .icon').remove();
            company = cleanText(pCompany.text());
          }

          const location = cleanText(
            card.find('p.fs16.fc_base:not(.dFlex) span.mr10').first().text(),
          );
          const salary = cleanText(card.find('.i_salary').first().parent().text());
          const publishedText = cleanText(card.find('p.fs13.fc_aux').first().text());
          const cardText = cleanText(card.text());
          const modality = detectModality(cardText, scopeDef.scope);
          const applicantsCount = extractApplicantsCount(cardText);

          seenIds.add(externalId);
          jobs.push({
            portal: 'computrabajo',
            external_id: externalId,
            title,
            company: company || 'Empresa confidencial',
            location: location || (scopeDef.scope === 'remoto' ? 'Remoto Colombia' : ''),
            modality,
            salary,
            publishedText,
            applicantsCount,
            url: fullUrl,
            searchScope: scopeDef.scope,
            snippet: cardText.slice(0, 300),
          });
        });
      } catch (err) {
        warnings.push(`Computrabajo error (${slug}/${scopeDef.scope}): ${err.message}`);
      }
      await sleep(800);
    }
  }

  return { jobs, warnings };
}
