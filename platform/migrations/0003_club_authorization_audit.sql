-- Club-owned authorization model. Better Auth owns identity; these tables own club authority.
CREATE TABLE IF NOT EXISTS role_definitions (
  role_key TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS permission_definitions (
  permission_key TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_key TEXT NOT NULL REFERENCES role_definitions(role_key) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permission_definitions(permission_key) ON DELETE CASCADE,
  PRIMARY KEY (role_key, permission_key)
);

CREATE TABLE IF NOT EXISTS platform_owners (
  singleton INTEGER PRIMARY KEY NOT NULL DEFAULT 1 CHECK (singleton = 1),
  user_id TEXT NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE RESTRICT,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  assigned_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  assignment_reason TEXT NOT NULL
);

-- These database guards prevent normal application code from changing the root owner.
-- A documented, separately reviewed break-glass migration is required for owner transfer.
CREATE TRIGGER IF NOT EXISTS platform_owner_no_update
BEFORE UPDATE ON platform_owners
BEGIN
  SELECT RAISE(ABORT, 'Platform Owner changes require the break-glass procedure');
END;

CREATE TRIGGER IF NOT EXISTS platform_owner_no_delete
BEFORE DELETE ON platform_owners
BEGIN
  SELECT RAISE(ABORT, 'Platform Owner changes require the break-glass procedure');
END;

CREATE TABLE IF NOT EXISTS user_role_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role_key TEXT NOT NULL REFERENCES role_definitions(role_key) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL DEFAULT 'global'
    CHECK (scope_type IN ('global', 'committee', 'project', 'event', 'module')),
  scope_id TEXT,
  valid_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  valid_until TEXT,
  revoked_at TEXT,
  assigned_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  grant_reason TEXT NOT NULL,
  CHECK (
    (scope_type = 'global' AND scope_id IS NULL)
    OR (scope_type <> 'global' AND scope_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS user_role_assignments_user_idx
  ON user_role_assignments(user_id, role_key, revoked_at);
CREATE INDEX IF NOT EXISTS user_role_assignments_scope_idx
  ON user_role_assignments(scope_type, scope_id, valid_until);

CREATE TABLE IF NOT EXISTS user_permission_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permission_definitions(permission_key) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL DEFAULT 'global'
    CHECK (scope_type IN ('global', 'committee', 'project', 'event', 'module')),
  scope_id TEXT,
  valid_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  valid_until TEXT,
  revoked_at TEXT,
  assigned_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  grant_reason TEXT NOT NULL,
  CHECK (
    (scope_type = 'global' AND scope_id IS NULL)
    OR (scope_type <> 'global' AND scope_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS user_permission_assignments_user_idx
  ON user_permission_assignments(user_id, permission_key, revoked_at);
CREATE INDEX IF NOT EXISTS user_permission_assignments_scope_idx
  ON user_permission_assignments(scope_type, scope_id, valid_until);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  event_key TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  reason TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS audit_events_actor_idx
  ON audit_events(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_target_idx
  ON audit_events(target_type, target_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_event_idx
  ON audit_events(event_key, created_at);

-- Audit history is append-only through both application services and database enforcement.
CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'Audit events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'Audit events are append-only');
END;

INSERT OR IGNORE INTO role_definitions (role_key, label, description) VALUES
  ('executive_president', 'President', 'Executive club administrator'),
  ('executive_vice_president', 'Vice President', 'Executive club administrator'),
  ('committee_officer', 'Committee Officer', 'Scoped operational authority'),
  ('cms_editor', 'CMS Editor', 'Creates and edits unpublished content'),
  ('attendance_in_charge', 'Attendance In-Charge', 'Manages attendance within assigned scope'),
  ('member', 'Member', 'Standard authenticated member access');

INSERT OR IGNORE INTO permission_definitions (permission_key, category, description) VALUES
  ('members.directory.read', 'members', 'Read the members-only directory'),
  ('members.manage', 'members', 'Manage canonical member records'),
  ('applications.read', 'applications', 'Read applications within assigned scope'),
  ('applications.review', 'applications', 'Review and recommend application outcomes'),
  ('applications.approve', 'applications', 'Approve or reject membership applications'),
  ('attendance.create', 'attendance', 'Create and open attendance sessions'),
  ('attendance.mark', 'attendance', 'Mark attendance within assigned scope'),
  ('attendance.finalize', 'attendance', 'Finalize attendance sessions'),
  ('attendance.override', 'attendance', 'Override attendance marks with an audit reason'),
  ('polls.create', 'polls', 'Create poll drafts'),
  ('polls.approve', 'polls', 'Approve polls for publication'),
  ('polls.manage', 'polls', 'Manage published polls'),
  ('polls.vote', 'polls', 'Vote in eligible member polls'),
  ('cms.edit', 'cms', 'Create and edit CMS drafts'),
  ('cms.publish', 'cms', 'Publish or schedule public CMS changes'),
  ('notices.manage', 'communications', 'Manage club notices'),
  ('communications.manage', 'communications', 'Manage official member communications'),
  ('messaging.use', 'messaging', 'Use internal member messaging'),
  ('messaging.moderate', 'messaging', 'Moderate internal messaging spaces'),
  ('tasks.read', 'work', 'Read assigned work and team tasks'),
  ('tasks.manage', 'work', 'Create and manage team tasks'),
  ('resources.request', 'work', 'Submit resource and equipment requests'),
  ('roles.delegate', 'authorization', 'Grant and revoke delegated club permissions'),
  ('audit.read', 'audit', 'Read permitted audit records'),
  ('office.manage', 'office', 'Manage official club office records'),
  ('platform.settings.manage', 'platform', 'Manage platform technical settings'),
  ('platform.owner.manage', 'platform', 'Perform root-owner recovery and transfer operations');

-- Executive roles have the full set of club-operational permissions, but never root-owner powers.
INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
SELECT role_key, permission_key
FROM role_definitions
CROSS JOIN permission_definitions
WHERE role_key IN ('executive_president', 'executive_vice_president')
  AND permission_key NOT IN ('platform.settings.manage', 'platform.owner.manage');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('committee_officer', 'members.directory.read'),
  ('committee_officer', 'tasks.read'),
  ('committee_officer', 'tasks.manage'),
  ('committee_officer', 'resources.request'),
  ('cms_editor', 'cms.edit'),
  ('attendance_in_charge', 'attendance.create'),
  ('attendance_in_charge', 'attendance.mark'),
  ('attendance_in_charge', 'attendance.finalize'),
  ('member', 'members.directory.read'),
  ('member', 'polls.vote'),
  ('member', 'messaging.use'),
  ('member', 'tasks.read'),
  ('member', 'resources.request');
