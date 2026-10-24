/**
 * SentencePiece (unigram) tokenizer in plain TypeScript: no WASM, no native code, so it runs on Hermes.
 *
 * It reproduces the Python `sentencepiece` library token for token for this project's tokenizer
 * (tokenizer/te_en_rom_24k_v2_nodigit.model, exported to tokenizer/tokenizer.json):
 *
 *   encode(text)
 *     1. normalize   collapse/trim spaces, add a leading space, spaces -> "▁"
 *     2. segment     best-scoring split into vocabulary pieces (Viterbi), with float32 sums like the C++ library
 *     3. fallback    characters not in the vocabulary become their UTF-8 bytes (<0xNN> pieces)
 *   decode(ids)      pieces -> text (bytes re-assembled, "▁" -> space, leading space dropped)
 */
import { codePoints, decodeUtf8, utf8Bytes, utf8Length } from './utf8';

/** Shape of tokenizer/tokenizer.json (written by scripts/export_tokenizer.py). */
export interface TokenizerJSON {
  version: number;
  model: string;
  settings: {
    add_dummy_prefix: boolean;
    remove_extra_whitespaces: boolean;
    escape_whitespaces: boolean;
    byte_fallback: boolean;
    unk_id: number;
    bos_id: number;
    eos_id: number;
    pad_id: number;
  };
  pieces: string[];
  scores: number[];
  types: number[];
}

/** Piece types, as in sentencepiece_model.proto. */
const NORMAL = 1;
const UNKNOWN = 2;
const CONTROL = 3;
const USER_DEFINED = 4;
const BYTE = 6;

const SPACE = '▁'; // ▁ marks a space inside pieces
const UNK_PENALTY = 10.0; // score penalty of an unknown character, as in sentencepiece
const f32 = Math.fround; // sentencepiece adds scores in float32; same rounding = same tie-breaking

/** Prefix tree over the vocabulary, keyed by code point. */
interface TrieNode {
  next: Map<number, TrieNode>;
  id: number; // piece id ending here, or -1
}
const newNode = (): TrieNode => ({ next: new Map(), id: -1 });

export class SentencePieceTokenizer {
  readonly vocabSize: number;
  readonly unkId: number;

  private readonly pieces: string[];
  private readonly scores: number[];
  private readonly types: number[];
  private readonly trie: TrieNode = newNode();
  private readonly byteToId: number[] = new Array(256).fill(-1);
  private readonly byteValue = new Map<number, number>(); // byte piece id -> byte value
  private readonly userDefinedScoreUnit: number; // highest normal piece score (sentencepiece's max_score)
  private readonly unknownScore: number;
  private readonly settings: TokenizerJSON['settings'];

  constructor(json: TokenizerJSON) {
    if (json.version !== 1) throw new Error(`unsupported tokenizer.json version ${json.version}`);
    this.pieces = json.pieces;
    this.scores = json.scores.map(f32);
    this.types = json.types;
    this.vocabSize = json.pieces.length;
    this.settings = json.settings;
    this.unkId = json.settings.unk_id;

    let maxScore = -Infinity;
    let minScore = Infinity;
    for (let id = 0; id < this.vocabSize; id++) {
      const type = this.types[id];
      if (type === NORMAL) {
        maxScore = Math.max(maxScore, this.scores[id]);
        minScore = Math.min(minScore, this.scores[id]);
      }
      if (type === NORMAL || type === USER_DEFINED) this.addToTrie(this.pieces[id], id);
      if (type === BYTE) {
        const m = /^<0x([0-9A-Fa-f]{2})>$/.exec(this.pieces[id]);
        if (m) {
          const value = parseInt(m[1], 16);
          this.byteToId[value] = id;
          this.byteValue.set(id, value);
        }
      }
    }
    this.userDefinedScoreUnit = maxScore;
    this.unknownScore = f32(minScore - UNK_PENALTY);
  }

  /** Text -> token ids (no start/end tokens added). */
  encode(text: string): number[] {
    const normalized = this.normalize(text);
    if (!normalized) return [];
    const chars = codePoints(normalized);
    const segments = this.segment(chars);
    return this.applyByteFallback(segments, chars);
  }

