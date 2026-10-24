/**
 * React hook around the shared translator.
 *
 *   const { status, progress, error, translate } = useTranslator({ modelBaseUrl });
 *   // status: 'loading' | 'ready' | 'error'; progress: 0..1 while the model downloads (first launch)
 *   const r = await translate('Your appointment is at 10:30 AM.', 'te');
 */
import { useCallback, useEffect, useState } from 'react';
import type { Target } from '../constants';
import type { TranslateOptions, TranslationResult, Translator } from '../translator/Translator';
import { getTranslator, LoadOptions, onLoadProgress } from './getTranslator';

export type TranslatorStatus = 'loading' | 'ready' | 'error';

export function useTranslator(opts: LoadOptions = {}) {
  const [status, setStatus] = useState<TranslatorStatus>('loading');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [translator, setTranslator] = useState<Translator | null>(null);

  useEffect(() => {
    let mounted = true;
    const stopListening = onLoadProgress((p) => mounted && setProgress(p));
    getTranslator(opts)
      .then((t) => {
        if (!mounted) return;
        setTranslator(t);
        setProgress(1);
        setStatus('ready');
      })
      .catch((e: Error) => {
        if (!mounted) return;
        setError(e);
        setStatus('error');
      });
    return () => {
      mounted = false;
      stopListening();
    };
    // options are only read on the first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Translate text (paragraphs are split into sentences). `to` omitted: Telugu script -> English, else -> Telugu. */
  const translate = useCallback(
    (text: string, to?: Target, o?: TranslateOptions): Promise<TranslationResult> =>
      translator ? translator.translateText(text, to, o) : Promise.reject(new Error('translator not ready')),
    [translator],
  );

  return { status, progress, error, translate, translator };
}
