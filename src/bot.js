import { config } from './config.js';
import {
  countApplications,
  getDb,
  getJobById,
  getKv,
  getLastRunAt,
  getPendingJobs,
  getStats,
  listApplications,
  recordRun,
  setKv,
  updateJobStatus,
  updateManualApplicationStatus,
  upsertApplication,
} from './db.js';
import { runSearch } from './scrapers/index.js';
import { applyToJob } from './applier.js';
import { syncApplications } from './tracker.js';
import {
  answerCallbackQuery,
  buildJobKeyboard,
  editMessageText,
  escapeHtml,
  formatApplicationDeltaAlert,
  formatApplicationsReport,
  formatJobCard,
  getUpdates,
  sendMessage,
  sendPhoto,
} from './telegram.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ONCE_MODE = process.argv.includes('--once');
const IDLE_MS = Math.max(1, Number(process.env.BOT_IDLE_MINUTES || 10)) * 60000;

if (!config.telegramBotToken) {
  console.error('❌ Falta TELEGRAM_BOT_TOKEN en .env. Consulta README.md para configurarlo.');
  process.exit(1);
}

getDb();

let isSearching = false;
let isSyncingApps = false;
let isShuttingDown = false;
const activeApplies = new Set();

async function runApplicationSync({ notifyAlways = false, targetChatId = config.telegramChatId } = {}) {
  if (isSyncingApps) {
    if (notifyAlways && targetChatId) {
      await sendMessage(targetChatId, '⏳ Ya estoy revisando tus postulaciones. Espera unos segundos.');
    }
    return null;
  }

  isSyncingApps = true;
  try {
    const syncSummary = await syncApplications({ includeHeadful: notifyAlways || config.enableComputrabajo });
    if (targetChatId && !notifyAlways) {
      if (syncSummary.newApps.length > 0 || syncSummary.changes.length > 0) {
        await sendMessage(
          targetChatId,
          formatApplicationDeltaAlert(syncSummary.newApps, syncSummary.changes),
        ).catch((err) => console.error('Error enviando alerta de postulaciones:', err.message));
      }
    }
    return syncSummary;
  } finally {
    isSyncingApps = false;
  }
}

function isAuthorizedChat(chatId) {
  if (!config.telegramChatId) return false;
  return String(chatId) === String(config.telegramChatId);
}

async function notifyNewJobs(chatId, newJobs) {
  const toSend = newJobs.slice(0, config.maxNotificationsPerRun);
  let sentCount = 0;

  for (const job of toSend) {
    try {
      const msg = await sendMessage(chatId, formatJobCard(job), {
        reply_markup: buildJobKeyboard(job, true),
      });
      updateJobStatus(job.id, 'notified', { telegramMessageId: msg.message_id });
      sentCount++;
      await sleep(350);
    } catch (err) {
      console.error(`Error enviando oferta #${job.id} a Telegram:`, err.message);
    }
  }

  return sentCount;
}

