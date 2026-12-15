import sharp from "sharp";
import type { ImageContent, TextContent } from "./_core/llm";
import { shouldUseRtlVerseMarkers, reassembleRtlVerseLines } from "./twoPassText";

/** Opt in narrowly: Pro's existing physically labelled path already works. */
export function shouldUseNeonRtlCrops(project: { modelName: string; systemPrompt?: string | null }): boolean {
  return project.modelName === "gemini-4-neon" && shouldUseRtlVerseMarkers(project);
}

const MAX_CROP_INPUT_PIXELS = 100_000_000;

/** Pure in-memory geometry, with no storage calls or image uploads. */
export async function createPhysicalSideCrops(imageBase64: string): Promise<{
  rightBase64: string;
  leftBase64: string;
  width: number;
  height: number;
  splitX: number;
}> {
  // Auto-orient before establishing physical sides. Full-page request bytes remain
  // original; only the auxiliary crops are decoded/oriented and lossless PNG encoded.
  const { data, info } = await sharp(Buffer.from(imageBase64, "base64"), { limitInputPixels: MAX_CROP_INPUT_PIXELS })
    .rotate()
    .png()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (width < 2 || height < 1) throw new Error("The page is too small for physical-side crops.");
  const splitX = Math.floor(width / 2);
  const [right, left] = await Promise.all([
    sharp(data).extract({ left: splitX, top: 0, width: width - splitX, height }).png().toBuffer(),
    sharp(data).extract({ left: 0, top: 0, width: splitX, height }).png().toBuffer(),
  ]);
  return { rightBase64: right.toString("base64"), leftBase64: left.toString("base64"), width, height, splitX };
}

export const NEON_CROP_PASS1_INSTRUCTION = `SOURCE-IMAGE PROTOCOL FOR PAIRED RTL VERSE:
You receive the FULL PAGE, then IMAGE A, then IMAGE B. A and B are deterministic crops supplied by the application, not sides for you to guess.
IMAGE A contains only the physically RIGHT half of the original page. IMAGE B contains only the physically LEFT half. Treat their source identities as authoritative, regardless of where your viewer displays them.
For each actual paired verse row, transcribe its hemistich from IMAGE A after ⟦A⟧ and its hemistich from IMAGE B after ⟦B⟧ on ONE line. Preserve row order from top to bottom. Example format (not manuscript content): ⟦A⟧ words visible in IMAGE A ⟦B⟧ words visible in IMAGE B.
Never assign a hemistich to A/B by meaning or by the full-page reading order. Match the glyphs to the labelled crop that actually contains them. Do not use ⟦R⟧ or ⟦L⟧ in this crop mode; the application maps A to physical R and B to physical L.
The crops are auxiliary views of the SAME page, not additional pages: transcribe each source passage once. Use the FULL PAGE for all prose, full-width lines, headings, marginalia, seals, folio numbers, and anything crossing the crop boundary. Leave those lines unmarked and preserve their line breaks. Do not split prose or headings into halves. If the page is prose, ignore both crops and transcribe the FULL PAGE normally, without ANY A/B or R/L markers. Preserve original spelling and visible marks; do not invent missing text.`;

export async function buildNeonCropPass1Content(
  imageBase64: string,
  mimeType: string,
  userText: string
): Promise<Array<TextContent | ImageContent>> {
  const crops = await createPhysicalSideCrops(imageBase64);
  return [
    { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: "high" } },
    { type: "text", text: `${userText}\n\nThe preceding image is the FULL PAGE. Read full-width prose, headings, stamps and marginalia from that original. The following two labelled images are auxiliary crops of this same page.` },
    { type: "text", text: "IMAGE A — authoritative source A: physically RIGHT half of the FULL PAGE. Only verse words actually visible in this crop belong after ⟦A⟧." },
    { type: "image_url", image_url: { url: `data:image/png;base64,${crops.rightBase64}`, detail: "high" } },
    { type: "text", text: "IMAGE B — authoritative source B: physically LEFT half of the FULL PAGE. Only verse words actually visible in this crop belong after ⟦B⟧." },
    { type: "image_url", image_url: { url: `data:image/png;base64,${crops.leftBase64}`, detail: "high" } },
    { type: "text", text: "For paired verse use ⟦A⟧ IMAGE A words ⟦B⟧ IMAGE B words, matching each half to its labelled source. For prose and every unpaired/full-width line use only the FULL PAGE and NO markers. Return only the transcription; do not repeat content from the auxiliary crops." },
  ];
}

/** Source A is fixed by geometry, not by the model's interpretation of left/right. */
export function normalizeNeonCropLines(text: string): string {
  if (/⟦[RL]⟧/.test(text)) throw new Error("Unexpected R/L markers in Neon crop mode: expected source-image A/B markers.");
  return reassembleRtlVerseLines(text.replace(/⟦A⟧/g, "⟦R⟧").replace(/⟦B⟧/g, "⟦L⟧"), true);
}
