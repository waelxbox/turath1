import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.ARGON_QA_BASE ?? "http://127.0.0.1:3000";
const output = process.env.ARGON_QA_OUTPUT ?? "/tmp/turath-argon-settings-qa";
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
    const project = { id: 700001, userId: 1, name: "Synthetic collection — saved retired Argon", description: "UI-only verification; no archive data", archiveMode: "document_transcription", status: "active", _memberRole: "owner", pipelineType: "two_pass", modelName: "gemini-4-argon", systemPrompt: "Collection-specific instructions: preserve original spellings.", pass2Prompt: "Translate all text into English and return the configured fields.", glossary: { Nadir: "Preferred family-name spelling" }, jsonSchema: { transcription: { type: "string" }, amount: { type: "number" } }, temperature: 0.15, maxTokens: 4096, postProcessing: null };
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
    assert.equal(await selector.innerText(), "Gemini 4 Argon — retired");
    assert.equal(saves.length, 0, "Loading settings must not change the model.");
    await selector.click();
    assert.equal(await page.getByRole("option", { name: /Argon/ }).count(), 0);
    await page.getByRole("option", { name: "Gemini 3.8 Flash", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("note").waitFor();
    assert.match(await page.getByRole("note").innerText(), /saved Argon model is preserved/);
    assert.equal(saves.length, 0, "Opening the model menu must not modify a saved project.");
    await page.getByRole("button", { name: "Advanced settings", exact: true }).click();
    await page.getByText("Argon reasoning/output budget: 32,768", { exact: true }).waitFor();
    const sliders = page.getByRole("slider");
    assert.equal(await sliders.count(), 2);
    for (const slider of await sliders.all()) assert.ok(await slider.evaluate(element => element.closest('[data-slot="slider"]').hasAttribute("data-disabled")));
    await selector.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/${viewport.name}.png`, fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.name} layout overflow`);
    await page.getByRole("textbox").first().fill("Renamed synthetic archive");
    await Promise.all([
      page.waitForResponse(response => response.url().includes("projects.update") && response.status() === 200),
      page.getByRole("button", { name: "Save settings", exact: true }).click(),
    ]);
    await page.getByText("Settings saved", { exact: true }).last().waitFor();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].modelName, "gemini-4-argon");
    assert.equal(saves[0].name, "Renamed synthetic archive");
    for (const field of ["systemPrompt", "pass2Prompt", "glossary", "jsonSchema", "pipelineType", "temperature", "maxTokens"]) assert.deepEqual(saves[0][field], baseline[field], `${field} changed during model selection`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await selector.waitFor();
    assert.equal(await selector.innerText(), "Gemini 4 Argon — retired");
    await page.getByRole("button", { name: "Advanced settings", exact: true }).click();
    await selector.scrollIntoViewIfNeeded();
    await selector.click();
    await page.getByRole("option", { name: "Gemini 3.1 Pro — Most accurate", exact: true }).click();
    assert.equal(await page.getByRole("note").count(), 0);
    for (const slider of await sliders.all()) assert.ok(await slider.evaluate(element => !element.closest('[data-slot="slider"]').hasAttribute("data-disabled")));
    assert.equal(saves.length, 1, "Explicitly selecting a current model remains unsaved until Save settings.");
    await selector.click();
    assert.equal(await page.getByRole("option", { name: /Argon/ }).count(), 0);
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    assert.deepEqual(apiFailures, []);
    evidence.push({ viewport: viewport.name, retiredLabelShown: true, argonNotSelectable: true, savedArgonPreservedAcrossRenameAndReload: true, currentModelsSelectable: true, inactiveControlsExplained: true, savePayloadPreservesCollection: true, noHorizontalOverflow: true, browserErrors: errors });
    await context.close();
  }
  await writeFile(`${output}/results.json`, JSON.stringify({ passed: true, scope: "Real dev preview UI with synthetic intercepted API responses; no authentication, database, or storage changes.", evidence }, null, 2) + "\n");
  console.log(`PASS: Retired Argon desktop/mobile label, no selectable Argon, saved-model preservation and explicit replacement. Evidence: ${output}`);
} finally {
  await browser.close();
}
