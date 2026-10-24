/**
 * Fixed facts about the model. They must match how it was trained and exported (nmt/export_onnx.py).
 */

/** Output language: Telugu script, Telugu roman, English. */
export type Target = 'te' | 'ro' | 'en';

/** The first source token tells the model which language to produce. */
export const TARGET_TAG: Record<Target, number> = { en: 4, te: 5, ro: 6 };

/** Special token ids in the SentencePiece vocabulary. */
export const BOS_ID = 2; // decoder start token
export const EOS_ID = 3; // end of sentence

/** Decoder shape, needed to build the empty KV cache: (layers, batch, heads, 0, head_dim). */
export const DECODER_LAYERS = 3;
export const ATTENTION_HEADS = 6;
export const HEAD_DIM = 64;

/** Longest sequence the model accepts, source and output alike (tokens). */
export const MAX_TOKENS = 256;
