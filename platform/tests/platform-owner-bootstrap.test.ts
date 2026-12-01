import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  assertBootstrapEnvironment,
  completePlatformOwnerBootstrap,
  issuePlatformOwnerBootstrapChallenge,
  PlatformOwnerBootstrapError,
} from "../app/lib/platform-owner-bootstrap.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function createVerifiedCredential(email: string) {
  const userId = crypto.randomUUID();
  const now = Date.now();

  await getDb().prepare(
    `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
     VALUES (?, 'Synthetic Bootstrap User', ?, 1, ?, ?)`,
  ).bind(userId, email, now, now).run();

  await getDb().prepare(
    `INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
     VALUES (?, ?, 'credential', ?, 'synthetic-test-hash-not-a-real-password', ?, ?)`,
  ).bind(crypto.randomUUID(), email, userId, now, now).run();

  return userId;
}

async function createUnverifiedCredential(email: string) {
  const userId = crypto.randomUUID();
  const now = Date.now();

  await getDb().prepare(
    `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
     VALUES (?, 'Unverified Synthetic User', ?, 0, ?, ?)`,
  ).bind(userId, email, now, now).run();

  await getDb().prepare(
    `INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
     VALUES (?, ?, 'credential', ?, 'synthetic-test-hash-not-a-real-password', ?, ?)`,
  ).bind(crypto.randomUUID(), email, userId, now, now).run();

  return userId;
}

async function issueChallenge(label: string, now: Date) {
  const token = `${label}-${crypto.randomUUID()}`;
  const digest = await sha256(token);
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  const result = await issuePlatformOwnerBootstrapChallenge(getDb(), {
    environment: "preview",
    configuredEnvironment: "preview",
    challengeSha256: digest,
    operator: "synthetic-operator",
    reason: `Synthetic test challenge: ${label}`,
    issuedAt,
    expiresAt,
  });
  return { digest, ...result };
}

