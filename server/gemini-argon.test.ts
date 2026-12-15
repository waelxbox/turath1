import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Project } from "../drizzle/schema";
import { GEMINI_ARGON_MODEL_ID, GEMINI_ARGON_LABEL, GEMINI_ARGON_OUTPUT_BUDGET } from "../shared/experimentalModels";

const mocks = vi.hoisted(() => ({ env: { googleAiApiKey: "synthetic-google-key" }, proxy: vi.fn() }));
vi.mock("./_core/env", () => ({ ENV: mocks.env }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.proxy }));
import { invokeGemini, GEMINI_MODELS, GEMINI_REQUEST_TIMEOUT_MS } from "./geminiClient";
import { processDocument } from "./transcriptionEngine";

const fetchMock = vi.fn();
function response(content = '{"transcription":"Test page"}', finish = "stop") {
  return new Response(JSON.stringify({ id: "test", model: GEMINI_ARGON_MODEL_ID, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finish }] }), { status: 200 });
}
function payload(index = 0) { return JSON.parse(fetchMock.mock.calls[index][1].body); }
function project(overrides: Partial<Project> = {}): Project {
  return { modelName: GEMINI_ARGON_MODEL_ID, pipelineType: "single_pass", systemPrompt: "Collection-specific archival instructions. Keep names verbatim.", pass2Prompt: "Translate into English and output JSON using the stored fields.", glossary: { "SpecialTerm": "Preferred archival spelling" }, jsonSchema: { transcription: { type: "string" }, amount: { type: "number" } }, postProcessing: null, temperature: 0.15, maxTokens: 4096, ...overrides } as unknown as Project;
}

