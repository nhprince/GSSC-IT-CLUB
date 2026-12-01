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

Migrations `0001`–`0003` have been applied successfully to the remote preview database and are registered in Wrangler's `d1_migrations` table. The Phase 3 branch adds migration `0004_canonical_member_roster.sql`; it is local/test-only until CI passes, code review is complete, and the feature branch is explicitly deployed to preview. The schema contains Better Auth identity/session tables, club roles and permission definitions, scoped assignments, Platform Owner protection, and append-only audit history. It contains no real member or officer accounts.

## Preview deployment

The manually dispatched **Platform Preview Deploy** workflow performs:

1. dependency installation, type generation, strict TypeScript checks and Worker tests;
2. production build for the named preview environment;
3. remote migration application to `gssc-it-club-platform-preview`;
4. deployment of `gssc-it-club-platform-preview` to its workers.dev URL;
5. installation of the `BETTER_AUTH_SECRET` Worker secret;
6. retrying a `/healthz` smoke test.

Configure these GitHub repository secrets before running the workflow. Dispatch the workflow from the reviewed feature branch; the workflow explicitly rejects `main` to prevent an older main-branch build from replacing the shared preview:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token limited to the required Workers Scripts and D1 permissions for this account.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account identifier.
- `BETTER_AUTH_SECRET` — a unique random secret of at least 32 characters for the preview environment.

Generate a high-entropy value locally (do not send it in chat) with Node.js:

```powershell
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

Save that value as the GitHub repository secret `BETTER_AUTH_SECRET`. The preview workflow validates its length and installs it using Wrangler after the Worker deployment. Do not reuse a production secret. No custom production domain is attached. The Phase 2 feature-branch preview deployment passed on December 1, 2026; its three D1 migrations, Worker deployment, auth-secret installation, and `/healthz` smoke test completed successfully.

## Identity and authorization

- Better Auth uses its native D1 adapter and is created inside each Worker request.
- Email/password sign-in is enabled; public self-registration is disabled.
- Account activation will use the approved single-use invitation flow after admission.
- Club permissions live separately from Better Auth identity records.
- Platform Owner authority is a separate singleton root assignment, not a normal role.
- President and Vice President roles receive club-operational permissions. They cannot grant or replace Platform Owner authority.
- Roles and individual permissions can be scoped to a committee, project, event or module, and can expire or be revoked.
- Sensitive actions are recorded in append-only audit history.
- No real owner, officer or member account has been bootstrapped.

## Member data foundation

The Phase 3 feature branch introduces the canonical `club_members` model separately from applicant submissions and Better Auth identities. It includes append-only membership status history, actor/reason audit events, committed-import-batch provenance, and an opt-in directory profile containing only approved directory-safe fields. No private contact, guardian, address, date-of-birth, blood-group, identity-document, or attendance-history fields are included. The new migration is not yet applied to remote preview or production.

## Routes

- `/` — isolated platform landing page
- `/healthz` — machine-readable health endpoint
- `/api/auth/*` — Better Auth resource route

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
