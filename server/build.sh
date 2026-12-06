#!/bin/sh
# Copies the app into server/web so the server folder can be deployed on its own.
set -e
cd "$(dirname "$0")"
rm -rf web && mkdir web
cp -R ../web/index.html ../web/manifest.webmanifest ../web/exercise-photos ../web/icons web/
[ -d ../web/brand ] && cp -R ../web/brand web/ || true
echo "web/ ready: $(du -sh web | cut -f1)"
