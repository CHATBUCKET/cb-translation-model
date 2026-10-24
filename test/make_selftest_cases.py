#!/usr/bin/env python3
"""Build example/selftest_cases.json for the on-device self-test (example/SelfTest.tsx).

For exact translation parity, run this with the same onnxruntime version as the app's native ONNX Runtime and on the
same CPU family as the test device (x86_64 emulator -> x86_64 machine; arm64 phone -> arm64 machine):

  pip install sentencepiece onnxruntime==1.31.0 numpy
  python test/make_selftest_cases.py --texts <NMT_entities_synthetic_data_clean folder>
"""
import argparse
import json
import random
import sys
from pathlib import Path

import onnxruntime

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reference_model import ROOT, ReferenceTranslator  # noqa: E402

EDGE = ["", "  leading and trailing  ", "₹500 at 10:30 AM", "emoji 😀 test", "user@example.com", "+91 98765 43210",
        "నేను రేపు ఉదయం ఆఫీసుకు వెళ్తాను.", "nenu baagunnaanu", " nbsp ", "tab\there", "₹₹₹", "x<2ENG>y"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--texts", required=True)
    ap.add_argument("--n_tokenize", type=int, default=400)
    ap.add_argument("--n_translate", type=int, default=10, help="per direction")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--out", default=str(ROOT / "example/selftest_cases.json"))
    a = ap.parse_args()
    ref = ReferenceTranslator(threads=a.threads)
    sp = ref.sp

    by = {"en": [], "te": [], "ro": []}
    for split in ("dev", "test"):
        for line in open(Path(a.texts) / f"{split}.jsonl", encoding="utf-8"):
            r = json.loads(line)
            by["en"].append(r["english_sentence"])
            by["te"].append(r["telugu_sentence"])
            by["ro"].append(r["telugu_romanized"])
    rng = random.Random(7)
    texts = EDGE + rng.sample(by["en"] + by["te"] + by["ro"], a.n_tokenize)
    tokenize = [{"text": t, "ids": sp.encode(t), "decoded": sp.decode(sp.encode(t))} for t in texts]
    translate = []
    for src, targets in (("en", ["te", "ro"]), ("te", ["en", "ro"]), ("ro", ["en", "te"])):
        pool = [s for s in by[src] if 5 < len(s) < 250]
        for to in targets:
            for s in rng.sample(pool, a.n_translate):
                translate.append({"text": s, "to": to, "out": ref.translate(s, to)})
    Path(a.out).write_text(json.dumps({"ort_version": onnxruntime.__version__, "tokenize": tokenize,
                                       "translate": translate}, ensure_ascii=False))
    print(f"{len(tokenize)} tokenizer cases, {len(translate)} translations (onnxruntime {onnxruntime.__version__}) -> {a.out}")


if __name__ == "__main__":
    main()
