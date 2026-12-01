# GSSC IT Club Platform — Technical Architecture

**Status:** Proposed architecture baseline  
**Canonical repository:** nhprince/GSSC-IT-CLUB  
**Production host:** gssc-it-club.stuckstudio.com  
**Principle:** One full-stack application, one D1 source of truth, explicit authorization, reversible changes.

---

## 1. Architecture decisions

| Concern | Recommendation | Rationale |
|---|---|---|
| Repository | GSSC-IT-CLUB is canonical | It owns the intended public domain and landing experience |
| Runtime/hosting | Cloudflare Workers + Static Assets | Recommended by Cloudflare for new full-stack projects; one deployment serves assets and backend |
| Framework | React Router v8 SSR + Cloudflare Vite plugin | Official first-class Cloudflare integration |
| Language | TypeScript strict mode | Shared contracts across routes, actions, and data |
| Database | Dedicated D1 for the unified platform, managed only through additive migrations | Keep the legacy registration DB isolated until a verified, backed-up migration and cutover; preview and production data must remain separate |
| Query layer | Drizzle ORM plus explicit D1 SQL for critical operations | Typed schema for normal work; prepared statements/batches where atomic behavior matters |
| Authentication | Better Auth, pinned to a tested stable version | Individual accounts, email/password, optional Google/passkeys; native D1 support |
| Authorization | Club-owned RBAC and scoped assignments | Identity is not the same as constitutional authority |
| Visual CMS | Puck with an allowlisted component registry | Drag/drop editor, own JSON data, brand-safe blocks |
| Validation | Zod or equivalent runtime schemas | Validate every untrusted input at the server boundary |
| UI | Tailwind CSS + accessible shadcn/ui primitives + club tokens | Consistent and maintainable design system |
| Email | Existing Resend integration | Reuse configured sender; separate delivery status from decisions |
| Tests | Vitest + Workers integration tests + Playwright | Unit, permissions, migration, and browser workflows |
| CI/CD | GitHub Actions + Wrangler | User's requested authoritative deployment pipeline |

Cloudflare recommends Workers over Pages for new static/full-stack projects. Existing Pages deployments can remain active during migration. Workers Static Assets serves client assets alongside Worker code. Cloudflare's Vite plugin has first-class support for React Router v8 SSR. Puck is an open-source React editor where the application owns the page data. Better Auth has native D1 support, Google OAuth, and passkey support. See linked source material in the project PRD and implementation references.

### Why not keep the legacy stack unchanged?

The two current sites work as separate products, but the expanded platform needs shared route contracts, account-aware authorization, content models, server validation, and testable business logic. A unified React/TypeScript app is a stronger foundation than progressively adding cross-site JavaScript.

### Why not allow arbitrary CMS JavaScript?

Evaluating arbitrary JavaScript stored in D1 creates a high-impact stored-code execution path. The visual editor composes trusted registered components. Advanced overrides are constrained, validated, previewed, and restricted to trusted technical administrators. The AI prompt generator gives admins flexibility without turning a CMS field into production code execution.

---

## 2. High-level topology

~~~mermaid
flowchart TD
    Browser[Browser / PWA]
    GitHub[GitHub repository]
    CI[GitHub Actions CI]
    Worker[Cloudflare Worker + Static Assets]
    Router[React Router routes / loaders / actions]
    Auth[Better Auth]
    RBAC[Club RBAC + permission policy]
    D1[(Cloudflare D1)]
    Resend[Resend email API]
    CMS[Puck visual editor]
    Audit[Append-only audit events]

    Browser --> Worker
    GitHub --> CI
    CI -->|only after green checks| Worker
    Worker --> Router
    Router --> Auth
    Router --> RBAC
    Router --> D1
    RBAC --> D1
    Router --> CMS
    Router --> Audit
    Router --> Resend
~~~

One Worker handles the public site, registration, member portal, and admin interface. Browsers never query D1 directly. Public/private boundaries live in server loaders/actions and service-layer functions, not just in navigation visibility.

---

## 3. Repository structure

Proposed target layout; exact route filenames may evolve:

~~~text
GSSC-IT-CLUB/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml
│   │   ├── deploy-preview.yml
│   │   ├── deploy-production.yml
│   │   └── scheduled-maintenance.yml
│   ├── dependabot.yml
│   └── PULL_REQUEST_TEMPLATE.md
├── app/
│   ├── components/
│   │   ├── ui/
│   │   ├── layout/
│   │   └── brand/
│   ├── features/
│   │   ├── applications/
│   │   ├── members/
│   │   ├── attendance/
│   │   ├── officers/
│   │   ├── notices/
│   │   ├── cms/
│   │   ├── documents/
│   │   └── reports/
│   ├── lib/
│   │   ├── auth/
│   │   ├── authorization/
│   │   ├── db/
│   │   ├── email/
│   │   ├── validation/
│   │   └── audit/
│   ├── routes/
│   ├── styles/
│   │   ├── tokens.css
│   │   └── globals.css
│   ├── root.tsx
│   └── routes.ts
├── migrations/
├── public/
│   ├── favicon/
│   └── static-brand-assets/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── ROADMAP.md
│   ├── SECURITY.md
│   ├── PLATFORM-OWNER-RECOVERY.md
│   └── OPERATIONS.md
├── workers/
│   └── app.ts
├── drizzle.config.ts
├── react-router.config.ts
├── vite.config.ts
├── wrangler.jsonc
├── package.json
├── package-lock.json
├── tsconfig.json
└── .dev.vars.example
~~~

