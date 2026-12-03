/**
 * Pure, dependency-free conversion of a legacy registration row into the
 * unified platform's application and media records. It runs unchanged in the
 * tests, the migration runner and any future re-run, and it never touches a
 * database: it only decides what to write and what to flag.
 *
 * Principles: never drop a record silently, never invent an admission, and
 * preserve the original value whenever a field is normalized or discarded.
 */

import { normalizeEmail, normalizePhone, normalizeStudentId } from "./applications.shared";

export interface LegacyRow {
  id: number;
  full_name: string;
  date_of_birth: string | null;
  blood_group: string | null;
  profile_photo: string | null;
  student_id: string;
  department: string;
  year: string;
  session: string;
  email: string;
  phone: string;
  present_address: string | null;
  permanent_address: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  reason_to_join: string | null;
  previous_experience: string | null;
  interests: string | null;
  social_link: string | null;
  id_document_photo: string | null;
  created_at: string;
  confirmation_status: string;
  confirmed_at: string | null;
}

export type MediaKind = "profile_photo" | "id_document";

export interface TransformedMedia {
  kind: MediaKind;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  byteSize: number;
  sha256: string;
  dataBase64: string;
}

export interface TransformedApplication {
  legacyId: number;
  fullName: string;
  dateOfBirth: string | null;
  bloodGroup: string | null;
  studentId: string;
  studentIdNormalized: string;
  department: string;
  year: string;
  session: string;
  email: string;
  emailNormalized: string;
  phone: string;
  phoneNormalized: string;
  presentAddress: string | null;
  permanentAddress: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  reasonToJoin: string | null;
  previousExperience: string | null;
  interestsJson: string | null;
  socialLink: string | null;
  submittedAt: string;
  receiptEmailStatus: "pending" | "sent";
  receiptEmailSentAt: string | null;
}

export type TransformResult =
  | {
      ok: true;
      application: TransformedApplication;
      media: TransformedMedia[];
      /** Machine-readable notes about anything that was normalized or discarded. */
      warnings: string[];
      /** Original values of every field that was changed or dropped. */
      raw: Record<string, string>;
    }
  | { ok: false; reasons: string[] };

export const MAX_MEDIA_BYTES = 1_048_576;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value: string | null | undefined) {
  return typeof value === "string" ? value.trim() : "";
}

function optional(value: string | null | undefined, field: string, max: number, reasons: string[]) {
  const text = clean(value);
  if (!text) return null;
  if (text.length > max) {
    reasons.push(`field_too_long:${field}`);
    return null;
  }
  return text;
}

function required(value: string | null | undefined, field: string, max: number, reasons: string[]) {
  const text = clean(value);
  if (!text) {
    reasons.push(`missing:${field}`);
    return "";
  }
  if (text.length > max) {
    reasons.push(`field_too_long:${field}`);
    return "";
  }
  return text;
}

/** SQLite `datetime('now')` text (UTC) to an ISO timestamp. */
export function legacyTimestampToIso(value: string | null | undefined) {
  const text = clean(value);
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/.exec(text);
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}.000Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Canonical "YYYY-YYYY"; anything ambiguous is returned unchanged. */
export function normalizeSession(value: string) {
  const text = value.trim();
  let match = /^(\d{4})\s*[-\u2013/\s]\s*(\d{4})$/.exec(text);
  if (match && Number(match[2]) === Number(match[1]) + 1) return `${match[1]}-${match[2]}`;
  match = /^(\d{4})\s*[-\u2013/\s]\s*(\d{2})$/.exec(text);
  if (match) {
    const end = `${match[1].slice(0, 2)}${match[2]}`;
    if (Number(end) === Number(match[1]) + 1) return `${match[1]}-${end}`;
  }
  match = /^(\d{2})\s*[-\u2013/\s]\s*(\d{2})$/.exec(text);
  if (match && Number(match[2]) === Number(match[1]) + 1) return `20${match[1]}-20${match[2]}`;
  return text;
}

