#!/usr/bin/env python3
"""Convert the SentencePiece model to the compact JSON read by src/tokenizer/SentencePieceTokenizer.ts.

  python scripts/export_tokenizer.py tokenizer/te_en_rom_24k_v2_nodigit.model tokenizer/tokenizer.json

JSON: {"version": 1, "model": <file name>, "settings": {...}, "pieces": [piece, ...], "scores": [float, ...],
       "types": [int, ...]}   (types: 1 normal, 2 unknown, 3 control, 4 user-defined, 6 byte)
Only unigram models with identity normalisation are supported (as trained for this project).
"""
import json
import sys
from pathlib import Path

from sentencepiece import sentencepiece_model_pb2 as pb


def main(src, dst):
    m = pb.ModelProto()
    m.ParseFromString(Path(src).read_bytes())
    t, n = m.trainer_spec, m.normalizer_spec
    assert t.model_type == 1, "unigram model expected"
    assert n.name == "identity" and not n.precompiled_charsmap, "identity normaliser expected"
    out = {
        "version": 1,
        "model": Path(src).name,
        "settings": {
            "add_dummy_prefix": n.add_dummy_prefix,
            "remove_extra_whitespaces": n.remove_extra_whitespaces,
            "escape_whitespaces": n.escape_whitespaces,
            "byte_fallback": t.byte_fallback,
            "unk_id": t.unk_id, "bos_id": t.bos_id, "eos_id": t.eos_id, "pad_id": t.pad_id,
        },
        "pieces": [p.piece for p in m.pieces],
        "scores": [p.score for p in m.pieces],          # exact float32 values (needed for tie-breaking)
        "types": [p.type for p in m.pieces],
    }
    Path(dst).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(m.pieces)} pieces -> {dst} ({Path(dst).stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main(*sys.argv[1:3])
