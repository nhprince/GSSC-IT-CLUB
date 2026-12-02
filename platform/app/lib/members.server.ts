import {
  requirePermission,
} from "./authorization.server";
import {
  MEMBER_STATUSES,
  type MemberStatus,
} from "./members.shared";

export { MEMBER_STATUSES } from "./members.shared";
export type { MemberStatus } from "./members.shared";
export type MemberSourceType =
  | "manual"
  | "csv"
  | "approved_application"
  | "other";

export class MemberNotFoundError extends Error {
  readonly status = 404;

  constructor() {
    super("The requested member record does not exist.");
    this.name = "MemberNotFoundError";
  }
}

export class MemberConflictError extends Error {
  readonly status = 409;

  constructor(message = "The member record changed. Reload it and try again.") {
    super(message);
    this.name = "MemberConflictError";
  }
}

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${label} must contain between 1 and ${maxLength} characters.`);
  }
  return normalized;
}

function optionalText(value: string | null | undefined, label: string, maxLength: number) {
  if (value === undefined || value === null || value.trim() === "") return null;
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new Error(`${label} must not exceed ${maxLength} characters.`);
  }
  return normalized;
}

function validateStatus(value: string): asserts value is MemberStatus {
  if (!(MEMBER_STATUSES as readonly string[]).includes(value)) {
    throw new Error("Invalid membership status.");
  }
}

export interface CreateClubMemberInput {
  memberNumber: string;
  displayName: string;
  department?: string | null;
  academicSession?: string | null;
  membershipStatus: MemberStatus;
  joinedAt?: string;
  sourceType?: MemberSourceType;
  sourceReference?: string | null;
  sourceBatchId?: string | null;
  reason: string;
}

/**
 * Creates a canonical membership record, its initial lifecycle event, and its
 * audit event in one D1 batch. Application receipt or payment state must never
 * call this service as a substitute for a final admission decision.
 */
export async function createClubMember(
  db: D1Database,
  actorUserId: string,
  input: CreateClubMemberInput,
) {
  await requirePermission(db, actorUserId, "members.manage");

  const reason = requiredText(input.reason, "Reason", 500);
  const displayName = requiredText(input.displayName, "Display name", 120);
  const memberNumber = requiredText(input.memberNumber, "Member number", 24).toUpperCase();

  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(memberNumber)) {
    throw new Error("Member number may contain only letters, numbers, and hyphens.");
  }

  validateStatus(input.membershipStatus);

  const department = optionalText(input.department, "Department", 80);
  const academicSession = optionalText(input.academicSession, "Academic session", 40);
  const sourceType = input.sourceType ?? "manual";
  const sourceReference = optionalText(input.sourceReference, "Source reference", 160);
  const sourceBatchId = optionalText(input.sourceBatchId, "Source batch ID", 128);

  if (!["manual", "csv", "approved_application", "other"].includes(sourceType)) {
    throw new Error("Invalid member source type.");
  }

  if (sourceType === "csv" && !sourceBatchId) {
    throw new Error("CSV-created members require a committed import batch.");
  }
  if (sourceType !== "csv" && sourceBatchId) {
    throw new Error("Only CSV-created members may reference an import batch.");
  }
  if (sourceType === "approved_application") {
    throw new Error(
      "Approved-application activation is unavailable until the admission workflow verifies an approved decision.",
    );
  }

  if (sourceType === "csv") {
    const batch = await db
      .prepare(
        "SELECT source_kind, status FROM member_import_batches WHERE id = ? LIMIT 1",
      )
      .bind(sourceBatchId)
      .first<{ source_kind: string; status: string }>();

    if (!batch || batch.source_kind !== "csv" || batch.status !== "committed") {
      throw new Error("The referenced CSV import batch is not committed.");
    }
  }

  const now = new Date().toISOString();
  let joinedAt = now;
  if (input.joinedAt) {
    const parsed = new Date(input.joinedAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Joined date must be a valid ISO-compatible date.");
    }
    joinedAt = parsed.toISOString();
  }

  const id = crypto.randomUUID();
  const statusEventId = crypto.randomUUID();
  const auditEventId = crypto.randomUUID();
  const changeSource =
    sourceType === "csv" ? "csv" : sourceType === "manual" ? "manual" : "system";

  await db.batch([
    db
      .prepare(
        `INSERT INTO club_members (
          id, member_number, display_name, department, academic_session,
          membership_status, joined_at, status_changed_at, created_at, updated_at,
          created_by_user_id, updated_by_user_id, source_type, source_reference,
          source_batch_id, creation_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        memberNumber,
        displayName,
        department,
        academicSession,
        input.membershipStatus,
        joinedAt,
        now,
        now,
        now,
        actorUserId,
        actorUserId,
        sourceType,
        sourceReference,
        sourceBatchId,
        reason,
      ),
    db
      .prepare(
        `INSERT INTO member_status_events (
          id, member_id, previous_status, new_status, reason,
          changed_by_user_id, change_source, changed_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(
        statusEventId,
        id,
        input.membershipStatus,
        reason,
        actorUserId,
        changeSource,
        now,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        ) VALUES (?, ?, 'members.created', 'club_member', ?, ?, ?)`,
      )
      .bind(
        auditEventId,
        actorUserId,
        id,
        reason,
        JSON.stringify({
          memberNumber,
          membershipStatus: input.membershipStatus,
          sourceType,
          sourceBatchId,
        }),
      ),
  ]);

  return id;
}

export interface ChangeClubMemberStatusInput {
  membershipStatus: MemberStatus;
  reason: string;
}

