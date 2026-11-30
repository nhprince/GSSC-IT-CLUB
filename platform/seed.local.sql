INSERT INTO platform_metadata (key, value)
VALUES ('environment', 'local-development')
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = CURRENT_TIMESTAMP;