async function executeSearch(reason = 'programada', targetChatId = config.telegramChatId) {
  if (isSearching) {
    if (targetChatId && reason === 'manual') {
      await sendMessage(targetChatId, '⏳ Ya hay una búsqueda en curso. Espera un momento.');
    }
    return;
  }

  isSearching = true;
  try {
    console.log(`[${new Date().toISOString()}] Iniciando búsqueda (${reason})...`);
    const result = await runSearch({ dryRun: false });

    let notified = 0;
    if (targetChatId && result.newJobs.length > 0) {
      notified = await notifyNewJobs(targetChatId, result.newJobs);
    }

    recordRun({
      startedAt: result.startedAt,
      finishedAt: new Date().toISOString(),
      totalScanned: result.totalScanned,
      newSaved: result.newJobs.length,
      notified,
      warnings: result.warnings,
    });

    if (targetChatId) {
      if (result.newJobs.length > 0 || reason === 'manual') {
        const extraRemaining = Math.max(0, result.newJobs.length - notified);
        const lines = [
          `📊 <b>Resumen de búsqueda (${escapeHtml(reason)})</b>`,
          `• Escaneadas: <b>${result.totalScanned}</b>`,
          `• Nuevas guardadas: <b>${result.newJobs.length}</b>`,
          `• Enviadas aquí: <b>${notified}</b>`,
        ];
        if (extraRemaining > 0) {
          lines.push(`• En cola (usa /pendientes): <b>${extraRemaining}</b>`);
        }
        if (result.warnings.length > 0) {
          lines.push(`⚠️ Avisos:\n${result.warnings.map((w) => `- ${escapeHtml(w)}`).join('\n')}`);
          if (result.warnings.some((w) => w.toLowerCase().includes('indeed'))) {
            lines.push('👉 Usa /indeed para abrir Indeed Cartagena (&lt; 24h) en 1 toque.');
          }
        }
        await sendMessage(targetChatId, lines.join('\n')).catch((e) =>
          console.error('Error enviando resumen:', e.message),
        );
      }
    }

    console.log(
      `[${new Date().toISOString()}] Búsqueda finalizada: escaneadas=${result.totalScanned}, nuevas=${result.newJobs.length}, notificadas=${notified}`,
    );

    if (reason === 'automática' && targetChatId) {
      await runApplicationSync({ notifyAlways: false, targetChatId }).catch((err) =>
        console.error('Error en sync automático de postulaciones:', err.message),
      );
    }
  } catch (err) {
    console.error('Error en executeSearch:', err.message);
    if (targetChatId && reason === 'manual') {
      await sendMessage(
        targetChatId,
        `❌ Error ejecutando la búsqueda: ${escapeHtml(err.message)}`,
      ).catch(() => {});
    }
  } finally {
    isSearching = false;
  }
}

