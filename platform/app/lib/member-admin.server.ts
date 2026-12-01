import { requirePermission } from "./authorization.server";
import {
  createClubMember,
  type CreateClubMemberInput,
} from "./members.server";

export class ManualAdmissionConfirmationError extends Error {
  readonly status = 400;

  constructor() {
    super(
      "Confirm that an authorized club decision has already recognized this person as a member before creating the record.",
    );
    this.name = "ManualAdmissionConfirmationError";
  }
}

export type CreateManuallyReviewedMemberInput = Omit<
  CreateClubMemberInput,
  "sourceType" | "sourceBatchId"
>;

/**
 * Manual entry is only a way to record an already-made club decision.
 * It is never an admission decision itself. The operator must explicitly
 * confirm recognition before this service creates a canonical member row.
 */
export async function createManuallyReviewedMember(
  db: D1Database,
  actorUserId: string,
  input: CreateManuallyReviewedMemberInput,
  decisionConfirmed: boolean,
) {
  await requirePermission(db, actorUserId, "members.manage");

  if (decisionConfirmed !== true) {
    throw new ManualAdmissionConfirmationError();
  }

  return createClubMember(db, actorUserId, {
    ...input,
    sourceType: "manual",
    sourceBatchId: null,
  });
}
