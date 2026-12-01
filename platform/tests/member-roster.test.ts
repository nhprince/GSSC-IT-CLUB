import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  changeClubMemberStatus,
  createClubMember,
  MemberConflictError,
} from "../app/lib/members.server";
import {
  createManuallyReviewedMember,
} from "../app/lib/member-admin.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const adminId = "roster-test-admin";

function memberNumber() {
  return `T-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}

function createInput(overrides: Partial<Parameters<typeof createClubMember>[2]> = {}) {
  return {
    memberNumber: memberNumber(),
    displayName: "Synthetic Test Member",
    department: "Science",
    academicSession: "2025-2026",
    membershipStatus: "active" as const,
    sourceType: "manual" as const,
    reason: "Synthetic fixture for member roster tests",
    ...overrides,
  };
}

beforeAll(async () => {
  await getDb()
    .prepare(
      `INSERT OR IGNORE INTO "user"
        (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES (?, 'Roster Test Admin', 'roster-admin@example.test', 1, ?, ?)`,
    )
    .bind(adminId, Date.now(), Date.now())
    .run();

  await getDb()
    .prepare(
      `INSERT OR IGNORE INTO user_role_assignments
        (id, user_id, role_key, scope_type, valid_from, grant_reason)
       VALUES ('roster-test-admin-executive', ?, 'executive_president', 'global', ?, 'Synthetic test fixture')`,
    )
    .bind(adminId, new Date().toISOString())
    .run();
});

describe("canonical member roster", () => {
  it("denies roster creation without the members.manage permission", async () => {
    await expect(
      createClubMember(getDb(), "unprivileged-nonexistent-user", createInput()),
    ).rejects.toThrow(/do not have permission/i);
  });

  it("creates a member, initial status event, and audit event atomically", async () => {
    const input = createInput();
    const id = await createClubMember(getDb(), adminId, input);

    const member = await getDb()
      .prepare(
        `SELECT member_number, display_name, membership_status, source_type,
                created_by_user_id, creation_reason
         FROM club_members WHERE id = ?`,
      )
      .bind(id)
      .first<{
        member_number: string;
        display_name: string;
        membership_status: string;
        source_type: string;
        created_by_user_id: string;
        creation_reason: string;
      }>();

    expect(member).toMatchObject({
      member_number: input.memberNumber,
      display_name: input.displayName,
      membership_status: "active",
      source_type: "manual",
      created_by_user_id: adminId,
      creation_reason: input.reason,
    });

    const history = await getDb()
      .prepare(
        `SELECT previous_status, new_status, reason, changed_by_user_id, change_source
         FROM member_status_events WHERE member_id = ?`,
      )
      .bind(id)
      .all<{
        previous_status: string | null;
        new_status: string;
        reason: string;
        changed_by_user_id: string;
        change_source: string;
      }>();

    expect(history.results).toHaveLength(1);
    expect(history.results[0]).toMatchObject({
      previous_status: null,
      new_status: "active",
      reason: input.reason,
      changed_by_user_id: adminId,
      change_source: "manual",
    });

    const audit = await getDb()
      .prepare(
        `SELECT event_key, actor_user_id, target_type, target_id
         FROM audit_events WHERE target_id = ?`,
      )
      .bind(id)
      .first<{
        event_key: string;
        actor_user_id: string;
        target_type: string;
        target_id: string;
      }>();

    expect(audit).toMatchObject({
      event_key: "members.created",
      actor_user_id: adminId,
      target_type: "club_member",
      target_id: id,
    });
  });

  it("does not create a manual member record without explicit decision confirmation", async () => {
    const number = memberNumber();
    const input = createInput({ memberNumber: number });

    await expect(
      createManuallyReviewedMember(getDb(), adminId, input, false),
    ).rejects.toThrow(/already recognized this person as a member/i);

    const member = await getDb()
      .prepare("SELECT id FROM club_members WHERE member_number = ?")
      .bind(number)
      .first();
    expect(member).toBeNull();
  });

  it("creates a manually reviewed member with actor, reason, history and audit attribution", async () => {
    const input = createInput({
      displayName: "Reviewed Manual Member",
      reason: "Recognized in approved committee minutes",
      sourceReference: "minutes:2026-11-27:item-4",
    });

    const id = await createManuallyReviewedMember(
      getDb(),
      adminId,
      input,
      true,
    );

    const member = await getDb()
      .prepare(
        `SELECT member_number, display_name, membership_status, source_type,
                source_reference, created_by_user_id, creation_reason
         FROM club_members WHERE id = ?`,
      )
      .bind(id)
      .first<{
        member_number: string;
        display_name: string;
        membership_status: string;
        source_type: string;
        source_reference: string;
        created_by_user_id: string;
        creation_reason: string;
      }>();

    expect(member).toMatchObject({
      member_number: input.memberNumber,
      display_name: input.displayName,
      membership_status: "active",
      source_type: "manual",
      source_reference: "minutes:2026-11-27:item-4",
      created_by_user_id: adminId,
      creation_reason: input.reason,
    });

    const statusEvent = await getDb()
      .prepare(
        `SELECT previous_status, new_status, reason, changed_by_user_id, change_source
         FROM member_status_events WHERE member_id = ? LIMIT 1`,
      )
      .bind(id)
      .first<{
        previous_status: string | null;
        new_status: string;
        reason: string;
        changed_by_user_id: string;
        change_source: string;
      }>();

    expect(statusEvent).toMatchObject({
      previous_status: null,
      new_status: "active",
      reason: input.reason,
      changed_by_user_id: adminId,
      change_source: "manual",
    });

    const audit = await getDb()
      .prepare(
        `SELECT event_key, actor_user_id, reason, target_id
         FROM audit_events WHERE target_id = ? AND event_key = 'members.created'`,
      )
      .bind(id)
      .first<{
        event_key: string;
        actor_user_id: string;
        reason: string;
        target_id: string;
      }>();

    expect(audit).toEqual({
      event_key: "members.created",
      actor_user_id: adminId,
      reason: input.reason,
      target_id: id,
    });
  });

  it("does not create members from an unverified application reference", async () => {
    await expect(
      createClubMember(
        getDb(),
        adminId,
        createInput({
          sourceType: "approved_application",
          sourceReference: "synthetic-application-reference",
        }),
      ),
    ).rejects.toThrow(/admission workflow verifies an approved decision/i);
  });

  it("rolls back the member and status event when the audit insert fails", async () => {
    const number = memberNumber();

    await getDb()
      .prepare(
        `CREATE TRIGGER roster_test_reject_create_audit
         BEFORE INSERT ON audit_events
         WHEN NEW.event_key = 'members.created'
         BEGIN
           SELECT RAISE(ABORT, 'synthetic audit insert failure');
         END`,
      )
      .run();

    try {
      await expect(
        createClubMember(
          getDb(),
          adminId,
          createInput({
            memberNumber: number,
            reason: `Atomic rollback check ${number}`,
          }),
        ),
      ).rejects.toThrow(/synthetic audit insert failure/i);
    } finally {
      await getDb().prepare("DROP TRIGGER IF EXISTS roster_test_reject_create_audit").run();
    }

    const member = await getDb()
      .prepare("SELECT id FROM club_members WHERE member_number = ?")
      .bind(number)
      .first<{ id: string }>();
    expect(member).toBeNull();

    const history = await getDb()
      .prepare("SELECT id FROM member_status_events WHERE reason = ?")
      .bind(`Atomic rollback check ${number}`)
      .all();
    expect(history.results).toHaveLength(0);
  });

  it("normalizes member numbers and rejects case-insensitive duplicates", async () => {
    const number = memberNumber();
    await createClubMember(getDb(), adminId, createInput({ memberNumber: number }));

    await expect(
      createClubMember(
        getDb(),
        adminId,
        createInput({ memberNumber: number.toLowerCase() }),
      ),
    ).rejects.toThrow();
  });

  it("requires a reason and preserves every membership status transition", async () => {
    const id = await createClubMember(getDb(), adminId, createInput());

    await expect(
      changeClubMemberStatus(getDb(), adminId, id, {
        membershipStatus: "suspended",
        reason: "   ",
      }),
    ).rejects.toThrow(/Reason/);

    const result = await changeClubMemberStatus(getDb(), adminId, id, {
      membershipStatus: "suspended",
      reason: "Temporary suspension for a synthetic test",
    });

    expect(result).toMatchObject({
      memberId: id,
      previousStatus: "active",
      membershipStatus: "suspended",
    });

    const history = await getDb()
      .prepare(
        `SELECT previous_status, new_status, reason, changed_by_user_id
         FROM member_status_events WHERE member_id = ? ORDER BY changed_at`,
      )
      .bind(id)
      .all<{
        previous_status: string | null;
        new_status: string;
        reason: string;
        changed_by_user_id: string;
      }>();

    expect(history.results).toHaveLength(2);
    expect(history.results[1]).toMatchObject({
      previous_status: "active",
      new_status: "suspended",
      reason: "Temporary suspension for a synthetic test",
      changed_by_user_id: adminId,
    });

    await expect(
      changeClubMemberStatus(getDb(), adminId, id, {
        membershipStatus: "suspended",
        reason: "Duplicate status request",
      }),
    ).rejects.toBeInstanceOf(MemberConflictError);
  });

  it("requires a committed CSV batch and records import provenance", async () => {
    const batchId = crypto.randomUUID();
    await getDb()
      .prepare(
        `INSERT INTO member_import_batches (
          id, source_kind, status, source_label, total_rows, accepted_rows,
          rejected_rows, summary_json, created_by_user_id, committed_by_user_id,
          committed_at, commit_reason
        ) VALUES (?, 'csv', 'committed', 'synthetic-fixture.csv', 1, 1, 0,
                  '{"accepted":1,"rejected":0}', ?, ?, ?, 'Synthetic committed test batch')`,
      )
      .bind(batchId, adminId, adminId, new Date().toISOString())
      .run();

    const id = await createClubMember(
      getDb(),
      adminId,
      createInput({ sourceType: "csv", sourceBatchId: batchId }),
    );

    const member = await getDb()
      .prepare("SELECT source_type, source_batch_id FROM club_members WHERE id = ?")
      .bind(id)
      .first<{ source_type: string; source_batch_id: string }>();

    expect(member).toEqual({ source_type: "csv", source_batch_id: batchId });

    const previewBatchId = crypto.randomUUID();
    await getDb()
      .prepare(
        `INSERT INTO member_import_batches (
          id, source_kind, status, source_label, total_rows, accepted_rows,
          rejected_rows, summary_json, created_by_user_id
        ) VALUES (?, 'csv', 'previewed', 'preview-only.csv', 1, 1, 0, '{"accepted":1}', ?)`,
      )
      .bind(previewBatchId, adminId)
      .run();

    await expect(
      createClubMember(
        getDb(),
        adminId,
        createInput({ sourceType: "csv", sourceBatchId: previewBatchId }),
      ),
    ).rejects.toThrow(/not committed/i);
  });

  it("keeps directory fields opt-in and excludes private contact attributes", async () => {
    const id = await createClubMember(getDb(), adminId, createInput());

    await getDb()
      .prepare("INSERT INTO member_directory_profiles (member_id) VALUES (?)")
      .bind(id)
      .run();

    const profile = await getDb()
      .prepare(
        `SELECT is_listed, show_department, show_academic_session,
                show_interests, show_skills, show_photo
         FROM member_directory_profiles WHERE member_id = ?`,
      )
      .bind(id)
      .first<Record<string, number>>();

    expect(profile).toEqual({
      is_listed: 0,
      show_department: 0,
      show_academic_session: 0,
      show_interests: 0,
      show_skills: 0,
      show_photo: 0,
    });

    const columns = await getDb()
      .prepare("PRAGMA table_info('member_directory_profiles')")
      .all<{ name: string }>();
    const columnNames = columns.results.map((column) => column.name);

    for (const privateField of [
      "email",
      "phone",
      "address",
      "date_of_birth",
      "blood_group",
      "guardian_phone",
      "identity_document",
      "attendance_history",
    ]) {
      expect(columnNames).not.toContain(privateField);
    }
  });

  it("prevents deletion or rewriting of official membership history", async () => {
    const id = await createClubMember(getDb(), adminId, createInput());
    const historyId = await getDb()
      .prepare("SELECT id FROM member_status_events WHERE member_id = ? LIMIT 1")
      .bind(id)
      .first<{ id: string }>();

    expect(historyId).not.toBeNull();

    await expect(
      getDb()
        .prepare("UPDATE member_status_events SET reason = 'tampered' WHERE id = ?")
        .bind(historyId!.id)
        .run(),
    ).rejects.toThrow(/append-only/i);

    await expect(
      getDb()
        .prepare("DELETE FROM member_status_events WHERE id = ?")
        .bind(historyId!.id)
        .run(),
    ).rejects.toThrow(/append-only/i);

    await expect(
      getDb().prepare("DELETE FROM club_members WHERE id = ?").bind(id).run(),
    ).rejects.toThrow(/status transitions/i);
  });
});