async function handleCommand(message) {
  const chatId = String(message.chat?.id || '');
  const text = String(message.text || '').trim();
  const cmd = text.split(/\s+/)[0].toLowerCase().split('@')[0];

  if (!config.telegramChatId) {
    if (cmd === '/start' || cmd === '/id') {
      await sendMessage(
        chatId,
        `👋 Tu <b>TELEGRAM_CHAT_ID</b> es: <code>${escapeHtml(chatId)}</code>\n\n` +
          `Pégalo en el archivo <code>.env</code> del proyecto, guarda los cambios y reinicia el bot para activar las búsquedas y postulaciones.`,
      );
    } else {
      await sendMessage(
        chatId,
        `⚙️ Falta configurar <code>TELEGRAM_CHAT_ID</code> en <code>.env</code>. Tu ID es <code>${escapeHtml(chatId)}</code>.`,
      );
    }
    return;
  }

  if (!isAuthorizedChat(chatId)) {
    return;
  }

  if (cmd === '/id') {
    await sendMessage(chatId, `🆔 Tu chat ID autorizado es: <code>${escapeHtml(chatId)}</code>`);
    return;
  }

  if (cmd === '/start' || cmd === '/ayuda' || cmd === '/help') {
    await sendMessage(
      chatId,
      [
        '🤖 <b>Job Hunter Bot — Comandos</b>',
        '• /buscar — Buscar ofertas ahora en los 8 portales',
        '• /postulaciones — Ver estado en tiempo real de tus postulaciones (automáticas y manuales)',
        '• /aplicada <i>Cargo | Empresa | Portal</i> — Registrar una postulación externa (FullStack, YC, etc.)',
        '• /proceso <i>ID Estado</i> — Actualizar manualmente el estado de una postulación',
        '• /pendientes — Mostrar ofertas guardadas pendientes de decisión',
        '• /indeed — Abrir búsquedas rápidas de Indeed Cartagena (< 24h y 3 días)',
        '• /sena — Accesos directos a SENA APE, SPE y Comfenalco Bolívar',
        '• /estado — Ver estadísticas y última corrida',
        '• /filtros — Ver criterios activos de búsqueda',
        '• /id — Mostrar tu Chat ID',
        '',
        'Cada oferta nueva incluye <b>Postular</b>, <b>Descartar</b> y <b>Ya postulé</b>.',
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/filtros') {
    const portals = [
      config.enableComputrabajo ? 'Computrabajo' : null,
      config.enableElempleo ? 'ElEmpleo' : null,
      config.enableMagneto ? 'Magneto' : null,
      config.enableMitrabajo ? 'MiTrabajo.co' : null,
      config.enableSpe ? 'SPE / Comfenalco' : null,
      config.enableGetonbrd ? 'Get on Board (Remoto Tech)' : null,
      config.enableTalent ? 'Talent.com' : null,
      config.enableIndeed ? 'Indeed' : null,
    ].filter(Boolean);
    await sendMessage(
      chatId,
      [
        '🎯 <b>Filtros activos</b>',
        `• Portales: <b>${escapeHtml(portals.join(', '))}</b>`,
        '• Roles: Desarrollo de Software, Bases de Datos y Análisis de Datos',
        `• Experiencia: <b>Preferencia ≤ ${config.preferMaxExpYears} año</b> (sin experiencia, meses o 1 año)`,
        `• Ubicación: <b>${config.onlyCartagena ? 'Únicamente Cartagena de Indias' : 'Cartagena + Remoto Colombia'}</b>`,
        `• Antigüedad: <b>Preferencia &lt; ${config.preferUnderHours}h</b> (máximo ${config.maxAgeDays} días)`,
        `• Postulantes: <b>Preferencia ≤ ${config.maxApplicants}</b> (se omite si el portal no lo muestra)`,
        `• Puntaje mínimo: <b>${config.minMatchScore}</b>`,
        `• Frecuencia automática: cada <b>${config.searchIntervalHours} horas</b>`,
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/estado') {
    const stats = getStats();
    const appStats = countApplications();
    const lastRun = stats.lastRun;
    const statusLines = Object.entries(stats.byStatus).map(
      ([k, v]) => `  - ${escapeHtml(k)}: <b>${v}</b>`,
    );
    await sendMessage(
      chatId,
      [
        '📈 <b>Estado del bot</b>',
        `• Postulaciones en seguimiento: <b>${appStats.active}</b> activas (${appStats.total} totales — usa /postulaciones)`,
        `• Total ofertas en base local: <b>${stats.total}</b>`,
        ...(statusLines.length ? statusLines : ['  - Sin registros aún']),
        lastRun
          ? `• Última corrida: <code>${escapeHtml(lastRun.finished_at || lastRun.started_at)}</code> (escaneadas: ${lastRun.total_scanned}, nuevas: ${lastRun.new_saved})`
          : '• Última corrida: aún no ejecutada',
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/postulaciones' || cmd === '/aplicaciones' || cmd === '/procesos') {
    const arg = text.slice(cmd.length).trim().toLowerCase();
    const quickOnly = arg === 'rapido' || arg === 'cache';
    let syncSummary = null;
    if (!quickOnly) {
      await sendMessage(chatId, '🔄 Consultando tus postulaciones en Computrabajo, Get on Board, ElEmpleo, MiTrabajo y Magneto...');
      syncSummary = await runApplicationSync({ notifyAlways: true, targetChatId: chatId }).catch((err) => {
        return { totalSynced: 0, newApps: [], changes: [], warnings: [`Error al sincronizar: ${err.message}`] };
      });
    }
    const apps = listApplications({ limit: 40 });
    await sendMessage(chatId, formatApplicationsReport(apps, syncSummary));
    return;
  }

  if (cmd === '/aplicada') {
    const rawArgs = text.slice(cmd.length).trim();
    const parts = rawArgs
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) {
      await sendMessage(
        chatId,
        '📝 Uso: <code>/aplicada Cargo | Empresa | Portal o URL</code>\nEjemplo:\n<code>/aplicada Junior Forward Deployed AI Engineer | FullStack Labs | talent.fullstack.com</code>',
      );
      return;
    }
    const [title, company, portalOrUrl = 'externo'] = parts;
    const isUrl = /^https?:\/\//i.test(portalOrUrl);
    const externalId = `manual-${Date.now()}`;
    const res = upsertApplication({
      portal: isUrl ? 'externo' : portalOrUrl.toLowerCase().slice(0, 32),
      externalId,
      title,
      company,
      url: isUrl ? portalOrUrl : '',
      source: 'manual_cmd',
      portalStatus: 'Enviada (manual)',
      appliedText: 'Hoy',
      isActive: true,
    });
    await sendMessage(
      chatId,
      `✅ Registrada en seguimiento como <code>#${res.record?.id}</code>: <b>${escapeHtml(title)}</b> en <b>${escapeHtml(company)}</b>.\nUsa /postulaciones para verla.`,
    );
    return;
  }

  if (cmd === '/proceso') {
    const rawArgs = text.slice(cmd.length).trim();
    const match = rawArgs.match(/^#?(\d+)\s+(.+)$/);
    if (!match) {
      await sendMessage(
        chatId,
        '✏️ Uso: <code>/proceso ID Nuevo estado</code>\nEjemplos:\n<code>/proceso 5 Entrevista técnica</code>\n<code>/proceso 5 Cerrada</code>',
      );
      return;
    }
    const updated = updateManualApplicationStatus(Number.parseInt(match[1], 10), match[2]);
    if (!updated) {
      await sendMessage(chatId, `❌ No encontré la postulación <code>#${escapeHtml(match[1])}</code>.`);
      return;
    }
    await sendMessage(
      chatId,
      `🔄 Postulación <code>#${updated.id}</code> (<b>${escapeHtml(updated.title)}</b>) actualizada a: <b>${escapeHtml(updated.portal_status)}</b>`,
    );
    return;
  }

  if (cmd === '/pendientes') {
    const pending = getPendingJobs(10);
    if (pending.length === 0) {
      await sendMessage(chatId, '✅ No tienes ofertas pendientes en cola. Usa /buscar para revisar de nuevo.');
      return;
    }
    await sendMessage(chatId, `📋 Mostrando <b>${pending.length}</b> ofertas pendientes:`);
    for (const job of pending) {
      const msg = await sendMessage(chatId, formatJobCard(job), {
        reply_markup: buildJobKeyboard(job, true),
      });
      updateJobStatus(job.id, 'notified', { telegramMessageId: msg.message_id });
      await sleep(350);
    }
    return;
  }

  if (cmd === '/indeed') {
    await sendMessage(
      chatId,
      '🔗 <b>Accesos directos a Indeed Cartagena de Indias</b>\n(útil cuando Cloudflare pide verificación en segundo plano):',
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '🆕 Indeed Cartagena (< 24h)',
                url: 'https://co.indeed.com/jobs?q=desarrollador+OR+%22auxiliar+de+sistemas%22+OR+%22analista+de+datos%22&l=Cartagena%2C+Bol%C3%ADvar&fromage=1&sort=date',
              },
            ],
            [
              {
                text: '📅 Indeed Cartagena (últimos 3 días)',
                url: 'https://co.indeed.com/jobs?q=desarrollador+OR+%22auxiliar+de+sistemas%22+OR+%22analista+de+datos%22&l=Cartagena%2C+Bol%C3%ADvar&fromage=3&sort=date',
              },
            ],
          ],
        },
      },
    );
    return;
  }

  if (cmd === '/sena') {
    await sendMessage(
      chatId,
      '🏛️ <b>Accesos directos a SENA APE, SPE y Comfenalco Bolívar</b>\n(el portal directo del SENA bloquea bots, así que puedes abrirlo en 1 toque aquí):',
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '🔗 Agencia Pública de Empleo SENA',
                url: 'https://agenciapublicadeempleo.sena.edu.co/spe-web/spe/public/buscadorVacantes',
              },
            ],
            [
              {
                text: '🔗 Buscador SPE (incluye Comfenalco Cartagena)',
                url: 'https://www.buscadordeempleo.gov.co/#/home',
              },
            ],
            [
              {
                text: '🔗 Mi cuenta SPE / Comfenalco',
                url: 'https://personas.serviciodeempleo.gov.co/',
              },
            ],
          ],
        },
      },
    );
    return;
  }

  if (cmd === '/buscar') {
    await sendMessage(chatId, '🔎 Buscando ofertas nuevas en los portales...');
    await executeSearch('manual', chatId);
  }
}

