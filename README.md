# Job Hunter Bot (Telegram + Playwright)

Bot privado de **Telegram** en dos pasos (*human-in-the-loop*) que busca vacantes en **Computrabajo**, **ElEmpleo**, **Magneto365**, **MiTrabajo.co** e **Indeed**, extrae la **experiencia requerida** y un **resumen corto**, y solo postula cuando tú tocas **`✅ Postular`** desde el chat.

> Para la guía completa paso a paso (con capturas conceptuales, personalización y solución de problemas), abre [Documentacion_Job_Hunter_Bot.pdf](./Documentacion_Job_Hunter_Bot.pdf).

---

## Requisitos

- **Node.js v22 LTS o superior** (requerido por `node:sqlite` nativo).
- Un navegador basado en **Chromium**: **Microsoft Edge**, **Google Chrome**, **Brave** o **Chromium** *(Firefox/Safari no son compatibles)*.

| Navegador | Ruta típica en Windows (`BRAVE_PATH`) | Ruta típica en Linux (`BRAVE_PATH`) |
| :--- | :--- | :--- |
| **Microsoft Edge** | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` | `/usr/bin/microsoft-edge` |
| **Google Chrome** | `C:\Program Files\Google\Chrome\Application\chrome.exe` | `/usr/bin/google-chrome` |
| **Brave** | `C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe` | `/usr/bin/brave-browser` |

---

## Instalación rápida

### 1. Clonar, instalar y crear `.env`

- **Windows (PowerShell / CMD):**
  ```powershell
  git clone https://github.com/Jossewz/jobhunter.git
  cd jobhunter
  npm install
  copy .env.example .env
  ```
- **Linux (Bash / Zsh):**
  ```bash
  git clone https://github.com/Jossewz/jobhunter.git
  cd jobhunter
  npm install
  cp .env.example .env
  ```

Edita `.env` con las rutas de tu navegador (`BRAVE_PATH`), una carpeta dedicada para el perfil aislado (`BRAVE_PROFILE_DIR`) y la ruta de tu hoja de vida (`CV_PATH`).

### 2. Conectar Telegram (`@BotFather`)

1. En Telegram habla con **`@BotFather`**, envía `/newbot` y pega el token en `TELEGRAM_BOT_TOKEN=` dentro de `.env`.
2. Ejecuta `npm start`, abre tu bot en Telegram y envíale **`/start`**.
3. Copia el `TELEGRAM_CHAT_ID` numérico que te responde, pégalo en `.env` y detén el bot (`Ctrl + C`).

### 3. Guardar sesiones en los portales

1. Ejecuta `npm run login`, inicia sesión en **Computrabajo**, **MiTrabajo.co** e **Indeed** (si usas Brave, desactiva Shields en esos sitios si bloquea botones) y **cierra la ventana al terminar**.
2. **ElEmpleo** y **Magneto365** usan cookies temporales de sesión que el navegador borra al cerrarse; para guardarlas de forma persistente ejecuta una vez cada comando:
   ```bash
   npm run login-elempleo
   npm run login-magneto
   ```
   En cada ventana inicia sesión, espera el aviso **`✅ ¡Sesión de ... guardada en data/session-cookies.json!`** y luego ciérrala.

> **Importante:** mantén siempre cerrada la ventana de login cuando el bot esté corriendo para no bloquear el perfil.

### 4. Probar

```bash
npm run test-matcher
npm run test-search
```

---

## Ejecución automática en segundo plano

- **Windows — Programador de tareas (`taskschd.msc`):**
  - Desencadenador: **Al iniciar sesión**.
  - Programa: `C:\Program Files\nodejs\node.exe`
  - Argumentos: `--no-warnings --dns-result-order=ipv4first --no-network-family-autoselection src\bot.js`
  - Iniciar en: carpeta donde clonaste el proyecto.
  - *(Alternativa con PM2: `pm2 start src\bot.js --name job-hunter-bot --node-args="--no-warnings --dns-result-order=ipv4first --no-network-family-autoselection"`).*
- **Linux — `systemd --user` (servicio bajo demanda):**
  - Ajusta las rutas de tu carpeta en `systemd/job-hunter-bot.service`, `systemd/job-hunter-search.service` y `scripts/install-service.sh`, luego ejecuta:
    ```bash
    chmod +x scripts/install-service.sh
    ./scripts/install-service.sh
    ```
  - **Cómo funciona:** `job-hunter-bot.timer` lanza `src/bot.js --once` cada **3 minutos**. Si no hay mensajes nuevos en Telegram, termina en 1–2 segundos (0 procesos fijos en memoria). Si llega un comando o botón, lo atiende y mantiene la sesión abierta hasta **10 minutos** de inactividad antes de cerrarse.
  - **Latencia:** al enviar `/buscar` (u otro comando), el bot tarda hasta 3 min en despertar.
  - **Tiempo de sesión configurable:** define `BOT_IDLE_MINUTES` en el unit de systemd (o en `.env` si se exporta al entorno) para ajustar los minutos de espera antes de cerrarse.
  - **Modo permanente opcional:** ejecuta `node src/bot.js` (sin `--once`) si alguna vez prefieres dejarlo escuchando de forma continua.
  - Logs: `journalctl --user -u job-hunter-bot -f` · Timers: `systemctl --user list-timers | grep job-hunter`.

---

## Comandos en Telegram

- `/buscar` — Ejecuta una búsqueda inmediata.
- `/pendientes` — Reenvía vacantes guardadas pendientes de decidir.
- `/indeed` — Accesos directos en 1 toque a Indeed (`< 24h` y últimos 3 días).
- `/estado` · `/filtros` · `/ayuda` — Estadísticas, filtros activos y comandos.

> **Anti-bot y preguntas filtro:** el bot nunca intenta saltarse CAPTCHAs/Cloudflare ni responder cuestionarios del empleador; ante esos casos toma captura y marca la oferta como **Requiere acción manual** con el enlace directo.
