import { hasPermission, requirePermission } from "./authorization.server";
import {
  attendanceRate,
  isAttendanceStatus,
  isMarkableStatus,
  type AttendanceStatus,
  type MarkableStatus,
} from "./attendance.shared";

export { ATTENDANCE_STATUSES, MARKABLE_STATUSES } from "./attendance.shared";
export type { AttendanceStatus, MarkableStatus } from "./attendance.shared";

export class AttendanceNotFoundError extends Error {
  readonly status = 404;

  constructor(message = "The requested attendance record does not exist.") {
    super(message);
    this.name = "AttendanceNotFoundError";
  }
}

export class AttendanceConflictError extends Error {
  readonly status = 409;

  constructor(message = "The register changed. Reload it and try again.") {
    super(message);
    this.name = "AttendanceConflictError";
  }
}

export class AttendanceValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "AttendanceValidationError";
  }
}

/** Errors whose message is safe to show to the officer using the form. */
export function isAttendanceUserError(error: unknown): error is Error {
  return (
    error instanceof AttendanceConflictError || error instanceof AttendanceValidationError
  );
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const SQL_BIND_CHUNK = 50;

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || normalized.length > maxLength) {
    throw new AttendanceValidationError(
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }
  return normalized;
}

function optionalText(value: string | null | undefined, label: string, maxLength: number) {
  if (value === undefined || value === null || value.trim() === "") return null;
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new AttendanceValidationError(`${label} must not exceed ${maxLength} characters.`);
  }
  return normalized;
}

function chunk<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function escapeLike(value: string) {
  return value.replace(/[!%_]/g, (character) => `!${character}`);
}

export type StatusCounts = Record<AttendanceStatus, number>;

function emptyCounts(): StatusCounts {
  return { unmarked: 0, present: 0, late: 0, absent: 0, excused: 0 };
}

async function loadCounts(db: D1Database, sessionId: string): Promise<StatusCounts> {
  const { results } = await db
    .prepare(
      `SELECT status, COUNT(*) AS total
       FROM attendance_roster_entries WHERE session_id = ? GROUP BY status`,
    )
    .bind(sessionId)
    .all<{ status: string; total: number }>();

  const counts = emptyCounts();
  for (const row of results) {
    if (isAttendanceStatus(row.status)) counts[row.status] = row.total;
  }
  return counts;
}

interface SessionRow {
  id: string;
  title: string;
  type_key: string;
  type_label: string;
  scheduled_start: string;
  location: string | null;
  audience_kind: "all_active" | "selected";
  status: "open" | "finalized";
  in_charge_user_id: string | null;
  in_charge_name: string | null;
  created_at: string;
  finalized_at: string | null;
  reopen_count: number;
}

async function loadSession(db: D1Database, sessionId: string): Promise<SessionRow> {
  const session = await db
    .prepare(
      `SELECT s.id, s.title, s.type_key, t.label AS type_label, s.scheduled_start,
              s.location, s.audience_kind, s.status, s.in_charge_user_id,
              u.name AS in_charge_name, s.created_at, s.finalized_at, s.reopen_count
       FROM attendance_sessions AS s
       INNER JOIN attendance_session_types AS t ON t.type_key = s.type_key
       LEFT JOIN "user" AS u ON u.id = s.in_charge_user_id
       WHERE s.id = ? LIMIT 1`,
    )
    .bind(sessionId)
    .first<SessionRow>();

  if (!session) throw new AttendanceNotFoundError();
  return session;
}

export interface AttendanceCapabilities {
  read: boolean;
  create: boolean;
  mark: boolean;
  finalize: boolean;
  override: boolean;
  reopen: boolean;
  export: boolean;
}

/** For hiding controls only; every mutation re-checks its permission. */
export async function getAttendanceCapabilities(
  db: D1Database,
  userId: string,
): Promise<AttendanceCapabilities> {
  const [read, create, mark, finalize, override, reopen, exportPermission] = await Promise.all(
    [
      "attendance.read",
      "attendance.create",
      "attendance.mark",
      "attendance.finalize",
      "attendance.override",
      "attendance.reopen",
      "attendance.export",
    ].map((key) => hasPermission(db, userId, key)),
  );
  return { read, create, mark, finalize, override, reopen, export: exportPermission };
}

