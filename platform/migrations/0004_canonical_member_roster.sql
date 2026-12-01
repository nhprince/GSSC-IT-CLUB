-- Canonical membership is separate from application submissions and Better Auth users.
-- This migration intentionally contains no contact, guardian, address, DOB, blood-group,
-- identity-document, or attendance-history fields.

CREATE TABLE IF NOT EXISTS member_import_batches (
  id TEXT PRIMARY KEY NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('csv', 'approved_application', 'other')),
  status TEXT NOT NULL CHECK (status IN ('previewed', 'committed', 'failed', 'expired')),
  source_label TEXT NOT NULL
    CHECK (length(trim(source_label)) BETWEEN 1 AND 120),
  source_checksum_sha256 TEXT
    CHECK (
      source_checksum_sha256 IS NULL
      OR (
        length(source_checksum_sha256) = 64
        AND source_checksum_sha256 NOT GLOB '*[^0-9a-fA-F]*'
      )
    ),
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  accepted_rows INTEGER NOT NULL DEFAULT 0 CHECK (accepted_rows >= 0),
  rejected_rows INTEGER NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
  summary_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(summary_json) AND json_type(summary_json) = 'object'),
  created_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  committed_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  committed_at TEXT,
  commit_reason TEXT,
  CHECK (accepted_rows + rejected_rows <= total_rows),
  CHECK (
    (status = 'committed' AND committed_at IS NOT NULL AND committed_by_user_id IS NOT NULL
      AND commit_reason IS NOT NULL AND length(trim(commit_reason)) > 0)
    OR status <> 'committed'
  )
);

CREATE INDEX IF NOT EXISTS member_import_batches_status_idx
  ON member_import_batches(status, created_at);

CREATE TABLE IF NOT EXISTS club_members (
  id TEXT PRIMARY KEY NOT NULL,
  member_number TEXT NOT NULL COLLATE NOCASE UNIQUE
    CHECK (
      length(trim(member_number)) BETWEEN 2 AND 24
      AND member_number NOT GLOB '*[^A-Za-z0-9-]*'
    ),
  display_name TEXT NOT NULL
    CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  department TEXT
    CHECK (department IS NULL OR length(trim(department)) BETWEEN 1 AND 80),
  academic_session TEXT
    CHECK (academic_session IS NULL OR length(trim(academic_session)) BETWEEN 1 AND 40),
  membership_status TEXT NOT NULL
    CHECK (membership_status IN ('active', 'suspended', 'resigned', 'expired', 'alumni')),
  joined_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  updated_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  source_type TEXT NOT NULL
    CHECK (source_type IN ('manual', 'csv', 'approved_application', 'other')),
  source_reference TEXT
    CHECK (source_reference IS NULL OR length(trim(source_reference)) BETWEEN 1 AND 160),
  source_batch_id TEXT REFERENCES member_import_batches(id) ON DELETE RESTRICT,
  creation_reason TEXT NOT NULL
    CHECK (length(trim(creation_reason)) BETWEEN 1 AND 500),
  CHECK (
    (source_type = 'csv' AND source_batch_id IS NOT NULL)
    OR (source_type <> 'csv' AND source_batch_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS club_members_status_number_idx
  ON club_members(membership_status, member_number);

CREATE INDEX IF NOT EXISTS club_members_display_name_idx
  ON club_members(display_name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS club_members_department_session_idx
  ON club_members(department, academic_session);

CREATE TABLE IF NOT EXISTS member_status_events (
  id TEXT PRIMARY KEY NOT NULL,
  member_id TEXT NOT NULL REFERENCES club_members(id) ON DELETE RESTRICT,
  previous_status TEXT
    CHECK (
      previous_status IS NULL
      OR previous_status IN ('active', 'suspended', 'resigned', 'expired', 'alumni')
    ),
  new_status TEXT NOT NULL
    CHECK (new_status IN ('active', 'suspended', 'resigned', 'expired', 'alumni')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  changed_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  change_source TEXT NOT NULL
    CHECK (change_source IN ('manual', 'csv', 'admission', 'system')),
  changed_at TEXT NOT NULL,
  CHECK (previous_status IS NULL OR previous_status <> new_status)
);

CREATE INDEX IF NOT EXISTS member_status_events_member_idx
  ON member_status_events(member_id, changed_at);

CREATE TRIGGER IF NOT EXISTS member_status_events_no_update
BEFORE UPDATE ON member_status_events
BEGIN
  SELECT RAISE(ABORT, 'Member status history is append-only');
END;

CREATE TRIGGER IF NOT EXISTS member_status_events_no_delete
BEFORE DELETE ON member_status_events
BEGIN
  SELECT RAISE(ABORT, 'Member status history is append-only');
END;

CREATE TRIGGER IF NOT EXISTS club_members_no_delete
BEFORE DELETE ON club_members
BEGIN
  SELECT RAISE(ABORT, 'Membership records must be retired through status transitions');
END;

-- This table holds only fields intentionally eligible for a member directory.
-- Listing is opt-in; every optional field is hidden unless explicitly enabled.
CREATE TABLE IF NOT EXISTS member_directory_profiles (
  member_id TEXT PRIMARY KEY NOT NULL
    REFERENCES club_members(id) ON DELETE RESTRICT,
  public_bio TEXT
    CHECK (public_bio IS NULL OR length(public_bio) <= 500),
  interests_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(interests_json) AND json_type(interests_json) = 'array'),
  skills_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(skills_json) AND json_type(skills_json) = 'array'),
  photo_object_key TEXT
    CHECK (photo_object_key IS NULL OR length(trim(photo_object_key)) BETWEEN 1 AND 256),
  is_listed INTEGER NOT NULL DEFAULT 0 CHECK (is_listed IN (0, 1)),
  show_department INTEGER NOT NULL DEFAULT 0 CHECK (show_department IN (0, 1)),
  show_academic_session INTEGER NOT NULL DEFAULT 0 CHECK (show_academic_session IN (0, 1)),
  show_interests INTEGER NOT NULL DEFAULT 0 CHECK (show_interests IN (0, 1)),
  show_skills INTEGER NOT NULL DEFAULT 0 CHECK (show_skills IN (0, 1)),
  show_photo INTEGER NOT NULL DEFAULT 0 CHECK (show_photo IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS member_directory_profiles_listed_idx
  ON member_directory_profiles(is_listed, member_id);
