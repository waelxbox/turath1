import { GEMINI_ARGON_MODEL_ID, GEMINI_ARGON_OUTPUT_BUDGET } from "./experimentalModels";

/** Application default for newly created document projects; never overwrite saved models. */
export const DEFAULT_DOCUMENT_MODEL = "gemini-3.1-pro-preview";

/** Verified by Google's models.list with generateContent on 2026-12-14.
 * Opt-in additions only; never use these values as project/onboarding defaults.
 */
export const NEW_GEMINI_MODELS = [
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
] as const;

const newModelIds = new Set<string>(NEW_GEMINI_MODELS.map(model => model.id));
export function isNewGeminiModel(modelName: string): boolean {
  return newModelIds.has(modelName);
}

/** REST non-streaming limits differ from long-decode marketing limits.
 * Medium reasoning bounds latency/spend; Neon/Hydrogen default to high upstream.
 * Do not apply a policy to unrelated Gemini 4 Live/media models by prefix.
 */
export function getGemini4Policy(modelName: string) {
  switch (modelName) {
    case GEMINI_ARGON_MODEL_ID:
      return { reasoningEffort: "medium", outputBudget: GEMINI_ARGON_OUTPUT_BUDGET } as const;
    case "gemini-4-carbon":
      return { reasoningEffort: "medium", outputBudget: 32_768 } as const;
    case "gemini-4-neon":
    case "gemini-4-hydrogen":
      return { reasoningEffort: "medium", outputBudget: 65_536 } as const;
    default:
      return undefined;
  }
}

/** Reject incomplete new-model output before legacy JSON repair can hide it. */
export function needsGeminiOutputGuard(modelName: string): boolean {
  return modelName === GEMINI_ARGON_MODEL_ID || isNewGeminiModel(modelName);
}

/** Preserve all saved instructions; omit only TURATH's appended JSON directive. */
export const needsTextOnlyFirstPass = needsGeminiOutputGuard;

export function getNewGeminiNotice(modelName: string): string | undefined {
  if (!isNewGeminiModel(modelName)) return undefined;
  const policy = getGemini4Policy(modelName);
  const common = "Uses your saved collection instructions and glossary. Handwriting accuracy has not been benchmarked. Selecting a model does not reprocess existing documents. Empty or truncated responses fail visibly.";
  if (!policy) return `${common} Uses the existing Google API pipeline and model-default reasoning.`;
  const access = modelName === "gemini-4-hydrogen"
    ? "Availability and charges depend on your Google API tier."
    : "Paid Google API access is required; reasoning tokens are billed.";
  return `${common} ${access} Uses medium reasoning and a fixed ${policy.outputBudget.toLocaleString("en-US")}-token reasoning/output budget. Difficult pages may exceed TURATH's five-minute request limit; no long-decode or background execution is enabled.`;
}
