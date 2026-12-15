import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { Project } from "../drizzle/schema";
import type { ImageContent, InvokeParams, InvokeResult, TextContent } from "./_core/llm";
import { GEMINI_ARGON_MODEL_ID } from "../shared/experimentalModels";

const mocks = vi.hoisted(() => ({
  env: { googleAiApiKey: "synthetic-test-key" },
  gemini: vi.fn(),
  proxy: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("./_core/env", () => ({ ENV: mocks.env }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.proxy }));
vi.mock("./geminiClient", () => ({
  invokeGemini: mocks.gemini,
  isGeminiModel: (model: string) => model.startsWith("gemini-"),
}));

// Unlike the older text suite, all crop exports and sharp are real here.
import {
  buildNeonCropPass1Content,
  createPhysicalSideCrops,
  NEON_CROP_PASS1_INSTRUCTION,
  normalizeNeonCropLines,
  shouldUseNeonRtlCrops,
} from "./twoPassCrops";
import { shouldUseRtlVerseMarkers } from "./twoPassText";
import { processDocument } from "./transcriptionEngine";

const NEON = "gemini-4-neon";
const PRO = "gemini-3.1-pro-preview";
const A = "⟦A⟧";
const B = "⟦B⟧";
const RTL_PROMPT = "Transcribe synthetic Arabic poetry with paired hemistichs, prose, headings and marginalia faithfully.";
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Every pixel is coordinate-specific, so swapped sides, dropped boundary columns,
// duplicated columns, vertical splits and changed row order are observable.
async function pixelFixture(width = 5, height = 3): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      pixels[index] = 20 + x * 25;
      pixels[index + 1] = 30 + y * 35;
      pixels[index + 2] = 10 + x * 7 + y * 11;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

async function decode(image: Buffer) {
  return sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

async function expectExactSplit(
  source: Buffer,
  crops: Awaited<ReturnType<typeof createPhysicalSideCrops>>,
) {
  const oriented = await sharp(source).rotate().png().toBuffer();
  const original = await decode(oriented);
  const leftPng = Buffer.from(crops.leftBase64, "base64");
  const rightPng = Buffer.from(crops.rightBase64, "base64");
  expect(leftPng.subarray(0, 8)).toEqual(PNG_SIGNATURE);
  expect(rightPng.subarray(0, 8)).toEqual(PNG_SIGNATURE);
  const left = await decode(leftPng);
  const right = await decode(rightPng);
  expect(crops.width).toBe(original.info.width);
  expect(crops.height).toBe(original.info.height);
  expect(crops.splitX).toBe(Math.floor(original.info.width / 2));
  expect(left.info).toMatchObject({ width: crops.splitX, height: crops.height, channels: 3 });
  expect(right.info).toMatchObject({ width: crops.width - crops.splitX, height: crops.height, channels: 3 });
  expect(left.info.width + right.info.width).toBe(crops.width);
  const leftStride = left.info.width * 3;
  const rightStride = right.info.width * 3;
  const sourceStride = crops.width * 3;
  const rows: Buffer[] = [];
  for (let y = 0; y < crops.height; y += 1) {
    const leftRow = left.data.subarray(y * leftStride, (y + 1) * leftStride);
    const rightRow = right.data.subarray(y * rightStride, (y + 1) * rightStride);
    expect(leftRow).toEqual(original.data.subarray(y * sourceStride, y * sourceStride + leftStride));
    expect(rightRow).toEqual(original.data.subarray(y * sourceStride + leftStride, (y + 1) * sourceStride));
    rows.push(leftRow, rightRow);
  }
  expect(Buffer.concat(rows)).toEqual(original.data);
  expect((await sharp(leftPng).metadata()).orientation).toBeUndefined();
  expect((await sharp(rightPng).metadata()).orientation).toBeUndefined();
}

function images(parts: Array<TextContent | ImageContent>): ImageContent[] {
  return parts.filter((part): part is ImageContent => part.type === "image_url");
}

function textOf(params: InvokeParams): string {
  return params.messages.map(message => typeof message.content === "string"
    ? message.content
    : (Array.isArray(message.content) ? message.content : [message.content])
      .map(part => typeof part === "string" ? part : part.type === "text" ? part.text : "").join("\n")
  ).join("\n");
}

function userParts(params: InvokeParams): Array<TextContent | ImageContent> {
  expect(Array.isArray(params.messages[1].content)).toBe(true);
  return params.messages[1].content as Array<TextContent | ImageContent>;
}

function request(provider: typeof mocks.gemini, index: number): InvokeParams {
  return provider.mock.calls[index][0] as InvokeParams;
}

function reply(content: string): InvokeResult {
  return {
    id: "synthetic-crop-response", created: 0, model: "synthetic-model",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    modelName: NEON,
    pipelineType: "two_pass",
    systemPrompt: RTL_PROMPT,
    pass2Prompt: "Translate the synthetic transcription and return the requested JSON fields.",
    glossary: { Nadir: "Synthetic preferred spelling" },
    jsonSchema: {
      Original_Transcription: { type: "string" },
      english_translation: { type: "string" },
    },
    temperature: 0.15,
    maxTokens: 4096,
    postProcessing: null,
    ...overrides,
  } as unknown as Project;
}

beforeEach(() => {
  mocks.env.googleAiApiKey = "synthetic-test-key";
  mocks.gemini.mockReset();
  mocks.proxy.mockReset();
  mocks.fetch.mockReset().mockImplementation(() => {
    throw new Error("Network calls are forbidden in twoPassCrops tests");
  });
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  expect(mocks.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("shouldUseNeonRtlCrops: exact model and saved-prompt gate", () => {
  it.each([
    RTL_PROMPT,
    "Transcribe Hebrew verse.",
    "Read right-column first.",
    "Transcribe Persian poetry and prose.",
  ])("enables exact Neon for qualifying saved prompt %j", systemPrompt => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt })).toBe(true);
    expect(shouldUseNeonRtlCrops({ modelName: NEON, systemPrompt })).toBe(true);
  });

  it.each([
    undefined, null, "", "Transcribe Arabic prose and headings.",
    "English poetry in two columns.", "Arabic poetry, but this layout is LTR.",
    "Arabic poetry; read right-column first; left-to-right layout.",
  ])("does not crop Neon for disabled saved prompt %j", systemPrompt => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt })).toBe(false);
    expect(shouldUseNeonRtlCrops({ modelName: NEON, systemPrompt })).toBe(false);
  });

  it.each([
    PRO, "gemini-2.5-flash", GEMINI_ARGON_MODEL_ID, "gemini-4-carbon",
    "gemini-4-hydrogen", "gpt-4o", "gemini-4-neon-preview", "gemini-4-neon-live",
    "GEMINI-4-NEON", " gemini-4-neon", "gemini-4-neon ",
  ])("never crops a non-exact model identifier %s", modelName => {
    expect(shouldUseNeonRtlCrops({ modelName, systemPrompt: RTL_PROMPT })).toBe(false);
  });
});

