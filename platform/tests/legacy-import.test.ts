import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  ApplicationNotFoundError,
  ApplicationValidationError,
  approveApplication,
  getApplicationDetail,
  getApplicationMedia,
} from "../app/lib/applications.server";
import { normalizePhone, normalizeStudentId } from "../app/lib/applications.shared";
import {
  buildImportStatements,
  emptyReport,
  legacyTimestampToIso,
  normalizeBloodGroup,
  normalizeSession,
  normalizeSocialLink,
  parseInterests,
  tallyWarnings,
  transformLegacyRow,
  type LegacyRow,
  type TransformResult,
} from "../app/lib/legacy-applications.shared";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const president = "legacy-test-president";
const readerOnly = "legacy-test-reader";
const bystander = "legacy-test-bystander";
let counter = 0;

function jpegDataUri(size = 300, mime = "image/jpeg") {
  const bytes = new Uint8Array(size);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  for (let index = 3; index < size; index += 1) bytes[index] = index % 251;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(binary)}`;
}

function legacyRow(overrides: Partial<LegacyRow> = {}): LegacyRow {
  counter += 1;
  return {
    id: 5000 + counter,
    full_name: `Legacy Applicant ${counter}`,
    date_of_birth: "2009-03-14",
    blood_group: "O+",
    profile_photo: jpegDataUri(400),
    student_id: `LEG-${9000 + counter}`,
    department: "Science",
    year: "HSC 1st Year",
    session: "2025-2026",
    email: `legacy${counter}@example.test`,
    phone: `0171000${String(1000 + counter).slice(-4)}`,
    present_address: "1 Test Road",
    permanent_address: "2 Village Lane",
    guardian_name: "Synthetic Guardian",
    guardian_phone: "01800000000",
    reason_to_join: "Likes coding",
    previous_experience: null,
    interests: '["Web","AI"]',
    social_link: "https://example.test/me",
    id_document_photo: jpegDataUri(500),
    created_at: "2026-10-05 14:30:00",
    confirmation_status: "confirmed",
    confirmed_at: "2026-10-05 14:31:10",
    ...overrides,
  };
}

async function transform(overrides: Partial<LegacyRow> = {}) {
  return transformLegacyRow(legacyRow(overrides), new Date("2026-12-03T00:00:00Z"));
}

function ok(result: TransformResult) {
  if (!result.ok) throw new Error(`Expected success, got: ${result.reasons.join(", ")}`);
  return result;
}

async function runImport(row: LegacyRow, batchId = "batch-test") {
  const result = ok(await transformLegacyRow(row, new Date("2026-12-03T00:00:00Z")));
  const statements = buildImportStatements(
    result,
    { applicationId: crypto.randomUUID(), eventId: crypto.randomUUID(), batchId, importedAt: "2026-12-03T08:00:00.000Z" },
    result.media.map(() => crypto.randomUUID()),
  );
  const db = getDb();
  await db.batch(statements.map((statement) => db.prepare(statement.sql).bind(...statement.params)));
  return { result, statements };
}

async function count(sql: string, ...params: unknown[]) {
  const row = await getDb().prepare(sql).bind(...params).first<{ n: number }>();
  return row!.n;
}

beforeAll(async () => {
  const db = getDb();
  await db
    .prepare(
      `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES (?, 'Legacy Test President', 'legacy-pres@example.test', 1, ?, ?)`,
    )
    .bind(president, Date.now(), Date.now())
    .run();
  await db
    .prepare(
      `INSERT OR IGNORE INTO user_role_assignments
        (id, user_id, role_key, scope_type, valid_from, grant_reason)
       VALUES ('legacy-test-president-role', ?, 'executive_president', 'global', ?, 'fixture')`,
    )
    .bind(president, new Date().toISOString())
    .run();

  await db
    .prepare("INSERT OR IGNORE INTO role_definitions (role_key, label, description) VALUES ('legacy_test_reader', 'Reader', 'test')")
    .run();
  await db
    .prepare("INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES ('legacy_test_reader', 'applications.read')")
    .run();
  for (const [id, role] of [[readerOnly, "legacy_test_reader"], [bystander, null]] as const) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
         VALUES (?, ?, ?, 1, ?, ?)`,
      )
      .bind(id, `Name of ${id}`, `${id}@example.test`, Date.now(), Date.now())
      .run();
    if (role) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO user_role_assignments
            (id, user_id, role_key, scope_type, valid_from, grant_reason)
           VALUES (?, ?, ?, 'global', ?, 'fixture')`,
        )
        .bind(`${id}-${role}`, id, role, new Date().toISOString())
        .run();
    }
  }
});

describe("field normalization", () => {
  it("canonicalizes the academic session spellings found in the legacy data", () => {
    const cases: Array<[string, string]> = [
      ["2026-2027", "2026-2027"],
      ["2025-26", "2025-2026"],
      ["26-27", "2026-2027"],
      ["2026 2027", "2026-2027"],
      ["2026/27", "2026-2027"],
      ["2025\u20132026", "2025-2026"],
      ["2026", "2026"],
      ["2026-2029", "2026-2029"],
      ["spring", "spring"],
    ];
    for (const [input, expected] of cases) expect(normalizeSession(input)).toBe(expected);
  });

  it("reads blood groups written many ways and refuses to guess", () => {
    const cases: Array<[string, string | null]> = [
      ["O+", "O+"],
      ["a positive", "A+"],
      ["AB +ve", "AB+"],
      ["B Negative", "B-"],
      ["o-", "O-"],
      ["AB-ve", "AB-"],
      ["unknown", null],
      ["C+", null],
    ];
    for (const [input, expected] of cases) expect(normalizeBloodGroup(input)).toBe(expected);
  });

  it("repairs bare domains and drops unusable social links", () => {
    expect(normalizeSocialLink("https://facebook.com/x")).toEqual({ link: "https://facebook.com/x" });
    expect(normalizeSocialLink("facebook.com/someone")).toEqual({
      link: "https://facebook.com/someone",
      warning: "social_link_scheme_added",
    });
    expect(normalizeSocialLink("@handle")).toEqual({ link: null, warning: "social_link_unusable" });
    expect(normalizeSocialLink("javascript:alert(1)")).toEqual({ link: null, warning: "social_link_unusable" });
    expect(normalizeSocialLink("   ")).toEqual({ link: null });
  });

  it("parses interests from JSON, plain text, and caps them", () => {
    expect(parseInterests('["Web","AI"]').json).toBe('["Web","AI"]');
    expect(parseInterests("Web, AI ,Design").json).toBe('["Web","AI","Design"]');
    expect(parseInterests("").json).toBeNull();
    const many = JSON.stringify(Array.from({ length: 15 }, (_, i) => `item${i}`));
    const capped = parseInterests(many);
    expect(capped.truncated).toBe(true);
    expect(JSON.parse(capped.json!)).toHaveLength(12);
  });

  it("reads phone numbers and student IDs written in Bengali digits", async () => {
    expect(normalizePhone("\u09E6\u09E7\u09ED\u09EE\u09EE\u09EE\u09EF\u09EF\u09E9\u09E8\u09EB")).toBe("01788899325");
    expect(normalizePhone("+\u09EE\u09EE\u09E6 \u09E7\u09ED\u09E7\u09E8-\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE")).toBe("01712345678");
    expect(normalizePhone("\u0660\u0661\u0667\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668")).toBe("01712345678");
    expect(normalizeStudentId(" \u09E7\u09E8\u09E9 a ")).toBe("123A");

    const result = ok(await transform({ phone: "\u09E6\u09E7\u09ED\u09EE\u09EE\u09EE\u09EF\u09EF\u09E9\u09E8\u09EB" }));
    expect(result.application.phoneNormalized).toBe("01788899325");
    expect(result.application.phone).toBe("\u09E6\u09E7\u09ED\u09EE\u09EE\u09EE\u09EF\u09EF\u09E9\u09E8\u09EB");
  });

  it("converts SQLite timestamps to ISO and rejects nonsense", () => {
    expect(legacyTimestampToIso("2026-09-26 17:09:25")).toBe("2026-09-26T17:09:25.000Z");
    expect(legacyTimestampToIso("2026-13-45 99:00:00")).toBeNull();
    expect(legacyTimestampToIso(null)).toBeNull();
  });
});

describe("row transformation", () => {
  it("maps a clean row faithfully and never implies admission", async () => {
    const result = ok(await transform());
    expect(result.warnings).toEqual([]);
    expect(result.raw).toEqual({});
    expect(result.application).toMatchObject({
      dateOfBirth: "2009-03-14",
      bloodGroup: "O+",
      session: "2025-2026",
      submittedAt: "2026-10-05T14:30:00.000Z",
      receiptEmailStatus: "sent",
      receiptEmailSentAt: "2026-10-05T14:31:10.000Z",
    });
    expect(result.application).not.toHaveProperty("status");
    expect(result.media.map((media) => media.kind)).toEqual(["profile_photo", "id_document"]);
  });

  it("maps confirmation only to receipt-email state", async () => {
    const pending = ok(await transform({ confirmation_status: "pending", confirmed_at: null }));
    expect(pending.application).toMatchObject({ receiptEmailStatus: "pending", receiptEmailSentAt: null });

    const odd = ok(await transform({ confirmation_status: "weird" }));
    expect(odd.application.receiptEmailStatus).toBe("pending");
    expect(odd.warnings).toContain("unknown_confirmation_status");
    expect(odd.raw.confirmation_status).toBe("weird");

    const noStamp = ok(await transform({ confirmed_at: null }));
    expect(noStamp.application.receiptEmailStatus).toBe("sent");
    expect(noStamp.warnings).toContain("confirmed_without_valid_timestamp");
  });

  it("flags and preserves everything it changes or discards", async () => {
    const result = ok(
      await transform({
        session: "26-27",
        blood_group: "A positive",
        social_link: "@someone",
        date_of_birth: "2999-01-01",
        interests: "Web, AI",
        profile_photo: null,
      }),
    );
    expect(result.application).toMatchObject({
      session: "2026-2027",
      bloodGroup: "A+",
      socialLink: null,
      dateOfBirth: null,
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        "session_normalized",
        "blood_group_normalized",
        "social_link_unusable",
        "dob_in_future_removed",
      ]),
    );
    expect(result.raw).toMatchObject({
      session: "26-27",
      blood_group: "A positive",
      social_link: "@someone",
      date_of_birth: "2999-01-01",
    });
    expect(result.media.map((media) => media.kind)).toEqual(["id_document"]);
  });

  it("keeps implausible but possible birth dates and warns", async () => {
    const result = ok(await transform({ date_of_birth: "2026-03-10" }));
    expect(result.application.dateOfBirth).toBe("2026-03-10");
    expect(result.warnings).toContain("dob_implausible_age");
  });

  it("quarantines rows with unrecoverable defects instead of dropping them", async () => {
    const cases: Array<[Partial<LegacyRow>, string]> = [
      [{ full_name: "  " }, "missing:full_name"],
      [{ email: "not-an-email" }, "invalid:email"],
      [{ phone: "12" }, "invalid:phone"],
      [{ student_id: "x".repeat(41) }, "field_too_long:student_id"],
      [{ present_address: "x".repeat(501) }, "field_too_long:present_address"],
      [{ created_at: "yesterday" }, "invalid:created_at"],
      [{ profile_photo: "data:image/jpeg;base64,@@@" }, "profile_photo_invalid"],
      [{ id_document_photo: `data:image/jpeg;base64,${btoa("this is not an image")}` }, "id_document_not_an_image"],
      [{ profile_photo: jpegDataUri(1_100_000) }, "profile_photo_too_large"],
    ];
    for (const [overrides, reason] of cases) {
      const result = await transform(overrides);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reasons).toContain(reason);
    }
    const multiple = await transform({ full_name: "", email: "bad" });
    expect(multiple.ok === false && multiple.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("verifies image type by content, not by the declared label", async () => {
    const mislabeled = ok(await transform({ profile_photo: jpegDataUri(300, "image/png") }));
    expect(mislabeled.media[0].mimeType).toBe("image/jpeg");
    expect(mislabeled.warnings).toContain("profile_photo_mime_corrected");
  });

  it("computes byte size and checksum from the decoded bytes", async () => {
    const dataUri = jpegDataUri(777);
    const result = ok(await transform({ profile_photo: dataUri }));
    const media = result.media[0];
    expect(media.byteSize).toBe(777);

    const bytes = Uint8Array.from(atob(media.dataBase64), (c) => c.charCodeAt(0));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const expected = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(media.sha256).toBe(expected);
    expect(media.sha256).toHaveLength(64);
  });

  it("tallies warnings for reporting", () => {
    const report = emptyReport();
    tallyWarnings(report, ["a", "b"]);
    tallyWarnings(report, ["a"]);
    expect(report.warningCounts).toEqual({ a: 2, b: 1 });
  });
});

describe("database import", () => {
  it("writes the application, history event and media with original timestamps", async () => {
    const db = getDb();
    const row = legacyRow({ session: "25-26", blood_group: "B positive" });
    await runImport(row);

    const application = await db
      .prepare("SELECT * FROM applications WHERE legacy_id = ?")
      .bind(row.id)
      .first<Record<string, string | number | null>>();
    expect(application).toMatchObject({
      legacy_id: row.id,
      status: "submitted",
      source: "legacy_migration",
      submitted_at: "2026-10-05T14:30:00.000Z",
      session: "2025-2026",
      blood_group: "B+",
      receipt_email_status: "sent",
      receipt_email_sent_at: "2026-10-05T14:31:10.000Z",
      created_by_user_id: null,
    });

    const events = await db
      .prepare("SELECT event_kind, occurred_at, actor_user_id, metadata_json FROM application_events WHERE application_id = ?")
      .bind(application!.id)
      .all<{ event_kind: string; occurred_at: string; actor_user_id: string | null; metadata_json: string }>();
    expect(events.results).toHaveLength(1);
    expect(events.results[0]).toMatchObject({
      event_kind: "submitted",
      occurred_at: "2026-10-05T14:30:00.000Z",
      actor_user_id: null,
    });
    expect(JSON.parse(events.results[0].metadata_json)).toMatchObject({
      source: "legacy_migration",
      legacyId: row.id,
      batchId: "batch-test",
      warnings: ["session_normalized", "blood_group_normalized"],
      raw: { session: "25-26", blood_group: "B positive" },
    });

    const media = await db
      .prepare("SELECT kind, mime_type, byte_size, length(data_base64) AS encoded FROM application_media WHERE application_id = ? ORDER BY kind")
      .bind(application!.id)
      .all<{ kind: string; mime_type: string; byte_size: number; encoded: number }>();
    expect(media.results).toEqual([
      { kind: "id_document", mime_type: "image/jpeg", byte_size: 500, encoded: 4 * Math.ceil(500 / 3) },
      { kind: "profile_photo", mime_type: "image/jpeg", byte_size: 400, encoded: 4 * Math.ceil(400 / 3) },
    ]);
  });

  it("is idempotent: re-running creates no duplicate applications, events or media", async () => {
    const row = legacyRow();
    await runImport(row);
    const before = [
      await count("SELECT COUNT(*) AS n FROM applications WHERE legacy_id = ?", row.id),
      await count("SELECT COUNT(*) AS n FROM application_events e JOIN applications a ON a.id = e.application_id WHERE a.legacy_id = ?", row.id),
      await count("SELECT COUNT(*) AS n FROM application_media m JOIN applications a ON a.id = m.application_id WHERE a.legacy_id = ?", row.id),
    ];
    expect(before).toEqual([1, 1, 2]);

    await runImport(row);
    await runImport(row);
    const after = [
      await count("SELECT COUNT(*) AS n FROM applications WHERE legacy_id = ?", row.id),
      await count("SELECT COUNT(*) AS n FROM application_events e JOIN applications a ON a.id = e.application_id WHERE a.legacy_id = ?", row.id),
      await count("SELECT COUNT(*) AS n FROM application_media m JOIN applications a ON a.id = m.application_id WHERE a.legacy_id = ?", row.id),
    ];
    expect(after).toEqual(before);
  });

  it("repairs missing media on a re-run without touching the rest", async () => {
    const db = getDb();
    const row = legacyRow();
    const result = ok(await transformLegacyRow(row, new Date("2026-12-03T00:00:00Z")));
    const context = {
      applicationId: crypto.randomUUID(),
      eventId: crypto.randomUUID(),
      batchId: "partial",
      importedAt: "2026-12-03T08:00:00.000Z",
    };
    const statements = buildImportStatements(result, context, result.media.map(() => crypto.randomUUID()));
    // Simulate an interrupted run: only the application and event were written.
    await db.batch(statements.slice(0, 2).map((s) => db.prepare(s.sql).bind(...s.params)));
    expect(await count("SELECT COUNT(*) AS n FROM application_media m JOIN applications a ON a.id = m.application_id WHERE a.legacy_id = ?", row.id)).toBe(0);

    await runImport(row);
    expect(await count("SELECT COUNT(*) AS n FROM applications WHERE legacy_id = ?", row.id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM application_events e JOIN applications a ON a.id = e.application_id WHERE a.legacy_id = ?", row.id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM application_media m JOIN applications a ON a.id = m.application_id WHERE a.legacy_id = ?", row.id)).toBe(2);
  });

  it("imports people who applied twice and lets duplicate detection flag them", async () => {
    const db = getDb();
    const first = legacyRow({ student_id: "TWICE-1", email: "twice-a@example.test" });
    const second = legacyRow({ student_id: " twice-1 ", email: "twice-b@example.test" });
    await runImport(first);
    await runImport(second);

    const application = await db
      .prepare("SELECT id FROM applications WHERE legacy_id = ?")
      .bind(second.id)
      .first<{ id: string }>();
    const detail = await getApplicationDetail(db, president, application!.id);
    expect(detail.duplicates).toHaveLength(1);
    expect(detail.duplicates[0].matched_on).toContain("student_id");
  });

  it("produces ordinary applications that follow the normal approval path", async () => {
    const db = getDb();
    const row = legacyRow({ full_name: "Imported Then Approved" });
    await runImport(row);
    const application = await db
      .prepare("SELECT id, updated_at FROM applications WHERE legacy_id = ?")
      .bind(row.id)
      .first<{ id: string; updated_at: string }>();

    expect(await count("SELECT COUNT(*) AS n FROM club_members WHERE source_reference = ?", application!.id)).toBe(0);

    const result = await approveApplication(db, president, application!.id, {
      expectedUpdatedAt: application!.updated_at,
      note: "Approved after review of migrated application",
    });
    expect(result.outcome).toBe("activated");
    const member = await db
      .prepare("SELECT display_name, membership_status, source_type FROM club_members WHERE id = ?")
      .bind(result.memberId)
      .first();
    expect(member).toEqual({
      display_name: "Imported Then Approved",
      membership_status: "active",
      source_type: "approved_application",
    });
  });

  it("enforces media integrity and immutability in the database", async () => {
    const db = getDb();
    const row = legacyRow();
    await runImport(row);
    const application = await db
      .prepare("SELECT id FROM applications WHERE legacy_id = ?")
      .bind(row.id)
      .first<{ id: string }>();

    await expect(
      db.prepare("UPDATE application_media SET byte_size = 5 WHERE application_id = ?").bind(application!.id).run(),
    ).rejects.toThrow(/immutable/i);
    await expect(
      db.prepare("DELETE FROM application_media WHERE application_id = ?").bind(application!.id).run(),
    ).rejects.toThrow(/immutable/i);

    const insert = (kind: string, mime: string, size: number, sha: string, data: string) =>
      db
        .prepare(
          `INSERT INTO application_media (id, application_id, kind, mime_type, byte_size, sha256, data_base64, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), application!.id, kind, mime, size, sha, data, new Date().toISOString())
        .run();

    const goodSha = "a".repeat(64);
    await expect(insert("profile_photo", "image/jpeg", 3, goodSha, "AAAA")).rejects.toThrow(/UNIQUE|constraint/i);
    await expect(insert("selfie", "image/jpeg", 3, goodSha, "AAAA")).rejects.toThrow(/CHECK|constraint/i);
    await expect(insert("id_document", "image/gif", 3, goodSha, "AAAA")).rejects.toThrow(/CHECK|constraint/i);
    await expect(insert("id_document", "image/jpeg", 3, "XYZ", "AAAA")).rejects.toThrow(/CHECK|constraint/i);
    await expect(insert("id_document", "image/jpeg", 3, goodSha, "AAAAAAAA")).rejects.toThrow(/CHECK|constraint/i);
    await expect(insert("id_document", "image/jpeg", 2_000_000, goodSha, "AAAA")).rejects.toThrow(/CHECK|constraint/i);
  });

  it("records permanent import batches", async () => {
    const db = getDb();
    await db
      .prepare(
        `INSERT INTO legacy_import_batches
          (id, source, started_at, finished_at, rows_seen, rows_imported, rows_skipped_existing, rows_quarantined, media_imported, report_json)
         VALUES ('batch-record-1', 'test', ?, ?, 10, 9, 0, 1, 18, '{}')`,
      )
      .bind(new Date().toISOString(), new Date().toISOString())
      .run();
    await expect(db.prepare("UPDATE legacy_import_batches SET rows_seen = 1 WHERE id = 'batch-record-1'").run()).rejects.toThrow(/permanent/i);
    await expect(db.prepare("DELETE FROM legacy_import_batches WHERE id = 'batch-record-1'").run()).rejects.toThrow(/permanent/i);
  });
});

