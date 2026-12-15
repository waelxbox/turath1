/**
 * Universal Transcription Engine
 * ================================
 * Parameterized transcription engine that replaces the hardcoded Python scripts.
 * Supports both single-pass (Brovarski-style) and two-pass (Selim Hassan-style) pipelines.
 * Configuration is loaded dynamically from the project's database record.
 */

import { invokeLLM } from "./_core/llm";
import { invokeGemini, isGeminiModel } from "./geminiClient";
import type { Project } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { GEMINI_ARGON_MODEL_ID } from "../shared/experimentalModels";
import { isNewGeminiModel } from "../shared/geminiModels";
import { normalizePass1Text, shouldUseRtlVerseMarkers, RTL_VERSE_PASS1_INSTRUCTION, reassembleRtlVerseLines } from "./twoPassText";
import { shouldUseNeonRtlCrops, buildNeonCropPass1Content, NEON_CROP_PASS1_INSTRUCTION, normalizeNeonCropLines } from "./twoPassCrops";

/**
 * Route LLM call: use direct Gemini API when GOOGLE_AI_API_KEY is set and model is Gemini,
 * otherwise fall back to the Manus Forge proxy.
 */
async function callLLM(
  params: Parameters<typeof invokeLLM>[0],
  modelName: string
): Promise<ReturnType<typeof invokeLLM>> {
  // New opt-in models must fail clearly on missing credentials, not silently
  // run the proxy helper's default model. Keep legacy/GPT routing unchanged.
  if (modelName === GEMINI_ARGON_MODEL_ID || isNewGeminiModel(modelName) || (ENV.googleAiApiKey && isGeminiModel(modelName))) {
    return invokeGemini({ ...params, model: modelName });
  }
  return invokeLLM(params);
}

export interface TranscriptionResult {
  rawJson: Record<string, unknown>;
  originalText?: string;
  modelUsed: string;
  error?: string;
}

/**
 * Normalize AI output keys to match the project's schema keys.
 * Uses fuzzy matching to handle common LLM deviations:
 * - "full_transcription_ar" → "transcription"
 * - "full_translation_en" → "english_translation"
 * - "Original_Transcription" → "transcription"
 * 
 * Rules:
 * 1. Exact match → keep as-is
 * 2. Schema key is a substring of the AI key (or vice versa) → rename to schema key
 * 3. Normalized versions match (strip full_, _ar, _en, original_, etc.) → rename
 * 4. No match → keep the AI key as-is (bonus data)
 */
function normalizeKeysToSchema(
  rawJson: Record<string, unknown>,
  schema: Record<string, unknown> | null
): Record<string, unknown> {
  if (!schema) return rawJson;

  const schemaKeys = Object.keys(schema);
  if (schemaKeys.length === 0) return rawJson;

  // Build a lookup of normalized schema keys
  const normalizeKey = (k: string): string =>
    k.toLowerCase()
      .replace(/^(full_|original_)/, "")
      .replace(/_(ar|en|arabic|english|french)$/, "")
      .replace(/^(full|original)/, "")
      .replace(/_/g, "")
      .trim();

  const schemaLookup = new Map<string, string>(); // normalizedKey → schemaKey
  for (const sk of schemaKeys) {
    schemaLookup.set(sk.toLowerCase(), sk); // exact lowercase
    schemaLookup.set(normalizeKey(sk), sk); // normalized
  }

  const result: Record<string, unknown> = {};
  const usedSchemaKeys = new Set<string>();

  for (const [aiKey, value] of Object.entries(rawJson)) {
    // Skip metadata keys
    if (aiKey.startsWith("_")) {
      result[aiKey] = value;
      continue;
    }

    // 1. Exact match
    if (schemaKeys.includes(aiKey)) {
      result[aiKey] = value;
      usedSchemaKeys.add(aiKey);
      continue;
    }

    // 2. Case-insensitive exact match
    const lowerMatch = schemaLookup.get(aiKey.toLowerCase());
    if (lowerMatch && !usedSchemaKeys.has(lowerMatch)) {
      result[lowerMatch] = value;
      usedSchemaKeys.add(lowerMatch);
      continue;
    }

    // 3. Normalized match (strip prefixes/suffixes)
    const normalizedAi = normalizeKey(aiKey);
    const normalizedMatch = schemaLookup.get(normalizedAi);
    if (normalizedMatch && !usedSchemaKeys.has(normalizedMatch)) {
      result[normalizedMatch] = value;
      usedSchemaKeys.add(normalizedMatch);
      continue;
    }

    // 4. Substring match: schema key contained in AI key or vice versa
    let found = false;
    for (const sk of schemaKeys) {
      if (usedSchemaKeys.has(sk)) continue;
      const aiLower = aiKey.toLowerCase().replace(/_/g, "");
      const skLower = sk.toLowerCase().replace(/_/g, "");
      if (aiLower.includes(skLower) || skLower.includes(aiLower)) {
        result[sk] = value;
        usedSchemaKeys.add(sk);
        found = true;
        break;
      }
    }

    // 5. No match — keep as bonus data
    if (!found) {
      result[aiKey] = value;
    }
  }

  return result;
}

