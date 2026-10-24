/**
 * Minimal test screen: type text, pick a target language, translate on-device.
 * Drop into a React Native app as App.tsx (after the setup steps in the README).
 */
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslator, Target } from '@chatbucket/cb-translation';

/** Public folder (S3 / CDN) holding encoder.onnx, decoder_step.onnx, embedding.int8.bin. Downloaded once, then cached. */
const MODEL_BASE_URL = 'https://YOUR-BUCKET-OR-CDN/cb-translation/v1';

const TARGETS: Array<{ key: Target | 'auto'; label: string }> = [
  { key: 'auto', label: 'Auto' },
  { key: 'te', label: 'తెలుగు' },
  { key: 'ro', label: 'Telugu (roman)' },
  { key: 'en', label: 'English' },
];

export default function App() {
  const { status, progress, error, translate } = useTranslator({ modelBaseUrl: MODEL_BASE_URL, threads: 2 });
  const [input, setInput] = useState('Your appointment with the doctor is at 10:30 AM on Monday.');
  const [target, setTarget] = useState<Target | 'auto'>('auto');
  const [output, setOutput] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setOutput('');
    try {
      const r = await translate(input, target === 'auto' ? undefined : target, { onPartial: setOutput });
      setOutput(r.text);
      setInfo(`→ ${r.target} · ${r.ms} ms · ${r.outputTokens} tokens`);
    } catch (e) {
      setInfo(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Offline translator</Text>
        {status === 'loading' && (
          <View style={styles.row}>
            <ActivityIndicator />
            <Text style={styles.muted}> downloading model (first launch only)… {Math.round(progress * 100)}%</Text>
          </View>
        )}
        {status === 'error' && <Text style={styles.error}>Model failed to load: {error?.message}</Text>}
        <TextInput style={styles.input} multiline value={input} onChangeText={setInput} placeholder="Type English, తెలుగు or roman Telugu" />
        <View style={styles.row}>
          {TARGETS.map((t) => (
            <Pressable key={t.key} onPress={() => setTarget(t.key)} style={[styles.chip, target === t.key && styles.chipOn]}>
              <Text style={target === t.key ? styles.chipTextOn : styles.chipText}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable disabled={status !== 'ready' || busy} onPress={run} style={[styles.button, (status !== 'ready' || busy) && styles.buttonOff]}>
          <Text style={styles.buttonText}>{busy ? 'Translating…' : 'Translate'}</Text>
        </Pressable>
        <Text selectable style={styles.output}>{output}</Text>
        <Text style={styles.muted}>{info}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  body: { padding: 16, gap: 12 },
  title: { fontSize: 22, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  input: { minHeight: 100, borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 10, fontSize: 16, textAlignVertical: 'top' },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: '#999' },
  chipOn: { backgroundColor: '#1f6feb', borderColor: '#1f6feb' },
  chipText: { color: '#333' },
  chipTextOn: { color: '#fff' },
  button: { backgroundColor: '#1f6feb', padding: 12, borderRadius: 8, alignItems: 'center' },
  buttonOff: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  output: { fontSize: 18, lineHeight: 28, minHeight: 40 },
  muted: { color: '#666' },
  error: { color: '#b00020' },
});
