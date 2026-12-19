#!/usr/bin/env bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js. Установи его с https://nodejs.org и запусти снова."
  exit 1
fi
if [ ! -d node_modules/electron/dist ]; then
  echo "Первый запуск: скачиваю зависимости..."
  npm install || exit 1
fi
exec npx electron . "$@"
