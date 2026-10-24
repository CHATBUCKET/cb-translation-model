/**
 * The small part of the ONNX Runtime JavaScript API this package uses.
 * Both `onnxruntime-react-native` (app) and `onnxruntime-node` (tests) provide it, so the translator can be given
 * either one and the same code runs on the phone and in Node.
 */
export interface OrtTensor {
  readonly data: unknown;
  readonly dims: readonly number[];
  readonly type: string;
}

export interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release?(): Promise<void>;
}

export interface OrtModule {
  InferenceSession: { create(path: string, options?: object): Promise<OrtSession> };
  Tensor: new (type: string, data: unknown, dims: readonly number[]) => OrtTensor;
}
