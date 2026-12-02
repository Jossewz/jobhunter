import { config } from './config.js';
import {
  getDb,
  getJobById,
  getKv,
  getLastRunAt,
  getPendingJobs,
  getStats,
  recordRun,
  setKv,
  updateJobStatus,
} from './db.js';
import { runSearch } from './scrapers/index.js';
import { applyToJob } from './applier.js';
import {
  answerCallbackQuery,
  buildJobKeyboard,
  editMessageText,
  escapeHtml,
  formatJobCard,
  getUpdates,
  sendMessage,
  sendPhoto,
} from './telegram.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!config.telegramBotToken) {
  console.error('❌ Falta TELEGRAM_BOT_TOKEN en .env. Consulta README.md para configurarlo.');
  process.exit(1);
}

getDb();

let isSearching = false;
let isShuttingDown = false;
const activeApplies = new Set();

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
        '• /buscar — Buscar ofertas ahora en Computrabajo, ElEmpleo, Magneto, MiTrabajo.co, SPE/Comfenalco e Indeed',
        '• /pendientes — Mostrar ofertas guardadas pendientes de decisión',
        '• /indeed — Abrir búsquedas rápidas de Indeed Cartagena (< 24h y 3 días)',
        '• /sena — Accesos directos a SENA APE, SPE y Comfenalco Bolívar',
        '• /estado — Ver estadísticas y última corrida',
        '• /filtros — Ver criterios activos de búsqueda',
        '• /id — Mostrar tu Chat ID',
        '',
        'Cada oferta nueva incluye botones para <b>Postular</b> o <b>Descartar</b>.',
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
    const lastRun = stats.lastRun;
    const statusLines = Object.entries(stats.byStatus).map(
      ([k, v]) => `  - ${escapeHtml(k)}: <b>${v}</b>`,
    );
    await sendMessage(
      chatId,
      [
        '📈 <b>Estado del bot</b>',
        `• Total ofertas en base local: <b>${stats.total}</b>`,
        ...(statusLines.length ? statusLines : ['  - Sin registros aún']),
        lastRun
          ? `• Última corrida: <code>${escapeHtml(lastRun.finished_at || lastRun.started_at)}</code> (escaneadas: ${lastRun.total_scanned}, nuevas: ${lastRun.new_saved})`
          : '• Última corrida: aún no ejecutada',
      ].join('\n'),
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

  console.log('🤖 Job Hunter Bot iniciado. Esperando mensajes de Telegram...');
  if (!config.telegramChatId) {
    console.log('ℹ️ TELEGRAM_CHAT_ID vacío: envía /start a tu bot en Telegram para obtener tu ID.');
  }

  // Trigger initial check shortly after boot so missed >4h runs execute promptly
  setTimeout(() => {
    checkScheduledSearch().catch((err) => console.error('Error en scheduler:', err.message));
  }, 5000);

  const schedulerTimer = setInterval(() => {
    checkScheduledSearch().catch((err) => console.error('Error en scheduler:', err.message));
  }, 120000);

  while (!isShuttingDown) {
    try {
      const updates = await getUpdates(parsedOffset, 25);
      backoffMs = 3000;

      for (const update of updates) {
        parsedOffset = update.update_id + 1;
        setKv('telegram_update_offset', String(parsedOffset));

        if (update.message?.text) {
          await handleCommand(update.message);
        } else if (update.callback_query) {
          await handleCallback(update.callback_query);
        }
      }
    } catch (err) {
      if (isShuttingDown) break;
      console.error(`Error en polling Telegram (reintentando en ${backoffMs / 1000}s):`, err.message);
      await sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 60000);
    }
  }

  clearInterval(schedulerTimer);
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
