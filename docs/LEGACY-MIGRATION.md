# Legacy registration migration (ADM-002)

Moves the applicant rows of the legacy registration database (`gssc_it_club_db`, table `members`) into the unified platform as **applications**. It never creates members: legacy rows are applicants, and admission stays a separate human decision.

## What the rehearsal found (read-only, aggregate)

Profiled on December 3, 2026. No personal data was read into any report.

| Finding | Value |
| --- | --- |
| Rows | 184 (created 2026-09-26 to 2026-11-15) |
| Photos | 167 profile photos and 183 ID documents, all valid JPEG, 34.2 MB decoded, largest 435 KB |
| Receipt confirmation | 179 `confirmed` with a timestamp, 4 `pending` (plus one row that was initially quarantined) |
| People who applied more than once | 15 student-ID groups (30 rows), 13 email groups (26 rows) |
| Session spellings | `2026-2027`, `2025-26`, `26-27`, `2026 2027`, `2026` and others |
| Unusable social links | 9 (for example bare handles) |
| Unreadable blood groups | 3 (longer than the 5 characters the platform stores) |
| Implausible birth date | 1 (born in 2026) |
| Phone in Bengali digits | 1 (initially quarantined; digit normalization now handles Bengali and Arabic-Indic digits) |

## Mapping rules (all implemented in `app/lib/legacy-applications.shared.ts`)

- Every row becomes an application with status `submitted`, source `legacy_migration`, its original `legacy_id`, and its original creation time as `submitted_at`. The history event is dated to the original submission.
- `confirmation_status` and `confirmed_at` map **only** to receipt-email state: `confirmed` becomes `sent` (with its timestamp), `pending` stays `pending`. They never imply approval.
- Sessions are normalized to `YYYY-YYYY` when unambiguous. Anything else is kept as written and flagged.
- Blood groups are normalized to the short form (`A+`). Unreadable values are removed and kept in the history.
- Social links get `https://` when a bare domain is given. Unusable values are removed and kept in the history.
- A birth date in the future or an unreadable one is removed; an implausible but possible one is kept and flagged.
- Each image becomes its own `application_media` row after its type is verified from the file contents, its size checked, and a SHA-256 checksum stored. Images are immutable.
- A row with an unrecoverable defect (missing required field, invalid email or phone, field too long, invalid or non-image media) is **quarantined and reported, never silently dropped**. Fix the cause and re-run.
- **The original value of every normalized or discarded field is preserved** in the `submitted` history event under `raw`, with the list of `warnings`.
- People who applied more than once are all imported; the review screen shows them as possible duplicates, and approval refuses a second admission for the same student ID or email without an explicit, noted override.

## Procedure

1. Merge the code and run `npm run db:migrate:preview` so `0009` (media and batch records) exists.
2. Deploy the preview Worker so reviewers can open photos through `/admin/applications/:id/media/:kind`.
3. Dry run: transform every legacy row and report counts, warnings and quarantined IDs. Abort if anything is unexpected.
4. Import in small per-applicant batches. Every statement is idempotent: re-running skips existing applications, never duplicates history, and repairs missing media.
5. Record the run in `legacy_import_batches` and reconcile: applications, media and history counts must match the dry run.
6. Spot-check retrieval: open several photos and verify checksums.
7. Keep the legacy database and Pages deployment untouched until operational verification passes. The legacy table is read-only throughout.

The legacy site may keep collecting applications until cutover, so step 4 is safe to repeat: new rows are added, existing ones are skipped.
