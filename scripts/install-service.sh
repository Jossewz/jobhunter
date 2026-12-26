#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/home/jossewz/Proyectos/job-hunter-bot"
UNIT_SRC_DIR="$PROJECT_DIR/systemd"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

if [[ ! -f "$PROJECT_DIR/.env" ]]; then
  echo "❌ Falta $PROJECT_DIR/.env"
  exit 1
fi

if ! grep -qE '^TELEGRAM_BOT_TOKEN=.+' "$PROJECT_DIR/.env"; then
  echo "❌ Configura primero TELEGRAM_BOT_TOKEN en $PROJECT_DIR/.env antes de instalar el servicio."
  exit 1
fi

mkdir -p "$UNIT_DIR"
cp "$UNIT_SRC_DIR/job-hunter-bot.service" "$UNIT_DIR/job-hunter-bot.service"
cp "$UNIT_SRC_DIR/job-hunter-bot.timer" "$UNIT_DIR/job-hunter-bot.timer"
cp "$UNIT_SRC_DIR/job-hunter-search.service" "$UNIT_DIR/job-hunter-search.service"
cp "$UNIT_SRC_DIR/job-hunter-search.timer" "$UNIT_DIR/job-hunter-search.timer"

systemctl --user disable --now job-hunter-bot.service 2>/dev/null || true
systemctl --user daemon-reload
systemctl --user enable --now job-hunter-bot.timer job-hunter-search.timer

echo "✅ Timers instalados y activos (bot bajo demanda cada 3 min + búsqueda cada 8 h)."
echo "Revisa logs del bot con: journalctl --user -u job-hunter-bot -f"
echo "Revisa timers con: systemctl --user list-timers | grep job-hunter"
