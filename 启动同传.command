#!/bin/zsh
# Open only the Mac setup page. This launcher never starts a translation by itself.
set -eu
cd "${0:A:h}"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
    set +u
    source "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
    set -u
  fi
fi
if [[ -d /opt/homebrew/bin ]]; then export PATH="$PATH:/opt/homebrew/bin"; fi
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo "请先安装 Node.js 22.13 或更新版本。"
  exit 1
fi
port="$(node -e "if(require('node:fs').existsSync('.env.local'))process.loadEnvFile('.env.local'); console.log(Number(process.env.PORT || 4317))")"
url="http://localhost:${port}/setup"
if curl -fsS --max-time 2 "$url" 2>/dev/null | grep -q 'Hi There · 连接 iPhone'; then
  echo "同传服务已启动。$url"
  open "$url"
  exit 0
fi
if [[ ! -x node_modules/.bin/tsx ]]; then npm ci; fi
npm run build
echo "保持本窗口打开。结束服务时，按 Control + C。"
exec node --import tsx server/index.ts --ios --open
