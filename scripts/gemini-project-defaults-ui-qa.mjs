import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.GEMINI_QA_BASE ?? "http://127.0.0.1:3000";
const output = process.env.GEMINI_QA_OUTPUT ?? "/tmp/turath-gemini-project-defaults-qa";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ ...(existsSync("/usr/bin/chromium") ? { executablePath: "/usr/bin/chromium" } : { channel: "chrome" }), headless: true });
const evidence = [];
const cases = [
  { name: "new-project-manual-skip", model: "gemini-3.1-pro-preview", expected: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", skip: true },
  { name: "legacy-manual-skip", model: "gemini-2.5-flash", expected: "gemini-2.5-flash", label: "Gemini 2.5 Flash", skip: true },
  { name: "missing-model-manual-skip", model: null, expected: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", skip: true },
  { name: "missing-model-settings-fallback", model: null, expected: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro" },
  { name: "existing-38-preserved", model: "gemini-3.8-flash", expected: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
];
try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 1000 }, { name: "mobile", width: 390, height: 844 }]) {
    for (const scenario of cases) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      const errors = [];
      const failures = [];
      const saves = [];
      page.on("pageerror", error => errors.push(error.message));
      const project = { id: 700001, userId: 1, name: "Synthetic collection — default model QA", description: "Synthetic browser fixture only", archiveMode: "document_transcription", status: scenario.skip ? "onboarding" : "active", _memberRole: "owner", modelName: scenario.model, pipelineType: "two_pass", systemPrompt: "Preserve all original spellings.", pass2Prompt: "Translate and extract the saved fields.", glossary: { Nadir: "Preferred spelling" }, jsonSchema: { transcription: { type: "string" } }, temperature: 0.15, maxTokens: 4096 };
      const baseline = structuredClone(project);
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(base).origin) return route.abort();
        if (!url.pathname.includes("/api/trpc/")) return route.fallback();
        try {
          const endpoints = decodeURIComponent(url.pathname.split("/api/trpc/")[1]).split(",");
          const raw = route.request().postData() ?? url.searchParams.get("input");
          const inputs = raw ? JSON.parse(raw) : {};
          const body = [];
          for (const [i, endpoint] of endpoints.entries()) {
            const input = inputs[i]?.json ?? inputs.json ?? {};
            let data;
            if (endpoint === "auth.me") data = { id: 1, name: "Synthetic reviewer", email: "synthetic@example.invalid", role: "user" };
            else if (endpoint === "projects.get") data = project;
            else if (endpoint === "projects.stats") data = { total: 0, reviewed: 0, needsReview: 0, flagged: 0, processing: 0, pending: 0, errors: 0 };
            else if (endpoint === "members.list") data = { members: [], invites: [], myRole: "owner" };
            else if (endpoint === "projects.update") { saves.push(input); Object.assign(project, input); data = project; }
            else throw new Error(`Unexpected API call: ${endpoint}`);
            body.push({ result: { data: { json: data } } });
          }
          await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        } catch (error) { failures.push(error.message); await route.abort(); }
      });
      await page.goto(`${base}/projects/700001/${scenario.skip ? "onboarding" : "settings"}`, { waitUntil: "domcontentloaded" });
      if (scenario.skip) {
        const skip = page.getByRole("button", { name: "Skip — configure manually", exact: true });
        await skip.waitFor();
        assert.equal(saves.length, 0, "Loading onboarding must not write a project.");
        await Promise.all([
          page.waitForResponse(response => response.url().includes("projects.update") && response.status() === 200),
          skip.click(),
        ]);
        await page.waitForURL("**/projects/700001/settings");
        assert.equal(saves.length, 1);
        assert.deepEqual(saves[0], { id: 700001, status: "active", modelName: scenario.expected });
      }
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      const selector = page.getByRole("combobox", { name: "AI model", exact: true });
      await selector.waitFor();
      assert.ok((await selector.innerText()).includes(scenario.label));
      assert.equal(saves.length, scenario.skip ? 1 : 0, "Opening settings must not auto-save a model.");
      await selector.click();
      assert.equal(await page.getByRole("option", { name: /Argon/ }).count(), 0);
      await page.getByRole("option", { name: "Gemini 3.8 Flash", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Horizontal overflow");
      await page.screenshot({ path: `${output}/${viewport.name}-${scenario.name}.png`, fullPage: true });
      await Promise.all([
        page.waitForResponse(response => response.url().includes("projects.update") && response.status() === 200),
        page.getByRole("button", { name: "Save settings", exact: true }).click(),
      ]);
      await page.getByText("Settings saved", { exact: true }).last().waitFor();
      assert.equal(saves.at(-1).modelName, scenario.expected);
      for (const field of ["systemPrompt", "pass2Prompt", "glossary", "jsonSchema", "pipelineType", "temperature", "maxTokens"]) assert.deepEqual(saves.at(-1)[field], baseline[field], field);
      assert.deepEqual(errors, []);
      assert.deepEqual(failures, []);
      evidence.push({ viewport: viewport.name, scenario: scenario.name, expectedModel: scenario.expected, modelPreserved: true, argonAbsent: true, flash38StillSelectable: true, noAutomaticSave: true, noErrorsOrOverflow: true });
      await context.close();
      console.log(`PASS ${viewport.name}: ${scenario.name}`);
    }
  }
  await writeFile(`${output}/results.json`, JSON.stringify({ passed: true, scope: "Intercepted synthetic project/API responses only; no archive, authentication, provider or database mutations.", evidence }, null, 2) + "\n");
} finally { await browser.close(); }
