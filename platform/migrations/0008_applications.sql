-- Phase 5 (ADM-001): applications, review history, and one-step admission.
--
-- Applicants are NOT members. An application only becomes a club member through
-- the approval batch in the application service, which atomically allocates a
-- non-recycled member number, creates the canonical member, links the two, and
-- records history. Receipt-email state is tracked separately from admission.

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY NOT NULL,
  legacy_id INTEGER UNIQUE,

  full_name TEXT NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 120),
  date_of_birth TEXT CHECK (date_of_birth IS NULL OR length(date_of_birth) = 10),
  blood_group TEXT CHECK (blood_group IS NULL OR length(trim(blood_group)) BETWEEN 1 AND 5),

  student_id TEXT NOT NULL CHECK (length(trim(student_id)) BETWEEN 1 AND 40),
  student_id_normalized TEXT NOT NULL CHECK (length(student_id_normalized) BETWEEN 1 AND 40),
  department TEXT NOT NULL CHECK (length(trim(department)) BETWEEN 1 AND 80),
  year TEXT NOT NULL CHECK (length(trim(year)) BETWEEN 1 AND 20),
  session TEXT NOT NULL CHECK (length(trim(session)) BETWEEN 1 AND 40),

  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 3 AND 254),
  email_normalized TEXT NOT NULL CHECK (length(email_normalized) BETWEEN 3 AND 254),
  phone TEXT NOT NULL CHECK (length(trim(phone)) BETWEEN 4 AND 30),
  phone_normalized TEXT NOT NULL CHECK (length(phone_normalized) BETWEEN 4 AND 30),
  present_address TEXT CHECK (present_address IS NULL OR length(present_address) <= 500),
  permanent_address TEXT CHECK (permanent_address IS NULL OR length(permanent_address) <= 500),
  guardian_name TEXT CHECK (guardian_name IS NULL OR length(guardian_name) <= 120),
  guardian_phone TEXT CHECK (guardian_phone IS NULL OR length(guardian_phone) <= 30),

  reason_to_join TEXT CHECK (reason_to_join IS NULL OR length(reason_to_join) <= 2000),
  previous_experience TEXT CHECK (previous_experience IS NULL OR length(previous_experience) <= 2000),
  interests_json TEXT CHECK (interests_json IS NULL OR length(interests_json) <= 2000),
  social_link TEXT CHECK (social_link IS NULL OR length(social_link) <= 300),

  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'under_review', 'info_requested', 'recommended',
                      'approved', 'rejected', 'withdrawn')),
  recommendation TEXT CHECK (recommendation IS NULL OR recommendation IN ('approve', 'reject')),
  recommended_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  recommended_at TEXT,

  receipt_email_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (receipt_email_status IN ('pending', 'sent', 'failed', 'not_required')),
  receipt_email_sent_at TEXT,

  source TEXT NOT NULL DEFAULT 'public_form'
    CHECK (source IN ('public_form', 'manual_entry', 'legacy_migration')),
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,

  decided_at TEXT,
  decided_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  decision_note TEXT CHECK (decision_note IS NULL OR length(trim(decision_note)) BETWEEN 1 AND 500),

  CHECK ((status IN ('approved', 'rejected', 'withdrawn')) = (decided_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS applications_status_submitted_idx
  ON applications(status, submitted_at DESC, id);
CREATE INDEX IF NOT EXISTS applications_student_idx ON applications(student_id_normalized);
CREATE INDEX IF NOT EXISTS applications_email_idx ON applications(email_normalized);
CREATE INDEX IF NOT EXISTS applications_phone_idx ON applications(phone_normalized);

CREATE TRIGGER IF NOT EXISTS applications_no_delete
BEFORE DELETE ON applications
BEGIN
  SELECT RAISE(ABORT, 'Applications cannot be deleted');
END;

CREATE TABLE IF NOT EXISTS application_events (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  event_kind TEXT NOT NULL
    CHECK (event_kind IN ('submitted', 'start_review', 'info_requested', 'info_received',
                          'recommended', 'note', 'approved', 'rejected', 'withdrawn', 'reopened')),
  from_status TEXT,
  to_status TEXT,
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  actor_user_id TEXT REFERENCES "user"(id),
  occurred_at TEXT NOT NULL,
  metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS application_events_application_idx
  ON application_events(application_id, occurred_at);

CREATE TRIGGER IF NOT EXISTS application_events_no_update
BEFORE UPDATE ON application_events
BEGIN
  SELECT RAISE(ABORT, 'Application history is append-only');
END;

CREATE TRIGGER IF NOT EXISTS application_events_no_delete
BEFORE DELETE ON application_events
BEGIN
  SELECT RAISE(ABORT, 'Application history is append-only');
END;

-- Member numbers are issued from one counter and recorded permanently, so a
-- number can be skipped but never issued twice.
CREATE TABLE IF NOT EXISTS member_number_counters (
  counter_key TEXT PRIMARY KEY NOT NULL CHECK (counter_key = 'member'),
  last_value INTEGER NOT NULL CHECK (last_value >= 0)
);

INSERT OR IGNORE INTO member_number_counters (counter_key, last_value) VALUES ('member', 0);

CREATE TABLE IF NOT EXISTS member_number_allocations (
  member_number TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  sequence INTEGER NOT NULL UNIQUE,
  application_id TEXT NOT NULL UNIQUE REFERENCES applications(id),
  allocated_at TEXT NOT NULL,
  allocated_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL
);

CREATE TRIGGER IF NOT EXISTS member_number_allocations_no_update
BEFORE UPDATE ON member_number_allocations
BEGIN
  SELECT RAISE(ABORT, 'Member number allocations are permanent');
END;

CREATE TRIGGER IF NOT EXISTS member_number_allocations_no_delete
BEFORE DELETE ON member_number_allocations
BEGIN
  SELECT RAISE(ABORT, 'Member number allocations are permanent');
END;

-- Exactly one member per approved application, and one application per member.
CREATE TABLE IF NOT EXISTS member_application_links (
  application_id TEXT PRIMARY KEY NOT NULL REFERENCES applications(id),
  member_id TEXT NOT NULL UNIQUE REFERENCES club_members(id),
  linked_at TEXT NOT NULL,
  linked_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL
);

CREATE TRIGGER IF NOT EXISTS member_application_links_no_update
BEFORE UPDATE ON member_application_links
BEGIN
  SELECT RAISE(ABORT, 'Member-application links are permanent');
END;

CREATE TRIGGER IF NOT EXISTS member_application_links_no_delete
BEFORE DELETE ON member_application_links
BEGIN
  SELECT RAISE(ABORT, 'Member-application links are permanent');
END;

-- Membership officers review and recommend; only approvers (President, Vice
-- President, or an explicit applications.approve delegation) decide.
INSERT OR IGNORE INTO role_definitions (role_key, label, description) VALUES
  ('membership_officer', 'Membership Officer', 'Reviews applications and recommends outcomes');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('membership_officer', 'applications.read'),
  ('membership_officer', 'applications.review'),
  ('membership_officer', 'members.directory.read');
