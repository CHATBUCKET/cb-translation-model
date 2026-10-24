# tokenizer/

| file | what |
|---|---|
| `te_en_rom_24k_v2_nodigit.model` | the original SentencePiece model: unigram, 24,000 pieces shared by English, Telugu and roman Telugu; byte fallback, so there is no unknown token |
| `te_en_rom_24k_v2_nodigit.vocab` | the same vocabulary as text (piece and score per line) |
| `tokenizer.json` | the vocabulary exported for the app (`scripts/export_tokenizer.py`), read by `src/tokenizer/SentencePieceTokenizer.ts` |

Special ids: `<pad>` 0, `<unk>` 1, `<s>` 2, `</s>` 3, `<2ENG>` 4, `<2TEL_NATIVE>` 5, `<2TEL_ROMAN>` 6, `₹` 7.

The TypeScript tokenizer is token-identical to the Python `sentencepiece` library on 9,680 test sentences
(`npm test`). After changing the `.model` file, rerun `python scripts/export_tokenizer.py
tokenizer/te_en_rom_24k_v2_nodigit.model tokenizer/tokenizer.json` and the tests.