Feature modules own schemas, permissions, services, and tests. Route handlers should stay thin: authenticate, validate, authorize, invoke domain logic, and return a typed result.

---

## 4. Domain boundaries

### Public content
Public pages, navigation, activities, public notices, FAQs, footer/contact details, SEO metadata, and public assets.

### Identity
User identities, verified email addresses, login methods, sessions, invitations, recovery, account disablement, and passkeys.

### Authorization
Role definitions, named permissions, role-permission mappings, user assignments, scopes, terms, delegation, and policy evaluation.

### Membership
Applications, admission decisions, canonical member records, membership status, member numbers, documents, invitations, and Digital ID. Reviewed CSV imports are checksum-bound, memory-parsed, bounded to 25 rows, and commit as a single batch containing member rows, initial status history, and audit events. The import database record stores only numeric selected-column indexes and aggregate reconciliation metadata; raw CSV data, header text, and source filenames are not persisted. Administrative roster list/detail routes require a verified Better Auth session and server-side `members.manage` permission, return only canonical member/provenance fields, use private no-store responses, and audit roster reads. Manual member entry requires an explicit acknowledgement of a previously approved/recognized club decision; the status-change route requires a reason and writes status history and audit metadata atomically.

### Attendance
Sessions, roster snapshots, marks, finalization, corrections, reports, and exports.

### Publishing
Pages, reusable blocks, page revisions, page status, notices, audience rules, and notifications.

### Office records
Officer terms, committees, meetings, minutes, resolutions, documents, projects, inventory, and future finance records.

### Audit
Append-only actor/action/target/reason events for sensitive operations.

All domains may share D1 initially, but they should not reach into another domain's private implementation without a deliberate service/API contract.

---

## 5. Identity and permission architecture

### 5.1 Authentication

Use Better Auth for:
- Email/password credentials.
- Email verification and password reset.
- Google OAuth as an optional sign-in method.
- Optional passkeys through the passkey plugin.
- Session creation, cookie handling, and revocation.

Do not use the existing shared ADMIN_PASSWORD for the future account system. It may remain temporarily while the new system is built, then be retired after officer accounts are provisioned and tested.

### 5.2 User onboarding

- The initial Platform Owner identity is provisioned by a local operator-only CLI, never through a public HTTP route or automatic deployment.
- The bootstrap requires a verified email, a credential password, an environment-pinned short-lived challenge, and an empty singleton owner table. Owner row, challenge consumption, and audit event are committed together.
- The current implementation is preview-only. It is not a production onboarding path.
- Owner transfer and recovery are separate break-glass operations; normal executive delegation cannot alter technical ownership. A tested transfer procedure remains a production blocker.

- No open officer/admin registration.
- Officers are invited by an authorized account administrator.
- A role is granted only through a separate authorized assignment.
- Applicants do not have active-member access.
- Final members receive a single-use invitation after admission.
- Google sign-in may link to an existing account only after verified ownership checks.
- Passkeys are an optional additional login method after onboarding.

### 5.3 Authority hierarchy

The system distinguishes permanent technical ownership from elected club leadership.

**Platform Owner / Founder-Developer**
- Bootstrap the initial verified developer-owner account as a permanent system-level Platform Owner.
- This assignment is independent of officer terms and remains when the person is no longer President or Vice President.
- The Platform Owner has all permissions across all modules, including confidential data, role/permission administration, account recovery, CMS publication, deployment settings, and audit access.
- The Platform Owner can grant or revoke any permission to any user, including a granular permission, role bundle, scope, or time-limited assignment.
- Ordinary admin screens and API operations must not allow another user to remove, demote, disable, or replace the Platform Owner assignment. Any ownership transfer/recovery uses a documented break-glass procedure and audit trail.

**President and Vice President**
- Seed both executive assignments with full club-administration authority by default.
- Both have final authority over club operations and membership decisions.
- Both can assign and revoke delegated club permissions for other users; all changes are audited.
- Both can directly publish or schedule public CMS changes.
- The Platform Owner remains the technical root owner; this does not erase the constitutional authority of the President and Vice President over club operations.

### 5.4 Authorization and flexible RBAC

