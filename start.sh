#!/bin/sh
# macOS / Linux launcher. Needs Node.js 22.13 or newer.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm ci --omit=dev || exit 1
exec npm start