/** "A positive", "ab+ve", "O -" and friends to the short form; null if unreadable. */
export function normalizeBloodGroup(value: string) {
  const compact = value.trim().toLowerCase().replace(/[\s.]+/g, "");
  const match = /^(ab|a|b|o)(\+|-|positive|negative|\+ve|-ve|pos|neg|ve\+|ve-)$/.exec(compact);
  if (!match) return null;
  const sign = /^(\+|positive|\+ve|pos|ve\+)$/.test(match[2]) ? "+" : "-";
  return `${match[1].toUpperCase()}${sign}`;
}

export function normalizeSocialLink(value: string): { link: string | null; warning?: string } {
  const text = value.trim();
  if (!text) return { link: null };
  const tryParse = (candidate: string) => {
    try {
      const url = new URL(candidate);
      return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
    } catch {
      return null;
    }
  };
  if (/^https?:\/\//i.test(text)) {
    const parsed = tryParse(text);
    return parsed && parsed.length <= 300
      ? { link: parsed }
      : { link: null, warning: "social_link_unusable" };
  }
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text)) {
    const parsed = tryParse(`https://${text}`);
    if (parsed && parsed.length <= 300) return { link: parsed, warning: "social_link_scheme_added" };
  }
  return { link: null, warning: "social_link_unusable" };
}

export function parseInterests(value: string | null | undefined) {
  const text = clean(value);
  if (!text) return { json: null as string | null, truncated: false };
  let items: string[] = [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) items = parsed.filter((item): item is string => typeof item === "string");
    else items = [text];
  } catch {
    items = text.split(",");
  }
  const normalized = items.map((item) => item.trim().slice(0, 40)).filter(Boolean);
  const truncated = normalized.length > 12;
  const kept = normalized.slice(0, 12);
  return { json: kept.length ? JSON.stringify(kept) : null, truncated };
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

function sniffImageType(bytes: Uint8Array): TransformedMedia["mimeType"] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function transformMedia(
  kind: MediaKind,
  value: string | null | undefined,
  reasons: string[],
  warnings: string[],
): Promise<TransformedMedia | null> {
  const text = clean(value);
  if (!text) return null;

  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(text);
  if (!match) {
    reasons.push(`${kind}_invalid`);
    return null;
  }

  let bytes: Uint8Array;
  try {
    const binary = atob(match[2]);
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    reasons.push(`${kind}_invalid`);
    return null;
  }

  const sniffed = sniffImageType(bytes);
  if (!sniffed) {
    reasons.push(`${kind}_not_an_image`);
    return null;
  }
  if (bytes.length > MAX_MEDIA_BYTES) {
    reasons.push(`${kind}_too_large`);
    return null;
  }
  if (match[1].toLowerCase() !== sniffed) warnings.push(`${kind}_mime_corrected`);

  return {
    kind,
    mimeType: sniffed,
    byteSize: bytes.length,
    sha256: await sha256Hex(bytes),
    dataBase64: match[2],
  };
}