/**
 * Attempt to repair truncated JSON by closing open strings, arrays, and objects.
 * Returns parsed object or throws if repair fails.
 */
function safeParseJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw);
  } catch (firstErr) {
    // Attempt repair: close any open strings, arrays, objects
    let repaired = raw;
    // Count unescaped quotes to see if a string is open
    const quoteCount = (repaired.match(/(?<!\\)"/g) || []).length;
    if (quoteCount % 2 !== 0) {
      repaired += '"';
    }
    // Close open brackets/braces
    const opens = { '{': 0, '[': 0 };
    let inString = false;
    for (let i = 0; i < repaired.length; i++) {
      const ch = repaired[i];
      if (ch === '"' && (i === 0 || repaired[i - 1] !== '\\')) inString = !inString;
      if (inString) continue;
      if (ch === '{') opens['{']++;
      else if (ch === '}') opens['{']--;
      else if (ch === '[') opens['[']++;
      else if (ch === ']') opens['[']--;
    }
    // Remove trailing comma before closing
    repaired = repaired.replace(/,\s*$/, '');
    for (let i = 0; i < opens['[']; i++) repaired += ']';
    for (let i = 0; i < opens['{']; i++) repaired += '}';
    try {
      return JSON.parse(repaired);
    } catch {
      // If repair failed, throw original error
      throw firstErr;
    }
  }
}

type SchemaField = {
  type: string;
  description?: string;
  nullable?: boolean;
  displayHint?: string;
};

/**
 * Build a JSON schema object for the LLM response_format from the project's stored schema.
 */
function buildJsonSchema(projectSchema: Record<string, SchemaField>) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [fieldName, fieldDef] of Object.entries(projectSchema)) {
    if (fieldDef.type === "array") {
      properties[fieldName] = {
        type: "array",
        items: { type: "string" },
        description: fieldDef.description ?? "",
      };
    } else if (fieldDef.type === "boolean") {
      properties[fieldName] = { type: "boolean", description: fieldDef.description ?? "" };
    } else if (fieldDef.type === "number") {
      properties[fieldName] = { type: "number", description: fieldDef.description ?? "" };
    } else {
      // string (short or long)
      properties[fieldName] = { type: "string", description: fieldDef.description ?? "" };
    }
    if (!fieldDef.nullable) required.push(fieldName);
  }

  return {
    type: "json_schema" as const,
    json_schema: {
      name: "transcription_output",
      strict: false,
      schema: {
        type: "object",
        properties,
        required,
        additionalProperties: true,
      },
    },
  };
}

/**
 * Build a runtime system prompt by appending glossary and schema description
 * to the user-authored instructions. This keeps the three fields separate in the UI
 * but assembles them at transcription time for optimal LLM performance.
 */
function buildRuntimePrompt(project: Project, appendJsonDirective = true): string {
  let prompt = project.systemPrompt ?? (appendJsonDirective
    ? "You are an expert document transcriber. Output valid JSON only."
    : "You are an expert document transcriber. Return verbatim text only.");

  // Append glossary if available and not already embedded in the prompt
  const glossary = project.glossary as Record<string, string> | null;
  if (glossary && Object.keys(glossary).length > 0) {
    const alreadyHasGlossary = prompt.toLowerCase().includes("glossary");
    if (!alreadyHasGlossary) {
      prompt += "\n\nGlossary of terms and preferred transcriptions:\n";
      for (const [term, definition] of Object.entries(glossary)) {
        prompt += `– ${term}: ${definition}\n`;
      }
    }
  }

  // Append schema field descriptions if not already embedded
  const schema = project.jsonSchema as Record<string, SchemaField> | null;
  if (appendJsonDirective && schema && Object.keys(schema).length > 0) {
    const alreadyHasSchema = prompt.toLowerCase().includes("output only valid json");
    if (!alreadyHasSchema) {
      prompt += "\nOutput ONLY valid JSON. No markdown fences, no prose.";
    }
  }

  return prompt;
}

