import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Project } from "../drizzle/schema";
import { NEW_GEMINI_MODELS, getGemini4Policy, isNewGeminiModel, needsTextOnlyFirstPass } from "../shared/geminiModels";

const mocks = vi.hoisted(() => ({ env: { googleAiApiKey: "synthetic-key" }, proxy: vi.fn() }));
vi.mock("./_core/env", () => ({ ENV: mocks.env }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.proxy }));
import { invokeGemini, GEMINI_MODELS } from "./geminiClient";
import { processDocument } from "./transcriptionEngine";

const ids = NEW_GEMINI_MODELS.map(model => model.id);
const fetchMock = vi.fn();
function reply(content: unknown = '{"transcription":"Synthetic text"}', finish = "stop") {
  return new Response(JSON.stringify({ id: "synthetic", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finish }] }), { status: 200 });
}
function payload(index = 0) { return JSON.parse(fetchMock.mock.calls[index][1].body); }
function project(modelName: string, pipelineType = "single_pass"): Project {
  return { modelName, pipelineType, systemPrompt: "Keep this collection's names verbatim.", pass2Prompt: "Use the saved translation prompt and fields. Output JSON.", glossary: { Nadir: "Preferred family spelling" }, jsonSchema: { transcription: { type: "string" }, amount: { type: "number" } }, temperature: 0.15, maxTokens: 4096, postProcessing: null } as unknown as Project;
}
beforeEach(() => {
  mocks.env.googleAiApiKey = "synthetic-key";
  mocks.proxy.mockReset();
  fetchMock.mockReset().mockImplementation(async () => reply());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Verified Gemini model registry", () => {
  it("adds exactly the seven returned generateContent IDs with synchronized frontend/backend definitions", () => {
    expect(ids).toEqual(["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]);
    const evidence = JSON.parse(readFileSync(new URL("../docs/gemini-model-list-2026-12-14.json", import.meta.url), "utf8"));
    for (const id of ids) {
      expect(evidence.requested.find((row: { id: string }) => row.id === id)).toMatchObject({ returned: true, generateContent: true });
      expect(GEMINI_MODELS.has(id)).toBe(true);
    }
    const settings = readFileSync(new URL("../client/src/pages/project/ProjectSettings.tsx", import.meta.url), "utf8");
    expect(settings).toContain("NEW_GEMINI_MODELS.map(model => (");
    expect(settings).toContain('<SelectItem key={model.id} value={model.id}>{model.label}</SelectItem>');
    expect(new Set(NEW_GEMINI_MODELS.map(model => model.label)).size).toBe(7);
  });
  it("retains other dropdown entries and legacy routing while using the authorized application create default", () => {
    const settings = readFileSync(new URL("../client/src/pages/project/ProjectSettings.tsx", import.meta.url), "utf8");
    for (const id of ["gemini-3.1-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-pro", "gpt-4o", "gpt-4o-mini"]) expect(settings).toContain(`value="${id}"`);
    expect(settings).not.toContain('<SelectItem value={GEMINI_ARGON_MODEL_ID}');
    expect(settings).toContain('<SelectValue>{isArgon ? GEMINI_ARGON_LABEL : undefined}</SelectValue>');
    expect(settings).toContain("useState(project.modelName ?? DEFAULT_DOCUMENT_MODEL)");
    expect(settings).toContain("disabled={isGemini4}");
    for (const id of ["gemini-4-argon", "gemini-3.1-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-pro"]) expect(GEMINI_MODELS.has(id)).toBe(true);
    const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
    const onboarding = readFileSync(new URL("./onboardingAgent.ts", import.meta.url), "utf8");
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(schema).toContain('.default("gemini-2.5-flash")');
    expect(onboarding).toContain('config.modelName = "gemini-3.1-pro-preview"');
    const create = routers.slice(routers.indexOf("  create: protectedProcedure"), routers.indexOf("  update: protectedProcedure"));
    expect(create).toContain("modelName: DEFAULT_DOCUMENT_MODEL");
    for (const id of ids) { expect(schema).not.toContain(id); expect(onboarding).not.toContain(id); }
  });
  it("does not accidentally apply Gemini 4 policies to Live, TTS or unverified models", () => {
    for (const id of ["gemini-4-live", "gemini-4-live-translate", "gemini-4-unknown", "gemini-3.8-flash-tts", "gemini-embedding-001"]) {
      expect(isNewGeminiModel(id)).toBe(false);
      expect(getGemini4Policy(id)).toBeUndefined();
      expect(needsTextOnlyFirstPass(id)).toBe(false);
    }
  });
});

describe.each(ids)("%s opt-in pipeline", model => {
  it("routes single-pass directly with exact image, stored instructions, glossary and schema, without mutating settings", async () => {
    const config = project(model);
    const snapshot = JSON.stringify(config);
    const result = await processDocument(config, "c3ludGhldGlj", "image/png", "synthetic.png", { pageContext: "Previous page", sharedMetadata: { date: "1932" }, perPageFields: ["transcription"] });
    expect(result.error).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(payload().model).toBe(model);
    expect(payload().messages[0].content).toContain(config.systemPrompt);
    expect(payload().messages[0].content).toContain("Nadir: Preferred family spelling");
    expect(payload().messages[1].content[0].image_url.url).toBe("data:image/png;base64,c3ludGhldGlj");
    expect(payload().messages[1].content[1].text).toContain("Previous page");
    expect(payload().messages[1].content[1].text).toContain("1932");
    expect(payload().response_format.json_schema.schema.properties).toHaveProperty("amount");
    expect(result.modelUsed).toBe(model);
    expect(result.rawJson._model).toBe(model);
    expect(JSON.stringify(config)).toBe(snapshot);
  });
  it("routes both two-pass requests to the selected model and keeps pass1 text-only and pass2 structured", async () => {
    const config = project(model, "two_pass");
    const snapshot = JSON.stringify(config);
    fetchMock.mockResolvedValueOnce(reply("Original text")).mockResolvedValueOnce(reply());
    const result = await processDocument(config, "image", "image/png", "synthetic.png", { sharedMetadata: { date: "1932" }, perPageFields: ["transcription"] });
    expect(result.error).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(payload(0).model).toBe(model);
    expect(payload(1).model).toBe(model);
    expect(payload(0).messages[0].content).toContain(config.systemPrompt);
    expect(payload(0).messages[0].content).toContain("Nadir: Preferred family spelling");
    expect(payload(0).messages[0].content).not.toContain("Output ONLY valid JSON. No markdown fences, no prose.");
    expect(payload(0)).not.toHaveProperty("response_format");
    expect(payload(1).messages[0].content).toBe(config.pass2Prompt);
    expect(payload(1).messages[1].content).toContain("Original text");
    expect(payload(1).messages[1].content).toContain("1932");
    expect(payload(1).response_format.type).toBe("json_schema");
    expect(result.originalText).toBe("Original text");
    expect(JSON.stringify(config)).toBe(snapshot);
  });
  it("fails closed on a missing Google key instead of substituting the proxy default", async () => {
    mocks.env.googleAiApiKey = "";
    const result = await processDocument(project(model), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("GOOGLE_AI_API_KEY is not configured");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.proxy).not.toHaveBeenCalled();
  });
  it("rejects truncation before JSON repair", async () => {
    fetchMock.mockResolvedValueOnce(reply('{"transcription":"unfinished', "length"));
    const result = await processDocument(project(model), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("truncated");
    expect(result.rawJson._review_status).toBe("error");
  });
  it.each(["", "   ", null])("rejects unusable output %j", async content => {
    fetchMock.mockResolvedValueOnce(reply(content));
    await expect(invokeGemini({ model, messages: [] })).rejects.toThrow("no usable transcription");
  });
  it("does not advance to pass2 when the image-reading pass is empty", async () => {
    fetchMock.mockResolvedValueOnce(reply(""));
    const result = await processDocument(project(model, "two_pass"), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("no usable transcription");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("surfaces access errors without fallback or an automatic inference retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));
    const result = await processDocument(project(model), "image", "image/png", "synthetic.png");
    expect(result.error).toContain("403");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.proxy).not.toHaveBeenCalled();
  });
  it("uses documented Gemini4 reasoning and REST budgets, leaving other models on their previous request contract", async () => {
    await invokeGemini({ model, messages: [], maxTokens: 1024 });
    const policy = getGemini4Policy(model);
    expect(payload().max_tokens).toBe(policy?.outputBudget ?? 1024);
    if (policy) expect(payload().reasoning_effort).toBe("medium");
    else expect(payload()).not.toHaveProperty("reasoning_effort");
    expect(payload()).not.toHaveProperty("temperature");
    expect(payload()).not.toHaveProperty("top_p");
    expect(payload()).not.toHaveProperty("top_k");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe("GPT routing audit regression (unchanged behavior)", () => {
  it.each(["gpt-4o", "gpt-4o-mini"])("documents that %s reaches the proxy without the chosen model", async model => {
    mocks.proxy.mockResolvedValue({ choices: [{ message: { content: '{"transcription":"Proxy result"}' } }] });
    const result = await processDocument(project(model), "image", "image/png", "synthetic.png");
    expect(result.error).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.proxy).toHaveBeenCalledTimes(1);
    expect(mocks.proxy.mock.calls[0][0]).not.toHaveProperty("model");
    // Existing provenance records the requested ID even though the proxy default ran.
    expect(result.modelUsed).toBe(model);
    const helper = readFileSync(new URL("./_core/llm.ts", import.meta.url), "utf8");
    expect(helper).toContain('model: model ?? "gemini-2.5-flash"');
  });
});