export async function transformLegacyRow(row: LegacyRow, today = new Date()): Promise<TransformResult> {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const raw: Record<string, string> = {};

  const fullName = required(row.full_name, "full_name", 120, reasons);
  const studentId = required(row.student_id, "student_id", 40, reasons);
  const department = required(row.department, "department", 80, reasons);
  const year = required(row.year, "year", 20, reasons);
  const email = required(row.email, "email", 254, reasons);
  const phone = required(row.phone, "phone", 30, reasons);
  const rawSession = required(row.session, "session", 40, reasons);

  if (email && !EMAIL_PATTERN.test(email)) reasons.push("invalid:email");
  const phoneNormalized = normalizePhone(phone);
  if (phone && (phoneNormalized.length < 7 || phoneNormalized.length > 15)) reasons.push("invalid:phone");

  let session = rawSession;
  if (rawSession) {
    session = normalizeSession(rawSession);
    if (session !== rawSession) {
      warnings.push("session_normalized");
      raw.session = rawSession;
    } else if (!/^\d{4}-\d{4}$/.test(session)) {
      warnings.push("session_not_canonical");
    }
  }

  const submittedAt = legacyTimestampToIso(row.created_at);
  if (!submittedAt) reasons.push("invalid:created_at");

  let dateOfBirth: string | null = null;
  const dobText = clean(row.date_of_birth);
  if (dobText) {
    const parsed = validDate(dobText);
    if (!parsed) {
      warnings.push("dob_unreadable_removed");
      raw.date_of_birth = dobText;
    } else if (parsed.getTime() > today.getTime()) {
      warnings.push("dob_in_future_removed");
      raw.date_of_birth = dobText;
    } else {
      dateOfBirth = dobText;
      const age = (today.getTime() - parsed.getTime()) / (365.25 * 24 * 3600 * 1000);
      if (age < 10 || age > 40) warnings.push("dob_implausible_age");
    }
  }

  let bloodGroup: string | null = null;
  const bloodText = clean(row.blood_group);
  if (bloodText) {
    const normalized = normalizeBloodGroup(bloodText);
    if (normalized) {
      bloodGroup = normalized;
      if (normalized !== bloodText) {
        warnings.push("blood_group_normalized");
        raw.blood_group = bloodText;
      }
    } else {
      warnings.push("blood_group_unreadable_removed");
      raw.blood_group = bloodText;
    }
  }

  const socialText = clean(row.social_link);
  const social = normalizeSocialLink(socialText);
  if (social.warning) {
    warnings.push(social.warning);
    if (social.warning === "social_link_unusable") raw.social_link = socialText;
  }

  const interests = parseInterests(row.interests);
  if (interests.truncated) warnings.push("interests_truncated");
  if (clean(row.interests)) {
    const original = clean(row.interests);
    if (interests.truncated || interests.json === null) raw.interests = original;
  }

  const presentAddress = optional(row.present_address, "present_address", 500, reasons);
  const permanentAddress = optional(row.permanent_address, "permanent_address", 500, reasons);
  const guardianName = optional(row.guardian_name, "guardian_name", 120, reasons);
  const guardianPhone = optional(row.guardian_phone, "guardian_phone", 30, reasons);
  const reasonToJoin = optional(row.reason_to_join, "reason_to_join", 2000, reasons);
  const previousExperience = optional(row.previous_experience, "previous_experience", 2000, reasons);

  // Legacy confirmation only ever describes the receipt email, never admission.
  let receiptEmailStatus: "pending" | "sent" = "pending";
  let receiptEmailSentAt: string | null = null;
  const confirmation = clean(row.confirmation_status).toLowerCase();
  if (confirmation === "confirmed") {
    receiptEmailStatus = "sent";
    receiptEmailSentAt = legacyTimestampToIso(row.confirmed_at);
    if (!receiptEmailSentAt) warnings.push("confirmed_without_valid_timestamp");
  } else if (confirmation !== "pending") {
    warnings.push("unknown_confirmation_status");
    raw.confirmation_status = confirmation;
  }

  const media: TransformedMedia[] = [];
  const profile = await transformMedia("profile_photo", row.profile_photo, reasons, warnings);
  const idDocument = await transformMedia("id_document", row.id_document_photo, reasons, warnings);
  if (profile) media.push(profile);
  if (idDocument) media.push(idDocument);

  if (reasons.length > 0 || !submittedAt) return { ok: false, reasons };

  return {
    ok: true,
    application: {
      legacyId: row.id,
      fullName,
      dateOfBirth,
      bloodGroup,
      studentId,
      studentIdNormalized: normalizeStudentId(studentId),
      department,
      year,
      session,
      email,
      emailNormalized: normalizeEmail(email),
      phone,
      phoneNormalized,
      presentAddress,
      permanentAddress,
      guardianName,
      guardianPhone,
      reasonToJoin,
      previousExperience,
      interestsJson: interests.json,
      socialLink: social.link,
      submittedAt,
      receiptEmailStatus,
      receiptEmailSentAt,
    },
    media,
    warnings,
    raw,
  };
}

