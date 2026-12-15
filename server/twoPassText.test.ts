import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../drizzle/schema";
import type { InvokeParams, InvokeResult } from "./_core/llm";
import { NEW_GEMINI_MODELS } from "../shared/geminiModels";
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
// This older suite intentionally uses non-image base64. Exercise the real gate
// and normalizer, but leave actual pixels/crop construction to twoPassCrops.test.
vi.mock("./twoPassCrops", async importOriginal => {
  const actual = await importOriginal<typeof import("./twoPassCrops")>();
  return {
    ...actual,
    buildNeonCropPass1Content: vi.fn(async (imageBase64: string, mimeType: string, userText: string) => [
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: "high" } },
      { type: "text", text: userText },
    ]),
  };
});

import {
  normalizePass1Text,
  shouldUseRtlVerseMarkers,
  reassembleRtlVerseLines,
  RTL_VERSE_PASS1_INSTRUCTION,
} from "./twoPassText";
import { NEON_CROP_PASS1_INSTRUCTION } from "./twoPassCrops";
import { processDocument } from "./transcriptionEngine";

const R = "⟦R⟧";
const L = "⟦L⟧";
const legacyGeminiModels = [
  "gemini-3.1-pro-preview",
  "gemini-3-flash-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-pro",
];
const models = [
  ...legacyGeminiModels,
  GEMINI_ARGON_MODEL_ID,
  ...NEW_GEMINI_MODELS.map(model => model.id),
  "gpt-4o",
  "gpt-4o-mini",
];

function reply(content: string): InvokeResult {
  return {
    id: "synthetic-response",
    created: 0,
    model: "synthetic-model",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
  };
}

function project(modelName = "gemini-3.1-pro-preview", overrides: Partial<Project> = {}): Project {
  // Synthetic fixtures only: no archive records, persisted settings, or services.
  return {
    modelName,
    pipelineType: "two_pass",
    systemPrompt: "Transcribe this synthetic Arabic manuscript faithfully. It mixes prose and poetry; preserve headings and marginalia. Keep names verbatim.",
    pass2Prompt: "Use the saved synthetic translation instructions and return the requested JSON fields.",
    glossary: { Nadir: "Synthetic preferred spelling", قلم: "Synthetic pen term" },
    jsonSchema: {
      Original_Transcription: { type: "string" },
      english_translation: { type: "string" },
      amount: { type: "number" },
    },
    temperature: 0.15,
    maxTokens: 4096,
    postProcessing: null,
    ...overrides,
  } as unknown as Project;
}

function activeMock(modelName: string) {
  return modelName.startsWith("gemini-") ? mocks.gemini : mocks.proxy;
}

function request(mock: typeof mocks.gemini, index: number): InvokeParams {
  return mock.mock.calls[index][0] as InvokeParams;
}

function messageText(params: InvokeParams): string {
  return params.messages.map(message => typeof message.content === "string"
    ? message.content
    : message.content.map(part => typeof part === "string" ? part : part.type === "text" ? part.text : "").join("\n")
  ).join("\n");
}

