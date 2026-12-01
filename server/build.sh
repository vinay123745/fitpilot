#!/bin/sh
# Copies the app into server/web so the server folder can be deployed on its own.
set -e
cd "$(dirname "$0")"
rm -rf web && mkdir web
cp -R ../web/index.html ../web/manifest.webmanifest ../web/3d ../web/icons ../web/brand ../web/vendor web/
echo "web/ ready: $(du -sh web | cut -f1)"
