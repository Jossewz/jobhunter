import { config } from './config.js';
import { withBraveContext } from './browser.js';
import { upsertApplication } from './db.js';

const INACTIVE_STATUS_PATTERNS = [
  'vencida',
  'vencido',
  'finalizado',
  'finalizada',
  'cerrado',
  'cerrada',
  'descartad',
  'rechazad',
  'cancelad',
  'expirad',
];

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function isStatusActive(statusText) {
  const lower = cleanText(statusText).toLowerCase();
  if (!lower) return true;
  return !INACTIVE_STATUS_PATTERNS.some((kw) => lower.includes(kw));
}

async function fetchComputrabajoApps(page) {
  const apps = [];
  await page.goto('https://candidato.co.computrabajo.com/candidate/match?st=1', {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
  });
  await page.waitForTimeout(2000);

  let url = page.url().toLowerCase();
  let title = (await page.title().catch(() => '')).toLowerCase();

  if (url.includes('/acceso') || title.includes('403')) {
    await page.goto('https://candidato.co.computrabajo.com/acceso/', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    await page.waitForTimeout(2000);
    if (!page.url().toLowerCase().includes('/acceso')) {
      await page.goto('https://candidato.co.computrabajo.com/candidate/match?st=1', {
        waitUntil: 'domcontentloaded',
        timeout: 25000,
      });
      await page.waitForTimeout(2000);
    }
    url = page.url().toLowerCase();
    title = (await page.title().catch(() => '')).toLowerCase();
  }

  if (url.includes('/acceso') || title.includes('acceso') || title.includes('403')) {
    return { apps, warning: 'Computrabajo: sesión expirada o bloqueada (usa npm run login)' };
  }

  const scraped = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('div[data-match]')).map((box) => {
      const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const matchId = clean(box.getAttribute('data-match'));
      const title = clean(box.querySelector('h1')?.innerText);
      const pBasics = Array.from(box.querySelectorAll('.w60 p.fc_base')).map((p) => clean(p.innerText));
      const company = pBasics[0] || '';
      const location = pBasics[1] || '';
      const status = clean(box.querySelector('.w35 p.fc_link')?.innerText) || 'Postulado';
      const pAux = Array.from(box.querySelectorAll('.w35 p.fc_aux')).map((p) => clean(p.innerText));
      const appliedText = pAux[0] || '';
      const extraInfo = pAux[1] || '';
      const offerUrl = clean(box.querySelector('[data-shortcut-see-offer]')?.getAttribute('data-shortcut-see-offer'));
      const targetUrl = clean(box.getAttribute('data-targeturl'));
      const url = offerUrl || (targetUrl ? `https://candidato.co.computrabajo.com${targetUrl}` : '');
      return { matchId, title, company, location, status, appliedText, extraInfo, url };
    });
  });

  for (const row of scraped) {
    if (!row.title) continue;
    const urlIdMatch = row.url.match(/-([A-F0-9]{20,})(?:[#?]|$)/i);
    const externalId = urlIdMatch ? urlIdMatch[1] : row.matchId || `${row.title}-${row.company}`.slice(0, 64);
    apps.push({
      portal: 'computrabajo',
      externalId,
      title: row.title,
      company: row.company || 'Empresa en Computrabajo',
      location: row.location || '',
      url: row.url || 'https://candidato.co.computrabajo.com/candidate/match?st=1',
      portalStatus: row.status,
      appliedText: row.appliedText,
      extraInfo: row.extraInfo,
      isActive: isStatusActive(row.status),
    });
  }

  return { apps, warning: null };
}

async function fetchElempleoApps(page) {
  const apps = [];
  await page.goto('https://www.elempleo.com/co/estadisticas/mis-procesos/', {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
  });
  await page.waitForTimeout(2000);

  const curUrl = page.url().toLowerCase();
  const bodyLower = await page.evaluate(() => (document.body?.innerText || '').toLowerCase()).catch(() => '');
  if (curUrl.includes('/login') || curUrl.includes('/ingreso') || bodyLower.includes('inicia sesión')) {
    return { apps, warning: 'ElEmpleo: sesión expirada (usa npm run login-elempleo)' };
  }

  const scraped = await page.evaluate(() => {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const rows = [];
    for (const tr of document.querySelectorAll('table tbody tr, table tr')) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 4) continue;
      const titleLink = tds[0].querySelector('a[href]');
      const title = clean(titleLink?.innerText || tds[0].innerText);
      if (!title) continue;
      const offerHref = clean(titleLink?.getAttribute('href'));
      const company = clean(tds[1].innerText);
      const appliedText = clean(tds[2].innerText);
      const status = clean(tds[3].innerText) || 'Postulado';
      const processHref = clean(tr.querySelector('a[href*="estado-de-mi-proceso"]')?.getAttribute('href'));
      rows.push({ title, offerHref, company, appliedText, status, processHref });
    }
    return rows;
  });

  for (const row of scraped) {
    const offerIdMatch = row.offerHref.match(/-(\d+)(?:[/?#]|$)/) || row.processHref.match(/(\d+)$/);
    const externalId = offerIdMatch ? offerIdMatch[1] : `${row.title}-${row.appliedText}`.slice(0, 64);
    const fullUrl = row.processHref
      ? row.processHref.startsWith('http')
        ? row.processHref
        : `https://www.elempleo.com${row.processHref}`
      : row.offerHref;

    apps.push({
      portal: 'elempleo',
      externalId,
      title: row.title,
      company: row.company || 'Empresa en ElEmpleo',
      location: 'Colombia',
      url: fullUrl || 'https://www.elempleo.com/co/estadisticas/mis-procesos/',
      portalStatus: row.status,
      appliedText: row.appliedText,
      extraInfo: '',
      isActive: isStatusActive(row.status),
    });
  }

  return { apps, warning: null };
}

async function fetchGetonbrdApps(page) {
  const apps = [];
  await page.goto('https://www.getonbrd.com/applications', {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
  });
  await page.waitForTimeout(2000);

  const curUrl = page.url().toLowerCase();
  if (curUrl.includes('/login') || curUrl.includes('/sign_in')) {
    return { apps, warning: 'Get on Board: sesión expirada (usa npm run login-getonbrd)' };
  }

  const scraped = await page.evaluate(() => {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const rows = [];
    for (const tr of document.querySelectorAll('table tbody tr, table tr')) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 5) continue;

      const titleAnchor = tds[0].querySelector('a[href]');
      const rawFirstCol = String(tds[0].innerText || '')
        .split('\n')
        .map((x) => clean(x))
        .filter(Boolean);
      const title = rawFirstCol[0] || clean(tds[0].innerText);
      const company = rawFirstCol[1] || 'Empresa en Get on Board';
      if (!title) continue;

      const messagesCount = clean(tds[1].innerText) || '0';
      const status = clean(tds[2].innerText) || 'ENVIADA';
      const location = clean(tds[3]?.innerText || '');
      const salary = clean(tds[4]?.innerText || '');
      const appliedText = clean(tds[5]?.innerText || '');
      const hashHref = clean(titleAnchor?.getAttribute('href') || '');
      const hashIdMatch = hashHref.match(/^#([a-z0-9]+)/i);
      rows.push({
        externalId: hashIdMatch ? hashIdMatch[1] : `${title}-${company}`.slice(0, 64),
        title,
        company,
        messagesCount,
        status,
        location,
        salary,
        appliedText,
      });
    }
    return rows;
  });

  for (const row of scraped) {
    const statusWithMsg =
      Number.parseInt(row.messagesCount, 10) > 0
        ? `${row.status} (${row.messagesCount} msg)`
        : row.status;
    apps.push({
      portal: 'getonbrd',
      externalId: row.externalId,
      title: row.title,
      company: row.company,
      location: row.location,
      url: 'https://www.getonbrd.com/applications',
      portalStatus: statusWithMsg,
      appliedText: row.appliedText,
      extraInfo: [row.salary, `Mensajes: ${row.messagesCount}`].filter(Boolean).join(' · '),
      isActive: isStatusActive(row.status),
    });
  }

  return { apps, warning: null };
}

async function fetchMitrabajoApps(page) {
  const apps = [];
  let apiPayload = null;

  const onResponse = async (res) => {
    const u = res.url();
    if (u.includes('api.mitrabajo.co/portal_vacancy/get_all') && u.includes('only_applied=true')) {
      try {
        apiPayload = await res.json();
      } catch {
        // ignore JSON parse issues
      }
    }
  };
  page.on('response', onResponse);

  try {
    await page.goto('https://mitrabajo.co/candidate?tab=applications', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    await page.waitForTimeout(3000);
  } finally {
    page.off('response', onResponse);
  }

  const curUrl = page.url().toLowerCase();
  if (curUrl.includes('/signin') || curUrl.includes('/login')) {
    return { apps, warning: 'MiTrabajo.co: sesión expirada (usa npm run login)' };
  }

  const items = apiPayload?.response?.items || [];
  for (const item of items) {
    const externalId = String(item.id || '').trim();
    const title = cleanText(item.titulo_vacante || item.nombre_cargo_contractual);
    if (!externalId || !title) continue;
    const status = cleanText(
      item.estado_postulacion || item.estado_proceso || item.estado || 'Postulado',
    );
    apps.push({
      portal: 'mitrabajo',
      externalId,
      title,
      company: cleanText(item.nombre_cliente) || 'Empresa en MiTrabajo.co',
      location: cleanText(item.ciudad),
      url: `https://mitrabajo.co/vacancy/${externalId}`,
      portalStatus: status,
      appliedText: cleanText(item.fecha_postulacion || item.fecha_creacion || ''),
      extraInfo: '',
      isActive: isStatusActive(status),
    });
  }

  return { apps, warning: null };
}

async function fetchMagnetoApps(page) {
  const apps = [];
  let processesPayload = null;

  const onResponse = async (res) => {
    const u = res.url();
    if (u.includes('api.magneto365.com/jobs/v2/my-processes') && !u.includes('/counters')) {
      try {
        processesPayload = await res.json();
      } catch {
        // ignore JSON parse errors
      }
    }
  };
  page.on('response', onResponse);

  try {
    await page.goto('https://web.magneto365.com/profile/processes', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    await page.waitForTimeout(3000);
  } finally {
    page.off('response', onResponse);
  }

  const curUrl = page.url().toLowerCase();
  if (curUrl.includes('iniciar-sesion') || curUrl.includes('/login') || curUrl.includes('/auth')) {
    return { apps, warning: 'Magneto365: sesión expirada (usa npm run login-magneto)' };
  }

  const rows = Array.isArray(processesPayload?.rows)
    ? processesPayload.rows
    : Array.isArray(processesPayload?.data)
      ? processesPayload.data
      : [];

  for (const row of rows) {
    const externalId = String(row.id || row.vacancyId || row.processId || '').trim();
    const title = cleanText(row.title || row.jobTitle || row.vacancyTitle || row.name);
    if (!externalId || !title) continue;
    const company = cleanText(row.companyName || row.company?.name) || 'Empresa en Magneto365';
    const status = cleanText(row.statusName || row.stageName || row.status || 'En proceso');
    const url = row.url || row.slug
      ? row.url || `https://www.magneto365.com/co/empleos/${row.slug}`
      : 'https://web.magneto365.com/profile/processes';

    apps.push({
      portal: 'magneto',
      externalId,
      title,
      company,
      location: cleanText(row.city || row.location || ''),
      url,
      portalStatus: status,
      appliedText: cleanText(row.appliedAt || row.createdAt || ''),
      extraInfo: '',
      isActive: isStatusActive(status),
    });
  }

  return { apps, warning: null };
}

async function checkSpeSessionStatus(page) {
  await page.goto('https://personas.serviciodeempleo.gov.co/', {
    waitUntil: 'domcontentloaded',
    timeout: 20000,
  });
  await page.waitForTimeout(1500);
  const url = page.url().toLowerCase();
  const body = await page.evaluate(() => (document.body?.innerText || '').toLowerCase()).catch(() => '');
  if (url.includes('personas.serviciodeempleo.gov.co') && body.includes('número de documento') && !url.includes('postulante')) {
    return 'SPE / Comfenalco: sesión cerrada por inactividad (usa npm run login-spe si deseas consultarlo)';
  }
  return null;
}

/**
 * Syncs application history and current candidate stages across all authenticated portals.
 * Runs headless-compatible portals silently first, then checks Computrabajo using configured browser mode.
 */
export async function syncApplications({ includeHeadful = true } = {}) {
  const results = [];
  const warnings = [];
  const newApps = [];
  const changes = [];

  const recordApps = (apps) => {
    for (const app of apps) {
      results.push(app);
      const upserted = upsertApplication({ ...app, source: 'portal_sync' });
      if (upserted.isNew && upserted.record) {
        newApps.push(upserted.record);
      } else if (upserted.statusChanged && upserted.record) {
        changes.push({
          record: upserted.record,
          previousStatus: upserted.previousStatus,
        });
      }
    }
  };

  // Phase 1: Portals that work reliably in headless mode (no window popup)
  await withBraveContext(
    async (context) => {
      const page = context.pages()[0] || (await context.newPage());

      const headlessChecks = [
        { enabled: config.enableGetonbrd, name: 'Get on Board', fn: () => fetchGetonbrdApps(page) },
        { enabled: config.enableElempleo, name: 'ElEmpleo', fn: () => fetchElempleoApps(page) },
        { enabled: config.enableMitrabajo, name: 'MiTrabajo.co', fn: () => fetchMitrabajoApps(page) },
        { enabled: config.enableMagneto, name: 'Magneto365', fn: () => fetchMagnetoApps(page) },
      ];

      for (const check of headlessChecks) {
        if (!check.enabled) continue;
        try {
          const res = await check.fn();
          if (res.warning) warnings.push(res.warning);
          recordApps(res.apps);
        } catch (err) {
          warnings.push(`${check.name} tracking error: ${err.message}`);
        }
      }

      if (config.enableSpe) {
        try {
          const speWarn = await checkSpeSessionStatus(page);
          if (speWarn) warnings.push(speWarn);
        } catch (err) {
          warnings.push(`SPE tracking error: ${err.message}`);
        }
      }
    },
    { headless: true },
  );

  // Phase 2: Computrabajo (uses configured HEADLESS_BROWSER mode)
  if (config.enableComputrabajo && includeHeadful) {
    await withBraveContext(async (context) => {
      const page = context.pages()[0] || (await context.newPage());
      try {
        const res = await fetchComputrabajoApps(page);
        if (res.warning) warnings.push(res.warning);
        recordApps(res.apps);
      } catch (err) {
        warnings.push(`Computrabajo tracking error: ${err.message}`);
      }
    });
  }

  return {
    totalSynced: results.length,
    newApps,
    changes,
    warnings,
  };
}
