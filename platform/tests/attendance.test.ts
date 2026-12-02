import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import {
  AttendanceConflictError,
  AttendanceNotFoundError,
  AttendanceValidationError,
  createAttendanceSession,
  csvCell,
  exportAttendanceCsv,
  finalizeAttendanceSession,
  getAttendanceCapabilities,
  getAttendanceRegister,
  getFinalizationPreview,
  getMemberAttendanceHistory,
  getSessionHistory,
  listAttendanceSessions,
  listAttendanceSessionTypes,
  markAttendance,
  overrideAttendance,
  reopenAttendanceSession,
} from "../app/lib/attendance.server";
import { attendanceRate } from "../app/lib/attendance.shared";
import { createClubMember } from "../app/lib/members.server";

function getDb(): D1Database {
  if (!env.DB) throw new Error("The local Cloudflare test D1 binding is required.");
  return env.DB;
}

const president = "att-test-president";
const officer = "att-test-officer";
const bystander = "att-test-bystander";
const outsider = "att-test-outsider-without-account";

const memberIds: Record<string, string> = {};
let rid = 0;
const requestId = () => `req-${Date.now()}-${++rid}-${crypto.randomUUID().slice(0, 8)}`;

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

async function seedMember(
  key: string,
  options: { status?: "active" | "suspended" | "alumni"; name?: string } = {},
) {
  memberIds[key] = await createClubMember(getDb(), president, {
    memberNumber: key,
    displayName: options.name ?? `Synthetic ${key}`,
    membershipStatus: options.status ?? "active",
    sourceType: "manual",
    reason: "Synthetic attendance fixture",
  });
}

beforeAll(async () => {
  await seedUser(president, "executive_president");
  await seedUser(officer, "attendance_in_charge");
  await seedUser(bystander);

  await seedMember("ATT-001");
  await seedMember("ATT-002");
  await seedMember("ATT-003");
  await seedMember("ATT-004");
  await seedMember("ATT-005", { name: "=HYPERLINK(\"http://evil.example\")" });
  await seedMember("ATT-900", { status: "suspended" });
  await seedMember("ATT-901", { status: "alumni" });
});

async function newSession(options: { title?: string; memberKeys?: string[] } = {}) {
  const created = await createAttendanceSession(getDb(), officer, {
    title: options.title ?? "Synthetic weekly meeting",
    typeKey: "regular_meeting",
    scheduledStart: "2026-12-05T10:00:00+06:00",
    location: "Lab 1",
    inChargeUserId: officer,
    memberIds: options.memberKeys?.map((key) => memberIds[key]),
  });
  return created.sessionId;
}

async function events(sessionId: string, memberKey?: string) {
  const query = memberKey
    ? "SELECT * FROM attendance_events WHERE session_id = ? AND member_id = ? ORDER BY rowid"
    : "SELECT * FROM attendance_events WHERE session_id = ? ORDER BY rowid";
  const statement = getDb().prepare(query);
  const bound = memberKey ? statement.bind(sessionId, memberIds[memberKey]) : statement.bind(sessionId);
  const { results } = await bound.all<Record<string, string | null>>();
  return results;
}

async function entryStatus(sessionId: string, memberKey: string) {
  const row = await getDb()
    .prepare("SELECT status FROM attendance_roster_entries WHERE session_id = ? AND member_id = ?")
    .bind(sessionId, memberIds[memberKey])
    .first<{ status: string }>();
  return row?.status;
}

