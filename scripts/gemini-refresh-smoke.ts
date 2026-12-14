/** Opt-in billable test: one tiny synthetic image request per verified new ID.
 * No database/storage access. Never retries a model, including on failure.
 * Run: pnpm exec tsx scripts/gemini-refresh-smoke.ts --run /absolute/output
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Project } from "../drizzle/schema";
import { NEW_GEMINI_MODELS } from "../shared/geminiModels";

if (process.argv[2] !== "--run") throw new Error("Explicit --run required: this performs billable Google inference.");
const key = process.env.GOOGLE_AI_API_KEY;
if (!key) throw new Error("Missing Google key; no inference performed.");
const output = path.resolve(process.argv[3] ?? "/tmp/turath-gemini-refresh-smoke");
await mkdir(output, { recursive: true });
const evidence = JSON.parse(await readFile(new URL("../docs/gemini-model-list-2026-12-14.json", import.meta.url), "utf8"));
const ledgerPath = path.join(output, "attempted-models.json");
let attempted: string[] = [];
try { attempted = JSON.parse(await readFile(ledgerPath, "utf8")); } catch (error: any) { if (error.code !== "ENOENT") throw error; }
assert.equal(attempted.length, 0, "This output directory already has attempts; do not rerun inference.");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="320"><rect width="100%" height="100%" fill="white"/><text x="1030" y="110" text-anchor="end" font-family="DejaVu Sans" font-size="44">القاهرة، 12 مايو 1932</text><text x="1030" y="225" text-anchor="end" font-family="DejaVu Sans" font-size="44">استلم كريم نادر 125 جنيها مصريا.</text></svg>';
const image = await sharp(Buffer.from(svg)).png().toBuffer();
await writeFile(path.join(output, "synthetic-arabic.png"), image);
const { processDocument } = await import("../server/transcriptionEngine");
const realFetch = globalThis.fetch;
const requests: Record<string, any>[] = [];
const results: Record<string, any>[] = [];
const sanitize = (text: string) => text.split(key).join("[REDACTED]");
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  const payload = JSON.parse(String(init?.body));
  assert.ok(NEW_GEMINI_MODELS.some(model => model.id === payload.model));
  assert.ok(evidence.requested.some((row: any) => row.id === payload.model && row.returned && row.generateContent));
  assert.ok(!attempted.includes(payload.model), "One-request-per-model cap exceeded");
  attempted.push(payload.model);
  await writeFile(ledgerPath, JSON.stringify(attempted, null, 2) + "\n");
  const start = performance.now();
  const request: Record<string, any> = { requestedModel: payload.model, maxTokens: payload.max_tokens, reasoningEffort: payload.reasoning_effort ?? "model-default", hasImage: true, hasStructuredSchema: payload.response_format?.type === "json_schema" };
  requests.push(request);
  const progress = setInterval(() => console.log(`${payload.model}: ${Math.round((performance.now() - start) / 1000)}s elapsed`), 20_000);
  try {
    const response = await realFetch(input, init);
    request.httpStatus = response.status;
    const data = await response.clone().json();
    request.reportedModel = data.model ?? null;
    request.finishReason = data.choices?.[0]?.finish_reason ?? null;
    request.usage = data.usage ?? null;
    if (data.error) request.error = sanitize(data.error.message ?? "API error");
    return response;
  } catch (error) {
    request.error = sanitize(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    request.elapsedMs = Math.round(performance.now() - start);
    clearInterval(progress);
  }
};
try {
  for (const model of NEW_GEMINI_MODELS) {
    console.log(`Starting one tiny synthetic request: ${model.id}`);
    const project = { id: 0, modelName: model.id, pipelineType: "single_pass", systemPrompt: "Read this synthetic printed Arabic receipt. Transcribe both visible lines exactly, translate into English, and extract only the visible amount. Keep the response short and do not invent details.", glossary: { "جنيها مصريا": "Egyptian pounds" }, jsonSchema: { transcription: { type: "string" }, english_translation: { type: "string" }, amount: { type: "number" } }, postProcessing: null, temperature: 0.15, maxTokens: 4096 } as unknown as Project;
    const snapshot = JSON.stringify(project);
    const result = await processDocument(project, image.toString("base64"), "image/png", "synthetic-arabic.png");
    const raw = result.rawJson;
    const text = String(raw.transcription ?? "").normalize("NFKC").replace(/[\u064b-\u065f]/g, "");
    const passed = !result.error && typeof raw.transcription === "string" && typeof raw.english_translation === "string" && raw.english_translation.length > 0 && raw.amount === 125 && text.includes("كريم") && text.includes("نادر") && text.includes("1932") && text.includes("125");
    assert.equal(JSON.stringify(project), snapshot);
    results.push({ requestedModel: model.id, passed, result });
    await writeFile(path.join(output, "results.json"), JSON.stringify({ timestamp: new Date().toISOString(), scope: "One tiny synthetic printed Arabic image and structured extraction call per new model. Not a handwriting accuracy benchmark or hosted archive workflow test. Two-pass behavior is covered with mocks only.", noDatabaseOrStorageWrites: true, passed: results.every(row => row.passed), requests, results }, null, 2) + "\n");
    console.log(`${passed ? "PASS" : "FAIL"}: ${model.id}; ${requests.at(-1)?.elapsedMs}ms`);
  }
} finally { globalThis.fetch = realFetch; }
if (results.some(row => !row.passed)) process.exitCode = 1;
