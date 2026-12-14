# TURATH Gemini refresh — 14 December 2026

All seven requested Gemini IDs were returned by Google’s free `models.list` with `generateContent` and have been added as opt-in settings choices. Each passed one tiny synthetic printed-Arabic image/structured-output call. All 365 tests, TypeScript and the production build passed. These changes are for a checkpoint/sandbox preview only; TURATH has not been published or deployed.

## Exact IDs and dropdown labels

Verification used the existing `GOOGLE_AI_API_KEY` in an authentication header with `GET https://generativelanguage.googleapis.com/v1beta/models`. The complete response required one page and contained 70 models. The sanitized snapshot is `docs/gemini-model-list-2026-12-14.json`.

| Exact ID added | Dropdown label | Returned with generateContent | One synthetic call |
|---|---|---|---|
| `gemini-4-carbon` | Gemini 4 Carbon | Yes | Passed; 5.806 seconds |
| `gemini-4-neon` | Gemini 4 Neon | Yes | Passed; 5.129 seconds |
| `gemini-4-hydrogen` | Gemini 4 Hydrogen | Yes | Passed; 2.475 seconds |
| `gemini-3.8-flash` | Gemini 3.8 Flash | Yes | Passed; 12.292 seconds |
| `gemini-3.6-flash` | Gemini 3.6 Flash | Yes | Passed; 5.784 seconds |
| `gemini-3.5-flash-lite` | Gemini 3.5 Flash-Lite | Yes | Passed; 0.911 seconds |
| `gemini-3.1-flash-lite` | Gemini 3.1 Flash-Lite | Yes | Passed; 0.982 seconds |

**Requested IDs not returned: none.** Live, TTS, Transcribe, image-generation and embedding models were not added. Existing dropdown entries and labels remain intact.

The shared `NEW_GEMINI_MODELS` definition supplies both the frontend options and backend `GEMINI_MODELS` additions. Single-pass and both two-pass calls use the exact selected ID through the existing direct Google client. Missing Google credentials or API access errors fail visibly for every addition; they do not silently substitute the proxy default.

## Gemini 4 safeguards

| Models | reasoning_effort | Fixed reasoning/output budget | Request timeout |
|---|---|---:|---:|
| Carbon and retained Argon | medium | 32,768 tokens | Existing 300 seconds |
| Neon and Hydrogen | medium | 65,536 tokens | Existing 300 seconds |
| Four new Gemini 3 variants | Model default; no new reasoning override | Existing client default 32,768; explicit client overrides retained | Existing 300 seconds |

Google’s OpenAI-compatible documentation maps `reasoning_effort` to Gemini thinking levels. Carbon defaults to medium; Neon/Hydrogen default to high upstream. Explicit medium for these three is a bounded latency/spend starting point, not a proven optimum for handwriting. [1] [2] [3] [4]

Carbon/Argon’s documented non-streaming REST hop is 32,768 tokens. Neon/Hydrogen permit 65,536 per non-streaming hop. The returned Carbon model metadata also reports 32,768. The implementation uses these limits rather than confusing long-decode limits with the present synchronous endpoint. [2] [3] [4]

All seven additions reject `finish_reason: length` and empty/unusable content before TURATH’s legacy JSON repair can mark an incomplete transcription successful. They preserve saved prompts/glossaries but omit **only TURATH’s automatically appended JSON-only directive** from image-reading pass 1. Pass 2 retains the saved translation instructions and structured schema. Any JSON instruction the user already wrote into the saved prompt remains unchanged.

Sampling controls are not sent by the existing direct client. Gemini 4 ignores those controls, so its creativity/output-length sliders are disabled with explanatory text. Saved slider values remain unchanged and reappear when switching back to another model. [2] [3] [4]

No background execution, long decode or larger timeout was added. Google recommends longer timeouts/background execution for difficult requests; a dense page can therefore exceed TURATH’s existing five-minute bound. [2] [3] The tiny smoke results do not resolve that limitation.

## Legacy models and defaults

| Existing Gemini choice | models.list snapshot | Current lifecycle guidance |
|---|---|---|
| `gemini-4-argon` | Returned with generateContent | Deprecated; from **15 December 2026**, Google says requests automatically route to Carbon at Carbon rates. Explicit Carbon selection makes the intended model clear. [5] |
| `gemini-3.1-pro-preview` | Returned with generateContent | Preserved, including onboarding’s existing choice. |
| `gemini-3-flash-preview` | Returned with generateContent | Preserved. |
| `gemini-2.5-pro` | Returned with generateContent | Google says it became a rerouting legacy endpoint on **1 December 2026**, targeting `gemini-3.8-flash`. Its returned ID is not proof of execution by the old model. [5] |
| `gemini-2.5-flash` | Returned with generateContent | Google says requests now route to `gemini-3.5-flash-lite` following **1 December 2026** retirement. [5] |
| `gemini-2.0-flash` | Not returned | Google lists shutdown on **1 June 2026**; recommends 3.6 Flash. Kept in the dropdown as requested. [5] |
| `gemini-1.5-pro` | Not returned | No longer available in this key’s model list. Kept as requested; do not use for new work. |

**The schema/new-project default remains `gemini-2.5-flash`.** The project-create route does not explicitly set a model and therefore retains that schema default. Onboarding still coerces its generated configuration to `gemini-3.1-pro-preview`. No defaults or saved projects were changed.

The default now names a provider-rerouted legacy endpoint. A later, separately authorized update should choose an explicit current default rather than rely on that alias. For experimentation, try Neon as a quality/latency candidate and Carbon for especially difficult pages. Use Hydrogen or Flash-Lite as cost/speed candidates. No handwriting benchmark here establishes which is most accurate.