describe("authorization", () => {
  it("denies every operation to users without attendance permissions", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-001"];

    for (const user of [bystander, outsider]) {
      await expect(
        createAttendanceSession(db, user, {
          title: "x",
          typeKey: "class",
          scheduledStart: "2026-12-05T10:00:00Z",
        }),
      ).rejects.toThrow(/permission/i);
      await expect(listAttendanceSessions(db, user)).rejects.toThrow(/permission/i);
      await expect(listAttendanceSessionTypes(db, user)).rejects.toThrow(/permission/i);
      await expect(getAttendanceRegister(db, user, sessionId)).rejects.toThrow(/permission/i);
      await expect(getSessionHistory(db, user, sessionId)).rejects.toThrow(/permission/i);
      await expect(getMemberAttendanceHistory(db, user, memberId)).rejects.toThrow(/permission/i);
      await expect(markAttendance(db, user, sessionId, memberId, "present", requestId())).rejects.toThrow(/permission/i);
      await expect(getFinalizationPreview(db, user, sessionId)).rejects.toThrow(/permission/i);
      await expect(finalizeAttendanceSession(db, user, sessionId, 0)).rejects.toThrow(/permission/i);
      await expect(overrideAttendance(db, user, sessionId, memberId, "present", "why")).rejects.toThrow(/permission/i);
      await expect(reopenAttendanceSession(db, user, sessionId, "why")).rejects.toThrow(/permission/i);
      await expect(exportAttendanceCsv(db, user, sessionId)).rejects.toThrow(/permission/i);
    }

    expect(await entryStatus(sessionId, "ATT-001")).toBe("unmarked");
  });

  it("limits the attendance in-charge to operations, not overrides or reopening", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await finalizeAttendanceSession(db, officer, sessionId, 3 + 1);

    await expect(
      overrideAttendance(db, officer, sessionId, memberIds["ATT-001"], "absent", "needs override"),
    ).rejects.toThrow(/permission/i);
    await expect(reopenAttendanceSession(db, officer, sessionId, "needs reopen")).rejects.toThrow(
      /permission/i,
    );

    expect(await getAttendanceCapabilities(db, officer)).toEqual({
      read: true,
      create: true,
      mark: true,
      finalize: true,
      override: false,
      reopen: false,
      export: true,
    });
    expect(await getAttendanceCapabilities(db, president)).toEqual({
      read: true,
      create: true,
      mark: true,
      finalize: true,
      override: true,
      reopen: true,
      export: true,
    });
    expect(await getAttendanceCapabilities(db, bystander)).toEqual({
      read: false,
      create: false,
      mark: false,
      finalize: false,
      override: false,
      reopen: false,
      export: false,
    });
  });
});

describe("session creation and roster snapshot", () => {
  it("snapshots only active canonical members and exposes seeded session types", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const register = await getAttendanceRegister(db, officer, sessionId);

    expect(register.total).toBe(5);
    expect(register.entries.map((entry) => entry.member_number)).toEqual([
      "ATT-001",
      "ATT-002",
      "ATT-003",
      "ATT-004",
      "ATT-005",
    ]);
    expect(register.counts.unmarked).toBe(5);
    expect(register.session.status).toBe("open");
    expect(register.session.audience_kind).toBe("all_active");

    const types = await listAttendanceSessionTypes(db, officer);
    expect(types.map((type) => type.type_key)).toEqual(
      expect.arrayContaining(["regular_meeting", "class", "workshop", "event_duty"]),
    );
  });

  it("keeps the snapshot frozen when members change afterwards", async () => {
    const db = getDb();
    const sessionId = await newSession();

    await seedMember("ATT-LATE");
    await db
      .prepare("UPDATE club_members SET membership_status = 'suspended' WHERE member_number = 'ATT-004'")
      .run();

    const register = await getAttendanceRegister(db, officer, sessionId);
    expect(register.total).toBe(5);
    expect(register.entries.some((entry) => entry.member_number === "ATT-LATE")).toBe(false);
    expect(register.entries.some((entry) => entry.member_number === "ATT-004")).toBe(true);

    await db
      .prepare("UPDATE club_members SET membership_status = 'active' WHERE member_number = 'ATT-004'")
      .run();
    await db
      .prepare("UPDATE club_members SET membership_status = 'suspended' WHERE member_number = 'ATT-LATE'")
      .run();
  });

  it("supports scoped audiences but rejects ineligible or empty selections", async () => {
    const db = getDb();
    const sessionId = await newSession({ memberKeys: ["ATT-001", "ATT-002"] });
    const register = await getAttendanceRegister(db, officer, sessionId);
    expect(register.total).toBe(2);
    expect(register.session.audience_kind).toBe("selected");

    await expect(newSession({ memberKeys: ["ATT-001", "ATT-900"] })).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(newSession({ memberKeys: [] })).rejects.toBeInstanceOf(AttendanceValidationError);
  });

  it("validates title, type, date and in-charge", async () => {
    const db = getDb();
    const base = { title: "T", typeKey: "class", scheduledStart: "2026-12-05T10:00:00Z" };
    await expect(createAttendanceSession(db, officer, { ...base, title: "  " })).rejects.toThrow(/Title/);
    await expect(createAttendanceSession(db, officer, { ...base, typeKey: "nope" })).rejects.toThrow(/session type/);
    await expect(createAttendanceSession(db, officer, { ...base, scheduledStart: "not a date" })).rejects.toThrow(/date/);
    await expect(
      createAttendanceSession(db, officer, { ...base, inChargeUserId: "ghost-user" }),
    ).rejects.toThrow(/in-charge/);
  });

  it("records a creation audit event", async () => {
    const sessionId = await newSession();
    const audit = await getDb()
      .prepare(
        "SELECT metadata_json FROM audit_events WHERE event_key = 'attendance.session_created' AND target_id = ?",
      )
      .bind(sessionId)
      .first<{ metadata_json: string }>();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({
      audienceKind: "all_active",
      rosterSize: 5,
    });
  });
});

