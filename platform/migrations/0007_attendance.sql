-- Phase 4: attendance and participation management.
--
-- Model: a session snapshots its eligible roster when it opens. Each roster
-- entry holds the CURRENT effective status (one row per session/member), while
-- attendance_events is the append-only history of every change. Overrides and
-- reopens never rewrite history; they add events and audit records.

CREATE TABLE IF NOT EXISTS attendance_session_types (
  type_key TEXT PRIMARY KEY NOT NULL
    CHECK (type_key GLOB '[a-z]*' AND length(type_key) BETWEEN 2 AND 40
           AND type_key NOT GLOB '*[^a-z0-9_]*'),
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 100
);

INSERT OR IGNORE INTO attendance_session_types (type_key, label, sort_order) VALUES
  ('regular_meeting', 'Regular meeting', 10),
  ('executive_meeting', 'Executive meeting', 20),
  ('general_meeting', 'General meeting', 30),
  ('class', 'Class', 40),
  ('training', 'Training session', 50),
  ('workshop', 'Workshop', 60),
  ('seminar', 'Seminar', 70),
  ('orientation', 'Orientation', 80),
  ('competition', 'Competition or representation', 90),
  ('project_session', 'Project work session', 100),
  ('event', 'Event participation', 110),
  ('event_duty', 'Event duty', 120);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
  type_key TEXT NOT NULL REFERENCES attendance_session_types(type_key),
  scheduled_start TEXT NOT NULL,
  location TEXT CHECK (location IS NULL OR length(location) BETWEEN 1 AND 160),
  audience_kind TEXT NOT NULL CHECK (audience_kind IN ('all_active', 'selected')),
  in_charge_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finalized')),
  created_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  finalized_at TEXT,
  finalized_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  reopen_count INTEGER NOT NULL DEFAULT 0 CHECK (reopen_count >= 0),
  CHECK ((status = 'finalized') = (finalized_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS attendance_sessions_start_idx
  ON attendance_sessions(scheduled_start DESC, id);

CREATE TABLE IF NOT EXISTS attendance_roster_entries (
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id),
  member_id TEXT NOT NULL REFERENCES club_members(id),
  member_number TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unmarked'
    CHECK (status IN ('unmarked', 'present', 'late', 'absent', 'excused')),
  status_updated_at TEXT,
  status_updated_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  PRIMARY KEY (session_id, member_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS attendance_roster_status_idx
  ON attendance_roster_entries(session_id, status);
CREATE INDEX IF NOT EXISTS attendance_roster_member_idx
  ON attendance_roster_entries(member_id, session_id);

CREATE TABLE IF NOT EXISTS attendance_events (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES attendance_sessions(id),
  member_id TEXT NOT NULL REFERENCES club_members(id),
  previous_status TEXT NOT NULL
    CHECK (previous_status IN ('unmarked', 'present', 'late', 'absent', 'excused')),
  new_status TEXT NOT NULL
    CHECK (new_status IN ('unmarked', 'present', 'late', 'absent', 'excused')),
  event_kind TEXT NOT NULL
    CHECK (event_kind IN ('mark', 'correction', 'auto_absent', 'override')),
  reason TEXT CHECK (reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500),
  actor_user_id TEXT NOT NULL REFERENCES "user"(id),
  client_request_id TEXT
    CHECK (client_request_id IS NULL OR length(client_request_id) BETWEEN 8 AND 64),
  occurred_at TEXT NOT NULL,
  CHECK (previous_status <> new_status),
  CHECK (event_kind <> 'override' OR reason IS NOT NULL)
);

-- A retried request (same client_request_id) can never create a second event.
CREATE UNIQUE INDEX IF NOT EXISTS attendance_events_idempotency_idx
  ON attendance_events(session_id, member_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_events_session_idx
  ON attendance_events(session_id, member_id);
CREATE INDEX IF NOT EXISTS attendance_events_member_idx
  ON attendance_events(member_id, occurred_at);

CREATE TRIGGER IF NOT EXISTS attendance_events_no_update
BEFORE UPDATE ON attendance_events
BEGIN
  SELECT RAISE(ABORT, 'Attendance history is append-only');
END;

CREATE TRIGGER IF NOT EXISTS attendance_events_no_delete
BEFORE DELETE ON attendance_events
BEGIN
  SELECT RAISE(ABORT, 'Attendance history is append-only');
END;

-- The roster snapshot is frozen: only status columns may change after creation.
CREATE TRIGGER IF NOT EXISTS attendance_roster_snapshot_immutable
BEFORE UPDATE OF session_id, member_id, member_number, display_name
ON attendance_roster_entries
BEGIN
  SELECT RAISE(ABORT, 'Attendance roster snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS attendance_roster_no_delete
BEFORE DELETE ON attendance_roster_entries
BEGIN
  SELECT RAISE(ABORT, 'Attendance roster entries cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS attendance_sessions_no_delete
BEFORE DELETE ON attendance_sessions
BEGIN
  SELECT RAISE(ABORT, 'Attendance sessions cannot be deleted');
END;

INSERT OR IGNORE INTO permission_definitions (permission_key, category, description) VALUES
  ('attendance.read', 'attendance', 'View attendance sessions, registers and member history'),
  ('attendance.reopen', 'attendance', 'Reopen finalized attendance sessions with an audit reason'),
  ('attendance.export', 'attendance', 'Export attendance registers');

-- The President/Vice President grant in 0003 was a one-time snapshot of the
-- catalog, so newly added permissions must be mapped explicitly.
INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('executive_president', 'attendance.read'),
  ('executive_president', 'attendance.reopen'),
  ('executive_president', 'attendance.export'),
  ('executive_vice_president', 'attendance.read'),
  ('executive_vice_president', 'attendance.reopen'),
  ('executive_vice_president', 'attendance.export'),
  ('attendance_in_charge', 'attendance.read'),
  ('attendance_in_charge', 'attendance.export');