Authentication establishes identity. Club RBAC establishes what the identity may do.

Conceptual tables:
- platform_owners (system-managed bootstrap owner; one initial root assignment)
- role_definitions
- permission_definitions
- role_permissions
- user_role_assignments
- delegations
- authorization_scopes (or scoped assignment columns)

Assignments include valid_from, nullable valid_until, assigned_by, scope, and status. A committee role can be limited to a term, department, project, event, or module. A temporary acting role expires at the authorization layer. Permissions are not permanently hard-coded to a title; authorized administrators may grant individual permissions or bundles and revoke them at any time.

Only the Platform Owner, President, and Vice President may grant/revoke broad club permissions. The Platform Owner can grant any permission. President/VP may delegate club operational permissions, but cannot modify or remove the immutable Platform Owner root assignment.

Every protected route/action calls a central policy function, conceptually:
- requirePermission(actor, "attendance.mark", context)
- requirePermission(actor, "applications.approve", context)
- requirePermission(actor, "cms.edit", context)
- requirePermission(actor, "cms.publish", context)

The UI can hide unavailable actions for usability, but server enforcement is authoritative.

### 5.5 Policy examples

- An Attendance In-Charge can mark sessions within their assignment/scope.
- An officer with attendance.override can amend any permitted session with a reason.
- President and Vice President can approve or reject applications; a specific applications.approve delegation can grant the same decision permission to another officer.
- A CMS Editor can design and save drafts but cannot publish or schedule public changes.
- Only Platform Owner, President, or Vice President may publish/schedule public CMS content.
- A member reads their own private profile and attendance; the members-only directory exposes only approved member-visible fields.
- A Platform Owner can configure any module but cannot substitute for recording governance decisions; root actions are fully audited.

---

## 6. D1 data model

The following is conceptual. Exact SQL types/indexes are finalized during implementation.

### 6.1 Better Auth tables

Let Better Auth manage the user, session, account, verification, and plugin schema it requires. Do not repurpose those tables as club membership records.

### 6.2 Core club tables

| Table | Purpose |
|---|---|
| applications | Original student application and review lifecycle |
| application_events | Application review and decision history |
| club_members | Canonical admitted-member record only; separate from the legacy registration table |
| membership_events | Admission, activation, suspension, resignation, alumni transitions |
| member_accounts | Link member record to Better Auth user |
| member_media | Binary media and document metadata, one asset per row |
| platform_owners | System-managed permanent developer-owner assignment |
| role_definitions | Configurable roles |
| permission_definitions | Named permissions |
| role_permissions | Role-to-permission mapping |
| user_role_assignments | Time-bounded user authority |
| delegations | Temporary delegated authority and expiry |
| attendance_sessions | Session metadata and lifecycle |
| attendance_roster | Stable session roster snapshot |
| attendance_records | Current effective mark per session/member |
| attendance_events | Mark, correction, finalization history |
| officer_terms | Committee/office history |
| committees | Club committees and departments |
| officer_assignments | Person-to-office assignment |
| member_directory_preferences | Member-visible profile fields and contact opt-ins |
| projects | Club projects and team workspaces |
| project_memberships | Member participation in project workspaces |
| tasks | Shared work items and status |
| task_assignments | Assigned member, due date, and completion state |
| event_signups | Member event/workshop participation and volunteering |
| member_requests | Member-originated resource, activity, or administrative requests |
| cms_pages | Page identity, slug, status, metadata |
| cms_page_revisions | Versioned Puck JSON and author |
| notices | Public/member/internal notice records |
| notifications | In-app delivery state per recipient |
| documents | Official document metadata and classification |
| document_versions | Versioned document content references |
| audit_events | Append-only security/business event log |
| system_settings | Validated non-secret app settings |

### 6.3 Integrity rules

- Unique normalized student/member identity where policy permits.
- Unique member number; numbers are never recycled.
- Unique public Digital ID verification token.
- Unique session_id + member_id on attendance records.
- Unique session_id + member_id on roster rows.
- Attendance record must reference an eligible roster row or an authorized exception.
- CMS slug uniqueness.
- One current published revision per page.
- Explicit foreign-key and delete behavior; avoid casual cascade deletion.
- Index common filters: application state, member state, session date/status, attendance session/member, notice publish time/audience, audit target/time.

### 6.4 Application/member separation

Current legacy members rows are applicant submissions. They must be migrated to applications (or an equivalent clearly named table). The new club_members table represents admitted members only. Keep the legacy table untouched until the migration has been rehearsed and backed up.

Map the legacy confirmation_status and confirmed_at to receipt_email_status and receipt_email_sent_at. Never map them to application_status=approved or membership_status=active.

One approved application creates one canonical member and one application-to-member relationship. The operation must be idempotent.

### 6.5 Attendance integrity

