/**
 * Client-side PDF Splitter
 * =========================
 * Uses pdf.js to render PDF pages to PNG images in the browser.
 * Each page is rendered to a canvas and exported as a PNG blob.
 */

import * as pdfjsLib from "pdfjs-dist";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "@shared/documentUpload";

// Set the worker source
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export interface PdfPageResult {
  pageNumber: number;
  blob: Blob;
  filename: string;
  width: number;
  height: number;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error("Failed to create page image")),
      type,
      quality,
    );
  });
}

async function encodePageWithinUploadLimit(canvas: HTMLCanvasElement): Promise<{ blob: Blob; extension: "png" | "jpg" }> {
  const png = await canvasToBlob(canvas, "image/png");
  if (png.size <= MAX_DOCUMENT_UPLOAD_BYTES) return { blob: png, extension: "png" };

  let workingCanvas = canvas;
  for (let pass = 0; pass < 5; pass++) {
    for (const quality of [0.92, 0.85, 0.78, 0.7]) {
      const jpeg = await canvasToBlob(workingCanvas, "image/jpeg", quality);
      if (jpeg.size <= MAX_DOCUMENT_UPLOAD_BYTES) return { blob: jpeg, extension: "jpg" };
    }

    const scaled = document.createElement("canvas");
    scaled.width = Math.max(1, Math.floor(workingCanvas.width * 0.85));
    scaled.height = Math.max(1, Math.floor(workingCanvas.height * 0.85));
    const scaledContext = scaled.getContext("2d");
    if (!scaledContext) throw new Error("Could not optimize an oversized PDF page");
    scaledContext.fillStyle = "#ffffff";
    scaledContext.fillRect(0, 0, scaled.width, scaled.height);
    scaledContext.drawImage(workingCanvas, 0, 0, scaled.width, scaled.height);
    if (workingCanvas !== canvas) {
      workingCanvas.width = 0;
      workingCanvas.height = 0;
    }
    workingCanvas = scaled;
  }

  if (workingCanvas !== canvas) {
    workingCanvas.width = 0;
    workingCanvas.height = 0;
  }
  throw new Error("This PDF page is too large to upload even after safe image optimization.");
}

/**
 * Get the number of pages in a PDF file.
 */
export async function getPdfPageCount(file: File): Promise<number> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  return pdf.numPages;
}

/**
 * Split a PDF file into individual page images (PNG blobs).
 * Renders at 2x scale for good quality on archival documents.
 * 
 * @param file - The PDF file to split
 * @param onProgress - Optional callback for progress updates (0-100)
 * @returns Array of page results with PNG blobs
 */
export async function splitPdfToImages(
  file: File,
  onProgress?: (percent: number, currentPage: number, totalPages: number) => void
): Promise<PdfPageResult[]> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const totalPages = pdf.numPages;
  const results: PdfPageResult[] = [];
  const baseName = file.name.replace(/\.pdf$/i, "");

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    
    // Render at 2x scale for good quality (archival documents need detail)
    const scale = 2.0;
    const viewport = page.getViewport({ scale });

    // Create an offscreen canvas
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Render the page
    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    // Keep lossless PNG where practical. Dense archival scans can produce very
    // large PNGs, so use a high-quality JPEG (and only then modest downscaling)
    // to stay inside the explicit 15 MB document-upload limit.
    const encoded = await encodePageWithinUploadLimit(canvas);

    results.push({
      pageNumber: i,
      blob: encoded.blob,
      filename: `${baseName}_page_${String(i).padStart(3, "0")}.${encoded.extension}`,
      width: viewport.width,
      height: viewport.height,
    });

    // Report progress
    if (onProgress) {
      onProgress(Math.round((i / totalPages) * 100), i, totalPages);
    }

    // Clean up canvas
    canvas.width = 0;
    canvas.height = 0;
  }

  return results;
}