/**
 * Changes membership state with optimistic concurrency. The update, append-only
 * status event, and audit event are committed in a single D1 batch.
 */
export async function changeClubMemberStatus(
  db: D1Database,
  actorUserId: string,
  memberId: string,
  input: ChangeClubMemberStatusInput,
) {
  await requirePermission(db, actorUserId, "members.manage");

  const reason = requiredText(input.reason, "Reason", 500);
  validateStatus(input.membershipStatus);

  const current = await db
    .prepare(
      "SELECT membership_status, updated_at FROM club_members WHERE id = ? LIMIT 1",
    )
    .bind(memberId)
    .first<{ membership_status: MemberStatus; updated_at: string }>();

  if (!current) throw new MemberNotFoundError();
  if (current.membership_status === input.membershipStatus) {
    throw new MemberConflictError("The member already has that membership status.");
  }

  const now = new Date().toISOString();
  const statusEventId = crypto.randomUUID();
  const auditEventId = crypto.randomUUID();

  const results = await db.batch([
    db
      .prepare(
        `UPDATE club_members
         SET membership_status = ?,
             status_changed_at = ?,
             updated_at = ?,
             updated_by_user_id = ?
         WHERE id = ?
           AND membership_status = ?
           AND updated_at = ?`,
      )
      .bind(
        input.membershipStatus,
        now,
        now,
        actorUserId,
        memberId,
        current.membership_status,
        current.updated_at,
      ),
    db
      .prepare(
        `INSERT INTO member_status_events (
          id, member_id, previous_status, new_status, reason,
          changed_by_user_id, change_source, changed_at
        )
        SELECT ?, ?, ?, ?, ?, ?, 'manual', ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM club_members
          WHERE id = ?
            AND membership_status = ?
            AND status_changed_at = ?
            AND updated_by_user_id = ?
        )`,
      )
      .bind(
        statusEventId,
        memberId,
        current.membership_status,
        input.membershipStatus,
        reason,
        actorUserId,
        now,
        memberId,
        input.membershipStatus,
        now,
        actorUserId,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        )
        SELECT ?, ?, 'members.status_changed', 'club_member', ?, ?, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM club_members
          WHERE id = ?
            AND membership_status = ?
            AND status_changed_at = ?
            AND updated_by_user_id = ?
        )`,
      )
      .bind(
        auditEventId,
        actorUserId,
        memberId,
        reason,
        JSON.stringify({
          previousStatus: current.membership_status,
          newStatus: input.membershipStatus,
        }),
        memberId,
        input.membershipStatus,
        now,
        actorUserId,
      ),
  ]);

  if (results[0]?.meta?.changes !== 1) {
    throw new MemberConflictError();
  }

  return {
    memberId,
    previousStatus: current.membership_status,
    membershipStatus: input.membershipStatus,
    changedAt: now,
  };
}

export interface UpdateClubMemberProfileInput {
  displayName: string;
  department?: string | null;
  academicSession?: string | null;
  reason: string;
  /** The `updated_at` value the editor loaded; guards against lost updates. */
  expectedUpdatedAt: string;
}

/**
 * Edits the non-lifecycle profile fields of a canonical member. The member
 * number, join date, provenance and membership status are immutable here;
 * status moves only through `changeClubMemberStatus`. The update and its audit
 * event commit in one D1 batch. The audit record stores only the names of the
 * changed fields, never the values.
 */
export async function updateClubMemberProfile(
  db: D1Database,
  actorUserId: string,
  memberId: string,
  input: UpdateClubMemberProfileInput,
) {
  await requirePermission(db, actorUserId, "members.manage");

  const displayName = requiredText(input.displayName, "Display name", 120);
  const department = optionalText(input.department, "Department", 80);
  const academicSession = optionalText(input.academicSession, "Academic session", 40);
  const reason = requiredText(input.reason, "Reason", 500);

  const current = await db
    .prepare(
      `SELECT display_name, department, academic_session, updated_at
       FROM club_members WHERE id = ? LIMIT 1`,
    )
    .bind(memberId)
    .first<{
      display_name: string;
      department: string | null;
      academic_session: string | null;
      updated_at: string;
    }>();

  if (!current) throw new MemberNotFoundError();
  if (current.updated_at !== input.expectedUpdatedAt) throw new MemberConflictError();

  const changedFields: string[] = [];
  if (current.display_name !== displayName) changedFields.push("display_name");
  if (current.department !== department) changedFields.push("department");
  if (current.academic_session !== academicSession) changedFields.push("academic_session");
  if (changedFields.length === 0) {
    throw new MemberConflictError("No profile fields were changed.");
  }

  const now = new Date().toISOString();
  const auditEventId = crypto.randomUUID();

  const results = await db.batch([
    db
      .prepare(
        `UPDATE club_members
         SET display_name = ?, department = ?, academic_session = ?,
             updated_at = ?, updated_by_user_id = ?
         WHERE id = ? AND updated_at = ?`,
      )
      .bind(
        displayName,
        department,
        academicSession,
        now,
        actorUserId,
        memberId,
        input.expectedUpdatedAt,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        )
        SELECT ?, ?, 'members.profile_updated', 'club_member', ?, ?, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM club_members
          WHERE id = ? AND updated_at = ? AND updated_by_user_id = ?
        )`,
      )
      .bind(
        auditEventId,
        actorUserId,
        memberId,
        reason,
        JSON.stringify({ changedFields }),
        memberId,
        now,
        actorUserId,
      ),
  ]);

  if (results[0]?.meta?.changes !== 1) throw new MemberConflictError();

  return { memberId, changedFields, updatedAt: now };
}