describe("createPhysicalSideCrops: actual synthetic pixels", () => {
  it.each([2, 4, 5, 7])("splits width %i exactly with no gaps, overlap, resize or side swap", async width => {
    const original = await pixelFixture(width, 3);
    const crops = await createPhysicalSideCrops(original.toString("base64"));
    await expectExactSplit(original, crops);
  });

  it.each([2, 6, 8])("auto-orients EXIF orientation %i before calculating physical sides", async orientation => {
    const original = await sharp(await pixelFixture(3, 5))
      .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
      .withMetadata({ orientation }).toBuffer();
    expect((await sharp(original).metadata()).orientation).toBe(orientation);
    const crops = await createPhysicalSideCrops(original.toString("base64"));
    await expectExactSplit(original, crops);
    if (orientation === 6 || orientation === 8) {
      expect(crops).toMatchObject({ width: 5, height: 3, splitX: 2 });
    }
  });

  it.each(["", "!!!!", "not-base64", Buffer.from("This is not an image").toString("base64"), PNG_SIGNATURE.toString("base64")])(
    "rejects invalid or undecodable input %j", async input => {
      await expect(createPhysicalSideCrops(input)).rejects.toThrow();
    },
  );

  it("rejects a one-column image instead of inventing an empty half", async () => {
    await expect(createPhysicalSideCrops((await pixelFixture(1, 3)).toString("base64"))).rejects.toThrow();
  });

  it("rejects a declared pixel bomb before allocating or decoding giant crops", async () => {
    // A valid CRC on an oversized IHDR makes the pixel guard observable without
    // allocating a huge image. This exceeds the application's 100M bound but
    // stays below sharp's default 268M bound, so removing our guard is detected.
    // The tiny original IDAT is never expanded to the declared dimensions.
    const oversized = Buffer.from(await pixelFixture(2, 2));
    oversized.writeUInt32BE(11_000, 16);
    oversized.writeUInt32BE(11_000, 20);
    let crc = 0xffffffff;
    for (const byte of oversized.subarray(12, 29)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    oversized.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 29);
    await expect(createPhysicalSideCrops(oversized.toString("base64")))
      .rejects.toThrow(/pixel|limit|large|size|dimension/i);
  });
});

