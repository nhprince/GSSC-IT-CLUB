import { hasPermission, requirePermission } from "./authorization.server";
import {
  APPLICATION_STATUSES,
  isApplicationStatus,
  MEMBER_NUMBER_PREFIX,
  formatMemberNumber,
  isOpenApplicationStatus,
  normalizeEmail,
  normalizePhone,
  normalizeStudentId,
  OPEN_APPLICATION_STATUSES,
  type ApplicationStatus,
} from "./applications.shared";

export { APPLICATION_STATUSES, OPEN_APPLICATION_STATUSES } from "./applications.shared";
export type { ApplicationStatus } from "./applications.shared";

export class ApplicationNotFoundError extends Error {
  readonly status = 404;

  constructor(message = "The requested application does not exist.") {
    super(message);
    this.name = "ApplicationNotFoundError";
  }
}

export class ApplicationConflictError extends Error {
  readonly status = 409;

  constructor(message = "The application changed. Reload it and try again.") {
    super(message);
    this.name = "ApplicationConflictError";
  }
}

export class ApplicationValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "ApplicationValidationError";
  }
}

/** Errors whose message is safe to show to the person using the form. */
export function isApplicationUserError(error: unknown): error is Error {
  return (
    error instanceof ApplicationConflictError ||
    error instanceof ApplicationValidationError ||
    error instanceof ApplicationNotFoundError
  );
}

const PAGE_SIZE = 25;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requiredText(value: unknown, label: string, maxLength: number) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized || normalized.length > maxLength) {
    throw new ApplicationValidationError(
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }
  return normalized;
}

function optionalText(value: unknown, label: string, maxLength: number) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApplicationValidationError(`${label} is invalid.`);
  const normalized = value.trim();
  if (!normalized) return null;
  if (normalized.length > maxLength) {
    throw new ApplicationValidationError(`${label} must not exceed ${maxLength} characters.`);
  }
  return normalized;
}

