#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f "package.json" ]; then
  echo "[错误] 未找到 package.json，请在项目根目录运行此脚本"
  exit 1
fi

exec node scripts/dev-all.mjs "$@"