describe("buildNeonCropPass1Content: full image plus labelled physical crops", () => {
  it.each(["png", "jpeg"] as const)("retains byte-identical original %s as first image with A right then B left PNGs", async format => {
    const png = await pixelFixture();
    const original = format === "png" ? png : await sharp(png).jpeg().toBuffer();
    const base64 = original.toString("base64");
    const userText = "  Synthetic previous page\r\nNow transcribe THIS page.  ";
    const parts = await buildNeonCropPass1Content(base64, `image/${format}`, userText);
    const imageParts = images(parts);
    expect(imageParts).toHaveLength(3);
    expect(parts[0]).toBe(imageParts[0]);
    expect(imageParts[0].image_url).toMatchObject({ url: `data:image/${format};base64,${base64}`, detail: "high" });
    expect(Buffer.from(imageParts[0].image_url.url.split(",")[1], "base64")).toEqual(original);
    expect(parts.filter(part => part.type === "text").some(part => part.text.includes(userText))).toBe(true);
    const rightIndex = parts.indexOf(imageParts[1]);
    const leftIndex = parts.indexOf(imageParts[2]);
    const rightLabel = parts[rightIndex - 1];
    const leftLabel = parts[leftIndex - 1];
    expect(rightLabel.type).toBe("text");
    expect(leftLabel.type).toBe("text");
    if (rightLabel.type === "text" && leftLabel.type === "text") {
      expect(rightLabel.text).toMatch(/image\s*A/i);
      expect(rightLabel.text).toMatch(/physical(?:ly)?[\s_-]*right/i);
      expect(leftLabel.text).toMatch(/image\s*B/i);
      expect(leftLabel.text).toMatch(/physical(?:ly)?[\s_-]*left/i);
    }
    expect(imageParts[1].image_url.url).toMatch(/^data:image\/png;base64,/);
    expect(imageParts[2].image_url.url).toMatch(/^data:image\/png;base64,/);
    const crops = await createPhysicalSideCrops(base64);
    expect(imageParts[1].image_url.url).toBe(`data:image/png;base64,${crops.rightBase64}`);
    expect(imageParts[2].image_url.url).toBe(`data:image/png;base64,${crops.leftBase64}`);
    await expectExactSplit(original, crops);
  });

  it("keeps EXIF-bearing original bytes, while crop positions use oriented coordinates", async () => {
    const original = await sharp(await pixelFixture(3, 5)).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const base64 = original.toString("base64");
    const imageParts = images(await buildNeonCropPass1Content(base64, "image/jpeg", "Synthetic text"));
    expect(imageParts).toHaveLength(3);
    expect(imageParts[0].image_url.url).toBe(`data:image/jpeg;base64,${base64}`);
    const crops = await createPhysicalSideCrops(base64);
    expect(imageParts[1].image_url.url).toBe(`data:image/png;base64,${crops.rightBase64}`);
    expect(imageParts[2].image_url.url).toBe(`data:image/png;base64,${crops.leftBase64}`);
    await expectExactSplit(original, crops);
  });

  it("propagates an invalid image instead of returning a fullpage fallback", async () => {
    await expect(buildNeonCropPass1Content("invalid-image", "image/png", "Synthetic text")).rejects.toThrow();
  });

  it("instructs A=imageA physical right and B=imageB physical left only for paired RTL verse", () => {
    expect(NEON_CROP_PASS1_INSTRUCTION).toContain(A);
    expect(NEON_CROP_PASS1_INSTRUCTION).toContain(B);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/image\s*A[\s\S]*right/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/image\s*B[\s\S]*left/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/paired|hemistich|two.column/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/RTL|right.to.left/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/full[\s_-]*(?:page|image)|original.*image/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/prose/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/headings/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/marginalia/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/unmarked|ordinary|no markers/i);
    expect(NEON_CROP_PASS1_INSTRUCTION).toMatch(/do not use ⟦R⟧ or ⟦L⟧/i);
  });
});

