# GSSC IT Club Platform — Unified application

This directory contains the React Router v8 + TypeScript + Cloudflare Workers application.

The app remains isolated from the root static Pages website. The separate registration application and its production D1 database are not migrated or modified.

## Requirements

- Node.js 22.22.3 or newer
- npm 10 or newer

## Local development

```bash
cd platform
npm install
cp .dev.vars.example .dev.vars
```

Replace `BETTER_AUTH_SECRET` in `.dev.vars` with a fresh random secret of at least 32 characters. Keep the populated file private; it is ignored by Git.

Initialize the disposable local D1 emulator and start the app:

```bash
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

The local database uses an all-zero UUID placeholder and always runs with Wrangler's `--local` flag. It is separate from all remote D1 databases.

## Remote preview infrastructure

A dedicated preview database has now been provisioned:

| Resource | Value |
|---|---|
| Cloudflare database | `gssc-it-club-platform-preview` |
| Database UUID | `43ba4769-0770-42de-8e56-21f4ce24cdbb` |
| Primary region | APAC |
| Wrangler environment | `preview` |
| Worker name | `gssc-it-club-platform-preview` |
| Auth origin | `https://gssc-it-club-platform-preview.nurulhudaprince18.workers.dev` |

The D1 binding exists only in `env.preview.d1_databases`. The local emulator binding remains in the top-level Wrangler configuration. The preview database is not the club's production database.

The old Cloudflare Pages project `ahama-academi` and its database `ahama-db-anti` were deleted at the user's explicit request. The application repository `nhprince/ahama-academi-anti` was left untouched. The connected account has 10 of 10 D1 database slots occupied after creating the replacement preview database.

Migrations `0001`–`0006` are registered in the remote preview database (verified directly against Cloudflare D1 on December 1, 2026: 20 tables, zero users, zero members). Phase 3 migration `0004_canonical_member_roster.sql` and SEC-002 migration `0005_platform_owner_bootstrap.sql` have been applied from reviewed feature branches. The canonical roster, import-batch, status-history, and directory-profile tables exist and are empty. The owner-challenge table exists and is empty; there are zero users, sessions, owners, and challenges in preview. No legacy registrations or real member records have been imported. Migration `0006` (reviewed CSV import) is applied.

## Preview deployment

The manually dispatched **Platform Preview Deploy** workflow performs:

1. dependency installation, type generation, strict TypeScript checks and Worker tests;
2. production build for the named preview environment;
3. remote migration application to `gssc-it-club-platform-preview`;
4. deployment of `gssc-it-club-platform-preview` to its workers.dev URL;
5. installation of the `BETTER_AUTH_SECRET` Worker secret;
6. optional installation of `RESEND_API_KEY` and `EMAIL_FROM` when both GitHub repository secrets are configured;
7. retrying a `/healthz` smoke test.

Configure these GitHub repository secrets before running the workflow. Dispatch the workflow from the reviewed feature branch; the workflow explicitly rejects `main` to prevent an older main-branch build from replacing the shared preview:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token limited to the required Workers Scripts and D1 permissions for this account.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account identifier.
- `BETTER_AUTH_SECRET` — a unique random secret of at least 32 characters for the preview environment.
- `RESEND_API_KEY` — optional until verification/recovery email is enabled; a Resend API key restricted to the verified sender.
- `EMAIL_FROM` — optional until verification/recovery email is enabled; the exact verified sender identity, e.g. `GSSC IT Club <no-reply@example.edu>`.

Generate a high-entropy value locally (do not send it in chat) with Node.js:

