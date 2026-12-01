export const MEMBER_STATUSES = [
  "active",
  "suspended",
  "resigned",
  "expired",
  "alumni",
] as const;

export type MemberStatus = (typeof MEMBER_STATUSES)[number];
