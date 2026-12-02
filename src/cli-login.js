import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { ensurePersistSessionCookies } from './browser.js';

fs.mkdirSync(config.braveProfileDir, { recursive: true });
ensurePersistSessionCookies(config.braveProfileDir);

const urls = [
  'https://candidato.co.computrabajo.com/acceso/',
  'https://www.elempleo.com/co/login',
  'https://www.magneto365.com/co/iniciar-sesion',
  'https://mitrabajo.co/signin',
  'https://personas.serviciodeempleo.gov.co/',
  'https://secure.indeed.com/auth',
  'https://www.getonbrd.com/webpros/login',
  'https://co.talent.com/',
];

console.log('====================================================');
console.log('🔐 Abriendo Brave con el perfil dedicado de empleo:');
console.log(`   ${config.braveProfileDir}`);
console.log('');
console.log('Pasos recomendados:');
console.log('1. Inicia sesión en Computrabajo, ElEmpleo e Indeed.');
console.log('2. Si Brave Shields bloquea botones/formularios, desactívalo en esos 3 sitios.');
console.log('3. Verifica que tu CV actualizado esté cargado en cada portal.');
console.log('4. Cierra la ventana de Brave cuando termines para guardar la sesión.');
console.log('====================================================');

const child = spawn(
  config.bravePath,
  [
    `--user-data-dir=${config.braveProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    ...urls,
  ],
  { stdio: 'inherit' },
);

child.on('error', (err) => {
  console.error('❌ No se pudo abrir Brave:', err.message);
  process.exit(1);
});

child.on('exit', (code) => {
  console.log(`\n✅ Brave cerrado (código ${code ?? 0}). Sesión guardada en ${config.braveProfileDir}`);
});
