import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "../shared/documentUpload";

let pngSize = 1024;
let jpegSize = 1024;

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getViewport: () => ({ width: 1200, height: 1600 }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
  }),
}));

function fakeCanvas() {
  return {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }),
    toBlob: (callback: (blob: Blob | null) => void, type?: string) => {
      const size = type === "image/png" ? pngSize : jpegSize;
      callback(new Blob([new Uint8Array(size)], { type: type ?? "image/png" }));
    },
  } as unknown as HTMLCanvasElement;
}

describe("PDF page upload encoding", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => fakeCanvas() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps a PDF page as PNG when it fits the 15 MB upload limit", async () => {
    pngSize = 1024;
    jpegSize = 1024;
    const { splitPdfToImages } = await import("../client/src/lib/pdfSplitter");
    const file = {
      name: "Beethoven_2370_en.pdf",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File;

    const [page] = await splitPdfToImages(file);

    expect(page.filename).toBe("Beethoven_2370_en_page_001.png");
    expect(page.blob.type).toBe("image/png");
    expect(page.blob.size).toBeLessThanOrEqual(MAX_DOCUMENT_UPLOAD_BYTES);
  });

  it("converts an oversized rendered PNG to an upload-safe JPEG", async () => {
    pngSize = MAX_DOCUMENT_UPLOAD_BYTES + 1;
    jpegSize = MAX_DOCUMENT_UPLOAD_BYTES - 1;
    const { splitPdfToImages } = await import("../client/src/lib/pdfSplitter");
    const file = {
      name: "Beethoven_2370_en.pdf",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File;

    const [page] = await splitPdfToImages(file);

    expect(page.filename).toBe("Beethoven_2370_en_page_001.jpg");
    expect(page.blob.type).toBe("image/jpeg");
    expect(page.blob.size).toBeLessThanOrEqual(MAX_DOCUMENT_UPLOAD_BYTES);
  });
});
