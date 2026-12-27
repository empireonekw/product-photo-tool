#!/bin/bash
# Double-click to start the tool. Close this window to stop it.
cd "$(dirname "$0")" || exit 1
if curl -s -o /dev/null http://localhost:4000; then open http://localhost:4000; exit; fi
[ -d node_modules ] || npm install
[ -f client/dist/index.html ] || npm run build
(until curl -s -o /dev/null http://localhost:4000; do sleep 1; done; open http://localhost:4000) &
npm start