beforeEach(() => {
  mocks.env.googleAiApiKey = "synthetic-google-key";
  mocks.proxy.mockReset();
  fetchMock.mockReset().mockImplementation(async () => response());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Gemini 4 Argon legacy saved-project request contract", () => {
  it("retains backend support for saved projects and leaves existing model IDs available", () => {
    expect(GEMINI_MODELS.has(GEMINI_ARGON_MODEL_ID)).toBe(true);
    expect(GEMINI_MODELS.has("gemini-3.1-pro-preview")).toBe(true);
    expect(GEMINI_MODELS.has("gemini-2.5-flash")).toBe(true);
    expect(GEMINI_REQUEST_TIMEOUT_MS).toBe(300_000);
  });

  it("uses medium reasoning, a fixed 32K budget, the unchanged endpoint, and the exact supplied schema/messages", async () => {
    const messages = [{ role: "user" as const, content: [{ type: "image_url" as const, image_url: { url: "data:image/png;base64,c3ludGhldGlj" } }] }];
    const schema = { type: "json_schema" as const, json_schema: { name: "test", schema: { type: "object", properties: { text: { type: "string" } } } } };
    await invokeGemini({ model: GEMINI_ARGON_MODEL_ID, messages, max_tokens: 512, response_format: schema });
    expect(payload()).toEqual({ model: GEMINI_ARGON_MODEL_ID, messages, max_tokens: GEMINI_ARGON_OUTPUT_BUDGET, reasoning_effort: "medium", response_format: schema });
    expect(fetchMock.mock.calls[0][0]).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(payload()).not.toHaveProperty("temperature");
    expect(payload()).not.toHaveProperty("top_p");
    expect(payload()).not.toHaveProperty("top_k");
  });

  it("keeps non-Argon payloads exactly as before, including max_tokens overrides", async () => {
    const messages = [{ role: "user" as const, content: "Read this" }];
    await invokeGemini({ model: "gemini-3.1-pro-preview", messages, max_tokens: 2048 });
    expect(payload()).toEqual({ model: "gemini-3.1-pro-preview", messages, max_tokens: 2048 });
  });

  it("preserves maxTokens/responseFormat aliases for existing models", async () => {
    await invokeGemini({ model: "gemini-2.5-flash", messages: [], maxTokens: 1024, responseFormat: { type: "json_object" } });
    expect(payload()).toEqual({ model: "gemini-2.5-flash", messages: [], max_tokens: 1024, response_format: { type: "json_object" } });
  });

  it("rejects truncated experimental output instead of allowing JSON repair to mark it successful", async () => {
    fetchMock.mockResolvedValueOnce(response('{"transcription":"half page', "length"));
    const result = await processDocument(project(), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("truncated");
    expect(result.rawJson._review_status).toBe("error");
  });

  it.each(["", "   "])("rejects empty experimental output (%j)", async (content) => {
    fetchMock.mockResolvedValueOnce(response(content));
    await expect(invokeGemini({ model: GEMINI_ARGON_MODEL_ID, messages: [] })).rejects.toThrow("no usable transcription");
  });

  it("preserves the existing non-Argon response behavior", async () => {
    fetchMock.mockResolvedValueOnce(response("", "length"));
    const result = await invokeGemini({ model: "gemini-3.1-pro-preview", messages: [] });
    expect(result.choices[0].finish_reason).toBe("length");
  });

  it("fails clearly when the Google key is missing, never silently substituting a proxy model", async () => {
    mocks.env.googleAiApiKey = "";
    const result = await processDocument(project(), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("GOOGLE_AI_API_KEY is not configured");
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces API access errors without falling back to another model", async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":{"message":"Paid access required"}}', { status: 403, statusText: "Forbidden" }));
    const result = await processDocument(project(), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("403 Forbidden");
    expect(mocks.proxy).not.toHaveBeenCalled();
  });
});

describe("Argon respects the existing collection and pipeline configuration", () => {
  it("preserves single-pass instructions, glossary, schema, page context, and model provenance without mutating config", async () => {
    const config = project();
    const snapshot = JSON.stringify(config);
    const result = await processDocument(config, "c3ludGhldGlj", "image/png", "synthetic.png", { pageContext: "Previous page context" });
    expect(result.error).toBeUndefined();
    const request = payload();
    expect(request.messages[0].content).toContain(config.systemPrompt);
    expect(request.messages[0].content).toContain("SpecialTerm: Preferred archival spelling");
    expect(request.messages[1].content[0].image_url.url).toBe("data:image/png;base64,c3ludGhldGlj");
    expect(request.messages[1].content[1].text).toContain("Previous page context");
    expect(request.response_format.json_schema.schema.properties).toHaveProperty("transcription");
    expect(request.response_format.json_schema.schema.properties.amount.type).toBe("number");
    expect(result.modelUsed).toBe(GEMINI_ARGON_MODEL_ID);
    expect(result.rawJson._model).toBe(GEMINI_ARGON_MODEL_ID);
    expect(result.rawJson._review_status).toBe("pending");
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it("routes both two-pass calls to Argon while retaining pass 1 text, pass 2 instructions, and shared metadata", async () => {
    const config = project({ pipelineType: "two_pass" });
    const snapshot = JSON.stringify(config);
    fetchMock.mockResolvedValueOnce(response("Verbatim original text")).mockResolvedValueOnce(response('{"transcription":"Verbatim original text","amount":125}'));
    const result = await processDocument(config, "image", "image/png", "synthetic.png", { sharedMetadata: { date: "1932-05-12" }, perPageFields: ["transcription"] });
    expect(result.error).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(payload(0).model).toBe(GEMINI_ARGON_MODEL_ID);
    expect(payload(1).model).toBe(GEMINI_ARGON_MODEL_ID);
    expect(payload(0)).not.toHaveProperty("response_format");
    expect(payload(0).messages[0].content).toContain(config.systemPrompt);
    expect(payload(0).messages[0].content).toContain("SpecialTerm: Preferred archival spelling");
    expect(payload(0).messages[0].content).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(payload(1).messages[0].content).toBe(config.pass2Prompt);
    expect(payload(1).messages[1].content).toContain("Verbatim original text");
    expect(payload(1).messages[1].content).toContain("1932-05-12");
    expect(payload(1).response_format.type).toBe("json_schema");
    expect(result.originalText).toBe("Verbatim original text");
    expect(JSON.stringify(config)).toBe(snapshot);
  });

  it("uses plain-text pass 1 for non-Argon models without changing their reasoning policy", async () => {
    fetchMock.mockResolvedValueOnce(response("Original text")).mockResolvedValueOnce(response());
    await processDocument(project({ modelName: "gemini-3.1-pro-preview", pipelineType: "two_pass" }), "image", "image/png", "synthetic.png");
    expect(payload(0).messages[0].content).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(payload(0).messages[0].content).toContain("verbatim plain-text transcription");
    expect(payload(0)).not.toHaveProperty("response_format");
    expect(payload(0)).not.toHaveProperty("reasoning_effort");
  });

  it("retains the schema default and displays saved Argon without offering it as an option", () => {
    const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
    const onboarding = readFileSync(new URL("./onboardingAgent.ts", import.meta.url), "utf8");
    const settings = readFileSync(new URL("../client/src/pages/project/ProjectSettings.tsx", import.meta.url), "utf8");
    expect(schema).toContain('.default("gemini-2.5-flash")');
    expect(schema).not.toContain(GEMINI_ARGON_MODEL_ID);
    expect(onboarding).not.toContain(GEMINI_ARGON_MODEL_ID);
    expect(settings).toContain("useState(project.modelName ?? DEFAULT_DOCUMENT_MODEL)");
    expect(settings).not.toContain("<SelectItem value={GEMINI_ARGON_MODEL_ID}");
    expect(settings).toContain("<SelectValue>{isArgon ? GEMINI_ARGON_LABEL : undefined}</SelectValue>");
    expect(GEMINI_ARGON_LABEL).toBe("Gemini 4 Argon — retired");
    expect(settings).toContain("disabled={isGemini4}");
  });
});
