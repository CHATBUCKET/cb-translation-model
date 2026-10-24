#!/usr/bin/env python3
"""Expected translations for THIS machine's CPU family.

ONNX Runtime's int8 kernels differ slightly between ARM and x86, which can flip a near-tie token, so exact
translation parity is checked against a reference made on the same platform. This script re-translates the inputs of
test/reference.json with Python ONNX Runtime and writes test/reference_translations.<platform>-<arch>.json, which
test/parity.ts uses automatically on that platform.

  pip install sentencepiece numpy onnxruntime==<onnxruntime-node version in package.json>
  python test/make_platform_reference.py
"""
import json
import platform
import sys
from pathlib import Path

import onnxruntime

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reference_model import ROOT, ReferenceTranslator  # noqa: E402

NODE_PLATFORM = {"Linux": "linux", "Darwin": "darwin", "Windows": "win32"}
NODE_ARCH = {"x86_64": "x64", "AMD64": "x64", "arm64": "arm64", "aarch64": "arm64"}


def main():
    key = f"{NODE_PLATFORM[platform.system()]}-{NODE_ARCH[platform.machine()]}"  # same as Node's platform-arch
    cases = json.loads((ROOT / "test/reference.json").read_text(encoding="utf-8"))["translate"]
    ref = ReferenceTranslator()
    out = [{"text": c["text"], "to": c["to"], "out": ref.translate(c["text"], c["to"])} for c in cases]
    path = ROOT / f"test/reference_translations.{key}.json"
    path.write_text(json.dumps({"ort_version": onnxruntime.__version__, "platform": key, "translate": out},
                               ensure_ascii=False))
    print(f"{len(out)} translations (onnxruntime {onnxruntime.__version__}, {key}) -> {path}")


if __name__ == "__main__":
    main()
