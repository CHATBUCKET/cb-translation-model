# cb-translation-model

Offline **English ↔ Telugu (script) ↔ Telugu (roman)** translation for React Native apps. A single 34M-parameter
model (int8, **35.9 MB**) handles all 6 directions and runs on the phone with
[ONNX Runtime](https://onnxruntime.ai/). On first launch the app downloads the model once from a URL you host, checks
it, and caches it; after that, no network is needed.

```tsx
import { useTranslator } from '@chatbucket/cb-translation';

const { status, progress, translate } = useTranslator({ modelBaseUrl: 'https://<your-cdn>/cb-translation/v1' });
const r = await translate('Your appointment with the doctor is at 10:30 AM on Monday.', 'te');
// r.text: 'డాక్టర్తో మీ అపాయింట్‌మెంట్ సోమవారం ఉదయం 10:30 కి ఉంది.'
```

## What's in this repository

```
model/                    the model: encoder.onnx, decoder_step.onnx, embedding.int8.bin, manifest.json (sizes, SHA-256)
tokenizer/                SentencePiece model (.model/.vocab) + tokenizer.json (the app's copy)
src/                      the library (TypeScript)
  index.ts                  public API
  constants.ts              token ids, language tags, model dimensions
  tokenizer/
    SentencePieceTokenizer.ts   text <-> token ids (pure TypeScript)
    utf8.ts                     UTF-8 helpers
  translator/
    Translator.ts           the public class: load, translate (one sentence), translateText (paragraphs)
    greedyDecode.ts         the model loop: encoder once, decoder once per token with a key/value cache
    text.ts                 sentence splitting, default output language
    ort.ts                  the ONNX Runtime API subset used (lets the same code run in Node tests)
  model/
    manifest.ts             reads model/manifest.json
    ensureModelFiles.ts     first-launch download, size + SHA-256 check, per-version cache
  react/
    getTranslator.ts        one shared translator per app (download + load once)
    useTranslator.ts        React hook: { status, progress, error, translate }
example/                  App.tsx (demo screen), SelfTest.tsx (automated device test) + selftest_cases.json
scripts/                  make_manifest.py, export_tokenizer.py, install_model_files.sh (bundle-in-app option)
test/                     parity.ts (Node test), reference.json + reference_translations.<platform>.json,
                          reference_model.py (Python reference), make_reference.py, make_platform_reference.py,
                          make_selftest_cases.py, device_test.sh + demo_ui_test.sh (Android tests over adb)
```

**What happens when you call `translate(text, 'te')`:**
1. `react/getTranslator` makes sure the translator exists. On first launch, `model/ensureModelFiles` downloads the 3
   files to app storage and checks them; then `Translator.load` opens the two ONNX graphs.
2. `Translator.sourceIds` builds `[<2TEL_NATIVE>] + tokenizer.encode(text) + [</s>]`.
3. `greedyDecode` runs the encoder once, then the decoder token by token, until `</s>`.
4. `tokenizer.decode` turns the output ids back into text. `translateText` repeats steps 2–4 for each sentence of a
   paragraph.

## Use it in an app

**1. Install** (React Native 0.72+; New Architecture and Hermes are fine):
```bash
npm install onnxruntime-react-native @dr.pogodin/react-native-fs@<version for your RN> \
  git+https://github.com/CHATBUCKET/cb-translation-model.git
cd ios && pod install
```
The package installs only `src/`, `tokenizer/tokenizer.json` and `model/manifest.json`; the app downloads the model
files at run time. Match `@dr.pogodin/react-native-fs` to your React Native version, because newer versions fail to
build on older React Native:

| React Native | 0.79 | 0.80 | 0.81 | 0.82–0.83 | 0.84–0.85 | 0.86 | 0.87 | 0.88 |
|---|---|---|---|---|---|---|---|---|
| `@dr.pogodin/react-native-fs` | 2.33.x | 2.34.x | **2.35.x** (tested) | 2.36.x | 2.37–2.38.x | 2.39.x | 2.40.x | 2.41.x |

**Android: pin the native ONNX Runtime.** By default, `onnxruntime-react-native` takes whatever ORT version is newest
at build time. Pin it in `android/build.gradle` (tested):
```gradle
allprojects {
    configurations.all {
        resolutionStrategy.force "com.microsoft.onnxruntime:onnxruntime-android:1.31.0"
    }
}
```

**2. Host the model** by putting `model/encoder.onnx`, `model/decoder_step.onnx` and `model/embedding.int8.bin` in
one public HTTPS folder, e.g. S3 behind CloudFront. That folder's URL is `modelBaseUrl`. Use HTTPS; Android blocks
plain `http://`.

**3. Translate**
```tsx
function TranslateScreen() {
  const { status, progress, error, translate } = useTranslator({ modelBaseUrl: MODEL_BASE_URL, threads: 2 });
  // status 'loading' (progress 0..1 during the first-launch download) | 'ready' | 'error'
  const onPress = async () => {
    const r = await translate(text, 'en', { onPartial: setLiveText });   // 'te' | 'ro' | 'en' | omit = auto
    setResult(r.text);                                                   // also r.ms, r.outputTokens
  };
}
```
Outside React:
```ts
const tr = await getTranslator({ modelBaseUrl: MODEL_BASE_URL });
await tr.translate('nenu repu udayam office ki veltaanu.', 'te');   // one sentence
await tr.translateText(paragraph, 'en');                            // sentence by sentence, line breaks kept
```
`example/App.tsx` is a complete demo screen.

## API

| | |
|---|---|
| `useTranslator(opts)` | `{ status, progress, error, translate(text, to?, opts?), translator }`. Shares one translator across components |
| `getTranslator(opts)` | `Promise<Translator>` (loaded once per app process; retried after a failure) |
| `opts` | `{ modelBaseUrl, threads? = 2, sessionOptions?, onProgress?(0..1) }`. Advanced: `source: { type: 'download', baseUrl, headers? } \| { type: 'bundled', assetDir? }` |
| `translator.translate(text, to?, { maxNewTokens?, onPartial? })` | one sentence → `{ text, target, sourceTokens, outputTokens, ms }` |
| `translator.translateText(text, to?, opts?)` | a paragraph, split on `. ! ? ।` and new lines |
| `to` | `'te'` Telugu script · `'ro'` Telugu roman · `'en'` English · omitted: Telugu-script input → `'en'`, else `'te'` |

You never need to give the source language; the model recognises it. Calls are queued, so concurrent calls are safe.

**Model files on the phone** live in `<DocumentDirectory>/cb-translation/<version>/`. Each file is downloaded as
`.part` and renamed only after its size and SHA-256 match `model/manifest.json`. A failed or tampered download is
never loaded; it is simply retried on the next start. A new model version (new `manifest.json`) is downloaded once,
and the old version is deleted.

## Testing

**Node** (`npm install && npm test`; uses `model/` and `tokenizer/` from this repo, plus `onnxruntime-node` 1.24.3).
The tokenizer and translator are compared with Python sentencepiece + ONNX Runtime 1.24.3 (`test/reference_model.py`):
- 9,680 / 9,680 tokenizations identical (emoji, `₹`, URLs, phone numbers, whitespace edge cases included);
- 0 decode differences out of 9,980;
- 240 / 240 translations identical (6 directions), on both macOS arm64 and Linux x86_64.

ONNX Runtime's int8 kernels differ slightly between ARM and x86: Python itself gives a different word in 8 of 240
sentences across the two. So expected translations are kept per CPU family
(`test/reference_translations.<platform>-<arch>.json`). On a new platform, run
`python test/make_platform_reference.py` once.

**Android** (`test/device_test.sh` + `example/SelfTest.tsx`; release APK, React Native 0.81.6, New Architecture +
Hermes, Android 14 x86_64 in Redroid):

| check | result |
|---|---|
| first launch: download 3 files, SHA-256 check, load | ✅ 3 requests, ready in ~0.4 s |
| tokenizer vs Python sentencepiece (412 cases) | ✅ 412 / 412 identical |
| translations, 6 directions, vs Python ONNX Runtime 1.31.0 (the app's native version) | ✅ 60 / 60 identical |
| speed (2 threads) | ~47 ms per sentence, 2.2 ms per token |
| second launch | ✅ no download (cache), ready in ~0.3 s |
| corrupted file on the server | ✅ rejected (`SHA-256 mismatch`), never loaded |
| demo screen (`example/App.tsx`, `useTranslator` hook): chips + Translate tapped via UI automation | ✅ te / ro / en outputs shown, 43–54 ms each |

<p>
  <img src="test/demo_screen.png" alt="demo screen" width="300">
  <img src="test/selftest_screen.png" alt="self-test screen" width="300">
</p>

**iOS has not been run yet** (it needs a Mac with Xcode). It uses the same JavaScript and the same ORT C API, but test
it on a device or simulator before release.

To repeat the Android tests:
1. In a React Native app with this package installed, set `App.tsx` to `export { default } from './SelfTest'` and
   copy `example/selftest_cases.json` next to it.
2. Build a release APK, then run `bash test/device_test.sh <apk> model <adb-serial>`.
3. For the demo screen, use `example/App.tsx` with `MODEL_BASE_URL = 'http://localhost:8080'` and run
   `bash test/demo_ui_test.sh <apk> model <adb-serial>`.

`example/selftest_cases.json` comes from `test/make_selftest_cases.py`. Run it with the same onnxruntime version and
CPU family as the device.

## Performance and size

- **Speed:** about 47 ms per sentence on the test device (2 threads). On a Cortex-A53-class phone, expect roughly
  0.25–0.5 s for a 15-word sentence. This is an estimate; check `r.ms` on your target phones.
- **Memory:** about 100 MB once loaded, peaking about 140 MB above baseline (measured in Node).
  `sessionOptions: { enableCpuMemArena: false }` trims some of the peak.
- **First launch:** downloads 35.9 MB once, plus about 1 s of SHA-256 checking on a slow phone.
- **App size:** the full ONNX Runtime native library is 40.8 MB per CPU architecture (x86_64, measured), more than
  the model itself. Ship an Android App Bundle so each phone gets one architecture. The best next step is a custom ORT
  build that contains only this model's operators, which typically brings it down to a few MB.
- **Expo:** use a development build with `"plugins": ["onnxruntime-react-native"]`, not Expo Go, and swap the
  file-system calls in `src/model/ensureModelFiles.ts` for `expo-file-system`.

## Input tips

- **Roman Telugu** works best in the trained style, with long vowels doubled ("nenu baagunnaanu"). Very casual
  spellings ("bagunnanu") are less reliable.
- **Sentence length:** the model is trained on sentences of up to about 128 tokens; `translateText` splits longer
  text.
- **Entity conventions:** times, amounts, e-mails, URLs and IDs are kept. Telugu-script output uses `ఉదయం/రాత్రి` and
  `రూ.`; roman output uses AM/PM and `₹`.

## Updating the model

1. Replace the files in `model/` (from `nmt/export_onnx.py`). If the tokenizer changed, replace `tokenizer/*.model`
   and run `python scripts/export_tokenizer.py tokenizer/<name>.model tokenizer/tokenizer.json`.
2. Run `python scripts/make_manifest.py --version <new-version>`.
3. Upload the new files to a new URL folder (e.g. `/v2`) and point `modelBaseUrl` at it.
4. Regenerate the references (`test/make_reference.py`, `test/make_selftest_cases.py`), then run `npm test` and the
   device test.
