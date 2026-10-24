/**
 * One translator per app process: the first call downloads (first launch only) and loads the model,
 * later calls get the same instance.
 */
import * as ort from 'onnxruntime-react-native';
import type { TokenizerJSON } from '../tokenizer/SentencePieceTokenizer';
import type { OrtModule } from '../translator/ort';
import { Translator } from '../translator/Translator';
import { ensureModelFiles, ModelSource } from '../model/ensureModelFiles';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const TOKENIZER: TokenizerJSON = require('../../tokenizer/tokenizer.json');

export interface LoadOptions {
  /** Public URL of the folder with encoder.onnx, decoder_step.onnx and embedding.int8.bin. */
  modelBaseUrl?: string;
  /** Advanced: instead of modelBaseUrl (e.g. download headers, or files bundled in the app). */
  source?: ModelSource;
  /** ONNX Runtime CPU threads (default 2; 1 saves battery, 4 on faster phones). */
  threads?: number;
  /** Extra ONNX Runtime session options, e.g. { enableCpuMemArena: false } on very low-memory phones. */
  sessionOptions?: object;
  /** Download progress 0..1 (first launch). */
  onProgress?: (fraction: number) => void;
}

let loading: Promise<Translator> | null = null;
const progressListeners = new Set<(fraction: number) => void>();

/** Listen to download progress of the shared translator (used by useTranslator). */
export function onLoadProgress(listener: (fraction: number) => void): () => void {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

export function getTranslator(opts: LoadOptions = {}): Promise<Translator> {
  if (!loading) {
    loading = load(opts);
    loading.catch(() => {
      loading = null; // a failed load (e.g. no network) can be retried
    });
  }
  return loading;
}

async function load(opts: LoadOptions): Promise<Translator> {
  const source = opts.source ?? (opts.modelBaseUrl ? { type: 'download' as const, baseUrl: opts.modelBaseUrl } : null);
  if (!source) throw new Error('cb-translation: pass modelBaseUrl (where the model files are hosted)');
  const modelDir = await ensureModelFiles({
    source,
    onProgress: (fraction) => {
      opts.onProgress?.(fraction);
      progressListeners.forEach((listener) => listener(fraction));
    },
  });
  return Translator.load({
    ort: ort as unknown as OrtModule,
    modelDir,
    tokenizer: TOKENIZER,
    threads: opts.threads ?? 2,
    sessionOptions: opts.sessionOptions,
  });
}
