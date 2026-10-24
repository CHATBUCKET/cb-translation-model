# model/: the files the app downloads

One 34M-parameter transformer translates in 6 directions between English, Telugu (script) and Telugu (roman):
a 10-layer encoder and a 3-layer decoder, d=384, GELU, RoPE, quantized to int8 for ONNX Runtime.

| file | bytes | role |
|---|---:|---|
| `encoder.onnx` | 19,429,759 | runs once per sentence; also precomputes the decoder's cross-attention keys/values |
| `decoder_step.onnx` | 6,704,969 | runs once per output token, with a key/value cache |
| `embedding.int8.bin` | 9,216,000 | the int8 token-embedding table, stored once and shared by both graphs (ONNX external data); **must sit in the same folder** |
| `manifest.json` | | model version, sizes and SHA-256. The app checks every downloaded file against it. Regenerate it with `scripts/make_manifest.py --version <new>` whenever these files change |

**Hosting:** put the three binary files in one public HTTPS folder (S3 / CloudFront) and pass that folder as
`modelBaseUrl`. They are also archived at
`s3://cb-translation-dataset/bpcc-telugu-nmt/v1/10_export/onnx/final_int8/`.

**Quality** (greedy, int8): mean chrF++ 71.9 over FLORES-22, IN22-gen and the synthetic test set (6 directions);
entity accuracy 99.8%. The training and evaluation details are in the project documentation
(`docs/PROJECT_DOCUMENTATION.md` in the S3 archive).

**Graph interface:**
```
encoder.onnx       src (1,S) int64                        -> src_mask (1,S) bool, cross_k, cross_v (3,1,6,S,64)
decoder_step.onnx  token (1,1) int64, step (1,) int64, src_mask, cross_k, cross_v,
                   past_k, past_v (3,1,6,t,64)              -> logits (1,24000), new_k, new_v (3,1,6,t+1,64)
source ids = [language tag: en 4, te 5, ro 6] + tokenizer.encode(text) + [3]; decoding starts from token 2, stops at 3
```