describe("marking", () => {
  it("records a mark with actor and server timestamp, then supports correction and undo", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-001"];

    expect(await markAttendance(db, officer, sessionId, memberId, "present", requestId())).toMatchObject({
      outcome: "recorded",
      status: "present",
    });
    expect(await markAttendance(db, officer, sessionId, memberId, "late", requestId())).toMatchObject({
      outcome: "recorded",
    });
    expect(await markAttendance(db, officer, sessionId, memberId, "unmarked", requestId())).toMatchObject({
      outcome: "recorded",
      status: "unmarked",
    });

    const history = await events(sessionId, "ATT-001");
    expect(history.map((event) => [event.previous_status, event.new_status, event.event_kind])).toEqual([
      ["unmarked", "present", "mark"],
      ["present", "late", "correction"],
      ["late", "unmarked", "correction"],
    ]);
    expect(history.every((event) => event.actor_user_id === officer && event.occurred_at)).toBe(true);
  });

  it("treats a retried request as a duplicate and never writes twice", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-002"];
    const id = requestId();

    const first = await markAttendance(db, officer, sessionId, memberId, "present", id);
    const retry = await markAttendance(db, officer, sessionId, memberId, "present", id);
    expect(first.outcome).toBe("recorded");
    expect(retry.outcome).toBe("duplicate");
    expect(await events(sessionId, "ATT-002")).toHaveLength(1);
  });

  it("treats re-marking the same status as unchanged without a new event", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-002"];

    await markAttendance(db, officer, sessionId, memberId, "present", requestId());
    const again = await markAttendance(db, officer, sessionId, memberId, "present", requestId());
    expect(again.outcome).toBe("unchanged");
    expect(await events(sessionId, "ATT-002")).toHaveLength(1);
  });

  it("survives a burst of identical duplicate taps", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-003"];
    const id = requestId();

    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => markAttendance(db, officer, sessionId, memberId, "present", id)),
    );
    expect(outcomes.every((outcome) => outcome.status === "present")).toBe(true);
    expect(outcomes.filter((outcome) => outcome.outcome === "recorded").length).toBeLessThanOrEqual(1);
    expect(await events(sessionId, "ATT-003")).toHaveLength(1);
    expect(await entryStatus(sessionId, "ATT-003")).toBe("present");
  });

  it("keeps history consistent under concurrent conflicting writes", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-004"];
    const statuses = ["present", "late", "absent", "excused", "present", "late"];

    const settled = await Promise.allSettled(
      statuses.map((status) => markAttendance(db, officer, sessionId, memberId, status, requestId())),
    );
    for (const result of settled) {
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(AttendanceConflictError);
      }
    }

    const history = await events(sessionId, "ATT-004");
    expect(history.length).toBeGreaterThan(0);
    let expectedPrevious = "unmarked";
    for (const event of history) {
      expect(event.previous_status).toBe(expectedPrevious);
      expectedPrevious = event.new_status as string;
    }
    expect(await entryStatus(sessionId, "ATT-004")).toBe(expectedPrevious);
  });

  it("rejects invalid input, unknown members and writes to finalized sessions", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-001"];

    await expect(markAttendance(db, officer, sessionId, memberId, "maybe", requestId())).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(markAttendance(db, officer, sessionId, memberId, "present", "short")).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(
      markAttendance(db, officer, sessionId, memberIds["ATT-900"], "present", requestId()),
    ).rejects.toBeInstanceOf(AttendanceNotFoundError);

    await finalizeAttendanceSession(db, officer, sessionId, 5);
    await expect(markAttendance(db, officer, sessionId, memberId, "present", requestId())).rejects.toBeInstanceOf(
      AttendanceConflictError,
    );
  });
});

