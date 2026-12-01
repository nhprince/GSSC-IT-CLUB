import {
  requirePermission,
  recordAuditEvent,
} from "./authorization.server";
import {
  MEMBER_STATUSES,
  MemberNotFoundError,
  type MemberStatus,
} from "./members.server";

export interface ManagedMemberListFilters {
  search?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface ManagedMemberSummary {
  id: string;
  member_number: string;
  display_name: string;
  department: string | null;
  academic_session: string | null;
  membership_status: MemberStatus;
  joined_at: string;
  updated_at: string;
}

export interface ManagedMemberListResult {
  rows: ManagedMemberSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  search: string;
  status: MemberStatus | "all";
}

export interface ManagedMemberDetail {
  id: string;
  member_number: string;
  display_name: string;
  department: string | null;
  academic_session: string | null;
  membership_status: MemberStatus;
  joined_at: string;
  status_changed_at: string;
  created_at: string;
  updated_at: string;
  source_type: string;
  source_reference: string | null;
  source_batch_id: string | null;
  creation_reason: string;
  status_history: Array<{
    id: string;
    previous_status: MemberStatus | null;
    new_status: MemberStatus;
    reason: string;
    change_source: string;
    changed_at: string;
    changed_by_name: string | null;
  }>;
}

export class ManagedRosterInputError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "ManagedRosterInputError";
  }
}

function normalizeSearch(value: string | undefined) {
  const search = value?.trim() ?? "";
  if (search.length > 100) {
    throw new ManagedRosterInputError("Search must be 100 characters or fewer.");
  }
  return search;
}

function normalizeStatus(value: string | undefined): MemberStatus | "all" {
  const status = value?.trim() || "all";
  if (status === "all") return "all";
  if (!(MEMBER_STATUSES as readonly string[]).includes(status)) {
    throw new ManagedRosterInputError("The selected membership status is invalid.");
  }
  return status as MemberStatus;
}

function normalizePage(value: number | undefined) {
  const page = value ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
    throw new ManagedRosterInputError("The requested page number is invalid.");
  }
  return page;
}

function normalizePageSize(value: number | undefined) {
  const pageSize = value ?? 25;
  if (![10, 25, 50].includes(pageSize)) {
    throw new ManagedRosterInputError("Choose a page size of 10, 25, or 50.");
  }
  return pageSize;
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * Administrative roster query. It deliberately uses members.manage rather
 * than members.directory.read because the administrative roster includes
 * unlisted members and internal provenance.
 */
export async function listManagedMembers(
  db: D1Database,
  actorUserId: string,
  filters: ManagedMemberListFilters = {},
): Promise<ManagedMemberListResult> {
  await requirePermission(db, actorUserId, "members.manage");

  const search = normalizeSearch(filters.search);
  const status = normalizeStatus(filters.status);
  const requestedPage = normalizePage(filters.page);
  const pageSize = normalizePageSize(filters.pageSize);

  const clauses: string[] = [];
  const values: Array<string | number> = [];

  if (status !== "all") {
    clauses.push("membership_status = ?");
    values.push(status);
  }

  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    clauses.push(
      "(member_number LIKE ? ESCAPE '\\\\' OR display_name LIKE ? ESCAPE '\\\\' OR COALESCE(department, '') LIKE ? ESCAPE '\\\\')",
    );
    values.push(pattern, pattern, pattern);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const count = await db.prepare(
    `SELECT COUNT(*) AS total FROM club_members ${where}`,
  ).bind(...values).first<{ total: number }>();

  const total = count?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const offset = (page - 1) * pageSize;

  const result = await db.prepare(
    `SELECT id, member_number, display_name, department, academic_session,
            membership_status, joined_at, updated_at
     FROM club_members
     ${where}
     ORDER BY display_name COLLATE NOCASE ASC, member_number ASC, id ASC
     LIMIT ? OFFSET ?`,
  ).bind(...values, pageSize, offset).all<ManagedMemberSummary>();

  await recordAuditEvent(db, {
    actorUserId,
    eventKey: "members.roster.listed",
    targetType: "member_roster",
    reason: "Administrative roster page viewed",
    metadata: {
      page,
      pageSize,
      status,
      hasSearch: search.length > 0,
      resultCount: result.results.length,
      total,
    },
  });

  return {
    rows: result.results,
    total,
    page,
    pageSize,
    pageCount,
    search,
    status,
  };
}

export async function getManagedMemberDetail(
  db: D1Database,
  actorUserId: string,
  memberId: string,
): Promise<ManagedMemberDetail> {
  await requirePermission(db, actorUserId, "members.manage");

  const normalizedId = memberId.trim();
  if (!normalizedId || normalizedId.length > 128) {
    throw new MemberNotFoundError();
  }

  const member = await db.prepare(
    `SELECT id, member_number, display_name, department, academic_session,
            membership_status, joined_at, status_changed_at, created_at, updated_at,
            source_type, source_reference, source_batch_id, creation_reason
     FROM club_members
     WHERE id = ?
     LIMIT 1`,
  ).bind(normalizedId).first<Omit<ManagedMemberDetail, "status_history">>();

  if (!member) throw new MemberNotFoundError();

  const history = await db.prepare(
    `SELECT history.id, history.previous_status, history.new_status,
            history.reason, history.change_source, history.changed_at,
            actor.name AS changed_by_name
     FROM member_status_events AS history
     LEFT JOIN "user" AS actor
       ON actor.id = history.changed_by_user_id
     WHERE history.member_id = ?
     ORDER BY history.changed_at DESC, history.id DESC
     LIMIT 100`,
  ).bind(normalizedId).all<ManagedMemberDetail["status_history"][number]>();

  await recordAuditEvent(db, {
    actorUserId,
    eventKey: "members.roster.detail_viewed",
    targetType: "club_member",
    targetId: normalizedId,
    reason: "Administrative member record viewed",
  });

  return { ...member, status_history: history.results };
}