```powershell
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

Save that value as the GitHub repository secret `BETTER_AUTH_SECRET`. The preview workflow validates its length and installs it using Wrangler after the Worker deployment. Do not reuse a production secret. No custom production domain is attached. The Phase 2 feature-branch preview deployment passed on December 1, 2026; its three D1 migrations, Worker deployment, auth-secret installation, and `/healthz` smoke test completed successfully.

## Identity and authorization

- Better Auth uses its native D1 adapter and is created inside each Worker request.
- Email/password sign-in is enabled; public self-registration is disabled on the public Worker route.
- Email verification and one-hour password-reset delivery are configured in the current security feature branch; delivery requires the Resend preview secrets above.
- Password reset revokes existing sessions; verification does not automatically sign the account in.
- Account activation for members will use the approved single-use invitation flow after admission.
- The separate operator bootstrap auth factory is only imported by the local CLI; it is not exposed through any Worker route.
- Club permissions live separately from Better Auth identity records.
- Platform Owner authority is a separate singleton root assignment, not a normal role.
- President and Vice President roles receive club-operational permissions. They cannot grant or replace Platform Owner authority.
- Roles and individual permissions can be scoped to a committee, project, event or module, and can expire or be revoked.
- Sensitive actions are recorded in append-only audit history.
- No real owner, officer or member account has been bootstrapped.

## Member data foundation

The merged Phase 3 model keeps `club_members` separate from applicant submissions and Better Auth identities. It includes append-only membership status history, actor/reason audit events, committed-import-batch provenance, and an opt-in directory profile containing only approved directory-safe fields. No private contact, guardian, address, date-of-birth, blood-group, identity-document, or attendance-history fields are included. Preview tables are empty; no actual member has been imported.

## Platform Owner bootstrap (preview only)

SEC-002 is merged in PR #9. Its operator CLI is not an HTTP route and refuses to run unless the exact preview account, D1 UUID, auth origin, and `APP_ENV=preview` match. It requires a verified email account with a Better Auth password credential, a short-lived one-time challenge, and an empty owner table before atomic owner+audit creation.

See [the Platform Owner bootstrap and recovery runbook](../docs/PLATFORM-OWNER-RECOVERY.md). Do not run the command against production. No real owner has been created. A tested break-glass owner transfer, production mail/recovery drills, and abuse controls remain production blockers.

## Reviewed CSV import

MEM-002 CSV dry-run/commit services are merged in PR #10 and migration `0006` is applied to preview. The dry-run holds uploaded bytes only in Worker memory and stores only a checksum, numeric column indexes, a generic source label, expiry, counts, and error-code summary. Commit requires the exact reviewed checksum, explicit confirmation and reason, fresh duplicate/reconciliation checks, and one bounded D1 batch for batch state, member rows, status history, and audit events. Any rejected row blocks the entire import. The service limit is 25 rows per batch and previews expire after 24 hours. The authenticated upload and review UI at `/admin/members/import` (`members.manage` required) is complete on its feature branch.

## Routes

- `/` — isolated platform landing page
- `/healthz` — machine-readable health endpoint
- `/api/auth/*` — Better Auth resource route
- `/admin/members` — verified-session, `members.manage`-guarded administrative roster list/search
- `/admin/members/new` — reviewed manual member creation, requiring `members.manage` and explicit confirmation of an already-made club decision
- `/admin/members/import` — reviewed CSV upload, column mapping, dry-run review and confirmed commit
- `/admin/members/:memberId` — audited administrative member detail, status history, reason-required status change, and reason-required profile editing (display name, department, session)

## Quality checks

```bash
npm run typecheck
npm test
npm run build
```

## Data safety rules

- No live student/member data in local fixtures or tests.
- Never reuse the legacy registration database during development.
- Schema changes must be additive migrations.
- Audit history is append-only and is never included in automated cleanup.
- A separate production platform database will be required before production cutover.
- Do not delete or repurpose another application's resources without explicit retirement approval.

## Attendance (Phase 4)

Migration `0007_attendance.sql` adds attendance sessions, frozen roster snapshots, a current-status row per session/member, and an append-only event history (enforced by triggers). It also adds the `attendance.read`, `attendance.reopen` and `attendance.export` permissions and maps them to the President, Vice President and Attendance In-Charge roles.

Routes (all require a verified account and the matching permission, checked on the server):

- `/admin/attendance` — open a session and list recent registers (`attendance.read`, `attendance.create`)
- `/admin/attendance/:sessionId` — the register: one-tap marking (`attendance.mark`), reconcile and finalize (`attendance.finalize`), post-close override (`attendance.override`), reopen (`attendance.reopen`), change history, print view
- `/admin/attendance/:sessionId/export` — CSV download (`attendance.export`, audited)

Behaviour worth knowing: marks are idempotent per request id; finalization refuses a stale preview and turns every unmarked member into absent with its own history event; overrides and reopens never rewrite history. Times are entered and shown in Bangladesh time and stored as UTC. After merging, apply the migration with `npm run db:migrate:preview` before deploying the preview Worker.

## Applications and admission (Phase 5)

Migration `0008_applications.sql` adds applications, an append-only application history, a permanent member-number counter and allocation record, and the application-to-member link. It also adds the Membership Officer role (read and review, never decide).

Routes (verified account plus the matching permission, checked on the server):

- `/admin/applications` — queue with status tabs, search and pagination (`applications.read`)
- `/admin/applications/:applicationId` — application detail, review actions (`applications.review`), and the final decision (`applications.approve`)

Behaviour worth knowing:

- Applicants are not members. Only **Approve & activate** creates a member, in one atomic and idempotent step: a retried or concurrent approval can never create a second member.
- Member numbers look like `GSSC-0001`. They come from one counter and every issued number is recorded permanently, so numbers can be skipped (for example, when a manually created member already holds the next one) but are never reused.
- Student ID or email matching an already-approved application blocks approval unless an approver overrides it with a written note. A shared phone number only warns.
- Date of birth, blood group, addresses, guardian details and phone are hidden from users who can read applications but not review or approve them.
- Receipt-email status is tracked separately and never implies an admission decision.
- Approving an application directly from "submitted" or "info requested" requires a note, because review was skipped or information is outstanding.

After merging, apply the migration with `npm run db:migrate:preview` before deploying the preview Worker. No public submission route exists yet; applications currently arrive through the legacy migration (next slice) or officer entry through the service layer.

## Application media and legacy import (ADM-002)

Migration `0009_application_media_legacy_import.sql` adds immutable, checksummed `application_media` rows (profile photo and ID document) and permanent `legacy_import_batches` records. Reviewers and approvers view photos at `/admin/applications/:applicationId/media/:kind`; each view verifies the stored size and checksum and is recorded in the audit log. Photos are private to reviewers and approvers.

The legacy registration migration and its rules are described in `docs/LEGACY-MIGRATION.md`. After merging, apply `0009` with `npm run db:migrate:preview` and deploy the preview Worker before the import runs.

## Sign-in and account recovery (AUTH-001)

Pages: `/sign-in`, `/sign-out` (POST), `/forgot-password`, and `/reset-password`. There is no self-registration; accounts are created by the operator tooling or, later, by invitation.

- An unauthenticated browser that opens a protected page is redirected to `/sign-in?next=<page>` and returned there after signing in. `next` accepts only same-site relative paths; anything else falls back to `/admin/members`.
- Wrong passwords and unknown addresses give the same message, and "forgot password" gives the same confirmation whether or not the address has an account, so addresses cannot be probed.
- An unverified account cannot sign in; a fresh verification link is emailed instead.
- Reset links are single-use and valid for one hour; a reset signs out the account's other sessions. A reset request that names another website as its destination is rejected.
- The forms post to Better Auth's own handler, so its origin check and built-in limits apply, and a cross-site form post is also refused by the page itself.
- Open: durable shared login rate limiting, and session or device management screens.

Owner bootstrap note: the committed `wrangler.jsonc` must **never** mark the preview database as `remote`. The test suite and the deploy workflow both run with `CLOUDFLARE_ENV=preview`, and a remote binding would send automated tests to the real preview data (or fail without a token). Instead, `npm run owner:bootstrap` derives a temporary remote configuration (`platform/.owner-bootstrap.wrangler.json`, git-ignored, deleted when the tool exits) so that wrangler really connects to the preview database rather than silently opening an empty local one. A test enforces that the committed config has no remote flag.
