import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  getManagedMemberDetail,
  listManagedMembers,
} from "../app/lib/member-queries.server";
import { createClubMember } from "../app/lib/members.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const adminId = "managed-roster-query-admin";

function memberNumber() {
  return `Q-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}

async function createMember(input: {
  displayName: string;
  department?: string;
  status?: "active" | "suspended" | "resigned" | "expired" | "alumni";
}) {
  return createClubMember(getDb(), adminId, {
    memberNumber: memberNumber(),
    displayName: input.displayName,
    department: input.department ?? "Science",
    academicSession: "2025-2026",
    membershipStatus: input.status ?? "active",
    sourceType: "manual",
    reason: "Synthetic managed roster query fixture",
  });
}

beforeAll(async () => {
  await getDb().prepare(
    `INSERT OR IGNORE INTO "user"
      (id, name, email, emailVerified, createdAt, updatedAt)
     VALUES (?, 'Managed Roster Admin', 'managed-roster-admin@example.test', 1, ?, ?)`,
  ).bind(adminId, Date.now(), Date.now()).run();

  await getDb().prepare(
    `INSERT OR IGNORE INTO user_role_assignments
      (id, user_id, role_key, scope_type, valid_from, grant_reason)
     VALUES ('managed-roster-admin-executive', ?, 'executive_president',
             'global', ?, 'Synthetic managed roster query fixture')`,
  ).bind(adminId, new Date().toISOString()).run();
});

describe("managed member roster queries", () => {
  it("denies the administrative roster and detail to users without members.manage", async () => {
    await expect(
      listManagedMembers(getDb(), "unprivileged-roster-user"),
    ).rejects.toThrow(/do not have permission/i);

    await expect(
      getManagedMemberDetail(getDb(), "unprivileged-roster-user", crypto.randomUUID()),
    ).rejects.toThrow(/do not have permission/i);
  });

  it("paginates deterministically and filters by membership status", async () => {
    const prefix = `Pagination ${crypto.randomUUID().slice(0, 8)}`;
    for (let index = 0; index < 22; index += 1) {
      await createMember({
        displayName: `${prefix} Member ${String(index + 1).padStart(2, "0")}`,
        status: index % 2 === 0 ? "active" : "suspended",
      });
    }

    const first = await listManagedMembers(getDb(), adminId, {
      search: prefix,
      status: "active",
      page: 1,
      pageSize: 10,
    });
    const second = await listManagedMembers(getDb(), adminId, {
      search: prefix,
      status: "active",
      page: 2,
      pageSize: 10,
    });

    expect(first.total).toBe(11);
    expect(first.rows).toHaveLength(10);
    expect(first.pageCount).toBe(2);
    expect(second.page).toBe(2);
    expect(second.rows).toHaveLength(1);
    expect(first.rows.every((row) => row.membership_status === "active")).toBe(true);
    expect(first.rows.map((row) => row.display_name)).toEqual(
      [...first.rows.map((row) => row.display_name)].sort((a, b) =>
        a.localeCompare(b, "en", { sensitivity: "base" }),
      ),
    );
  });

  it("treats LIKE wildcards as literal search characters", async () => {
    const unique = crypto.randomUUID().slice(0, 8);
    await createMember({
      displayName: `Percent ${unique} 100% Member`,
      department: "Science",
    });
    await createMember({
      displayName: `Percent ${unique} 100X Member`,
      department: "Science",
    });

    const result = await listManagedMembers(getDb(), adminId, {
      search: `${unique} 100%`,
      pageSize: 25,
    });

    expect(result.total).toBe(1);
    expect(result.rows[0].display_name).toContain("100%");
  });

  it("returns only administrative member fields and audits roster reads", async () => {
    const id = await createMember({
      displayName: `Detail ${crypto.randomUUID().slice(0, 8)} Member`,
    });

    const list = await listManagedMembers(getDb(), adminId, {
      search: "Detail ",
    });
    expect(list.rows.some((row) => row.id === id)).toBe(true);
    expect(Object.keys(list.rows[0])).toEqual(
      expect.arrayContaining([
        "id",
        "member_number",
        "display_name",
        "department",
        "academic_session",
        "membership_status",
        "joined_at",
        "updated_at",
      ]),
    );
    expect(JSON.stringify(list.rows[0]).toLowerCase()).not.toMatch(
      /email|phone|address|guardian|blood|date_of_birth|identity_document/,
    );

    const audit = await getDb().prepare(
      `SELECT actor_user_id, event_key, target_type, reason, metadata_json
       FROM audit_events
       WHERE event_key = 'members.roster.listed'
       ORDER BY created_at DESC
       LIMIT 1`,
    ).first<{
      actor_user_id: string;
      event_key: string;
      target_type: string;
      reason: string;
      metadata_json: string;
    }>();

    expect(audit).toMatchObject({
      actor_user_id: adminId,
      event_key: "members.roster.listed",
      target_type: "member_roster",
      reason: "Administrative roster page viewed",
    });
    expect(audit?.metadata_json).not.toContain("Detail ");
  });

  it("returns lifecycle history, hides no audit fields from authorized admins, and audits detail reads", async () => {
    const id = await createMember({
      displayName: `History ${crypto.randomUUID().slice(0, 8)} Member`,
    });

    const detail = await getManagedMemberDetail(getDb(), adminId, id);
    expect(detail).toMatchObject({
      id,
      membership_status: "active",
      source_type: "manual",
      status_history: [
        {
          previous_status: null,
          new_status: "active",
          change_source: "manual",
          changed_by_name: "Managed Roster Admin",
        },
      ],
    });

    const audit = await getDb().prepare(
      `SELECT actor_user_id, event_key, target_type, target_id
       FROM audit_events
       WHERE event_key = 'members.roster.detail_viewed' AND target_id = ?
       LIMIT 1`,
    ).bind(id).first<{
      actor_user_id: string;
      event_key: string;
      target_type: string;
      target_id: string;
    }>();

    expect(audit).toEqual({
      actor_user_id: adminId,
      event_key: "members.roster.detail_viewed",
      target_type: "club_member",
      target_id: id,
    });
  });

  it("rejects invalid status, page and page-size filters", async () => {
    await expect(
      listManagedMembers(getDb(), adminId, { status: "pending" }),
    ).rejects.toThrow(/status is invalid/i);
    await expect(
      listManagedMembers(getDb(), adminId, { page: 0 }),
    ).rejects.toThrow(/page number is invalid/i);
    await expect(
      listManagedMembers(getDb(), adminId, { pageSize: 100 }),
    ).rejects.toThrow(/page size/i);
  });
});
