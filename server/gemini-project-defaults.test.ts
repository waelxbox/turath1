import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InsertProject } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import type { ChatMessage } from "./onboardingChat";
import { DEFAULT_DOCUMENT_MODEL, NEW_GEMINI_MODELS } from "../shared/geminiModels";

// Every database/inference boundary is synthetic. Even the actual createProject
// helper below uses a mocked postgres constructor and mocked Drizzle insert chain.
const mocks = vi.hoisted(() => {
  const returning = vi.fn();
  const values = vi.fn(() => ({ returning }));
  const insert = vi.fn(() => ({ values }));
  return {
    createProject: vi.fn(),
    getProjectsByUserId: vi.fn(),
    getDb: vi.fn(),
    invokeLLM: vi.fn(),
    fetch: vi.fn(),
    postgres: vi.fn(() => ({})),
    drizzle: vi.fn(() => ({ insert })),
    insert,
    values,
    returning,
  };
});

vi.mock("postgres", () => ({ default: mocks.postgres }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: mocks.drizzle }));
vi.mock("./_core/env", () => ({
  ENV: {
    appId: "",
    cookieSecret: "",
    databaseUrl: "",
    oAuthServerUrl: "",
    ownerOpenId: "",
    isProduction: false,
    forgeApiUrl: "",
    forgeApiKey: "",
    googleAiApiKey: "",
    visualArchivesEnabled: false,
    visualArchivesMemoryEnabled: false,
  },
}));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.invokeLLM }));
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  createProject: mocks.createProject,
  getProjectsByUserId: mocks.getProjectsByUserId,
  getDb: mocks.getDb,
}));

import { appRouter } from "./routers";
import { generateConfigFromChat } from "./onboardingChat";

const EXACT_DEFAULT = "gemini-3.1-pro-preview";
const user = {
  id: 91_001,
  openId: "synthetic-project-defaults-user",
  email: "synthetic-researcher@example.test",
  name: "Synthetic Researcher",
  loginMethod: "google",
  role: "user",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  lastSignedIn: new Date("2026-01-01T00:00:00Z"),
} as NonNullable<TrpcContext["user"]>;

