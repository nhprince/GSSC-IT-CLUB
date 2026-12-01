-- Operator-only, one-time Platform Owner bootstrap controls.
-- The challenge itself is never stored: only its SHA-256 digest is persisted.
ALTER TABLE audit_events ADD COLUMN actor_label TEXT;

CREATE TABLE IF NOT EXISTS platform_owner_bootstrap_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  environment_name TEXT NOT NULL CHECK (environment_name IN ('preview', 'production')),
  challenge_sha256 TEXT NOT NULL UNIQUE
    CHECK (
      length(challenge_sha256) = 64
      AND challenge_sha256 NOT GLOB '*[^0-9a-f]*'
    ),
  issued_by_operator TEXT NOT NULL
    CHECK (length(trim(issued_by_operator)) BETWEEN 1 AND 120),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  consumed_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  revoked_at TEXT,
  revoke_reason TEXT,
  CHECK (expires_at > issued_at),
  CHECK (consumed_at IS NULL OR revoked_at IS NULL),
  CHECK (revoked_at IS NULL OR
    (revoke_reason IS NOT NULL AND length(trim(revoke_reason)) BETWEEN 1 AND 200))
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_owner_bootstrap_one_active_per_env
  ON platform_owner_bootstrap_challenges(environment_name)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS platform_owner_bootstrap_expiry_idx
  ON platform_owner_bootstrap_challenges(environment_name, expires_at);

CREATE TRIGGER IF NOT EXISTS platform_owner_bootstrap_challenges_no_delete
BEFORE DELETE ON platform_owner_bootstrap_challenges
BEGIN
  SELECT RAISE(ABORT, 'Platform Owner bootstrap challenges cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS platform_owner_bootstrap_challenge_identity_immutable
BEFORE UPDATE ON platform_owner_bootstrap_challenges
WHEN NEW.id <> OLD.id
  OR NEW.environment_name <> OLD.environment_name
  OR NEW.challenge_sha256 <> OLD.challenge_sha256
  OR NEW.issued_by_operator <> OLD.issued_by_operator
  OR NEW.issued_at <> OLD.issued_at
  OR NEW.expires_at <> OLD.expires_at
BEGIN
  SELECT RAISE(ABORT, 'Platform Owner bootstrap challenge identity is immutable');
END;

CREATE TRIGGER IF NOT EXISTS platform_owner_bootstrap_challenge_terminal
BEFORE UPDATE ON platform_owner_bootstrap_challenges
WHEN OLD.consumed_at IS NOT NULL OR OLD.revoked_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'Consumed or revoked Platform Owner challenges are terminal');
END;