describe("Platform Owner bootstrap", () => {
  beforeAll(async () => {
    const owner = await getDb()
      .prepare("SELECT 1 AS present FROM platform_owners LIMIT 1")
      .first();
    if (owner) throw new Error("Platform Owner tests require an empty synthetic D1 fixture.");
  });

  it("fails closed for a wrong or ambiguous environment", () => {
    expect(() => assertBootstrapEnvironment("production", "preview")).toThrow(
      PlatformOwnerBootstrapError,
    );
    expect(() => assertBootstrapEnvironment("preview", undefined)).toThrow(
      PlatformOwnerBootstrapError,
    );
    expect(() => assertBootstrapEnvironment("preview", "preview")).not.toThrow();
  });

  it("rejects an unverified account and an account without a credential", async () => {
    const now = new Date("2026-12-01T10:00:00.000Z");
    const challenge = await issueChallenge("identity-gates", now);
    const unverifiedId = await createUnverifiedCredential(
      `unverified-${crypto.randomUUID()}@example.test`,
    );

    await expect(
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: unverifiedId,
        email: (
          await getDb().prepare('SELECT email FROM "user" WHERE id = ?').bind(unverifiedId)
            .first<{ email: string }>()
        )!.email,
        operator: "synthetic-operator",
        reason: "Unverified account must never become root",
        now: now.toISOString(),
      }),
    ).rejects.toThrow(/email address has not been verified/i);

    const missingCredentialId = crypto.randomUUID();
    const missingCredentialEmail = `no-credential-${crypto.randomUUID()}@example.test`;
    await getDb().prepare(
      `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES (?, 'No Credential Synthetic User', ?, 1, ?, ?)`,
    ).bind(missingCredentialId, missingCredentialEmail, Date.now(), Date.now()).run();

    await expect(
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: missingCredentialId,
        email: missingCredentialEmail,
        operator: "synthetic-operator",
        reason: "Missing credential must never become root",
        now: now.toISOString(),
      }),
    ).rejects.toThrow(/no password credential/i);

    const expiredAt = new Date(now.getTime() + 16 * 60 * 1000).toISOString();
    await expect(
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: missingCredentialId,
        email: missingCredentialEmail,
        operator: "synthetic-operator",
        reason: "Expired challenge must fail",
        now: expiredAt,
      }),
    ).rejects.toThrow(/missing, expired, revoked, or already consumed/i);
  });

  it("rolls back owner creation and challenge consumption when the audit write fails", async () => {
    const now = new Date("2026-12-01T10:30:00.000Z");
    const challenge = await issueChallenge("audit-rollback", now);
    const email = `audit-rollback-${crypto.randomUUID()}@example.test`;
    const userId = await createVerifiedCredential(email);

    await getDb().prepare(
      `CREATE TRIGGER bootstrap_test_reject_completion_audit
       BEFORE INSERT ON audit_events
       WHEN NEW.event_key = 'platform_owner.bootstrap_completed'
       BEGIN
         SELECT RAISE(ABORT, 'synthetic owner audit failure');
       END`,
    ).run();

    try {
      await expect(
        completePlatformOwnerBootstrap(getDb(), {
          environment: "preview",
          configuredEnvironment: "preview",
          challengeSha256: challenge.digest,
          userId,
          email,
          operator: "synthetic-operator",
          reason: "Synthetic rollback verification",
          now: now.toISOString(),
        }),
      ).rejects.toThrow(/synthetic owner audit failure/i);
    } finally {
      await getDb()
        .prepare("DROP TRIGGER IF EXISTS bootstrap_test_reject_completion_audit")
        .run();
    }

    const owner = await getDb()
      .prepare("SELECT user_id FROM platform_owners LIMIT 1")
      .first();
    const challengeRow = await getDb()
      .prepare(
        "SELECT consumed_at FROM platform_owner_bootstrap_challenges WHERE id = ?",
      )
      .bind(challenge.challengeId)
      .first<{ consumed_at: string | null }>();

    expect(owner).toBeNull();
    expect(challengeRow?.consumed_at).toBeNull();
  });

  it("assigns one owner exactly once under concurrent attempts and audits the operator", async () => {
    const now = new Date("2026-12-01T11:00:00.000Z");
    const challenge = await issueChallenge("concurrent-attempt", now);
    const firstEmail = `first-${crypto.randomUUID()}@example.test`;
    const secondEmail = `second-${crypto.randomUUID()}@example.test`;
    const [firstUserId, secondUserId] = await Promise.all([
      createVerifiedCredential(firstEmail),
      createVerifiedCredential(secondEmail),
    ]);

    const attempts = await Promise.allSettled([
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: firstUserId,
        email: firstEmail,
        operator: "synthetic-operator",
        reason: "First concurrent synthetic bootstrap",
        now: now.toISOString(),
      }),
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: secondUserId,
        email: secondEmail,
        operator: "synthetic-operator",
        reason: "Second concurrent synthetic bootstrap",
        now: now.toISOString(),
      }),
    ]);

    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === "rejected")).toHaveLength(1);

    const owner = await getDb()
      .prepare("SELECT user_id, assignment_reason FROM platform_owners")
      .first<{ user_id: string; assignment_reason: string }>();
    expect([firstUserId, secondUserId]).toContain(owner?.user_id);
    expect(owner?.assignment_reason).toContain("bootstrap-challenge:");

    const challengeRow = await getDb()
      .prepare(
        `SELECT consumed_at, consumed_by_user_id, revoked_at
         FROM platform_owner_bootstrap_challenges WHERE id = ?`,
      )
      .bind(challenge.challengeId)
      .first<{
        consumed_at: string | null;
        consumed_by_user_id: string | null;
        revoked_at: string | null;
      }>();
    expect(challengeRow?.consumed_at).toBe(now.toISOString());
    expect(challengeRow?.consumed_by_user_id).toBe(owner?.user_id);
    expect(challengeRow?.revoked_at).toBeNull();

    const audit = await getDb()
      .prepare(
        `SELECT actor_user_id, actor_label, event_key, target_id, reason
         FROM audit_events
         WHERE event_key = 'platform_owner.bootstrap_completed'`,
      )
      .first<{
        actor_user_id: string | null;
        actor_label: string;
        event_key: string;
        target_id: string;
        reason: string;
      }>();
    expect(audit).toMatchObject({
      actor_user_id: null,
      actor_label: "synthetic-operator",
      event_key: "platform_owner.bootstrap_completed",
      target_id: owner?.user_id,
    });

    await expect(
      completePlatformOwnerBootstrap(getDb(), {
        environment: "preview",
        configuredEnvironment: "preview",
        challengeSha256: challenge.digest,
        userId: owner!.user_id,
        email: owner!.user_id === firstUserId ? firstEmail : secondEmail,
        operator: "synthetic-operator",
        reason: "Second run must be denied",
        now: new Date(now.getTime() + 1000).toISOString(),
      }),
    ).rejects.toThrow(/already exists|missing, expired, revoked, or already consumed/i);

    const ownerCount = await getDb()
      .prepare("SELECT COUNT(*) AS count FROM platform_owners")
      .first<{ count: number }>();
    const completionCount = await getDb()
      .prepare(
        "SELECT COUNT(*) AS count FROM audit_events WHERE event_key = 'platform_owner.bootstrap_completed'",
      )
      .first<{ count: number }>();
    expect(ownerCount?.count).toBe(1);
    expect(completionCount?.count).toBe(1);
  });
});
