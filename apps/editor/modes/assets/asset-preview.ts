import { getProjectAssetMimeType } from '@compfirst/adapters';

export function createAssetPreviewUrl(path: string, bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return URL.createObjectURL(new Blob([copy.buffer], { type: getProjectAssetMimeType(path) }));
}