/**
 * Single-pass pipeline: image → structured JSON directly.
 * Used for projects like Brovarski (index cards, no translation needed).
 */
async function runSinglePass(
  project: Project,
  imageBase64: string,
  mimeType: string,
  pageContext?: string,
  options?: { sharedMetadata?: Record<string, unknown>; perPageFields?: string[] }
): Promise<Record<string, unknown>> {
  const systemPrompt = buildRuntimePrompt(project);
  const schema = project.jsonSchema as Record<string, SchemaField> | null;

  let userText = "Please transcribe this document and return the result as the JSON object described in your instructions.";
  if (pageContext) {
    userText = `This is a continuation page of a multi-page document. Here are the transcriptions from the previous page(s) for context:\n\n${pageContext}\n\n---\nNow please transcribe THIS page (the image provided) and return the result as the JSON object described in your instructions.`;
  }
  // If shared metadata is provided, instruct the AI to reuse it and only fill per-page fields
  if (options?.sharedMetadata && options?.perPageFields) {
    const sharedJson = JSON.stringify(options.sharedMetadata, null, 2);
    userText += `\n\nIMPORTANT: This page is part of a multi-page document. The following shared metadata has already been determined from page 1 and MUST be reused exactly as-is in your output (copy these values verbatim into the corresponding fields):\n${sharedJson}\n\nYou MUST regenerate ONLY these per-page fields from the current page image: ${options.perPageFields.join(", ")}. All other fields should use the shared metadata values above.`;
  }

  const messages: Parameters<typeof invokeLLM>[0]["messages"] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        {
          type: "image_url",
          image_url: {
            url: `data:${mimeType};base64,${imageBase64}`,
            detail: "high",
          },
        },
        {
          type: "text",
          text: userText,
        },
      ],
    },
  ];

  const response = await callLLM(
    {
      messages,
      ...(schema ? { response_format: buildJsonSchema(schema) } : {}),
    },
    project.modelName
  );

  const rawContent = response.choices[0]?.message?.content ?? "{}";
  const raw = typeof rawContent === "string" ? rawContent : "{}";
  const cleaned = raw.replace(/^```(?:json)?\s*/m, "").replace(/\s*```$/m, "").trim();
  return safeParseJson(cleaned);
}

/**
 * Two-pass pipeline: image → verbatim text (pass 1) → translation + JSON (pass 2).
 * Used for projects like Selim Hassan (French/Arabic documents requiring translation).
 */
