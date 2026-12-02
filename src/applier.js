import fs from 'node:fs';
import path from 'node:path';
import { SCREENSHOTS_DIR, config } from './config.js';
import { detectHumanChallenge, withBraveContext } from './browser.js';

async function takeShot(page, jobId) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const shotPath = path.join(SCREENSHOTS_DIR, `job-${jobId}-${Date.now()}.png`);
  await page.screenshot({ path: shotPath, fullPage: false }).catch(() => {});
  return fs.existsSync(shotPath) ? shotPath : null;
}

async function getBodyLower(page) {
  return page
    .evaluate(() => (document.body?.innerText || '').toLowerCase())
    .catch(() => '');
}

async function findFirstVisible(page, selectors) {
  for (const sel of selectors) {
    const group = page.locator(sel);
    const count = await group.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const loc = group.nth(i);
      const visible = await loc.isVisible().catch(() => false);
      if (visible) return loc;
    }
  }
  return null;
}

async function hasScreeningQuestions(page) {
  return page
    .evaluate(() => {
      const ignoredControlPattern = /^(cargo|lugar|buscar|search|location|q|keyword)$/i;
      const visibleControls = Array.from(
        document.querySelectorAll('form textarea, form select, form input[type="radio"], form input[type="text"]'),
      ).filter((el) => {
        if (el.closest('header, nav, footer, [role="search"], .search_box, .header, .navbar')) {
          return false;
        }
        const meta = `${el.getAttribute('name') || ''} ${el.getAttribute('id') || ''} ${el.getAttribute('placeholder') || ''}`;
        if (ignoredControlPattern.test((el.getAttribute('name') || '').trim())) return false;
        if (/cargo|lugar|buscar|search|location/i.test(meta)) return false;

        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
      });
      const text = (document.body?.innerText || '').toLowerCase();
      const mentionsQuestions =
        text.includes('preguntas de selección') ||
        text.includes('preguntas del empleador') ||
        text.includes('cuestionario') ||
        text.includes('responde las siguientes preguntas') ||
        text.includes('salario pretendido');
      return visibleControls.length > 0 && mentionsQuestions ? true : visibleControls.length >= 2;
    })
    .catch(() => false);
}

const COMPUTRABAJO_CONFIRMED_PHRASES = [
  'te aplicaste correctamente',
  'hemos adjuntado tu hoja de vida',
  'haz seguimiento del proceso desde mis postulaciones',
  'te has postulado',
  'postulación enviada',
  'postulacion enviada',
  'ya te postulaste',
  'ya estás postulado',
  'ya te aplicaste',
  'ya aplicaste',
  'aplicación enviada',
  'tu cv ha sido enviado',
  '¡postulación realizada!',
  'aplicaste a esta oferta',
];

function isComputrabajoConfirmed(bodyLower) {
  return COMPUTRABAJO_CONFIRMED_PHRASES.some((phrase) => bodyLower.includes(phrase));
}

async function handleComputrabajo(page, job) {
  const initialBody = await getBodyLower(page);
  if (isComputrabajoConfirmed(initialBody)) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya figurabas como postulado en esta oferta.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'a[data-href-offer-apply]',
    'a.b_primary:has-text("Aplicar")',
    'button:has-text("Aplicar")',
    'a:has-text("Aplicar")',
    'a[data-apply]',
    'button:has-text("Postularme")',
    'a:has-text("Postularme")',
    'button:has-text("Postular")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No se encontró botón de postulación directa en Computrabajo.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(2500);

  const challenge = await detectHumanChallenge(page);
  if (challenge.blocked) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: `${challenge.reason}. Ábrela manualmente para completar.`,
      screenshotPath,
    };
  }

  const currentUrl = page.url().toLowerCase();
  const midBody = await getBodyLower(page);
  if (
    currentUrl.includes('candidato.co.computrabajo.com/acceso') ||
    currentUrl.includes('/acceso') ||
    currentUrl.includes('/login') ||
    midBody.includes('accede a tu cuenta') ||
    midBody.includes('ingresa tu e-mail') ||
    midBody.includes('inicia sesión para postular')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en Computrabajo (perfil Brave del bot). Ejecuta "npm run login" e inicia sesión.',
      screenshotPath,
    };
  }

  if (!currentUrl.includes('computrabajo.com')) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'La vacante redirigió a un portal externo de la empresa.',
      screenshotPath,
    };
  }

  if (isComputrabajoConfirmed(midBody)) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Postulación enviada en Computrabajo.', screenshotPath };
  }

  if (await hasScreeningQuestions(page)) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'La oferta pide preguntas filtro del empleador. Complétala manualmente con el enlace.',
      screenshotPath,
    };
  }

  // Some quick applies show a simple confirm button without screening questions
  const confirmBtn = await findFirstVisible(page, [
    'button:has-text("Enviar postulación")',
    'button:has-text("Confirmar postulación")',
    'a:has-text("Enviar postulación")',
    'button:has-text("Enviar mi CV")',
    'button:has-text("Continuar")',
  ]);
  if (confirmBtn) {
    await confirmBtn.click();
    await page.waitForTimeout(2500);
  }

  const afterBody = await getBodyLower(page);
  const screenshotPath = await takeShot(page, job.id);

  if (isComputrabajoConfirmed(afterBody)) {
    return { status: 'applied', message: 'Postulación enviada en Computrabajo.', screenshotPath };
  }

  return {
    status: 'manual_required',
    message: 'No se pudo confirmar el envío automático (puede requerir login, confirmación o datos extra).',
    screenshotPath,
  };
}

