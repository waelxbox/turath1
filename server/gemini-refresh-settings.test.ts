import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { NEW_GEMINI_MODELS } from "../shared/geminiModels";

const mocks = vi.hoisted(() => ({ role: vi.fn(), get: vi.fn(), update: vi.fn() }));
vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getProjectRole: mocks.role, getProjectById: mocks.get, updateProject: mocks.update };
});
import { appRouter } from "./routers";

const collection = { id: 700001, modelName: "gemini-3.1-pro-preview", systemPrompt: "Saved collection prompt", pass2Prompt: "Saved translation prompt", glossary: { Nadir: "Preferred spelling" }, jsonSchema: { transcription: { type: "string" } }, pipelineType: "two_pass" as const, temperature: 0.15, maxTokens: 4096 };
function context(): TrpcContext {
  return {
    user: { id: 1, openId: "synthetic-user", email: "synthetic@example.invalid", name: "Synthetic reviewer", role: "user", loginMethod: "google", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(), stripeCustomerId: null, plan: "free", documentQuotaUsed: 0 },
    req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.role.mockResolvedValue("owner");
  mocks.update.mockResolvedValue(undefined);
  mocks.get.mockResolvedValue(collection);
});
describe.each(NEW_GEMINI_MODELS)("$id settings", ({ id: modelName }) => {
  it("accepts a model-only update with no replacement defaults or collection fields", async () => {
    await appRouter.createCaller(context()).projects.update({ id: collection.id, modelName });
    expect(mocks.update).toHaveBeenCalledWith(collection.id, 1, { modelName });
  });
  it("preserves all collection and advanced fields on full save", async () => {
    const saved = { ...collection, modelName };
    await appRouter.createCaller(context()).projects.update(saved);
    const { id, ...fields } = saved;
    expect(mocks.update).toHaveBeenCalledWith(id, 1, fields);
  });
  it("denies viewer updates before database writes", async () => {
    mocks.role.mockResolvedValue("viewer");
    await expect(appRouter.createCaller(context()).projects.update({ id: collection.id, modelName })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
