/**
 * @chatbucket/cb-translation: on-device English <-> Telugu (script) <-> Telugu (roman) translation.
 *
 * Most apps only need:
 *   useTranslator({ modelBaseUrl })   React hook   -> { status, progress, error, translate }
 *   getTranslator({ modelBaseUrl })   outside React -> Promise<Translator>
 */
// React Native entry points
export { useTranslator } from './react/useTranslator';
export type { TranslatorStatus } from './react/useTranslator';
export { getTranslator } from './react/getTranslator';
export type { LoadOptions } from './react/getTranslator';

// Translator (platform-independent)
export { Translator } from './translator/Translator';
export type { TranslateOptions, TranslationResult, TranslatorOptions } from './translator/Translator';
export { defaultTarget, splitSentences } from './translator/text';
export type { OrtModule } from './translator/ort';
export { TARGET_TAG } from './constants';
export type { Target } from './constants';

// Tokenizer
export { SentencePieceTokenizer } from './tokenizer/SentencePieceTokenizer';
export type { TokenizerJSON } from './tokenizer/SentencePieceTokenizer';

// Model files
export { ensureModelFiles } from './model/ensureModelFiles';
export type { ModelSource, EnsureModelOptions } from './model/ensureModelFiles';
export { MODEL_FILES, MODEL_VERSION } from './model/manifest';
