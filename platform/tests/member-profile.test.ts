import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  createClubMember,
  MemberConflictError,
  MemberNotFoundError,
  updateClubMemberProfile,
} from "../app/lib/members.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const adminId = "profile-test-admin";

async function seedMember() {
  const id = await createClubMember(getDb(), adminId, {
    memberNumber: `P-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`,
    displayName: "Synthetic Profile Member",
    department: "Science",
    academicSession: "2025-2026",
    membershipStatus: "active",
    sourceType: "manual",
    reason: "Synthetic fixture for profile tests",
  });
  const row = await getDb()
    .prepare("SELECT updated_at FROM club_members WHERE id = ?")
    .bind(id)
    .first<{ updated_at: string }>();
  return { id, updatedAt: row!.updated_at };
}

beforeAll(async () => {
  await getDb()
    .prepare(
      `INSERT OR IGNORE INTO "user"
        (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES (?, 'Profile Test Admin', 'profile-admin@example.test', 1, ?, ?)`,
    )
    .bind(adminId, Date.now(), Date.now())
    .run();
  await getDb()
    .prepare(
      `INSERT OR IGNORE INTO user_role_assignments
        (id, user_id, role_key, scope_type, valid_from, grant_reason)
       VALUES ('profile-test-admin-executive', ?, 'executive_president', 'global', ?, 'Synthetic test fixture')`,
    )
    .bind(adminId, new Date().toISOString())
    .run();
});

describe("member profile editing", () => {
  it("denies edits without members.manage", async () => {
    const { id, updatedAt } = await seedMember();
    await expect(
      updateClubMemberProfile(getDb(), "nobody", id, {
        displayName: "X Y",
        reason: "test",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toThrow(/do not have permission/i);
  });

  it("updates fields and writes an audit event holding field names only", async () => {
    const { id, updatedAt } = await seedMember();
    const result = await updateClubMemberProfile(getDb(), adminId, id, {
      displayName: "Renamed Synthetic Member",
      department: null,
      academicSession: "2025-2026",
      reason: "Corrected spelling per officer review",
      expectedUpdatedAt: updatedAt,
    });
    expect(result.changedFields).toEqual(["display_name", "department"]);

    const member = await getDb()
      .prepare("SELECT display_name, department, updated_by_user_id FROM club_members WHERE id = ?")
      .bind(id)
      .first<{ display_name: string; department: string | null; updated_by_user_id: string }>();
    expect(member).toEqual({
      display_name: "Renamed Synthetic Member",
      department: null,
      updated_by_user_id: adminId,
    });

    const audit = await getDb()
      .prepare(
        `SELECT metadata_json, reason FROM audit_events
         WHERE event_key = 'members.profile_updated' AND target_id = ?`,
      )
      .bind(id)
      .first<{ metadata_json: string; reason: string }>();
    expect(JSON.parse(audit!.metadata_json)).toEqual({
      changedFields: ["display_name", "department"],
    });
    expect(audit!.metadata_json).not.toContain("Renamed");
  });

  it("rejects stale edits (optimistic concurrency)", async () => {
    const { id, updatedAt } = await seedMember();
    await updateClubMemberProfile(getDb(), adminId, id, {
      displayName: "First Edit",
      reason: "first",
      expectedUpdatedAt: updatedAt,
    });
    await expect(
      updateClubMemberProfile(getDb(), adminId, id, {
        displayName: "Second Edit",
        reason: "second",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toBeInstanceOf(MemberConflictError);
  });

  it("rejects no-op edits, blank names, missing reason and unknown members", async () => {
    const { id, updatedAt } = await seedMember();
    await expect(
      updateClubMemberProfile(getDb(), adminId, id, {
        displayName: "Synthetic Profile Member",
        department: "Science",
        academicSession: "2025-2026",
        reason: "no change",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toBeInstanceOf(MemberConflictError);
    await expect(
      updateClubMemberProfile(getDb(), adminId, id, {
        displayName: "   ",
        reason: "blank",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toThrow(/Display name/);
    await expect(
      updateClubMemberProfile(getDb(), adminId, id, {
        displayName: "Valid Name",
        reason: "  ",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toThrow(/Reason/);
    await expect(
      updateClubMemberProfile(getDb(), adminId, "missing-member", {
        displayName: "Valid Name",
        reason: "x",
        expectedUpdatedAt: updatedAt,
      }),
    ).rejects.toBeInstanceOf(MemberNotFoundError);
  });

  it("never alters member number, status or provenance", async () => {
    const { id, updatedAt } = await seedMember();
    const before = await getDb()
      .prepare("SELECT member_number, membership_status, source_type, joined_at FROM club_members WHERE id = ?")
      .bind(id)
      .first();
    await updateClubMemberProfile(getDb(), adminId, id, {
      displayName: "Another Name",
      reason: "profile only",
      expectedUpdatedAt: updatedAt,
    });
    const after = await getDb()
      .prepare("SELECT member_number, membership_status, source_type, joined_at FROM club_members WHERE id = ?")
      .bind(id)
      .first();
    expect(after).toEqual(before);
  });
});