export interface AttendanceSessionType {
  type_key: string;
  label: string;
}

export async function listAttendanceSessionTypes(
  db: D1Database,
  userId: string,
): Promise<AttendanceSessionType[]> {
  await requirePermission(db, userId, "attendance.read");
  const { results } = await db
    .prepare(
      `SELECT type_key, label FROM attendance_session_types
       WHERE is_active = 1 ORDER BY sort_order, label`,
    )
    .all<AttendanceSessionType>();
  return results;
}

export interface CreateAttendanceSessionInput {
  title: string;
  typeKey: string;
  /** Any date string `Date` can parse; stored as UTC ISO. */
  scheduledStart: string;
  location?: string | null;
  inChargeUserId?: string | null;
  /** Omit for the full active roster; supply ids for a scoped audience. */
  memberIds?: string[];
}

/**
 * Opens a session and snapshots its eligible roster in one D1 batch. Only
 * canonical members with an `active` status are eligible; applicants and
 * unapproved submissions live in other tables and can never appear.
 */
export async function createAttendanceSession(
  db: D1Database,
  actorUserId: string,
  input: CreateAttendanceSessionInput,
) {
  await requirePermission(db, actorUserId, "attendance.create");

  const title = requiredText(input.title, "Title", 160);
  const location = optionalText(input.location, "Location", 160);

  const parsedStart = new Date(input.scheduledStart);
  if (!input.scheduledStart || Number.isNaN(parsedStart.getTime())) {
    throw new AttendanceValidationError("Scheduled start must be a valid date and time.");
  }
  const scheduledStart = parsedStart.toISOString();

  const type = await db
    .prepare("SELECT type_key FROM attendance_session_types WHERE type_key = ? AND is_active = 1")
    .bind(input.typeKey)
    .first();
  if (!type) throw new AttendanceValidationError("Choose a valid session type.");

  const inChargeUserId = input.inChargeUserId?.trim() || null;
  if (inChargeUserId) {
    const inCharge = await db
      .prepare('SELECT id FROM "user" WHERE id = ? LIMIT 1')
      .bind(inChargeUserId)
      .first();
    if (!inCharge) throw new AttendanceValidationError("The chosen in-charge user does not exist.");
  }

  const selected = input.memberIds !== undefined;
  const memberIds = selected ? [...new Set(input.memberIds)] : [];
  if (selected) {
    if (memberIds.length === 0 || memberIds.length > 500) {
      throw new AttendanceValidationError("Choose between 1 and 500 members for a scoped audience.");
    }
    let eligible = 0;
    for (const part of chunk(memberIds, SQL_BIND_CHUNK)) {
      const row = await db
        .prepare(
          `SELECT COUNT(*) AS total FROM club_members
           WHERE membership_status = 'active' AND id IN (${part.map(() => "?").join(",")})`,
        )
        .bind(...part)
        .first<{ total: number }>();
      eligible += row?.total ?? 0;
    }
    if (eligible !== memberIds.length) {
      throw new AttendanceValidationError(
        "Every selected member must exist and have an active membership.",
      );
    }
  }

  const activeRow = await db
    .prepare("SELECT COUNT(*) AS total FROM club_members WHERE membership_status = 'active'")
    .first<{ total: number }>();
  if (!selected && (activeRow?.total ?? 0) === 0) {
    throw new AttendanceValidationError("There are no active members to include in this session.");
  }
  const rosterSize = selected ? memberIds.length : (activeRow?.total ?? 0);

  const sessionId = crypto.randomUUID();
  const now = new Date().toISOString();

  const statements = [
    db
      .prepare(
        `INSERT INTO attendance_sessions (
          id, title, type_key, scheduled_start, location, audience_kind,
          in_charge_user_id, status, created_by_user_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      )
      .bind(
        sessionId,
        title,
        input.typeKey,
        scheduledStart,
        location,
        selected ? "selected" : "all_active",
        inChargeUserId,
        actorUserId,
        now,
      ),
  ];

  if (selected) {
    for (const part of chunk(memberIds, SQL_BIND_CHUNK)) {
      statements.push(
        db
          .prepare(
            `INSERT INTO attendance_roster_entries (session_id, member_id, member_number, display_name)
             SELECT ?, id, member_number, display_name FROM club_members
             WHERE membership_status = 'active' AND id IN (${part.map(() => "?").join(",")})`,
          )
          .bind(sessionId, ...part),
      );
    }
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO attendance_roster_entries (session_id, member_id, member_number, display_name)
           SELECT ?, id, member_number, display_name FROM club_members
           WHERE membership_status = 'active'`,
        )
        .bind(sessionId),
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        ) VALUES (?, ?, 'attendance.session_created', 'attendance_session', ?, NULL, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        sessionId,
        JSON.stringify({
          typeKey: input.typeKey,
          audienceKind: selected ? "selected" : "all_active",
          rosterSize,
        }),
      ),
  );

  await db.batch(statements);
  return { sessionId, rosterSize };
}

