#!/usr/bin/env bash
# Copy the model bundle into a React Native app so it ships inside the APK / IPA ("bundled" source).
#   bash scripts/install_model_files.sh <path-to-RN-app> [bundle_dir]
# bundle_dir defaults to this repo's model/ folder.
# Android: <app>/android/app/src/main/assets/cb-translation/   (nothing else to do)
# iOS:     <app>/ios/cb-translation/  -> in Xcode: drag the folder into the project, choose "Create folder references",
#          tick the app target (it must appear as a blue folder under Build Phases > Copy Bundle Resources).
set -euo pipefail
APP="${1:?usage: install_model_files.sh <path-to-RN-app> [bundle_dir]}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE="${2:-$HERE/model}"
FILES=(encoder.onnx decoder_step.onnx embedding.int8.bin)
for f in "${FILES[@]}"; do [ -f "$BUNDLE/$f" ] || { echo "missing $BUNDLE/$f"; exit 1; }; done

if [ -d "$APP/android" ]; then
  D="$APP/android/app/src/main/assets/cb-translation"; mkdir -p "$D"
  for f in "${FILES[@]}"; do cp "$BUNDLE/$f" "$D/"; done
  echo "android: copied to $D"
fi
if [ -d "$APP/ios" ]; then
  D="$APP/ios/cb-translation"; mkdir -p "$D"
  for f in "${FILES[@]}"; do cp "$BUNDLE/$f" "$D/"; done
  echo "ios: copied to $D  (add it to Xcode as a folder reference, see header of this script)"
fi
# integrity check against the hashes the app verifies (model/manifest.json)
( cd "$BUNDLE" && shasum -a 256 "${FILES[@]}" )
