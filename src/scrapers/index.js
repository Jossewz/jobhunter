import { config } from '../config.js';
import { getJobByExternalId, updateJobDetails, upsertJob } from '../db.js';
import { evaluateJob } from '../matcher.js';
import { scrapeComputrabajo } from './computrabajo.js';
import { enrichJobDetails, parseExperienceYears } from './details.js';
import { scrapeElempleo } from './elempleo.js';
import { scrapeIndeed } from './indeed.js';
import { scrapeGetonbrd } from './getonbrd.js';
import { scrapeMagneto } from './magneto.js';
import { scrapeMitrabajo } from './mitrabajo.js';
import { scrapeSpe } from './spe.js';
import { scrapeTalent } from './talent.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs all enabled scrapers, filters and scores matches, and optionally persists to SQLite.
 */
export async function runSearch({ dryRun = false } = {}) {
  const startedAt = new Date().toISOString();
  const warnings = [];
  const rawJobs = [];

  const tasks = [];
  if (config.enableComputrabajo) tasks.push(['computrabajo', scrapeComputrabajo]);
  if (config.enableElempleo) tasks.push(['elempleo', scrapeElempleo]);
  if (config.enableMagneto) tasks.push(['magneto', scrapeMagneto]);
  if (config.enableMitrabajo) tasks.push(['mitrabajo', scrapeMitrabajo]);
  if (config.enableSpe) tasks.push(['spe', scrapeSpe]);
  if (config.enableGetonbrd) tasks.push(['getonbrd', scrapeGetonbrd]);
  if (config.enableTalent) tasks.push(['talent', scrapeTalent]);
  if (config.enableIndeed) tasks.push(['indeed', scrapeIndeed]);

  for (const [name, fn] of tasks) {
    try {
      const res = await fn();
      rawJobs.push(...(res.jobs || []));
      warnings.push(...(res.warnings || []));
    } catch (err) {
      warnings.push(`${name} falló: ${err.message}`);
    }
  }

  const deduped = new Map();
  for (const job of rawJobs) {
    const key = `${job.portal}:${job.external_id}`;
    if (!deduped.has(key)) {
      deduped.set(key, job);
    }
  }

  const acceptedMatches = [];
  const rejectedReasons = {};

  for (const job of deduped.values()) {
    const evaluation = evaluateJob(job);
    if (!evaluation.accepted) {
      const reason = evaluation.rejectReason || 'Descartada';
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      continue;
    }

    acceptedMatches.push({
      ...job,
      score: evaluation.score,
      matchedKeywords: evaluation.matchedKeywords,
      ageHours: evaluation.ageHours,
      applicantsCount: evaluation.applicantsCount,
    });
  }

  acceptedMatches.sort((a, b) => {
    const aRecent = a.ageHours !== null && a.ageHours < config.preferUnderHours ? 1 : 0;
    const bRecent = b.ageHours !== null && b.ageHours < config.preferUnderHours ? 1 : 0;
    if (bRecent !== aRecent) return bRecent - aRecent;

    const aFewApp = a.applicantsCount !== null && a.applicantsCount <= config.maxApplicants ? 1 : 0;
    const bFewApp = b.applicantsCount !== null && b.applicantsCount <= config.maxApplicants ? 1 : 0;
    if (bFewApp !== aFewApp) return bFewApp - aFewApp;

    return b.score - a.score;
  });

  for (const match of acceptedMatches) {
    const existing = dryRun ? null : getJobByExternalId(match.portal, match.external_id);
    if (!existing || !existing.summary) {
      const details = await enrichJobDetails(match);
      match.summary = details.summary;
      match.experience = details.experience;
      match.educationFit = details.educationFit || { ok: true, reason: null };
      if (match.applicantsCount === null && details.applicantsCount !== null) {
        match.applicantsCount = details.applicantsCount;
      }
      if (!dryRun && existing && !existing.summary) {
        updateJobDetails(existing.id, {
          summary: details.summary,
          experience: details.experience,
          applicantsCount: match.applicantsCount ?? undefined,
        });
      }
      if (match.portal !== 'indeed') {
        await sleep(400);
      }
    } else {
      match.summary = existing.summary;
      match.experience = existing.experience;
    }

    const expYears = parseExperienceYears(match.experience);
    match.expYears = expYears;
    if (expYears !== null) {
      if (expYears <= config.preferMaxExpYears) {
        match.score += 20;
        match.matchedKeywords = [...new Set([...(match.matchedKeywords || []), `exp<=${config.preferMaxExpYears}a`])];
      } else {
        match.score -= 20;
      }
    }
  }

  const finalMatches = acceptedMatches.filter((m) => {
    if (m.educationFit && !m.educationFit.ok) {
      const reason = m.educationFit.reason || 'Formación fuera de software/sistemas';
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    if (config.strictMaxExpYears && m.expYears !== null && m.expYears > config.preferMaxExpYears) {
      const reason = `Experiencia > ${config.preferMaxExpYears} año(s)`;
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    const isLeadTitle = /\b(lider\s+tecnico|tech\s+lead|team\s+lead|lead)\b/i.test(
      String(m.title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    );
    if (isLeadTitle && m.expYears !== null && m.expYears > 2) {
      const reason = `Líder Técnico con mucha experiencia (${m.experience})`;
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    if (m.score < config.minMatchScore) {
      const reason = `Puntaje bajo tras ajuste de experiencia (${m.score} < ${config.minMatchScore})`;
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    return true;
  });

  finalMatches.sort((a, b) => {
    const aRecent = a.ageHours !== null && a.ageHours < config.preferUnderHours ? 1 : 0;
    const bRecent = b.ageHours !== null && b.ageHours < config.preferUnderHours ? 1 : 0;
    if (bRecent !== aRecent) return bRecent - aRecent;

    const aExpOk = a.expYears !== null && a.expYears <= config.preferMaxExpYears ? 1 : 0;
    const bExpOk = b.expYears !== null && b.expYears <= config.preferMaxExpYears ? 1 : 0;
    if (bExpOk !== aExpOk) return bExpOk - aExpOk;

    const aFewApp = a.applicantsCount !== null && a.applicantsCount <= config.maxApplicants ? 1 : 0;
    const bFewApp = b.applicantsCount !== null && b.applicantsCount <= config.maxApplicants ? 1 : 0;
    if (bFewApp !== aFewApp) return bFewApp - aFewApp;

    return b.score - a.score;
  });

  const newJobs = [];
  if (!dryRun) {
    for (const match of finalMatches) {
      const { inserted, job } = upsertJob(match);
      if (inserted) {
        newJobs.push(job);
      }
    }
  }

  return {
    startedAt,
    totalScanned: deduped.size,
    acceptedCount: finalMatches.length,
    acceptedMatches: finalMatches,
    newJobs,
    rejectedReasons,
    warnings,
  };
}
