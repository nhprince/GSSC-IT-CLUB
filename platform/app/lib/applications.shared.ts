export const APPLICATION_STATUSES = [
  "submitted",
  "under_review",
  "info_requested",
  "recommended",
  "approved",
  "rejected",
  "withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Statuses from which a decision can still be made. */
export const OPEN_APPLICATION_STATUSES = [
  "submitted",
  "under_review",
  "info_requested",
  "recommended",
] as const satisfies readonly ApplicationStatus[];

export type OpenApplicationStatus = (typeof OPEN_APPLICATION_STATUSES)[number];

export function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === "string" && (APPLICATION_STATUSES as readonly string[]).includes(value);
}

export function isOpenApplicationStatus(value: unknown): value is OpenApplicationStatus {
  return typeof value === "string" && (OPEN_APPLICATION_STATUSES as readonly string[]).includes(value);
}

export const MEMBER_NUMBER_PREFIX = "GSSC-";

export function formatMemberNumber(sequence: number) {
  return `${MEMBER_NUMBER_PREFIX}${String(sequence).padStart(4, "0")}`;
}

export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export function normalizeStudentId(value: string) {
  return value.trim().replace(/\s+/g, "").toUpperCase();
}

/** Digits only, with a leading Bangladesh country code folded to the local form. */
export function normalizePhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("880") && digits.length >= 12) digits = `0${digits.slice(3)}`;
  return digits;
}

export const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
  submitted: "Submitted",
  under_review: "Under review",
  info_requested: "Info requested",
  recommended: "Recommended",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