- Session status: draft, open, closed, cancelled.
- Mark status: unmarked, present, late, absent, excused.
- Roster snapshot stores member identity/department/session details needed to reproduce the historical register.
- Present marks store server timestamp and actor ID.
- Corrections append an attendance_events row with before/after values and reason.
- Closing is a deliberate state transition. On finalization, every roster entry still unmarked becomes absent; the finalization event records the count and actor.
- Any authorized override can change a result for an operational reason, including after closure; it requires a reason and appends a before/after event.
- Reopening is separately permissioned and audited.
- Use request idempotency keys/unique constraints to handle browser retries.

---

## 7. D1 media strategy

The user prefers D1 instead of R2 due account/payment-verification constraints. Support constrained D1 media storage, but do not treat it as an unlimited media archive.

Current D1 Free limits include:
- 500 MB maximum per database.
- 5 GB total account storage.
- 2,000,000-byte maximum string/BLOB/table row size.
- 7-day Time Travel.
- Free-tier daily quota enforcement can prevent queries/writes after limits are reached.

Operational rules:
1. Move binary values out of application/member tables into separate member_media rows.
2. Keep one asset per row and enforce conservative file caps below the 2 MB row ceiling.
3. Validate actual file signatures, not only browser MIME labels.
4. Store checksum, byte length, media type, owner, classification, uploader, creation time, and optional expiry.
5. Never cache private documents publicly.
6. Delete ID-document scans after verification/retention expiry if policy permits.
7. Public decorative assets belong in repository static assets when suitable.
8. Track database/media use and warn before storage exhaustion.
9. Maintain encrypted backup/restore procedures for important records and media.

D1 is suitable for small, tightly limited images, not a high-volume photo/video archive. If the club grows beyond those limits, reconsider storage with a sustainable billing path rather than silently exhausting the database.

---

## 8. Attendance service architecture

Attendance supports meetings, classes, training, workshops, seminars, orientations, competitions, project sessions, event duty, official representation, and configurable custom activity types. A session may target the complete active-member roster or a permitted committee, project team, training batch, or event-specific participant list. The selected roster is snapshotted.

### Create/open session
Validate metadata and category; authorize creator; load only eligible active members for the selected audience; create stable roster rows; only expose an open session after the writes succeed.

### Mark present
Validate that session is open; verify the in-charge's scope; confirm member is in the snapshot; insert/update the effective record; append an event; return server timestamp and counts.

### Correct mark
Require attendance.override and a reason; validate transition; update effective mark and append an event with previous status. Platform Owner, President, and Vice President receive override authority by default. Other officers receive it through an explicit permission grant.

### Close/finalize session
Show the count of unmarked entries as a preview. After the authorized in-charge confirms finalization, the server rechecks permissions and current rows, converts every still-unmarked entry to absent, closes the session, and records the finalization count, actor, and timestamp. This avoids stale previews overwriting concurrent updates. It is an explicit finalization operation, not a per-student review requirement.

### Reopen
Require the relevant permission and a reason. Preserve the original close event and append a reopen event. Subsequent changes remain auditable.

### Override after finalization
An authorized officer may correct any effective status for any operational reason, including after closure. Require a reason, save the before/after values, append an event, and keep the original finalization history intact.

The effective records answer "what is the current/final status?" Event history answers "how did it get there?" Do not try to reconstruct a reliable register from browser logs.

---

## 9. CMS architecture

Puck stores structured page data; it is not an executable application-code repository.

- Controlled registry: Hero, Section, RichText, Image, Gallery, FeatureGrid, NoticeBanner, FAQ, CTA, Statistics, EventList, Contact, Footer, and other approved blocks.
- Typed fields and safe defaults per block.
- Design tokens integrated into shared components.
- Validated JSON revisions with schema version, author, timestamp, and notes.
- Published revisions rendered server-side for public routes.
- Draft/review/publish/schedule/rollback lifecycle.
- Signed, expiring preview access for drafts.
- CMS permissions separated from confidential member permissions.
- Editors and delegated CMS users may create/edit drafts and prepare content but cannot publish or schedule.
- Only the Platform Owner, President, and Vice President may publish/schedule public CMS changes directly.
- Publication actions record the approving executive/owner and the exact revision released.

### Developer override

CodeMirror/Monaco may support constrained override types (e.g. custom CSS tokens or registered component configuration). Do not run D1 strings using eval, Function, dynamic imports, or unrestricted script/HTML injection.

The AI Prompt Generator exports the relevant page schema, component API, design tokens, breakpoints, file boundaries, tests, accessibility requirements, and expected outcome. Generated code returns through GitHub PR/CI—not direct execution from a CMS textbox.

---

## 10. Member directory and work hub

The directory is visible only to authenticated active members and authorized officers. It exposes an explicit allowlist such as display name, member number, department/session, skills/interests, team/committee participation, and optional member photo. Contact fields require separate member privacy settings. Sensitive application fields, identity documents, guardian contacts, date of birth, blood group, private contact data, and attendance history are excluded.