describe("normalizeNeonCropLines: deterministic A/B protocol", () => {
  it.each([
    [`${A} right ${B} left`, "right   left"],
    [`${B} left ${A} right`, "right   left"],
    [`${B} يسار ${A} يمين`, "يمين   يسار"],
    [` \t${B} left  inner \t${A} right\tinner  `, "right\tinner   left  inner"],
    [`${B} left [illegible] ${A} right`, "right   left [illegible]"],
  ])("maps physical crop identities and strips all markers from %j", (text, expected) => {
    expect(normalizeNeonCropLines(text)).toBe(expected);
    expect(normalizeNeonCropLines(text)).not.toMatch(/⟦[ABRL]⟧/);
  });

  it("preserves top-to-bottom order, mixed delimiters, blanks and every unmarked line byte-exact", () => {
    const raw = `  Heading  \r\n\r\n${B} left one ${A} right one\nArabic prose: كلام عادي  \r${A} right two ${B} left two\r\n  Marginalia  \r\n`;
    expect(normalizeNeonCropLines(raw)).toBe("  Heading  \r\n\r\nright one   left one\nArabic prose: كلام عادي  \rright two   left two\r\n  Marginalia  \r\n");
  });

  it.each([
    "", "  Prose with  spaces  ", "\r\nHeading\n\n  Marginalia  \r",
    String.raw`  C:\notes\new\text \n \t \u0627 "quoted"  `,
    "Arabic prose: كلام عادي\r\nEnglish A and B, R and L are ordinary letters.",
  ])("leaves unmarked text byte-identical %j", text => {
    expect(normalizeNeonCropLines(text)).toBe(text);
    expect(Buffer.from(normalizeNeonCropLines(text))).toEqual(Buffer.from(text));
  });

  it.each([
    "⟦R⟧ right ⟦L⟧ left", "⟦L⟧ left ⟦R⟧ right", "Heading\n⟦R⟧ right only",
    "Ordinary prose with ⟦L⟧ old marker", `${A} right ${B} left\n⟦R⟧ old`,
    `${A} right ⟦L⟧ left`, `⟦R⟧ right ${B} left`,
  ])("rejects any old R/L marker, never guesses protocol identity: %j", text => {
    expect(() => normalizeNeonCropLines(text)).toThrow(/marker|protocol|unexpected|ambiguous/i);
  });

  it.each([
    `${A} right only`, `${B} left only`, `${A} first ${A} duplicate`,
    `${B} first ${B} duplicate`, `${A} right ${B} left ${A} duplicate`,
    `${A}   ${B} left`, `${B} left ${A} \t`, `prefix ${A} right ${B} left`,
    `${A} right\n${B} left`,
  ])("fails closed on malformed A/B paired lines %j", text => {
    expect(() => normalizeNeonCropLines(text)).toThrow(/malformed|marker|physical|half|protocol/i);
  });
});

const disabledCases: Array<{ label: string; overrides: Partial<Project> }> = [
  { label: "Pro RTL two_pass", overrides: { modelName: PRO } },
  { label: "legacy Gemini RTL two_pass", overrides: { modelName: "gemini-2.5-flash" } },
  { label: "GPT RTL two_pass", overrides: { modelName: "gpt-4o" } },
  { label: "Argon RTL two_pass", overrides: { modelName: GEMINI_ARGON_MODEL_ID } },
  { label: "Carbon RTL two_pass", overrides: { modelName: "gemini-4-carbon" } },
  { label: "Hydrogen RTL two_pass", overrides: { modelName: "gemini-4-hydrogen" } },
  { label: "Neon RTL single_pass", overrides: { pipelineType: "single_pass" } },
  { label: "Neon LTR two_pass", overrides: { systemPrompt: "Transcribe Arabic poetry. This layout is LTR." } },
  { label: "Neon prose-only two_pass", overrides: { systemPrompt: "Transcribe Arabic prose and headings." } },
];

