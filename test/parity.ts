/**
 * Parity test (Node): the TypeScript tokenizer and translator must reproduce the Python references exactly.
 *
 *   npm test                      (= npx tsx test/parity.ts [model dir, default ./model])
 * Reference data (Python sentencepiece + ONNX Runtime, test/reference_model.py):
 *   test/reference.json                                 tokenizer cases + translation inputs (test/make_reference.py)
 *   test/reference_translations.<platform>-<arch>.json  expected translations for this CPU family
 *                                                       (test/make_platform_reference.py)
 * ONNX Runtime's int8 kernels differ slightly between ARM and x86 (a near-tie word can flip), so translations are
 * compared with the reference made on the same platform: they must then be identical.
 * Uses onnxruntime-node, which has the same API as onnxruntime-react-native, so the app code path is identical.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as ort from 'onnxruntime-node';
import type { Target } from '../src/constants';
import { SentencePieceTokenizer, TokenizerJSON } from '../src/tokenizer/SentencePieceTokenizer';
import type { OrtModule } from '../src/translator/ort';
import { splitSentences } from '../src/translator/text';
import { Translator } from '../src/translator/Translator';

const root = path.resolve(__dirname, '..');
const bundle = process.argv[2] ?? path.join(root, 'model');
const tokJson: TokenizerJSON = JSON.parse(readFileSync(path.join(root, 'tokenizer/tokenizer.json'), 'utf8'));
const ref = JSON.parse(readFileSync(path.join(root, 'test/reference.json'), 'utf8'));

function same(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

async function main() {
  let failures = 0;
  const tok = new SentencePieceTokenizer(tokJson);

  // 1. tokenizer: encode
  let bad = 0;
  for (const r of ref.tokenize as Array<{ text: string; ids: number[] }>) {
    const ids = tok.encode(r.text);
    if (!same(ids, r.ids)) {
      if (bad < 5) console.log('ENCODE MISMATCH', JSON.stringify(r.text), '\n  py', r.ids.join(' '), '\n  ts', ids.join(' '));
      bad++;
    }
  }
  console.log(`encode: ${ref.tokenize.length - bad}/${ref.tokenize.length} identical`);
  failures += bad;

  // 2. tokenizer: decode (round trip of real text + random id sequences)
  bad = 0;
  for (const r of ref.tokenize as Array<{ text: string; ids: number[]; decoded: string }>) {
    const t = tok.decode(r.ids);
    if (t !== r.decoded) {
      if (bad < 5) console.log('ROUNDTRIP MISMATCH', JSON.stringify(r.text), '\n  py', JSON.stringify(r.decoded), '\n  ts', JSON.stringify(t));
      bad++;
    }
  }
  for (const r of ref.decode as Array<{ ids: number[]; text: string }>) {
    const t = tok.decode(r.ids);
    if (t !== r.text) {
      if (bad < 10) console.log('DECODE MISMATCH', r.ids.join(' '), '\n  py', JSON.stringify(r.text), '\n  ts', JSON.stringify(t));
      bad++;
    }
  }
  console.log(`decode: ${bad} mismatches (${ref.tokenize.length} round trips + ${ref.decode.length} random id sequences)`);
  failures += bad;

  // 3. sentence splitter sanity
  const segs = splitSentences('Hello there. How are you?\nనేను బాగున్నాను. Fine!');
  const okSplit = JSON.stringify(segs) === JSON.stringify([
    { text: 'Hello there.', sep: ' ' }, { text: 'How are you?', sep: '\n' }, { text: 'నేను బాగున్నాను.', sep: ' ' }, { text: 'Fine!', sep: '' }]);
  console.log(`splitSentences: ${okSplit ? 'ok' : 'WRONG ' + JSON.stringify(segs)}`);
  if (!okSplit) failures++;

  // 4. translation: identical greedy output to the Python ONNX Runtime reference of this CPU family
  const platformKey = `${process.platform}-${process.arch}`;
  const platformFile = path.join(root, `test/reference_translations.${platformKey}.json`);
  if (!existsSync(platformFile)) {
    console.log(`no ${path.basename(platformFile)}: run python test/make_platform_reference.py on this machine`);
    process.exit(1);
  }
  const expected = JSON.parse(readFileSync(platformFile, 'utf8'));
  console.log(`translation reference: ${path.basename(platformFile)} (Python onnxruntime ${expected.ort_version})`);
  const tr = await Translator.load({ ort: ort as unknown as OrtModule, modelDir: bundle, tokenizer: tokJson, threads: 1 });
  bad = 0;
  let ms = 0;
  let toks = 0;
  for (const r of expected.translate as Array<{ text: string; to: Target; out: string }>) {
    const res = await tr.translate(r.text, r.to);
    ms += res.ms;
    toks += res.outputTokens;
    if (res.text !== r.out) {
      if (bad < 5) console.log('TRANSLATION MISMATCH', r.to, JSON.stringify(r.text), '\n  py', r.out, '\n  ts', res.text);
      bad++;
    }
  }
  const n = expected.translate.length;
  console.log(`translate: ${n - bad}/${n} identical to Python (${platformKey}); ` +
    `${(ms / n).toFixed(0)} ms/sentence, ${(ms / Math.max(toks, 1)).toFixed(2)} ms/token (1 thread)`);
  failures += bad;

  // 5. streaming + paragraph API
  const partials: string[] = [];
  const para = await tr.translateText('Hello, how are you? I will call you tomorrow.', 'te', { onPartial: (p) => partials.push(p) });
  console.log(`translateText: "${para.text}" (${partials.length} partial updates)`);
  if (!para.text || partials.length === 0) failures++;
  await tr.release();

  console.log(failures === 0 ? 'ALL PARITY CHECKS PASSED' : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