async function handleElempleo(page, job) {
  const initialBody = await getBodyLower(page);
  if (
    initialBody.includes('ya aplicaste') ||
    initialBody.includes('ya te postulaste') ||
    initialBody.includes('aplicación exitosa')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya habías aplicado a esta oferta en ElEmpleo.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'button.js-apply-offer-btn',
    'button.aplicar-oferta-detalle',
    'button:has-text("Postularme a oferta")',
    'button:has-text("Postularme a la oferta")',
    'button.js-apply-quick-offer',
    '.js-btn-apply',
    'button:has-text("Aplicar a oferta")',
    'a:has-text("Aplicar a oferta")',
    'button:has-text("Aplicar")',
    'a:has-text("Aplicar")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No se encontró botón de aplicación directa en ElEmpleo.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(2500);

  const challenge = await detectHumanChallenge(page);
  if (challenge.blocked) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'manual_required', message: `${challenge.reason}.`, screenshotPath };
  }

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);

  if (
    currentUrl.includes('/login') ||
    currentUrl.includes('/ingreso') ||
    afterBody.includes('inicia sesión') ||
    afterBody.includes('iniciar sesión') ||
    afterBody.includes('ingresa a tu cuenta')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en ElEmpleo. Ejecuta "npm run login" para guardar tu sesión.',
      screenshotPath,
    };
  }

  if (!currentUrl.includes('elempleo.com')) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'La vacante redirigió a un portal externo de la empresa.',
      screenshotPath,
    };
  }

  if (await hasScreeningQuestions(page)) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'ElEmpleo solicita preguntas filtro adicionales. Respóndelas manualmente.',
      screenshotPath,
    };
  }

  const screenshotPath = await takeShot(page, job.id);
  if (
    afterBody.includes('aplicaste a esta oferta') ||
    afterBody.includes('postulación exitosa') ||
    afterBody.includes('postulacion exitosa') ||
    afterBody.includes('ya aplicaste')
  ) {
    return { status: 'applied', message: 'Postulación enviada en ElEmpleo.', screenshotPath };
  }

  return {
    status: 'manual_required',
    message: 'ElEmpleo requiere completar o confirmar la aplicación manualmente.',
    screenshotPath,
  };
}

