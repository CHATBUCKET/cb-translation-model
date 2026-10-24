#!/usr/bin/env bash
# UI test of the demo screen (example/App.tsx, i.e. the useTranslator() hook) over adb:
# launch -> wait until the model is ready -> tap each target chip + "Translate" -> read the output from the screen.
#   bash test/demo_ui_test.sh <apk built with example/App.tsx (modelBaseUrl http://localhost:8080)> <model_dir> [adb-serial]
set -uo pipefail
APK="${1:?apk}"; MODEL="${2:?model dir}"; SERIAL="${3:-localhost:5555}"
PKG=com.cbtranslatetest
A="adb -s $SERIAL"
( cd "$MODEL" && exec python3 -m http.server 8080 --bind 127.0.0.1 ) > /tmp/demo_http.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
$A reverse tcp:8080 tcp:8080 >/dev/null
$A uninstall $PKG >/dev/null 2>&1
$A install "$APK" | tail -1
$A shell am start -n $PKG/.MainActivity >/dev/null

dump() { $A shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; $A shell cat /sdcard/ui.xml; }
# centre of the first node whose text equals $1
tap_text() {
  local b
  b=$(dump | python3 -c "
import re,sys; x=sys.stdin.read()
m=re.search(r'text=\"'+re.escape(sys.argv[1])+r'\"[^>]*?bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"', x)
print('' if not m else f'{(int(m[1])+int(m[3]))//2} {(int(m[2])+int(m[4]))//2}')" "$1")
  [ -n "$b" ] || { echo "element '$1' not found"; return 1; }
  $A shell input tap $b
}
texts() { dump | python3 -c "
import re,sys,html; print('\n'.join(html.unescape(t) for t in re.findall(r'text=\"([^\"]+)\"', sys.stdin.read())))"; }

for _ in $(seq 1 60); do texts | grep -q "downloading model" || break; sleep 1; done
echo "model ready; screen: $(texts | grep -E 'Model failed' || echo ok)"
fail=0
for chip in "తెలుగు" "Telugu (roman)" "English"; do
  tap_text "$chip" || fail=1
  tap_text "Translate" || fail=1
  for _ in $(seq 1 20); do T=$(texts); echo "$T" | grep -q "ms ·" && echo "$T" | grep -qv "Translating" && break; sleep 1; done
  OUT=$(echo "$T" | grep -A1 "^Translate$" | tail -1)
  INFO=$(echo "$T" | grep "ms ·")
  echo "[$chip] $OUT   ($INFO)"
  [ -n "$OUT" ] && [ -n "$INFO" ] || fail=1
done
$A exec-out screencap -p > /tmp/demo_screen.png
[ $fail = 0 ] && echo "DEMO UI TEST PASSED" || echo "DEMO UI TEST FAILED"
exit $fail