async function runTwoPass(
  project: Project,
  imageBase64: string,
  mimeType: string,
  pageContext?: string,
  options?: { sharedMetadata?: Record<string, unknown>; perPageFields?: string[] }
): Promise<{ result: Record<string, unknown>; originalText: string }> {
  // Every model's first pass is plain transcription, never structured extraction.
  // Preserve collection instructions/glossary, omitting the automatic JSON directive.
  const useRtlVerseMarkers = shouldUseRtlVerseMarkers(project);
  const useNeonCrops = shouldUseNeonRtlCrops(project);
  let pass1Prompt = buildRuntimePrompt(project, false);
  pass1Prompt += "\n\nPASS 1 OUTPUT: Return only the verbatim plain-text transcription, with real line breaks. Do not wrap the transcription in JSON, quotes, or markdown fences. Do not translate, summarize, or extract metadata in this pass. This plain-text output rule takes precedence over any structured-output instruction above.";
  if (useNeonCrops) pass1Prompt += `\n\n${NEON_CROP_PASS1_INSTRUCTION}`;
  else if (useRtlVerseMarkers) pass1Prompt += `\n\n${RTL_VERSE_PASS1_INSTRUCTION}`;

  const pass2Prompt = project.pass2Prompt ?? `You are an expert archival historian and translator.
Translate the provided transcription into English and extract structured metadata.
Output ONLY valid JSON.`;

  const schema = project.jsonSchema as Record<string, SchemaField> | null;

  let pass1UserText = "Verbatim transcription of all text, please.";
  if (pageContext) {
    pass1UserText = `This is a continuation page of a multi-page document. Previous page(s) transcription for context:\n\n${pageContext}\n\n---\nNow provide a verbatim transcription of all text on THIS page (the image provided).`;
  }
  // For two-pass, shared metadata is injected in pass 2 (translation/JSON pass)
  let pass2SharedInstruction = "";
  if (options?.sharedMetadata && options?.perPageFields) {
    const sharedJson = JSON.stringify(options.sharedMetadata, null, 2);
    pass2SharedInstruction = `\n\nIMPORTANT: This page is part of a multi-page document. The following shared metadata has already been determined from page 1 and MUST be reused exactly as-is in your output:\n${sharedJson}\n\nYou MUST regenerate ONLY these per-page fields from the current transcription: ${options.perPageFields.join(", ")}. All other fields should use the shared metadata values above.`;
  }

  // Pass 1: Vision → verbatim text
  // Decode/crop before any paid request. Invalid images fail rather than silently
  // reverting to the full-page-only Neon path that misidentified physical sides.
  const pass1UserContent: Parameters<typeof invokeLLM>[0]["messages"][number]["content"] = useNeonCrops
    ? await buildNeonCropPass1Content(imageBase64, mimeType, pass1UserText)
    : [
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: "high" } },
      { type: "text", text: pass1UserText },
    ];
  const pass1Response = await callLLM({
    messages: [
      { role: "system", content: pass1Prompt },
      {
        role: "user",
        content: pass1UserContent,
      },
    ],
  }, project.modelName);

  const pass1Content = pass1Response.choices[0]?.message?.content ?? "";
  const normalizedPass1 = normalizePass1Text(typeof pass1Content === "string" ? pass1Content : "");
  const originalText = useNeonCrops
    ? normalizeNeonCropLines(normalizedPass1)
    : reassembleRtlVerseLines(normalizedPass1, useRtlVerseMarkers);

  // Pass 2: Text → translation + JSON
  const pass2Response = await callLLM({
    messages: [
      { role: "system", content: pass2Prompt },
      { role: "user", content: `Transcription to process:\n\n${originalText}${pass2SharedInstruction}` },
    ],
    ...(schema ? { response_format: buildJsonSchema(schema) } : {}),
  }, project.modelName);

  const pass2Content = pass2Response.choices[0]?.message?.content ?? "{}";
  const raw2 = typeof pass2Content === "string" ? pass2Content : "{}";
  const cleaned = raw2.replace(/^```(?:json)?\s*/m, "").replace(/\s*```$/m, "").trim();
  const result = safeParseJson(cleaned);
  result.Original_Transcription = originalText;

  return { result, originalText };
}

/**
 * Apply post-processing rules to the transcription result.
 * Rules are stored in the project's postProcessing JSON field.
 */
function applyPostProcessing(
  result: Record<string, unknown>,
  rules: Array<{ type: string; field: string; marker?: string; format?: string }> | null
): Record<string, unknown> {
  if (!rules || rules.length === 0) return result;
  const processed = { ...result };
  for (const rule of rules) {
    if (rule.type === "illegible_marker" && rule.field && rule.marker) {
      const val = processed[rule.field];
      if (typeof val === "string") {
        processed[rule.field] = val.replace(/\[illegible\]|\.\.\./g, rule.marker);
      }
    }
    // Additional rule types can be added here (date normalization, etc.)
  }
  return processed;
}

/**
 * Main entry point: process a single document image using the project's configuration.
 */
