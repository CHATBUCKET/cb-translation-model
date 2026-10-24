/**
 * Text helpers: picking a default output language, and splitting paragraphs into sentences
 * (the model is trained on single sentences of up to ~128 tokens).
 */
import type { Target } from '../constants';

const TELUGU_SCRIPT = /[ఀ-౿]/;

/** Telugu-script input -> English; anything else (English or roman Telugu) -> Telugu script. */
export function defaultTarget(text: string): Target {
  return TELUGU_SCRIPT.test(text) ? 'en' : 'te';
}

export interface Sentence {
  text: string;
  /** What separated it from the next sentence: ' ', '\n' or '' (last one). */
  sep: string;
}

const SENTENCE_END = '.!?।|॥';
const isBlank = (c: string) => c === ' ' || c === '\t';

/** Split on new lines, and after . ! ? । | ॥ followed by a space or tab. */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const lines = text.split('\n');
  lines.forEach((line, lineNo) => {
    let start = 0;
    for (let i = 0; i < line.length; i++) {
      if (SENTENCE_END.includes(line[i]) && i + 1 < line.length && isBlank(line[i + 1])) {
        let next = i + 1;
        while (next < line.length && isBlank(line[next])) next++;
        const sentence = line.slice(start, i + 1).trim();
        if (sentence) out.push({ text: sentence, sep: ' ' });
        start = next;
        i = next - 1;
      }
    }
    const rest = line.slice(start).trim();
    if (rest) out.push({ text: rest, sep: ' ' });
    if (out.length && lineNo < lines.length - 1) out[out.length - 1].sep = '\n';
  });
  if (out.length) out[out.length - 1].sep = '';
  return out;
}
