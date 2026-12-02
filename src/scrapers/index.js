import { config } from '../config.js';
import { getJobByExternalId, updateJobDetails, upsertJob } from '../db.js';
import { evaluateJob } from '../matcher.js';
import { scrapeComputrabajo } from './computrabajo.js';
import { enrichJobDetails } from './details.js';
import { scrapeElempleo } from './elempleo.js';
import { scrapeIndeed } from './indeed.js';
import { scrapeMagneto } from './magneto.js';
import { scrapeMitrabajo } from './mitrabajo.js';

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
  }

  const newJobs = [];
  if (!dryRun) {
    for (const match of acceptedMatches) {
      const { inserted, job } = upsertJob(match);
      if (inserted) {
        newJobs.push(job);
      }
    }
  }

  return {
    startedAt,
    totalScanned: deduped.size,
    acceptedCount: acceptedMatches.length,
    acceptedMatches,
    newJobs,
    rejectedReasons,
    warnings,
  };
}
