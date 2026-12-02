import { saveSessionCookies, withBraveContext } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

console.log('====================================================');
console.log('🔐 Abriendo SPE / Comfenalco en el perfil de Brave del bot...');
console.log('1. Inicia sesión en personas.serviciodeempleo.gov.co.');
console.log('2. Espera aquí el aviso "✅ ¡Sesión de SPE guardada!"');
console.log('   y luego cierra la ventana de Brave.');
console.log('====================================================');

await withBraveContext(
  async (context) => {
    const page = context.pages()[0] || (await context.newPage());
    let closed = false;
    let announced = false;

    context.on('close', () => {
      closed = true;
    });

    await page.goto('https://personas.serviciodeempleo.gov.co/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    while (!closed) {
      try {
        const cookies = await context.cookies();
        const hasAuth = cookies.some(
          (c) =>
            c.name === '.ASPXAUTH' &&
            String(c.domain || '').toLowerCase().includes('serviciodeempleo.gov.co') &&
            c.value,
        );
        if (hasAuth) {
          await saveSessionCookies(context);
          if (!announced) {
            announced = true;
            console.log(
              '\n✅ ¡Sesión de SPE guardada en data/session-cookies.json! Ya puedes cerrar esta ventana de Brave.',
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