export async function processDocument(
  project: Project,
  imageBase64: string,
  mimeType: string,
  filename: string,
  options?: {
    pageContext?: string;  // Previous pages' transcriptions for multi-page documents
    sharedMetadata?: Record<string, unknown>;  // Pre-determined shared fields from page 1 (reuse, don't regenerate)
    perPageFields?: string[];  // Field names that should be regenerated per-page
  }
): Promise<TranscriptionResult> {
  try {
    let rawJson: Record<string, unknown>;
    let originalText: string | undefined;

    const subOptions = options?.sharedMetadata ? { sharedMetadata: options.sharedMetadata, perPageFields: options.perPageFields } : undefined;

    if (project.pipelineType === "two_pass") {
      const { result, originalText: ot } = await runTwoPass(project, imageBase64, mimeType, options?.pageContext, subOptions);
      rawJson = result;
      originalText = ot;
    } else {
      rawJson = await runSinglePass(project, imageBase64, mimeType, options?.pageContext, subOptions);
    }

    // Apply post-processing rules
    const postProcessingRules = project.postProcessing as Array<{ type: string; field: string; marker?: string }> | null;
    rawJson = applyPostProcessing(rawJson, postProcessingRules);

    // Normalize keys: fuzzy-match AI output keys to schema keys
    rawJson = normalizeKeysToSchema(rawJson, project.jsonSchema as Record<string, unknown> | null);

    // Attach metadata
    rawJson._source_image = filename;
    rawJson._model = project.modelName;
    rawJson._review_status = "pending";

    return {
      rawJson,
      originalText,
      modelUsed: project.modelName,
    };
  } catch (error) {
    return {
      rawJson: {
        error: error instanceof Error ? error.message : String(error),
        _source_image: filename,
        _model: project.modelName,
        _review_status: "error",
      },
      modelUsed: project.modelName,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Cross-model verification result
 */
export interface CrossCheckResult {
  overallAssessment: "accurate" | "minor_issues" | "significant_issues";
  confidenceScore: number;
  corrections: Array<{
    field: string;
    original: string;
    suggested: string;
    severity: "low" | "medium" | "high";
    reason: string;
  }>;
  summary: string;
  modelUsed: string;
}

/**
 * Pick the verification model.
 * Only gemini-3.1-pro-preview can reliably read Arabic script,
 * so we always use it for cross-checking regardless of the project's primary model.
 * The cross-check value comes from the independent re-read with a verification-focused prompt.
 */
function pickVerificationModel(_projectModel: string): string {
  return "gemini-3.1-pro-preview";
}

/**
 * Cross-check an existing transcription using a DIFFERENT model.
 */
export async function crossCheckTranscription(
  project: { modelName: string; systemPrompt?: string | null; jsonSchema?: unknown },
  imageBase64: string,
  mimeType: string,
  existingJson: Record<string, unknown>
): Promise<CrossCheckResult> {
  const verifierModel = pickVerificationModel(project.modelName);

  const verificationPrompt = `You are a verification agent for archival document transcription.
You will be shown an image of a historical document AND an existing transcription (JSON).
Your job is to carefully re-read the image and compare your reading against the existing transcription.

EXISTING TRANSCRIPTION:
\`\`\`json
${JSON.stringify(existingJson, null, 2)}
\`\`\`

INSTRUCTIONS:
1. Carefully read the document image
2. Compare each field in the existing transcription against what you see in the image
3. Identify any discrepancies, errors, or omissions
4. Rate the overall accuracy

Respond with a JSON object matching this exact schema:
{
  "overallAssessment": "accurate" | "minor_issues" | "significant_issues",
  "confidenceScore": <number 0-100>,
  "corrections": [
    {
      "field": "<field name>",
      "original": "<what the transcription says>",
      "suggested": "<what you think it should say>",
      "severity": "low" | "medium" | "high",
      "reason": "<brief explanation>"
    }
  ],
  "summary": "<1-2 sentence summary of your assessment>"
}

If the transcription is accurate, return an empty corrections array with overallAssessment "accurate".
Only flag real errors you can see in the image — do not guess or hallucinate corrections.`;

  try {
    const response = await callLLM({
      messages: [
        { role: "system", content: "You are a meticulous archival document verification agent. Respond only with valid JSON." },
        {
          role: "user",
          content: [
            { type: "text", text: verificationPrompt },
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: "high" } },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "cross_check_result",
          strict: true,
          schema: {
            type: "object",
            properties: {
              overallAssessment: { type: "string", enum: ["accurate", "minor_issues", "significant_issues"] },
              confidenceScore: { type: "number" },
              corrections: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    field: { type: "string" },
                    original: { type: "string" },
                    suggested: { type: "string" },
                    severity: { type: "string", enum: ["low", "medium", "high"] },
                    reason: { type: "string" },
                  },
                  required: ["field", "original", "suggested", "severity", "reason"],
                  additionalProperties: false,
                },
              },
              summary: { type: "string" },
            },
            required: ["overallAssessment", "confidenceScore", "corrections", "summary"],
            additionalProperties: false,
          },
        },
      },
    }, verifierModel);

    const content = response.choices?.[0]?.message?.content;
    if (!content) {
      return {
        overallAssessment: "minor_issues",
        confidenceScore: 0,
        corrections: [],
        summary: "Verification model returned no content.",
        modelUsed: verifierModel,
      };
    }

    const contentStr = typeof content === "string" ? content : JSON.stringify(content);
    const parsed = JSON.parse(contentStr) as Omit<CrossCheckResult, "modelUsed">;
    return { ...parsed, modelUsed: verifierModel };
  } catch (error) {
    return {
      overallAssessment: "minor_issues",
      confidenceScore: 0,
      corrections: [],
      summary: `Verification failed: ${error instanceof Error ? error.message : String(error)}`,
      modelUsed: verifierModel,
    };
  }
}
