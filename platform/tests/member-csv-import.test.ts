import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  commitMemberCsvImport,
  MemberCsvImportError,
  parseMemberCsvText,
  previewMemberCsvImport,
  type MemberCsvColumnMapping,
} from "../app/lib/member-csv-import.server";
import { createClubMember } from "../app/lib/members.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const adminId = "member-csv-import-test-admin";
const mapping: MemberCsvColumnMapping = {
  memberNumber: "Member Number",
  displayName: "Full Name",
  department: "Department",
  academicSession: "Session",
  joinedAt: "Joined At",
};

function bytes(value: string) {
  return new TextEncoder().encode(value);
}

function memberNumber() {
  return `C-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function validCsv(overrides: {
  firstNumber?: string;
  secondNumber?: string;
  firstName?: string;
} = {}) {
  const firstNumber = overrides.firstNumber ?? memberNumber();
  const secondNumber = overrides.secondNumber ?? memberNumber();
  const firstName = overrides.firstName ?? "Synthetic Member, One";
  return [
    "Member Number,Full Name,Department,Session,Joined At",
    `${firstNumber},${csvCell(` ${firstName} `)},Science,2025-2026,2026-01-02`,
    `${secondNumber},Synthetic Member Two,Arts,2025-2026,2026-01-03`,
  ].join("\r\n");
}

async function preview(csv: string) {
  return previewMemberCsvImport(getDb(), adminId, {
    fileName: "synthetic-members.csv",
    bytes: bytes(csv),
    mapping,
  });
}

async function createExistingMember(number: string) {
  return createClubMember(getDb(), adminId, {
    memberNumber: number,
    displayName: "Existing Synthetic Member",
    membershipStatus: "active",
    sourceType: "manual",
    reason: "Existing member fixture for CSV import tests",
  });
}

beforeAll(async () => {
  await getDb().prepare(
    `INSERT OR IGNORE INTO "user"
      (id, name, email, emailVerified, createdAt, updatedAt)
     VALUES (?, 'CSV Import Test Admin', 'csv-import-admin@example.test', 1, ?, ?)`,
  ).bind(adminId, Date.now(), Date.now()).run();

  await getDb().prepare(
    `INSERT OR IGNORE INTO user_role_assignments
      (id, user_id, role_key, scope_type, valid_from, grant_reason)
     VALUES ('member-csv-import-test-executive', ?, 'executive_president',
             'global', ?, 'Synthetic CSV import test fixture')`,
  ).bind(adminId, new Date().toISOString()).run();
});

describe("reviewed member CSV import", () => {
  it("denies preview and commit without members.manage", async () => {
    await expect(
      previewMemberCsvImport(getDb(), "unprivileged-csv-user", {
        fileName: "members.csv",
        bytes: bytes(validCsv()),
        mapping,
      }),
    ).rejects.toThrow(/do not have permission/i);

    await expect(
      commitMemberCsvImport(getDb(), "unprivileged-csv-user", {
        batchId: crypto.randomUUID(),
        bytes: bytes(validCsv()),
        expectedChecksumSha256: "a".repeat(64),
        confirm: true,
        reason: "Unauthorized import attempt",
      }),
    ).rejects.toThrow(/do not have permission/i);
  });

  it("parses quoted fields, records a non-mutating preview, and stores no CSV rows", async () => {
    const csv = validCsv({ firstName: 'Member "Quoted", One' });
    const result = await preview(csv);

    expect(result).toMatchObject({
      totalRows: 2,
      acceptedRows: 2,
      rejectedRows: 0,
      rowErrors: [],
    });
    expect(result.rows[0].displayName).toBe('Member "Quoted", One');
    expect(result.rows[0].joinedAt).toBe("2026-01-02T00:00:00.000Z");

    const roster = await getDb()
      .prepare(
        "SELECT COUNT(*) AS count FROM club_members WHERE member_number IN (?, ?)",
      )
      .bind(result.rows[0].memberNumber, result.rows[1].memberNumber)
      .first<{ count: number }>();
    expect(roster?.count).toBe(0);

    const batch = await getDb().prepare(
      `SELECT status, source_checksum_sha256, total_rows, accepted_rows,
              rejected_rows, summary_json, mapping_json, expires_at
       FROM member_import_batches WHERE id = ?`,
    ).bind(result.batchId).first<{
      status: string;
      source_checksum_sha256: string;
      total_rows: number;
      accepted_rows: number;
      rejected_rows: number;
      summary_json: string;
      mapping_json: string;
      expires_at: string;
    }>();

    expect(batch).toMatchObject({
      status: "previewed",
      source_checksum_sha256: result.checksumSha256,
      total_rows: 2,
      accepted_rows: 2,
      rejected_rows: 0,
    });
    expect(batch?.expires_at).toBeTruthy();
    expect(batch?.summary_json).not.toContain("Synthetic Member");
    expect(batch?.summary_json).not.toContain(result.rows[0].memberNumber);
    expect(batch?.mapping_json).toContain('"memberNumber":0');
    expect(batch?.mapping_json).not.toContain("Member Number");

    const audit = await getDb().prepare(
      `SELECT event_key, actor_user_id, target_type, target_id, metadata_json
       FROM audit_events WHERE target_id = ? AND event_key = 'members.import.previewed'`,
    ).bind(result.batchId).first<{
      event_key: string;
      actor_user_id: string;
      target_type: string;
      target_id: string;
      metadata_json: string;
    }>();
    expect(audit).toMatchObject({
      event_key: "members.import.previewed",
      actor_user_id: adminId,
      target_type: "member_import_batch",
      target_id: result.batchId,
    });
    expect(audit?.metadata_json).not.toContain("Synthetic Member");
  });

  it("rejects malformed CSV, invalid UTF-8, formulas, and private-data columns", async () => {
    expect(() => parseMemberCsvText('Member Number,Full Name\nC-1,"not closed')).toThrow(
      MemberCsvImportError,
    );

    await expect(
      previewMemberCsvImport(getDb(), adminId, {
        fileName: "bad-encoding.csv",
        bytes: new Uint8Array([0xc3, 0x28]),
        mapping,
      }),
    ).rejects.toMatchObject({ code: "INVALID_UTF8" });

    const formulaCsv = [
      "Member Number,Full Name,Department,Session,Joined At",
      "=1+1,Formula,Science,2025-2026,2026-01-01",
    ].join("\\n");
    const formulaPreview = await preview(formulaCsv);
    expect(formulaPreview.rowErrors).toEqual([
      { rowNumber: 2, codes: ["FORMULA_CELL"] },
    ]);

    const sensitiveCsv = [
      "Member Number,Full Name,Email,Department,Session,Joined At",
      "C-123,Private Person,private@example.test,Science,2025-2026,2026-01-01",
    ].join("\\n");
    await expect(preview(sensitiveCsv)).rejects.toMatchObject({
      code: "SENSITIVE_COLUMNS",
    });

    await expect(
      previewMemberCsvImport(getDb(), adminId, {
        fileName: "too-large.csv",
        bytes: new Uint8Array(1024 * 1024 + 1),
        mapping,
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("rejects impossible calendar dates instead of normalizing them", async () => {
    const csv = [
      "Member Number,Full Name,Department,Session,Joined At",
      `${memberNumber()},Invalid Date,Science,2025-2026,2026-02-30`,
    ].join("\\n");
    const result = await preview(csv);

    expect(result).toMatchObject({
      totalRows: 1,
      acceptedRows: 0,
      rejectedRows: 1,
    });
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, codes: ["INVALID_JOINED_AT"] },
    ]);
  });

  it("detects duplicate IDs and refuses partial commits", async () => {
    const number = memberNumber();
    const csv = [
      "Member Number,Full Name,Department,Session,Joined At",
      `${number},First Member,Science,2025-2026,2026-01-01`,
      `${number},Duplicate Member,Science,2025-2026,2026-01-02`,
    ].join("\n");
    const result = await preview(csv);

    expect(result).toMatchObject({
      totalRows: 2,
      acceptedRows: 1,
      rejectedRows: 1,
    });
    expect(result.rowErrors).toEqual([
      { rowNumber: 3, codes: ["DUPLICATE_IN_FILE"] },
    ]);

    await expect(
      commitMemberCsvImport(getDb(), adminId, {
        batchId: result.batchId,
        bytes: bytes(csv),
        expectedChecksumSha256: result.checksumSha256,
        confirm: true,
        reason: "Attempted partial import",
      }),
    ).rejects.toMatchObject({ code: "IMPORT_HAS_REJECTED_ROWS" });

    const member = await getDb()
      .prepare("SELECT id FROM club_members WHERE member_number = ?")
      .bind(number)
      .first();
    expect(member).toBeNull();
  });

  it("requires the exact reviewed checksum and creates members atomically", async () => {
    const csv = validCsv();
    const result = await preview(csv);

    await expect(
      commitMemberCsvImport(getDb(), adminId, {
        batchId: result.batchId,
        bytes: bytes(csv + "\n"),
        expectedChecksumSha256: result.checksumSha256,
        confirm: true,
        reason: "Synthetic checksum mismatch",
      }),
    ).rejects.toMatchObject({ code: "CHECKSUM_MISMATCH" });

    const committed = await commitMemberCsvImport(getDb(), adminId, {
      batchId: result.batchId,
      bytes: bytes(csv),
      expectedChecksumSha256: result.checksumSha256,
      confirm: true,
      reason: "Reviewed synthetic roster import",
    });

    expect(committed).toMatchObject({
      batchId: result.batchId,
      totalRows: 2,
      createdMembers: 2,
    });

    const batch = await getDb().prepare(
      `SELECT status, committed_by_user_id, committed_at, commit_reason, commit_id
       FROM member_import_batches WHERE id = ?`,
    ).bind(result.batchId).first<{
      status: string;
      committed_by_user_id: string;
      committed_at: string;
      commit_reason: string;
      commit_id: string;
    }>();
    expect(batch).toMatchObject({
      status: "committed",
      committed_by_user_id: adminId,
      commit_reason: "Reviewed synthetic roster import",
      commit_id: committed.commitId,
    });

    const members = await getDb().prepare(
      `SELECT member_number, display_name, membership_status, source_type, source_batch_id
       FROM club_members WHERE source_batch_id = ? ORDER BY member_number`,
    ).bind(result.batchId).all<{
      member_number: string;
      display_name: string;
      membership_status: string;
      source_type: string;
      source_batch_id: string;
    }>();
    expect(members.results).toHaveLength(2);
    expect(members.results.every((member) =>
      member.membership_status === "active" &&
      member.source_type === "csv" &&
      member.source_batch_id === result.batchId
    )).toBe(true);

    const histories = await getDb().prepare(
      "SELECT COUNT(*) AS count FROM member_status_events WHERE member_id IN (SELECT id FROM club_members WHERE source_batch_id = ?)",
    ).bind(result.batchId).first<{ count: number }>();
    expect(histories?.count).toBe(2);

    const audit = await getDb().prepare(
      `SELECT COUNT(*) AS count
       FROM audit_events
       WHERE target_id = ? AND event_key = 'members.import.committed'`,
    ).bind(result.batchId).first<{ count: number }>();
    expect(audit?.count).toBe(1);

    await expect(
      commitMemberCsvImport(getDb(), adminId, {
        batchId: result.batchId,
        bytes: bytes(csv),
        expectedChecksumSha256: result.checksumSha256,
        confirm: true,
        reason: "Second commit must fail",
      }),
    ).rejects.toMatchObject({ code: "BATCH_NOT_PREVIEWED" });
  });

  it("rechecks existing member numbers at commit time", async () => {
    const number = memberNumber();
    const csv = [
      "Member Number,Full Name,Department,Session,Joined At",
      `${number},Candidate Member,Science,2025-2026,2026-01-01`,
    ].join("\n");
    const result = await preview(csv);
    await createExistingMember(number);

    await expect(
      commitMemberCsvImport(getDb(), adminId, {
        batchId: result.batchId,
        bytes: bytes(csv),
        expectedChecksumSha256: result.checksumSha256,
        confirm: true,
        reason: "Revalidation after concurrent roster change",
      }),
    ).rejects.toMatchObject({ code: "RECONCILIATION_CHANGED" });

    const imported = await getDb().prepare(
      "SELECT COUNT(*) AS count FROM club_members WHERE source_batch_id = ?",
    ).bind(result.batchId).first<{ count: number }>();
    expect(imported?.count).toBe(0);
  });

  it("rolls back the entire import when a member audit insert fails", async () => {
    const csv = validCsv();
    const result = await preview(csv);

    await getDb().prepare(
      `CREATE TRIGGER member_csv_test_reject_member_audit
       BEFORE INSERT ON audit_events
       WHEN NEW.event_key = 'members.created'
       BEGIN
         SELECT RAISE(ABORT, 'synthetic member audit failure');
       END`,
    ).run();

    try {
      await expect(
        commitMemberCsvImport(getDb(), adminId, {
          batchId: result.batchId,
          bytes: bytes(csv),
          expectedChecksumSha256: result.checksumSha256,
          confirm: true,
          reason: "Synthetic atomic rollback check",
        }),
      ).rejects.toThrow(/synthetic member audit failure/i);
    } finally {
      await getDb()
        .prepare("DROP TRIGGER IF EXISTS member_csv_test_reject_member_audit")
        .run();
    }

    const batch = await getDb().prepare(
      "SELECT status, commit_id FROM member_import_batches WHERE id = ?",
    ).bind(result.batchId).first<{ status: string; commit_id: string | null }>();
    expect(batch).toEqual({ status: "previewed", commit_id: null });

    const members = await getDb().prepare(
      "SELECT COUNT(*) AS count FROM club_members WHERE source_batch_id = ?",
    ).bind(result.batchId).first<{ count: number }>();
    expect(members?.count).toBe(0);
  });

  it("allows only one concurrent commit of the same preview", async () => {
    const csv = validCsv();
    const result = await preview(csv);
    const args = {
      batchId: result.batchId,
      bytes: bytes(csv),
      expectedChecksumSha256: result.checksumSha256,
      confirm: true as const,
      reason: "Concurrent synthetic import attempt",
    };

    const attempts = await Promise.allSettled([
      commitMemberCsvImport(getDb(), adminId, args),
      commitMemberCsvImport(getDb(), adminId, args),
    ]);

    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === "rejected")).toHaveLength(1);

    const members = await getDb().prepare(
      "SELECT COUNT(*) AS count FROM club_members WHERE source_batch_id = ?",
    ).bind(result.batchId).first<{ count: number }>();
    expect(members?.count).toBe(2);

    const audits = await getDb().prepare(
      `SELECT COUNT(*) AS count FROM audit_events
       WHERE target_id = ? AND event_key = 'members.import.committed'`,
    ).bind(result.batchId).first<{ count: number }>();
    expect(audits?.count).toBe(1);
  });

  it("enforces the 25-row batch limit", async () => {
    const rows = Array.from({ length: 26 }, (_, index) =>
      `${memberNumber()},Member ${index + 1},Science,2025-2026,`,
    );
    const csv = ["Member Number,Full Name,Department,Session,Joined At", ...rows].join("\n");

    await expect(preview(csv)).rejects.toMatchObject({
      code: "ROW_LIMIT_EXCEEDED",
    });
  });
});