async function handleCallback(callbackQuery) {
  const chatId = String(callbackQuery.message?.chat?.id || '');
  const messageId = callbackQuery.message?.message_id;
  const data = String(callbackQuery.data || '');

  if (!isAuthorizedChat(chatId)) {
    await answerCallbackQuery(callbackQuery.id, 'No autorizado.', true).catch(() => {});
    return;
  }

  const [action, rawId] = data.split(':');
  const jobId = Number.parseInt(rawId, 10);
  const job = Number.isFinite(jobId) ? getJobById(jobId) : null;

  if (!job) {
    await answerCallbackQuery(callbackQuery.id, 'Oferta no encontrada en base local.', true).catch(() => {});
    return;
  }

  if (action === 'discard') {
    updateJobStatus(job.id, 'discarded', { note: 'Descartada por el usuario desde Telegram' });
    await answerCallbackQuery(callbackQuery.id, 'Oferta descartada.').catch(() => {});
    if (messageId) {
      await editMessageText(
        chatId,
        messageId,
        formatJobCard(job, '❌ <b>DESCARTADA</b>'),
        { reply_markup: buildJobKeyboard(job, false) },
      ).catch(() => {});
    }
    return;
  }

  if (action === 'applied') {
    updateJobStatus(job.id, 'applied', { note: 'Marcada como postulada manualmente desde Telegram' });
    upsertApplication({
      portal: job.portal,
      externalId: job.external_id,
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      source: 'manual_btn',
      portalStatus: 'Postulado (manual)',
      appliedText: 'Hoy',
      isActive: true,
      jobId: job.id,
    });
    await answerCallbackQuery(callbackQuery.id, '¡Registrada en tus postulaciones!').catch(() => {});
    if (messageId) {
      await editMessageText(
        chatId,
        messageId,
        formatJobCard(job, '✅ <b>POSTULADO MANUALMENTE</b>'),
        { reply_markup: buildJobKeyboard(job, false) },
      ).catch(() => {});
    }
    return;
  }

  if (action === 'apply') {
    if (job.status === 'applied') {
      await answerCallbackQuery(callbackQuery.id, 'Ya figurabas postulado a esta oferta.').catch(() => {});
      return;
    }
    if (activeApplies.has(job.id)) {
      await answerCallbackQuery(callbackQuery.id, 'Ya se está procesando esta postulación.').catch(() => {});
      return;
    }

    activeApplies.add(job.id);
    updateJobStatus(job.id, 'approved');
    await answerCallbackQuery(callbackQuery.id, 'Iniciando postulación en Brave...').catch(() => {});

    if (messageId) {
      await editMessageText(
        chatId,
        messageId,
        formatJobCard(job, '⏳ <b>POSTULANDO EN BRAVE...</b>'),
        { reply_markup: buildJobKeyboard(job, false) },
      ).catch(() => {});
    }

    try {
      const outcome = await applyToJob(job);
      updateJobStatus(job.id, outcome.status, { note: outcome.message });
      if (outcome.status === 'applied' || outcome.status === 'already_applied') {
        upsertApplication({
          portal: job.portal,
          externalId: job.external_id,
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          source: 'bot',
          portalStatus: 'Postulado',
          appliedText: 'Hoy',
          isActive: true,
          jobId: job.id,
        });
      }

      const banner =
        outcome.status === 'applied'
          ? `✅ <b>POSTULADO</b>\n<i>${escapeHtml(outcome.message)}</i>`
          : outcome.status === 'manual_required'
            ? `⚠️ <b>REQUIERE ACCIÓN MANUAL</b>\n<i>${escapeHtml(outcome.message)}</i>`
            : `❌ <b>ERROR AL POSTULAR</b>\n<i>${escapeHtml(outcome.message)}</i>`;

      if (messageId) {
        await editMessageText(chatId, messageId, formatJobCard(job, banner), {
          reply_markup: buildJobKeyboard(job, outcome.status !== 'applied'),
        }).catch(() => {});
      }

      if (outcome.screenshotPath) {
        await sendPhoto(
          chatId,
          outcome.screenshotPath,
          `Oferta #${job.id} (${job.title}) — ${outcome.message}`,
        ).catch((err) => console.error('Error enviando captura:', err.message));
      }
    } finally {
      activeApplies.delete(job.id);
    }
  }
}