function context(authenticated = true): TrpcContext {
  return {
    user: authenticated ? user : null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: vi.fn() } as unknown as TrpcContext["res"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createProject.mockReset().mockResolvedValue({ id: 92_001 });
  mocks.getProjectsByUserId.mockReset();
  mocks.getDb.mockReset().mockImplementation(() => {
    throw new Error("Unexpected database access outside the synthetic insert test");
  });
  mocks.invokeLLM.mockReset().mockImplementation(() => {
    throw new Error("Unexpected inference request: no synthetic response queued");
  });
  mocks.fetch.mockReset().mockImplementation(() => {
    throw new Error("Real network requests are forbidden in these tests");
  });
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  try {
    expect(mocks.fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe("authenticated projects.create default", () => {
  it.each([
    { name: "Synthetic English archive", description: "Synthetic collection description" },
    { name: "أرشيف تجريبي" },
  ])("passes the exact document model for $name and returns the synthetic project", async input => {
    const project = {
      id: 92_001,
      userId: user.id,
      ...input,
      description: input.description ?? null,
      status: "onboarding",
      modelName: EXACT_DEFAULT,
    };
    mocks.getProjectsByUserId.mockResolvedValue([project]);

    const result = await appRouter.createCaller(context()).projects.create(input);

    expect(mocks.createProject).toHaveBeenCalledTimes(1);
    expect(mocks.createProject).toHaveBeenCalledWith({
      userId: user.id,
      name: input.name,
      description: input.description ?? null,
      modelName: EXACT_DEFAULT,
      status: "onboarding",
    });
    expect(mocks.getProjectsByUserId).toHaveBeenCalledTimes(1);
    expect(mocks.getProjectsByUserId).toHaveBeenCalledWith(user.id);
    expect(mocks.createProject.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getProjectsByUserId.mock.invocationCallOrder[0],
    );
    expect(result).toEqual(project);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.invokeLLM).not.toHaveBeenCalled();
  });

  it("denies an unauthenticated create before any database write or lookup", async () => {
    await expect(
      appRouter.createCaller(context(false)).projects.create({ name: "Synthetic denied project" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.getProjectsByUserId).not.toHaveBeenCalled();
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.invokeLLM).not.toHaveBeenCalled();
  });
});

describe("actual db.createProject with a fake insert chain", () => {
  beforeEach(() => {
    // The constructor is mocked; this intentionally invalid synthetic URL never
    // leaves the process and is not a real DB credential or connection.
    vi.stubEnv("SUPABASE_DATABASE_URL", "postgres://synthetic.invalid/synthetic-only");
    mocks.returning.mockReset().mockResolvedValue([{ id: 93_001 }]);
  });

  it.each([
    { label: "missing model", model: {}, expected: EXACT_DEFAULT },
    { label: "undefined model", model: { modelName: undefined }, expected: EXACT_DEFAULT },
    { label: "null model", model: { modelName: null }, expected: EXACT_DEFAULT },
    { label: "explicit empty string", model: { modelName: "" }, expected: "" },
    { label: "explicit legacy model", model: { modelName: "gemini-2.5-flash" }, expected: "gemini-2.5-flash" },
    { label: "explicit current model", model: { modelName: EXACT_DEFAULT }, expected: EXACT_DEFAULT },
    { label: "explicit saved Argon model", model: { modelName: "gemini-4-argon" }, expected: "gemini-4-argon" },
    { label: "explicit opt-in 3.8 model", model: { modelName: "gemini-3.8-flash" }, expected: "gemini-3.8-flash" },
  ])("defaults only nullish values: $label", async ({ model, expected }) => {
    const actualDb = await vi.importActual<typeof import("./db")>("./db");
    const input = {
      userId: user.id,
      name: "Synthetic insert-only project",
      description: "Preserve this synthetic description",
      status: "onboarding",
      ...model,
    } as InsertProject;
    const snapshot = { ...input };

    const result = await actualDb.createProject(input);

    expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledWith({ ...input, modelName: expected });
    expect(mocks.returning).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ id: 93_001 });
    expect(input).toEqual(snapshot);
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});

const schema = {
  transcription: {
    type: "string",
    description: "Original synthetic manuscript text, preserving line breaks.",
    nullable: false,
    displayHint: "long_text",
  },
  english_translation: {
    type: "string",
    description: "Faithful English translation of the synthetic manuscript.",
    nullable: true,
    displayHint: "long_text",
  },
  sender: {
    type: "string",
    description: "Synthetic sender, transliterated into Latin script.",
    nullable: true,
    displayHint: "short_text",
  },
  keywords: {
    type: "array",
    description: "Synthetic archival keywords in English.",
    nullable: true,
    displayHint: "tag_list",
  },
};
const glossary = {
  "المخلص": "The devoted/sincere, a closing signature",
  "Cie": "Compagnie, an abbreviation in the synthetic collection",
  "[illegible]": "Use this marker for text that cannot be read",
};
const promptFields = {
  pipelineType: "two_pass",
  systemPrompt: "Transcribe this synthetic collection verbatim in its original language. Preserve all line breaks and never translate.",
  pass2Prompt: "Extract transcription, english_translation, sender, and keywords. Use flat arrays of strings. Output the extracted information as a JSON object.",
  reasoning: "Synthetic collection requires faithful transcription and searchable metadata.",
};
const conversations: Array<{ language: string; messages: ChatMessage[] }> = [
  {
    language: "English",
    messages: [
      { role: "user", content: "This synthetic archive contains handwritten English letters. Keep sender and keywords.", imageUrls: ["https://images.invalid/synthetic-english.png"] },
      { role: "assistant", content: "We will preserve the original transcription and extract your requested fields." },
      { role: "user", content: "Please generate the collection configuration now." },
    ],
  },
  {
    language: "Arabic",
    messages: [
      { role: "user", content: "هذا أرشيف تجريبي لرسائل عربية مكتوبة بخط اليد. أريد اسم المرسل والكلمات المفتاحية.", imageUrls: ["https://images.invalid/synthetic-arabic.png"] },
      { role: "assistant", content: "سنحافظ على النص الأصلي ونستخرج الحقول المطلوبة." },
      { role: "user", content: "أنشئ إعدادات المجموعة الآن دون تغيير لغة النص." },
    ],
  },
];

function response(content: string) {
  return { choices: [{ message: { role: "assistant", content } }] };
}

// generateConfigFromChat has exactly three calls: prompts, schema, glossary.
// Cross-validation is local post-processing, not a fourth inference request.
function queueGeneration(prompt: string, schemaRaw = JSON.stringify(schema), glossaryRaw = JSON.stringify(glossary)) {
  mocks.invokeLLM
    .mockResolvedValueOnce(response(prompt))
    .mockResolvedValueOnce(response(schemaRaw))
    .mockResolvedValueOnce(response(glossaryRaw));
}

function expectGenerationSequence(messages: ChatMessage[]) {
  expect(mocks.invokeLLM).toHaveBeenCalledTimes(3);
  const requests = mocks.invokeLLM.mock.calls.map(([request]) => request);
  expect(requests[0].messages[0].content).toContain("You are an expert AI system designer for TURATH");
  expect(requests[0].messages[0].content).toContain(`- modelName: "${EXACT_DEFAULT}"`);
  expect(requests[1].messages[0].content).toContain("You are an expert metadata schema designer for TURATH");
  expect(requests[2].messages[0].content).toContain("You are a domain expert helping build");
  for (const request of requests) {
    // Changing the generated document config must not override the internal LLM
    // request model: it remains omitted, allowing the existing helper default.
    expect(Object.keys(request)).toEqual(["messages"]);
    expect(request).not.toHaveProperty("model");
    expect(request).not.toHaveProperty("modelName");
    const userContent = request.messages[1].content;
    const text = typeof userContent === "string" ? userContent : userContent[0].text;
    for (const message of messages) expect(text).toContain(message.content);
    expect(text).toContain("[attached 1 image(s)]");
  }
  expect(requests[1].messages[1].content).toEqual([
    expect.objectContaining({ type: "text" }),
    { type: "image_url", image_url: { url: messages[0].imageUrls![0], detail: "high" } },
  ]);
  expect(mocks.createProject).not.toHaveBeenCalled();
  expect(mocks.getDb).not.toHaveBeenCalled();
}

function expectedConfig(fields: {
  pipelineType: string;
  systemPrompt: string;
  pass2Prompt: string | undefined;
  reasoning: string;
} = promptFields) {
  return {
    ...fields,
    modelName: EXACT_DEFAULT,
    jsonSchema: schema,
    glossary,
    postProcessing: [{ type: "illegible_marker", field: "full_arabic_transcription", marker: "[غير مقروء]" }],
    outputFormats: ["json", "csv"],
  };
}

const generatedModels = [
  { label: "missing", model: {} },
  { label: "null", model: { modelName: null } },
  { label: "empty", model: { modelName: "" } },
  { label: "whitespace", model: { modelName: "  " } },
  { label: "incorrect", model: { modelName: "not-a-real-model" } },
  { label: "incorrect 3.1 alias", model: { modelName: "gemini-3.1-pro" } },
  { label: "legacy 2.5 Flash", model: { modelName: "gemini-2.5-flash" } },
  { label: "legacy 2.5 Pro", model: { modelName: "gemini-2.5-pro" } },
  { label: "legacy 3 Flash", model: { modelName: "gemini-3-flash-preview" } },
  { label: "Argon", model: { modelName: "gemini-4-argon" } },
  { label: "3.8 Flash", model: { modelName: "gemini-3.8-flash" } },
  { label: "exact default", model: { modelName: EXACT_DEFAULT } },
];

describe.each(conversations)("new conversational configuration: $language", ({ messages }) => {
  it.each(generatedModels)("normalizes $label to the exact default while preserving other generated fields", async ({ model }) => {
    const snapshot = JSON.stringify(messages);
    queueGeneration(JSON.stringify({ ...promptFields, ...model }));

    const config = await generateConfigFromChat(messages);

    expect(config).toEqual(expectedConfig());
    expect(config.modelName).toBe("gemini-3.1-pro-preview");
    expect(JSON.stringify(messages)).toBe(snapshot);
    expectGenerationSequence(messages);
  });

  it.each([
    { label: "non-JSON text", raw: "This is deliberately not JSON." },
    { label: "truncated JSON", raw: '{"pipelineType":"two_pass",' },
    { label: "invalid balanced JSON", raw: '{"modelName": broken}' },
  ])("uses the exact default after malformed prompt JSON: $label", async ({ raw }) => {
    queueGeneration(raw);

    const config = await generateConfigFromChat(messages);

    expect(config).toEqual(expectedConfig({
      pipelineType: "two_pass",
      systemPrompt: "",
      pass2Prompt: undefined,
      reasoning: "Parse error, using defaults.",
    }));
    expectGenerationSequence(messages);
  });
});

describe("conversational parsing and non-model configuration boundaries", () => {
  it.each([
    { label: "markdown-fenced JSON", wrap: (raw: string) => `\`\`\`json\n${raw}\n\`\`\`` },
    { label: "JSON with surrounding prose", wrap: (raw: string) => `Synthetic preface\n${raw}\nSynthetic afterword` },
  ])("recovers $label, then normalizes only the model", async ({ wrap }) => {
    const messages = conversations[0].messages;
    queueGeneration(wrap(JSON.stringify({ ...promptFields, modelName: "gemini-4-argon" })));
    expect(await generateConfigFromChat(messages)).toEqual(expectedConfig());
    expectGenerationSequence(messages);
  });

  it("preserves a generated single-pass pipeline rather than forcing two-pass", async () => {
    const messages = conversations[0].messages;
    const fields = { ...promptFields, pipelineType: "single_pass" };
    queueGeneration(JSON.stringify({ ...fields, modelName: "gemini-3.8-flash" }));
    expect(await generateConfigFromChat(messages)).toEqual(expectedConfig(fields));
    expectGenerationSequence(messages);
  });

  it("retains the document default when prompt, schema, and glossary all require parse fallbacks", async () => {
    const messages = conversations[1].messages;
    queueGeneration("not JSON", "not schema JSON", "not glossary JSON");
    const config = await generateConfigFromChat(messages);
    expect(config.modelName).toBe(EXACT_DEFAULT);
    expect(config.pipelineType).toBe("two_pass");
    expect(config.systemPrompt).toBe("");
    expect(config.pass2Prompt).toBeUndefined();
    expect(config.reasoning).toBe("Parse error, using defaults.");
    expect(config.jsonSchema).toMatchObject({
      transcription: { type: "string", nullable: false, displayHint: "long_text" },
      english_translation: { type: "string", nullable: true, displayHint: "long_text" },
    });
    expect(config.glossary).toEqual({});
    expect(config.outputFormats).toEqual(["json", "csv"]);
    expectGenerationSequence(messages);
  });
});

function source(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

describe("static scope guards: no migration of saved or unrelated defaults", () => {
  it("exports the exact new-project document default", () => {
    expect(DEFAULT_DOCUMENT_MODEL).toBe(EXACT_DEFAULT);
    expect(source("../shared/geminiModels.ts")).toContain('export const DEFAULT_DOCUMENT_MODEL = "gemini-3.1-pro-preview"');
  });

  it("keeps the schema column default at Gemini 2.5 Flash", () => {
    expect(source("../drizzle/schema.ts")).toMatch(
      /modelName:\s*varchar\("modelName",\s*\{\s*length:\s*128\s*\}\)\.default\("gemini-2\.5-flash"\)\.notNull\(\)/,
    );
    expect(source("../drizzle/schema.ts")).not.toContain("DEFAULT_DOCUMENT_MODEL");
  });

  it("keeps the demo seed on its explicit Gemini 2.5 Flash model", () => {
    const demo = source("./demoSeed.ts");
    const configStart = demo.indexOf("const DEMO_PROJECT_CONFIG = {");
    expect(configStart).toBeGreaterThanOrEqual(0);
    expect(demo.slice(configStart)).toMatch(/modelName:\s*"gemini-2\.5-flash"/);
    expect(demo).toContain("modelName: DEMO_PROJECT_CONFIG.modelName");
    expect(demo).not.toContain("DEFAULT_DOCUMENT_MODEL");
  });

  it("keeps the internal invokeLLM payload fallback at Gemini 2.5 Flash", () => {
    const llm = source("./_core/llm.ts");
    expect(llm).toMatch(/model:\s*model\s*\?\?\s*"gemini-2\.5-flash"/);
    expect(llm).not.toContain("DEFAULT_DOCUMENT_MODEL");
  });

  it("keeps sample-based onboarding normalization at Gemini 3.1 Pro Preview", () => {
    expect(source("./onboardingAgent.ts")).toMatch(
      /if\s*\(config\.modelName\s*!==\s*"gemini-3\.1-pro-preview"\)\s*\{\s*config\.modelName\s*=\s*"gemini-3\.1-pro-preview";/,
    );
  });

  it("uses only a nullish settings initialization fallback, preserving explicit saved model IDs", () => {
    const settings = source("../client/src/pages/project/ProjectSettings.tsx");
    expect(settings).toMatch(/useState\(project\.modelName\s*\?\?\s*DEFAULT_DOCUMENT_MODEL\)/);
    expect(settings).not.toMatch(/project\.modelName\s*\|\|/);
    expect(settings).not.toMatch(/useState\(\s*DEFAULT_DOCUMENT_MODEL\s*\)/);
  });

  it("does not offer Argon as a SelectItem while retaining its saved-model display", () => {
    const settings = source("../client/src/pages/project/ProjectSettings.tsx");
    const selectItems = settings.match(/<SelectItem\b[^>]*>/gs) ?? [];
    expect(selectItems.length).toBeGreaterThan(0);
    for (const item of selectItems) expect(item).not.toMatch(/GEMINI_ARGON_MODEL_ID|gemini-4-argon|Argon/i);
    expect(NEW_GEMINI_MODELS.some(model => (model.id as string) === "gemini-4-argon")).toBe(false);
    expect(settings).toContain("modelName === GEMINI_ARGON_MODEL_ID");
    expect(settings).toContain("<SelectValue>{isArgon ? GEMINI_ARGON_LABEL : undefined}</SelectValue>");
  });

  it("does not force a saved model when onboarding activates a project", () => {
    const onboarding = source("../client/src/pages/Onboarding.tsx");
    expect(onboarding).toMatch(/modelName:\s*project\.modelName\s*\?\?\s*DEFAULT_DOCUMENT_MODEL/);
    expect(onboarding).not.toMatch(/modelName:\s*project\.modelName\s*\|\|/);
  });
});