export interface SqlStatement {
  sql: string;
  params: Array<string | number | null>;
}

export interface ImportContext {
  applicationId: string;
  eventId: string;
  batchId: string;
  importedAt: string;
}

/**
 * The exact statements for one legacy applicant. They are idempotent: the
 * application insert is ignored when its `legacy_id` already exists, the
 * history event is written only when that insert happened, and media rows are
 * attached by `legacy_id` with ignore-on-conflict so a repeat run repairs any
 * missing media without duplicating anything. Run them as one batch.
 */
export function buildImportStatements(
  result: Extract<TransformResult, { ok: true }>,
  context: ImportContext,
  mediaIds: string[],
): SqlStatement[] {
  const a = result.application;
  const statements: SqlStatement[] = [
    {
      sql: `INSERT OR IGNORE INTO applications (
        id, legacy_id, full_name, date_of_birth, blood_group, student_id, student_id_normalized,
        department, year, session, email, email_normalized, phone, phone_normalized,
        present_address, permanent_address, guardian_name, guardian_phone,
        reason_to_join, previous_experience, interests_json, social_link,
        status, receipt_email_status, receipt_email_sent_at, source, submitted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        'submitted', ?, ?, 'legacy_migration', ?, ?)`,
      params: [
        context.applicationId, a.legacyId, a.fullName, a.dateOfBirth, a.bloodGroup, a.studentId,
        a.studentIdNormalized, a.department, a.year, a.session, a.email, a.emailNormalized,
        a.phone, a.phoneNormalized, a.presentAddress, a.permanentAddress, a.guardianName,
        a.guardianPhone, a.reasonToJoin, a.previousExperience, a.interestsJson, a.socialLink,
        a.receiptEmailStatus, a.receiptEmailSentAt, a.submittedAt, context.importedAt,
      ],
    },
    {
      sql: `INSERT INTO application_events (
        id, application_id, event_kind, from_status, to_status, note, actor_user_id, occurred_at, metadata_json
      ) SELECT ?, ?, 'submitted', NULL, 'submitted', NULL, NULL, ?, ? WHERE changes() = 1`,
      params: [
        context.eventId,
        context.applicationId,
        a.submittedAt,
        JSON.stringify({
          source: "legacy_migration",
          legacyId: a.legacyId,
          batchId: context.batchId,
          warnings: result.warnings,
          raw: result.raw,
        }),
      ],
    },
  ];

  result.media.forEach((media, index) => {
    statements.push({
      sql: `INSERT OR IGNORE INTO application_media (
        id, application_id, kind, mime_type, byte_size, sha256, data_base64, created_at
      ) SELECT ?, id, ?, ?, ?, ?, ?, ? FROM applications WHERE legacy_id = ?`,
      params: [
        mediaIds[index],
        media.kind,
        media.mimeType,
        media.byteSize,
        media.sha256,
        media.dataBase64,
        context.importedAt,
        a.legacyId,
      ],
    });
  });

  return statements;
}

export interface ImportReport {
  rowsSeen: number;
  rowsImported: number;
  rowsSkippedExisting: number;
  rowsQuarantined: number;
  mediaImported: number;
  warningCounts: Record<string, number>;
  quarantine: Array<{ legacyId: number; reasons: string[] }>;
}

export function emptyReport(): ImportReport {
  return {
    rowsSeen: 0,
    rowsImported: 0,
    rowsSkippedExisting: 0,
    rowsQuarantined: 0,
    mediaImported: 0,
    warningCounts: {},
    quarantine: [],
  };
}

export function tallyWarnings(report: ImportReport, warnings: string[]) {
  for (const warning of warnings) report.warningCounts[warning] = (report.warningCounts[warning] ?? 0) + 1;
}
