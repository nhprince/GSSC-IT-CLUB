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

The user explicitly retired the Cloudflare Pages project `ahama-academi` and its D1 database `ahama-db-anti`; both were deleted and verified absent. The separate GitHub source repository `nhprince/ahama-academi-anti` was left untouched. A dedicated APAC preview database, `gssc-it-club-platform-preview` (UUID `43ba4769-0770-42de-8e56-21f4ce24cdbb`), was created. The three current platform migrations were applied successfully to it. The account is back at its 10-database limit (10 of 10 slots occupied); no spare D1 slot remains.

## 2. Authentication baseline

- Better Auth uses its native D1 adapter.
- Construct the auth instance inside the Worker request so the request-scoped D1 binding is not captured at module initialization.
- The public `/api/auth/*` resource route is not an invitation or public registration flow.
- Email/password self-registration is disabled with `disableSignUp: true`.
- The current configuration requires a 12-character minimum password and supports up to 128 characters.
- Authentication endpoints return 503 in environments without their required D1 binding and auth secrets.
- No real owner, executive, officer, or member identity is created by the foundation migrations or synthetic tests.
- The Phase 3 roster schema does not store personal contact details, guardian details, home address, date of birth, blood group, identity documents, or attendance history. Directory-safe profiles are stored separately and are unlisted by default.

Email verification, password-reset delivery, account invitation, rate limiting policy, session/device management UI, optional OAuth/passkeys, and operational recovery must be implemented and tested before production activation. Do not treat the current auth wiring as a production-ready onboarding system.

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
- The initial owner identity must be created only through a controlled, one-time bootstrap process after account verification and environment checks.
- Never hardcode a real email address, user ID, bootstrap password, or secret into source code or migrations.
- Owner transfer/recovery must be a documented break-glass operation, separately reviewed, performed by a trusted operator, and recorded in an independently preserved audit trail.
- No owner bootstrap or break-glass endpoint is included in the current Phase 2 branch.

## 5. Authorization policy

- Authentication identifies the user; server-side club RBAC determines what the user may do.
- Route loaders/actions must call server-side permission guards. Client-only checks are not security controls.
- Assignments may be global or scoped to a committee, project, event, or module.
- Assignments require a reason, identify the assigning actor, can have a start/end time, and can be revoked.
- Platform Owner authority bypasses ordinary permission checks.
- President and Vice President have executive club-operational permissions, but never inherit technical root ownership.
- Only the Platform Owner may grant/revoke technical platform-root permissions or change executive assignments through the normal role service.
- CMS publication and poll approval remain reserved for executive assignments; they cannot be handed to ordinary editors/drafters through individual permission grants.
- Unauthorized requests must fail closed.

## 6. Audit integrity

- Sensitive grants/revocations and domain actions should emit actor, action, target, time, reason, and relevant metadata.
- Audit rows are append-only; database triggers reject ordinary UPDATE and DELETE.
- Audit metadata must not contain passwords, session tokens, API keys, or unnecessary personal data.
- Retention, export, access, and backup of audit history require a separate policy; do not include audit history in automated cleanup.
- The initial schema and helper provide the append-only foundation. All relevant feature routes still need to call the audit service.

## 7. Test and migration rules

- Use synthetic identities and synthetic data in tests.
- Test public signup denial, owner immutability, executive privilege boundaries, expiry, revocation, scope isolation, and audit append-only behavior.
- Apply only ordered additive migrations to local/test/remote databases.
- Never run the legacy root `schema.sql` against platform or production D1; it contains destructive table drops.
- Before production migration, create and verify a recoverable backup/export and rehearse migration against a sanitized copy.
- Do not enable production auth, membership, or attendance until a dedicated production database, secrets, bootstrap procedure, and tested rollback/forward-fix plan exist.

## 8. Production activation checklist

- [ ] Dedicated production platform D1 provisioned and backed up.
- [x] Dedicated non-production D1 provisioned for preview/testing and initial migrations applied.
- [x] Preview Worker deployed from the Phase 2 feature branch; preview auth secret binding installed and `/healthz` smoke test passed.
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