beforeEach(() => {
  mocks.env.googleAiApiKey = "synthetic-test-key";
  mocks.gemini.mockReset();
  mocks.proxy.mockReset();
  mocks.fetch.mockReset().mockImplementation(() => {
    throw new Error("Network calls are forbidden in twoPassText tests");
  });
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  expect(mocks.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("normalizePass1Text: whole-response wrappers only", () => {
  it.each(["text", "transcription", "Original_Transcription"])("unwraps a bare JSON object with %s", key => {
    const text = "First synthetic line\nSecond synthetic line";
    expect(normalizePass1Text(JSON.stringify({ [key]: text }))).toBe(text);
  });

  it.each(["text", "transcription", "Original_Transcription"])("unwraps a fenced JSON object with %s", key => {
    const text = "Synthetic first line\nSynthetic second line";
    expect(normalizePass1Text(`\`\`\`json\n${JSON.stringify({ [key]: text })}\n\`\`\``)).toBe(text);
  });

  it("unwraps a whole JSON string and decodes escaped newlines with JSON semantics", () => {
    expect(normalizePass1Text('"Line one\\nLine two\\r\\nLine three"')).toBe("Line one\nLine two\r\nLine three");
  });

  it("unwraps a fenced JSON string", () => {
    expect(normalizePass1Text(`\`\`\`json\n${JSON.stringify("  first\nsecond  ")}\n\`\`\``)).toBe("  first\nsecond  ");
  });

  it("decodes JSON escapes without a blanket backslash replacement", () => {
    const text = String.raw`C:\notes\new\text "quoted" \n` + "\nActual newline";
    expect(normalizePass1Text(JSON.stringify({ transcription: text }))).toBe(text);
  });

  it("peels nested JSON string/object wrappers", () => {
    const text = "Synthetic line one\nSynthetic line two";
    const nested = JSON.stringify(JSON.stringify({ text: JSON.stringify(text) }));
    expect(normalizePass1Text(nested)).toBe(text);
  });

  it("peels a JSON string containing fenced JSON", () => {
    const text = "Synthetic transcription";
    const nested = JSON.stringify(`\`\`\`json\n${JSON.stringify({ text })}\n\`\`\``);
    expect(normalizePass1Text(nested)).toBe(text);
  });

  it("bounds nested decoding instead of traversing arbitrarily deep wrappers", () => {
    let deeplyWrapped = "Synthetic terminal text";
    for (let index = 0; index < 12; index += 1) deeplyWrapped = JSON.stringify(deeplyWrapped);
    const result = normalizePass1Text(deeplyWrapped);
    expect(typeof result).toBe("string");
    expect(result).not.toBe("Synthetic terminal text");
  });

  it.each([
    "",
    "  Ordinary prose with trailing spaces  ",
    "\n\nHeading\n\nMarginal note\n",
    "  First line\r\nSecond line  \r\n",
    String.raw`A literal \n stays literal; C:\new\text\notes; \t and \u0627 too.`,
    String.raw`The manuscript includes \\ and \"quoted\" signs.`,
    "Normal prose before {\"text\":\"not a whole wrapper\"}",
    "{\"text\":\"wrapper\"} followed by ordinary prose",
    "Heading\n```text\nInner block\n```\nMarginalia",
    "```text\nAn unfinished fence",
    "No opening fence\n```",
  ])("preserves arbitrary normal text byte-for-byte: %j", text => {
    expect(normalizePass1Text(text)).toBe(text);
  });

  it.each([
    '{"translation":"Keep this unknown object"}',
    '{"text":42,"transcription":null}',
    '{"Original_Transcription":{"nested":"not a string"}}',
    '[{"text":"Arrays are not wrappers"}]',
    "null",
    "true",
    "42",
    '  {"unknown":"retain exterior spaces too"}  ',
    '{"text":"unfinished',
    '{"text":"invalid\\q escape"}',
    '{"text":"not JSON",}',
    '{text:"unquoted key"}',
  ])("leaves unknown or malformed JSON intact: %j", raw => {
    expect(normalizePass1Text(raw)).toBe(raw);
  });

  it("strips only the fence from unknown JSON", () => {
    const raw = '{"translation":"unknown wrapper"}';
    expect(normalizePass1Text(`\`\`\`json\n${raw}\n\`\`\``)).toBe(raw);
  });

  it("strips only the fence from malformed JSON", () => {
    const raw = '{"text":"unfinished';
    expect(normalizePass1Text(`\`\`\`json\n${raw}\n\`\`\``)).toBe(raw);
  });

  it.each(["", "text", "markdown"])("strips a whole %j fence containing ordinary text without trimming it", label => {
    const text = "  Synthetic heading\nSynthetic body  ";
    expect(normalizePass1Text(`\`\`\`${label}\n${text}\n\`\`\``)).toBe(text);
  });

  it("strips a whole CRLF fence while retaining inner CRLF and whitespace", () => {
    const text = "  Heading\r\nBody  \r\n";
    expect(normalizePass1Text(`\`\`\`text\r\n${text}\r\n\`\`\``)).toBe(text);
  });
});

describe("shouldUseRtlVerseMarkers: conservative saved-prompt gate", () => {
  it.each([undefined, null, "", "Transcribe all visible text.", "Arabic prose and marginal notes.", "RTL prose correspondence.", "French poetry in two columns.", "English couplets."])("does not enable markers for %j", systemPrompt => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt })).toBe(false);
  });

  it("does not infer a protocol from glossary words", () => {
    const config = project("gpt-4o", {
      systemPrompt: "Transcribe synthetic prose.",
      glossary: { Arabic: "RTL poetry couplet hemistich right-column first" },
    });
    expect(shouldUseRtlVerseMarkers(config)).toBe(false);
  });

  it.each(["Arabic", "Hebrew", "Persian", "Urdu", "Ottoman", "RTL", "right-to-left", "Arabic-script"])("enables paired verse with %s evidence", language => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt: `Transcribe ${language} poetry and paired hemistichs.` })).toBe(true);
  });

  it.each(["verse", "couplet", "hemistich", "poetry"])("enables Arabic %s evidence", verse => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt: `Transcribe the Arabic ${verse} exactly.` })).toBe(true);
  });

  it("enables a mixed Arabic prose/verse collection without assuming every line is verse", () => {
    expect(shouldUseRtlVerseMarkers(project())).toBe(true);
  });

  it.each(["Read right-column first.", "Read right column first."])("enables an explicit physical right-column-first directive: %s", systemPrompt => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt })).toBe(true);
  });

  it.each(["LTR", "left-to-right", "left to right"])("lets explicit %s veto RTL verse and right-column-first instructions", direction => {
    expect(shouldUseRtlVerseMarkers({ systemPrompt: `Arabic poetry; read right-column first. This layout must remain ${direction}.` })).toBe(false);
  });
});

