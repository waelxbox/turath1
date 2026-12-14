import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { projects, users, projectMembers, projectInvites } from "../drizzle/schema";
import { eq } from "drizzle-orm";

// Never allow this writable regression suite to connect to Supabase, even if
// production credentials are inherited by the test process.
const fixture = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("postgres", () => ({ default: vi.fn(() => ({})) }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: vi.fn(() => fixture.db) }));
let database: PGlite;

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createContext(user: AuthenticatedUser): TrpcContext {
  return {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

const ownerUser: AuthenticatedUser = {
  id: 9990,
  openId: "test-owner-members",
  email: "owner-test@turath.io",
  name: "Test Owner",
  loginMethod: "google",
  role: "user",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

const editorUser: AuthenticatedUser = {
  id: 9991,
  openId: "test-editor-members",
  email: "editor-test@turath.io",
  name: "Test Editor",
  loginMethod: "google",
  role: "user",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

const viewerUser: AuthenticatedUser = {
  id: 9992,
  openId: "test-viewer-members",
  email: "viewer-test@turath.io",
  name: "Test Viewer",
  loginMethod: "google",
  role: "user",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

let testProjectId: number;

describe("members router", () => {
  beforeAll(async () => {
    database = new PGlite();
    fixture.db = drizzle(database);
    vi.stubEnv("SUPABASE_DATABASE_URL", "postgres://synthetic.invalid/local-members-fixture");
    // Disposable fixture tables only; no schema file or migration is changed.
    await database.exec(`
      create type role as enum ('user', 'admin');
      create type plan as enum ('free', 'pro', 'team', 'enterprise');
      create type project_status as enum ('onboarding', 'validating', 'active', 'archived');
      create type pipeline_type as enum ('single_pass', 'two_pass');
      create type member_role as enum ('owner', 'editor', 'viewer');
      create type invite_status as enum ('pending', 'accepted', 'expired');
      create table users (
        id serial primary key, "openId" varchar(64) not null unique, name text, email varchar(320),
        "loginMethod" varchar(64), role role not null default 'user', "stripeCustomerId" varchar(255),
        plan plan not null default 'free', "documentQuotaUsed" int not null default 0,
        "createdAt" timestamp not null default now(), "updatedAt" timestamp not null default now(),
        "lastSignedIn" timestamp not null default now()
      );
      create table projects (
        id serial primary key, "userId" int not null references users(id) on delete cascade,
        name varchar(255) not null, description text, status project_status not null default 'onboarding',
        "modelProvider" varchar(64) not null default 'gemini', "modelName" varchar(128) not null default 'gemini-2.5-flash',
        "pipelineType" pipeline_type not null default 'single_pass', temperature real not null default 0.1,
        "maxTokens" int not null default 4096, "systemPrompt" text, "pass2Prompt" text,
        "jsonSchema" jsonb, glossary jsonb, "postProcessing" jsonb, "outputFormats" jsonb, "onboardingReasoning" text,
        "createdAt" timestamp not null default now(), "updatedAt" timestamp not null default now()
      );
      create table project_members (
        id serial primary key, "projectId" int not null references projects(id) on delete cascade,
        "userId" int not null references users(id) on delete cascade,
        role member_role not null default 'viewer', "addedAt" timestamp not null default now()
      );
      create table project_invites (
        id serial primary key, "projectId" int not null references projects(id) on delete cascade,
        "invitedByUserId" int not null references users(id) on delete cascade, email varchar(320) not null,
        role member_role not null default 'editor', token varchar(64) not null unique,
        status invite_status not null default 'pending', "createdAt" timestamp not null default now(),
        "expiresAt" timestamp not null
      );
    `);
    const db = await getDb();
    if (!db) throw new Error("DB not available");

    // Create test users
    await db.insert(users).values([
      { id: ownerUser.id, openId: ownerUser.openId, email: ownerUser.email, name: ownerUser.name, loginMethod: "google" },
      { id: editorUser.id, openId: editorUser.openId, email: editorUser.email, name: editorUser.name, loginMethod: "google" },
      { id: viewerUser.id, openId: viewerUser.openId, email: viewerUser.email, name: viewerUser.name, loginMethod: "google" },
    ]).onConflictDoNothing();

    // Create test project owned by ownerUser
    const [proj] = await db.insert(projects).values({
      userId: ownerUser.id,
      name: "Test Members Project",
      status: "active",
    }).returning();
    testProjectId = proj.id;
  }, 30_000);

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    // Cleanup
    if (testProjectId) {
      await db.delete(projectInvites).where(eq(projectInvites.projectId, testProjectId));
      await db.delete(projectMembers).where(eq(projectMembers.projectId, testProjectId));
      await db.delete(projects).where(eq(projects.id, testProjectId));
    }
    await db.delete(users).where(eq(users.id, ownerUser.id));
    await db.delete(users).where(eq(users.id, editorUser.id));
    await db.delete(users).where(eq(users.id, viewerUser.id));
    await database?.close();
    vi.unstubAllEnvs();
  });

  it("owner can list members (initially empty)", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.currentUserRole).toBe("owner");
    expect(result.members).toHaveLength(0);
    expect(result.invites).toHaveLength(0);
  });

  it("owner can invite an existing user (auto-accepts)", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const result = await caller.members.invite({
      projectId: testProjectId,
      email: editorUser.email!,
      role: "editor",
    });
    expect(result.autoAccepted).toBe(true);
  });

  it("invited user now appears in members list", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.members).toHaveLength(1);
    expect(result.members[0].userEmail).toBe(editorUser.email);
    expect(result.members[0].role).toBe("editor");
  });

  it("editor can view members list", async () => {
    const caller = appRouter.createCaller(createContext(editorUser));
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.currentUserRole).toBe("editor");
    expect(result.members.length).toBeGreaterThanOrEqual(1);
  });

  it("non-member cannot view members list", async () => {
    const caller = appRouter.createCaller(createContext(viewerUser));
    await expect(caller.members.list({ projectId: testProjectId })).rejects.toThrow();
  });

  it("owner can update member role", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    await caller.members.updateRole({ projectId: testProjectId, userId: editorUser.id, role: "viewer" });
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.members[0].role).toBe("viewer");
  });

  it("editor (now viewer) cannot invite", async () => {
    const caller = appRouter.createCaller(createContext(editorUser));
    await expect(
      caller.members.invite({ projectId: testProjectId, email: "someone@test.com", role: "viewer" })
    ).rejects.toThrow(/Only the project owner/);
  });

  it("owner can invite a non-existing user (creates pending invite)", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const result = await caller.members.invite({
      projectId: testProjectId,
      email: "newperson@example.com",
      role: "editor",
    });
    expect(result.autoAccepted).toBe(false);
    expect(result.invite.status).toBe("pending");
  });

  it("pending invite appears in list", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.invites.length).toBeGreaterThanOrEqual(1);
    expect(result.invites.some(i => i.email === "newperson@example.com")).toBe(true);
  });

  it("owner can cancel a pending invite", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    const { invites } = await caller.members.list({ projectId: testProjectId });
    const pendingInvite = invites.find(i => i.email === "newperson@example.com");
    expect(pendingInvite).toBeDefined();
    await caller.members.cancelInvite({ projectId: testProjectId, inviteId: pendingInvite!.id });
    const after = await caller.members.list({ projectId: testProjectId });
    expect(after.invites.some(i => i.email === "newperson@example.com")).toBe(false);
  });

  it("owner can remove a member", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    await caller.members.remove({ projectId: testProjectId, userId: editorUser.id });
    const result = await caller.members.list({ projectId: testProjectId });
    expect(result.members).toHaveLength(0);
  });

  it("duplicate invite throws conflict error", async () => {
    const caller = appRouter.createCaller(createContext(ownerUser));
    // Re-invite editor
    await caller.members.invite({ projectId: testProjectId, email: editorUser.email!, role: "editor" });
    // Try again
    await expect(
      caller.members.invite({ projectId: testProjectId, email: editorUser.email!, role: "editor" })
    ).rejects.toThrow(/already has access/);
  });

  it("member can leave a project", async () => {
    const caller = appRouter.createCaller(createContext(editorUser));
    await caller.members.leave({ projectId: testProjectId });
    // Verify they're gone
    const ownerCaller = appRouter.createCaller(createContext(ownerUser));
    const result = await ownerCaller.members.list({ projectId: testProjectId });
    expect(result.members.find(m => m.userId === editorUser.id)).toBeUndefined();
  });
});
