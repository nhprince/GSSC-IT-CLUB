import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import authSchema from "../migrations/0002_better_auth_core.sql?raw";
import authorizationSchema from "../migrations/0003_club_authorization_audit.sql?raw";
import { createAuth } from "../app/lib/auth.server";
import {
  assignPermission,
  assignRole,
  hasPermission,
  isPlatformOwner,
  recordAuditEvent,
  revokePermission,
} from "../app/lib/authorization.server";

const now = new Date().toISOString();

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

async function insertUser(id: string, email: string) {
  await getDb().prepare(
    `INSERT OR IGNORE INTO "user"
      (id, name, email, emailVerified, createdAt, updatedAt)
     VALUES (?, ?, ?, 1, ?, ?)`,
  )
    .bind(id, id, email, Date.now(), Date.now())
    .run();
}

beforeAll(async () => {
  await getDb().exec(authSchema);
  await getDb().exec(authorizationSchema);
  await insertUser("test-owner", "owner@example.test");
  await insertUser("test-executive", "executive@example.test");
  await insertUser("test-member", "member@example.test");

  await getDb()
    .prepare(
      `INSERT OR IGNORE INTO platform_owners
        (singleton, user_id, assignment_reason)
       VALUES (1, 'test-owner', 'Local synthetic test fixture')`,
    )
    .run();
});

describe("Better Auth configuration", () => {
  it("does not initialize when required secrets or D1 are unavailable", () => {
    expect(createAuth({} as CloudflareEnvironment)).toBeNull();
  });

  it("does not expose public account registration", async () => {
    const auth = createAuth({
      DB: getDb(),
      BETTER_AUTH_SECRET: "local-test-secret-not-for-deployment-123456789",
      BETTER_AUTH_URL: "http://localhost:5173",
    } as CloudflareEnvironment);

    expect(auth).not.toBeNull();

    const response = await auth!.handler(
      new Request("http://localhost:5173/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:5173",
        },
        body: JSON.stringify({
          name: "Uninvited User",
          email: "uninvited@example.test",
          password: "not-a-real-password-123",
        }),
      }),
    );

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });
});