async function checkScheduledSearch() {
  if (!config.telegramChatId || isSearching || isShuttingDown) return;
  const intervalMs = config.searchIntervalHours * 3600 * 1000;
  const lastRunAt = getLastRunAt();
  if (lastRunAt === null || Date.now() - lastRunAt >= intervalMs) {
    await executeSearch('automática', config.telegramChatId);
  }
}

async function pollLoop() {
  let offset = getKv('telegram_update_offset');
  let parsedOffset = offset !== null ? Number.parseInt(offset, 10) : null;
  let backoffMs = 3000;
  let lastActivity = Date.now();
  let schedulerTimer = null;

  if (ONCE_MODE) {
    console.log('🔎 Revisando mensajes pendientes de Telegram (--once)...');
    let initialUpdates;
    try {
      initialUpdates = await getUpdates(parsedOffset, 0);
    } catch (err) {
      console.error('Error en revisión inicial de Telegram:', err.message);
      process.exit(1);
    }

    if (!initialUpdates.length) {
      console.log('📭 Sin mensajes pendientes. Saliendo.');
      process.exit(0);
    }

    console.log(`🔔 Comando recibido: sesión activa hasta ${IDLE_MS / 60000} min sin actividad.`);
    for (const update of initialUpdates) {
      parsedOffset = update.update_id + 1;
      setKv('telegram_update_offset', String(parsedOffset));

      if (update.message?.text) {
        await handleCommand(update.message);
      } else if (update.callback_query) {
        await handleCallback(update.callback_query);
      }
      lastActivity = Date.now();
    }
  } else {
    console.log('🤖 Job Hunter Bot iniciado. Esperando mensajes de Telegram...');
    if (!config.telegramChatId) {
      console.log('ℹ️ TELEGRAM_CHAT_ID vacío: envía /start a tu bot en Telegram para obtener tu ID.');
    }

    // Trigger initial check shortly after boot so missed >4h runs execute promptly
    setTimeout(() => {
      checkScheduledSearch().catch((err) => console.error('Error en scheduler:', err.message));
    }, 5000);

    schedulerTimer = setInterval(() => {
      checkScheduledSearch().catch((err) => console.error('Error en scheduler:', err.message));
    }, 120000);
  }

  while (!isShuttingDown) {
    try {
      const remainingSec = ONCE_MODE
        ? Math.max(1, Math.min(25, Math.ceil((IDLE_MS - (Date.now() - lastActivity)) / 1000)))
        : 25;
      const updates = await getUpdates(parsedOffset, remainingSec);
      backoffMs = 3000;

      for (const update of updates) {
        parsedOffset = update.update_id + 1;
        setKv('telegram_update_offset', String(parsedOffset));

        if (update.message?.text) {
          await handleCommand(update.message);
        } else if (update.callback_query) {
          await handleCallback(update.callback_query);
        }
        lastActivity = Date.now();
      }

      if (
        ONCE_MODE &&
        Date.now() - lastActivity >= IDLE_MS &&
        !isSearching &&
        !isSyncingApps &&
        activeApplies.size === 0
      ) {
        console.log('💤 Sin actividad, cerrando bot.');
        break;
      }
    } catch (err) {
      if (isShuttingDown) break;
      console.error(`Error en polling Telegram (reintentando en ${backoffMs / 1000}s):`, err.message);
      await sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 60000);
    }
  }

  if (schedulerTimer) clearInterval(schedulerTimer);
  if (ONCE_MODE) {
    process.exit(0);
  }
}

process.on('SIGINT', () => {
  isShuttingDown = true;
  process.exit(0);
});
process.on('SIGTERM', () => {
  isShuttingDown = true;
  process.exit(0);
});

pollLoop();
