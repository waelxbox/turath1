import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MAX_DOCUMENT_UPLOAD_BASE64_CHARS,
  MAX_DOCUMENT_UPLOAD_BYTES,
  formatDocumentUploadLimit,
  getDocumentUploadConcurrency,
  isDocumentUploadSizeAllowed,
} from "../shared/documentUpload";

describe("document upload size policy", () => {
  it("allows a real 15 MB decoded file rather than limiting base64 to 15 million characters", () => {
    expect(MAX_DOCUMENT_UPLOAD_BYTES).toBe(15 * 1024 * 1024);
    expect(MAX_DOCUMENT_UPLOAD_BASE64_CHARS).toBe(Math.ceil(MAX_DOCUMENT_UPLOAD_BYTES / 3) * 4);
    expect(MAX_DOCUMENT_UPLOAD_BASE64_CHARS).toBeGreaterThan(15_000_000);
    expect(isDocumentUploadSizeAllowed(MAX_DOCUMENT_UPLOAD_BYTES)).toBe(true);
    expect(isDocumentUploadSizeAllowed(MAX_DOCUMENT_UPLOAD_BYTES + 1)).toBe(false);
    expect(formatDocumentUploadLimit()).toBe("15 MB");
  });

  it("keeps ten-way throughput for ordinary files and bounds memory pressure for large pages", () => {
    expect(getDocumentUploadConcurrency([1 * 1024 * 1024, 2 * 1024 * 1024])).toBe(10);
    expect(getDocumentUploadConcurrency([5 * 1024 * 1024])).toBe(5);
    expect(getDocumentUploadConcurrency([12 * 1024 * 1024])).toBe(3);
  });

  it("validates decoded bytes on the server before storage", () => {
    const source = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    const uploadStart = source.indexOf("upload: protectedProcedure");
    const uploadEnd = source.indexOf("transcribe: protectedProcedure", uploadStart);
    const uploadBlock = source.slice(uploadStart, uploadEnd);
    expect(uploadBlock).toContain("MAX_DOCUMENT_UPLOAD_BASE64_CHARS");
    expect(uploadBlock).toContain("buffer.length > MAX_DOCUMENT_UPLOAD_BYTES");
    expect(uploadBlock.indexOf("buffer.length > MAX_DOCUMENT_UPLOAD_BYTES")).toBeLessThan(uploadBlock.indexOf("storagePut"));
  });

  it("shows per-file errors and adaptively encodes oversized PDF pages", () => {
    const uploadPage = readFileSync(new URL("../client/src/pages/project/UploadPage.tsx", import.meta.url), "utf8");
    const splitter = readFileSync(new URL("../client/src/lib/pdfSplitter.ts", import.meta.url), "utf8");
    expect(uploadPage).toContain("{item.error && (");
    expect(uploadPage).toContain("page.blob.type");
    expect(splitter).toContain("encodePageWithinUploadLimit");
    expect(splitter).toContain('canvasToBlob(workingCanvas, "image/jpeg", quality)');
    expect(splitter).toContain("MAX_DOCUMENT_UPLOAD_BYTES");
  });
});
