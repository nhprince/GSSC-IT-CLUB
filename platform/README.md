# GSSC IT Club Platform — Foundation workspace

This directory contains the React Router v8 + TypeScript + Cloudflare Workers application.

It is intentionally isolated from the root static website. The existing root Pages project and the separate registration application remain the production services until a reviewed migration and cutover.

## Requirements

- Node.js 22.22.3 or newer
- npm 10 or newer

## Local setup

```bash
cd platform
npm install
cp .dev.vars.example .dev.vars
```

Replace `BETTER_AUTH_SECRET` in `.dev.vars` with a fresh random secret (at least 32 characters). Keep the populated file private; it is ignored by Git.

Then initialize the disposable local D1 emulator and start the app:

```bash
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

The local D1 database is development-only. Its all-zero UUID is a placeholder, not a real Cloudflare database. The scripts always use Wrangler's `--local` mode.

## Identity and authorization foundation

- Better Auth uses its native D1 adapter and is created inside each Worker request.
- Email/password sign-in is enabled; public self-registration is disabled.
- Member account activation will use the club's separately approved, single-use invitation workflow. That workflow is not implemented yet.
- Club permissions live separately from Better Auth identity records.
- Platform Owner authority is a separate root assignment and is not a normal role.
- President and Vice President roles receive club-operational permissions. They cannot grant or replace Platform Owner authority.
- Roles and individual permissions can be scoped to a committee, project, event or module, and can expire or be revoked.
- Sensitive actions are recorded in append-only audit history.
- No actual owner, officer or member account is bootstrapped by this PR.

See `migrations/0002_better_auth_core.sql` and `migrations/0003_club_authorization_audit.sql` for the local schema. Do not run the legacy root `schema.sql` or point development at a production database.

## Routes

- `/` — isolated foundation landing page
- `/healthz` — machine-readable health endpoint
- `/api/auth/*` — Better Auth API; returns 503 where database bindings or auth secrets are not configured

## Quality checks

```bash
npm run typecheck
npm test
npm run build
```

## Preview Worker and D1 capacity

The connected Cloudflare Free account currently has its maximum 10 D1 databases. No unused database slot was available. The database previously suggested for deletion, `ahama-db-anti`, belongs to the production `ahama-academi` Pages application and contains real application rows, so it was deliberately preserved.

The preview Worker remains isolated and has **no D1 binding**. Its landing page and health endpoint work, but authentication and other database-backed features return unavailable until a dedicated non-production D1 database is provisioned. Never bind the preview Worker to `gssc_it_club_db` or another application's database.

The preview Worker is named `gssc-it-club-platform-preview` and uses its workers.dev URL. It does not attach the club's production domain. A manual **Platform Preview Deploy** workflow is available after the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured.

## Data rules

- No live student/member data belongs in local fixtures or tests.
- Never reuse the legacy registration database during development.
- Schema changes must be additive migrations.
- Audit history is append-only; cleanup must not purge it.
- Do not delete or repurpose another project's data to free a D1 slot.
