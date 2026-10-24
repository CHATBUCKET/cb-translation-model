/**
 * The model loop: run the encoder once, then the decoder once per output token (greedy: always the most likely token),
 * passing the attention cache from one step to the next.
 *
 * Graph inputs/outputs (from nmt/export_onnx.py):
 *   encoder.onnx       src (1,S) int64                        -> src_mask (1,S) bool, cross_k, cross_v (3,1,6,S,64)
 *   decoder_step.onnx  token (1,1) int64, step (1,) int64, src_mask, cross_k, cross_v,
 *                      past_k, past_v (3,1,6,t,64)              -> logits (1,24000), new_k, new_v (3,1,6,t+1,64)
 */
import { ATTENTION_HEADS, BOS_ID, DECODER_LAYERS, EOS_ID, HEAD_DIM } from '../constants';
import type { OrtModule, OrtSession, OrtTensor } from './ort';

export interface DecodeOptions {
  /** Stop after this many tokens. */
  maxTokens: number;
  /** Called with the token ids generated so far, after each new token. */
  onToken?: (tokens: number[]) => void;
}

const int64 = (ort: OrtModule, values: number[], dims: number[]) =>
  new ort.Tensor('int64', BigInt64Array.from(values, (v) => BigInt(v)), dims);

const emptyCache = (ort: OrtModule) =>
  new ort.Tensor('float32', new Float32Array(0), [DECODER_LAYERS, 1, ATTENTION_HEADS, 0, HEAD_DIM]);

/** Source token ids -> output token ids (without start/end tokens). */
export async function greedyDecode(
  ort: OrtModule,
  encoder: OrtSession,
  decoder: OrtSession,
  sourceIds: number[],
  opts: DecodeOptions,
): Promise<number[]> {
  const { src_mask, cross_k, cross_v } = await encoder.run({ src: int64(ort, sourceIds, [1, sourceIds.length]) });

  let pastK: OrtTensor = emptyCache(ort);
  let pastV: OrtTensor = emptyCache(ort);
  let token = BOS_ID;
  const output: number[] = [];
  for (let step = 0; step < opts.maxTokens; step++) {
    const res = await decoder.run({
      token: int64(ort, [token], [1, 1]),
      step: int64(ort, [step], [1]),
      src_mask,
      cross_k,
      cross_v,
      past_k: pastK,
      past_v: pastV,
    });
    token = argmax(res.logits.data as Float32Array);
    pastK = res.new_k;
    pastV = res.new_v;
    if (token === EOS_ID) break;
    output.push(token);
    opts.onToken?.(output);
  }
  return output;
}

/** Index of the largest value (first one on ties, like numpy.argmax). */
function argmax(values: Float32Array): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}