export interface AttendanceSessionSummary {
  id: string;
  title: string;
  type_key: string;
  type_label: string;
  scheduled_start: string;
  location: string | null;
  status: "open" | "finalized";
  reopen_count: number;
  total: number;
  unmarked: number;
  attended: number;
}

export async function listAttendanceSessions(
  db: D1Database,
  userId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<AttendanceSessionSummary[]> {
  await requirePermission(db, userId, "attendance.read");
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);

  const { results } = await db
    .prepare(
      `SELECT s.id, s.title, s.type_key, t.label AS type_label, s.scheduled_start,
              s.location, s.status, s.reopen_count,
              (SELECT COUNT(*) FROM attendance_roster_entries r WHERE r.session_id = s.id) AS total,
              (SELECT COUNT(*) FROM attendance_roster_entries r
                 WHERE r.session_id = s.id AND r.status = 'unmarked') AS unmarked,
              (SELECT COUNT(*) FROM attendance_roster_entries r
                 WHERE r.session_id = s.id AND r.status IN ('present', 'late')) AS attended
       FROM attendance_sessions AS s
       INNER JOIN attendance_session_types AS t ON t.type_key = s.type_key
       ORDER BY s.scheduled_start DESC, s.id
       LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<AttendanceSessionSummary>();
  return results;
}

export interface RegisterEntry {
  member_id: string;
  member_number: string;
  display_name: string;
  status: AttendanceStatus;
  status_updated_at: string | null;
}

export interface AttendanceRegister {
  session: SessionRow;
  counts: StatusCounts;
  total: number;
  entries: RegisterEntry[];
  search: string;
  statusFilter: AttendanceStatus | "all";
}

export async function getAttendanceRegister(
  db: D1Database,
  userId: string,
  sessionId: string,
  filters: { search?: string; status?: string } = {},
): Promise<AttendanceRegister> {
  await requirePermission(db, userId, "attendance.read");

  const search = (filters.search ?? "").trim().slice(0, 100);
  const statusFilter =
    filters.status && filters.status !== "all"
      ? isAttendanceStatus(filters.status)
        ? filters.status
        : null
      : "all";
  if (statusFilter === null) throw new AttendanceValidationError("Choose a valid status filter.");

  const session = await loadSession(db, sessionId);
  const counts = await loadCounts(db, sessionId);

  const conditions = ["session_id = ?"];
  const values: unknown[] = [sessionId];
  if (search) {
    conditions.push("(member_number LIKE ? ESCAPE '!' OR display_name LIKE ? ESCAPE '!')");
    const pattern = `%${escapeLike(search)}%`;
    values.push(pattern, pattern);
  }
  if (statusFilter !== "all") {
    conditions.push("status = ?");
    values.push(statusFilter);
  }

  const { results } = await db
    .prepare(
      `SELECT member_id, member_number, display_name, status, status_updated_at
       FROM attendance_roster_entries
       WHERE ${conditions.join(" AND ")}
       ORDER BY member_number
       LIMIT 1000`,
    )
    .bind(...values)
    .all<RegisterEntry>();

  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { session, counts, total, entries: results, search, statusFilter };
}

export interface MarkAttendanceResult {
  outcome: "recorded" | "unchanged" | "duplicate";
  status: AttendanceStatus;
}

/**
 * One tap on the register. Safe to retry: the `clientRequestId` is unique per
 * session/member, so a re-sent request never produces a second event, and
 * setting the status a member already has is a no-op. While a session is open,
 * any status (including back to `unmarked`) can be corrected.
 */
export async function markAttendance(
  db: D1Database,
  actorUserId: string,
  sessionId: string,
  memberId: string,
  status: string,
  clientRequestId: string,
): Promise<MarkAttendanceResult> {
  await requirePermission(db, actorUserId, "attendance.mark");

  if (!isAttendanceStatus(status)) {
    throw new AttendanceValidationError("Choose a valid attendance status.");
  }
  if (!REQUEST_ID_PATTERN.test(clientRequestId)) {
    throw new AttendanceValidationError("A valid request identifier is required.");
  }

  const findDuplicate = () =>
    db
      .prepare(
        `SELECT new_status FROM attendance_events
         WHERE session_id = ? AND member_id = ? AND client_request_id = ? LIMIT 1`,
      )
      .bind(sessionId, memberId, clientRequestId)
      .first<{ new_status: AttendanceStatus }>();

  const duplicate = await findDuplicate();
  if (duplicate) return { outcome: "duplicate", status: duplicate.new_status };

  const entry = await db
    .prepare(
      `SELECT r.status AS entry_status, s.status AS session_status
       FROM attendance_roster_entries AS r
       INNER JOIN attendance_sessions AS s ON s.id = r.session_id
       WHERE r.session_id = ? AND r.member_id = ? LIMIT 1`,
    )
    .bind(sessionId, memberId)
    .first<{ entry_status: AttendanceStatus; session_status: "open" | "finalized" }>();

  if (!entry) throw new AttendanceNotFoundError("That member is not on this session's roster.");
  if (entry.session_status !== "open") {
    throw new AttendanceConflictError(
      "This session is finalized. Use an authorized override to change a mark.",
    );
  }
  if (entry.entry_status === status) return { outcome: "unchanged", status };

  const previous = entry.entry_status;
  const kind = previous === "unmarked" ? "mark" : "correction";
  const now = new Date().toISOString();

  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `UPDATE attendance_roster_entries
           SET status = ?, status_updated_at = ?, status_updated_by_user_id = ?
           WHERE session_id = ? AND member_id = ? AND status = ?
             AND EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ? AND status = 'open')`,
        )
        .bind(status, now, actorUserId, sessionId, memberId, previous, sessionId),
      db
        .prepare(
          `INSERT INTO attendance_events (
            id, session_id, member_id, previous_status, new_status, event_kind,
            reason, actor_user_id, client_request_id, occurred_at
          )
          SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?
          WHERE changes() = 1 AND EXISTS (
            SELECT 1 FROM attendance_roster_entries
            WHERE session_id = ? AND member_id = ? AND status = ?
              AND status_updated_at = ? AND status_updated_by_user_id = ?
          )`,
        )
        .bind(
          crypto.randomUUID(),
          sessionId,
          memberId,
          previous,
          status,
          kind,
          actorUserId,
          clientRequestId,
          now,
          sessionId,
          memberId,
          status,
          now,
          actorUserId,
        ),
    ]);
  } catch (error) {
    // A concurrent retry of the same request won the unique index; that is success.
    if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) {
      const raced = await findDuplicate();
      if (raced) return { outcome: "duplicate", status: raced.new_status };
    }
    throw error;
  }

  if (results[0]?.meta?.changes !== 1) {
    const raced = await findDuplicate();
    if (raced) return { outcome: "duplicate", status: raced.new_status };
    const latest = await db
      .prepare(
        "SELECT status FROM attendance_roster_entries WHERE session_id = ? AND member_id = ?",
      )
      .bind(sessionId, memberId)
      .first<{ status: AttendanceStatus }>();
    if (latest?.status === status) return { outcome: "unchanged", status };
    throw new AttendanceConflictError(
      "This mark changed on another device or the session was finalized. Reload the register.",
    );
  }

  return { outcome: "recorded", status };
}

export interface FinalizationPreview {
  total: number;
  unmarked: number;
  counts: StatusCounts;
}

export async function getFinalizationPreview(
  db: D1Database,
  userId: string,
  sessionId: string,
): Promise<FinalizationPreview> {
  await requirePermission(db, userId, "attendance.finalize");
  const session = await loadSession(db, sessionId);
  if (session.status !== "open") {
    throw new AttendanceConflictError("This session is already finalized.");
  }
  const counts = await loadCounts(db, sessionId);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { total, unmarked: counts.unmarked, counts };
}

/**
 * Closes a session. Every unmarked member becomes absent, each with its own
 * history event. The caller passes the unmarked count it showed the officer;
 * if the register changed since that preview, finalization is refused.
 */
export async function finalizeAttendanceSession(
  db: D1Database,
  actorUserId: string,
  sessionId: string,
  expectedUnmarkedCount: number,
) {
  await requirePermission(db, actorUserId, "attendance.finalize");

  if (!Number.isInteger(expectedUnmarkedCount) || expectedUnmarkedCount < 0) {
    throw new AttendanceValidationError("A valid reconciliation count is required.");
  }

  const session = await loadSession(db, sessionId);
  if (session.status !== "open") {
    throw new AttendanceConflictError("This session is already finalized.");
  }

  const counts = await loadCounts(db, sessionId);
  if (counts.unmarked !== expectedUnmarkedCount) {
    throw new AttendanceConflictError(
      `The register changed since the preview: ${counts.unmarked} members are unmarked now. Review and confirm again.`,
    );
  }

  const now = new Date().toISOString();

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO attendance_events (
          id, session_id, member_id, previous_status, new_status, event_kind,
          reason, actor_user_id, client_request_id, occurred_at
        )
        SELECT lower(hex(randomblob(16))), r.session_id, r.member_id, 'unmarked', 'absent',
               'auto_absent', 'Automatically marked absent when the session was finalized',
               ?, NULL, ?
        FROM attendance_roster_entries AS r
        WHERE r.session_id = ? AND r.status = 'unmarked'
          AND EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ? AND status = 'open')`,
      )
      .bind(actorUserId, now, sessionId, sessionId),
    db
      .prepare(
        `UPDATE attendance_roster_entries
         SET status = 'absent', status_updated_at = ?, status_updated_by_user_id = ?
         WHERE session_id = ? AND status = 'unmarked'
           AND EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ? AND status = 'open')`,
      )
      .bind(now, actorUserId, sessionId, sessionId),
    db
      .prepare(
        `UPDATE attendance_sessions
         SET status = 'finalized', finalized_at = ?, finalized_by_user_id = ?
         WHERE id = ? AND status = 'open'`,
      )
      .bind(now, actorUserId, sessionId),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        )
        SELECT ?, ?, 'attendance.session_finalized', 'attendance_session', ?, NULL, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM attendance_sessions
          WHERE id = ? AND status = 'finalized' AND finalized_at = ?
        )`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        sessionId,
        JSON.stringify({ autoAbsentCount: counts.unmarked, rosterSize: Object.values(counts).reduce((a, b) => a + b, 0) }),
        sessionId,
        now,
      ),
  ]);

  if (results[2]?.meta?.changes !== 1) {
    throw new AttendanceConflictError("This session was finalized by someone else.");
  }

  return { sessionId, autoAbsentCount: results[1]?.meta?.changes ?? 0, finalizedAt: now };
}

/**
 * Authorized correction of any mark, open or finalized session, for any
 * operational reason. The original history is preserved; the reason is required.
 */
export async function overrideAttendance(
  db: D1Database,
  actorUserId: string,
  sessionId: string,
  memberId: string,
  status: string,
  reason: string,
) {
  await requirePermission(db, actorUserId, "attendance.override");

  if (!isMarkableStatus(status)) {
    throw new AttendanceValidationError("Choose present, late, absent or excused.");
  }
  const cleanReason = requiredText(reason, "Reason", 500);

  const entry = await db
    .prepare(
      `SELECT status FROM attendance_roster_entries WHERE session_id = ? AND member_id = ? LIMIT 1`,
    )
    .bind(sessionId, memberId)
    .first<{ status: AttendanceStatus }>();
  if (!entry) throw new AttendanceNotFoundError("That member is not on this session's roster.");
  if (entry.status === status) {
    throw new AttendanceConflictError("The member already has that attendance status.");
  }

  const previous = entry.status;
  const now = new Date().toISOString();

  const results = await db.batch([
    db
      .prepare(
        `UPDATE attendance_roster_entries
         SET status = ?, status_updated_at = ?, status_updated_by_user_id = ?
         WHERE session_id = ? AND member_id = ? AND status = ?`,
      )
      .bind(status, now, actorUserId, sessionId, memberId, previous),
    db
      .prepare(
        `INSERT INTO attendance_events (
          id, session_id, member_id, previous_status, new_status, event_kind,
          reason, actor_user_id, client_request_id, occurred_at
        )
        SELECT ?, ?, ?, ?, ?, 'override', ?, ?, NULL, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM attendance_roster_entries
          WHERE session_id = ? AND member_id = ? AND status = ?
            AND status_updated_at = ? AND status_updated_by_user_id = ?
        )`,
      )
      .bind(
        crypto.randomUUID(),
        sessionId,
        memberId,
        previous,
        status,
        cleanReason,
        actorUserId,
        now,
        sessionId,
        memberId,
        status,
        now,
        actorUserId,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        )
        SELECT ?, ?, 'attendance.override', 'attendance_session', ?, ?, ?
        WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM attendance_roster_entries
          WHERE session_id = ? AND member_id = ? AND status = ?
            AND status_updated_at = ? AND status_updated_by_user_id = ?
        )`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        sessionId,
        cleanReason,
        JSON.stringify({ memberId, previousStatus: previous, newStatus: status }),
        sessionId,
        memberId,
        status,
        now,
        actorUserId,
      ),
  ]);

  if (results[0]?.meta?.changes !== 1) {
    throw new AttendanceConflictError(
      "This mark changed on another device. Reload the register and try again.",
    );
  }

  return { sessionId, memberId, previousStatus: previous, newStatus: status as MarkableStatus };
}