Google also lists 3.1 Flash-Lite’s earliest shutdown as **7 May 2027**, with 3.5 Flash-Lite as the replacement. [5]

## GPT routing audit

**GPT-4o and GPT-4o-mini selections do not currently request those models from OpenAI in the document engine.** `callLLM()`’s non-direct branch calls `invokeLLM(params)` without `modelName`. The helper sets `model: model ?? "gemini-2.5-flash"` and calls the Manus/Forge proxy.

The audit used source inspection and mocked regressions, not billable GPT inference. It also found that `modelUsed`/`_model` records the requested GPT ID, which can therefore mislabel a proxy-default result. This behavior was left unchanged because the request asked for an audit, not a GPT integration repair.

A future fix needs explicit model forwarding **and** confirmation of the proxy’s supported models/provider behavior. Passing `modelName` alone would not prove a direct OpenAI connection; the helper also hardcodes a Gemini-style thinking budget. No OpenAI credentials or setup were added.

## Test evidence

| Check | Result |
|---|---|
| Initial focused Gemini tests | 92/92 passed across 3 files |
| Final full regression suite | **365/365 passed across 35 files**, including 21 new settings tests |
| New coverage added | 96 tests: 75 routing/pipeline/registry/output/audit tests plus 21 settings authorization/preservation tests |
| TypeScript | `pnpm exec tsc --noEmit`, exit 0 |
| Production build | `pnpm build`, exit 0 |
| Diff validation | `git diff --check`, clean |
| New-model desktop/mobile UI | 14/14 synthetic cases passed: every choice, save payload, switch-back, guidance, slider state, no horizontal overflow or browser errors |
| Retained Argon desktop/mobile UI | 2/2 synthetic cases passed |
| Live Google compatibility | Exactly 7 tiny calls, one per newly added model; all HTTP 200, exact response model IDs and stop finish reason |
| Local and public sandbox preview | HTTP 200 |

The smoke fixture is a two-line **printed**, synthetic Arabic receipt. The checks cover visible names/numbers, English translation and schema output. Most responses collapsed its line break; one Flash response moved punctuation. Passing these limited checks is not perfect transcription, historical-handwriting accuracy or a speed ranking. Live two-pass requests were not run, to preserve the one-call-per-model cap; two-pass behavior was tested with mocks.

Full tests ran with database and Google/Forge inference credentials removed. Database migration/concurrency tests used local synthetic PGlite fixtures, not Supabase. One existing Stripe configuration test performed read-only retrieval of configured test resources; it made no billing changes. No migrations were applied to a real database and no archive data were written.

The production build still reports an existing CSS optimization warning and oversized chunks. Dependency files were untouched, and this task did not rerun or remediate the earlier dependency audit.

## Files changed

| File | Purpose |
|---|---|
| `shared/geminiModels.ts` | Shared verified options, Gemini 4 policies and opt-in guards/notices |
| `client/src/pages/project/ProjectSettings.tsx` | Seven options and capability-based control guidance |
| `server/geminiClient.ts` | Registry additions, budgets/reasoning and incomplete-output rejection |
| `server/transcriptionEngine.ts` | Direct new-model routing and text-only first-pass assembly |
| `server/gemini-refresh.test.ts` | Mocked registry/routing/pipeline/error/GPT audit tests |
| `server/gemini-refresh-settings.test.ts` | Mocked settings save/authorization tests |
| `server/gemini-argon.test.ts` | One assertion updated for shared Gemini 4 control disabling |
| `scripts/verify-gemini-models.py` | Free read-only paginated model verification |
| `scripts/gemini-refresh-smoke.ts` | Opt-in one-attempt-per-model synthetic test |
| `scripts/gemini-refresh-settings-qa.mjs` | Intercepted synthetic desktop/mobile browser QA |
| `docs/gemini-model-list-2026-12-14.json` | Sanitized model-list evidence |
| `docs/gemini-refresh-smoke-2026-12-14.json` | Actual synthetic responses, usage and timings |
| `docs/gemini-refresh-ui-2026-12-14.json` | Successful UI case evidence |
| `docs/gemini-refresh-2026-12-14.md` | This implementation report |
| `docs/falcon-provider-scope-2026-12-14.md` | Research-only Falcon provider/capability/licence/cost/effort scope |
| `todo.md` | Narrow task completion tracking |

No billing, Stripe, pricing, quota, database-schema, onboarding or dependency source files were changed. No saved projects were rewritten. Falcon remains research-only.

## Preview and references

Sandbox preview: [TURATH preview](https://3000-iu6drxtavwtjef3ptraao-bd00d469.us5.manus.computer). Synthetic UI screenshots are available in the evidence folder: [desktop Neon settings](/home/ubuntu/gemini-refresh-evidence/ui/desktop-gemini-4-neon.png) and [mobile Neon settings](/home/ubuntu/gemini-refresh-evidence/ui/mobile-gemini-4-neon.png). These use intercepted synthetic records, not private projects.

[1]: https://aistudio.google.com/docs/openai "Google Gemini OpenAI compatibility and reasoning-effort mapping"
[2]: https://aistudio.google.com/docs/whats-new-gemini-4-carbon "Google Gemini 4 Carbon migration, output budget and timeout guidance"
[3]: https://aistudio.google.com/docs/whats-new-gemini-4-neon "Google Gemini 4 Neon migration and reasoning guidance"
[4]: https://aistudio.google.com/docs/whats-new-gemini-4-hydrogen "Google Gemini 4 Hydrogen migration and non-streaming REST limits"
[5]: https://aistudio.google.com/docs/deprecations "Google Gemini API model deprecation and provider-rerouting notices"
