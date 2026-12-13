#!/usr/bin/env bash
# Signs the Android build from GitHub with your upload key, checks it, and makes an APK to install on a phone.
#   bash tools/sign-release.sh path/to/fitpilot-upload.keystore
# Before: download the newest FitPilot-unsigned.aab from the repo's "android-build" branch (or the Android build run's
# artifact) into this folder. Needs Java 17+ and bundletool (https://github.com/google/bundletool/releases).
# The keystore password is asked for on screen and never saved. Keep the keystore out of the repo.
set -euo pipefail
KS="${1:?Give the path to fitpilot-upload.keystore}"
AAB="${AAB:-FitPilot-unsigned.aab}"
BT="${BUNDLETOOL:-bundletool.jar}"
[ -f "$AAB" ] || { echo "Put FitPilot-unsigned.aab here first (or set AAB=path)"; exit 1; }
[ -f "$BT" ] || { echo "Download bundletool.jar here first (or set BUNDLETOOL=path)"; exit 1; }
read -rsp "Keystore password: " PW; echo
PWF="$(mktemp)"; trap 'rm -f "$PWF"' EXIT; printf '%s' "$PW" > "$PWF"; chmod 600 "$PWF"

cp "$AAB" Calros.aab
jarsigner -sigalg SHA256withRSA -digestalg SHA-256 -keystore "$KS" -storepass:file "$PWF" Calros.aab fitpilot > /dev/null
java -jar "$BT" validate --bundle=Calros.aab > /dev/null
rm -f Calros.apks
java -jar "$BT" build-apks --bundle=Calros.aab --output=Calros.apks --mode=universal --ks="$KS" --ks-key-alias=fitpilot --ks-pass="file:$PWF" > /dev/null
unzip -o -q Calros.apks universal.apk && mv universal.apk Calros.apk && rm -f Calros.apks
echo "Signed: Calros.aab (upload this to Play Console) and Calros.apk (install on a phone to test)."
