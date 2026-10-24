"""Python reference implementation of the app's translation loop (sentencepiece + ONNX Runtime), used to produce the
expected outputs that the TypeScript code is tested against. Mirrors src/translator/greedyDecode.ts exactly."""
from pathlib import Path

import numpy as np
import onnxruntime as ort
import sentencepiece as spm

ROOT = Path(__file__).resolve().parents[1]
TAG = {"en": 4, "te": 5, "ro": 6}
BOS, EOS, MAX_TOKENS = 2, 3, 256


class ReferenceTranslator:
    def __init__(self, model_dir=ROOT / "model", spm_model=ROOT / "tokenizer/te_en_rom_24k_v2_nodigit.model", threads=1):
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.enc = ort.InferenceSession(str(Path(model_dir) / "encoder.onnx"), so, providers=["CPUExecutionProvider"])
        self.dec = ort.InferenceSession(str(Path(model_dir) / "decoder_step.onnx"), so, providers=["CPUExecutionProvider"])
        self.sp = spm.SentencePieceProcessor(model_file=str(spm_model))

    def translate(self, text, to):
        ids = [TAG[to]] + self.sp.encode(text)[: MAX_TOKENS - 2] + [EOS]
        mask, ck, cv = self.enc.run(None, {"src": np.array([ids], dtype=np.int64)})
        pk = np.zeros((3, 1, 6, 0, 64), dtype=np.float32)
        pv = pk.copy()
        tok, out = BOS, []
        for step in range(min(MAX_TOKENS - 1, 3 * len(ids) + 10)):
            logits, pk, pv = self.dec.run(None, {
                "token": np.array([[tok]], dtype=np.int64), "step": np.array([step], dtype=np.int64),
                "src_mask": mask, "cross_k": ck, "cross_v": cv, "past_k": pk, "past_v": pv})
            tok = int(logits[0].argmax())
            if tok == EOS:
                break
            out.append(tok)
        return self.sp.decode(out)
