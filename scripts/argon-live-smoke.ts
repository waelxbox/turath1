/**
 * Explicitly opt-in, billable Google API smoke test. No database/storage writes.
 * Run: pnpm exec tsx scripts/argon-live-smoke.ts --run /absolute/output/directory
 * Synthetic printed pages verify plumbing, NOT historical handwriting accuracy.
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Project } from "../drizzle/schema";
import { GEMINI_ARGON_MODEL_ID } from "../shared/experimentalModels";

if (process.argv[2] !== "--run") throw new Error("Explicit --run is required: this makes billable Google API requests.");
if (!process.env.GOOGLE_AI_API_KEY) throw new Error("GOOGLE_AI_API_KEY is not configured.");
const output = path.resolve(process.argv[3] ?? "/tmp/turath-argon-smoke");
await mkdir(output, { recursive: true });
const { processDocument } = await import("../server/transcriptionEngine");
const realFetch = globalThis.fetch;
const requests: Array<Record<string, unknown>> = [];
const results: Array<Record<string, unknown>> = [];
const key = process.env.GOOGLE_AI_API_KEY;
const sanitize = (value: string) => value.split(key).join("[REDACTED]");

globalThis.fetch = async (input, init) => {
  const target = String(input);
  assert.equal(target, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "Smoke tests must use the actual direct Google client, not a proxy.");
  const payload = JSON.parse(String(init?.body));
  const start = performance.now();
  const entry: Record<string, unknown> = {
    requestedModel: payload.model,
    reasoningEffort: payload.reasoning_effort,
    maxTokens: payload.max_tokens,
    hasImage: payload.messages.some((message: any) => Array.isArray(message.content) && message.content.some((part: any) => part.type === "image_url")),
    hasStructuredSchema: payload.response_format?.type === "json_schema",
    systemPromptSha256: createHash("sha256").update(payload.messages[0].content).digest("hex"),
  };
  requests.push(entry);
  const progress = setInterval(() => console.log(`Google request ${requests.length}: in progress; elapsed ${Math.round((performance.now() - start) / 1000)}s`), 20_000);
  try {
    const response = await realFetch(input, init);
    entry.elapsedMs = Math.round(performance.now() - start);
    entry.httpStatus = response.status;
    const data = await response.clone().json();
    entry.reportedModel = data.model ?? null;
    entry.finishReason = data.choices?.[0]?.finish_reason ?? null;
    entry.usage = data.usage ?? null;
    if (data.error) entry.error = { status: data.error.status, message: sanitize(data.error.message ?? "API failure") };
    return response;
  } catch (error) {
    entry.elapsedMs = Math.round(performance.now() - start);
    entry.error = sanitize(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    clearInterval(progress);
  }
};

const commonSchema = {
  transcription: { type: "string", description: "All text visible in the image, with line breaks." },
  english_translation: { type: "string", description: "Full English translation of the visible text." },
  date: { type: "string", description: "Date written on the page in YYYY-MM-DD format." },
  amount: { type: "number", description: "Amount on the page as a number." },
  currency: { type: "string", description: "Currency unit on the page." },
};
const checkSchema = z.object({ transcription: z.string().min(1), english_translation: z.string().min(1), date: z.literal("1932-05-12"), amount: z.literal(125), currency: z.string().min(1) }).passthrough();
const samples = [
  { name: "synthetic-french-single", pipeline: "single_pass", rtl: false, lines: ["Le Caire, le 12 mai 1932", "Monsieur le Directeur,", "Nous avons reçu 125 livres égyptiennes.", "Veuillez confirmer la réception.", "Signé : Karim Nadir"], snippets: ["125", "Karim Nadir", "1932"] },
  { name: "synthetic-arabic-single", pipeline: "single_pass", rtl: true, lines: ["القاهرة، 12 مايو 1932", "إلى مدير المكتبة", "استلمنا مبلغ 125 جنيها مصريا.", "يرجى تأكيد الاستلام.", "التوقيع: كريم نادر"], snippets: ["125", "كريم", "1932"] },
  { name: "synthetic-french-two-pass", pipeline: "two_pass", rtl: false, lines: ["Le Caire, le 12 mai 1932", "Monsieur le Directeur,", "Nous avons reçu 125 livres égyptiennes.", "Veuillez confirmer la réception.", "Signé : Karim Nadir"], snippets: ["125", "Karim Nadir", "1932"] },
] as const;
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
let failed = false;
try {
  for (const sample of samples) {
    if (process.argv[4] && sample.name !== process.argv[4]) continue;
    console.log(`Starting ${sample.name} (${sample.pipeline})`);
    // Deliberately reproducible printed evaluation fixture, not a visual asset.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="100%" height="100%" fill="#fffdf5"/>${sample.lines.map((line, i) => `<text x="${sample.rtl ? 1460 : 110}" y="${140 + i * 145}" font-family="DejaVu Sans" font-size="48" ${sample.rtl ? 'text-anchor="end"' : ""}>${escape(line)}</text>`).join("")}</svg>`;
    const image = await sharp(Buffer.from(svg)).png().toBuffer();
    await writeFile(path.join(output, `${sample.name}.png`), image);
    const project = {
      id: 0, name: "Synthetic Argon smoke test", modelName: GEMINI_ARGON_MODEL_ID,
      pipelineType: sample.pipeline,
      systemPrompt: sample.pipeline === "two_pass"
        ? "Read every visible line exactly. Preserve names, numbers and line breaks. Return verbatim text, not JSON. This is synthetic administrative correspondence."
        : "Transcribe all visible lines without omissions and translate the full text into English. Extract only visible metadata. Do not invent details. This is synthetic administrative correspondence.",
      pass2Prompt: "Translate the full supplied transcription into English. Return transcription, english_translation, date, amount, and currency in valid JSON. Preserve names and numbers. Normalize the date to YYYY-MM-DD.",
      glossary: { "livres égyptiennes": "Egyptian pounds, a currency", "جنيها مصريا": "Egyptian pounds, a currency" },
      jsonSchema: commonSchema, postProcessing: null, temperature: 0.15, maxTokens: 4096,
    } as unknown as Project;
    const before = JSON.stringify(project);
    const firstRequest = requests.length;
    const start = performance.now();
    const result = await processDocument(project, image.toString("base64"), "image/png", `${sample.name}.png`);
    const evidence: Record<string, unknown> = { sample: sample.name, pipeline: sample.pipeline, elapsedMs: Math.round(performance.now() - start), requestIndexes: Array.from({ length: requests.length - firstRequest }, (_, i) => firstRequest + i), result };
    results.push(evidence);
    assert.equal(result.error, undefined, result.error);
    checkSchema.parse(result.rawJson);
    assert.equal(result.modelUsed, GEMINI_ARGON_MODEL_ID);
    assert.equal(JSON.stringify(project), before, "Collection configuration must not be mutated.");
    const normalizedText = String(result.rawJson.transcription).normalize("NFKC").replace(/[\u064b-\u065f]/g, "");
    for (const snippet of sample.snippets) assert.ok(normalizedText.includes(snippet), `Missing visible text: ${snippet}`);
    if (sample.pipeline === "two_pass") {
      assert.ok(result.originalText?.includes("Karim Nadir"));
      assert.ok(!result.originalText?.trimStart().startsWith("{"), "Verbatim-text pass must not return a JSON wrapper.");
    }
    evidence.validated = true;
    console.log(`PASS ${sample.name}: ${evidence.elapsedMs}ms; ${requests.length - firstRequest} Google request(s)`);
  }
  assert.ok(results.length > 0, "No matching smoke case was selected.");
} catch (error) {
  failed = true;
  results.push({ failure: sanitize(error instanceof Error ? error.message : String(error)) });
  console.error(`FAIL: ${sanitize(error instanceof Error ? error.message : String(error))}`);
} finally {
  globalThis.fetch = realFetch;
  await writeFile(path.join(output, "results.json"), JSON.stringify({ timestamp: new Date().toISOString(), model: GEMINI_ARGON_MODEL_ID, scope: "Synthetic printed French/Arabic compatibility test; not a handwriting benchmark, hosted end-to-end upload test, or production deployment verification.", noDatabaseOrStorageWrites: true, passed: !failed, requests, results }, null, 2) + "\n");
}
if (failed) process.exitCode = 1;
