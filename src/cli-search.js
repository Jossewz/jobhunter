import { config } from './config.js';
import { getDb, recordRun, updateJobStatus } from './db.js';
import { runSearch } from './scrapers/index.js';
import { buildJobKeyboard, formatJobCard, sendMessage } from './telegram.js';

const dryRun = process.argv.includes('--dry-run');

async function main() {
  console.log(dryRun ? '🔎 Ejecutando búsqueda de prueba (--dry-run)...' : '🔎 Ejecutando búsqueda...');

  if (!dryRun) {
    getDb();
  }

  const result = await runSearch({ dryRun });

  console.log(`\nTotal ofertas escaneadas (deduplicadas): ${result.totalScanned}`);
  console.log(`Coincidencias aceptadas (score >= ${config.minMatchScore}): ${result.acceptedCount}`);
  if (!dryRun) {
    console.log(`Nuevas ofertas guardadas en SQLite: ${result.newJobs.length}`);
  }

  if (Object.keys(result.rejectedReasons).length > 0) {
    console.log('\nDescartadas por filtro:');
    for (const [reason, count] of Object.entries(result.rejectedReasons)) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  if (result.warnings.length > 0) {
    console.log('\nAvisos:');
    for (const w of result.warnings) {
      console.log(`  ⚠️ ${w}`);
    }
  }

  const listToPrint = dryRun ? result.acceptedMatches : result.newJobs;
  const top = listToPrint.slice(0, 15);
  if (top.length > 0) {
    console.log(`\nTop ${top.length} coincidencias:`);
    for (const job of top) {
      const kw = job.matched_keywords || (job.matchedKeywords || []).join(', ');
      console.log(
        `  [${job.portal}] (${job.score} pts) ${job.title} — ${job.company} | ${job.location} (${job.modality})`,
      );
      console.log(`     Experiencia: ${job.experience || 'No especificada'}`);
      if (job.summary) {
        console.log(`     Resumen: ${job.summary}`);
      }
      console.log(`     Keywords: ${kw}`);
      console.log(`     URL: ${job.url}`);
    }
  } else {
    console.log('\nNo se encontraron coincidencias nuevas en esta corrida.');
  }

  if (!dryRun) {
    let notified = 0;
    if (config.telegramBotToken && config.telegramChatId && result.newJobs.length > 0) {
      const toSend = result.newJobs.slice(0, config.maxNotificationsPerRun);
      for (const job of toSend) {
        const msg = await sendMessage(config.telegramChatId, formatJobCard(job), {
          reply_markup: buildJobKeyboard(job, true),
        });
        updateJobStatus(job.id, 'notified', { telegramMessageId: msg.message_id });
        notified++;
      }
      console.log(`\n📩 Enviadas ${notified} ofertas a Telegram.`);
    }

    recordRun({
      startedAt: result.startedAt,
      finishedAt: new Date().toISOString(),
      totalScanned: result.totalScanned,
      newSaved: result.newJobs.length,
      notified,
      warnings: result.warnings,
    });
  }
}

main().catch((err) => {
  console.error('❌ Error en búsqueda:', err);
  process.exit(1);
});