describe("processDocument: Neon crop mode with real pixels and mocked provider clients", () => {
  it("sends original plus labelled A/B crops and cleans wrapped A/B before pass2 and saved transcription", async () => {
    const original = await pixelFixture();
    const base64 = original.toString("base64");
    const config = project();
    const snapshot = JSON.stringify(config);
    const raw = `  Heading  \r\n${B} left one ${A} right one\r\nProse with  spaces  \r\n${A} right two ${B} left two\r\n  Marginalia  `;
    const cleaned = "  Heading  \r\nright one   left one\r\nProse with  spaces  \r\nright two   left two\r\n  Marginalia  ";
    mocks.gemini.mockResolvedValueOnce(reply(`\`\`\`json\n${JSON.stringify({ transcription: raw })}\n\`\`\``))
      .mockResolvedValueOnce(reply('{"Original_Transcription":"Provider must not overwrite","english_translation":"Synthetic"}'));
    const result = await processDocument(config, base64, "image/png", "synthetic.png", {
      pageContext: "Synthetic previous page",
      sharedMetadata: { collection: "Synthetic collection" },
      perPageFields: ["Original_Transcription", "english_translation"],
    });
    expect(result.error).toBeUndefined();
    expect(mocks.gemini).toHaveBeenCalledTimes(2);
    expect(mocks.proxy).not.toHaveBeenCalled();
    const first = request(mocks.gemini, 0);
    const second = request(mocks.gemini, 1);
    const parts = userParts(first);
    const imageParts = images(parts);
    expect(imageParts).toHaveLength(3);
    expect(parts[0]).toBe(imageParts[0]);
    expect(imageParts[0].image_url.url).toBe(`data:image/png;base64,${base64}`);
    const crops = await createPhysicalSideCrops(base64);
    expect(imageParts[1].image_url.url).toBe(`data:image/png;base64,${crops.rightBase64}`);
    expect(imageParts[2].image_url.url).toBe(`data:image/png;base64,${crops.leftBase64}`);
    const aLabel = parts[parts.indexOf(imageParts[1]) - 1];
    const bLabel = parts[parts.indexOf(imageParts[2]) - 1];
    expect(aLabel.type).toBe("text");
    expect(bLabel.type).toBe("text");
    if (aLabel.type === "text" && bLabel.type === "text") {
      expect(aLabel.text).toMatch(/image\s*A[\s\S]*physical(?:ly)?\s+right/i);
      expect(bLabel.text).toMatch(/image\s*B[\s\S]*physical(?:ly)?\s+left/i);
    }
    expect(first.model).toBe(NEON);
    expect(first).not.toHaveProperty("response_format");
    expect(first).not.toHaveProperty("responseFormat");
    expect(first.messages[0].content).toContain(config.systemPrompt);
    expect(first.messages[0].content).toContain("Nadir: Synthetic preferred spelling");
    expect(first.messages[0].content).toContain(NEON_CROP_PASS1_INSTRUCTION);
    expect(textOf(first)).toMatch(/do not use ⟦R⟧ or ⟦L⟧/i);
    expect(textOf(first)).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(textOf(first)).toContain("Synthetic previous page");
    expect(second.model).toBe(NEON);
    expect(second.messages[0].content).toBe(config.pass2Prompt);
    expect(second.messages[1].content).toContain(`Transcription to process:\n\n${cleaned}`);
    expect(second.messages[1].content).toContain("Synthetic collection");
    expect(textOf(second)).not.toMatch(/⟦[ABRL]⟧|```/);
    expect(second.messages.every(message => typeof message.content === "string")).toBe(true);
    expect(second.response_format).toMatchObject({ type: "json_schema" });
    expect(result.originalText).toBe(cleaned);
    expect(result.rawJson.Original_Transcription).toBe(cleaned);
    expect(result.rawJson._review_status).toBe("pending");
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it("keeps a prose-only response byte-exact even when a mixed RTL collection enables crops", async () => {
    const prose = "  Heading  \r\n\r\nArabic prose: كلام عادي  \n  Marginalia  \r\n" + String.raw`C:\notes\new \n \t`;
    mocks.gemini.mockResolvedValueOnce(reply(prose)).mockResolvedValueOnce(reply('{"english_translation":"Synthetic"}'));
    const result = await processDocument(project(), (await pixelFixture()).toString("base64"), "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(images(userParts(request(mocks.gemini, 0)))).toHaveLength(3);
    expect(request(mocks.gemini, 1).messages[1].content).toBe(`Transcription to process:\n\n${prose}`);
    expect(result.originalText).toBe(prose);
    expect(result.rawJson.Original_Transcription).toBe(prose);
    expect(Buffer.from(result.originalText!)).toEqual(Buffer.from(prose));
  });

  it.each(disabledCases)("keeps one full image and no crop protocol for $label", async ({ overrides }) => {
    const config = project(overrides);
    const provider = config.modelName.startsWith("gemini-") ? mocks.gemini : mocks.proxy;
    const base64 = (await pixelFixture()).toString("base64");
    if (config.pipelineType === "single_pass") {
      provider.mockResolvedValueOnce(reply('{"Original_Transcription":"Synthetic single pass","english_translation":"Synthetic"}'));
    } else {
      provider.mockResolvedValueOnce(reply("Synthetic unmarked prose"))
        .mockResolvedValueOnce(reply('{"english_translation":"Synthetic"}'));
    }
    const result = await processDocument(config, base64, "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(provider).toHaveBeenCalledTimes(config.pipelineType === "single_pass" ? 1 : 2);
    const first = request(provider, 0);
    expect(images(userParts(first))).toHaveLength(1);
    expect(images(userParts(first))[0].image_url.url).toBe(`data:image/png;base64,${base64}`);
    expect(textOf(first)).not.toContain(A);
    expect(textOf(first)).not.toContain(B);
    expect(textOf(first)).not.toContain(NEON_CROP_PASS1_INSTRUCTION);
    expect(config.modelName.startsWith("gemini-") ? mocks.proxy : mocks.gemini).not.toHaveBeenCalled();
  });

  it.each(disabledCases)("does not decode/crop even invalid synthetic base64 for $label", async ({ overrides }) => {
    const config = project(overrides);
    const provider = config.modelName.startsWith("gemini-") ? mocks.gemini : mocks.proxy;
    provider.mockResolvedValueOnce(reply(config.pipelineType === "single_pass"
      ? '{"Original_Transcription":"Synthetic"}' : "Synthetic unmarked prose"))
      .mockResolvedValueOnce(reply('{"english_translation":"Synthetic"}'));
    const result = await processDocument(config, "not-an-image", "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(images(userParts(request(provider, 0)))).toHaveLength(1);
  });

  it.each(["⟦R⟧ right ⟦L⟧ left", `${A} right ${B} left\n⟦R⟧ old marker`])(
    "rejects the old R/L response %j before pass2 or saving", async raw => {
      mocks.gemini.mockResolvedValueOnce(reply(JSON.stringify({ text: raw })));
      const result = await processDocument(project(), (await pixelFixture()).toString("base64"), "image/png", "synthetic.png");
      expect(result.error).toMatch(/marker|protocol|unexpected|ambiguous/i);
      expect(result.rawJson._review_status).toBe("error");
      expect(result.originalText).toBeUndefined();
      expect(result.rawJson).not.toHaveProperty("Original_Transcription");
      expect(mocks.gemini).toHaveBeenCalledTimes(1);
      expect(mocks.proxy).not.toHaveBeenCalled();
    },
  );

  it("rejects a partial A/B response before pass2 or saving", async () => {
    mocks.gemini.mockResolvedValueOnce(reply(`${A} right only`));
    const result = await processDocument(project(), (await pixelFixture()).toString("base64"), "image/png", "synthetic.png");
    expect(result.error).toMatch(/malformed|marker|physical|half|protocol/i);
    expect(result.rawJson._review_status).toBe("error");
    expect(result.rawJson).not.toHaveProperty("Original_Transcription");
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
    expect(mocks.proxy).not.toHaveBeenCalled();
  });

  it.each(["", "not-an-image"])("crop failure for %j stops before either paid provider without fallback", async input => {
    const config = project();
    const snapshot = JSON.stringify(config);
    const result = await processDocument(config, input, "image/png", "synthetic.png");
    expect(result.error).toBeTruthy();
    expect(result.rawJson._review_status).toBe("error");
    expect(result.originalText).toBeUndefined();
    expect(result.rawJson).not.toHaveProperty("Original_Transcription");
    expect(mocks.gemini).not.toHaveBeenCalled();
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it("an unsplittable real image stops before paid pass1 without fallback", async () => {
    const result = await processDocument(project(), (await pixelFixture(1, 3)).toString("base64"), "image/png", "synthetic.png");
    expect(result.error).toBeTruthy();
    expect(result.rawJson._review_status).toBe("error");
    expect(mocks.gemini).not.toHaveBeenCalled();
    expect(mocks.proxy).not.toHaveBeenCalled();
  });
});
