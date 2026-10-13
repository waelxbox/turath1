# Gemini 4 Argon — Experimental

Implemented and verified October 13, 2026. This is an opt-in document-transcription option in the development preview, not a default replacement or a confirmed production deployment.

## How to use it

Open a document project, then **Settings → Transcription method → AI model → Gemini 4 Argon — Experimental → Save settings**. Selection alone does not save or run any transcription. New transcription requests use the saved project model. Existing transcriptions are not automatically rerun, replaced, or approved. Select the previous model and save again to revert.

The existing Google API credential successfully generated all smoke-test responses. No replacement key was needed. Requests used the existing direct Google OpenAI-compatible endpoint, and every API response reported `gemini-4-argon`.

## What was preserved

No project defaults, onboarding defaults, saved prompts, glossaries, schemas, pass count, or advanced configuration values were changed. Database schema, live project records, uploads, quota rules, disabled Stripe checkout, and Visual Archives behavior were not modified. Tests cover owner/editor settings updates and viewer denial.

Argon uses medium reasoning, a fixed 32,768-token combined reasoning/output budget, and the existing five-minute Google request timeout. The settings page explains that creativity is ignored and that saved advanced values remain available for other models. Missing Google credentials fail clearly rather than silently switching Argon to a proxy model. Empty or token-truncated Argon responses are rejected rather than accepted through JSON repair. Other models retain their existing request and response behavior.

An initial two-pass smoke test exposed a pre-existing runtime contradiction: TURATH appended “Output ONLY valid JSON” to the first-pass prompt, even though that pass was meant to return plain text. Argon consequently returned a JSON text wrapper. The Argon-only first pass now omits that automatically added directive while preserving the entire user-authored prompt and glossary. A repeat live test confirmed plain-text first-pass output followed by structured extraction. Other models' prompt construction was deliberately left unchanged.

## Live image and structured-output verification

The tests called the actual `processDocument` engine and actual direct Google client. Fixtures were reproducible synthetic printed French and Arabic correspondence with fictional names, a visible date, and a currency amount. No private archival images were submitted, and there were no database or object-storage writes.

French single-pass processing completed in **5.138 seconds**. Arabic single-pass processing completed in **4.406 seconds**. Corrected French two-pass processing completed in **6.881 seconds**: approximately 2.976 seconds for image-to-text and 3.894 seconds for text-to-JSON. These are individual smoke-test observations, not average throughput or production latency guarantees.

All final cases returned usable transcription, English translation, structured metadata, the expected date `1932-05-12`, and numeric amount `125`. Required strings, number types, visible name/number snippets, model provenance, and unchanged input configuration were checked. The two-pass original text was retained. Formatting in extracted fields can differ from the source layout; these checks do not establish exact text equality or transcription accuracy.

Across the initial and corrective tests, six Google requests completed successfully with HTTP 200. The initial two-pass request is retained as diagnostic evidence but is superseded by the corrected two-pass verification. There was no fallback, timeout, or rate-limit failure in this small sample.

## Automated and browser validation

**269/269 tests passed across 33 suites**, including 17 new Argon request/pipeline/settings tests and the existing document, billing, and Visual Archives regressions. TypeScript validation, production build, and Git whitespace checks passed. The build retains existing CSS import-order and large-bundle warnings; this task did not alter global CSS or bundle architecture.

Desktop (1440 × 1000) and mobile (390 × 844) browser checks passed on the actual development preview with synthetic intercepted API responses. Checks verified the existing default, explicit selection, experimental guidance, disabled/accurately explained Argon advanced controls, preservation of prompts/glossary/schema/pass count/advanced values in the save payload, switching back, no horizontal overflow, and no browser exceptions. These UI checks did not authenticate or modify a live project.

## Deployment and performance limitations

No production publish was performed. The development preview is https://3000-iwjjug225i71wyonhnzrt-ed2783f7.us1.manus.computer . A checkpoint preserves the implementation for review and later publishing.

Google warns that hard Argon requests may take several minutes. TURATH still uses the existing request-bound pipeline and its five-minute provider timeout; hosted request deadlines can be shorter. This task did not create a durable worker, change hosting, or prove that dense historical pages finish within a production request deadline. Start with a small authorized batch and check completion/error states. Simply increasing the provider timeout would not resolve a hosting deadline.

Historical Arabic handwriting has **not** been benchmarked against Gemini 3.1 Pro in this task. No claim of higher accuracy is supported yet. The same 66 public Muharaf pages, with identical images, glossary, prompts, and pass count, remain the appropriate controlled comparison.

## Separate existing dependency audit issue

The production dependency audit did **not** pass: it reported 1 critical, 10 high, 6 moderate, and 4 low findings. `package.json` and `pnpm-lock.yaml` are unchanged from the starting checkpoint, so these are existing dependency findings, not dependencies introduced by Argon. Findings cover `proxy-addr`, `axios`, `brace-expansion`, `sharp`, `dompurify`, and `katex`. Applicability has not been fully assessed; an advisory is not proof of an exploited vulnerability.

The critical finding is in `proxy-addr` 2.0.7, with a listed patch at 2.0.8: https://github.com/advisories/GHSA-jqcg-44mw-7w3h . Track and review these separately before the next production release; do not describe the audit as clean. No broad dependency upgrade was mixed into this model-specific change.

## Reproducible commands

Offline regressions:

```bash
pnpm exec vitest run server/gemini-argon.test.ts server/gemini-argon-settings.test.ts
pnpm exec vitest run --reporter=verbose
pnpm exec tsc --noEmit
pnpm build
pnpm audit --prod --json
```

Explicitly opt-in live smoke test (billable Google requests; synthetic fixtures only):

```bash
pnpm exec tsx scripts/argon-live-smoke.ts --run /absolute/output/directory
```

One selected case can be supplied as the fourth argument after `--run`, for example `synthetic-french-two-pass`. Raw responses, latency, token usage, and synthetic images are saved outside the app's public assets.

Isolated browser QA (all API requests intercepted; no live data changes):

```bash
ARGON_QA_BASE=http://127.0.0.1:3000 \
ARGON_QA_OUTPUT=/absolute/output/directory \
node scripts/argon-settings-ui-qa.mjs
```

## Google documentation

[Model specification](https://ai.google.dev/gemini-api/docs/models/gemini-4-argon), [migration/access/pricing guidance](https://ai.google.dev/gemini-api/docs/latest-model), and [OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai).