function escapeLike(value: string) {
  return value.replace(/[!%_]/g, (character) => `!${character}`);
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

export interface ApplicationInput {
  fullName: string;
  dateOfBirth?: string | null;
  bloodGroup?: string | null;
  studentId: string;
  department: string;
  year: string;
  session: string;
  email: string;
  phone: string;
  presentAddress?: string | null;
  permanentAddress?: string | null;
  guardianName?: string | null;
  guardianPhone?: string | null;
  reasonToJoin?: string | null;
  previousExperience?: string | null;
  interests?: string[];
  socialLink?: string | null;
}

export interface SubmitApplicationOptions {
  source: "public_form" | "manual_entry";
  /** Required for manual entry; absent for an applicant's own submission. */
  actorUserId?: string;
}

/**
 * Records an application. It never creates a member: admission is a separate,
 * authorized decision. A person may have only one application in progress.
 */
export async function submitApplication(
  db: D1Database,
  input: ApplicationInput,
  options: SubmitApplicationOptions,
) {
  if (options.source === "manual_entry") {
    if (!options.actorUserId) throw new ApplicationValidationError("An officer is required for manual entry.");
    await requirePermission(db, options.actorUserId, "applications.review");
  }

  const fullName = requiredText(input.fullName, "Full name", 120);
  const studentId = requiredText(input.studentId, "Student ID", 40);
  const department = requiredText(input.department, "Department", 80);
  const year = requiredText(input.year, "Year", 20);
  const session = requiredText(input.session, "Session", 40);
  const email = requiredText(input.email, "Email", 254);
  const phone = requiredText(input.phone, "Phone", 30);

  if (!EMAIL_PATTERN.test(email)) throw new ApplicationValidationError("Enter a valid email address.");
  const phoneNormalized = normalizePhone(phone);
  if (phoneNormalized.length < 7 || phoneNormalized.length > 15) {
    throw new ApplicationValidationError("Enter a valid phone number.");
  }

  let dateOfBirth: string | null = null;
  if (input.dateOfBirth && input.dateOfBirth.trim()) {
    const value = input.dateOfBirth.trim();
    const parsed = new Date(`${value}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value ||
      parsed.getTime() > Date.now() ||
      parsed.getUTCFullYear() < 1950
    ) {
      throw new ApplicationValidationError("Enter a valid date of birth.");
    }
    dateOfBirth = value;
  }

  let socialLink = optionalText(input.socialLink, "Social link", 300);
  if (socialLink) {
    try {
      const url = new URL(socialLink);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("scheme");
      socialLink = url.toString();
    } catch {
      throw new ApplicationValidationError("The social link must be a valid web address.");
    }
  }

  const interests = (input.interests ?? []).map((item) => item.trim()).filter(Boolean);
  if (interests.length > 12 || interests.some((item) => item.length > 40)) {
    throw new ApplicationValidationError("Provide at most 12 interests of 40 characters each.");
  }

  const emailNormalized = normalizeEmail(email);
  const studentIdNormalized = normalizeStudentId(studentId);

  const inProgress = await db
    .prepare(
      `SELECT id FROM applications
       WHERE status IN ('submitted', 'under_review', 'info_requested', 'recommended')
         AND (student_id_normalized = ? OR email_normalized = ?)
       LIMIT 1`,
    )
    .bind(studentIdNormalized, emailNormalized)
    .first();
  if (inProgress) {
    throw new ApplicationConflictError(
      "An application for this student ID or email is already in progress.",
    );
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO applications (
          id, full_name, date_of_birth, blood_group, student_id, student_id_normalized,
          department, year, session, email, email_normalized, phone, phone_normalized,
          present_address, permanent_address, guardian_name, guardian_phone,
          reason_to_join, previous_experience, interests_json, social_link,
          status, source, submitted_at, updated_at, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?)`,
      )
      .bind(
        id,
        fullName,
        dateOfBirth,
        optionalText(input.bloodGroup, "Blood group", 5),
        studentId,
        studentIdNormalized,
        department,
        year,
        session,
        email,
        emailNormalized,
        phone,
        phoneNormalized,
        optionalText(input.presentAddress, "Present address", 500),
        optionalText(input.permanentAddress, "Permanent address", 500),
        optionalText(input.guardianName, "Guardian name", 120),
        optionalText(input.guardianPhone, "Guardian phone", 30),
        optionalText(input.reasonToJoin, "Reason to join", 2000),
        optionalText(input.previousExperience, "Previous experience", 2000),
        interests.length ? JSON.stringify(interests) : null,
        socialLink,
        options.source,
        now,
        now,
        options.actorUserId ?? null,
      ),
    db
      .prepare(
        `INSERT INTO application_events (
          id, application_id, event_kind, from_status, to_status, note, actor_user_id, occurred_at, metadata_json
        ) SELECT ?, ?, 'submitted', NULL, 'submitted', NULL, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(crypto.randomUUID(), id, options.actorUserId ?? null, now, JSON.stringify({ source: options.source })),
  ]);

  return { applicationId: id };
}

// ---------------------------------------------------------------------------
// Queue and detail
// ---------------------------------------------------------------------------

export interface ApplicationListRow {
  id: string;
  full_name: string;
  student_id: string;
  department: string;
  session: string;
  status: ApplicationStatus;
  recommendation: "approve" | "reject" | null;
  submitted_at: string;
}

export interface ApplicationList {
  rows: ApplicationListRow[];
  counts: Record<ApplicationStatus, number>;
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  search: string;
  statusFilter: ApplicationStatus | "open" | "all";
}

export async function listApplications(
  db: D1Database,
  userId: string,
  filters: { status?: string; search?: string; page?: number } = {},
): Promise<ApplicationList> {
  await requirePermission(db, userId, "applications.read");

  const search = (filters.search ?? "").trim().slice(0, 100);
  const requested = filters.status ?? "open";
  let statusFilter: ApplicationList["statusFilter"];
  if (requested === "open" || requested === "all") statusFilter = requested;
  else if (isApplicationStatus(requested)) statusFilter = requested;
  else throw new ApplicationValidationError("Choose a valid status filter.");

  const conditions: string[] = [];
  const values: unknown[] = [];
  if (statusFilter === "open") {
    conditions.push("status IN ('submitted', 'under_review', 'info_requested', 'recommended')");
  } else if (statusFilter !== "all") {
    conditions.push("status = ?");
    values.push(statusFilter);
  }
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    conditions.push(
      "(full_name LIKE ? ESCAPE '!' OR student_id_normalized LIKE ? ESCAPE '!' OR email_normalized LIKE ? ESCAPE '!')",
    );
    values.push(pattern, `%${escapeLike(normalizeStudentId(search))}%`, `%${escapeLike(search.toLowerCase())}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS total FROM applications ${where}`)
    .bind(...values)
    .first<{ total: number }>();
  const total = totalRow?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(Math.floor(filters.page ?? 1) || 1, 1), pageCount);

  const { results: rows } = await db
    .prepare(
      `SELECT id, full_name, student_id, department, session, status, recommendation, submitted_at
       FROM applications ${where}
       ORDER BY submitted_at DESC, id
       LIMIT ? OFFSET ?`,
    )
    .bind(...values, PAGE_SIZE, (page - 1) * PAGE_SIZE)
    .all<ApplicationListRow>();

  const { results: tally } = await db
    .prepare("SELECT status, COUNT(*) AS total FROM applications GROUP BY status")
    .all<{ status: string; total: number }>();
  const counts = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, 0])) as Record<
    ApplicationStatus,
    number
  >;
  for (const row of tally) if (isApplicationStatus(row.status)) counts[row.status] = row.total;

  return { rows, counts, total, page, pageCount, pageSize: PAGE_SIZE, search, statusFilter };
}

interface ApplicationRow {
  id: string;
  full_name: string;
  date_of_birth: string | null;
  blood_group: string | null;
  student_id: string;
  student_id_normalized: string;
  department: string;
  year: string;
  session: string;
  email: string;
  email_normalized: string;
  phone: string;
  phone_normalized: string;
  present_address: string | null;
  permanent_address: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  reason_to_join: string | null;
  previous_experience: string | null;
  interests_json: string | null;
  social_link: string | null;
  status: ApplicationStatus;
  recommendation: "approve" | "reject" | null;
  receipt_email_status: string;
  receipt_email_sent_at: string | null;
  source: string;
  submitted_at: string;
  updated_at: string;
  decided_at: string | null;
  decision_note: string | null;
}

const PRIVATE_FIELDS = [
  "date_of_birth",
  "blood_group",
  "present_address",
  "permanent_address",
  "guardian_name",
  "guardian_phone",
  "phone",
] as const;

async function loadApplication(db: D1Database, applicationId: string) {
  const row = await db
    .prepare("SELECT * FROM applications WHERE id = ? LIMIT 1")
    .bind(applicationId)
    .first<ApplicationRow>();
  if (!row) throw new ApplicationNotFoundError();
  return row;
}

export interface DuplicateMatch {
  id: string;
  full_name: string;
  status: ApplicationStatus;
  submitted_at: string;
  matched_on: Array<"student_id" | "email" | "phone">;
}

async function findDuplicates(db: D1Database, application: ApplicationRow): Promise<DuplicateMatch[]> {
  const { results } = await db
    .prepare(
      `SELECT id, full_name, status, submitted_at, student_id_normalized, email_normalized, phone_normalized
       FROM applications
       WHERE id <> ?
         AND (student_id_normalized = ? OR email_normalized = ? OR phone_normalized = ?)
       ORDER BY submitted_at DESC LIMIT 20`,
    )
    .bind(
      application.id,
      application.student_id_normalized,
      application.email_normalized,
      application.phone_normalized,
    )
    .all<{
      id: string;
      full_name: string;
      status: ApplicationStatus;
      submitted_at: string;
      student_id_normalized: string;
      email_normalized: string;
      phone_normalized: string;
    }>();

  return results.map((row) => ({
    id: row.id,
    full_name: row.full_name,
    status: row.status,
    submitted_at: row.submitted_at,
    matched_on: [
      ...(row.student_id_normalized === application.student_id_normalized ? (["student_id"] as const) : []),
      ...(row.email_normalized === application.email_normalized ? (["email"] as const) : []),
      ...(row.phone_normalized === application.phone_normalized ? (["phone"] as const) : []),
    ],
  }));
}

export interface ApplicationEventRow {
  id: string;
  event_kind: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_name: string | null;
  occurred_at: string;
}

export interface ApplicationMediaSummary {
  kind: "profile_photo" | "id_document";
  mime_type: string;
  byte_size: number;
}

export interface ApplicationDetail {
  application: Omit<ApplicationRow, "student_id_normalized" | "email_normalized" | "phone_normalized"> & {
    interests: string[];
  };
  privateVisible: boolean;
  /** Photos and ID documents; empty for viewers who cannot see private details. */
  media: ApplicationMediaSummary[];
  events: ApplicationEventRow[];
  duplicates: DuplicateMatch[];
  member: { id: string; member_number: string } | null;
  capabilities: { review: boolean; approve: boolean };
}

async function canReview(db: D1Database, userId: string) {
  return (
    (await hasPermission(db, userId, "applications.review")) ||
    (await hasPermission(db, userId, "applications.approve"))
  );
}

/**
 * Everyone with `applications.read` sees the application summary. Sensitive
 * fields (date of birth, blood group, addresses, guardian details, phone) are
 * returned as null unless the viewer can review or approve.
 */
export async function getApplicationDetail(
  db: D1Database,
  userId: string,
  applicationId: string,
): Promise<ApplicationDetail> {
  await requirePermission(db, userId, "applications.read");
  const row = await loadApplication(db, applicationId);

  const [review, approve] = await Promise.all([
    canReview(db, userId),
    hasPermission(db, userId, "applications.approve"),
  ]);

  const { student_id_normalized, email_normalized, phone_normalized, ...visible } = row;
  void student_id_normalized;
  void email_normalized;
  void phone_normalized;

  const redacted: Record<string, unknown> = { ...visible };
  if (!review) for (const field of PRIVATE_FIELDS) redacted[field] = null;

  let interests: string[] = [];
  try {
    const parsed = row.interests_json ? JSON.parse(row.interests_json) : [];
    if (Array.isArray(parsed)) interests = parsed.filter((item): item is string => typeof item === "string");
  } catch {
    interests = [];
  }

  const { results: events } = await db
    .prepare(
      `SELECT e.id, e.event_kind, e.from_status, e.to_status, e.note, u.name AS actor_name, e.occurred_at
       FROM application_events AS e
       LEFT JOIN "user" AS u ON u.id = e.actor_user_id
       WHERE e.application_id = ? ORDER BY e.rowid`,
    )
    .bind(applicationId)
    .all<ApplicationEventRow>();

  const member = await db
    .prepare(
      `SELECT m.id, m.member_number FROM member_application_links AS l
       INNER JOIN club_members AS m ON m.id = l.member_id WHERE l.application_id = ?`,
    )
    .bind(applicationId)
    .first<{ id: string; member_number: string }>();

  const media = review
    ? (
        await db
          .prepare("SELECT kind, mime_type, byte_size FROM application_media WHERE application_id = ? ORDER BY kind")
          .bind(applicationId)
          .all<ApplicationMediaSummary>()
      ).results
    : [];

  return {
    application: { ...(redacted as Omit<ApplicationRow, "student_id_normalized" | "email_normalized" | "phone_normalized">), interests },
    privateVisible: review,
    media,
    events,
    duplicates: await findDuplicates(db, row),
    member,
    capabilities: { review, approve },
  };
}

// ---------------------------------------------------------------------------
// Review transitions
// ---------------------------------------------------------------------------

export type ReviewAction =
  | "start_review"
  | "request_info"
  | "info_received"
  | "recommend"
  | "withdraw"
  | "reject"
  | "reopen";

interface TransitionRule {
  from: readonly ApplicationStatus[];
  to: ApplicationStatus;
  authority: "review" | "approve";
  noteRequired: boolean;
  kind: string;
}

const TRANSITIONS: Record<ReviewAction, TransitionRule> = {
  start_review: { from: ["submitted"], to: "under_review", authority: "review", noteRequired: false, kind: "start_review" },
  request_info: { from: ["submitted", "under_review", "recommended"], to: "info_requested", authority: "review", noteRequired: true, kind: "info_requested" },
  info_received: { from: ["info_requested"], to: "under_review", authority: "review", noteRequired: false, kind: "info_received" },
  recommend: { from: ["under_review"], to: "recommended", authority: "review", noteRequired: true, kind: "recommended" },
  withdraw: { from: OPEN_APPLICATION_STATUSES, to: "withdrawn", authority: "review", noteRequired: true, kind: "withdrawn" },
  reject: { from: OPEN_APPLICATION_STATUSES, to: "rejected", authority: "approve", noteRequired: true, kind: "rejected" },
  reopen: { from: ["rejected", "withdrawn"], to: "under_review", authority: "approve", noteRequired: true, kind: "reopened" },
};

export function isReviewAction(value: unknown): value is ReviewAction {
  return typeof value === "string" && value in TRANSITIONS;
}

export interface TransitionInput {
  /** The `updated_at` the officer loaded; guards against acting on stale data. */
  expectedUpdatedAt: string;
  note?: string | null;
  /** Required for `recommend`. */
  recommendation?: string | null;
}

export async function transitionApplication(
  db: D1Database,
  actorUserId: string,
  applicationId: string,
  action: string,
  input: TransitionInput,
) {
  if (!isReviewAction(action)) throw new ApplicationValidationError("Unsupported application action.");
  const rule = TRANSITIONS[action];

  if (rule.authority === "approve") {
    await requirePermission(db, actorUserId, "applications.approve");
  } else if (!(await canReview(db, actorUserId))) {
    await requirePermission(db, actorUserId, "applications.review");
  }

  const note = rule.noteRequired
    ? requiredText(input.note, "Note", 500)
    : optionalText(input.note, "Note", 500);

  let recommendation: "approve" | "reject" | null = null;
  if (action === "recommend") {
    if (input.recommendation !== "approve" && input.recommendation !== "reject") {
      throw new ApplicationValidationError("Choose whether you recommend approving or rejecting.");
    }
    recommendation = input.recommendation;
  }

  const application = await loadApplication(db, applicationId);
  if (!rule.from.includes(application.status)) {
    throw new ApplicationConflictError(
      `This application is ${application.status.replace("_", " ")} and cannot take that action.`,
    );
  }
  if (application.updated_at !== input.expectedUpdatedAt) throw new ApplicationConflictError();

  const now = new Date().toISOString();
  const decided = action === "reject" || action === "withdraw";
  const assignments = ["status = ?", "updated_at = ?"];
  const values: unknown[] = [rule.to, now];

  if (action === "recommend") {
    assignments.push("recommendation = ?", "recommended_by_user_id = ?", "recommended_at = ?");
    values.push(recommendation, actorUserId, now);
  }
  if (action === "request_info" || action === "reopen") {
    assignments.push("recommendation = NULL", "recommended_by_user_id = NULL", "recommended_at = NULL");
  }
  if (decided) {
    assignments.push("decided_at = ?", "decided_by_user_id = ?", "decision_note = ?");
    values.push(now, actorUserId, note);
  }
  if (action === "reopen") {
    assignments.push("decided_at = NULL", "decided_by_user_id = NULL", "decision_note = NULL");
  }

  const results = await db.batch([
    db
      .prepare(
        `UPDATE applications SET ${assignments.join(", ")}
         WHERE id = ? AND status = ? AND updated_at = ?`,
      )
      .bind(...values, applicationId, application.status, input.expectedUpdatedAt),
    db
      .prepare(
        `INSERT INTO application_events (
          id, application_id, event_kind, from_status, to_status, note, actor_user_id, occurred_at, metadata_json
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(
        crypto.randomUUID(),
        applicationId,
        rule.kind,
        application.status,
        rule.to,
        note,
        actorUserId,
        now,
        recommendation ? JSON.stringify({ recommendation }) : null,
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
          id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
        ) SELECT ?, ?, ?, 'application', ?, ?, ? WHERE changes() = 1`,
      )
      .bind(
        crypto.randomUUID(),
        actorUserId,
        `applications.${rule.kind}`,
        applicationId,
        note,
        JSON.stringify({ fromStatus: application.status, toStatus: rule.to }),
      ),
  ]);

  if (results[0]?.meta?.changes !== 1) throw new ApplicationConflictError();
  return { applicationId, status: rule.to, updatedAt: now };
}

/** Adds a note to the timeline without changing the application's state. */
export async function addApplicationNote(
  db: D1Database,
  actorUserId: string,
  applicationId: string,
  note: string,
) {
  if (!(await canReview(db, actorUserId))) await requirePermission(db, actorUserId, "applications.review");
  const clean = requiredText(note, "Note", 500);
  await loadApplication(db, applicationId);

  await db
    .prepare(
      `INSERT INTO application_events (
        id, application_id, event_kind, from_status, to_status, note, actor_user_id, occurred_at, metadata_json
      ) SELECT ?, id, 'note', status, status, ?, ?, ?, NULL FROM applications WHERE id = ?`,
    )
    .bind(crypto.randomUUID(), clean, actorUserId, new Date().toISOString(), applicationId)
    .run();
}

// ---------------------------------------------------------------------------
// Approve and activate
// ---------------------------------------------------------------------------

export interface ApprovalPreview {
  member: {
    displayName: string;
    department: string;
    academicSession: string;
    membershipStatus: "active";
    memberNumber: "Assigned on approval";
  };
  duplicates: DuplicateMatch[];
  /** Reasons approval is currently refused unless explicitly overridden. */
  blockers: string[];
  /** Whether a written note is mandatory for this approval. */
  noteRequired: boolean;
  updatedAt: string;
  status: ApplicationStatus;
}

/** Student ID or email identify a person; a shared phone number is only advisory. */
function isBlockingDuplicate(match: DuplicateMatch) {
  return (
    match.status === "approved" &&
    (match.matched_on.includes("student_id") || match.matched_on.includes("email"))
  );
}

function approvalNeedsNote(status: ApplicationStatus, hasApprovedDuplicate: boolean) {
  return status === "submitted" || status === "info_requested" || hasApprovedDuplicate;
}

export async function getApprovalPreview(
  db: D1Database,
  actorUserId: string,
  applicationId: string,
): Promise<ApprovalPreview> {
  await requirePermission(db, actorUserId, "applications.approve");
  const application = await loadApplication(db, applicationId);
  const duplicates = await findDuplicates(db, application);
  const approvedDuplicates = duplicates.filter(isBlockingDuplicate);

  const blockers: string[] = [];
  if (!isOpenApplicationStatus(application.status) && application.status !== "approved") {
    blockers.push(`This application is ${application.status}. Reopen it before approving.`);
  }
  if (approvedDuplicates.length > 0) {
    blockers.push(
      "An approved application already exists for the same student ID or email. Approving again would create a second member for one person.",
    );
  }

  return {
    member: {
      displayName: application.full_name,
      department: application.department,
      academicSession: application.session,
      membershipStatus: "active",
      memberNumber: "Assigned on approval",
    },
    duplicates,
    blockers,
    noteRequired: approvalNeedsNote(application.status, approvedDuplicates.length > 0),
    updatedAt: application.updated_at,
    status: application.status,
  };
}

async function findLinkedMember(db: D1Database, applicationId: string) {
  return db
    .prepare(
      `SELECT m.id AS member_id, m.member_number FROM member_application_links AS l
       INNER JOIN club_members AS m ON m.id = l.member_id WHERE l.application_id = ?`,
    )
    .bind(applicationId)
    .first<{ member_id: string; member_number: string }>();
}

/**
 * Makes sure the next number the counter will issue is not already taken by a
 * manually created or CSV-imported member, advancing the counter past any
 * collision. Gaps are acceptable; reuse is not.
 */
async function skipTakenMemberNumbers(db: D1Database) {
  const counter = await db
    .prepare("SELECT last_value FROM member_number_counters WHERE counter_key = 'member'")
    .first<{ last_value: number }>();
  const last = counter?.last_value ?? 0;

  for (let candidate = last + 1; candidate <= last + 5000; candidate += 1) {
    const number = formatMemberNumber(candidate);
    const taken = await db
      .prepare(
        `SELECT 1 AS taken FROM club_members WHERE member_number = ?
         UNION ALL SELECT 1 FROM member_number_allocations WHERE member_number = ? LIMIT 1`,
      )
      .bind(number, number)
      .first();
    if (!taken) {
      if (candidate - 1 > last) {
        await db
          .prepare(
            "UPDATE member_number_counters SET last_value = ? WHERE counter_key = 'member' AND last_value < ?",
          )
          .bind(candidate - 1, candidate - 1)
          .run();
      }
      return;
    }
  }
  throw new ApplicationConflictError("No free member number is available. Contact the platform owner.");
}

export interface ApproveInput {
  expectedUpdatedAt: string;
  note?: string | null;
  /** Explicit, noted override when the same person was already admitted. */
  allowDuplicate?: boolean;
}

export interface ApproveResult {
  outcome: "activated" | "already_approved";
  memberId: string;
  memberNumber: string;
}

/**
 * Approve & activate. One atomic, idempotent batch: counter bump, permanent
 * number allocation, application decision, canonical member, status history,
 * application-member link, application event, and audit record. Every statement
 * after the decision update is conditioned on `changes() = 1`, so a stale or
 * repeated request changes nothing, and a failure rolls everything back.
 */
export async function approveApplication(
  db: D1Database,
  actorUserId: string,
  applicationId: string,
  input: ApproveInput,
): Promise<ApproveResult> {
  await requirePermission(db, actorUserId, "applications.approve");

  const application = await loadApplication(db, applicationId);

  if (application.status === "approved") {
    const linked = await findLinkedMember(db, applicationId);
    if (linked) {
      return { outcome: "already_approved", memberId: linked.member_id, memberNumber: linked.member_number };
    }
  }
  if (!isOpenApplicationStatus(application.status)) {
    throw new ApplicationConflictError(
      `This application is ${application.status}. Reopen it before approving.`,
    );
  }
  if (application.updated_at !== input.expectedUpdatedAt) throw new ApplicationConflictError();

  const duplicates = await findDuplicates(db, application);
  const hasApprovedDuplicate = duplicates.some(isBlockingDuplicate);
  if (hasApprovedDuplicate && !input.allowDuplicate) {
    throw new ApplicationConflictError(
      "An approved application already exists for the same student ID or email. Review the duplicate before approving.",
    );
  }

  const noteRequired = approvalNeedsNote(application.status, hasApprovedDuplicate);
  const note = noteRequired ? requiredText(input.note, "Note", 500) : optionalText(input.note, "Note", 500);

  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();
  const reason = note ?? `Approved application ${applicationId}`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await skipTakenMemberNumbers(db);

    try {
      const results = await db.batch([
        db
          .prepare(
            `UPDATE applications
             SET status = 'approved', decided_at = ?, decided_by_user_id = ?, decision_note = ?, updated_at = ?
             WHERE id = ? AND updated_at = ?
               AND status IN ('submitted', 'under_review', 'info_requested', 'recommended')`,
          )
          .bind(now, actorUserId, note, now, applicationId, input.expectedUpdatedAt),
        db
          .prepare(
            `INSERT INTO member_number_allocations (
              member_number, sequence, application_id, allocated_at, allocated_by_user_id
            )
            SELECT printf(? || '%04d', last_value + 1), last_value + 1, ?, ?, ?
            FROM member_number_counters WHERE counter_key = 'member' AND changes() = 1`,
          )
          .bind(MEMBER_NUMBER_PREFIX, applicationId, now, actorUserId),
        db
          .prepare(
            `UPDATE member_number_counters SET last_value = last_value + 1
             WHERE counter_key = 'member' AND changes() = 1`,
          ),
        db
          .prepare(
            `INSERT INTO club_members (
              id, member_number, display_name, department, academic_session,
              membership_status, joined_at, status_changed_at, created_at, updated_at,
              created_by_user_id, updated_by_user_id, source_type, source_reference,
              source_batch_id, creation_reason
            )
            SELECT ?, al.member_number, a.full_name, a.department, a.session,
                   'active', ?, ?, ?, ?, ?, ?, 'approved_application', a.id, NULL, ?
            FROM applications AS a
            INNER JOIN member_number_allocations AS al ON al.application_id = a.id
            WHERE a.id = ? AND a.status = 'approved' AND changes() = 1`,
          )
          .bind(memberId, now, now, now, now, actorUserId, actorUserId, reason, applicationId),
        db
          .prepare(
            `INSERT INTO member_status_events (
              id, member_id, previous_status, new_status, reason,
              changed_by_user_id, change_source, changed_at
            ) SELECT ?, ?, NULL, 'active', ?, ?, 'system', ? WHERE changes() = 1`,
          )
          .bind(crypto.randomUUID(), memberId, reason, actorUserId, now),
        db
          .prepare(
            `INSERT INTO member_application_links (application_id, member_id, linked_at, linked_by_user_id)
             SELECT ?, ?, ?, ? WHERE changes() = 1`,
          )
          .bind(applicationId, memberId, now, actorUserId),
        db
          .prepare(
            `INSERT INTO application_events (
              id, application_id, event_kind, from_status, to_status, note, actor_user_id, occurred_at, metadata_json
            ) SELECT ?, ?, 'approved', ?, 'approved', ?, ?, ?, ? WHERE changes() = 1`,
          )
          .bind(
            crypto.randomUUID(),
            applicationId,
            application.status,
            note,
            actorUserId,
            now,
            JSON.stringify({ memberId, duplicateOverride: hasApprovedDuplicate }),
          ),
        db
          .prepare(
            `INSERT INTO audit_events (
              id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
            )
            SELECT ?, ?, 'applications.approved', 'application', ?, ?,
                   json_object(
                     'memberId', ?,
                     'memberNumber', (SELECT member_number FROM member_number_allocations WHERE application_id = ?),
                     'fromStatus', ?,
                     'duplicateOverride', ?
                   )
            WHERE changes() = 1`,
          )
          .bind(
            crypto.randomUUID(),
            actorUserId,
            applicationId,
            reason,
            memberId,
            applicationId,
            application.status,
            hasApprovedDuplicate ? 1 : 0,
          ),
      ]);

      if (results[0]?.meta?.changes !== 1) {
        const linked = await findLinkedMember(db, applicationId);
        if (linked) {
          return { outcome: "already_approved", memberId: linked.member_id, memberNumber: linked.member_number };
        }
        throw new ApplicationConflictError();
      }

      const linked = await findLinkedMember(db, applicationId);
      if (!linked) throw new ApplicationConflictError("Approval could not be completed. Reload and retry.");
      return { outcome: "activated", memberId: linked.member_id, memberNumber: linked.member_number };
    } catch (error) {
      // A manually created or imported member took the number between the check
      // and the batch; the whole batch rolled back, so skip past it and retry.
      const collision =
        error instanceof Error && /UNIQUE constraint failed: (club_members\.member_number|member_number_allocations)/i.test(error.message);
      if (!collision || attempt === 2) throw error;
    }
  }

  throw new ApplicationConflictError("Approval could not be completed. Reload and retry.");
}

// ---------------------------------------------------------------------------
// Applicant media
// ---------------------------------------------------------------------------

export interface ApplicationMediaFile {
  mimeType: string;
  bytes: Uint8Array;
  sha256: string;
}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns one applicant image after verifying its stored size and checksum, and
 * records the view in the audit log. Photos and ID documents are private:
 * only reviewers and approvers may retrieve them.
 */
export async function getApplicationMedia(
  db: D1Database,
  userId: string,
  applicationId: string,
  kind: string,
): Promise<ApplicationMediaFile> {
  if (!(await canReview(db, userId))) await requirePermission(db, userId, "applications.review");
  if (kind !== "profile_photo" && kind !== "id_document") {
    throw new ApplicationValidationError("Choose a valid media type.");
  }

  const row = await db
    .prepare(
      `SELECT mime_type, byte_size, sha256, data_base64
       FROM application_media WHERE application_id = ? AND kind = ? LIMIT 1`,
    )
    .bind(applicationId, kind)
    .first<{ mime_type: string; byte_size: number; sha256: string; data_base64: string }>();
  if (!row) throw new ApplicationNotFoundError("That photo is not on file.");

  const bytes = Uint8Array.from(atob(row.data_base64), (character) => character.charCodeAt(0));
  if (bytes.length !== row.byte_size || (await sha256Hex(bytes)) !== row.sha256) {
    throw new Error("Stored application media failed its integrity check.");
  }

  await db
    .prepare(
      `INSERT INTO audit_events (
        id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
      ) VALUES (?, ?, 'applications.media_viewed', 'application', ?, NULL, ?)`,
    )
    .bind(crypto.randomUUID(), userId, applicationId, JSON.stringify({ kind, sha256: row.sha256 }))
    .run();

  return { mimeType: row.mime_type, bytes, sha256: row.sha256 };
}