async function handleIndeed(page, job) {
  const initialBody = await getBodyLower(page);
  if (
    initialBody.includes('ya te postulaste') ||
    initialBody.includes('tu postulación se envió')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya figurabas como postulado en Indeed.', screenshotPath };
  }

  const externalBtn = await findFirstVisible(page, [
    'button:has-text("Postularse en el sitio web")',
    'a:has-text("Postularse en el sitio web")',
    'button:has-text("Apply on company site")',
    'a:has-text("Apply on company site")',
  ]);
  if (externalBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Vacante en portal externo de la empresa.',
      screenshotPath,
    };
  }

  const applyBtn = await findFirstVisible(page, [
    '#indeedApplyButton',
    'button:has-text("Postularse ahora")',
    'button:has-text("Apply now")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No se encontró botón de Indeed Apply directo.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(3000);

  const challenge = await detectHumanChallenge(page);
  if (challenge.blocked) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'manual_required', message: `${challenge.reason}.`, screenshotPath };
  }

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);

  if (
    currentUrl.includes('secure.indeed.com/auth') ||
    afterBody.includes('iniciar sesión') ||
    afterBody.includes('sign in')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en Indeed. Ejecuta "npm run login" para iniciar sesión.',
      screenshotPath,
    };
  }

  // Check if file input for CV is present and simple continue flow is requested without screening questions
  const fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count().catch(() => 0)) > 0 && fs.existsSync(config.cvPath)) {
    await fileInput.setInputFiles(config.cvPath).catch(() => {});
    await page.waitForTimeout(1000);
  }

  if (await hasScreeningQuestions(page)) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Indeed solicita preguntas del empleador. Complétala manualmente con el enlace.',
      screenshotPath,
    };
  }

  // Attempt at most 2 simple "Continuar / Enviar" clicks if no custom questions exist
  for (let step = 0; step < 2; step++) {
    const submitBtn = await findFirstVisible(page, [
      'button:has-text("Enviar postulación")',
      'button:has-text("Submit your application")',
    ]);
    if (submitBtn) {
      await submitBtn.click();
      await page.waitForTimeout(2500);
      break;
    }

    const continueBtn = await findFirstVisible(page, [
      'button:has-text("Continuar")',
      'button:has-text("Continue")',
    ]);
    if (!continueBtn) break;

    await continueBtn.click();
    await page.waitForTimeout(2000);

    const stepChallenge = await detectHumanChallenge(page);
    if (stepChallenge.blocked) {
      const screenshotPath = await takeShot(page, job.id);
      return { status: 'manual_required', message: `${stepChallenge.reason}.`, screenshotPath };
    }
    if (await hasScreeningQuestions(page)) {
      const screenshotPath = await takeShot(page, job.id);
      return {
        status: 'manual_required',
        message: 'Aparecieron preguntas del empleador en el paso siguiente.',
        screenshotPath,
      };
    }
  }

  const finalBody = await getBodyLower(page);
  const screenshotPath = await takeShot(page, job.id);
  if (
    finalBody.includes('tu postulación se envió') ||
    finalBody.includes('se envió tu postulación') ||
    finalBody.includes('has aplicado') ||
    finalBody.includes('your application has been submitted')
  ) {
    return { status: 'applied', message: 'Postulación enviada en Indeed.', screenshotPath };
  }

  return {
    status: 'manual_required',
    message: 'La postulación en Indeed quedó pendiente de revisión o pasos adicionales.',
    screenshotPath,
  };
}

async function handleMagneto(page, job) {
  const initialBody = await getBodyLower(page);
  if (
    initialBody.includes('ya aplicaste') ||
    initialBody.includes('ya te postulaste') ||
    initialBody.includes('aplicación exitosa') ||
    initialBody.includes('postulación exitosa')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya figurabas postulado en Magneto.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'button[class*="magneto-apply"]',
    'button[class*="applyButton_apply-btn"]',
    'button:has-text("Aplicar")',
    'a:has-text("Aplicar")',
    'button:has-text("Postularme")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No se encontró botón de postulación directa en Magneto.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(2500);

  const challenge = await detectHumanChallenge(page);
  if (challenge.blocked) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'manual_required', message: `${challenge.reason}.`, screenshotPath };
  }

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);

  if (
    currentUrl.includes('iniciar-sesion') ||
    currentUrl.includes('sign-in') ||
    currentUrl.includes('login') ||
    afterBody.includes('inicia sesión para aplicar') ||
    afterBody.includes('ingresa a tu cuenta')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en Magneto. Ejecuta "npm run login" e inicia sesión.',
      screenshotPath,
    };
  }

  if (!currentUrl.includes('magneto365.com')) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'La vacante de Magneto redirigió a un portal externo.',
      screenshotPath,
    };
  }

  if (
    afterBody.includes('ya aplicaste') ||
    afterBody.includes('aplicación enviada') ||
    afterBody.includes('aplicación exitosa') ||
    afterBody.includes('postulación exitosa') ||
    afterBody.includes('te has postulado')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Postulación enviada en Magneto.', screenshotPath };
  }

  if (await hasScreeningQuestions(page)) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Magneto solicita preguntas filtro del empleador. Complétala manualmente.',
      screenshotPath,
    };
  }

  const screenshotPath = await takeShot(page, job.id);
  return {
    status: 'manual_required',
    message: 'Magneto requiere confirmación o pasos adicionales manuales.',
    screenshotPath,
  };
}

