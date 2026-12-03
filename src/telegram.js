import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { parseExperienceYears } from './scrapers/details.js';

function apiBase() {
  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN no está configurado en .env');
  }
  return `https://api.telegram.org/bot${config.telegramBotToken}`;
}

export function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function callTelegram(method, payload, timeoutMs = 25000) {
  const res = await fetch(`${apiBase()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram ${method} falló: ${data.description || res.status}`);
  }
  return data.result;
}

export async function getUpdates(offset, timeoutSeconds = 25) {
  const payload = {
    timeout: timeoutSeconds,
    allowed_updates: ['message', 'callback_query'],
  };
  if (offset !== null && offset !== undefined) {
    payload.offset = Number(offset);
  }
  return callTelegram('getUpdates', payload, (timeoutSeconds + 10) * 1000);
}

export async function sendMessage(chatId, htmlText, extra = {}) {
  return callTelegram('sendMessage', {
    chat_id: chatId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

export async function editMessageText(chatId, messageId, htmlText, extra = {}) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: Number(messageId),
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

export async function editMessageReplyMarkup(chatId, messageId, replyMarkup) {
  return callTelegram('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: Number(messageId),
    reply_markup: replyMarkup,
  });
}

export async function answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
  return callTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  });
}

export async function sendPhoto(chatId, photoPath, caption = '') {
  const buffer = fs.readFileSync(photoPath);
  const blob = new Blob([buffer], { type: 'image/png' });
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', blob, path.basename(photoPath));
  if (caption) {
    form.append('caption', caption.slice(0, 1000));
  }

  const res = await fetch(`${apiBase()}/sendPhoto`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram sendPhoto falló: ${data.description || res.status}`);
  }
  return data.result;
}

const PORTAL_LABELS = {
  computrabajo: 'Computrabajo',
  elempleo: 'ElEmpleo',
  indeed: 'Indeed',
  magneto: 'Magneto',
  mitrabajo: 'MiTrabajo.co',
  spe: 'SPE / Comfenalco',
  getonbrd: 'Get on Board',
  talent: 'Talent.com',
  externo: 'Portal externo',
};

function getPortalLabel(portal) {
  return PORTAL_LABELS[portal] || portal;
}

function getStageBadge(statusText, isActive) {
  const s = String(statusText || '').toLowerCase();
  if (!isActive) return '⚪';
  if (s.includes('finalista') || s.includes('entrevista') || s.includes('msg')) return '🌟';
  if (s.includes('vista') || s.includes('visto') || s.includes('proceso') || s.includes('selecc')) return '👀';
  return '🟦';
}

export function formatJobCard(job, statusBanner = null) {
  const portalLabel = PORTAL_LABELS[job.portal] || job.portal;
  const lines = [];

  if (statusBanner) {
    lines.push(statusBanner);
    lines.push('');
  }

  lines.push(`💼 <b>${escapeHtml(job.title)}</b>`);
  lines.push(`🏢 ${escapeHtml(job.company || 'Empresa confidencial')}`);
  lines.push(
    `📍 ${escapeHtml(job.location || 'Sin ubicación')} · ${escapeHtml(
      job.modality || 'Por definir',
    )}`,
  );

  if (job.salary) {
    lines.push(`💰 ${escapeHtml(job.salary)}`);
  }

  const ageHours = job.age_hours ?? job.ageHours ?? null;
  const pubText = job.published_text || job.publishedText;
  if (pubText) {
    const freshBadge = ageHours !== null && Number(ageHours) < 24 ? ' · 🆕 <b>Menos de 24h</b>' : '';
    lines.push(`🕒 ${escapeHtml(pubText)}${freshBadge}`);
  }

  const appCount = job.applicants_count ?? job.applicantsCount ?? null;
  if (appCount !== null && appCount !== undefined) {
    const icon = Number(appCount) <= 20 ? '✅' : '⚠️';
    lines.push(`👥 ${icon} <b>${Number(appCount)}</b> postulantes`);
  }

  if (job.experience) {
    const expYears = parseExperienceYears(job.experience);
    const expBadge =
      expYears !== null && expYears <= config.preferMaxExpYears ? ' ✅' : '';
    lines.push(`🎓 Experiencia: <b>${escapeHtml(job.experience)}</b>${expBadge}`);
  } else {
    lines.push('🎓 Experiencia: <i>No especificada</i>');
  }

  if (job.summary) {
    lines.push(`📝 ${escapeHtml(job.summary)}`);
  }

  const kw = job.matched_keywords || (Array.isArray(job.matchedKeywords) ? job.matchedKeywords.join(', ') : '');
  lines.push(`🔎 ${escapeHtml(portalLabel)} · Puntaje: <b>${Number(job.score || 0)}</b>${kw ? ` (${escapeHtml(kw)})` : ''}`);
  lines.push(`🆔 Oferta #${job.id}`);

  return lines.join('\n');
}

export function buildJobKeyboard(job, includeActions = true) {
  const rows = [];
  if (includeActions) {
    rows.push([
      { text: '✅ Postular', callback_data: `apply:${job.id}` },
      { text: '❌ Descartar', callback_data: `discard:${job.id}` },
    ]);
    rows.push([
      { text: '✋ Ya postulé', callback_data: `applied:${job.id}` },
      { text: '🔗 Ver oferta', url: job.url },
    ]);
  } else {
    rows.push([{ text: '🔗 Ver oferta', url: job.url }]);
  }
  return { inline_keyboard: rows };
}

export function formatApplicationsReport(apps, syncSummary = null) {
  const active = apps.filter((a) => a.is_active);
  const archived = apps.filter((a) => !a.is_active);
  const lines = [
    `📋 <b>Seguimiento de postulaciones</b> (${active.length} activas · ${archived.length} finalizadas/vencidas)`,
  ];

  if (syncSummary) {
    const syncBits = [`Sincronizadas en portales: <b>${syncSummary.totalSynced}</b>`];
    if (syncSummary.newApps.length > 0) syncBits.push(`🆕 ${syncSummary.newApps.length} nueva(s)`);
    if (syncSummary.changes.length > 0) syncBits.push(`🔄 ${syncSummary.changes.length} cambio(s)`);
    lines.push(`<i>${syncBits.join(' · ')}</i>`);
  }

  lines.push('');
  if (active.length === 0) {
    lines.push('No tienes postulaciones activas registradas aún.');
  } else {
    lines.push('<b>🟢 Activas / En seguimiento:</b>');
    for (const app of active.slice(0, 15)) {
      const badge = getStageBadge(app.portal_status, true);
      const portalLabel = getPortalLabel(app.portal);
      const meta = [app.company, portalLabel, app.applied_text].filter(Boolean).join(' · ');
      const titleHtml = app.url
        ? `<a href="${escapeHtml(app.url)}">${escapeHtml(app.title)}</a>`
        : escapeHtml(app.title);
      lines.push(`${badge} <code>#${app.id}</code> <b>${titleHtml}</b>`);
      lines.push(`   ${escapeHtml(meta)} — Estado: <b>${escapeHtml(app.portal_status)}</b>`);
      if (app.extra_info) {
        lines.push(`   <i>${escapeHtml(app.extra_info)}</i>`);
      }
    }
    if (active.length > 15) {
      lines.push(`<i>...y ${active.length - 15} activas más.</i>`);
    }
  }

  if (archived.length > 0) {
    lines.push('');
    lines.push(`<b>📁 Historial cerrado / vencido (${archived.length}):</b>`);
    for (const app of archived.slice(0, 5)) {
      const portalLabel = getPortalLabel(app.portal);
      lines.push(
        `⚪ <code>#${app.id}</code> ${escapeHtml(app.title)} (${escapeHtml(app.company || portalLabel)}) — ${escapeHtml(app.portal_status)}`,
      );
    }
    if (archived.length > 5) {
      lines.push(`<i>...y ${archived.length - 5} anteriores más.</i>`);
    }
  }

  if (syncSummary?.warnings?.length > 0) {
    lines.push('');
    lines.push('⚠️ <b>Notas de sincronización:</b>');
    for (const w of syncSummary.warnings) {
      lines.push(`• ${escapeHtml(w)}`);
    }
  }

  lines.push('');
  lines.push('💡 <i>¿Aplicaste por fuera (FullStack, YC, etc.)? Regístrala con:</i>');
  lines.push('<code>/aplicada Cargo | Empresa | Portal</code>');
  lines.push('<i>Actualizar estado manual:</i> <code>/proceso ID Nuevo estado</code>');

  return lines.join('\n');
}

export function formatApplicationDeltaAlert(newApps, changes) {
  const lines = ['🔔 <b>Actualización en tus postulaciones</b>'];

  for (const ch of changes) {
    const app = ch.record;
    const badge = getStageBadge(app.portal_status, app.is_active);
    lines.push(
      `${badge} <b>${escapeHtml(app.title)}</b> (${escapeHtml(app.company || getPortalLabel(app.portal))})\n   ${escapeHtml(ch.previousStatus)} ➡️ <b>${escapeHtml(app.portal_status)}</b>`,
    );
  }

  for (const app of newApps) {
    lines.push(
      `🆕 <b>${escapeHtml(app.title)}</b> (${escapeHtml(app.company || getPortalLabel(app.portal))}) — Estado: <b>${escapeHtml(app.portal_status)}</b>`,
    );
  }

  lines.push('\n👉 Usa /postulaciones para ver el tablero completo.');
  return lines.join('\n');
}
