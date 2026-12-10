import { SEARCH_DEFINITIONS, config } from '../config.js';
import { withBraveContext } from '../browser.js';
import { buildShortSummary, extractExperienceFromText } from './details.js';

function formatMonthsExperience(months, descFallback) {
  const m = Number(months);
  if (!Number.isFinite(m) || m < 0 || m >= 240) {
    return extractExperienceFromText(descFallback);
  }
  if (m === 0) return 'Sin experiencia';
  if (m < 12) return `${m} ${m === 1 ? 'mes' : 'meses'} de experiencia`;
  const years = Math.round((m / 12) * 10) / 10;
  if (years === 1) return '1 año de experiencia';
  return `${years} años de experiencia`;
}

function formatAgeFromIso(dateStr) {
  if (!dateStr) return { ageHours: null, publishedText: 'Reciente' };
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return { ageHours: null, publishedText: 'Reciente' };
  const ageHours = Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
  if (ageHours < 24) {
    const h = Math.max(1, Math.round(ageHours));
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

function normalizePrestador(rawName) {
  const s = String(rawName || '').trim();
  if (!s) return 'SPE Colombia';
  if (/comfenalco.*cartagena/i.test(s)) return 'Comfenalco Cartagena (SPE)';
  if (/sena/i.test(s)) return 'SENA (SPE)';
  return s;
}

export async function scrapeSpe() {
  const { homeUrl, queries } = SEARCH_DEFINITIONS.spe;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  try {
    await withBraveContext(
      async (context) => {
        const page = context.pages()[0] || (await context.newPage());
        await page.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(1500);

        const rawItems = await page.evaluate(async (queryList) => {
          const collected = [];
          const errs = [];
          const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          let consecutiveNetworkFails = 0;

          const fetchPageWithRetry = async (url) => {
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                return await fetch(url);
              } catch (err) {
                if (attempt === 1) throw err;
                await pause(2000);
              }
            }
          };

          for (const item of queryList) {
            if (consecutiveNetworkFails >= 2) break;
            const q = typeof item === 'string' ? item : item.q;
            const maxP = typeof item === 'string' ? 2 : (item.pages || 2);
            for (let p = 1; p <= maxP; p++) {
              try {
                const url = `/backbue/v1//vacantes/resultados?page=${p}&BUSQUEDA=${encodeURIComponent(q)}`;
                const res = await fetchPageWithRetry(url);
                if (!res.ok) {
                  errs.push(`SPE HTTP ${res.status} en "${q}"`);
                  break;
                }
                consecutiveNetworkFails = 0;
                const data = await res.json();
                const list = data?.resultados || [];
                collected.push(...list);
                if (list.length < 10) break;
                await pause(200);
              } catch (err) {
                consecutiveNetworkFails++;
                if (consecutiveNetworkFails === 1) {
                  errs.push(`SPE / Comfenalco temporalmente no disponible (${err.message}); se reintentará en el próximo escaneo.`);
                }
                break;
              }
            }
            await pause(250);
          }
          return { collected, errs };
        }, queries);

        warnings.push(...(rawItems.errs || []));

        for (const item of rawItems.collected || []) {
          const externalId = String(item.CODIGO_VACANTE || '').trim();
          const title = String(item.TITULO_VACANTE || '').trim();
          if (!externalId || !title || seenIds.has(externalId)) continue;

          const municipio = String(item.MUNICIPIO || '').trim();
          const depto = String(item.DEPARTAMENTO || '').trim();
          const location = [municipio, depto].filter(Boolean).join(', ');

          if (config.onlyCartagena && !location.toLowerCase().includes('cartagena')) {
            continue;
          }

          const detalles = Array.isArray(item.DETALLES_PRESTADOR) ? item.DETALLES_PRESTADOR[0] : null;
          const company = normalizePrestador(detalles?.NOMBRE_PRESTADOR);
          const url =
            detalles?.URL_DETALLE_VACANTE ||
            `https://www.buscadordeempleo.gov.co/#/home`;

          const descRaw = String(item.DESCRIPCION_VACANTE || '').trim();
          const { ageHours, publishedText } = formatAgeFromIso(item.FECHA_PUBLICACION);
          const experience = formatMonthsExperience(item.MESES_EXPERIENCIA_CARGO, descRaw);
          const summary = buildShortSummary(descRaw);
          const modality = Number(item.TELETRABAJO) === 1 ? 'Remoto' : 'Presencial / por definir';

          seenIds.add(externalId);
          jobs.push({
            portal: 'spe',
            external_id: externalId,
            title,
            company,
            location,
            modality,
            salary: String(item.RANGO_SALARIAL || '').trim(),
            publishedText,
            ageHours,
            summary,
            experience,
            applicantsCount: null,
            url,
            searchScope: 'cartagena',
            snippet: descRaw,
          });
        }
      },
      { headless: true },
    );
  } catch (err) {
    warnings.push(`SPE error: ${err.message}`);
  }

  return { jobs, warnings };
}