Member workspaces use permission-scoped project/team membership. Tasks, task assignments, event signups, member requests, and project updates are separate records with actor/timestamp history. Members can see only the workspaces and records they are assigned or authorized to access.

## 11. Route and data security

- Server loaders/actions enforce authentication and permissions.
- Public loaders query explicit public fields; never use SELECT * for public output.
- Member portal uses the authenticated member link, not a client-supplied member ID.
- Admin lists paginate and select only fields needed by the view.
- Private media retrieval is a separate permission-checked operation.
- CSV exports enforce the same permission and filters as their reports.
- Neutralize CSV formula injection.
- Protect cookie-authenticated mutations against CSRF/origin abuse.
- Rate-limit login, registration, invitation, password reset, and outbound email.
- Use strict security headers/CSP and safe media policies.
- Audit sensitive access/exports where proportionate.
- Secrets never live in D1 content, Git, or logs.

---

## 12. Automation and events

Do not make fragile background jobs the foundation of correctness.

First release:
- Synchronous, idempotent membership and attendance writes.
- In-app state reflects committed database result.
- Resend email is a separate operation with delivery status and retry.

Later:
- Cloudflare Queues (or another supported durable queue) for notification fan-out/retry if needed.
- Cron Triggers for scheduled publishing, invitation expiry, reminders, and cleanup.
- Durable Objects only if realtime/coordination genuinely requires them.

Every automation has:
- Defined trigger and owner.
- Idempotency/deduplication.
- Retry limit and failure state.
- Human-visible status.
- Manual retry/override with audit.
- No hidden irreversible decisions.

---

## 13. CI/CD and deployment model

GitHub Actions is authoritative. Do not enable a second independent Cloudflare Git auto-deploy pipeline for the same Worker.

### Pull-request workflow

1. Checkout the PR branch.
2. Install from the committed lockfile.
3. Run formatting, lint, strict typecheck, unit tests, integration tests, and migration validation.
4. Build Worker and assets.
5. Run browser/e2e checks on local isolated D1 or disposable test database.
6. Run dependency/security checks.
7. Create preview deployment only with isolated preview config and synthetic data.
8. Never run production migration or access production D1 from PR code.

### Production workflow

Triggered after a commit reaches main, ideally through a required reviewed PR.

1. Repeat required quality gates on the exact production SHA.
2. Apply configured production environment approval if used.
3. Verify required secrets/vars and expected project/database binding.
4. Apply only pending additive D1 migrations.
5. Deploy Worker via Wrangler.
6. Smoke test deployment URL and custom domain.
7. Verify public landing, registration, auth health, and non-sensitive health endpoint.
8. Write deployment summary with SHA, URL, migration version, and results.
9. Stop and alert on failure.

### Khata CI/CD practices to reuse

- Separate CI validation from deployment.
- Cancel superseded PR CI, but don't cancel an active production deployment.
- Concurrency groups prevent racing production deployments.
- Pin third-party actions to reviewed versions/SHA where feasible.
- Least-privilege GitHub token permissions.
- Cloudflare credentials in GitHub environment secrets.
- Runtime secrets in Cloudflare Worker secret storage.
- Deployment summaries and HTTP smoke tests.
- Explicit preview and production environments.

### Secrets/configuration

Likely GitHub Actions secrets:
- CLOUDFLARE_API_TOKEN with minimum Worker deploy and D1 migration permissions.
- CLOUDFLARE_ACCOUNT_ID.
- Production environment protection/approval if configured.

Runtime Worker secrets:
- BETTER_AUTH_SECRET.
- RESEND_API_KEY.
- GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET once Google login is configured.
- Future signing/encryption secrets as justified.

Non-secret variables:
- APP_BASE_URL.
- Feature flags.
- Approved email sender.
- Environment name.

Never put production runtime secrets in .dev.vars.example, PR logs, repository variables, or committed config.

### Migration safety

- Migration files are append-only after application.
- Never edit an applied migration to rewrite history.
- Test against a fresh local database and a copy of previous schema/data.
- Use expand → backfill → verify → contract for complex changes.
- For applicant/member split, create/verify new structures before changing reads/writes.
- Worker rollback does not roll back D1.
- Do not use destructive schema.sql initialization in production.

---

## 14. Existing data migration and cutover

### Source data

The existing D1 binding in the registration repository is named DB, database name gssc_it_club_db, and the repository config contains a database ID. Confirm the actual database, live row counts, size, and current bindings in Cloudflare before mutation. Those live resources were not inspected through the GitHub connection.

### Safe sequence

