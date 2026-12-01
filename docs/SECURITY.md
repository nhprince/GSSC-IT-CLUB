# GSSC IT Club Platform — Security Baseline

**Status:** Implementation baseline; production activation requires the prerequisites below.  
**Applies to:** `platform/` Worker application and its D1 environments.

## 1. Environment separation

- The root Pages website and legacy registration application remain separate production services.
- Local development uses Wrangler's local D1 emulator and synthetic fixtures only.
- Remote preview uses the dedicated `gssc-it-club-platform-preview` database only.
- Production must use a separate dedicated platform D1 database and secrets.
- Never bind the preview Worker to `gssc_it_club_db` or any unrelated application's database.
- Do not reuse a D1 database merely because it appears small or inactive. Verify owner, application bindings, tables, records, backups, and usage before any destructive resource operation.

The user explicitly retired the Cloudflare Pages project `ahama-academi` and its D1 database `ahama-db-anti`; both were deleted and verified absent. The separate GitHub source repository `nhprince/ahama-academi-anti` was left untouched. A dedicated APAC preview database, `gssc-it-club-platform-preview` (UUID `43ba4769-0770-42de-8e56-21f4ce24cdbb`), was created. Migrations `0001`–`0005` have been applied successfully to it. Phase 3 roster tables and SEC-002 bootstrap challenge table are present and empty. There are no real preview user accounts, sessions, owner assignments, or bootstrap challenges; no member rows were imported. The account is back at its 10-database limit (10 of 10 slots occupied); no spare D1 slot remains.

## 2. Authentication baseline

- Better Auth uses its native D1 adapter.
- Construct the auth instance inside the Worker request so the request-scoped D1 binding is not captured at module initialization.
- The public `/api/auth/*` resource route is not an invitation or public registration flow.
- Email/password self-registration is disabled with `disableSignUp: true`.
- The current configuration requires a 12-character minimum password and supports up to 128 characters.
- Authentication endpoints return 503 in environments without their required D1 binding and auth secrets.
- No real owner, executive, officer, or member identity is created by the foundation migrations or synthetic tests.
- The Phase 3 roster schema does not store personal contact details, guardian details, home address, date of birth, blood group, identity documents, or attendance history. Directory-safe profiles are stored separately and are unlisted by default.

The current security feature branch configures email verification and one-hour password-reset delivery through Resend; the Worker requires `RESEND_API_KEY` and `EMAIL_FROM` to be configured before those flows can deliver mail. Password reset revokes existing sessions. These flows still require provider configuration and end-to-end delivery/recovery drills. Account invitation, rate limiting/abuse policy, session/device management UI, optional OAuth/passkeys, and operational recovery remain incomplete. Do not treat the current auth wiring as a production-ready onboarding system.

## 3. Secrets and origin controls

- Use a unique `BETTER_AUTH_SECRET` per environment.
- Use `BETTER_AUTH_URL` that matches the actual environment origin.
- Store local development values in `platform/.dev.vars`; this populated file is ignored by Git.
- Store remote secrets using Cloudflare's secret mechanism or an approved CI secret store.
- The preview deployment workflow rejects `main` and must be dispatched from a reviewed feature branch.
- Never commit populated `.dev.vars`, `.env`, API tokens, password material, or production secrets.
- Do not copy a production auth secret into preview.
- Better Auth trusted origins are derived from the configured auth URL origin; add additional origins only through a reviewed configuration change.

## 4. Platform Owner bootstrap and recovery

The Platform Owner is a permanent technical root assignment, separate from elected committee roles.

- The owner row is stored separately in `platform_owners`, constrained to a singleton.
- Database triggers block ordinary UPDATE and DELETE operations against the owner row.
- Ordinary admin UI/API flows must never remove, demote, disable, or replace the Platform Owner.
- SEC-002 is merged in PR #9 and adds a local operator-only CLI; it does not add a public Worker route or CI-created owner.
- The CLI is pinned to the isolated preview account, D1 UUID, and auth origin, and rejects every environment except `preview`.
- The CLI creates or verifies an identity through a Better Auth API, requires a verified email and credential record, and then uses a short-lived random challenge whose SHA-256 digest alone is stored.
- Owner insert, challenge consumption, and bootstrap audit are written in one D1 batch; the owner singleton triggers continue to block ordinary update/delete.
- Never hardcode a real email address, user ID, bootstrap password, challenge, API key, or auth secret into source code or migrations.
- The operator label is supplied at the terminal and is recorded for audit; Cloudflare account activity logs remain independent infrastructure evidence.
- Owner transfer/recovery is separate from normal delegation. A tested break-glass transfer command is not implemented; the policy/runbook is documented, but this remains a production activation blocker.

## 5. Member import data handling