describe("applicant media access", () => {
  async function importedId(row: LegacyRow) {
    await runImport(row);
    const found = await getDb()
      .prepare("SELECT id FROM applications WHERE legacy_id = ?")
      .bind(row.id)
      .first<{ id: string }>();
    return found!.id;
  }

  it("returns the exact stored bytes after verifying integrity, and audits the view", async () => {
    const db = getDb();
    const row = legacyRow({ profile_photo: jpegDataUri(1234) });
    const id = await importedId(row);

    const file = await getApplicationMedia(db, president, id, "profile_photo");
    expect(file.mimeType).toBe("image/jpeg");
    expect(file.bytes).toHaveLength(1234);
    expect([...file.bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

    const original = Uint8Array.from(atob(row.profile_photo!.split(",")[1]), (c) => c.charCodeAt(0));
    expect([...file.bytes]).toEqual([...original]);

    const audit = await db
      .prepare("SELECT actor_user_id, metadata_json FROM audit_events WHERE event_key = 'applications.media_viewed' AND target_id = ?")
      .bind(id)
      .first<{ actor_user_id: string; metadata_json: string }>();
    expect(audit!.actor_user_id).toBe(president);
    expect(JSON.parse(audit!.metadata_json)).toEqual({ kind: "profile_photo", sha256: file.sha256 });
  });

  it("restricts photos and ID documents to reviewers and approvers", async () => {
    const db = getDb();
    const id = await importedId(legacyRow());
    for (const user of [readerOnly, bystander]) {
      await expect(getApplicationMedia(db, user, id, "profile_photo")).rejects.toThrow(/permission/i);
      await expect(getApplicationMedia(db, user, id, "id_document")).rejects.toThrow(/permission/i);
    }
    expect(
      await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_key = 'applications.media_viewed' AND target_id = ?", id),
    ).toBe(0);
  });

  it("rejects unknown media types and reports absent photos as not found", async () => {
    const db = getDb();
    const id = await importedId(legacyRow({ profile_photo: null }));
    await expect(getApplicationMedia(db, president, id, "selfie")).rejects.toBeInstanceOf(ApplicationValidationError);
    await expect(getApplicationMedia(db, president, id, "profile_photo")).rejects.toBeInstanceOf(ApplicationNotFoundError);
    await expect(getApplicationMedia(db, president, "missing-id", "id_document")).rejects.toBeInstanceOf(ApplicationNotFoundError);
    expect((await getApplicationMedia(db, president, id, "id_document")).bytes).toHaveLength(500);
  });

  it("lists media in the detail view only for viewers who may see private details", async () => {
    const db = getDb();
    const id = await importedId(legacyRow({ profile_photo: null }));
    const asPresident = await getApplicationDetail(db, president, id);
    expect(asPresident.media).toEqual([{ kind: "id_document", mime_type: "image/jpeg", byte_size: 500 }]);
    const asReader = await getApplicationDetail(db, readerOnly, id);
    expect(asReader.media).toEqual([]);
  });

  it("refuses to serve media whose checksum no longer matches", async () => {
    const db = getDb();
    const row = legacyRow({ id_document_photo: null, profile_photo: null });
    const id = await importedId(row);
    // Same shape as valid media but with a wrong checksum: 3 bytes => "AAAA".
    await db
      .prepare(
        `INSERT INTO application_media (id, application_id, kind, mime_type, byte_size, sha256, data_base64, created_at)
         VALUES (?, ?, 'profile_photo', 'image/jpeg', 3, ?, 'AAAA', ?)`,
      )
      .bind(crypto.randomUUID(), id, "f".repeat(64), new Date().toISOString())
      .run();
    await expect(getApplicationMedia(db, president, id, "profile_photo")).rejects.toThrow(/integrity/i);
    expect(
      await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_key = 'applications.media_viewed' AND target_id = ?", id),
    ).toBe(0);
  });
});
