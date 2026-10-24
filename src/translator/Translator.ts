/**
 * Translator: English <-> Telugu (script) <-> Telugu (roman) with one int8 ONNX model.
 *
 *   const tr = await Translator.load({ ort, modelDir, tokenizer });
 *   const r = await tr.translate('How are you?', 'te');    // one sentence
 *   const p = await tr.translateText(paragraph, 'en');      // many sentences, line breaks kept
 *
 * `ort` is the ONNX Runtime module (onnxruntime-react-native in the app, onnxruntime-node in tests).
 * `modelDir` is a folder on disk with encoder.onnx, decoder_step.onnx and embedding.int8.bin
 * (see src/model/ensureModelFiles.ts for how the app gets them there).
 */
import { EOS_ID, MAX_TOKENS, Target, TARGET_TAG } from '../constants';
import { SentencePieceTokenizer, TokenizerJSON } from '../tokenizer/SentencePieceTokenizer';
import { greedyDecode } from './greedyDecode';
import type { OrtModule, OrtSession } from './ort';
import { defaultTarget, splitSentences } from './text';

export interface TranslatorOptions {
  ort: OrtModule;
  modelDir: string;
  tokenizer: TokenizerJSON;
  /** CPU threads for ONNX Runtime (default 2). */
  threads?: number;
  /** Extra ONNX Runtime session options, merged over the defaults. */
  sessionOptions?: object;
}

export interface TranslateOptions {
  /** Upper limit on output tokens (default: 3 x source length + 10, at most 255). */
  maxNewTokens?: number;
  /** Called with the partial translation after every generated token, for live UI updates. */
  onPartial?: (text: string) => void;
}

export interface TranslationResult {
  text: string;
  target: Target;
  sourceTokens: number;
  outputTokens: number;
  ms: number;
}

export class Translator {
  readonly tokenizer: SentencePieceTokenizer;
  private queue: Promise<unknown> = Promise.resolve(); // one model call at a time

  private constructor(
    private readonly ort: OrtModule,
    private readonly encoder: OrtSession,
    private readonly decoder: OrtSession,
    tokenizer: SentencePieceTokenizer,
  ) {
    this.tokenizer = tokenizer;
  }

  /** Open the two model graphs and build the tokenizer. */
  static async load(opts: TranslatorOptions): Promise<Translator> {
    const dir = opts.modelDir.replace(/\/+$/, '');
    const sessionOptions = {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: opts.threads ?? 2,
      interOpNumThreads: 1,
      ...(opts.sessionOptions ?? {}),
    };
    // Open by file path: embedding.int8.bin is external data that ONNX Runtime finds next to the .onnx files.
    const encoder = await opts.ort.InferenceSession.create(`${dir}/encoder.onnx`, sessionOptions);
    const decoder = await opts.ort.InferenceSession.create(`${dir}/decoder_step.onnx`, sessionOptions);
    return new Translator(opts.ort, encoder, decoder, new SentencePieceTokenizer(opts.tokenizer));
  }

  /** Translate one sentence. `to` defaults to: Telugu-script input -> 'en', otherwise 'te'. */
  translate(text: string, to?: Target, opts: TranslateOptions = {}): Promise<TranslationResult> {
    const run = this.queue.then(() => this.translateSentence(text, to ?? defaultTarget(text), opts));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Translate a paragraph: sentence by sentence, keeping line breaks. */
  async translateText(text: string, to?: Target, opts: TranslateOptions = {}): Promise<TranslationResult> {
    const target = to ?? defaultTarget(text);
    const started = Date.now();
    let out = '';
    let sourceTokens = 0;
    let outputTokens = 0;
    for (const sentence of splitSentences(text)) {
      const prefix = out;
      const r = await this.translate(sentence.text, target, {
        maxNewTokens: opts.maxNewTokens,
        onPartial: opts.onPartial && ((partial) => opts.onPartial!(prefix + partial)),
      });
      out += r.text + sentence.sep;
      sourceTokens += r.sourceTokens;
      outputTokens += r.outputTokens;
    }
    return { text: out, target, sourceTokens, outputTokens, ms: Date.now() - started };
  }

  /** Model input for a sentence: [language tag] + pieces + [end], cut to the model's maximum length. */
  sourceIds(text: string, to: Target): number[] {
    return [TARGET_TAG[to], ...this.tokenizer.encode(text).slice(0, MAX_TOKENS - 2), EOS_ID];
  }

  async release(): Promise<void> {
    await this.encoder.release?.();
    await this.decoder.release?.();
  }

  private async translateSentence(text: string, to: Target, opts: TranslateOptions): Promise<TranslationResult> {
    const started = Date.now();
    if (!text.trim()) return { text: '', target: to, sourceTokens: 0, outputTokens: 0, ms: 0 };
    const ids = this.sourceIds(text, to);
    const output = await greedyDecode(this.ort, this.encoder, this.decoder, ids, {
      maxTokens: Math.min(MAX_TOKENS - 1, opts.maxNewTokens ?? 3 * ids.length + 10),
      onToken: opts.onPartial && ((tokens) => opts.onPartial!(this.tokenizer.decode(tokens))),
    });
    return {
      text: this.tokenizer.decode(output),
      target: to,
      sourceTokens: ids.length,
      outputTokens: output.length,
      ms: Date.now() - started,
    };
  }
}
