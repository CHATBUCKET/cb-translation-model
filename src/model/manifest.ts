/**
 * The model files the app needs, with their sizes and SHA-256 hashes.
 * Read from model/manifest.json (written by scripts/make_manifest.py), the single source of truth.
 */
export interface ModelFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface ModelManifest {
  version: string;
  files: ModelFile[];
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
export const MODEL_MANIFEST: ModelManifest = require('../../model/manifest.json');

/** Files are cached on the device per version; a new version is downloaded once and the old one deleted. */
export const MODEL_VERSION = MODEL_MANIFEST.version;
export const MODEL_FILES = MODEL_MANIFEST.files;
