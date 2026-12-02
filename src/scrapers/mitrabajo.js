import { SEARCH_DEFINITIONS, config } from '../config.js';
import { buildShortSummary, extractExperienceFromText } from './details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatCopSalary(raw) {
  const num = Number(String(raw || '').replace(/[^\d.]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return '';
  return `$ ${Math.round(num).toLocaleString('es-CO')}`;
}

function formatAgeLabel(ageHours) {
  if (ageHours === null) return 'Reciente';
  if (ageHours < 1) return `Hace ${Math.max(1, Math.round(ageHours * 60))} minutos`;
  if (ageHours < 24) {
    const h = Math.round(ageHours);
    return `Hace ${h} ${h === 1 ? 'hora' : 'horas'}`;
  }
  const d = Math.round(ageHours / 24);
  return `Hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

function computeAgeHours(fechaStr) {
  if (!fechaStr) return null;
  // MiTrabajo timestamps are Colombia local time (UTC-5): "2026-12-01 19:18:50.077830"
  const iso = String(fechaStr).trim().replace(' ', 'T').replace(/\.\d+$/, '') + '-05:00';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
}

export async function scrapeMitrabajo() {
  const { apiUrl, siteUrl, maxPages, perPage } = SEARCH_DEFINITIONS.mitrabajo;
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  for (let page = 1; page <= maxPages; page++) {
    const url = `${apiUrl}?page=${page}&per_page=${perPage}&activa=true`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`MiTrabajo.co HTTP ${res.status} en página ${page}`);
        break;
      }

      const json = await res.json();
      const items = json?.response?.items || [];
      if (items.length === 0) break;

      let reachedOldestLimit = false;
      for (const item of items) {
        const externalId = String(item.id || '').trim();
        const title = String(item.titulo_vacante || item.nombre_cargo_contractual || '').trim();
        if (!externalId || !title || seenIds.has(externalId)) continue;

        const ageHours = computeAgeHours(item.fecha_creacion);
        if (ageHours !== null && ageHours > maxAgeHours) {
          reachedOldestLimit = true;
          continue;
        }

        const location = String(item.ciudad || '').trim();
        if (config.onlyCartagena && !location.toLowerCase().includes('cartagena')) {
          continue;
        }

        const descRaw = [item.funcion_principal, item.requisitos].filter(Boolean).join(' ');
        const experience = item.sin_experiencia
          ? 'Sin experiencia'
          : extractExperienceFromText(descRaw);
        const summary = buildShortSummary(item.funcion_principal || item.requisitos || '');
        const company = String(item.nombre_cliente || '').trim() || 'Empresa en MiTrabajo.co';
        const salary = formatCopSalary(item.salario);
        const publishedText = formatAgeLabel(ageHours);
        const lower = `${title} ${descRaw}`.toLowerCase();
        const modality = lower.includes('remoto')
          ? 'Remoto'
          : lower.includes('híbrido') || lower.includes('hibrido')
            ? 'Híbrido'
            : 'Presencial / por definir';

        seenIds.add(externalId);
        jobs.push({
          portal: 'mitrabajo',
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
          applicantsCount: null,
          url: `${siteUrl}/vacancy/${externalId}`,
          searchScope: 'cartagena',
          snippet: descRaw.slice(0, 300),
        });
      }

      if (reachedOldestLimit) break;
      await sleep(300);
    } catch (err) {
      warnings.push(`MiTrabajo.co error (página ${page}): ${err.message}`);
      break;
    }
  }

  return { jobs, warnings };
}
