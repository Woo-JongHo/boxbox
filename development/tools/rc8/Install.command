#!/bin/bash
set -eu
cd -- "$(dirname -- "$0")"
if ! command -v node >/dev/null || ! command -v npx >/dev/null; then
  printf '%s\n' 'Node.js 22.22.3+ and npm are required. Open a terminal with Node.js on PATH and run bash Install.command.'
  exit 1
fi
node ./verify.cjs
npx --yes file:./boxbox-plugin-0.3.0-rc.8.tgz
printf '%s\n' '설치가 끝났습니다. 호스트를 다시 시작하고 훅을 검토한 뒤 새 세션에서 sample.ts 검사를 요청하세요.'
