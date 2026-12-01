export type ClubScopeType = "committee" | "project" | "event" | "module";

export interface ClubScope {
  type: ClubScopeType;
  id: string;
}

export interface AssignmentScope {
  type: "global" | ClubScopeType;
  id?: string | null;
}

export class AuthorizationError extends Error {
  readonly status = 403;

  constructor(message = "You do not have permission to perform this action.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

function scopePredicate(scope?: ClubScope) {
  return scope
    ? {
        sql: "(scope_type = 'global' OR (scope_type = ? AND scope_id = ?))",
        values: [scope.type, scope.id] as const,
      }
    : {
        sql: "scope_type = 'global'",
        values: [] as const,
      };
}

export async function isPlatformOwner(db: D1Database, userId: string) {
  const owner = await db
    .prepare("SELECT 1 AS allowed FROM platform_owners WHERE user_id = ? LIMIT 1")
    .bind(userId)
    .first<{ allowed: number }>();

  return owner !== null;
}

/**
 * Server-side authorization is authoritative. Global grants apply everywhere;
 * scoped grants only apply to the matching committee, project, event or module.
 */
export async function hasPermission(
  db: D1Database,
  userId: string,
  permissionKey: string,
  scope?: ClubScope,
): Promise<boolean> {
  if (await isPlatformOwner(db, userId)) {
    return true;
  }

  const now = new Date().toISOString();
  const predicate = scopePredicate(scope);

  const direct = await db
    .prepare(
      `SELECT 1 AS allowed
       FROM user_permission_assignments
       WHERE user_id = ?
         AND permission_key = ?
         AND revoked_at IS NULL
         AND valid_from <= ?
         AND (valid_until IS NULL OR valid_until > ?)
         AND ${predicate.sql}
       LIMIT 1`,
    )
    .bind(userId, permissionKey, now, now, ...predicate.values)
    .first<{ allowed: number }>();

  if (direct) return true;

  const inherited = await db
    .prepare(
      `SELECT 1 AS allowed
       FROM user_role_assignments AS assignment
       INNER JOIN role_permissions AS grant
         ON grant.role_key = assignment.role_key
       WHERE assignment.user_id = ?
         AND grant.permission_key = ?
         AND assignment.revoked_at IS NULL
         AND assignment.valid_from <= ?
         AND (assignment.valid_until IS NULL OR assignment.valid_until > ?)
         AND ${predicate.sql}
       LIMIT 1`,
    )
    .bind(userId, permissionKey, now, now, ...predicate.values)
    .first<{ allowed: number }>();

  return inherited !== null;
}

export async function requirePermission(
  db: D1Database,
  userId: string,
  permissionKey: string,
  scope?: ClubScope,
) {
  if (!(await hasPermission(db, userId, permissionKey, scope))) {
    throw new AuthorizationError();
  }
}

export interface AuditEventInput {
  actorUserId?: string | null;
  eventKey: string;
  targetType: string;
  targetId?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEvent(db: D1Database, input: AuditEventInput) {
  if (input.reason !== undefined && input.reason !== null && input.reason.trim().length === 0) {
    throw new Error("An audit reason cannot be blank.");
  }

  await db
    .prepare(
      `INSERT INTO audit_events
        (id, actor_user_id, event_key, target_type, target_id, reason, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      input.actorUserId ?? null,
      input.eventKey,
      input.targetType,
      input.targetId ?? null,
      input.reason?.trim() ?? null,
      JSON.stringify(input.metadata ?? {}),
    )
    .run();
}

function validateAssignmentScope(scope: AssignmentScope) {
  if (scope.type === "global" && scope.id) {
    throw new Error("Global assignments cannot have a scope ID.");
  }
  if (scope.type !== "global" && !scope.id?.trim()) {
    throw new Error("A scope ID is required for non-global assignments.");
  }
}

async function requireDelegationAuthority(
  db: D1Database,
  actorUserId: string,
  ownerOnly = false,
) {
  if (await isPlatformOwner(db, actorUserId)) return;
  if (ownerOnly) {
    throw new AuthorizationError("Only the Platform Owner can grant or revoke executive/platform-root authority.");
  }
  await requirePermission(db, actorUserId, "roles.delegate");
}

/**
 * Grant a scoped or time-limited role. Executive roles are protected and may
 * only be assigned through the Platform Owner's controlled bootstrap process.
 */
export async function assignRole(
  db: D1Database,
  actorUserId: string,
  targetUserId: string,
  roleKey: string,
  options: {
    scope?: AssignmentScope;
    validFrom?: string;
    validUntil?: string | null;
    reason: string;
  },
) {
  if (!options.reason.trim()) {
    throw new Error("A reason is required for every authority assignment.");
  }

  const protectedRole = roleKey.startsWith("executive_") || roleKey.startsWith("platform_");
  await requireDelegationAuthority(db, actorUserId, protectedRole);

  const scope = options.scope ?? { type: "global" as const };
  validateAssignmentScope(scope);

  if (options.validUntil && options.validUntil <= (options.validFrom ?? new Date().toISOString())) {
    throw new Error("An assignment expiry must be later than its start time.");
  }

  const id = crypto.randomUUID();
  const validFrom = options.validFrom ?? new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO user_role_assignments
          (id, user_id, role_key, scope_type, scope_id, valid_from, valid_until, assigned_by_user_id, grant_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        targetUserId,
        roleKey,
        scope.type,
        scope.id ?? null,
        validFrom,
        options.validUntil ?? null,
        actorUserId,
        options.reason.trim(),
      ),
    db
      .prepare(
        `INSERT INTO audit_events
          (id, actor_user_id, event_key, target_type, target_id, reason, metadata_json)
         VALUES (?, ?, 'authorization.role.assigned', 'user_role_assignment', ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        id,
        options.reason.trim(),
        JSON.stringify({ targetUserId, roleKey, scope, validFrom, validUntil: options.validUntil ?? null }),
      ),
  ]);

  return id;
}

/**
 * Grant an individual permission. Technical platform permissions are owner-only;
 * executives may delegate club-operational permissions within the approved policy.
 */
export async function assignPermission(
  db: D1Database,
  actorUserId: string,
  targetUserId: string,
  permissionKey: string,
  options: {
    scope?: AssignmentScope;
    validFrom?: string;
    validUntil?: string | null;
    reason: string;
  },
) {
  if (!options.reason.trim()) {
    throw new Error("A reason is required for every permission assignment.");
  }

  // These are executive approval gates, not ordinary delegated capabilities.
  // The president/vice-president role grants them directly; editors and poll
  // drafters must never receive these through an individual permission grant.
  if (permissionKey === "cms.publish" || permissionKey === "polls.approve") {
    throw new AuthorizationError(
      `The permission "${permissionKey}" is reserved for the Platform Owner and executive assignments.`,
    );
  }

  const platformPermission = permissionKey.startsWith("platform.");
  await requireDelegationAuthority(db, actorUserId, platformPermission);

  const scope = options.scope ?? { type: "global" as const };
  validateAssignmentScope(scope);

  if (options.validUntil && options.validUntil <= (options.validFrom ?? new Date().toISOString())) {
    throw new Error("A permission expiry must be later than its start time.");
  }

  const id = crypto.randomUUID();
  const validFrom = options.validFrom ?? new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO user_permission_assignments
          (id, user_id, permission_key, scope_type, scope_id, valid_from, valid_until, assigned_by_user_id, grant_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        targetUserId,
        permissionKey,
        scope.type,
        scope.id ?? null,
        validFrom,
        options.validUntil ?? null,
        actorUserId,
        options.reason.trim(),
      ),
    db
      .prepare(
        `INSERT INTO audit_events
          (id, actor_user_id, event_key, target_type, target_id, reason, metadata_json)
         VALUES (?, ?, 'authorization.permission.assigned', 'user_permission_assignment', ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        id,
        options.reason.trim(),
        JSON.stringify({ targetUserId, permissionKey, scope, validFrom, validUntil: options.validUntil ?? null }),
      ),
  ]);

  return id;
}

export async function revokeRole(
  db: D1Database,
  actorUserId: string,
  assignmentId: string,
  reason: string,
) {
  if (!reason.trim()) {
    throw new Error("A reason is required when revoking authority.");
  }

  const assignment = await db
    .prepare("SELECT role_key FROM user_role_assignments WHERE id = ? AND revoked_at IS NULL")
    .bind(assignmentId)
    .first<{ role_key: string }>();

  if (!assignment) return false;

  const protectedRole = assignment.role_key.startsWith("executive_") || assignment.role_key.startsWith("platform_");
  await requireDelegationAuthority(db, actorUserId, protectedRole);

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE user_role_assignments
         SET revoked_at = ?
         WHERE id = ? AND revoked_at IS NULL`,
      )
      .bind(now, assignmentId),
    db
      .prepare(
        `INSERT INTO audit_events
          (id, actor_user_id, event_key, target_type, target_id, reason, metadata_json)
         SELECT ?, ?, 'authorization.role.revoked', 'user_role_assignment', ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM user_role_assignments WHERE id = ? AND revoked_at = ?
         )`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        assignmentId,
        reason.trim(),
        JSON.stringify({ roleKey: assignment.role_key }),
        assignmentId,
        now,
      ),
  ]);

  return true;
}

export async function revokePermission(
  db: D1Database,
  actorUserId: string,
  assignmentId: string,
  reason: string,
) {
  if (!reason.trim()) {
    throw new Error("A reason is required when revoking a permission.");
  }

  const assignment = await db
    .prepare("SELECT permission_key FROM user_permission_assignments WHERE id = ? AND revoked_at IS NULL")
    .bind(assignmentId)
    .first<{ permission_key: string }>();

  if (!assignment) return false;

  await requireDelegationAuthority(db, actorUserId, assignment.permission_key.startsWith("platform."));

  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE user_permission_assignments
         SET revoked_at = ?
         WHERE id = ? AND revoked_at IS NULL`,
      )
      .bind(now, assignmentId),
    db
      .prepare(
        `INSERT INTO audit_events
          (id, actor_user_id, event_key, target_type, target_id, reason, metadata_json)
         SELECT ?, ?, 'authorization.permission.revoked', 'user_permission_assignment', ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM user_permission_assignments WHERE id = ? AND revoked_at = ?
         )`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        assignmentId,
        reason.trim(),
        JSON.stringify({ permissionKey: assignment.permission_key }),
        assignmentId,
        now,
      ),
  ]);

  return true;
}
