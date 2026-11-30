# GSSC IT Club Platform — Foundation workspace

This directory contains the new React Router v8 + TypeScript + Cloudflare Workers application.

It is intentionally isolated from the root static website during Phase 1. The existing root Pages project, its files, and the separate registration application remain the production services until a reviewed migration and cutover.

## Requirements

- Node.js 22.22.3 or newer
- npm 10 or newer

## Local setup

```bash
cd platform
npm install
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

The local D1 database is disposable development data. Its all-zero UUID is a local-development placeholder, not a real Cloudflare database. The local scripts always use Wrangler's `--local` mode. Never use this binding for remote access.

## Quality checks

```bash
npm run typecheck
npm test
npm run build
```

## Routes

- `/` — isolated foundation landing page
- `/healthz` — machine-readable health endpoint

## Preview Worker

The Cloudflare account currently has its D1 database quota fully used (10 of 10 databases). A request to create a dedicated preview database was rejected by Cloudflare. No existing database was changed, deleted, or reused; in particular, the legacy club registration database remains untouched.

The preview Worker is therefore configured **without a D1 binding**. Its current landing page and health endpoint do not need a database. Named Wrangler environments do not inherit bindings, so the `preview` environment intentionally omits the local D1 binding. Do not add the legacy database here.

To deploy the database-free preview Worker manually from a machine authenticated to the intended Cloudflare account:

1. Copy `preview.env.example` to `.env.preview`.
2. From `platform/`, run:

   ```bash
   npm run deploy:preview
   ```

The preview Worker is named `gssc-it-club-platform-preview` and uses its workers.dev URL. It does not attach the club's production domain. If running from CI, configure repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, then run the manual **Platform Preview Deploy** workflow. The token should have only the permissions needed to deploy Workers.

Before any database-backed feature is deployed remotely, provision a dedicated non-production D1 database (or obtain additional D1 quota) and explicitly add its binding to the preview environment. Do not use another project's database to work around the quota.

## Data rules

- No live student/member data belongs in local fixtures or tests.
- Never reuse the legacy registration database during development.
- Schema changes must be additive migrations.
- The metadata table is only a foundation placeholder; business tables will arrive with their owning feature modules.
- Do not run the legacy root `schema.sql` or any destructive database reset against a real database.