- CSV uploads are parsed in Worker memory; uploaded bytes and raw row values are not persisted to D1, object storage, audit metadata, or logs.
- Only numeric selected-column indexes, a SHA-256 checksum, a generic source label, expiry, row counts, and aggregate error codes are stored for an import preview. Original filenames and CSV header text are not persisted.
- The importer rejects malformed UTF-8/CSV, formula-like cells, and headers suggesting private contact, guardian, address, identity, photo, or similar personal data.
- Import previews expire after 24 hours and are limited to 25 non-empty data rows per atomic batch.
- Commit requires explicit confirmation, a reason, the same file checksum, a fresh member-number duplicate check, and zero rejected rows.
- Batch status change, member rows, initial status events, and audit events are committed in one bounded D1 batch. A failure rolls back the entire batch.
- Committed import provenance is retained; there is no deletion of official member/import history through the import service.
- MEM-002 service logic is merged in PR #10; the current roster-admin branch adds read-only administrative list/detail pages.
- The admin pages require a verified Better Auth session and server-side `members.manage` permission; `members.directory.read` alone is insufficient.
- Manual record creation is a record-entry operation, not an admission decision. The route requires explicit confirmation that an authorized club decision already recognized the person as a member; the server-side helper independently enforces that confirmation.
- Manual creation preserves `source_type='manual'`, the actor, reason, optional decision reference, initial lifecycle event, and audit event. It rejects application-backed activation because the admissions decision workflow is not implemented.
- Status changes require a non-empty reason and use optimistic concurrency; member row, append-only status event, and audit event are committed in one D1 batch.
- Administrative roster queries return only approved canonical membership/provenance fields. They exclude contact, guardian, address, DOB, blood-group, identity-document, and attendance data.
- List and detail reads generate audit events. Search text is deliberately not written to audit metadata.
- Routes send `Cache-Control: private, no-store`; no protected roster data is intended for shared caches.
- PR #11 delivered read-only roster list/detail. The current `feat/mem-002-roster-mutations` branch adds manual creation and status-change forms; the CSV upload/review UI, general member-edit UI, and legacy D1 import remain separate work.

## 6. Administrative roster access

- The administrative `/admin/members` and `/admin/members/:memberId` routes require a valid Better Auth session and a currently verified email identity.
- The server independently enforces `members.manage` on every list/detail query; hiding links in the UI is not authorization.
- `members.directory.read` is not enough to access the administrative roster, because roster records include members who have not opted into the directory.
- Administrative list/search/detail responses are marked private and non-cacheable. Audit events record access metadata without storing the search term.
- Detail views include only member record fields, provenance, and official status history. They do not expose private contact or identity fields.

## 7. Authorization policy

- Authentication identifies the user; server-side club RBAC determines what the user may do.
- Route loaders/actions must call server-side permission guards. Client-only checks are not security controls.
- Assignments may be global or scoped to a committee, project, event, or module.
- Assignments require a reason, identify the assigning actor, can have a start/end time, and can be revoked.
- Platform Owner authority bypasses ordinary permission checks.
- President and Vice President have executive club-operational permissions, but never inherit technical root ownership.
- Only the Platform Owner may grant/revoke technical platform-root permissions or change executive assignments through the normal role service.
- CMS publication and poll approval remain reserved for executive assignments; they cannot be handed to ordinary editors/drafters through individual permission grants.
- Unauthorized requests must fail closed.

## 8. Audit integrity

- Sensitive grants/revocations and domain actions should emit actor, action, target, time, reason, and relevant metadata.
- Audit rows are append-only; database triggers reject ordinary UPDATE and DELETE.
- Audit metadata must not contain passwords, session tokens, API keys, or unnecessary personal data.
- Retention, export, access, and backup of audit history require a separate policy; do not include audit history in automated cleanup.
- The initial schema and helper provide the append-only foundation. All relevant feature routes still need to call the audit service.

## 9. Test and migration rules

- Use synthetic identities and synthetic data in tests.
- Test public signup denial, owner immutability, executive privilege boundaries, expiry, revocation, scope isolation, and audit append-only behavior.
- Apply only ordered additive migrations to local/test/remote databases.
- Never run the legacy root `schema.sql` against platform or production D1; it contains destructive table drops.
- Before production migration, create and verify a recoverable backup/export and rehearse migration against a sanitized copy.
- Do not enable production auth, membership, or attendance until a dedicated production database, secrets, bootstrap procedure, and tested rollback/forward-fix plan exist.

## 10. Production activation checklist

- [ ] Dedicated production platform D1 provisioned and backed up.
- [x] Dedicated non-production D1 provisioned for preview/testing; migrations `0001`–`0004` applied and roster tables verified empty.
- [x] Preview Worker deployed from reviewed feature branches; preview D1 and `BETTER_AUTH_SECRET` bindings verified, and the configured deployment workflow includes a `/healthz` smoke test.
- [ ] Auth secrets and URL origins configured per environment.
- [ ] Email delivery provider and templates verified for login/recovery/invitations.
- [ ] Owner bootstrap procedure tested without a hardcoded identity or secret.
- [ ] President and Vice President accounts verified and seeded from approved office-holder records.
- [ ] Constitution/advisor review of authority boundaries completed.
- [ ] Permission matrix, privilege-escalation and cross-scope tests pass.
- [ ] All protected route loaders/actions enforce permissions server-side.
- [ ] Audit events cover authentication, access, administrative changes, and sensitive exports.
- [ ] Data backup, restore, retention and incident response procedures rehearsed.

Until these checks are complete, keep the new platform in isolated development/preview mode and leave the existing production services untouched.
