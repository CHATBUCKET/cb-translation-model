#!/usr/bin/env python3
"""Write model/manifest.json from the files in model/ (sizes + SHA-256). The app checks every downloaded file
against this manifest, so regenerate it whenever the model files change (and bump the version).

  python scripts/make_manifest.py --version v1-gelu-rope-int8
"""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = ["encoder.onnx", "decoder_step.onnx", "embedding.int8.bin"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True, help="model version; files are cached on the phone per version")
    a = ap.parse_args()
    files = []
    for name in FILES:
        data = (ROOT / "model" / name).read_bytes()
        files.append({"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    manifest = {
        "version": a.version,
        "description": "English <-> Telugu (script) <-> Telugu (roman) translation, 34M-parameter transformer "
                       "(10-layer encoder, 3-layer decoder, GELU, RoPE), int8 ONNX",
        "tokenizer": "tokenizer/te_en_rom_24k_v2_nodigit.model (SentencePiece unigram, 24k)",
        "files": files,
    }
    (ROOT / "model" / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    for f in files:
        print(f"{f['name']:20s} {f['bytes']:>10,} bytes  {f['sha256']}")


if __name__ == "__main__":
    main()