describe("reassembleRtlVerseLines: physical-side protocol", () => {
  it.each([
    [`${R} right half ${L} left half`, "right half   left half"],
    [`${L} left half ${R} right half`, "right half   left half"],
    [`${R} يمين ${L} يسار`, "يمين   يسار"],
    [`${L} يسار ${R} يمين`, "يمين   يسار"],
  ])("reorders and strips markers from %j", (raw, expected) => {
    expect(reassembleRtlVerseLines(raw, true)).toBe(expected);
  });

  it("trims each half and uses precisely three joining spaces", () => {
    expect(reassembleRtlVerseLines(` \t${L} \tleft  inner  spacing \t${R}  right\tinner \t`, true))
      .toBe("right\tinner   left  inner  spacing");
  });

  it("preserves CRLF, blank lines, headings, prose, and marginalia around paired verse", () => {
    const raw = `  Heading  \r\n\r\n${L} left one ${R} right one\r\nProse with  spaces\r\n${R} right two ${L} left two\r\n  Marginalia  \r\n`;
    const expected = "  Heading  \r\n\r\nright one   left one\r\nProse with  spaces\r\nright two   left two\r\n  Marginalia  \r\n";
    expect(reassembleRtlVerseLines(raw, true)).toBe(expected);
  });

  it("preserves mixed newline delimiters and top-to-bottom verse order", () => {
    const raw = `${R} first R ${L} first L\nHeading\r${L} second L ${R} second R\r\n`;
    expect(reassembleRtlVerseLines(raw, true)).toBe("first R   first L\nHeading\rsecond R   second L\r\n");
  });

  it("keeps an illegibility marker within the original physical half", () => {
    expect(reassembleRtlVerseLines(`${L} left [illegible] ${R} right`, true)).toBe("right   left [illegible]");
  });

  it.each([false, true])("preserves unmarked text byte-for-byte when enabled=%s", enabled => {
    const text = "  Heading  \r\n\r\nArabic prose: كلام عادي\n  Marginalia  " + String.raw`\n C:\notes`;
    expect(reassembleRtlVerseLines(text, enabled)).toBe(text);
    expect(reassembleRtlVerseLines("", enabled)).toBe("");
  });

  it.each([
    `${R} right only`,
    `${L} left only`,
    `${R} first ${R} duplicate`,
    `${L} first ${L} duplicate`,
    `${R} right ${L} left ${R} duplicate`,
    `${L} left ${R} right ${L} duplicate`,
    `${R}   ${L} left`,
    `${L}   ${R} right`,
    `${R} right ${L} \t`,
    `${L} left ${R} \t`,
    `Unmarked prefix ${R} right ${L} left`,
    `${R} right\n${L} left`,
  ])("throws rather than saving a malformed marker line: %j", raw => {
    expect(() => reassembleRtlVerseLines(raw, true)).toThrow(/malformed|marker|physical|half|protocol/i);
  });

  it.each([`${R} right ${L} left`, `${L} left ${R} right`, `${R} missing left`, `Prose\r\n${L} missing right`])("rejects unexpected marker protocol when disabled: %j", raw => {
    expect(() => reassembleRtlVerseLines(raw, false)).toThrow(/unexpected/i);
  });
});

