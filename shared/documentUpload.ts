export const MAX_DOCUMENT_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_DOCUMENT_UPLOAD_BASE64_CHARS = Math.ceil(MAX_DOCUMENT_UPLOAD_BYTES / 3) * 4;

export function isDocumentUploadSizeAllowed(size: number): boolean {
  return Number.isFinite(size) && size > 0 && size <= MAX_DOCUMENT_UPLOAD_BYTES;
}

export function formatDocumentUploadLimit(): string {
  return `${MAX_DOCUMENT_UPLOAD_BYTES / (1024 * 1024)} MB`;
}

export function getDocumentUploadConcurrency(fileSizes: number[]): number {
  const largest = Math.max(0, ...fileSizes);
  if (largest > 8 * 1024 * 1024) return 3;
  if (largest > 4 * 1024 * 1024) return 5;
  return 10;
}
