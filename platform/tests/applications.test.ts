import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  ApplicationConflictError,
  ApplicationNotFoundError,
  ApplicationValidationError,
  addApplicationNote,
  approveApplication,
  getApplicationDetail,
  getApprovalPreview,
  listApplications,
  submitApplication,
  transitionApplication,
  type ApplicationInput,
} from "../app/lib/applications.server";
import { formatMemberNumber, normalizePhone } from "../app/lib/applications.shared";
import { createAttendanceSession, getAttendanceRegister } from "../app/lib/attendance.server";
import { hasPermission } from "../app/lib/authorization.server";
import { createClubMember } from "../app/lib/members.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const president = "adm-test-president";
const reviewer = "adm-test-reviewer";
const readerOnly = "adm-test-reader";
const delegate = "adm-test-delegate";
const bystander = "adm-test-bystander";

let sequence = 0;

async function seedUser(id: string, roleKey?: string) {
  const db = getDb();
  await db
    .prepare(
      `INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES (?, ?, ?, 1, ?, ?)`,
    )
    .bind(id, `Name of ${id}`, `${id}@example.test`, Date.now(), Date.now())
    .run();
  if (roleKey) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO user_role_assignments
          (id, user_id, role_key, scope_type, valid_from, grant_reason)
         VALUES (?, ?, ?, 'global', ?, 'Synthetic test fixture')`,
      )
      .bind(`${id}-${roleKey}`, id, roleKey, new Date().toISOString())
      .run();
  }
}

async function seedRole(roleKey: string, permissions: string[]) {
  const db = getDb();
  await db
    .prepare("INSERT OR IGNORE INTO role_definitions (role_key, label, description) VALUES (?, ?, 'test role')")
    .bind(roleKey, roleKey)
    .run();
  for (const permission of permissions) {
    await db
      .prepare("INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES (?, ?)")
      .bind(roleKey, permission)
      .run();
  }
}

beforeAll(async () => {
  await seedRole("test_reader", ["applications.read"]);
  await seedRole("test_approver", ["applications.read", "applications.approve"]);
  await seedUser(president, "executive_president");
  await seedUser(reviewer, "membership_officer");
  await seedUser(readerOnly, "test_reader");
  await seedUser(delegate, "test_approver");
  await seedUser(bystander);
});

function input(overrides: Partial<ApplicationInput> = {}): ApplicationInput {
  sequence += 1;
  return {
    fullName: `Synthetic Applicant ${sequence}`,
    dateOfBirth: "2007-04-12",
    bloodGroup: "O+",
    studentId: `STU-${1000 + sequence}`,
    department: "Science",
    year: "First Year",
    session: "2025-26",
    email: `applicant${sequence}@example.test`,
    phone: `+88017000${String(10000 + sequence).slice(-5)}`,
    presentAddress: "12 Test Road, Dhaka",
    permanentAddress: "34 Village Lane",
    guardianName: "Synthetic Guardian",
    guardianPhone: "01800000000",
    reasonToJoin: "Interested in programming",
    previousExperience: "None",
    interests: ["Web", "AI"],
    socialLink: "https://example.test/profile",
    ...overrides,
  };
}

async function makeApplication(overrides: Partial<ApplicationInput> = {}) {
  const { applicationId } = await submitApplication(getDb(), input(overrides), { source: "public_form" });
  return applicationId;
}

async function updatedAt(applicationId: string) {
  const row = await getDb()
    .prepare("SELECT updated_at FROM applications WHERE id = ?")
    .bind(applicationId)
    .first<{ updated_at: string }>();
  return row!.updated_at;
}

async function act(applicationId: string, actor: string, action: string, extra: { note?: string; recommendation?: string } = {}) {
  return transitionApplication(getDb(), actor, applicationId, action, {
    expectedUpdatedAt: await updatedAt(applicationId),
    ...extra,
  });
}

async function statusOf(applicationId: string) {
  const row = await getDb()
    .prepare("SELECT status FROM applications WHERE id = ?")
    .bind(applicationId)
    .first<{ status: string }>();
  return row?.status;
}

async function reviewed(overrides: Partial<ApplicationInput> = {}) {
  const id = await makeApplication(overrides);
  await act(id, reviewer, "start_review");
  return id;
}

async function approve(applicationId: string, extra: { note?: string; allowDuplicate?: boolean } = {}, actor = president) {
  return approveApplication(getDb(), actor, applicationId, {
    expectedUpdatedAt: await updatedAt(applicationId),
    ...extra,
  });
}

describe("submission", () => {
  it("records an application, normalizes identity fields and never creates a member", async () => {
    const db = getDb();
    const membersBefore = await db.prepare("SELECT COUNT(*) AS n FROM club_members").first<{ n: number }>();
    const id = await makeApplication({
      email: "  Mixed.Case@Example.TEST ",
      studentId: " stu 77 ",
      phone: "+880 1700-000001",
    });

    const row = await db
      .prepare("SELECT * FROM applications WHERE id = ?")
      .bind(id)
      .first<Record<string, string | null>>();
    expect(row).toMatchObject({
      status: "submitted",
      email_normalized: "mixed.case@example.test",
      student_id_normalized: "STU77",
      phone_normalized: "01700000001",
      source: "public_form",
      receipt_email_status: "pending",
    });
    expect(JSON.parse(row!.interests_json!)).toEqual(["Web", "AI"]);

    const membersAfter = await db.prepare("SELECT COUNT(*) AS n FROM club_members").first<{ n: number }>();
    expect(membersAfter!.n).toBe(membersBefore!.n);

    const events = await db
      .prepare("SELECT event_kind, actor_user_id FROM application_events WHERE application_id = ?")
      .bind(id)
      .all();
    expect(events.results).toEqual([{ event_kind: "submitted", actor_user_id: null }]);
  });

  it("validates required and malformed fields", async () => {
    const db = getDb();
    const submit = (overrides: Partial<ApplicationInput>) =>
      submitApplication(db, input(overrides), { source: "public_form" });

    await expect(submit({ fullName: "  " })).rejects.toBeInstanceOf(ApplicationValidationError);
    await expect(submit({ email: "not-an-email" })).rejects.toThrow(/valid email/);
    await expect(submit({ phone: "12" })).rejects.toThrow(/valid phone/);
    await expect(submit({ dateOfBirth: "2007-02-31" })).rejects.toThrow(/date of birth/);
    await expect(submit({ dateOfBirth: "2999-01-01" })).rejects.toThrow(/date of birth/);
    await expect(submit({ socialLink: "javascript:alert(1)" })).rejects.toThrow(/web address/);
    await expect(submit({ interests: Array.from({ length: 13 }, (_, i) => `i${i}`) })).rejects.toThrow(/interests/);
    await expect(submit({ reasonToJoin: "x".repeat(2001) })).rejects.toThrow(/2000/);
  });

  it("allows one application in progress per person and re-application after a decision", async () => {
    const first = input();
    await submitApplication(getDb(), first, { source: "public_form" });

    await expect(
      submitApplication(getDb(), input({ email: first.email.toUpperCase() }), { source: "public_form" }),
    ).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(
      submitApplication(getDb(), input({ studentId: ` ${first.studentId.toLowerCase()} ` }), { source: "public_form" }),
    ).rejects.toBeInstanceOf(ApplicationConflictError);

    const rejectedId = await makeApplication();
    await act(rejectedId, president, "reject", { note: "Incomplete" });
    const row = await getDb()
      .prepare("SELECT email, student_id FROM applications WHERE id = ?")
      .bind(rejectedId)
      .first<{ email: string; student_id: string }>();
    await expect(
      submitApplication(getDb(), input({ email: row!.email, studentId: row!.student_id }), { source: "public_form" }),
    ).resolves.toHaveProperty("applicationId");
  });

  it("requires an authorized officer for manual entry", async () => {
    await expect(
      submitApplication(getDb(), input(), { source: "manual_entry", actorUserId: bystander }),
    ).rejects.toThrow(/permission/i);
    await expect(submitApplication(getDb(), input(), { source: "manual_entry" })).rejects.toBeInstanceOf(
      ApplicationValidationError,
    );
    const { applicationId } = await submitApplication(getDb(), input(), {
      source: "manual_entry",
      actorUserId: reviewer,
    });
    const row = await getDb()
      .prepare("SELECT source, created_by_user_id FROM applications WHERE id = ?")
      .bind(applicationId)
      .first();
    expect(row).toEqual({ source: "manual_entry", created_by_user_id: reviewer });
  });

  it("normalizes phone numbers consistently", () => {
    expect(normalizePhone("+880 1700-000001")).toBe("01700000001");
    expect(normalizePhone("01700000001")).toBe("01700000001");
    expect(normalizePhone("(017) 000-00001")).toBe("01700000001");
  });
});

describe("authorization", () => {
  it("denies every operation to users with no application permissions", async () => {
    const db = getDb();
    const id = await makeApplication();
    const stamp = await updatedAt(id);

    await expect(listApplications(db, bystander)).rejects.toThrow(/permission/i);
    await expect(getApplicationDetail(db, bystander, id)).rejects.toThrow(/permission/i);
    await expect(getApprovalPreview(db, bystander, id)).rejects.toThrow(/permission/i);
    await expect(approveApplication(db, bystander, id, { expectedUpdatedAt: stamp })).rejects.toThrow(/permission/i);
    await expect(transitionApplication(db, bystander, id, "start_review", { expectedUpdatedAt: stamp })).rejects.toThrow(/permission/i);
    await expect(addApplicationNote(db, bystander, id, "hello")).rejects.toThrow(/permission/i);
    expect(await statusOf(id)).toBe("submitted");
  });

  it("gives membership officers review rights but never decision rights", async () => {
    const db = getDb();
    expect(await hasPermission(db, reviewer, "applications.read")).toBe(true);
    expect(await hasPermission(db, reviewer, "applications.review")).toBe(true);
    expect(await hasPermission(db, reviewer, "applications.approve")).toBe(false);
    expect(await hasPermission(db, president, "applications.approve")).toBe(true);

    const id = await reviewed();
    await act(id, reviewer, "recommend", { note: "Strong candidate", recommendation: "approve" });
    await expect(approve(id, {}, reviewer)).rejects.toThrow(/permission/i);
    await expect(act(id, reviewer, "reject", { note: "no" })).rejects.toThrow(/permission/i);
    expect(await statusOf(id)).toBe("recommended");
  });

  it("hides private fields from read-only users but shows them to reviewers and approvers", async () => {
    const db = getDb();
    const id = await makeApplication();

    const asReader = await getApplicationDetail(db, readerOnly, id);
    expect(asReader.privateVisible).toBe(false);
    expect(asReader.application).toMatchObject({
      date_of_birth: null,
      blood_group: null,
      present_address: null,
      permanent_address: null,
      guardian_name: null,
      guardian_phone: null,
      phone: null,
    });
    expect(asReader.application.full_name).toContain("Synthetic Applicant");
    expect(asReader.capabilities).toEqual({ review: false, approve: false });
    await expect(act(id, readerOnly, "start_review")).rejects.toThrow(/permission/i);

    const asReviewer = await getApplicationDetail(db, reviewer, id);
    expect(asReviewer.privateVisible).toBe(true);
    expect(asReviewer.application.date_of_birth).toBe("2007-04-12");
    expect(asReviewer.application.guardian_phone).toBe("01800000000");
    expect(asReviewer.capabilities).toEqual({ review: true, approve: false });

    const asPresident = await getApplicationDetail(db, president, id);
    expect(asPresident.capabilities).toEqual({ review: true, approve: true });
    expect(asPresident.application).not.toHaveProperty("email_normalized");
  });

  it("lets an explicit approve delegation decide without any other rights", async () => {
    const id = await reviewed();
    const result = await approve(id, {}, delegate);
    expect(result.outcome).toBe("activated");
  });
});

describe("review workflow", () => {
  it("walks submitted → review → info requested → review → recommended with history", async () => {
    const id = await makeApplication();
    await act(id, reviewer, "start_review");
    await act(id, reviewer, "request_info", { note: "Please send your student ID card" });
    expect(await statusOf(id)).toBe("info_requested");
    await act(id, reviewer, "info_received");
    await act(id, reviewer, "recommend", { note: "ID verified", recommendation: "approve" });

    const detail = await getApplicationDetail(getDb(), president, id);
    expect(detail.application).toMatchObject({ status: "recommended", recommendation: "approve" });
    expect(detail.events.map((event) => [event.event_kind, event.to_status])).toEqual([
      ["submitted", "submitted"],
      ["start_review", "under_review"],
      ["info_requested", "info_requested"],
      ["info_received", "under_review"],
      ["recommended", "recommended"],
    ]);
    expect(detail.events[2].note).toBe("Please send your student ID card");
    expect(detail.events[1].actor_name).toBe(`Name of ${reviewer}`);

    const audit = await getDb()
      .prepare("SELECT COUNT(*) AS n FROM audit_events WHERE target_id = ? AND event_key LIKE 'applications.%'")
      .bind(id)
      .first<{ n: number }>();
    expect(audit!.n).toBe(4);
  });

  it("rejects illegal transitions and missing required input", async () => {
    const id = await makeApplication();
    await expect(act(id, reviewer, "recommend", { note: "x", recommendation: "approve" })).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(act(id, reviewer, "info_received")).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(act(id, reviewer, "bogus")).rejects.toBeInstanceOf(ApplicationValidationError);

    await act(id, reviewer, "start_review");
    await expect(act(id, reviewer, "start_review")).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(act(id, reviewer, "request_info", { note: "  " })).rejects.toBeInstanceOf(ApplicationValidationError);
    await expect(act(id, reviewer, "recommend", { note: "ok" })).rejects.toThrow(/approving or rejecting/);
    await expect(act(id, reviewer, "recommend", { note: "ok", recommendation: "maybe" })).rejects.toThrow(/approving or rejecting/);
    await expect(act(id, reviewer, "withdraw")).rejects.toBeInstanceOf(ApplicationValidationError);
    expect(await statusOf(id)).toBe("under_review");
  });

  it("refuses to act on stale data", async () => {
    const id = await makeApplication();
    const stale = await updatedAt(id);
    await act(id, reviewer, "start_review");
    await expect(
      transitionApplication(getDb(), reviewer, id, "request_info", { expectedUpdatedAt: stale, note: "late" }),
    ).rejects.toBeInstanceOf(ApplicationConflictError);
  });

  it("reports unknown applications as not found", async () => {
    await expect(getApplicationDetail(getDb(), president, "missing")).rejects.toBeInstanceOf(ApplicationNotFoundError);
    await expect(
      transitionApplication(getDb(), president, "missing", "start_review", { expectedUpdatedAt: "x" }),
    ).rejects.toBeInstanceOf(ApplicationNotFoundError);
  });

  it("supports notes without changing state, withdrawal, rejection and reopening", async () => {
    const id = await reviewed();
    const before = await updatedAt(id);
    await addApplicationNote(getDb(), reviewer, id, "Called the applicant, no answer");
    expect(await updatedAt(id)).toBe(before);
    expect(await statusOf(id)).toBe("under_review");
    await expect(addApplicationNote(getDb(), reviewer, id, " ")).rejects.toBeInstanceOf(ApplicationValidationError);

    await act(id, president, "reject", { note: "Does not meet criteria" });
    let detail = await getApplicationDetail(getDb(), president, id);
    expect(detail.application).toMatchObject({ status: "rejected", decision_note: "Does not meet criteria" });
    expect(detail.application.decided_at).toBeTruthy();

    await expect(act(id, reviewer, "reopen", { note: "second look" })).rejects.toThrow(/permission/i);
    await expect(act(id, president, "reopen")).rejects.toBeInstanceOf(ApplicationValidationError);
    await act(id, president, "reopen", { note: "New information received" });
    detail = await getApplicationDetail(getDb(), president, id);
    expect(detail.application).toMatchObject({ status: "under_review", decided_at: null, decision_note: null });

    await act(id, reviewer, "withdraw", { note: "Applicant withdrew" });
    expect(await statusOf(id)).toBe("withdrawn");
    expect(detail.events.some((event) => event.event_kind === "note")).toBe(true);
  });
});

describe("approve and activate", () => {
  it("creates one active member linked to the application with an allocated number", async () => {
    const db = getDb();
    const id = await reviewed({ fullName: "Approve Me", department: "Commerce", session: "2024-25" });

    const preview = await getApprovalPreview(db, president, id);
    expect(preview.member).toMatchObject({
      displayName: "Approve Me",
      department: "Commerce",
      academicSession: "2024-25",
      membershipStatus: "active",
    });
    expect(preview.blockers).toEqual([]);
    expect(preview.noteRequired).toBe(false);

    const result = await approve(id, { note: "Meets all criteria" });
    expect(result.outcome).toBe("activated");
    expect(result.memberNumber).toMatch(/^GSSC-\d{4,}$/);

    const member = await db
      .prepare("SELECT * FROM club_members WHERE id = ?")
      .bind(result.memberId)
      .first<Record<string, string | null>>();
    expect(member).toMatchObject({
      member_number: result.memberNumber,
      display_name: "Approve Me",
      department: "Commerce",
      academic_session: "2024-25",
      membership_status: "active",
      source_type: "approved_application",
      source_reference: id,
      source_batch_id: null,
      creation_reason: "Meets all criteria",
      created_by_user_id: president,
    });

    const application = await db
      .prepare("SELECT status, decided_by_user_id, decision_note, receipt_email_status FROM applications WHERE id = ?")
      .bind(id)
      .first();
    expect(application).toEqual({
      status: "approved",
      decided_by_user_id: president,
      decision_note: "Meets all criteria",
      receipt_email_status: "pending",
    });

    const statusEvent = await db
      .prepare("SELECT previous_status, new_status, change_source FROM member_status_events WHERE member_id = ?")
      .bind(result.memberId)
      .first();
    expect(statusEvent).toEqual({ previous_status: null, new_status: "active", change_source: "system" });

    const link = await db
      .prepare("SELECT member_id FROM member_application_links WHERE application_id = ?")
      .bind(id)
      .first();
    expect(link).toEqual({ member_id: result.memberId });

    const audit = await db
      .prepare("SELECT metadata_json FROM audit_events WHERE event_key = 'applications.approved' AND target_id = ?")
      .bind(id)
      .first<{ metadata_json: string }>();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({
      memberId: result.memberId,
      memberNumber: result.memberNumber,
      fromStatus: "under_review",
    });

    const detail = await getApplicationDetail(db, president, id);
    expect(detail.member).toEqual({ id: result.memberId, member_number: result.memberNumber });
    expect(detail.events.at(-1)).toMatchObject({ event_kind: "approved", note: "Meets all criteria" });
  });

  it("is idempotent: a retried approval returns the same member and creates nothing new", async () => {
    const db = getDb();
    const id = await reviewed();
    const stamp = await updatedAt(id);
    const first = await approveApplication(db, president, id, { expectedUpdatedAt: stamp });
    const retry = await approveApplication(db, president, id, { expectedUpdatedAt: stamp });

    expect(first.outcome).toBe("activated");
    expect(retry).toEqual({ outcome: "already_approved", memberId: first.memberId, memberNumber: first.memberNumber });
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM club_members WHERE source_reference = ?")
      .bind(id)
      .first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it("survives concurrent approvals of the same application", async () => {
    const db = getDb();
    const id = await reviewed();
    const stamp = await updatedAt(id);

    const settled = await Promise.allSettled(
      Array.from({ length: 5 }, () => approveApplication(db, president, id, { expectedUpdatedAt: stamp })),
    );
    const fulfilled = settled.filter((s): s is PromiseFulfilledResult<Awaited<ReturnType<typeof approveApplication>>> => s.status === "fulfilled");
    for (const result of settled) {
      if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ApplicationConflictError);
    }
    expect(fulfilled.length).toBeGreaterThan(0);
    expect(new Set(fulfilled.map((s) => s.value.memberId)).size).toBe(1);

    const members = await db.prepare("SELECT COUNT(*) AS n FROM club_members WHERE source_reference = ?").bind(id).first<{ n: number }>();
    const links = await db.prepare("SELECT COUNT(*) AS n FROM member_application_links WHERE application_id = ?").bind(id).first<{ n: number }>();
    const allocations = await db.prepare("SELECT COUNT(*) AS n FROM member_number_allocations WHERE application_id = ?").bind(id).first<{ n: number }>();
    expect([members!.n, links!.n, allocations!.n]).toEqual([1, 1, 1]);
  });

  it("issues unique, increasing numbers to concurrent approvals of different applications", async () => {
    const db = getDb();
    const ids = await Promise.all(Array.from({ length: 4 }, () => reviewed()));
    const results = await Promise.all(ids.map((id) => approve(id)));
    const sequences = results.map((r) => Number(r.memberNumber.replace("GSSC-", "")));
    expect(new Set(sequences).size).toBe(4);
    expect(sequences.every((value) => value > 0)).toBe(true);

    const counter = await db.prepare("SELECT last_value FROM member_number_counters").first<{ last_value: number }>();
    expect(counter!.last_value).toBeGreaterThanOrEqual(Math.max(...sequences));
  });

  it("skips numbers already used by manual members and never reuses an issued number", async () => {
    const db = getDb();
    const counter = await db.prepare("SELECT last_value FROM member_number_counters").first<{ last_value: number }>();
    const last = counter!.last_value;

    await createClubMember(db, president, {
      memberNumber: formatMemberNumber(last + 1),
      displayName: "Manually Numbered Member",
      membershipStatus: "active",
      sourceType: "manual",
      reason: "Occupies the next sequential number",
    });

    const id = await reviewed();
    const result = await approve(id);
    expect(result.memberNumber).toBe(formatMemberNumber(last + 2));

    const another = await approve(await reviewed());
    expect(another.memberNumber).toBe(formatMemberNumber(last + 3));

    const allocation = await db
      .prepare("SELECT member_number FROM member_number_allocations WHERE application_id = ?")
      .bind(id)
      .first();
    expect(allocation).toEqual({ member_number: result.memberNumber });
  });

  it("requires a note when review was skipped or information is outstanding", async () => {
    const skipped = await makeApplication();
    expect((await getApprovalPreview(getDb(), president, skipped)).noteRequired).toBe(true);
    await expect(approve(skipped)).rejects.toThrow(/Note/);
    expect((await approve(skipped, { note: "Exceptional approval by the President" })).outcome).toBe("activated");

    const pending = await reviewed();
    await act(pending, reviewer, "request_info", { note: "Need ID" });
    await expect(approve(pending)).rejects.toThrow(/Note/);
    expect(await statusOf(pending)).toBe("info_requested");
  });

  it("blocks admitting the same person twice unless explicitly overridden with a note", async () => {
    const db = getDb();
    const original = input({ studentId: "DUP-STUDENT-1", email: "dup.person@example.test", phone: "01711111111" });
    const firstId = (await submitApplication(db, original, { source: "public_form" })).applicationId;
    await act(firstId, reviewer, "start_review");
    await approve(firstId);

    const secondId = (
      await submitApplication(
        db,
        input({ studentId: " dup-student-1 ", email: "other.address@example.test", phone: "01722222222" }),
        { source: "public_form" },
      )
    ).applicationId;
    await act(secondId, reviewer, "start_review");

    const detail = await getApplicationDetail(db, reviewer, secondId);
    expect(detail.duplicates).toEqual([
      expect.objectContaining({ id: firstId, status: "approved", matched_on: ["student_id"] }),
    ]);

    const preview = await getApprovalPreview(db, president, secondId);
    expect(preview.blockers.join(" ")).toMatch(/already exists/);
    expect(preview.noteRequired).toBe(true);

    await expect(approve(secondId)).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(approve(secondId, { allowDuplicate: true })).rejects.toBeInstanceOf(ApplicationValidationError);
    expect(await statusOf(secondId)).toBe("under_review");

    const result = await approve(secondId, { allowDuplicate: true, note: "Verified: different person, shared ID typo" });
    expect(result.outcome).toBe("activated");
    const event = await db
      .prepare("SELECT metadata_json FROM application_events WHERE application_id = ? AND event_kind = 'approved'")
      .bind(secondId)
      .first<{ metadata_json: string }>();
    expect(JSON.parse(event!.metadata_json).duplicateOverride).toBe(true);
  });

  it("treats a shared phone number as advisory only, not a blocker", async () => {
    const db = getDb();
    const sharedPhone = "01733333333";
    const firstId = (await submitApplication(db, input({ phone: sharedPhone }), { source: "public_form" })).applicationId;
    await act(firstId, reviewer, "start_review");
    await approve(firstId);

    const secondId = (await submitApplication(db, input({ phone: sharedPhone }), { source: "public_form" })).applicationId;
    await act(secondId, reviewer, "start_review");

    const detail = await getApplicationDetail(db, reviewer, secondId);
    expect(detail.duplicates).toEqual([
      expect.objectContaining({ id: firstId, status: "approved", matched_on: ["phone"] }),
    ]);
    const preview = await getApprovalPreview(db, president, secondId);
    expect(preview.blockers).toEqual([]);
    expect(preview.noteRequired).toBe(false);
    expect((await approve(secondId)).outcome).toBe("activated");
  });

  it("refuses to approve decided applications until they are reopened", async () => {
    const id = await reviewed();
    await act(id, president, "reject", { note: "Rejected for test" });
    await expect(approve(id)).rejects.toThrow(/Reopen/);
    await act(id, president, "reopen", { note: "Reconsidered" });
    expect((await approve(id)).outcome).toBe("activated");

    await expect(act(id, president, "reject", { note: "too late" })).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(act(id, president, "reopen", { note: "too late" })).rejects.toBeInstanceOf(ApplicationConflictError);
    await expect(act(id, reviewer, "withdraw", { note: "too late" })).rejects.toBeInstanceOf(ApplicationConflictError);
  });

  it("refuses a stale approval", async () => {
    const id = await reviewed();
    const stale = await updatedAt(id);
    await act(id, reviewer, "request_info", { note: "Something changed" });
    await expect(approveApplication(getDb(), president, id, { expectedUpdatedAt: stale, note: "x" })).rejects.toBeInstanceOf(ApplicationConflictError);
    expect(await statusOf(id)).toBe("info_requested");
  });

  it("makes the new member eligible for attendance and leaves manual creation unable to fake admission", async () => {
    const db = getDb();
    const id = await reviewed({ fullName: "Attendance Eligible Newcomer" });
    const { memberId } = await approve(id);

    const { sessionId } = await createAttendanceSession(db, president, {
      title: "Post-admission meeting",
      typeKey: "regular_meeting",
      scheduledStart: "2026-12-10T10:00:00+06:00",
    });
    const register = await getAttendanceRegister(db, president, sessionId);
    expect(register.entries.some((entry) => entry.member_id === memberId)).toBe(true);
    expect(register.entries.some((entry) => entry.display_name === "Attendance Eligible Newcomer")).toBe(true);

    await expect(
      createClubMember(db, president, {
        memberNumber: "FAKE-APPROVAL",
        displayName: "Fake",
        membershipStatus: "active",
        sourceType: "approved_application",
        reason: "Attempt to bypass admission",
      }),
    ).rejects.toThrow(/admission workflow/);
  });
});

describe("queue", () => {
  it("filters, searches, counts and paginates", async () => {
    const db = getDb();
    const marker = `QUEUE${Date.now()}`;
    for (let index = 0; index < 27; index += 1) {
      await makeApplication({ fullName: `${marker} Person ${String(index).padStart(2, "0")}` });
    }
    const searchHit = await makeApplication({ fullName: "Zelda Findable", studentId: "FIND-ME-9" });
    await act(searchHit, president, "reject", { note: "Queue test" });

    const open = await listApplications(db, reviewer, { search: marker });
    expect(open.total).toBe(27);
    expect(open.rows).toHaveLength(25);
    expect(open.pageCount).toBe(2);
    expect(open.statusFilter).toBe("open");

    const second = await listApplications(db, reviewer, { search: marker, page: 2 });
    expect(second.rows).toHaveLength(2);
    expect(new Set([...open.rows, ...second.rows].map((row) => row.id)).size).toBe(27);

    const beyond = await listApplications(db, reviewer, { search: marker, page: 99 });
    expect(beyond.page).toBe(2);

    const byName = await listApplications(db, reviewer, { status: "all", search: "zelda" });
    expect(byName.rows.map((row) => row.id)).toEqual([searchHit]);
    const byStudent = await listApplications(db, reviewer, { status: "all", search: "find-me-9" });
    expect(byStudent.rows.map((row) => row.id)).toEqual([searchHit]);
    const rejected = await listApplications(db, reviewer, { status: "rejected", search: "Zelda" });
    expect(rejected.total).toBe(1);
    const excluded = await listApplications(db, reviewer, { search: "Zelda" });
    expect(excluded.total).toBe(0);

    expect(Object.values(open.counts).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(28);
    expect((await listApplications(db, reviewer, { search: "%" })).total).toBe(0);
    await expect(listApplications(db, reviewer, { status: "bogus" })).rejects.toBeInstanceOf(ApplicationValidationError);
  });
});

describe("database integrity", () => {
  it("protects history, allocations and links from tampering", async () => {
    const db = getDb();
    const id = await reviewed();
    const { memberId } = await approve(id);

    await expect(db.prepare("UPDATE application_events SET note = 'x' WHERE application_id = ?").bind(id).run()).rejects.toThrow(/append-only/i);
    await expect(db.prepare("DELETE FROM application_events WHERE application_id = ?").bind(id).run()).rejects.toThrow(/append-only/i);
    await expect(db.prepare("DELETE FROM applications WHERE id = ?").bind(id).run()).rejects.toThrow(/cannot be deleted/i);
    await expect(db.prepare("UPDATE member_number_allocations SET member_number = 'X-1' WHERE application_id = ?").bind(id).run()).rejects.toThrow(/permanent/i);
    await expect(db.prepare("DELETE FROM member_number_allocations WHERE application_id = ?").bind(id).run()).rejects.toThrow(/permanent/i);
    await expect(db.prepare("DELETE FROM member_application_links WHERE application_id = ?").bind(id).run()).rejects.toThrow(/permanent/i);
    await expect(db.prepare("UPDATE member_application_links SET member_id = 'x' WHERE application_id = ?").bind(id).run()).rejects.toThrow(/permanent/i);
    await expect(db.prepare("DELETE FROM club_members WHERE id = ?").bind(memberId).run()).rejects.toThrow();
  });

  it("keeps one member per application and one application per member", async () => {
    const db = getDb();
    const approved = await reviewed();
    const { memberId } = await approve(approved);
    const other = await makeApplication();

    await expect(
      db
        .prepare("INSERT INTO member_application_links (application_id, member_id, linked_at) VALUES (?, ?, ?)")
        .bind(other, memberId, new Date().toISOString())
        .run(),
    ).rejects.toThrow(/UNIQUE|constraint/i);
    await expect(
      db
        .prepare("INSERT INTO member_application_links (application_id, member_id, linked_at) VALUES (?, ?, ?)")
        .bind(approved, memberId, new Date().toISOString())
        .run(),
    ).rejects.toThrow(/UNIQUE|constraint/i);
  });

  it("rejects an approved or rejected status that lacks a decision timestamp", async () => {
    const id = await makeApplication();
    await expect(
      getDb().prepare("UPDATE applications SET status = 'approved' WHERE id = ?").bind(id).run(),
    ).rejects.toThrow(/CHECK|constraint/i);
  });
});