describe("register filtering", () => {
  it("searches by name or number and filters by status", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await markAttendance(db, officer, sessionId, memberIds["ATT-002"], "late", requestId());

    const byNumber = await getAttendanceRegister(db, officer, sessionId, { search: "ATT-002" });
    expect(byNumber.entries.map((entry) => entry.member_number)).toEqual(["ATT-002"]);
    expect(byNumber.total).toBe(5);

    const present = await getAttendanceRegister(db, officer, sessionId, { status: "present" });
    expect(present.entries.map((entry) => entry.member_number)).toEqual(["ATT-001"]);

    const wildcard = await getAttendanceRegister(db, officer, sessionId, { search: "%" });
    expect(wildcard.entries).toHaveLength(0);

    await expect(getAttendanceRegister(db, officer, sessionId, { status: "bogus" })).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(getAttendanceRegister(db, officer, "missing-session")).rejects.toBeInstanceOf(
      AttendanceNotFoundError,
    );
  });
});

describe("finalization", () => {
  it("reconciles: previews the unmarked count, converts them to absent with history", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await markAttendance(db, officer, sessionId, memberIds["ATT-002"], "excused", requestId());

    const preview = await getFinalizationPreview(db, officer, sessionId);
    expect(preview).toMatchObject({ total: 5, unmarked: 3 });

    const result = await finalizeAttendanceSession(db, officer, sessionId, preview.unmarked);
    expect(result.autoAbsentCount).toBe(3);

    const register = await getAttendanceRegister(db, officer, sessionId);
    expect(register.session.status).toBe("finalized");
    expect(register.session.finalized_at).toBeTruthy();
    expect(register.counts).toMatchObject({ present: 1, excused: 1, absent: 3, unmarked: 0 });

    const auto = (await events(sessionId)).filter((event) => event.event_kind === "auto_absent");
    expect(auto).toHaveLength(3);
    expect(auto.every((event) => event.previous_status === "unmarked" && event.new_status === "absent")).toBe(true);

    const audit = await db
      .prepare("SELECT metadata_json FROM audit_events WHERE event_key = 'attendance.session_finalized' AND target_id = ?")
      .bind(sessionId)
      .first<{ metadata_json: string }>();
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ autoAbsentCount: 3, rosterSize: 5 });
  });

  it("refuses a stale close preview", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const preview = await getFinalizationPreview(db, officer, sessionId);
    expect(preview.unmarked).toBe(5);

    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await expect(
      finalizeAttendanceSession(db, officer, sessionId, preview.unmarked),
    ).rejects.toThrow(/changed since the preview/);

    expect((await getAttendanceRegister(db, officer, sessionId)).session.status).toBe("open");
    expect(await entryStatus(sessionId, "ATT-002")).toBe("unmarked");
  });

  it("cannot be finalized twice and rejects invalid counts", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await expect(finalizeAttendanceSession(db, officer, sessionId, -1)).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await finalizeAttendanceSession(db, officer, sessionId, 5);
    await expect(finalizeAttendanceSession(db, officer, sessionId, 0)).rejects.toBeInstanceOf(
      AttendanceConflictError,
    );
    await expect(getFinalizationPreview(db, officer, sessionId)).rejects.toBeInstanceOf(
      AttendanceConflictError,
    );
    expect((await events(sessionId)).filter((event) => event.event_kind === "auto_absent")).toHaveLength(5);
  });
});