async function handleMitrabajo(page, job) {
  await page.waitForTimeout(1500);
  const initialBody = await getBodyLower(page);
  if (
    initialBody.includes('ya aplicaste') ||
    initialBody.includes('ya te postulaste') ||
    initialBody.includes('postulación exitosa')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya figurabas postulado en MiTrabajo.co.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'button:has-text("Postularme")',
    'button:has-text("Aplicar")',
    'a:has-text("Postularme")',
    'a:has-text("Aplicar")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No se encontró botón de postulación directa en MiTrabajo.co.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(2500);

  const challenge = await detectHumanChallenge(page);
  if (challenge.blocked) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'manual_required', message: `${challenge.reason}.`, screenshotPath };
  }

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);

  if (
    currentUrl.includes('/signin') ||
    currentUrl.includes('/login') ||
    afterBody.includes('iniciar sesión') ||
    afterBody.includes('ingresa tu contraseña')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en MiTrabajo.co. Ejecuta "npm run login" e inicia sesión.',
      screenshotPath,
    };
  }

  if (
    afterBody.includes('ya aplicaste') ||
    afterBody.includes('postulación exitosa') ||
    afterBody.includes('te has postulado') ||
    afterBody.includes('aplicación enviada')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Postulación enviada en MiTrabajo.co.', screenshotPath };
  }

  const screenshotPath = await takeShot(page, job.id);
  return {
    status: 'manual_required',
    message: 'MiTrabajo.co requiere confirmación o pasos adicionales manuales.',
    screenshotPath,
  };
}

async function handleSpe(page, job) {
  await page.waitForTimeout(1500);
  const initialBody = await getBodyLower(page);
  if (
    initialBody.includes('ya te encuentras postulado') ||
    initialBody.includes('ya aplicaste') ||
    initialBody.includes('postulación exitosa')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'applied', message: 'Ya figurabas postulado en SPE / Comfenalco.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'button:has-text("Postular")',
    'a:has-text("Postular")',
    'input[type="submit"][value*="Postular" i]',
    'button:has-text("Aplicar")',
    'a:has-text("Aplicar")',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'Inicia sesión en personas.serviciodeempleo.gov.co (SPE / Comfenalco) y postúlate con el enlace.',
      screenshotPath,
    };
  }

  await applyBtn.click();
  await page.waitForTimeout(2500);

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);
  const screenshotPath = await takeShot(page, job.id);

  if (
    currentUrl.includes('login') ||
    afterBody.includes('iniciar sesión') ||
    afterBody.includes('número de documento')
  ) {
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en SPE / Comfenalco. Ejecuta "npm run login" e inicia sesión en personas.serviciodeempleo.gov.co.',
      screenshotPath,
    };
  }

  if (
    afterBody.includes('postulación exitosa') ||
    afterBody.includes('se ha postulado') ||
    afterBody.includes('ya te encuentras postulado')
  ) {
    return { status: 'applied', message: 'Postulación enviada en SPE / Comfenalco.', screenshotPath };
  }

  return {
    status: 'manual_required',
    message: 'SPE / Comfenalco requiere confirmación manual desde el enlace.',
    screenshotPath,
  };
}

