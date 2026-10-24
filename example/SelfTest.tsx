/**
 * On-device self-test (used for the emulator / device check; also handy on real phones).
 * On launch: download model files from MODEL_BASE_URL (first launch only), load the translator, check the tokenizer
 * and translations against reference cases, and print one machine-readable line to the log:
 *   CBT_RESULT {...}            (adb logcat -s ReactNativeJS)
 * Cases: test/make_selftest_cases.py -> selftest_cases.json (expected outputs from Python sentencepiece + ONNX Runtime).
 */
import React, { useEffect, useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text } from 'react-native';
import { getTranslator, MODEL_VERSION, Target } from '@chatbucket/cb-translation';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const CASES: {
  ort_version: string;
  tokenize: Array<{ text: string; ids: number[]; decoded: string }>;
  translate: Array<{ text: string; to: Target; out: string }>;
} = require('./selftest_cases.json');

export const MODEL_BASE_URL = 'http://localhost:8080'; // test server (adb reverse); production: https URL

function emit(tag: string, obj: unknown) {
  console.log(`CBT_${tag} ${JSON.stringify(obj)}`);
}

export default function SelfTest() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const show = (s: string) => setLines((l) => [...l, s]);
    (async () => {
      const t0 = Date.now();
      let progressEvents = 0;
      try {
        show(`model ${MODEL_VERSION}: preparing from ${MODEL_BASE_URL}`);
        const tr = await getTranslator({
          modelBaseUrl: MODEL_BASE_URL,
          threads: 2,
          onProgress: () => {
            progressEvents++;
          },
        });
        const loadMs = Date.now() - t0;
        show(`ready in ${loadMs} ms (${progressEvents} progress events)`);

        let tokOk = 0;
        const tokBad: unknown[] = [];
        for (const c of CASES.tokenize) {
          const ids = tr.tokenizer.encode(c.text);
          const okEnc = ids.length === c.ids.length && ids.every((x, i) => x === c.ids[i]);
          const okDec = tr.tokenizer.decode(c.ids) === c.decoded;
          if (okEnc && okDec) tokOk++;
          else if (tokBad.length < 5) tokBad.push({ text: c.text, expected: c.ids, got: ids });
        }
        show(`tokenizer: ${tokOk}/${CASES.tokenize.length} identical`);

        let same = 0;
        let ms = 0;
        let toks = 0;
        const diffs: unknown[] = [];
        for (const c of CASES.translate) {
          const r = await tr.translate(c.text, c.to);
          ms += r.ms;
          toks += r.outputTokens;
          if (r.text === c.out) same++;
          else diffs.push({ to: c.to, text: c.text, expected: c.out, got: r.text });
        }
        show(`translate: ${same}/${CASES.translate.length} identical, ${(ms / CASES.translate.length).toFixed(0)} ms/sentence`);

        const samples: Record<string, string> = {};
        const demo: Array<[string, Target]> = [
          ['Your appointment with the doctor is at 10:30 AM on Monday.', 'te'],
          ['Your appointment with the doctor is at 10:30 AM on Monday.', 'ro'],
          ['నేను రేపు ఉదయం ఆఫీసుకు వెళ్తాను.', 'en'],
          ['nenu repu udayam office ki veltaanu.', 'te'],
        ];
        for (const [text, to] of demo) {
          const r = await tr.translate(text, to);
          samples[`${to}: ${text}`] = `${r.text}  (${r.ms} ms)`;
          show(`[${to}] ${r.text}  (${r.ms} ms)`);
        }
        const para = await tr.translateText('Hello, how are you? I will call you tomorrow.\nThank you.', 'te');
        show(`paragraph: ${para.text}`);

        emit('RESULT', {
          ok: tokOk === CASES.tokenize.length && same === CASES.translate.length,
          model_version: MODEL_VERSION,
          reference_ort: CASES.ort_version,
          load_ms: loadMs,
          progress_events: progressEvents,
          tokenizer: `${tokOk}/${CASES.tokenize.length}`,
          translate: `${same}/${CASES.translate.length}`,
          ms_per_sentence: Math.round(ms / CASES.translate.length),
          ms_per_token: +(ms / Math.max(toks, 1)).toFixed(2),
          tokenizer_failures: tokBad,
          translation_diffs: diffs.slice(0, 10),
          samples,
          paragraph: para.text,
        });
      } catch (e) {
        const err = e as Error;
        show(`ERROR: ${err.message}`);
        emit('ERROR', { message: err.message, stack: err.stack });
      }
    })();
  }, []);
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>cb-translation self-test</Text>
        {lines.map((l, i) => (
          <Text key={i} style={styles.line}>
            {l}
          </Text>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  body: { padding: 16, gap: 6 },
  title: { fontSize: 20, fontWeight: '600', marginBottom: 8 },
  line: { fontSize: 14, color: '#222' },
});