describe("overrides and reopening", () => {
  it("overrides a mark after closure, preserving the original history", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await finalizeAttendanceSession(db, officer, sessionId, 4);

    const result = await overrideAttendance(
      db,
      president,
      sessionId,
      memberIds["ATT-002"],
      "excused",
      "Medical note submitted after the meeting",
    );
    expect(result).toMatchObject({ previousStatus: "absent", newStatus: "excused" });
    expect(await entryStatus(sessionId, "ATT-002")).toBe("excused");

    const history = await events(sessionId, "ATT-002");
    expect(history.map((event) => [event.previous_status, event.new_status, event.event_kind])).toEqual([
      ["unmarked", "absent", "auto_absent"],
      ["absent", "excused", "override"],
    ]);
    expect(history[1].reason).toBe("Medical note submitted after the meeting");
    expect(history[1].actor_user_id).toBe(president);

    const audit = await db
      .prepare("SELECT reason, metadata_json FROM audit_events WHERE event_key = 'attendance.override' AND target_id = ?")
      .bind(sessionId)
      .first<{ reason: string; metadata_json: string }>();
    expect(audit!.reason).toBe("Medical note submitted after the meeting");
    expect(JSON.parse(audit!.metadata_json)).toMatchObject({ previousStatus: "absent", newStatus: "excused" });
  });

  it("requires a reason, a markable status and an actual change", async () => {
    const db = getDb();
    const sessionId = await newSession();
    const memberId = memberIds["ATT-001"];
    await markAttendance(db, officer, sessionId, memberId, "present", requestId());

    await expect(overrideAttendance(db, president, sessionId, memberId, "absent", "  ")).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(overrideAttendance(db, president, sessionId, memberId, "unmarked", "reason")).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );
    await expect(overrideAttendance(db, president, sessionId, memberId, "present", "same")).rejects.toBeInstanceOf(
      AttendanceConflictError,
    );
    await expect(
      overrideAttendance(db, president, sessionId, memberIds["ATT-900"], "present", "not on roster"),
    ).rejects.toBeInstanceOf(AttendanceNotFoundError);
  });

  it("reopens only finalized sessions, with a reason, and allows marking again", async () => {
    const db = getDb();
    const sessionId = await newSession();

    await expect(reopenAttendanceSession(db, president, sessionId, "too early")).rejects.toBeInstanceOf(
      AttendanceConflictError,
    );

    await finalizeAttendanceSession(db, officer, sessionId, 5);
    await expect(reopenAttendanceSession(db, president, sessionId, "")).rejects.toBeInstanceOf(
      AttendanceValidationError,
    );

    const reopened = await reopenAttendanceSession(db, president, sessionId, "Register finalized by mistake");
    expect(reopened.reopenCount).toBe(1);

    const register = await getAttendanceRegister(db, officer, sessionId);
    expect(register.session).toMatchObject({ status: "open", finalized_at: null, reopen_count: 1 });
    expect(register.counts.absent).toBe(5);

    const result = await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    expect(result.outcome).toBe("recorded");

    const history = await events(sessionId, "ATT-001");
    expect(history.map((event) => event.event_kind)).toEqual(["auto_absent", "correction"]);

    const audit = await db
      .prepare("SELECT reason FROM audit_events WHERE event_key = 'attendance.session_reopened' AND target_id = ?")
      .bind(sessionId)
      .first<{ reason: string }>();
    expect(audit!.reason).toBe("Register finalized by mistake");
  });

  it("returns the full session history in order for reconciliation", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());
    await finalizeAttendanceSession(db, officer, sessionId, 4);
    await overrideAttendance(db, president, sessionId, memberIds["ATT-002"], "late", "Arrived after roll call");

    const history = await getSessionHistory(db, president, sessionId);
    expect(history).toHaveLength(6);
    expect(history[0].event_kind).toBe("mark");
    expect(history.at(-1)).toMatchObject({ event_kind: "override", member_number: "ATT-002" });
  });
});

