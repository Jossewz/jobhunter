import { saveSessionCookies, withBraveContext } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

console.log('====================================================');
console.log('🔐 Abriendo Magneto365 en el perfil de Brave del bot...');
console.log('1. Inicia sesión en Magneto dentro de esa ventana.');
console.log('2. Espera aquí el aviso "✅ ¡Sesión de Magneto guardada!"');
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

    await page.goto('https://www.magneto365.com/co/iniciar-sesion', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    while (!closed) {
      try {
        const cookies = await context.cookies();
        const hasAuth = cookies.some(
          (c) =>
            c.name === 'access_token' &&
            String(c.domain || '').toLowerCase().includes('magneto365.com') &&
            c.value,
        );
        if (hasAuth) {
          await saveSessionCookies(context);
          if (!announced) {
            announced = true;
            console.log(
              '\n✅ ¡Sesión de Magneto guardada en data/session-cookies.json! Ya puedes cerrar esta ventana de Brave.',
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
