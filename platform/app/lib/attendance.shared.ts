export const ATTENDANCE_STATUSES = [
  "unmarked",
  "present",
  "late",
  "absent",
  "excused",
] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** Statuses an officer can deliberately record (unmarked is the starting state). */
export const MARKABLE_STATUSES = ["present", "late", "absent", "excused"] as const;
export type MarkableStatus = (typeof MARKABLE_STATUSES)[number];

export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === "string" && (ATTENDANCE_STATUSES as readonly string[]).includes(value);
}

export function isMarkableStatus(value: unknown): value is MarkableStatus {
  return typeof value === "string" && (MARKABLE_STATUSES as readonly string[]).includes(value);
}

/** Excused absences are excluded from the rate; late counts as attended. */
export function attendanceRate(counts: Partial<Record<AttendanceStatus, number>>) {
  const attended = (counts.present ?? 0) + (counts.late ?? 0);
  const denominator = attended + (counts.absent ?? 0);
  return denominator === 0 ? null : Math.round((attended / denominator) * 1000) / 10;
}
