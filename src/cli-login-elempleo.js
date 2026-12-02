import { saveSessionCookies, withBraveContext } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

console.log('====================================================');
console.log('🔐 Abriendo ElEmpleo en el perfil de Brave del bot...');
console.log('1. Inicia sesión en ElEmpleo dentro de esa ventana.');
console.log('2. Espera aquí el aviso "✅ ¡Sesión de ElEmpleo guardada!"');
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

    await page.goto('https://www.elempleo.com/co/login', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    while (!closed) {
      try {
        const cookies = await context.cookies();
        const hasAuth = cookies.some((c) => c.name === '.ELEMPLEO' && c.value);
        if (hasAuth) {
          await saveSessionCookies(context);
          if (!announced) {
            announced = true;
            console.log(
              '\n✅ ¡Sesión de ElEmpleo guardada en data/session-cookies.json! Ya puedes cerrar esta ventana de Brave.',
            );
          }
        }
      } catch {
        // Context closed while polling
        break;
      }
      await sleep(2000);
    }
  },
  { headless: false },
);

console.log('✅ Ventana cerrada.');
