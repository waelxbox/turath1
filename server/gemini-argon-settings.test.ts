import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { GEMINI_ARGON_MODEL_ID } from "../shared/experimentalModels";

const mocks = vi.hoisted(() => ({
  role: vi.fn(async () => "owner" as string | null),
  get: vi.fn(),
  update: vi.fn(async () => undefined),
}));
vi.mock("./db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getProjectRole: mocks.role, getProjectById: mocks.get, updateProject: mocks.update };
});
import { appRouter } from "./routers";

const collection = { id: 700001, modelName: "gemini-3.1-pro-preview", systemPrompt: "Preserve this collection prompt", pass2Prompt: "Preserve this translation prompt", glossary: { Nadir: "Preferred spelling" }, jsonSchema: { transcription: { type: "string" } }, pipelineType: "two_pass", temperature: 0.15, maxTokens: 4096 };
function context(): TrpcContext {
  return {
    user: { id: 1, openId: "synthetic-user", email: "synthetic@example.invalid", name: "Synthetic user", role: "user", loginMethod: "google", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(), stripeCustomerId: null, plan: "free", documentQuotaUsed: 0 },
    req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.role.mockResolvedValue("owner");
  mocks.get.mockResolvedValue({ ...collection, modelName: GEMINI_ARGON_MODEL_ID });
});
describe("Argon project settings authorization and preservation", () => {
  it("accepts a model-only update without passing any new defaults or collection fields to the database", async () => {
    const result = await appRouter.createCaller(context()).projects.update({ id: collection.id, modelName: GEMINI_ARGON_MODEL_ID });
    expect(mocks.update).toHaveBeenCalledWith(collection.id, 1, { modelName: GEMINI_ARGON_MODEL_ID });
    expect(result.modelName).toBe(GEMINI_ARGON_MODEL_ID);
  });
  it("preserves the exact prompt, glossary, schema, pass count, and saved advanced values in a full settings save", async () => {
    await appRouter.createCaller(context()).projects.update({ ...collection, modelName: GEMINI_ARGON_MODEL_ID });
    const { id, ...expected } = { ...collection, modelName: GEMINI_ARGON_MODEL_ID };
    expect(mocks.update).toHaveBeenCalledWith(id, 1, expected);
  });
  it("keeps a saved Argon model when only the project name is changed", async () => {
    const result = await appRouter.createCaller(context()).projects.update({ id: collection.id, name: "Renamed synthetic archive" });
    expect(mocks.update).toHaveBeenCalledWith(collection.id, 1, { name: "Renamed synthetic archive" });
    expect(mocks.update.mock.calls[0][2]).not.toHaveProperty("modelName");
    expect(result.modelName).toBe(GEMINI_ARGON_MODEL_ID);
  });
  it("does not let a viewer change the transcription model", async () => {
    mocks.role.mockResolvedValueOnce("viewer");
    await expect(appRouter.createCaller(context()).projects.update({ id: collection.id, modelName: GEMINI_ARGON_MODEL_ID })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
