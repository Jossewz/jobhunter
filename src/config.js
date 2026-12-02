import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

function parseBool(value, defaultValue) {
  if (value === undefined || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'si', 'on'].includes(String(value).trim().toLowerCase());
}

function parseIntOr(value, defaultValue) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : defaultValue;
}

function parseFloatOr(value, defaultValue) {
  const n = Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : defaultValue;
}

function resolveFromRoot(p, fallback) {
  const raw = (p || fallback || '').trim();
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'jobs.db');
export const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');

export const config = {
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramChatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  bravePath: resolveFromRoot(process.env.BRAVE_PATH, '/usr/bin/brave-browser'),
  braveProfileDir: resolveFromRoot(
    process.env.BRAVE_PROFILE_DIR,
    path.join(os.homedir(), '.config', 'brave-jobs'),
  ),
  cvPath: resolveFromRoot(
    process.env.CV_PATH,
    path.join(os.homedir(), 'Documents', 'CV.pdf'),
  ),
  searchIntervalHours: parseFloatOr(process.env.SEARCH_INTERVAL_HOURS, 4),
  minMatchScore: parseIntOr(process.env.MIN_MATCH_SCORE, 25),
  maxNotificationsPerRun: parseIntOr(process.env.MAX_NOTIFICATIONS_PER_RUN, 15),
  onlyCartagena: parseBool(process.env.ONLY_CARTAGENA, true),
  preferUnderHours: parseFloatOr(process.env.PREFER_UNDER_HOURS, 24),
  maxAgeDays: parseFloatOr(process.env.MAX_AGE_DAYS, 7),
  strictUnder24h: parseBool(process.env.STRICT_UNDER_24H, false),
  maxApplicants: parseIntOr(process.env.MAX_APPLICANTS, 20),
  strictMaxApplicants: parseBool(process.env.STRICT_MAX_APPLICANTS, false),
  preferMaxExpYears: parseFloatOr(process.env.PREFER_MAX_EXP_YEARS, 1),
  strictMaxExpYears: parseBool(process.env.STRICT_MAX_EXP_YEARS, false),
  enableComputrabajo: parseBool(process.env.ENABLE_COMPUTRABAJO, true),
  enableElempleo: parseBool(process.env.ENABLE_ELEMPLEO, true),
  enableIndeed: parseBool(process.env.ENABLE_INDEED, true),
  enableMagneto: parseBool(process.env.ENABLE_MAGNETO, true),
  enableMitrabajo: parseBool(process.env.ENABLE_MITRABAJO, true),
  enableSpe: parseBool(process.env.ENABLE_SPE, true),
  enableGetonbrd: parseBool(process.env.ENABLE_GETONBRD, true),
  enableTalent: parseBool(process.env.ENABLE_TALENT, true),
  headlessBrowser: parseBool(process.env.HEADLESS_BROWSER, false),
};

export const SEARCH_DEFINITIONS = {
  computrabajo: {
    baseUrl: 'https://co.computrabajo.com',
    slugs: [
      'desarrollador',
      'desarrollador-software',
      'desarrollador-junior',
      'programador',
      'base-de-datos',
      'analista-de-datos',
      'analisis-de-datos',
      'auxiliar-de-sistemas',
      'analista-de-sistemas',
    ],
    scopes: [
      { scope: 'cartagena', suffix: '-en-bolivar-cartagena-de-indias?by=publicationtime' },
    ],
  },
  elempleo: {
    baseUrl: 'https://www.elempleo.com',
    queries: [
      'desarrollador',
      'desarrollo de software',
      'base de datos',
      'analista de datos',
      'analisis de datos',
      'auxiliar de sistemas',
    ],
    scopes: [
      { scope: 'cartagena', path: '/co/ofertas-empleo/cartagena' },
    ],
  },
  indeed: {
    baseUrl: 'https://co.indeed.com',
    queries: [
      'desarrollador software',
      'base de datos',
      'analista de datos',
      'auxiliar de sistemas',
    ],
    scopes: [
      { scope: 'cartagena', location: 'Cartagena, Bolívar' },
    ],
  },
  magneto: {
    baseUrl: 'https://www.magneto365.com',
    urls: [
      { scope: 'cartagena', url: 'https://www.magneto365.com/co/trabajos/ofertas-empleo-en-cartagena' },
    ],
  },
  mitrabajo: {
    apiUrl: 'https://api.mitrabajo.co/portal_vacancy/get_all',
    siteUrl: 'https://mitrabajo.co',
    maxPages: 5,
    perPage: 100,
  },
  spe: {
    homeUrl: 'https://www.buscadordeempleo.gov.co/#/home',
    queries: [
      { q: 'Cartagena', pages: 5 },
      { q: 'desarrollador', pages: 2 },
      { q: 'software', pages: 2 },
      { q: 'sistemas', pages: 2 },
      { q: 'datos', pages: 2 },
      { q: 'programador', pages: 2 },
    ],
  },
  getonbrd: {
    apiUrl: 'https://www.getonbrd.com/api/v0/search/jobs',
    queries: [
      'desarrollador',
      'laravel',
      'java',
      'backend',
      'sql',
      'datos',
      'react',
    ],
  },
  talent: {
    baseUrl: 'https://co.talent.com',
    location: 'Cartagena',
    queries: [
      'desarrollador',
      'desarrollo de software',
      'base de datos',
      'analista de datos',
      'auxiliar de sistemas',
    ],
  },
};
