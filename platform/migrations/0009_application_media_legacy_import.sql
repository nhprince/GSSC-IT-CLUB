-- Phase 5 (ADM-002): application media and legacy import records.
--
-- Each applicant image becomes its own validated, checksummed, immutable media
-- row, replacing inline base64 columns. The image bytes are stored as base64
-- text because D1 cannot bind binary data over its HTTP API; the declared byte
-- size, checksum and encoded length are all enforced and cross-checked.

CREATE TABLE IF NOT EXISTS application_media (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  kind TEXT NOT NULL CHECK (kind IN ('profile_photo', 'id_document')),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 1048576),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  data_base64 TEXT NOT NULL
    CHECK (length(data_base64) = 4 * ((byte_size + 2) / 3)),
  created_at TEXT NOT NULL,
  UNIQUE (application_id, kind)
);

CREATE INDEX IF NOT EXISTS application_media_application_idx
  ON application_media(application_id);

CREATE TRIGGER IF NOT EXISTS application_media_no_update
BEFORE UPDATE ON application_media
BEGIN
  SELECT RAISE(ABORT, 'Application media is immutable');
END;

CREATE TRIGGER IF NOT EXISTS application_media_no_delete
BEFORE DELETE ON application_media
BEGIN
  SELECT RAISE(ABORT, 'Application media is immutable');
END;

-- One row per completed import run, so every migration is traceable.
CREATE TABLE IF NOT EXISTS legacy_import_batches (
  id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 120),
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  rows_seen INTEGER NOT NULL CHECK (rows_seen >= 0),
  rows_imported INTEGER NOT NULL CHECK (rows_imported >= 0),
  rows_skipped_existing INTEGER NOT NULL CHECK (rows_skipped_existing >= 0),
  rows_quarantined INTEGER NOT NULL CHECK (rows_quarantined >= 0),
  media_imported INTEGER NOT NULL CHECK (media_imported >= 0),
  report_json TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS legacy_import_batches_no_update
BEFORE UPDATE ON legacy_import_batches
BEGIN
  SELECT RAISE(ABORT, 'Import batch records are permanent');
END;

CREATE TRIGGER IF NOT EXISTS legacy_import_batches_no_delete
BEFORE DELETE ON legacy_import_batches
BEGIN
  SELECT RAISE(ABORT, 'Import batch records are permanent');
END;