/** Reopening is separately permissioned, always audited, and keeps all history. */
export async function reopenAttendanceSession(
  db: D1Database,
  actorUserId: string,
  sessionId: string,
  reason: string,
) {
  await requirePermission(db, actorUserId, "attendance.reopen");
  const cleanReason = requiredText(reason, "Reason", 500);

  const session = await loadSession(db, sessionId);
  if (session.status !== "finalized") {
    throw new AttendanceConflictError("Only a finalized session can be reopened.");
  }

  const now = new Date().toISOString();
  const results = await db.batch([
    db
      .prepare(
        `UPDATE attendance_sessions
         SET status = 'open', finalized_at = NULL, finalized_by_user_id = NULL,
             reopen_count = reopen_count + 1
         WHERE id = ? AND status = 'finalized'`,
      )
      .bind(sessionId),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        )
        SELECT ?, ?, 'attendance.session_reopened', 'attendance_session', ?, ?, ?
        WHERE changes() = 1 AND EXISTS (SELECT 1 FROM attendance_sessions WHERE id = ? AND status = 'open')`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        sessionId,
        cleanReason,
        JSON.stringify({ reopenedAt: now, reopenCount: session.reopen_count + 1 }),
        sessionId,
      ),
  ]);

  if (results[0]?.meta?.changes !== 1) {
    throw new AttendanceConflictError("This session was reopened by someone else.");
  }
  return { sessionId, reopenCount: session.reopen_count + 1 };
}

export interface AttendanceHistoryEvent {
  member_id: string;
  member_number: string;
  display_name: string;
  previous_status: AttendanceStatus;
  new_status: AttendanceStatus;
  event_kind: "mark" | "correction" | "auto_absent" | "override";
  reason: string | null;
  actor_name: string | null;
  occurred_at: string;
}

/** Full change history of one session, oldest first, for reconciliation. */
export async function getSessionHistory(
  db: D1Database,
  userId: string,
  sessionId: string,
): Promise<AttendanceHistoryEvent[]> {
  await requirePermission(db, userId, "attendance.read");
  await loadSession(db, sessionId);

  const { results } = await db
    .prepare(
      `SELECT e.member_id, r.member_number, r.display_name, e.previous_status, e.new_status,
              e.event_kind, e.reason, u.name AS actor_name, e.occurred_at
       FROM attendance_events AS e
       INNER JOIN attendance_roster_entries AS r
         ON r.session_id = e.session_id AND r.member_id = e.member_id
       LEFT JOIN "user" AS u ON u.id = e.actor_user_id
       WHERE e.session_id = ?
       ORDER BY e.rowid
       LIMIT 2000`,
    )
    .bind(sessionId)
    .all<AttendanceHistoryEvent>();
  return results;
}

export interface MemberAttendanceHistory {
  counts: StatusCounts;
  /** Percent over finalized sessions only; null when there is nothing to rate. */
  rate: number | null;
  sessions: Array<{
    session_id: string;
    title: string;
    type_label: string;
    scheduled_start: string;
    session_status: "open" | "finalized";
    status: AttendanceStatus;
  }>;
}

export async function getMemberAttendanceHistory(
  db: D1Database,
  userId: string,
  memberId: string,
  limit = 50,
): Promise<MemberAttendanceHistory> {
  await requirePermission(db, userId, "attendance.read");

  const [sessions, tally] = await Promise.all([
    db
      .prepare(
        `SELECT s.id AS session_id, s.title, t.label AS type_label, s.scheduled_start,
                s.status AS session_status, r.status
         FROM attendance_roster_entries AS r
         INNER JOIN attendance_sessions AS s ON s.id = r.session_id
         INNER JOIN attendance_session_types AS t ON t.type_key = s.type_key
         WHERE r.member_id = ?
         ORDER BY s.scheduled_start DESC, s.id
         LIMIT ?`,
      )
      .bind(memberId, Math.min(Math.max(limit, 1), 200))
      .all<MemberAttendanceHistory["sessions"][number]>(),
    db
      .prepare(
        `SELECT r.status, COUNT(*) AS total
         FROM attendance_roster_entries AS r
         INNER JOIN attendance_sessions AS s ON s.id = r.session_id
         WHERE r.member_id = ? AND s.status = 'finalized'
         GROUP BY r.status`,
      )
      .bind(memberId)
      .all<{ status: string; total: number }>(),
  ]);

  const counts = emptyCounts();
  for (const row of tally.results) {
    if (isAttendanceStatus(row.status)) counts[row.status] = row.total;
  }
  return { counts, rate: attendanceRate(counts), sessions: sessions.results };
}

/** Neutralizes spreadsheet formula injection and quotes per RFC 4180. */
export function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function exportAttendanceCsv(
  db: D1Database,
  actorUserId: string,
  sessionId: string,
) {
  await requirePermission(db, actorUserId, "attendance.export");
  const session = await loadSession(db, sessionId);

  const { results } = await db
    .prepare(
      `SELECT member_number, display_name, status, status_updated_at
       FROM attendance_roster_entries WHERE session_id = ? ORDER BY member_number`,
    )
    .bind(sessionId)
    .all<{
      member_number: string;
      display_name: string;
      status: string;
      status_updated_at: string | null;
    }>();

  const header = [
    "session_title",
    "session_type",
    "session_start_utc",
    "session_status",
    "member_number",
    "member_name",
    "attendance_status",
    "status_updated_at_utc",
  ];
  const lines = [header.join(",")];
  for (const row of results) {
    lines.push(
      [
        session.title,
        session.type_label,
        session.scheduled_start,
        session.status,
        row.member_number,
        row.display_name,
        row.status,
        row.status_updated_at,
      ]
        .map(csvCell)
        .join(","),
    );
  }

  await db
    .prepare(
      `INSERT INTO audit_events (
        id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
      ) VALUES (?, ?, 'attendance.exported', 'attendance_session', ?, NULL, ?)`,
    )
    .bind(crypto.randomUUID(), actorUserId, sessionId, JSON.stringify({ rows: results.length }))
    .run();

  return { filename: `attendance-${sessionId.slice(0, 8)}.csv`, csv: `${lines.join("\r\n")}\r\n` };
}
