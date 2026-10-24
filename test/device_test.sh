#!/usr/bin/env bash
# On-device test of the self-test app (example/SelfTest.tsx) over adb.
#   bash test/device_test.sh <apk> <model_dir> [adb-serial]
# Serves <model_dir> on 127.0.0.1:8080, maps it into the device (adb reverse), and checks:
#   1. fresh install: model downloaded (3 requests), SHA-256 verified, tokenizer + translations identical to references
#   2. relaunch: no download (cache), same results
#   3. corrupted file on the server: rejected with a SHA-256 error, never loaded
set -uo pipefail
APK="${1:?apk}"; MODEL="${2:?model dir}"; SERIAL="${3:-localhost:5555}"
PKG=com.cbtranslatetest
A="adb -s $SERIAL"
WORK=$(mktemp -d)
SRV_PID=""
serve() {  # serve a directory on 127.0.0.1:8080
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null && sleep 1
  ( cd "$1" && exec python3 -m http.server 8080 --bind 127.0.0.1 ) > "$WORK/http.log" 2>&1 &
  SRV_PID=$!
  sleep 1
}
run_app() {  # launch and wait for the CBT_RESULT / CBT_ERROR line
  $A logcat -c
  $A shell am start -n $PKG/.MainActivity >/dev/null 2>&1
  for _ in $(seq 1 150); do
    L=$($A logcat -d -s ReactNativeJS:V 2>/dev/null | grep -E "CBT_RESULT|CBT_ERROR" | head -1)
    [ -n "$L" ] && { echo "${L#*CBT_}"; return; }
    sleep 2
  done
  echo "TIMEOUT"
}
summary() { python3 -c "
import json,sys; t,j=sys.stdin.read().split(' ',1); r=json.loads(j)
keys=['ok','reference_ort','load_ms','progress_events','tokenizer','translate','ms_per_sentence','ms_per_token','message']
print(t, {k:r[k] for k in keys if k in r})"; }
fail=0
$A reverse tcp:8080 tcp:8080 >/dev/null
$A uninstall $PKG >/dev/null 2>&1
$A install "$APK" | tail -1

serve "$MODEL"
echo "== 1. fresh install (download)"; R1=$(run_app); echo "$R1" | summary
echo "   http GETs: $(grep -c GET "$WORK/http.log")"
echo "$R1" | grep -q '^RESULT {"ok":true' || fail=1
[ "$(grep -c GET "$WORK/http.log")" = "3" ] || fail=1

$A shell am force-stop $PKG; : > "$WORK/http.log"
echo "== 2. relaunch (cached)"; R2=$(run_app); echo "$R2" | summary
echo "   http GETs: $(grep -c GET "$WORK/http.log")"
echo "$R2" | grep -q '^RESULT {"ok":true' || fail=1
[ "$(grep -c GET "$WORK/http.log")" = "0" ] || fail=1

mkdir -p "$WORK/bad" && cp "$MODEL"/encoder.onnx "$MODEL"/decoder_step.onnx "$MODEL"/embedding.int8.bin "$WORK/bad/"
python3 -c "
p='$WORK/bad/decoder_step.onnx'; b=bytearray(open(p,'rb').read()); b[len(b)//2]^=0xFF; open(p,'wb').write(b)"
serve "$WORK/bad"
$A shell am force-stop $PKG; $A shell pm clear $PKG >/dev/null
echo "== 3. corrupted decoder_step.onnx on the server"; R3=$(run_app); echo "$R3" | summary
echo "$R3" | grep -q '^ERROR.*decoder_step.onnx: SHA-256 mismatch' || fail=1

kill "$SRV_PID" 2>/dev/null
rm -rf "$WORK"
[ $fail = 0 ] && echo "DEVICE TEST PASSED" || echo "DEVICE TEST FAILED"
exit $fail