1. Freeze feature changes in both legacy repos during cutover preparation.
2. Back up/export D1 securely; verify counts and image retrieval.
3. Create isolated test DB with representative/sanitized records.
4. Apply additive schema migration.
5. Copy legacy registration rows into applications, preserving legacy IDs/timestamps as migration refs.
6. Map legacy confirmation fields only to receipt-email state.
7. Move each base64 image into its own media row; verify checksum, MIME type, bytes, retrieval.
8. Reconcile migrated application/media counts.
9. Add canonical member structures; do not infer admission from any applicant.
10. Switch unified registration/admin flows to new schema.
11. Keep legacy Pages deployment alive until operational verification passes.
12. Cut main custom domain to the new Worker.
13. Redirect old registration hostname to /register after old email/photo/bookmark links are checked.
14. Keep old repo/deployment recoverable for an agreed observation period.
15. Archive old registration repo only after sign-off.

### Rollback rules

- Worker code rollback is not data rollback.
- Preserve old tables/columns until verification completes.
- If the new Worker fails before writes, route traffic back to old Pages.
- If new writes have occurred, prefer tested forward fix or restore plan; don't blindly restore an old snapshot and lose new applications/attendance.
- Document who may authorize cutover and recovery.

---

## 15. Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development | Wrangler local D1 + synthetic fixtures |
| PR preview | UI/route validation | Isolated preview DB + synthetic data |
| Staging | End-to-end migration rehearsal | Sanitized copy, no student PII |
| Production | Official operations | Existing D1 after controlled migration |

Never point preview Worker at production D1. Preview secrets/email integrations must be separate; preview email is disabled or routed only to a test sink.

---

## 16. Custom-domain cutover

1. Deploy Worker to a temporary workers.dev URL.
2. Test public/protected routes.
3. Verify migrations and auth with isolated DB.
4. Verify production D1 binding/runtime secrets without moving public traffic.
5. Confirm migration and rollback plan.
6. Apply additive production migration and smoke-test.
7. Move gssc-it-club.stuckstudio.com to the new Worker custom domain.
8. Preserve old registration hostname as redirect to /register.
9. Check SSL, canonical URLs, redirects, email links, caching, PWA paths.
10. Monitor registration and attendance errors after cutover.

The custom-domain configuration must be confirmed in Cloudflare dashboard; GitHub alone cannot verify DNS/domain ownership or deployed bindings.

---

## 17. Observability and incident readiness

- Structured logs with request ID, route, actor ID when available, and outcome.
- Never log passwords, cookies, secrets, ID-document payloads, or unnecessary personal details.
- Health endpoint exposes service health and deployed version, not secrets.
- Deployment summary records commit, migration state, smoke tests, and URL.
- Admin dashboard can show deployment/health status.
- Document failure handling for D1 quota exhaustion, email failure, auth outage, and deployment failure.
- Keep printable/CSV attendance fallback for meetings if network/platform is unavailable.

---

## 18. Key risks

| Risk | Mitigation |
|---|---|
| Applicant data misclassified as members | Separate applications and members; no auto-approval inference |
| Destructive migration | Backup, additive migrations, sanitized rehearsal, no production reset |
| D1 full from images | Separate media rows, caps, retention, monitoring |
| Shared password compromise | Individual accounts, RBAC, invitation, revocation |
| Invisible manual override | Required reason, actor, before/after audit event |
| Session closes before saves finish | Disable close during pending writes; server reconciliation |
| CMS leaks private data | Allowlisted components, public data projection, approval flow |
| CMS code injection | No runtime eval/script execution; constrained overrides |
| PR affects production data | Isolated preview DB and no production secrets in PR jobs |
| Code rollback conflicts with schema | Expand/contract migration and forward-fix policy |

## 19. Architecture acceptance checklist

- [ ] One Worker serves public site, registration, portal, and admin.
- [ ] No public route retrieves private applicant/member fields.
- [ ] Auth identity and club authority are separate.
- [ ] All protected mutations check server-side permissions.
- [ ] Every high-impact override creates an audit event.
- [ ] Application receipt and admission approval are separate.
- [ ] D1 migrations preserve legacy records and media.
- [ ] Attendance writes are idempotent and unique.
- [ ] CMS renders validated published revisions only.
- [ ] CI blocks deployment when any required gate fails.
- [ ] Production deployment applies migrations in controlled order.
- [ ] Smoke tests verify deployed application.
- [ ] Custom-domain cutover and recovery are documented.


---

## 20. Polls and voting architecture

Suggested tables: `polls`, `poll_revisions`, `poll_options`, `poll_audience_snapshots` (or reproducible audience rules), `poll_approvals`, `poll_ballots`, `poll_participation_receipts`, and `poll_events`.

