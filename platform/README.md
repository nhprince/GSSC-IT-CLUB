# GSSC IT Club Platform — Foundation workspace

This directory contains the new React Router + Cloudflare Workers application.

It is intentionally isolated from the root static website during Phase 1. The existing root Pages project, its files, and the separate registration application remain the production services until a reviewed migration and cutover.

## Requirements

- Node.js 22.12 or newer
- npm 10 or newer
- Wrangler 4 (installed from this package)

## Local setup

```bash
cd platform
npm install
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

The local D1 database is disposable development data. The configured database ID is a local-development placeholder, not a real Cloudflare database. Do not replace it with a production database ID.

## Quality checks

```bash
npm run typecheck
npm test
npm run build
```

## Routes

- `/` — isolated foundation landing page
- `/healthz` — machine-readable health endpoint

## Deployment status

No production or preview deployment is configured by this scaffold. Before a remote preview is enabled, provision and verify a dedicated non-production D1 database, confirm the Cloudflare account and required permissions, configure preview secrets, and add a preview-only deployment workflow. Do not bind this Worker to the existing production domain or production database.

## Data rules

- No live student/member data belongs in local fixtures or tests.
- Never reuse the legacy registration database during development.
- Schema changes must be additive migrations.
- The metadata table is only a foundation placeholder; business tables will arrive with their owning feature modules.
- Do not run the legacy root `schema.sql` or any destructive database reset against a real database.