describe.each(models)("processDocument mocked regression: %s", model => {
  it("keeps pass1 plain-text for every model family and passes only normalized, reassembled text to pass2", async () => {
    const config = project(model);
    const snapshot = JSON.stringify(config);
    const rightMarker = model === "gemini-4-neon" ? "⟦A⟧" : R;
    const leftMarker = model === "gemini-4-neon" ? "⟦B⟧" : L;
    const rawText = `  Synthetic heading  \r\n${leftMarker} left one ${rightMarker} right one\r\nOrdinary prose\r\n${rightMarker} right two ${leftMarker} left two\r\nMarginalia`;
    const cleanedText = "  Synthetic heading  \r\nright one   left one\r\nOrdinary prose\r\nright two   left two\r\nMarginalia";
    const provider = activeMock(model);
    provider.mockResolvedValueOnce(reply(`\`\`\`json\n${JSON.stringify({ transcription: rawText })}\n\`\`\``))
      .mockResolvedValueOnce(reply('{"english_translation":"Synthetic translation","amount":2}'));

    const result = await processDocument(config, "c3ludGhldGlj", "image/png", "synthetic.png", {
      pageContext: "Synthetic previous page",
      sharedMetadata: { collection: "Synthetic collection" },
      perPageFields: ["Original_Transcription", "english_translation"],
    });

    expect(result.error).toBeUndefined();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(model.startsWith("gemini-") ? mocks.proxy : mocks.gemini).not.toHaveBeenCalled();
    const first = request(provider, 0);
    const second = request(provider, 1);
    expect(first).not.toHaveProperty("response_format");
    expect(first).not.toHaveProperty("responseFormat");
    expect(first.messages[0].content).toContain(config.systemPrompt);
    expect(first.messages[0].content).toContain("Nadir: Synthetic preferred spelling");
    expect(first.messages[0].content).toContain("قلم: Synthetic pen term");
    expect(messageText(first)).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(messageText(first)).toMatch(/plain[ -]text|verbatim text|text[ -]only|text only/i);
    if (model === "gemini-4-neon") {
      expect(messageText(first)).toContain("⟦A⟧");
      expect(messageText(first)).toContain("⟦B⟧");
      expect(messageText(first)).toContain(NEON_CROP_PASS1_INSTRUCTION);
      expect(messageText(first)).not.toContain(RTL_VERSE_PASS1_INSTRUCTION);
    } else {
      expect(messageText(first)).toContain(R);
      expect(messageText(first)).toContain(L);
      expect(messageText(first)).not.toContain("⟦A⟧");
      expect(messageText(first)).not.toContain("⟦B⟧");
    }
    expect(messageText(first)).toContain("Synthetic previous page");
    expect(first.messages[1].content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "image_url", image_url: { url: "data:image/png;base64,c3ludGhldGlj", detail: "high" } }),
    ]));
    expect(second.messages[0].content).toBe(config.pass2Prompt);
    expect(second.messages[1].content).toContain(`Transcription to process:\n\n${cleanedText}`);
    expect(second.messages[1].content).toContain("Synthetic collection");
    expect(second.messages[1].content).not.toContain(R);
    expect(second.messages[1].content).not.toContain(L);
    expect(second.messages[1].content).not.toContain("⟦A⟧");
    expect(second.messages[1].content).not.toContain("⟦B⟧");
    expect(second.messages[1].content).not.toContain("```json");
    expect(second.response_format).toMatchObject({ type: "json_schema", json_schema: { schema: { properties: { amount: { type: "number" } } } } });
    expect(result.originalText).toBe(cleanedText);
    expect(result.rawJson.Original_Transcription).toBe(cleanedText);
    expect(result.rawJson._review_status).toBe("pending");
    expect(result.modelUsed).toBe(model);
    if (model.startsWith("gemini-")) {
      expect(first.model).toBe(model);
      expect(second.model).toBe(model);
    }
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it("keeps single_pass structured and does not append the marker protocol even for an RTL verse prompt", async () => {
    const config = project(model, { pipelineType: "single_pass" });
    const snapshot = JSON.stringify(config);
    const provider = activeMock(model);
    provider.mockResolvedValueOnce(reply('{"Original_Transcription":"Synthetic single-pass text","english_translation":"Synthetic translation","amount":2}'));

    const result = await processDocument(config, "c3ludGhldGlj", "image/png", "synthetic.png");

    expect(result.error).toBeUndefined();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(model.startsWith("gemini-") ? mocks.proxy : mocks.gemini).not.toHaveBeenCalled();
    const single = request(provider, 0);
    expect(single.response_format).toMatchObject({ type: "json_schema" });
    expect(messageText(single)).toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(messageText(single)).not.toContain(R);
    expect(messageText(single)).not.toContain(L);
    expect(messageText(single)).not.toContain("⟦A⟧");
    expect(messageText(single)).not.toContain("⟦B⟧");
    expect(messageText(single)).not.toMatch(/PHYSICAL-SIDE PROTOCOL/i);
    expect(single.messages[0].content).toContain(config.systemPrompt);
    expect(single.messages[0].content).toContain("Nadir: Synthetic preferred spelling");
    expect(result.originalText).toBeUndefined();
    expect(result.rawJson.Original_Transcription).toBe("Synthetic single-pass text");
    expect(JSON.stringify(config)).toBe(snapshot);
  });
});