- Drafts are immutable revisions. Executive approval references the exact revision hash/version; editing a poll after approval returns it to draft/pending approval.
- Enforce one effective ballot per eligible member/poll with a unique key for named polls. For anonymous polls, store ballot choices separately from eligibility receipts and avoid a direct foreign key or shared identifier that trivially joins identity to choice.
- A signed share identifier resolves a poll, not voting authority. Authentication and server-side audience eligibility are required for member ballots.
- Use a transaction to validate poll state/time/audience, record the ballot/receipt, and prevent replay/duplicate writes.
- Store opening/closing and result-release policies server-side. Scheduled close must be idempotent.
- Formal vote rules (quorum, tie, electorate snapshot, certification) are versioned per poll and require explicit governance configuration. Default poll outcome is advisory.
- Rate-limit public endpoints and never expose voter identity or raw ballot data through result endpoints.

## 21. Application workflow and secure invitation architecture

Suggested tables: `applications`, `application_stage_events`, `application_reviews`, `application_fee_records`, `viva_sessions`, `admission_decisions`, `account_invitations`, and `member_application_links`.

- Model application lifecycle as explicit states plus append-only stage events. Fee state, viva state, admission decision, and email delivery are separate dimensions rather than one overloaded status column.
- Keep applicant records isolated from `club_members`; only an approved admission transaction creates/links a canonical member.
- Payment providers are adapters. Verify webhook signatures, event IDs, amount, currency, application reference, and provider account. Process webhook events idempotently. Manual payment verification records the officer and evidence reference. Never treat a client callback as proof of payment.
- Generate invitation tokens with a cryptographically secure random source. Store a keyed/hash digest only; token must be single-use, expiry-bound, revocable, and bound to the approved application, member, and verified email.
- Redeem invitation and create account in one transaction or equivalent atomic workflow. Enforce unique account/member linkage and invalidate superseded tokens.
- Invitation URLs contain only opaque tokens; set HTTPS, no-referrer policy, no third-party scripts/analytics, rate limits, and safe redirect allowlists.
- Keep admission decision and invitation delivery as separate audited events. Email failure must not roll back the approved admission; show retryable delivery state.

## 22. Communications architecture

### 22.1 Template registry

Suggested tables: `email_templates`, `email_template_revisions`, `email_template_approvals`, `email_outbox`, `email_delivery_attempts`, `email_suppressions`, and `communication_audit_events`.

- Templates use a constrained template language with allowlisted variables and escaped output. Never evaluate arbitrary JavaScript or arbitrary template code.
- Keep transactional templates separate from CMS page revisions while reusing the same editor components/design tokens.
- Store template revision ID, recipient reference, provider route, message ID, and delivery state. Restrict access to rendered content.
- Store provider credentials only in encrypted secrets/environment configuration. D1 stores provider identifiers and non-secret routing metadata.
- Use an outbox pattern: commit business event and outbox row, then dispatch asynchronously. Use idempotency keys, bounded retries, exponential backoff, provider response IDs, and dead-letter review.
- Multiple provider keys/accounts are represented as separate configured endpoints with priority/health/limits. Failover policy must account for ambiguous provider acceptance to avoid duplicate messages.
- Support webhooks for delivery/bounce/complaint events with signature verification and idempotent event processing.

### 22.2 Inbound mail and internal messaging

- Outbound email and inbound mail are separate integration capabilities. Inbound requires a verified mail routing/receiving provider and authenticated webhook/Email Worker ingestion.
- Normalize inbound headers, sender, recipients, subject, timestamps, body alternatives, attachment metadata, and provider IDs. Sanitize HTML and block remote tracking content by default.
- Store large message bodies/attachments in bounded object storage or provider storage; D1 stores indexed metadata and references. Apply per-mailbox permissions and retention.
- Internal chat tables may include `conversations`, `conversation_members`, `messages`, `message_receipts`, `message_attachments`, and `channel_permissions`. Query only conversations for which the requesting user is an active participant or has a separately authorized moderation role.
- Keep official notices distinct from chat. Define retention, moderation, reporting, and privacy policy before enabling.
- Do not build IMAP/SMTP mailbox sync unless selected provider APIs actually support it; an internal correspondence console is the realistic first target.

## 23. Storage, retention, and cleanup architecture

Suggested tables: `storage_objects`, `storage_references`, `retention_policies`, `cleanup_jobs`, `cleanup_job_items`, `storage_usage_snapshots`, and `retention_holds`.

- Store object metadata and relational records in D1; keep large binary data out of D1. Select an object-storage provider only after account availability, cost, and payment requirements are verified.
- Every upload is subject to configured size/count/type limits and actual content validation. Do not use base64 columns for photos or attachments.
- Build a scheduled cleanup worker with dry-run mode, bounded batches, idempotent item state, retries, and a final report. Start with disposable records only.
- Orphan detection must use a grace period and a complete reference scan; object deletion happens only after the grace window and a second existence/reference check.
- Retention policies are versioned and approved. Holds override expiry. Protected classes include audit events, official decisions, attendance records, and finance evidence unless an approved retention schedule says otherwise.
- Provide quota thresholds, warning alerts, usage snapshots, and an administrator dashboard. A cleanup routine reduces waste but cannot guarantee capacity will never be exhausted.
- Never run bulk deletion as an unreviewed cron job. Dry-run preview and explicit authorization precede destructive cleanup.