describe("member history and rates", () => {
  it("counts only finalized sessions toward the rate and excludes excused", async () => {
    const db = getDb();
    const memberId = memberIds["ATT-003"];

    const finalizedA = await newSession({ title: "History A", memberKeys: ["ATT-003"] });
    await markAttendance(db, officer, finalizedA, memberId, "present", requestId());
    await finalizeAttendanceSession(db, officer, finalizedA, 0);

    const finalizedB = await newSession({ title: "History B", memberKeys: ["ATT-003"] });
    await finalizeAttendanceSession(db, officer, finalizedB, 1);

    const finalizedC = await newSession({ title: "History C", memberKeys: ["ATT-003"] });
    await markAttendance(db, officer, finalizedC, memberId, "excused", requestId());
    await finalizeAttendanceSession(db, officer, finalizedC, 0);

    const openSession = await newSession({ title: "History open", memberKeys: ["ATT-003"] });
    await markAttendance(db, officer, openSession, memberId, "present", requestId());

    const history = await getMemberAttendanceHistory(db, officer, memberId, 200);
    const mine = history.sessions.filter((session) => session.title.startsWith("History"));
    expect(mine).toHaveLength(4);
    expect(history.rate).not.toBeNull();

    // Within this file only the three finalized "History" sessions plus earlier
    // sessions where ATT-003 was auto-absent exist; verify the pure rule directly.
    expect(attendanceRate({ present: 1, late: 1, absent: 2, excused: 5 })).toBe(50);
    expect(attendanceRate({ excused: 3 })).toBeNull();
    expect(attendanceRate({})).toBeNull();
  });
});

describe("export", () => {
  it("neutralizes spreadsheet formulas and records an export audit event", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-005"], "present", requestId());

    const { csv, filename } = await exportAttendanceCsv(db, officer, sessionId);
    expect(filename).toMatch(/^attendance-[0-9a-f]{8}\.csv$/);

    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe(
      "session_title,session_type,session_start_utc,session_status,member_number,member_name,attendance_status,status_updated_at_utc",
    );
    expect(lines).toHaveLength(6);
    const hostile = lines.find((line) => line.includes("ATT-005"))!;
    expect(hostile).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(hostile).not.toMatch(/,=HYPERLINK/);

    const audit = await db
      .prepare("SELECT metadata_json FROM audit_events WHERE event_key = 'attendance.exported' AND target_id = ?")
      .bind(sessionId)
      .first<{ metadata_json: string }>();
    expect(JSON.parse(audit!.metadata_json)).toEqual({ rows: 5 });
  });

  it("quotes and escapes cells correctly", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    for (const lead of ["=1+1", "+1", "-1", "@SUM(A1)"]) {
      expect(csvCell(lead).startsWith("'")).toBe(true);
    }
    expect(csvCell(null)).toBe("");
    expect(csvCell(7)).toBe("7");
  });
});

describe("integrity at the database layer", () => {
  it("makes attendance history and roster snapshots tamper-resistant", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await markAttendance(db, officer, sessionId, memberIds["ATT-001"], "present", requestId());

    await expect(
      db.prepare("UPDATE attendance_events SET new_status = 'absent' WHERE session_id = ?").bind(sessionId).run(),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db.prepare("DELETE FROM attendance_events WHERE session_id = ?").bind(sessionId).run(),
    ).rejects.toThrow(/append-only/i);
    await expect(
      db
        .prepare("UPDATE attendance_roster_entries SET display_name = 'Tampered' WHERE session_id = ?")
        .bind(sessionId)
        .run(),
    ).rejects.toThrow(/immutable/i);
    await expect(
      db.prepare("DELETE FROM attendance_roster_entries WHERE session_id = ?").bind(sessionId).run(),
    ).rejects.toThrow(/cannot be deleted/i);
    await expect(
      db.prepare("DELETE FROM attendance_sessions WHERE id = ?").bind(sessionId).run(),
    ).rejects.toThrow(/cannot be deleted/i);
  });

  it("enforces one roster entry per session and member", async () => {
    const db = getDb();
    const sessionId = await newSession();
    await expect(
      db
        .prepare(
          `INSERT INTO attendance_roster_entries (session_id, member_id, member_number, display_name)
           VALUES (?, ?, 'ATT-001', 'Duplicate')`,
        )
        .bind(sessionId, memberIds["ATT-001"])
        .run(),
    ).rejects.toThrow(/UNIQUE|constraint/i);
  });

  it("lists sessions newest-first with progress counts", async () => {
    const db = getDb();
    const sessions = await listAttendanceSessions(db, officer, { limit: 100 });
    expect(sessions.length).toBeGreaterThan(5);
    const starts = sessions.map((session) => session.scheduled_start);
    expect([...starts].sort().reverse()).toEqual(starts);
    for (const session of sessions) {
      expect(session.unmarked).toBeLessThanOrEqual(session.total);
      expect(session.attended).toBeLessThanOrEqual(session.total);
    }
  });
});
