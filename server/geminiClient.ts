/**
 * Direct Google AI (Gemini) client
 * ==================================
 * Calls the Google AI Gemini API directly using the user's GOOGLE_AI_API_KEY.
 * This bypasses the Manus Forge proxy so that any Gemini model can be selected
 * (gemini-2.5-pro, gemini-3.1-pro-preview-03-25, etc.)
 *
 * Uses the OpenAI-compatible endpoint that Google provides:
 *   https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
 */

import { ENV } from "./_core/env";
import type { InvokeParams, InvokeResult } from "./_core/llm";
import { GEMINI_ARGON_MODEL_ID } from "../shared/experimentalModels";
import { NEW_GEMINI_MODELS, getGemini4Policy, needsGeminiOutputGuard } from "../shared/geminiModels";

// Dense archival pages frequently need more than two minutes with Gemini 3.1
// Pro. Keep the request bounded, but avoid a TURATH-imposed premature abort.
export const GEMINI_REQUEST_TIMEOUT_MS = 300_000;

// Known Gemini model IDs — kept in sync with the frontend dropdown
// Uses the OpenAI-compatible endpoint: https://generativelanguage.googleapis.com/v1beta/openai/
// Model IDs verified against the working Selim Hassan and Brovarski apps.
export const GEMINI_MODELS = new Set([
  // Exact IDs verified with generateContent; shared with project settings.
  ...NEW_GEMINI_MODELS.map(model => model.id),
  // Opt-in experimental model; no defaults are changed.
  GEMINI_ARGON_MODEL_ID,
  // Gemini 3 family
  "gemini-3.1-pro-preview",
  "gemini-3-flash-preview",
  // Gemini 2.5 family
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  // Gemini 2.0 family
  "gemini-2.0-flash",
  // Gemini 1.5 family
  "gemini-1.5-pro",
]);

export function isGeminiModel(modelName: string): boolean {
  return modelName.startsWith("gemini-");
}

/**
 * Call the Gemini API directly via its OpenAI-compatible endpoint.
 * Fails closed if no GOOGLE_AI_API_KEY is set; never substitutes a model here.
 */
export async function invokeGemini(
  params: InvokeParams & { model: string }
): Promise<InvokeResult> {
  const apiKey = ENV.googleAiApiKey;

  if (!apiKey) {
    throw new Error(
      "GOOGLE_AI_API_KEY is not configured. Please add your Google AI API key in project settings."
    );
  }

  const { messages, model, response_format, responseFormat, max_tokens, maxTokens } = params;

  // Normalize messages to OpenAI format
  const normalizedMessages = messages.map((msg) => {
    if (typeof msg.content === "string") return msg;
    if (Array.isArray(msg.content)) {
      // Keep multipart content as-is (image_url etc.)
      return msg;
    }
    return msg;
  });

  const policy = getGemini4Policy(model);
  const payload: Record<string, unknown> = {
    model,
    messages: normalizedMessages,
    max_tokens: policy?.outputBudget ?? max_tokens ?? maxTokens ?? 32768,
  };

  // Gemini 4 uses thinking levels, not sampling controls. Keep the existing
  // bounded request timeout; do not enable long-decode/background execution.
  if (policy) payload.reasoning_effort = policy.reasoningEffort;

  const fmt = responseFormat ?? response_format;
  if (fmt) {
    payload.response_format = fmt;
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Gemini API error: ${response.status} ${response.statusText} — ${errorText}`
    );
  }

  const result = (await response.json()) as InvokeResult;
  if (needsGeminiOutputGuard(model)) {
    const choice = result.choices?.[0];
    const label = model === GEMINI_ARGON_MODEL_ID ? "Gemini 4 Argon" : model;
    // Do not let JSON repair turn an incomplete opt-in model response into a
    // seemingly successful transcription, or accept empty text as an empty page.
    if (choice?.finish_reason === "length") {
      throw new Error(`${label} output was truncated at its reasoning/output limit. Try a smaller page or another model.`);
    }
    if (typeof choice?.message?.content !== "string" || !choice.message.content.trim()) {
      throw new Error(`${label} returned no usable transcription. Try again or select another model.`);
    }
  }
  return result;
}
