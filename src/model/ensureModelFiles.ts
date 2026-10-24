/**
 * Gets the model files onto the phone's file system (ONNX Runtime opens them by path).
 *
 * Default ("download"): on first launch, fetch each file from `<baseUrl>/<file name>`, check size + SHA-256,
 * and keep it in <DocumentDirectory>/cb-translation/<version>/. Later launches reuse the cached files after a
 * quick size check. A file is written as `<name>.part` and only renamed once it passes, so an interrupted or
 * corrupted download is never used and is simply retried next time.
 *
 * Alternative ("bundled"): files shipped inside the app (Android assets / iOS folder reference).
 */
import { Platform } from 'react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { MODEL_FILES, MODEL_VERSION, ModelFile } from './manifest';

export type ModelSource =
  | { type: 'download'; baseUrl: string; headers?: Record<string, string> }
  | { type: 'bundled'; assetDir?: string };

export interface EnsureModelOptions {
  source: ModelSource;
  /** Overall progress 0..1 while downloading / copying. */
  onProgress?: (fraction: number) => void;
}

const TOTAL_BYTES = MODEL_FILES.reduce((sum, f) => sum + f.bytes, 0);
const CACHE_ROOT = `${RNFS.DocumentDirectoryPath}/cb-translation`;

/** Returns the folder holding the model files, ready for Translator.load({ modelDir }). */
export async function ensureModelFiles({ source, onProgress }: EnsureModelOptions): Promise<string> {
  // iOS bundled files are already a normal folder inside the app: use them in place.
  if (source.type === 'bundled' && Platform.OS === 'ios') {
    const dir = `${RNFS.MainBundlePath}/${source.assetDir ?? 'cb-translation'}`;
    if (!(await allFilesHaveRightSize(dir))) throw new Error(`model files missing in the iOS app bundle (${dir})`);
    onProgress?.(1);
    return dir;
  }

  const dir = `${CACHE_ROOT}/${MODEL_VERSION}`;
  const doneMarker = `${dir}/.complete`;
  if ((await RNFS.exists(doneMarker)) && (await allFilesHaveRightSize(dir))) {
    onProgress?.(1);
    return dir; // cached from an earlier launch
  }

  await RNFS.mkdir(dir);
  let doneBytes = 0;
  for (const file of MODEL_FILES) {
    const part = `${dir}/${file.name}.part`;
    if (await RNFS.exists(part)) await RNFS.unlink(part);
    if (source.type === 'download') {
      await download(`${source.baseUrl.replace(/\/+$/, '')}/${file.name}`, part, source.headers, (bytes) =>
        onProgress?.((doneBytes + bytes) / TOTAL_BYTES),
      );
    } else {
      await RNFS.copyFileAssets(`${source.assetDir ?? 'cb-translation'}/${file.name}`, part); // Android
    }
    await verify(part, file);
    await moveInto(part, `${dir}/${file.name}`);
    doneBytes += file.bytes;
    onProgress?.(doneBytes / TOTAL_BYTES);
  }
  await RNFS.writeFile(doneMarker, MODEL_VERSION, 'utf8');
  await deleteOtherVersions();
  return dir;
}

async function download(url: string, dest: string, headers: Record<string, string> | undefined,
  onBytes: (bytesWritten: number) => void): Promise<void> {
  const job = RNFS.downloadFile({
    fromUrl: url,
    toFile: dest,
    headers,
    progressDivider: 2,
    progress: (p: { bytesWritten: number }) => onBytes(p.bytesWritten),
  });
  const res = await job.promise;
  if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`download failed (HTTP ${res.statusCode}): ${url}`);
}

/** Size, then SHA-256 against model/manifest.json. */
async function verify(path: string, file: ModelFile): Promise<void> {
  const size = Number((await RNFS.stat(path)).size);
  if (size !== file.bytes) throw new Error(`${file.name}: expected ${file.bytes} bytes, got ${size}`);
  const sha = (await RNFS.hash(path, 'sha256')).toLowerCase();
  if (sha !== file.sha256) throw new Error(`${file.name}: SHA-256 mismatch (got ${sha})`);
}

async function moveInto(from: string, to: string): Promise<void> {
  if (await RNFS.exists(to)) await RNFS.unlink(to);
  await RNFS.moveFile(from, to);
}

async function allFilesHaveRightSize(dir: string): Promise<boolean> {
  for (const f of MODEL_FILES) {
    const path = `${dir}/${f.name}`;
    if (!(await RNFS.exists(path)) || Number((await RNFS.stat(path)).size) !== f.bytes) return false;
  }
  return true;
}

async function deleteOtherVersions(): Promise<void> {
  for (const item of await RNFS.readDir(CACHE_ROOT)) {
    if (item.isDirectory() && item.name !== MODEL_VERSION) await RNFS.unlink(item.path);
  }
}
