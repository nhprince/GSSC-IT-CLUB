export class PlatformOwnerBootstrapError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "PlatformOwnerBootstrapError";
  }
}

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${label} must contain between 1 and ${maxLength} characters.`);
  }
  return normalized;
}

export function assertBootstrapEnvironment(
  selectedEnvironment: string,
  configuredEnvironment: string | undefined,
) {
  if (selectedEnvironment !== "preview" || configuredEnvironment !== selectedEnvironment) {
    throw new PlatformOwnerBootstrapError(
      "Platform Owner bootstrap is restricted to the explicitly selected preview environment. The configured environment does not match.",
    );
  }
}

function validateChallengeHash(hash: string) {
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error("The bootstrap challenge digest is invalid.");
  }
}

export interface IssuePlatformOwnerChallengeInput {
  environment: string;
  configuredEnvironment?: string;
  challengeSha256: string;
  operator: string;
  reason: string;
  issuedAt: string;
  expiresAt: string;
}

export async function issuePlatformOwnerBootstrapChallenge(
  db: D1Database,
  input: IssuePlatformOwnerChallengeInput,
) {
  assertBootstrapEnvironment(input.environment, input.configuredEnvironment);
  validateChallengeHash(input.challengeSha256);
  const operator = requiredText(input.operator, "Operator", 120);
  const reason = requiredText(input.reason, "Reason", 200);
  const issuedAt = new Date(input.issuedAt);
  const expiresAt = new Date(input.expiresAt);

  if (
    Number.isNaN(issuedAt.getTime()) ||
    Number.isNaN(expiresAt.getTime()) ||
    expiresAt.getTime() <= issuedAt.getTime() ||
    expiresAt.getTime() - issuedAt.getTime() > 30 * 60 * 1000
  ) {
    throw new Error("A bootstrap challenge must expire within 30 minutes.");
  }

  const id = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(
      `UPDATE platform_owner_bootstrap_challenges
       SET revoked_at = ?, revoke_reason = ?
       WHERE environment_name = ?
         AND consumed_at IS NULL
         AND revoked_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM platform_owners)`,
    ).bind(
      issuedAt.toISOString(),
      "Superseded by a newly issued operator challenge",
      input.environment,
    ),
    db.prepare(
      `INSERT INTO platform_owner_bootstrap_challenges (
         id, environment_name, challenge_sha256, issued_by_operator,
         issued_at, expires_at
       )
       SELECT ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM platform_owners)`,
    ).bind(
      id,
      input.environment,
      input.challengeSha256,
      operator,
      issuedAt.toISOString(),
      expiresAt.toISOString(),
    ),
    db.prepare(
      `INSERT INTO audit_events (
         id, actor_user_id, actor_label, event_key, target_type,
         target_id, reason, metadata_json
       )
       SELECT ?, NULL, ?, 'platform_owner.bootstrap_challenge_issued',
              'platform_owner_bootstrap_challenge', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM platform_owner_bootstrap_challenges
         WHERE id = ? AND challenge_sha256 = ?
       )`,
    ).bind(
      crypto.randomUUID(),
      operator,
      id,
      reason,
      JSON.stringify({ environment: input.environment, expiresAt: expiresAt.toISOString() }),
      id,
      input.challengeSha256,
    ),
  ]);

  if (results[1]?.meta?.changes !== 1 || results[2]?.meta?.changes !== 1) {
    throw new PlatformOwnerBootstrapError(
      "A Platform Owner already exists, or a bootstrap challenge could not be issued.",
    );
  }

  return { challengeId: id, expiresAt: expiresAt.toISOString() };
}

export interface CompletePlatformOwnerBootstrapInput {
  environment: string;
  configuredEnvironment?: string;
  challengeSha256: string;
  userId: string;
  email: string;
  operator: string;
  reason: string;
  now: string;
}

export async function completePlatformOwnerBootstrap(
  db: D1Database,
  input: CompletePlatformOwnerBootstrapInput,
) {
  assertBootstrapEnvironment(input.environment, input.configuredEnvironment);
  validateChallengeHash(input.challengeSha256);
  const userId = requiredText(input.userId, "User ID", 128);
  const email = requiredText(input.email, "Email", 254).toLowerCase();
  const operator = requiredText(input.operator, "Operator", 120);
  const reason = requiredText(input.reason, "Reason", 300);
  const now = new Date(input.now);

  if (Number.isNaN(now.getTime())) {
    throw new Error("The bootstrap timestamp is invalid.");
  }

  const nowIso = now.toISOString();
  const challenge = await db.prepare(
    `SELECT id
     FROM platform_owner_bootstrap_challenges
     WHERE environment_name = ?
       AND challenge_sha256 = ?
       AND consumed_at IS NULL
       AND revoked_at IS NULL
       AND expires_at > ?
     LIMIT 1`,
  ).bind(input.environment, input.challengeSha256, nowIso)
    .first<{ id: string }>();

  if (!challenge) {
    throw new PlatformOwnerBootstrapError(
      "The bootstrap challenge is missing, expired, revoked, or already consumed.",
    );
  }

  const user = await db.prepare(
    `SELECT id, email, emailVerified
     FROM "user"
     WHERE id = ? AND lower(email) = lower(?)
     LIMIT 1`,
  ).bind(userId, email)
    .first<{ id: string; email: string; emailVerified: number }>();

  if (!user || user.emailVerified !== 1) {
    throw new PlatformOwnerBootstrapError(
      "The selected account does not exist or its email address has not been verified.",
    );
  }

  const credential = await db.prepare(
    `SELECT 1 AS present
     FROM account
     WHERE userId = ? AND providerId = 'credential'
       AND password IS NOT NULL AND length(password) > 0
     LIMIT 1`,
  ).bind(userId)
    .first<{ present: number }>();

  if (!credential) {
    throw new PlatformOwnerBootstrapError(
      "The selected verified account has no password credential.",
    );
  }

  const assignmentReason = `${reason} [bootstrap-challenge:${challenge.id}]`;
  const ownerAuditId = crypto.randomUUID();

  const results = await db.batch([
    db.prepare(
      `INSERT INTO platform_owners (
         singleton, user_id, assigned_at, assigned_by_user_id, assignment_reason
       )
       SELECT 1, ?, ?, NULL, ?
       WHERE NOT EXISTS (SELECT 1 FROM platform_owners)
         AND EXISTS (
           SELECT 1 FROM platform_owner_bootstrap_challenges
           WHERE id = ?
             AND environment_name = ?
             AND challenge_sha256 = ?
             AND consumed_at IS NULL
             AND revoked_at IS NULL
             AND expires_at > ?
         )
         AND EXISTS (
           SELECT 1 FROM "user"
           WHERE id = ? AND lower(email) = lower(?) AND emailVerified = 1
         )
         AND EXISTS (
           SELECT 1 FROM account
           WHERE userId = ? AND providerId = 'credential'
             AND password IS NOT NULL AND length(password) > 0
         )`,
    ).bind(
      userId,
      nowIso,
      assignmentReason,
      challenge.id,
      input.environment,
      input.challengeSha256,
      nowIso,
      userId,
      email,
      userId,
    ),
    db.prepare(
      `UPDATE platform_owner_bootstrap_challenges
       SET consumed_at = ?, consumed_by_user_id = ?
       WHERE id = ?
         AND environment_name = ?
         AND challenge_sha256 = ?
         AND consumed_at IS NULL
         AND revoked_at IS NULL
         AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM platform_owners
           WHERE user_id = ? AND assigned_at = ? AND assignment_reason = ?
         )`,
    ).bind(
      nowIso,
      userId,
      challenge.id,
      input.environment,
      input.challengeSha256,
      nowIso,
      userId,
      nowIso,
      assignmentReason,
    ),
    db.prepare(
      `INSERT INTO audit_events (
         id, actor_user_id, actor_label, event_key, target_type,
         target_id, reason, metadata_json
       )
       SELECT ?, NULL, ?, 'platform_owner.bootstrap_completed',
              'platform_owner', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM platform_owners
         WHERE user_id = ? AND assigned_at = ? AND assignment_reason = ?
       )
         AND EXISTS (
           SELECT 1 FROM platform_owner_bootstrap_challenges
           WHERE id = ? AND consumed_at = ? AND consumed_by_user_id = ?
         )`,
    ).bind(
      ownerAuditId,
      operator,
      userId,
      reason,
      JSON.stringify({ environment: input.environment, challengeId: challenge.id }),
      userId,
      nowIso,
      assignmentReason,
      challenge.id,
      nowIso,
      userId,
    ),
  ]);

  if (
    results[0]?.meta?.changes !== 1 ||
    results[1]?.meta?.changes !== 1 ||
    results[2]?.meta?.changes !== 1
  ) {
    throw new PlatformOwnerBootstrapError(
      "Platform Owner bootstrap did not complete. The owner may already exist or the challenge changed; no partial bootstrap was accepted.",
    );
  }

  return { userId, challengeId: challenge.id, assignedAt: nowIso };
}
