import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { DATA_DIR, config } from './config.js';

let browserQueue = Promise.resolve();

export const SESSION_COOKIES_PATH = path.join(DATA_DIR, 'session-cookies.json');
const PORTAL_COOKIE_DOMAINS = [
  'elempleo.com',
  'computrabajo.com',
  'indeed.com',
  'magneto365.com',
  'mitrabajo.co',
  'serviciodeempleo.gov.co',
  'getonbrd.com',
  'talent.com',
];

function isPortalCookie(cookie) {
  const domain = String(cookie?.domain || '').toLowerCase().replace(/^\./, '');
  return PORTAL_COOKIE_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/**
 * Ensures Chromium/Brave preserves session-only cookies when closed normally.
 */
export function ensurePersistSessionCookies(profileDir) {
  try {
    const prefsPath = path.join(profileDir, 'Default', 'Preferences');
    if (!fs.existsSync(prefsPath)) return;
    const raw = fs.readFileSync(prefsPath, 'utf8');
    const prefs = JSON.parse(raw);
    if (prefs.session?.restore_on_startup === 1) return;
    prefs.session = { ...(prefs.session || {}), restore_on_startup: 1 };
    fs.writeFileSync(prefsPath, JSON.stringify(prefs));
  } catch {
    // Non-fatal if Preferences isn't initialized yet
  }
}

/**
 * Saves session-only portal cookies (such as ElEmpleo's .ELEMPLEO) into data/session-cookies.json.
 */
export async function saveSessionCookies(context) {
  const all = await context.cookies();
  const sessionCookies = all.filter(
    (c) =>
      isPortalCookie(c) &&
      (c.expires === -1 ||
        c.name === '.ELEMPLEO' ||
        c.name === 'access_token' ||
        c.name === '.ASPXAUTH' ||
        c.name === '_getonboard_session'),
  );
  if (sessionCookies.length === 0) return 0;

  let existing = [];
  if (fs.existsSync(SESSION_COOKIES_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SESSION_COOKIES_PATH, 'utf8'));
      if (Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = [];
    }
  }

  const merged = new Map();
  for (const c of existing) {
    if (c?.name && c?.domain) {
      merged.set(`${c.domain}|${c.path || '/'}|${c.name}`, c);
    }
  }
  for (const c of sessionCookies) {
    merged.set(`${c.domain}|${c.path || '/'}|${c.name}`, c);
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SESSION_COOKIES_PATH, JSON.stringify([...merged.values()], null, 2), {
    mode: 0o600,
  });
  return merged.size;
}

/**
 * Restores previously saved portal session cookies into an open Playwright context.
 */
export async function restoreSessionCookies(context) {
  if (!fs.existsSync(SESSION_COOKIES_PATH)) return 0;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSION_COOKIES_PATH, 'utf8'));
    if (!Array.isArray(raw)) return 0;
    const valid = raw.filter(
      (c) => c && typeof c.name === 'string' && typeof c.value === 'string' && typeof c.domain === 'string',
    );
    if (valid.length > 0) {
      await context.addCookies(valid);
    }
    return valid.length;
  } catch {
    return 0;
  }
}

/**
 * Serializes access to the persistent Brave profile directory so search and apply never collide.
 */
export function withBrowserLock(fn) {
  const run = browserQueue.then(() => fn());
  browserQueue = run.catch(() => {});
  return run;
}

/**
 * Opens the isolated Brave profile context inside the browser mutex and closes it cleanly.
 */
export async function withBraveContext(fn, options = {}) {
  return withBrowserLock(async () => {
    fs.mkdirSync(config.braveProfileDir, { recursive: true });
    ensurePersistSessionCookies(config.braveProfileDir);
    const context = await chromium.launchPersistentContext(config.braveProfileDir, {
      executablePath: config.bravePath,
      headless: options.headless ?? config.headlessBrowser,
      viewport: { width: 1366, height: 820 },
      locale: 'es-CO',
      ignoreDefaultArgs: ['--password-store=basic', '--use-mock-keychain'],
      args: ['--no-first-run', '--no-default-browser-check'],
    });
    try {
      await restoreSessionCookies(context);
      return await fn(context);
    } finally {
      await context.close().catch(() => {});
    }
  });
}

/**
 * Inspects URL, title, visible CAPTCHA widgets, and DOM text for anti-bot gates without bypassing them.
 */
export async function detectHumanChallenge(page) {
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');

    const info = await page
      .evaluate(() => {
        const isElementVisible = (el) => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 10 && rect.height > 10;
        };

        const bodyText = (document.body?.innerText || '').slice(0, 4000);
        const visibleIframes = Array.from(document.querySelectorAll('iframe'))
          .filter(isElementVisible)
          .map((el) => (el.getAttribute('src') || '').toLowerCase());

        const visibleRecaptcha =
          visibleIframes.some(
            (src) => src.includes('recaptcha') && !src.includes('size=invisible'),
          ) ||
          Array.from(document.querySelectorAll('.g-recaptcha')).some(isElementVisible);

        const visibleHcaptcha =
          visibleIframes.some((src) => src.includes('hcaptcha')) ||
          Array.from(document.querySelectorAll('.h-captcha')).some(isElementVisible);

        const allIframeSrcs = Array.from(document.querySelectorAll('iframe'))
          .map((el) => el.getAttribute('src') || '')
          .join(' ');
        const hasTurnstileInput = Boolean(
          document.querySelector('input[name="cf-turnstile-response"], .cf-turnstile'),
        );
        return {
          bodyText,
          allIframeSrcs,
          hasTurnstileInput,
          visibleRecaptcha,
          visibleHcaptcha,
        };
      })
      .catch(() => ({
        bodyText: '',
        allIframeSrcs: '',
        hasTurnstileInput: false,
        visibleRecaptcha: false,
        visibleHcaptcha: false,
      }));

    const combined = `${url}\n${title}\n${info.allIframeSrcs}\n${info.bodyText}`.toLowerCase();

    if (
      info.hasTurnstileInput ||
      combined.includes('challenges.cloudflare.com') ||
      combined.includes('just a moment') ||
      combined.includes('verify you are human') ||
      combined.includes('checking your browser') ||
      combined.includes('un momento, por favor') ||
      combined.includes('verificación adicional requerida') ||
      combined.includes('verificacion adicional requerida')
    ) {
      return { blocked: true, reason: 'Cloudflare / verificación humana detectada' };
    }

    if (info.visibleRecaptcha) {
      return { blocked: true, reason: 'reCAPTCHA visible detectado' };
    }

    if (info.visibleHcaptcha) {
      return { blocked: true, reason: 'hCaptcha visible detectado' };
    }

    if (
      combined.includes('additional verification required') ||
      combined.includes('security check') ||
      combined.includes('verificación de seguridad')
    ) {
      return { blocked: true, reason: 'Control de verificación de seguridad detectado' };
    }

    return { blocked: false, reason: null };
  } catch {
    return { blocked: false, reason: null };
  }
}
