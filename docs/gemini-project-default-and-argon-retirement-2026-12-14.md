# New-project Gemini default and Argon selector retirement

New document projects now start with **`gemini-3.1-pro-preview`** in application code. Argon is absent from the settings model menu, but saved Argon projects retain their exact ID, readable retired label and existing backend route. This is checkpoint/preview work only; nothing was deployed to `turath.app`.

## Confirmed Google ID

At **2026-12-14 12:48:35 UTC**, the existing Google key returned `models/gemini-3.1-pro-preview` through the free `GET https://generativelanguage.googleapis.com/v1beta/models` endpoint. Its supported methods include `generateContent`. Google’s display name is **Gemini 3.1 Pro Preview**. The complete list contained 70 models on one page.

Sanitized verification is saved in `docs/gemini-31-pro-default-verification-2026-12-14.json`. No inference request was made for this follow-up.

## New document-project paths

| Path | Behavior after this change |
|---|---|
| Dashboard → `projects.create` | The server explicitly inserts `modelName: DEFAULT_DOCUMENT_MODEL`, whose exact value is `gemini-3.1-pro-preview`. |
| Application `createProject` helper | Missing/nullish model values receive the same default on insert. Explicitly supplied values remain unchanged. The caller’s configuration is not mutated. |
| “Skip — configure manually” | New projects already carry Pro from creation. Skip preserves the loaded project’s model, using Pro only when it is missing. The button waits for project loading and prevents duplicate saves. |
| Conversational onboarding generation | The generated document configuration is normalized to the exact Pro ID. Missing, malformed, incorrect, legacy Flash and non-exact Pro responses cannot leave a new configuration on an unintended model. Prompt/schema/glossary generation still uses its existing internal LLM request behavior. |
| Sample-based onboarding | Already forces the exact Pro ID; unchanged. |
| `ProjectSettings` initialization | Keeps `project.modelName`; uses Pro only for a nullish/missing value. Opening settings does not save anything automatically. |
| Activation and saved-project refinement | Existing status-only activation and current-model refinement fallback remain unchanged. |

**Gemini 3.8 Flash and all seven recent additions remain selectable.** No 3.8 benchmark or default promotion occurred. Demo seed data and Visual Archives’ independent creation path are unchanged.

### Database-default follow-up

The Drizzle column default remains **`gemini-2.5-flash`**, exactly as requested. No schema file, migration file or real database schema was changed. Normal application document creation now supplies Pro explicitly, so it does not rely on that column default.

A later, separately approved schema-default change would be needed to make direct SQL inserts that omit `modelName` use Pro too. No saved rows need rewriting to deliver this application change.

## Existing Argon projects

The settings trigger shows **“Gemini 4 Argon — retired”** for a saved `gemini-4-argon` value. The menu itself contains no Argon option. The notice explains Google’s December 15 retirement/Carbon rerouting and that saving unrelated fields preserves the saved model.

The local form retains `gemini-4-argon` until a user explicitly chooses another model. A full settings save includes that unchanged ID; a backend update omitting `modelName` also leaves it untouched. Desktop/mobile tests verify an unrelated rename, save and reload without losing Argon. Users can explicitly switch to a current model, but cannot newly select Argon from the menu.

The backend registry, direct routing, medium-reasoning policy, output budget, timeout, truncation guards and two-pass behavior remain unchanged. No real project—including project 193—was read or rewritten for testing. Compatibility was verified with synthetic saved-Argon fixtures and mocked routing tests.

## Validation

