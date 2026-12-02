# Job Hunter Bot (Telegram + Brave + Playwright)

Bot privado para buscar vacantes en **Computrabajo**, **ElEmpleo** e **Indeed** (Cartagena presencial/híbrido y Remoto Colombia) y enviártelas a **Telegram** con botones de aprobación (`✅ Postular`, `❌ Descartar`, `🔗 Ver oferta`) para postular en dos pasos desde tu Fedora.

## 1. Crear tu bot en Telegram (`@BotFather`)

1. Abre Telegram y busca **`@BotFather`**.
2. Envía `/newbot` y sigue las instrucciones (nombre y usuario terminado en `bot`).
3. Copia el token que te entrega `@BotFather` y pégalo en `/home/jossewz/Proyectos/job-hunter-bot/.env` en `TELEGRAM_BOT_TOKEN=...`.

## 2. Obtener tu `TELEGRAM_CHAT_ID`

1. Inicia el bot manualmente por primera vez:
   ```bash
   cd /home/jossewz/Proyectos/job-hunter-bot
   npm start
   ```
2. Abre tu nuevo bot en Telegram (desde tu celular o escritorio) y envíale `/start`.
3. El bot te responderá con tu `TELEGRAM_CHAT_ID` numérico.
4. Pega ese número en `TELEGRAM_CHAT_ID=...` dentro de `.env` y reinicia el bot (`Ctrl+C` y `npm start`).

## 3. Iniciar sesión en los portales (perfil aislado de Brave)

El bot usa un perfil separado en `/home/jossewz/.config/brave-jobs` (sin tocar tu perfil personal de Brave).

```bash
cd /home/jossewz/Proyectos/job-hunter-bot
npm run login
```

1. Inicia sesión en **Computrabajo**, **ElEmpleo** e **Indeed**.
2. Desactiva **Brave Shields** en esos 3 sitios si bloquea botones o formularios.
3. Verifica que tu hoja de vida actualizada (`/home/jossewz/Documentos/Personal/CV_Jose_Manuel_Ayola_ATS.pdf`) ya esté cargada en tu perfil de cada portal.
4. Cierra esa ventana de Brave cuando termines.

## 4. Probar búsqueda local (sin Telegram)

```bash
npm run test-matcher
npm run test-search
```

## 5. Activar ejecución automática cada 4 horas (`systemd --user`)

Cuando ya tengas `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` en `.env`:

```bash
chmod +x /home/jossewz/Proyectos/job-hunter-bot/scripts/install-service.sh
/home/jossewz/Proyectos/job-hunter-bot/scripts/install-service.sh
```

Comandos útiles del servicio:
- Ver estado: `systemctl --user status job-hunter-bot`
- Ver logs en vivo: `journalctl --user -u job-hunter-bot -f`
- Reiniciar tras editar `.env`: `systemctl --user restart job-hunter-bot`

## Comandos en el chat de Telegram

- `/buscar` — Ejecuta una búsqueda inmediata.
- `/pendientes` — Reenvía vacantes guardadas pendientes de decidir.
- `/estado` — Muestra estadísticas y última búsqueda.
- `/filtros` — Muestra los criterios configurados.

> **Nota sobre verificaciones humanas y preguntas filtro:** Si un portal muestra un CAPTCHA/Cloudflare Turnstile, redirige a un sitio externo o pide responder preguntas filtro del empleador, el bot se detiene de inmediato, te envía una captura y te marca la oferta como **Requiere acción manual** con el enlace directo.