  /** Token ids -> text. */
  decode(ids: ArrayLike<number>): string {
    // 1. Group into surfaces: one per normal piece; consecutive byte pieces form one UTF-8 surface.
    const surfaces: string[] = [];
    let bytes: number[] = [];
    const flushBytes = () => {
      if (bytes.length) surfaces.push(decodeUtf8(bytes));
      bytes = [];
    };
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (id < 0 || id >= this.vocabSize || this.types[id] === CONTROL) continue;
      const byte = this.byteValue.get(id);
      if (byte !== undefined) {
        bytes.push(byte);
        continue;
      }
      flushBytes();
      surfaces.push(this.types[id] === UNKNOWN ? ' ⁇ ' : this.pieces[id]);
    }
    flushBytes();

    // 2. "▁" -> space; until the first visible text, leading "▁" are dropped (sentencepiece's rule).
    const { add_dummy_prefix, remove_extra_whitespaces } = this.settings;
    let atStart = add_dummy_prefix || remove_extra_whitespaces;
    let out = '';
    for (let s of surfaces) {
      if (atStart) while (s.startsWith(SPACE)) s = s.slice(SPACE.length);
      const text = s.split(SPACE).join(' ');
      if (atStart && text.length > 0) atStart = false;
      out += text;
    }
    return out;
  }

  // ---------------------------------------------------------------- encode steps

  /** Step 1: identity normalisation as configured in the model. */
  private normalize(text: string): string {
    const { remove_extra_whitespaces, add_dummy_prefix, escape_whitespaces } = this.settings;
    let t = text;
    if (remove_extra_whitespaces) t = t.replace(/ +/g, ' ').replace(/^ /, '').replace(/ $/, '');
    if (!t) return '';
    if (add_dummy_prefix) t = ' ' + t;
    if (escape_whitespaces) t = t.split(' ').join(SPACE);
    return t;
  }

  /**
   * Step 2: best-scoring segmentation (Viterbi). Returns [pieceId, startIndex] for each piece; characters with no
   * piece get the unknown id. Scan order and strict ">" comparisons match sentencepiece, so ties resolve the same way.
   */
  private segment(chars: number[]): Array<[number, number]> {
    const n = chars.length;
    const best = new Float64Array(n + 1); // best score of chars[0..k)
    const from = new Int32Array(n + 1).fill(-1); // where the last piece of that best path starts
    const piece = new Int32Array(n + 1).fill(-1); // and its id
    from[0] = 0;
    const consider = (end: number, start: number, id: number, score: number) => {
      const candidate = f32(best[start] + score);
      if (from[end] === -1 || candidate > best[end]) {
        best[end] = candidate;
        from[end] = start;
        piece[end] = id;
      }
    };
    for (let start = 0; start < n; start++) {
      let node: TrieNode | undefined = this.trie;
      let byteLength = 0;
      let singleCharPiece = false;
      for (let end = start; end < n; end++) {
        node = node.next.get(chars[end]);
        if (!node) break;
        byteLength += utf8Length(chars[end]);
        if (node.id < 0) continue;
        const score =
          this.types[node.id] === USER_DEFINED
            ? f32(byteLength * this.userDefinedScoreUnit - 0.1)
            : this.scores[node.id];
        consider(end + 1, start, node.id, score);
        if (end === start) singleCharPiece = true;
      }
      if (!singleCharPiece) consider(start + 1, start, this.unkId, this.unknownScore);
    }
    const segments: Array<[number, number]> = [];
    for (let k = n; k > 0; k = from[k]) segments.push([piece[k], from[k]]);
    return segments.reverse();
  }

  /** Step 3: unknown characters -> their UTF-8 byte pieces. */
  private applyByteFallback(segments: Array<[number, number]>, chars: number[]): number[] {
    const ids: number[] = [];
    for (const [id, start] of segments) {
      if (id === this.unkId && this.settings.byte_fallback) {
        for (const b of utf8Bytes(chars[start])) ids.push(this.byteToId[b]);
      } else {
        ids.push(id);
      }
    }
    return ids;
  }

  private addToTrie(pieceText: string, id: number): void {
    let node = this.trie;
    for (const cp of codePoints(pieceText)) {
      let next = node.next.get(cp);
      if (!next) node.next.set(cp, (next = newNode()));
      node = next;
    }
    node.id = id;
  }
}
