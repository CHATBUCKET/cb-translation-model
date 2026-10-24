#!/usr/bin/env python3
"""Build test/reference.json for the Node parity test (test/parity.ts): tokenizer ids from Python sentencepiece and
greedy translations from Python ONNX Runtime (test/reference_model.py).

  pip install sentencepiece onnxruntime==<onnxruntime-node version> numpy
  python test/make_reference.py --texts <NMT_entities_synthetic_data_clean folder> [--bpcc_examples <eda md>]
Use the same onnxruntime version as onnxruntime-node in package.json: other versions can flip near-tie tokens.
"""
import argparse
import json
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reference_model import ROOT, ReferenceTranslator  # noqa: E402

EDGE = [
    "", " ", "   leading and trailing   ", "double  space", "tab\tseparated", "new\nline", "a", "A.", "...", "?!",
    "₹500", "₹ 1,250.75", "Rs. 500", "10:30 AM", "12/10/2024", "+91 98765 43210", "user@example.com",
    "https://example.com/a?b=c", "ID: TX-99821-B", "emoji 😀 test 👍🏽", "中文 字符", "Ελληνικά", "naïve café",
    "<2TEL_NATIVE> literal tag", "<2ENG>", "x<2ENG>y", "₹₹₹", " nbsp ", "zero​width", "క్ష", "శ్రీ",
    "నేను రేపు ఉదయం ఆఫీసుకు వెళ్తాను.", "మీ పేరు ఏమిటి?", "nenu baagunnaanu", "meeru ela unnaaru?",
    "ఉదయం 10:30 కి రూ. 500", "1234567890", "3.14159", "C++ & Python <tags>", "\"quoted\" 'single'",
]


def load_texts(texts_dir, bpcc_examples):
    by_lang = {"en": [], "te": [], "ro": []}
    for split in ("dev", "test"):
        for line in open(Path(texts_dir) / f"{split}.jsonl", encoding="utf-8"):
            r = json.loads(line)
            by_lang["en"].append(r["english_sentence"])
            by_lang["te"].append(r["telugu_sentence"])
            by_lang["ro"].append(r["telugu_romanized"])
    if bpcc_examples and Path(bpcc_examples).exists():  # general-domain sentences quoted in the BPCC EDA report
        for line in Path(bpcc_examples).read_text(encoding="utf-8").splitlines():
            line = line.strip().strip("|").strip()
            if len(line) > 15 and not line.startswith(("#", "-", "`")):
                for cell in (c.strip() for c in line.split(" | ")):
                    if len(cell) > 15:
                        (by_lang["te"] if re.search("[ఀ-౿]", cell) else by_lang["en"]).append(cell)
    return by_lang


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--texts", required=True)
    ap.add_argument("--bpcc_examples")
    ap.add_argument("--n_translate", type=int, default=40, help="sentences per source language and target")
    ap.add_argument("--out", default=str(ROOT / "test/reference.json"))
    a = ap.parse_args()
    ref = ReferenceTranslator()
    sp = ref.sp
    by_lang = load_texts(a.texts, a.bpcc_examples)

    texts = EDGE + by_lang["en"] + by_lang["te"] + by_lang["ro"]
    tokenize = [{"text": t, "ids": sp.encode(t), "decoded": sp.decode(sp.encode(t))} for t in texts]
    rng = random.Random(0)
    random_ids = [[rng.randrange(0, sp.get_piece_size()) for _ in range(rng.randrange(1, 30))] for _ in range(300)]
    decode = [{"ids": ids, "text": sp.decode(ids)} for ids in random_ids]

    rng = random.Random(1)
    translate = []
    for src, targets in (("en", ["te", "ro"]), ("te", ["en", "ro"]), ("ro", ["en", "te"])):
        pool = [s for s in by_lang[src] if 5 < len(s) < 300]
        for s in rng.sample(pool, a.n_translate):
            for to in targets:
                translate.append({"text": s, "to": to, "out": ref.translate(s, to)})
    import onnxruntime
    Path(a.out).write_text(json.dumps({"ort_version": onnxruntime.__version__, "tokenize": tokenize, "decode": decode,
                                       "translate": translate}, ensure_ascii=False))
    print(f"tokenize {len(tokenize)}, decode {len(decode)}, translate {len(translate)} -> {a.out}")


if __name__ == "__main__":
    main()
