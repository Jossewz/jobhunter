#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/home/jossewz/Proyectos/job-hunter-bot"
UNIT_SRC="$PROJECT_DIR/systemd/job-hunter-bot.service"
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
cp "$UNIT_SRC" "$UNIT_DIR/job-hunter-bot.service"
systemctl --user daemon-reload
systemctl --user enable --now job-hunter-bot.service

echo "✅ Servicio instalado y en ejecución."
echo "Revisa logs con: journalctl --user -u job-hunter-bot -f"