describe("processDocument: non-verse text and fail-closed protocol", () => {
  it.each([
    ["fenced JSON", '```json\n{"text":"First\\nSecond"}\n```', "First\nSecond"],
    ["bare JSON", '{"transcription":"First\\nSecond"}', "First\nSecond"],
    ["JSON string", '"First\\nSecond"', "First\nSecond"],
    ["Original_Transcription JSON", '{"Original_Transcription":"First\\nSecond"}', "First\nSecond"],
    ["fence-only text", "```text\n  Heading\nProse  \n```", "  Heading\nProse  "],
    ["literal backslashes", String.raw`  Prose \n C:\new\text  `, String.raw`  Prose \n C:\new\text  `],
    ["unknown JSON", '{"translation":"not a transcription wrapper"}', '{"translation":"not a transcription wrapper"}'],
    ["malformed JSON", '{"text":"unfinished', '{"text":"unfinished'],
  ])("sends %s through pass2 without unsafe decoding or marker injection", async (_label, raw, expected) => {
    const config = project("gemini-2.5-flash", { systemPrompt: "Transcribe synthetic Arabic prose and headings." });
    mocks.gemini.mockResolvedValueOnce(reply(raw)).mockResolvedValueOnce(reply('{"english_translation":"Synthetic"}'));
    const result = await processDocument(config, "synthetic", "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(result.originalText).toBe(expected);
    expect(result.rawJson.Original_Transcription).toBe(expected);
    expect(request(mocks.gemini, 1).messages[1].content).toBe(`Transcription to process:\n\n${expected}`);
    expect(messageText(request(mocks.gemini, 0))).not.toContain(R);
    expect(messageText(request(mocks.gemini, 0))).not.toContain(L);
  });

  it("does not advance to pass2 when one physical half marker is missing", async () => {
    const config = project();
    const snapshot = JSON.stringify(config);
    mocks.gemini.mockResolvedValueOnce(reply(JSON.stringify({ text: `${R} only the right half` })));
    const result = await processDocument(config, "synthetic", "image/png", "synthetic.png");
    expect(result.error).toMatch(/malformed|marker|physical|half|protocol/i);
    expect(result.rawJson._review_status).toBe("error");
    expect(result.originalText).toBeUndefined();
    expect(result.rawJson).not.toHaveProperty("Original_Transcription");
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it.each([
    `${R} right ${R} duplicate`,
    `${R} right ${L}   `,
    `prefix ${L} left ${R} right`,
  ])("does not call pass2 for invalid protocol %j", raw => {
    mocks.gemini.mockResolvedValueOnce(reply(raw));
    return processDocument(project(), "synthetic", "image/png", "synthetic.png").then(result => {
      expect(result.error).toBeTruthy();
      expect(result.rawJson._review_status).toBe("error");
      expect(mocks.gemini).toHaveBeenCalledTimes(1);
    });
  });

  it.each(["Arabic prose and headings.", "Arabic poetry, but this layout is LTR."])("rejects unexpected markers for the disabled prompt %j before pass2", async systemPrompt => {
    mocks.gemini.mockResolvedValueOnce(reply(`${R} right ${L} left`));
    const result = await processDocument(project("gemini-2.5-flash", { systemPrompt }), "synthetic", "image/png", "synthetic.png");
    expect(result.error).toMatch(/unexpected/i);
    expect(result.rawJson._review_status).toBe("error");
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
    expect(messageText(request(mocks.gemini, 0))).not.toContain(R);
    expect(messageText(request(mocks.gemini, 0))).not.toContain(L);
  });

  it("keeps the legacy no-Google-key proxy path text-only and normalized", async () => {
    mocks.env.googleAiApiKey = "";
    const config = project("gemini-2.5-flash", { systemPrompt: "Transcribe synthetic prose." });
    mocks.proxy.mockResolvedValueOnce(reply('{"text":"First\\nSecond"}'))
      .mockResolvedValueOnce(reply('{"english_translation":"Synthetic"}'));
    const result = await processDocument(config, "synthetic", "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(mocks.gemini).not.toHaveBeenCalled();
    expect(mocks.proxy).toHaveBeenCalledTimes(2);
    const first = request(mocks.proxy, 0);
    expect(first).not.toHaveProperty("response_format");
    expect(messageText(first)).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(messageText(first)).toMatch(/plain[ -]text|verbatim text|text[ -]only|text only/i);
    expect(result.originalText).toBe("First\nSecond");
    expect(request(mocks.proxy, 1).messages[1].content).toBe("Transcription to process:\n\nFirst\nSecond");
  });
});