## 24. New security and reliability requirements

- Poll approval binds to the exact revision; member eligibility is checked on every ballot submission.
- Share links never bypass login or audience authorization for member-only polls.
- Anonymous ballot design must avoid direct identity-choice joins and clearly disclose realistic anonymity limitations.
- Invitation token digests only; no raw tokens in logs, analytics, or D1.
- Payment webhooks require signature verification and idempotency.
- Email provider credentials never enter application tables or client payloads.
- Email failover must handle uncertain provider acceptance and duplicate-send risk.
- Inbound mail is untrusted input: sanitize HTML, constrain attachments, verify provider signatures, and enforce mailbox authorization.
- Cleanup jobs must be dry-run-first, resumable, bounded, and protected by retention holds.

## 25. Architecture acceptance checklist additions

- [ ] Poll approvals are revision-bound and ballot writes are idempotent.
- [ ] Member voting requires server-side authentication and audience eligibility.
- [ ] Application stages, fee verification, viva, admission, and account activation are independently represented.
- [ ] Single-use invitation redemption is atomic and replay-safe.
- [ ] Email templates are safe, versioned, and separately approved.
- [ ] Outbound mail uses a provider adapter/outbox and protected secrets.
- [ ] Inbound correspondence is gated on verified receiving-provider capability.
- [ ] Internal messages enforce participant/channel access.
- [ ] Media stays out of D1; quotas and cleanup jobs are observable.
- [ ] Retention holds and protected record classes block unsafe cleanup.


---

## 12. Phase 1/2 implementation status and environment boundaries

The current code lives under `platform/`; the root static Pages website remains unchanged. The legacy GSSC registration site and its production D1 database remain separate until a verified migration and cutover.

### D1 environment policy

- Local development and Worker-runtime tests use Wrangler's local D1 emulator and synthetic data only.
- The named Wrangler `preview` environment binds to the dedicated APAC D1 database `gssc-it-club-platform-preview` (`43ba4769-0770-42de-8e56-21f4ce24cdbb`).
- Remote preview has migrations `0001`–`0003` applied and registered: metadata, Better Auth identity/session schema, club RBAC, Platform Owner protections, and append-only audit history.
- Phase 3 branch migration `0004_canonical_member_roster.sql` is being tested locally and is not yet applied remotely.
- Preview must never bind to `gssc_it_club_db` or another unrelated application's database.
- A separate dedicated production platform D1 database is required before production cutover.
- At the user's explicit request, the Cloudflare Pages project `ahama-academi` and D1 database `ahama-db-anti` were deleted. The separate GitHub repository `nhprince/ahama-academi-anti` was preserved.
- The connected Cloudflare account is at 10 of 10 D1 slots after creating the replacement preview database.
- The preview Worker was deployed successfully from `feat/phase-2-identity-rbac-audit` on December 1, 2026. Its configured auth origin is `https://gssc-it-club-platform-preview.nurulhudaprince18.workers.dev`, and a unique `BETTER_AUTH_SECRET` Worker secret is installed.
- Store secrets only in ignored local `.dev.vars` or the appropriate Cloudflare secret store. Never commit populated local secret files or reuse production secrets in previews.

### Current Phase 2 boundary

Phase 2 was merged to `main` in PR #3. It contains initial Better Auth wiring, disabled public sign-up, the D1 core schema, club RBAC schema, scoped server-side permission services, Platform Owner/audit database guards, and passing synthetic tests. The feature-branch preview deployment passed migrations, Worker deploy, auth-secret installation, and `/healthz` smoke test.

No real owner, executive, officer, or member account has been bootstrapped. Email verification/recovery delivery, invitation creation, executive account seeding, and universal authorization guards on future feature routes remain implementation and activation prerequisites.


## 26. Canonical member roster data boundary (Phase 3)

The Phase 3 feature branch adds an additive D1 migration with four data boundaries:

- `club_members`: canonical member identity and membership state only; it is not the application-submission table and does not hold private contact or identity-document fields.
- `member_status_events`: append-only previous/new status history with reason, actor, source, and timestamp. Ordinary UPDATE/DELETE operations are blocked.
- `member_import_batches`: source/checksum/row-count/reconciliation metadata only; raw CSV rows and private student details are not stored in the batch summary.
- `member_directory_profiles`: a separate projection of fields approved for member-visible directory use. Listing and optional-field visibility default to off.

The application service requires `members.manage` for member creation and state changes. Member row, initial/status event, and audit write are grouped in D1 batches. CSV-created members must reference a committed CSV batch. No member rows are imported from the legacy registration database by this migration.