async function handleGetonbrd(page, job) {
  const body = await getBodyLower(page);

  if (
    body.includes('ya postulaste') ||
    body.includes('already applied') ||
    body.includes('postulación enviada') ||
    body.includes('application sent')
  ) {
    const screenshotPath = await takeShot(page, job.id);
    return { status: 'already_applied', message: 'Ya te habías postulado en Get on Board.', screenshotPath };
  }

  const applyBtn = await findFirstVisible(page, [
    'a:has-text("Postular")',
    'button:has-text("Postular")',
    'a:has-text("Apply")',
    'button:has-text("Apply")',
    '[data-test="apply-button"]',
  ]);

  if (!applyBtn) {
    const screenshotPath = await takeShot(page, job.id);
    return {
      status: 'manual_required',
      message: 'No encontré el botón de postular en Get on Board. Ábrela manualmente desde el enlace.',
      screenshotPath,
    };
  }

  await applyBtn.click({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const afterChallenge = await detectHumanChallenge(page);
  const screenshotPath = await takeShot(page, job.id);

  if (afterChallenge.blocked) {
    return {
      status: 'manual_required',
      message: `${afterChallenge.reason}. Completa la postulación manualmente desde el enlace.`,
      screenshotPath,
    };
  }

  const currentUrl = page.url().toLowerCase();
  const afterBody = await getBodyLower(page);

  if (
    currentUrl.includes('/login') ||
    currentUrl.includes('/sign_in') ||
    afterBody.includes('inicia sesión') ||
    afterBody.includes('sign in')
  ) {
    return {
      status: 'manual_required',
      message: 'Sesión no iniciada en Get on Board. Ejecuta "npm run login-getonbrd" para guardar tu sesión.',
      screenshotPath,
    };
  }

  if (await hasScreeningQuestions(page)) {
    return {
      status: 'manual_required',
      message: 'Get on Board pide responder preguntas de la empresa. Complétalas manualmente desde el enlace.',
      screenshotPath,
    };
  }

  const confirmBtn = await findFirstVisible(page, [
    'button[type="submit"]:has-text("Postular")',
    'button[type="submit"]:has-text("Enviar")',
    'button[type="submit"]:has-text("Apply")',
    'input[type="submit"][value*="Postular" i]',
  ]);

  if (confirmBtn) {
    await confirmBtn.click({ timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(3000);
    const finalShot = await takeShot(page, job.id);
    const finalBody = await getBodyLower(page);
    if (
      finalBody.includes('postulación enviada') ||
      finalBody.includes('ya postulaste') ||
      finalBody.includes('application sent') ||
      finalBody.includes('already applied')
    ) {
      return { status: 'applied', message: 'Postulación enviada en Get on Board.', screenshotPath: finalShot };
    }
    return {
      status: 'manual_required',
      message: 'Get on Board requiere completar o confirmar la postulación manualmente desde el enlace.',
      screenshotPath: finalShot,
    };
  }

  return {
    status: 'manual_required',
    message: 'Get on Board requiere completar la postulación manualmente desde el enlace.',
    screenshotPath,
  };
}

/**
 * Attempts a two-step approved application for a single job using the isolated Brave profile.
 * Never fabricates screening answers or bypasses CAPTCHAs.
 */
export async function applyToJob(job) {
  return withBraveContext(async (context) => {
    const page = context.pages()[0] || (await context.newPage());
    try {
      await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);

      const challenge = await detectHumanChallenge(page);
      if (challenge.blocked) {
        const screenshotPath = await takeShot(page, job.id);
        return {
          status: 'manual_required',
          message: `${challenge.reason}. Ábrela manualmente desde el enlace.`,
          screenshotPath,
        };
      }

      if (job.portal === 'computrabajo') {
        return await handleComputrabajo(page, job);
      }
      if (job.portal === 'elempleo') {
        return await handleElempleo(page, job);
      }
      if (job.portal === 'indeed') {
        return await handleIndeed(page, job);
      }
      if (job.portal === 'magneto') {
        return await handleMagneto(page, job);
      }
      if (job.portal === 'mitrabajo') {
        return await handleMitrabajo(page, job);
      }
      if (job.portal === 'spe') {
        return await handleSpe(page, job);
      }
      if (job.portal === 'getonbrd') {
        return await handleGetonbrd(page, job);
      }
      if (job.portal === 'talent') {
        const screenshotPath = await takeShot(page, job.id);
        return {
          status: 'manual_required',
          message: 'Talent.com redirige al portal original de la empresa. Ábrela manualmente con el enlace.',
          screenshotPath,
        };
      }

      const screenshotPath = await takeShot(page, job.id);
      return {
        status: 'manual_required',
        message: `Portal no soportado para auto-postulación: ${job.portal}`,
        screenshotPath,
      };
    } catch (err) {
      const screenshotPath = await takeShot(page, job.id);
      return {
        status: 'error',
        message: `Error intentando postular: ${err.message}`,
        screenshotPath,
      };
    }
  });
}
