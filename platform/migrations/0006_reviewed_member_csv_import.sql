-- Reviewed CSV imports retain only provenance, selected header mapping and
-- reconciliation counts. Uploaded record contents are never persisted.
ALTER TABLE member_import_batches
  ADD COLUMN mapping_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(mapping_json) AND json_type(mapping_json) = 'object');

ALTER TABLE member_import_batches
  ADD COLUMN expires_at TEXT;

ALTER TABLE member_import_batches
  ADD COLUMN commit_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS member_import_batches_commit_id_idx
  ON member_import_batches(commit_id)
  WHERE commit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS member_import_batches_expiry_idx
  ON member_import_batches(status, expires_at);

CREATE TRIGGER IF NOT EXISTS member_import_batches_no_delete
BEFORE DELETE ON member_import_batches
BEGIN
  SELECT RAISE(ABORT, 'Member import batch provenance cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS member_import_batches_identity_immutable
BEFORE UPDATE ON member_import_batches
WHEN NEW.id <> OLD.id
  OR NEW.source_kind <> OLD.source_kind
  OR NEW.source_label <> OLD.source_label
  OR COALESCE(NEW.source_checksum_sha256, '') <> COALESCE(OLD.source_checksum_sha256, '')
  OR NEW.total_rows <> OLD.total_rows
  OR NEW.accepted_rows <> OLD.accepted_rows
  OR NEW.rejected_rows <> OLD.rejected_rows
  OR NEW.summary_json <> OLD.summary_json
  OR NEW.mapping_json <> OLD.mapping_json
  OR COALESCE(NEW.created_by_user_id, '') <> COALESCE(OLD.created_by_user_id, '')
  OR NEW.created_at <> OLD.created_at
  OR COALESCE(NEW.expires_at, '') <> COALESCE(OLD.expires_at, '')
BEGIN
  SELECT RAISE(ABORT, 'Member import batch provenance is immutable');
END;

CREATE TRIGGER IF NOT EXISTS member_import_batches_terminal
BEFORE UPDATE ON member_import_batches
WHEN OLD.status <> 'previewed'
  OR NEW.status NOT IN ('committed', 'failed', 'expired')
BEGIN
  SELECT RAISE(ABORT, 'Member import batch state is terminal after review');
END;
