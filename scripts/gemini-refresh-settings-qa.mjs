import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.GEMINI_QA_BASE ?? "http://127.0.0.1:3000";
const output = process.env.GEMINI_QA_OUTPUT ?? "/tmp/turath-gemini-refresh-settings-qa";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ ...(existsSync("/usr/bin/chromium") ? { executablePath: "/usr/bin/chromium" } : { channel: "chrome" }), headless: true });
const evidence = [];
try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 1000 }, { name: "mobile", width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const project = { id: 700001, userId: 1, name: "Synthetic collection — Gemini refresh", description: "UI-only verification; no archive data", archiveMode: "document_transcription", status: "active", _memberRole: "owner", pipelineType: "two_pass", modelName: "gemini-3.1-pro-preview", systemPrompt: "Collection-specific instructions: preserve original spellings.", pass2Prompt: "Translate all text into English and return the configured fields.", glossary: { Nadir: "Preferred family-name spelling" }, jsonSchema: { transcription: { type: "string" }, amount: { type: "number" } }, temperature: 0.15, maxTokens: 4096, postProcessing: null };
    const baseline = structuredClone(project);
    const saves = [];
    const apiFailures = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.includes("/api/trpc/")) return route.fallback();
      try {
        const paths = decodeURIComponent(url.pathname.split("/api/trpc/")[1]).split(",");
        const raw = route.request().postData() ?? url.searchParams.get("input");
        const inputs = raw ? JSON.parse(raw) : {};
        const body = [];
        for (const [index, endpoint] of paths.entries()) {
          const input = inputs[index]?.json ?? inputs.json ?? {};
          let data;
          if (endpoint === "auth.me") data = { id: 1, name: "Synthetic reviewer", email: "adamamin2027@gmail.com", role: "admin" };
          else if (endpoint === "projects.get") data = project;
          else if (endpoint === "projects.stats") data = { total: 0, reviewed: 0, needsReview: 0, flagged: 0, processing: 0, pending: 0, errors: 0 };
          else if (endpoint === "members.list") data = { members: [], invites: [], myRole: "owner" };
          else if (endpoint === "projects.update") {
            saves.push(input);
            Object.assign(project, input);
            data = project;
          } else throw new Error(`Unexpected endpoint: ${endpoint}`);
          body.push({ result: { data: { json: data } } });
        }
        await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      } catch (error) {
        apiFailures.push(error.message);
        await route.abort();
      }
    });
    await page.goto(`${base}/projects/700001/settings`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    const selector = page.getByRole("combobox", { name: "AI model", exact: true });
    await selector.waitFor();
    assert.match(await selector.innerText(), /Gemini 3.1 Pro/);
    assert.equal(saves.length, 0, "Loading settings must not change the model.");
    for (const model of [
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", budget: 32768 },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", budget: 65536 },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", budget: 65536 },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
    ]) {
    const saveCount = saves.length;
    await selector.scrollIntoViewIfNeeded();
    await selector.click();
    await page.getByRole("option", { name: model.label, exact: true }).click();
    await page.getByRole("note").waitFor();
    assert.match(await page.getByRole("note").innerText(), /has not been benchmarked/);
    assert.equal(saves.length, saveCount, "Selecting a model must wait for Save settings.");
    if (saveCount === 0) await page.getByRole("button", { name: "Advanced settings", exact: true }).click();
    if (model.budget) await page.getByText(`${model.label} reasoning/output budget: ${model.budget.toLocaleString("en-US")}`, { exact: true }).waitFor();
    const sliders = page.getByRole("slider");
    assert.equal(await sliders.count(), 2);
    for (const slider of await sliders.all()) assert.equal(await slider.evaluate(element => element.closest('[data-slot="slider"]').hasAttribute("data-disabled")), Boolean(model.budget));
    await selector.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/${viewport.name}-${model.id}.png`, fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.name} layout overflow`);
    await Promise.all([
      page.waitForResponse(response => response.url().includes("projects.update") && response.status() === 200),
      page.getByRole("button", { name: "Save settings", exact: true }).click(),
    ]);
    await page.getByText("Settings saved", { exact: true }).last().waitFor();
    assert.equal(saves.length, saveCount + 1);
    assert.equal(saves.at(-1).modelName, model.id);
    for (const field of ["systemPrompt", "pass2Prompt", "glossary", "jsonSchema", "pipelineType", "temperature", "maxTokens"]) assert.deepEqual(saves.at(-1)[field], baseline[field], `${field} changed during model selection`);
    await selector.scrollIntoViewIfNeeded();
    await selector.click();
    await page.getByRole("option", { name: "Gemini 3.1 Pro — Most accurate", exact: true }).click();
    assert.equal(await page.getByRole("note").count(), 0);
    for (const slider of await sliders.all()) assert.ok(await slider.evaluate(element => !element.closest('[data-slot="slider"]').hasAttribute("data-disabled")));
    assert.equal(saves.length, saveCount + 1, "Switching back remains unsaved until Save settings.");
    assert.deepEqual(errors, []);
    assert.deepEqual(apiFailures, []);
    evidence.push({ viewport: viewport.name, defaultPreserved: true, selectorWorks: true, model: model.id, modelNotice: true, inactiveControlsExplained: true, savePayloadPreservesCollection: true, switchingBackWorks: true, noHorizontalOverflow: true, browserErrors: errors });
    }
    await context.close();
  }
  await writeFile(`${output}/results.json`, JSON.stringify({ passed: true, scope: "Real dev preview UI with synthetic intercepted API responses; no authentication, database, or storage changes.", evidence }, null, 2) + "\n");
  console.log(`PASS: Seven new Gemini models desktop/mobile, save preservation, and switch-back. Evidence: ${output}`);
} finally {
  await browser.close();
}