describe("club authorization", () => {
  it("recognizes the permanent Platform Owner as the root authority", async () => {
    expect(await isPlatformOwner(getDb(), "test-owner")).toBe(true);
    expect(await hasPermission(getDb(), "test-owner", "platform.owner.manage")).toBe(true);
    expect(await hasPermission(getDb(), "test-owner", "cms.publish")).toBe(true);
  });

  it("inherits CMS editing but not publication from the CMS Editor role", async () => {
    await getDb()
      .prepare(
        `INSERT INTO user_role_assignments
          (id, user_id, role_key, scope_type, valid_from, grant_reason)
         VALUES (?, 'test-member', 'cms_editor', 'global', ?, 'Synthetic test grant')`,
      )
      .bind("test-cms-role", now)
      .run();

    expect(await hasPermission(getDb(), "test-member", "cms.edit")).toBe(true);
    expect(await hasPermission(getDb(), "test-member", "cms.publish")).toBe(false);
  });

  it("allows delegated operational roles but protects executive authority", async () => {
    await getDb()
      .prepare(
        `INSERT INTO user_role_assignments
          (id, user_id, role_key, scope_type, valid_from, grant_reason)
         VALUES (?, 'test-executive', 'executive_vice_president', 'global', ?, 'Synthetic test fixture')`,
      )
      .bind("test-vp-role", now)
      .run();

    const assignmentId = await assignRole(
      getDb(),
      "test-executive",
      "test-member",
      "attendance_in_charge",
      { reason: "Assigned to coordinate a training session" },
    );

    expect(await hasPermission(getDb(), "test-member", "attendance.mark")).toBe(true);

    await expect(
      assignRole(getDb(), "test-executive", "test-member", "executive_president", {
        reason: "Attempt to change executive authority",
      }),
    ).rejects.toThrow(/Platform Owner/);

    expect(assignmentId).toBeTruthy();
  });

  it("reserves public publishing and poll approval for executive assignments", async () => {
    await expect(
      assignPermission(getDb(), "test-owner", "test-member", "cms.publish", {
        reason: "Editors must not publish public CMS content",
      }),
    ).rejects.toThrow(/reserved for/);

    await expect(
      assignPermission(getDb(), "test-owner", "test-member", "polls.approve", {
        reason: "Poll approval remains with the executives",
      }),
    ).rejects.toThrow(/reserved for/);

    expect(await hasPermission(getDb(), "test-member", "cms.publish")).toBe(false);
    expect(await hasPermission(getDb(), "test-member", "polls.approve")).toBe(false);
  });

  it("prevents ordinary database operations from replacing or deleting the Platform Owner", async () => {
    await expect(
      getDb()
        .prepare("UPDATE platform_owners SET user_id = 'test-member' WHERE singleton = 1")
        .run(),
    ).rejects.toThrow(/break-glass/);

    await expect(
      getDb().prepare("DELETE FROM platform_owners WHERE singleton = 1").run(),
    ).rejects.toThrow(/break-glass/);

    expect(await isPlatformOwner(getDb(), "test-owner")).toBe(true);
    expect(await isPlatformOwner(getDb(), "test-member")).toBe(false);
  });

  it("enforces scope boundaries and permission expiry", async () => {
    await getDb()
      .prepare(
        `INSERT INTO user_permission_assignments
          (id, user_id, permission_key, scope_type, scope_id, valid_from, valid_until, assigned_by_user_id, grant_reason)
         VALUES (?, 'test-member', 'tasks.manage', 'project', 'project-a', ?, ?, 'test-owner', 'Synthetic scoped test grant')`,
      )
      .bind(
        "test-scoped-permission",
        new Date(Date.now() - 60_000).toISOString(),
        new Date(Date.now() - 1_000).toISOString(),
      )
      .run();

    expect(
      await hasPermission(getDb(), "test-member", "tasks.manage", {
        type: "project",
        id: "project-a",
      }),
    ).toBe(false);

    await assignPermission(
      getDb(),
      "test-owner",
      "test-member",
      "tasks.manage",
      {
        scope: { type: "project", id: "project-b" },
        reason: "Project B delivery support",
      },
    );

    expect(
      await hasPermission(getDb(), "test-member", "tasks.manage", {
        type: "project",
        id: "project-b",
      }),
    ).toBe(true);
    expect(
      await hasPermission(getDb(), "test-member", "tasks.manage", {
        type: "project",
        id: "project-c",
      }),
    ).toBe(false);
  });

  it("revokes a delegated permission and writes a permanent audit event", async () => {
    const id = await assignPermission(
      getDb(),
      "test-owner",
      "test-member",
      "notices.manage",
      { reason: "Temporary event notice responsibility" },
    );

    expect(await hasPermission(getDb(), "test-member", "notices.manage")).toBe(true);

    await revokePermission(getDb(), "test-owner", id, "Event duty ended");

    expect(await hasPermission(getDb(), "test-member", "notices.manage")).toBe(false);

    const audit = await getDb()
      .prepare(
        "SELECT event_key FROM audit_events WHERE target_id = ? ORDER BY created_at",
      )
      .bind(id)
      .all<{ event_key: string }>();

    expect(audit.results).toHaveLength(2);
    expect(audit.results.map((entry) => entry.event_key).sort()).toEqual([
      "authorization.permission.assigned",
      "authorization.permission.revoked",
    ].sort());
  });

  it("does not permit audit history to be updated or deleted", async () => {
    await recordAuditEvent(getDb(), {
      actorUserId: "test-owner",
      eventKey: "test.audit.append-only",
      targetType: "test",
      targetId: "append-only",
      reason: "Verifying database guard",
    });

    await expect(
      getDb()
        .prepare("UPDATE audit_events SET reason = 'tampered' WHERE target_id = 'append-only'")
        .run(),
    ).rejects.toThrow(/append-only/);

    await expect(
      getDb().prepare("DELETE FROM audit_events WHERE target_id = 'append-only'").run(),
    ).rejects.toThrow(/append-only/);
  });
});