| Check | Result |
|---|---|
| Full regression suite | **419/419 tests passed across 36 files**, no skips. |
| New default-model unit tests | 53 mocked tests cover route creation, insertion fallback/preservation, English/Arabic onboarding, malformed responses and scope boundaries. |
| Argon preservation addition | One new backend test proves name-only updates do not pass a replacement model. Existing Argon routing and UI assertions were updated for retirement. |
| TypeScript | `pnpm exec tsc --noEmit`, exit 0. |
| Production build | `pnpm build`, exit 0. Vite build completed in 30.11 seconds. |
| Desktop/mobile browser checks | **26 cases passed**: 10 default/skip/preservation cases, 2 saved-Argon cases and 14 recent-model selector cases. All API data/mutations were intercepted with synthetic fixtures. |
| Visual inspection | Reviewed retired-Argon mobile and new-project manual-skip desktop screenshots. Labels/notices were readable, with no horizontal overflow. |
| Whitespace/scope checks | `git diff --check` passed. No schema, demo, internal LLM, transcription routing, billing, quota, dependency or Visual Archives source changes. |

The first full run intentionally lacked real DB credentials and stopped in the old members suite’s setup: 406 tests passed and its 13 tests could not run. That suite previously required a writable database. Its **test setup only** now uses disposable in-memory PGlite, while preserving all 13 assertions and exercising the actual membership helpers. The final full suite passed with database and Google/Forge inference credentials removed.

Other database regression fixtures also used local synthetic PGlite. The unchanged Stripe configuration test retrieved existing test-mode resources read-only; no Stripe or billing settings were changed. Existing CSS optimization and oversized-bundle warnings remain. This task did not rerun a dependency audit.

## Every changed file

| File | Change |
|---|---|
| `shared/geminiModels.ts` | Adds the shared application-only `DEFAULT_DOCUMENT_MODEL`. |
| `shared/experimentalModels.ts` | Updates Argon’s display label and saved-project retirement notice; ID/budget remain unchanged. |
| `server/routers.ts` | Explicit Pro model on normal document-project creation. |
| `server/db.ts` | Nullish insert-time model fallback, preserving explicit models. No update behavior change. |
| `server/onboardingChat.ts` | Exact Pro normalization and parse fallback for generated document configuration. |
| `client/src/pages/Onboarding.tsx` | Manual skip preserves the loaded model with a missing-value fallback; disables skip while loading/saving. |
| `client/src/pages/project/ProjectSettings.tsx` | Pro missing-value fallback; removes the Argon menu entry and shows its retired label for saved values. |
| `server/gemini-project-defaults.test.ts` | 53 new isolated default/onboarding/scope tests. |
| `server/gemini-argon.test.ts` | Retired saved-project assertions, retaining all backend request tests. |
| `server/gemini-argon-settings.test.ts` | Name-only update preservation regression. |
| `server/gemini-refresh.test.ts` | Adjusts prior expectations for the authorized application default and Argon menu removal. |
| `server/members.test.ts` | Moves only the writable test fixture to in-memory PGlite so the complete suite requires no real database. |
| `scripts/argon-settings-ui-qa.mjs` | Retired Argon display/save/reload/replacement browser checks. |
| `scripts/gemini-project-defaults-ui-qa.mjs` | Synthetic new/default/manual-skip/saved-model browser checks. |
| `docs/gemini-31-pro-default-verification-2026-12-14.json` | Sanitized fresh Google model-list verification. |
| `docs/gemini-project-defaults-ui-2026-12-14.json` | Ten successful intercepted default/skip browser cases. |
| `docs/gemini-argon-retired-ui-2026-12-14.json` | Two successful saved-Argon browser cases. |
| `docs/gemini-project-default-and-argon-retirement-2026-12-14.md` | This report. |
| `todo.md` | Narrow follow-up completion checklist. |

## Checkpoint and GitHub

The baseline checkpoint `52733104` was confirmed by a read-only remote comparison to match **`waelxbox/turath1`, branch `main`** exactly. The local application branch is also `main`. The new checkpoint ID and its post-save GitHub comparison will be supplied in the final handoff; no manual Git push or deployment is needed.

The GPT-4o/GPT-4o-mini routing issue and `server/_core/llm.ts` default were left alone. No real archive/project writes, purchases, credential setup, pricing/quota changes or applied migrations occurred.
