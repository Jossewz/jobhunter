import { saveSessionCookies, withBraveContext } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

console.log('====================================================');
console.log('🔐 Abriendo Get on Board en el perfil de Brave del bot...');
console.log('1. Crea tu cuenta o inicia sesión en getonbrd.com.');
console.log('2. Sube tu CV en tu perfil de Get on Board (CV_Jose_Manuel_Ayola_ATS.pdf).');
console.log('3. Espera aquí el aviso "✅ ¡Sesión de Get on Board guardada!"');
console.log('   y luego cierra la ventana de Brave.');
console.log('   (Nota: Talent.com Colombia es agregador sin cuenta de candidato;');
console.log('    redirige directo al portal de cada empresa).');
console.log('====================================================');

await withBraveContext(
  async (context) => {
    const page = context.pages()[0] || (await context.newPage());
    let closed = false;
    let announced = false;

    context.on('close', () => {
      closed = true;
    });

    await page.goto('https://www.getonbrd.com/webpros/login', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    while (!closed) {
      try {
        const currentUrl = page.url().toLowerCase();
        const isLoggedPage =
          currentUrl.includes('getonbrd.com') &&
          !currentUrl.includes('/login') &&
          !currentUrl.includes('/sign_in') &&
          !currentUrl.includes('/register');

        const cookies = await context.cookies();
        const hasSession = cookies.some(
          (c) =>
            String(c.domain || '').toLowerCase().includes('getonbrd.com') &&
            (c.name === '_getonboard_session' || c.name === 'remember_webpro_token') &&
            c.value,
        );

        if (isLoggedPage && hasSession) {
          await saveSessionCookies(context);
          if (!announced) {
            announced = true;
            console.log(
              '\n✅ ¡Sesión de Get on Board guardada en data/session-cookies.json! Termina de subir tu CV si deseas y cierra la ventana de Brave.',
            );
          }
        }
      } catch {
        break;
      }
      await sleep(2000);
    }
  },
  { headless: false },
);

console.log('✅ Ventana cerrada.');
