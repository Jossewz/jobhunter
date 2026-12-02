import { SEARCH_DEFINITIONS } from '../config.js';
import { detectHumanChallenge, withBraveContext } from '../browser.js';
import { extractApplicantsCount } from '../matcher.js';

export async function scrapeIndeed() {
  const { baseUrl, queries, scopes } = SEARCH_DEFINITIONS.indeed;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  try {
    await withBraveContext(async (context) => {
      const page = context.pages()[0] || (await context.newPage());

      for (const scopeDef of scopes) {
        for (const query of queries) {
          const url = `${baseUrl}/jobs?q=${encodeURIComponent(query)}&l=${encodeURIComponent(
            scopeDef.location,
          )}&fromage=3&sort=date`;

          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(1500);

          const challenge = await detectHumanChallenge(page);
          if (challenge.blocked) {
            warnings.push('Indeed solicitó verificación humana — omitido en esta corrida');
            return;
          }

          const extracted = await page.evaluate(() => {
            const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
            const cards = Array.from(document.querySelectorAll('div.job_seen_beacon'));
            return cards.map((card) => {
              const titleLink = card.querySelector('a.jcs-JobTitle');
              const jk =
                titleLink?.getAttribute('data-jk') ||
                card.getAttribute('data-jk') ||
                titleLink?.closest('[data-jk]')?.getAttribute('data-jk') ||
                '';
              const title = clean(titleLink?.textContent || '');
              const href = titleLink?.getAttribute('href') || '';
              const company = clean(
                card.querySelector('[data-testid="company-name"]')?.textContent || '',
              );
              const location = clean(
                card.querySelector('[data-testid="text-location"]')?.textContent || '',
              );
              const salary = clean(
                card.querySelector('.salary-snippet-container')?.textContent || '',
              );
              const dateText = clean(
                card.querySelector('[data-testid="myJobsStateDate"], .date')?.textContent || '',
              );
              const snippet = clean(card.querySelector('.job-snippet, .underShelfFooter')?.textContent || '');
              const fullCardText = clean(card.textContent || '');
              return { jk, title, href, company, location, salary, dateText, snippet, fullCardText };
            });
          });

          for (const item of extracted) {
            const externalId = item.jk;
            if (!externalId || !item.title || seenIds.has(externalId)) continue;
            seenIds.add(externalId);

            const fullUrl = item.href.startsWith('http')
              ? item.href
              : `${baseUrl}/viewjob?jk=${encodeURIComponent(externalId)}`;

            const combined = `${item.title} ${item.location} ${item.snippet}`.toLowerCase();
            const modality =
              combined.includes('remoto') || scopeDef.scope === 'remoto'
                ? 'Remoto'
                : combined.includes('híbrido') || combined.includes('hibrido')
                  ? 'Híbrido'
                  : 'Presencial / por definir';
            const applicantsCount = extractApplicantsCount(item.fullCardText);

            jobs.push({
              portal: 'indeed',
              external_id: externalId,
              title: item.title,
              company: item.company || 'Empresa en Indeed',
              location: item.location || scopeDef.location,
              modality,
              salary: item.salary,
              publishedText: item.dateText || 'Reciente',
              applicantsCount,
              url: fullUrl,
              searchScope: scopeDef.scope,
              snippet: item.snippet,
            });
          }

          await page.waitForTimeout(1000);
        }
      }
    });
  } catch (err) {
    warnings.push(`Indeed error: ${err.message}`);
  }

  return { jobs, warnings };
}
