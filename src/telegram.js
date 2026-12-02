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
};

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
  }
  rows.push([{ text: '🔗 Ver oferta', url: job.url }]);
  return { inline_keyboard: rows };
}
