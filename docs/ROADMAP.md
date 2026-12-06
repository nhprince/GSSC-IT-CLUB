# GSSC IT Club Platform — Delivery Roadmap

**Status:** Approved planning direction; phased delivery, no emergency deadline  
**Canonical repository:** nhprince/GSSC-IT-CLUB  
**Production domain:** gssc-it-club.stuckstudio.com

---

## Delivery philosophy

This is a long-term club operating platform, not an emergency attendance patch. Build it deliberately, one dependable layer at a time. The goal is a complete and maintainable system, not the fastest possible launch.

Use one canonical repository and one production application. Do not merge the legacy source folders blindly. The current public site and registration/admin workflows are reference implementations to migrate into the new architecture.

The canonical repository is \`GSSC-IT-CLUB\` because it owns the intended public domain. \`GSSC-IT-CLUB-REG\` remains live and recoverable until data, routes, and deployment are safely migrated and verified.

All approved authority rules are captured in [GOVERNANCE-DECISIONS.md](./GOVERNANCE-DECISIONS.md).

## Phase 0 — Planning, policy, and recovery baseline

**Outcome:** Shared understanding of the product and a verified path to protect existing production data.

- [x] Inspect both GSSC repositories and current source structure.
- [x] Inspect registration/admin routes, legacy schema, authentication, photos, and email workflows.
- [x] Inspect Khata CI/CD patterns for build gates and deployment safety.
- [x] Select canonical repository and target architecture.
- [x] Create PRD, architecture, and phased roadmap.
- [x] Record user-approved executive authority, platform-owner, flexible permission, attendance, CMS, directory, and delivery decisions.
- [ ] Review the platform authority model against the club constitution and advisor-approved governance requirements before enabling it in production.
- [ ] Verify Cloudflare account, D1 database, Pages projects, custom domain, runtime bindings, and GitHub Actions permissions in their dashboards.
- [ ] Measure current production D1 row counts and storage use; create and verify a secure backup/export.
- [ ] Verify image/photo retrieval from the live source before migration.
- [ ] Check whether \`D:\\Workspace\\GSSC-IT-Club\` contains uncommitted/local-only code not present in GitHub.
- [ ] Break the roadmap into GitHub issues/milestones.

**Exit criteria:** Existing production data is recoverable; project access and deployment constraints are known; governance policies are documented and reviewed.

## Phase 1 — Unified application foundation

**Outcome:** A testable Worker application and isolated preview environment that do not replace the production site.

- [x] Scaffold React Router v8, React, TypeScript, and Cloudflare Vite integration under `platform/`.
- [x] Configure the Worker entry point, Wrangler, typed request context, health route, and responsive foundation UI.
- [x] Establish strict TypeScript settings and shared validation conventions.
- [x] Configure local D1, additive migrations, and synthetic local seed data.
- [x] Add Worker-runtime tests and PR CI for type generation, strict TypeScript, tests, and production build.
- [x] Add a manually gated preview Worker deployment workflow with migration and post-deploy health checks.
- [x] Provision dedicated APAC preview D1 `gssc-it-club-platform-preview` (`43ba4769-0770-42de-8e56-21f4ce24cdbb`).
- [x] Bind that database only in Wrangler's named `preview` environment; preserve local D1 as a separate emulator.
- [x] Apply migrations `0001`–`0004` to the new preview database and verify Better Auth/RBAC/audit/member-roster tables and protection triggers.
- [x] Deploy the preview Worker from the Phase 2 feature branch and verify its workers.dev `/healthz` endpoint.
- [x] Install a unique preview `BETTER_AUTH_SECRET` and verify the Worker has the secret binding; [ ] complete a remote authentication-route smoke test (public signup must remain disabled).
- [ ] Add browser/E2E coverage and complete the wider accessibility/design-system audit.
- [ ] Design and rehearse production deployment/cutover workflows; do not attach the production domain yet.

**Infrastructure retirement:** At the user's explicit request, the Cloudflare Pages project `ahama-academi` and its D1 database `ahama-db-anti` were deleted and verified absent. The separate GitHub repository `nhprince/ahama-academi-anti` was preserved. The replacement preview D1 database was created and initialized. The account is back at its 10-database limit (10 of 10 slots occupied). The live GSSC registration database `gssc_it_club_db` remains untouched and is never used by preview.

**Current validation:** PR #2 and PR #3 are merged. Phase 2 CI passed dependency installation, Wrangler/React Router type generation, strict TypeScript checks, all 11 Worker-runtime tests, and the production Worker build. The dedicated preview Worker was deployed from the Phase 2 branch and redeployed for Phase 3. Remote D1 migrations `0001`–`0004` are registered; the new roster tables exist and contain zero rows. The Worker has the dedicated preview D1 and `BETTER_AUTH_SECRET` bindings. An earlier accidental dispatch from `main` deployed the older foundation build, but the subsequent feature-branch deployment replaced it. The preview workflow now rejects dispatches from `main`. The normal Cloudflare Pages branch preview is for the unchanged root static website, not the new Worker app.

**Exit criteria:** The app builds and passes automated tests; the preview Worker is deployed and health-checked; preview database resources are isolated; no production database/domain dependency exists.
  
## Phase 2 — Identity, executive authority, permissions, and audit

**Outcome:** A dependable account and authority foundation used by every later module.

**Implementation status (AUTH-001):** Sign-in, sign-out and password recovery pages are built and tested: `/sign-in`, `/sign-out`, `/forgot-password`, `/reset-password`. Protected pages now send an unauthenticated browser to `/sign-in` and return afterwards to the page they asked for (only same-site paths are honoured); form posts and other non-navigation requests still receive a plain 401. Accounts remain invitation or operator created; there is no self-registration. The pages call Better Auth's own handler, so its origin check, verified-email rule and built-in limits still apply. Still open: durable, shared login rate limiting (the library's default limiter is per-instance memory), session and device management, and account revocation screens.

### Merged Phase 2 foundation (PR #3)

- [x] Add Better Auth as a pinned dependency and configure the native D1 adapter inside each Worker request.
- [x] Add the Better Auth core D1 schema as an additive migration (`user`, `session`, `account`, and `verification`).
- [x] Disable public self-registration; applicants cannot create accounts by submitting an application.
- [x] Add configurable role and permission catalogue tables with initial club role/permission definitions.
- [x] Add time-bounded, revocable user role and individual permission assignments.
- [x] Add global and committee/project/event/module scopes.
- [x] Add a separate singleton Platform Owner record protected against ordinary SQL UPDATE/DELETE.
- [x] Add server-side permission evaluation, guards, grant/revoke services, and reason-required audit writes.
- [x] Add append-only audit-event storage with database triggers preventing ordinary update/delete.
- [x] Reserve CMS publication and poll approval for executive assignments, not ordinary editors/drafters.
- [x] Add synthetic Worker-runtime tests for disabled signup, owner protection, permission inheritance, scope/expiry, executive boundaries, revocation, and audit immutability.
- [x] Provision the isolated preview D1 database and apply the current identity/RBAC/audit schema.

### Still required before this phase is production-ready

- [x] Complete the latest CI run after the preview Wrangler binding type correction (typecheck, 11 Worker-runtime tests, and production build passed).
- [x] Deploy the preview Worker and install a unique preview `BETTER_AUTH_SECRET` (feature-branch deployment verified; remote auth-route smoke test remains).
- [x] Merge and validate the preview-only SEC-002 operator bootstrap foundation (PR #9); migration `0005` is applied to preview, but no account or owner was created.
- [ ] Configure Resend preview secrets and verify email verification and one-hour password-reset delivery; password-reset code revokes sessions.
- [ ] Design, implement, and rehearse a separately audited break-glass owner transfer/recovery process.
- [ ] Provision verified President and Vice President accounts through a reviewed process and seed executive assignments from approved office-holder records.
- [ ] Add session/device management, account revocation, rate limits, and abuse protections.
- [ ] Apply the permission guard consistently to every protected loader/action as feature modules are built.
- [ ] Add permission-matrix, privilege-escalation, session-security, and cross-scope isolation tests.
- [ ] Audit authentication events, sensitive reads/exports, membership decisions, attendance overrides, and publishing operations as those modules arrive.
- [ ] Review the authority model against the constitution and advisor-approved governance requirements before production activation.
- [ ] Provision a separate dedicated production platform D1 database before production cutover; never use `gssc_it_club_db` for the new platform.

**Security boundary:** No real Platform Owner, President, Vice President, officer, or member account is bootstrapped. Preview migration `0005` is applied, but the owner-challenge table is empty and there are zero preview users, sessions, owners, or challenges. Resend is not configured; verification/recovery emails cannot deliver yet. Authentication requires the preview D1 binding and a unique environment secret. The production registration application remains separate.

**Exit criteria:** Individual accounts, verification and recovery work; approved owner/executive assignments are correctly seeded; delegated permissions are consistently enforced on the server; audit history is attributable and immutable; privilege-escalation tests pass.
  
## Phase 3 — Canonical member roster, directory, and member work hub

**Outcome:** A verified active-member list and a useful authenticated member workspace, without confusing applicants with members. The canonical roster foundation (PR #8), preview-only owner bootstrap (PR #9), and reviewed CSV dry-run/commit services (PR #10) are merged. Preview migrations `0001`–`0006` are applied; roster and import tables remain empty. PR #11 merged read-only authenticated administrative roster list/search/detail pages. The current `feat/mem-002-roster-mutations` branch adds manual creation and status-change forms; CSV upload/review UI and general profile editing remain outstanding.

### Canonical roster
- [x] Add the canonical `club_members` table for admitted/recognized active members (Phase 3 branch migration `0004`).
- [x] Add status history with previous/new state, reason, actor, timestamp, and append-only database guards.
- [x] Add import-batch provenance and reconciliation metadata without storing raw CSV rows in the batch record.
- [x] Add a separate, opt-in directory profile table containing only directory-safe fields; optional fields default to hidden.
- [x] Add permission-guarded create/status-change services with atomic member, status-history, and audit writes.
- [x] Keep legacy registration tables and D1 completely untouched. (PR #8 merged; preview migration applied with no imported records.)
- [ ] Populate the initial roster only from an officer-reviewed current member list using manual entry or validated CSV import.
- [x] Add authenticated administrative list/search/detail pages (PR #11).
- [x] Manual member creation with explicit decision confirmation and reason-required status-change actions (PR #12).
- [x] Authenticated CSV upload/review UI (`feat/mem-002-csv-import-ui`) and audited, reason-required member profile editing.
- [x] Merge and preview-validate the reviewed CSV dry-run/commit service (PR #10; 25-row bounded batches, 24-hour expiry, checksum-bound review, row-level validation).
- [ ] Never bulk-import every legacy registration row as an active member.
- [x] Add membership states: active, suspended, resigned, expired, and alumni.

### Member accounts and directory
- Invite verified current members to activate individual accounts.
- Provide email/password login and account recovery.
- Link each account to exactly the permitted member record.
- Add a members-only searchable directory.
- Show only approved directory fields (display name, member number, department/session, interests/skills, team/committee and optional photo).
- Give members privacy controls for any contact information that may be shown to other authenticated members.
- Exclude private contact, guardian, address, date of birth, blood group, identity documents, and attendance history from directory results.

### Member work hub
- Personal dashboard for assigned tasks, deadlines, notices, and upcoming sessions.
- Committee and project workspaces.
- Task assignments, progress updates, comments/notes, and submission links.
- Workshop/event volunteer sign-ups and participation.
- Member requests: activity reports, equipment/resource requests, and absence explanations.
- Permission-aware access to agendas, approved minutes, and relevant internal resources.

**Exit criteria:** Only reviewed active members appear in the directory; accounts are correctly linked; private member fields cannot leak; a member can see and complete assigned work within their workspace permissions.

## Phase 4 — Attendance and participation management

**Outcome:** A comprehensive attendance module for all club activities, not just a one-off emergency register.

**Implementation status (ATT-001):** Built and tested. Migration `0007_attendance.sql`; services in `app/lib/attendance.server.ts`; screens at `/admin/attendance` and `/admin/attendance/:sessionId`; CSV at `/admin/attendance/:sessionId/export`.

- Done: all twelve seeded session types; roster snapshot of active canonical members (applicants excluded by construction); scoped audiences at the service layer; unique session/member records; idempotent one-tap marking with saved/saving/failed states; undo/correction while open; reconciliation preview with stale-preview refusal; unmarked-to-absent on finalization; reason-required overrides after closure; separately permissioned and audited reopen; member attendance history and rate; session change history; CSV export (formula-injection safe, audited); print-friendly register; append-only history enforced by database triggers.
- Open: admin UI for custom session types (the table is data-driven today; new types are added by migration); a member picker for scoped audiences in the UI; per-assignment scoping of `attendance.mark` to a session's in-charge; an offline tap queue (the print view is the manual fallback); real-browser mobile testing of the one-tap flow.

### Session types
- Regular and executive meetings.
- General meetings.
- Classes and training sessions.
- Workshops, seminars, and orientations.
- Competitions and official representation.
- Project work sessions.
- Event participation and event-duty assignments.
- Configurable custom session types.

### Backend and record model
- Add session, roster snapshot, effective attendance record, and attendance event tables.
- Support full-roster or scoped audiences such as a committee, project team, training batch, or event participant list.
- Snapshot the eligible roster when a session starts.
- Enforce unique session/member records and idempotent writes.
- Store actor, server timestamp, source, and relevant session/member context.
- Maintain current effective status separately from immutable event history.

### Attendance workflow
- Create and open a session with title, category, date/time, location, audience, and in-charge.
- Mobile-first roster with search, filters, and one-tap Present.
- Visible saved/saving/failed states.
- Statuses: unmarked, present, late, absent, excused.
- Undo/correction while open, subject to permission.
- On finalization, every remaining unmarked member automatically becomes absent.
- Show a reconciliation summary with unmarked-to-absent count before finalization.
- Allow authorized authorities to override any mark for any operational reason, including after closure, with a required reason and audit event.
- Reopening a finalized session is separately permissioned and audited.
- Provide member attendance history, session reports, CSV export, and print-friendly registers.

### Testing and usability
- Test on mobile and desktop.
- Test duplicate taps, retries, concurrent writes, stale close previews, and network failure.
- Test that applicant records are excluded from active rosters.
- Test that unauthorized users cannot read or alter registers.
- Test that post-close overrides preserve original history.
- Keep a printable/manual fallback for service/network outages.

**Exit criteria:** The module reliably handles meetings, classes, events, and all configured activity types; refresh/retries do not lose or duplicate records; finalization and override history are reproducible.

## Phase 5 — Applications, admission, and canonical membership lifecycle

**Outcome:** New applicants move through a clear human-approved process into the active member directory.

**Implementation status (ADM-001):** Built and tested. Migration `0008_applications.sql`; services in `app/lib/applications.server.ts`; screens at `/admin/applications` (queue) and `/admin/applications/:applicationId` (review and decision).

- Done: applications and a permanent, append-only review history; review states (submitted, under review, info requested, recommended) with required notes where a human reason matters; rejection, withdrawal and audited reopen; the one-step **Approve & activate** batch (atomic and idempotent) that allocates a never-recycled member number, creates the canonical active member, links member and application one-to-one, and records status history, application history and an audit event; duplicate detection by student ID, email and phone (student ID or email against an already-approved application blocks admission unless an approver overrides it with a note; phone is advisory); private applicant fields (date of birth, blood group, addresses, guardian details, phone) visible only to reviewers and approvers; a new Membership Officer role that reviews and recommends but cannot decide; paginated, searchable queue; receipt-email state tracked separately from admission.
- ADM-002 (legacy migration tooling): built and rehearsed read-only against the live legacy data; see `docs/LEGACY-MIGRATION.md`. Migration `0009_application_media_legacy_import.sql`; transform in `app/lib/legacy-applications.shared.ts`; permissioned, integrity-checked and audited photo viewing at `/admin/applications/:applicationId/media/:kind`. The actual import into the preview database follows after `0009` is applied.
- Open (next slices): public submission route with spam protection and the receipt email (Phase 6 unified site and Resend); correction of submitted application data with a reason; payment and viva tracking if still required; invitations and role-appointment workflows; real-browser testing of the review screens.

- Add application review states and application decision history.
- Separate application receipt email state from approval/admission state.
- Add duplicate detection, pagination, and scoped access to private application fields.
- Preserve the current six-step registration flow and camera/photo experience where appropriate.
- Add one-click Approve & Activate Member.
- President and Vice President are final approvers by default.
- The Platform Owner can delegate granular application permissions; an explicitly authorized officer may review/recommend or approve within their assignment.
- Add manual member creation with source and reason.
- Allocate unique non-recycled member numbers.
- Link each approved application to exactly one canonical member.
- Add single-use account invitations after admission.
- Add suspension, resignation, expiry, alumni, and correction workflows with audit history.

### Legacy registration migration
- Back up and verify the current D1 dataset.
- Test an additive migration against a sanitized copy.
- Move legacy application submissions into the new applications table.
- Map legacy confirmation status to receipt-email delivery state only.
- Move base64 images into separate constrained media records and verify checksum/retrieval.
- Reconcile source and destination row/media counts.
- Never infer final membership from legacy confirmation-email status.
- Preserve old data and identifiers until the new workflow is verified.

**Exit criteria:** Every applicant has a clear state; only authorized approval creates an active member; migration reconciles; invitations and member accounts work without duplicate records.

## Phase 6 — Unified public website, registration, and production cutover

**Outcome:** The primary domain serves the single unified system.

- Migrate current landing page copy, sections, design assets, logo, favicon, metadata, and SEO.
- Keep the recognizable club brand while applying the unified design system.
- Replace external registration links with internal \`/register\`.
- Make registration, public notices, activities, and contact content part of the same application.
- Verify form validation, abuse controls, duplicate detection, acknowledgement email, and data privacy.
- Test all public/private route boundaries and member/admin flows at a temporary URL.
- Rehearse D1 migration and rollback/forward-fix procedures.
- Confirm production bindings, secrets, domain configuration, and deployment permissions.
- Move \`gssc-it-club.stuckstudio.com\` to the new Worker only after sign-off.
- Redirect the old registration hostname to \`/register\` after verifying legacy email/photo links and bookmarks.
- Keep the old deployment and repository recoverable during an observation period.

**Exit criteria:** The primary domain, registration, member system, attendance, and admin modules work through one deployment and one database source of truth.

## Phase 7 — CMS, notices, and notifications

**Outcome:** Authorized people manage public pages and announcements without routine code deployments.

- Integrate Puck with a controlled club component registry.
- Import current landing content into CMS-managed page revisions.
- Add drag/drop visual editing, reusable blocks, responsive previews, and templates.
- Add constrained freeform/canvas-style layout options supported by the component system.
- Add safe Developer Override for approved CSS/component configuration only.
- Add AI Prompt Generator and Copy Prompt feature for coding agents.
- Add page history, drafts, preview, review, publish, scheduling, and rollback.
- Allow editors to design and prepare drafts.
- Reserve publication/scheduling authority to Platform Owner, President, and Vice President.
- Add public/member/officer notices, announcement banners, popups, audience rules, expiry, and acknowledgement.
- Add in-app notifications and Resend email delivery status, retries, and deduplication.

**Exit criteria:** Editors can prepare and preview; executive/owner can approve and publish; published content is versioned and recoverable; no arbitrary CMS script executes on public pages.

## Phase 8 — Official office, governance, and records

**Outcome:** Formal club administration is traceable and organized.

- Current and historical officer/committee registry.
- Officer terms, vacancies, acting appointments, delegation, and handover.
- Advisor registry and scoped oversight access.
- Meeting calendar, agenda, attendance, minutes, decisions, resolutions, and action items.
- Official document registry for letters, circulars, applications, minutes, resolutions, approvals, and templates.
- Document numbers, classification, versions, review, approval, retention, and access history.
- Print/PDF-ready official document templates.
- Activity, workshop, project, task, and committee operations.
- Equipment/inventory register and checkout/return.
- Optional room, projector, lab, and resource booking request workflow.

**Exit criteria:** Official workflows can be traced from request/draft through review and approval to an archived record; historical officer actions remain attributable.

## Phase 9 — Advanced automation and integrations

**Outcome:** Reduce repetitive work without removing human accountability.

- Optional passkeys.
- PWA and offline attendance draft queue with explicit sync/conflict handling.
- QR event check-in as a supplement to the officer-managed register.
- Web push and notification preferences.
- Calendar integration and recurring activity schedules.
- Advanced member, activity, and attendance analytics.
- Bangla localization.
- Resource/equipment booking enhancements.
- Finance/budget/ledger only after written approval, separation-of-duties, and retention policies are ratified.
- Durable queues/cron automation for scheduled publishing, reminders, invitation expiry, retries, and cleanup when justified by actual usage.

**Exit criteria:** Each automation has an owner, permission boundary, idempotency/deduplication, retry/failure path, human-visible status, audit trail, and manual override.

---

## Delivery and safety rules

1. No emergency deadline; prioritize correctness and continuity over speed.
2. Never implement every module in one giant branch/release.
3. Every phase starts with acceptance criteria, a data-impact review, and permission tests.
4. Use short-lived feature branches and pull requests.
5. No direct production schema changes outside reviewed migrations.
6. Migrations are additive and tested against sanitized representative data.
7. Never use real student data in automated tests, previews, or GitHub artifacts.
8. Every high-impact action has server-side authorization and audit coverage.
9. Production deployment runs only after all required checks pass.
10. Production migrations are ordered and never use destructive schema initialization.
11. Every production release has a deployment summary and HTTP smoke-test result.
12. Keep the old registration repository/deployment until migration and cutover are explicitly signed off.

## First implementation tickets

1. PLAT-001 — Scaffold React Router/TypeScript Worker and local D1.
2. PLAT-002 — Establish shared design tokens and accessible UI primitives.
3. CI-001 — Required CI, isolated previews, guarded Worker deployment, and smoke tests.
4. SEC-001 — Better Auth integration and individual account lifecycle.
5. SEC-002 — Permanent Platform Owner bootstrap and President/VP executive assignments.
6. SEC-003 — Flexible RBAC, scoped grants/delegation, revocation, and permission tests.
7. AUD-001 — Append-only audit event service and protected history views.
8. MEM-001 — Canonical club_members roster and reviewed manual/CSV bootstrap.
9. MEM-002 — Member invitations, members-only directory, and privacy controls.
10. WORK-001 — Member tasks, project/team workspaces, event sign-ups, and member requests.
11. ATT-001 — Session types, audience selection, and stable roster snapshots.
12. ATT-002 — Mobile attendance roster and one-tap present.
13. ATT-003 — Corrections, reason capture, override permissions, and event history.
14. ATT-004 — Unmarked-to-absent finalization and audited reopening.
15. ATT-005 — Attendance reports, CSV/print export, and end-to-end tests.

Ticket order is subject to dependency review. The key rule is that individual authentication, server-side permissions, a verified active roster, and audit logging must exist before the attendance module is used operationally.


---

## Expanded scope — polls, admissions, communications, and storage operations

These capabilities are now part of the product vision. They are deliberately sequenced after identity, permissions, and the canonical member model; they are not a reason to rush or combine every module into one release.

### Add to Phase 3 — member work hub
- Add the authenticated member feed as the home for notices, assigned work, upcoming activities, and approved polls.
- Add internal messaging foundations only after channel membership, privacy, moderation, and retention policies are agreed. Start with simple one-to-one/group conversations and committee/project channels; defer advanced real-time presence.

### Expand Phase 5 — application and admission lifecycle
- Implement configurable application stages: submitted, review, optional fee pending/verified/waived, optional viva invited/completed, final decision, and onboarding invitation.
- Keep payment verification independent from admission; provider webhooks must be signed/idempotent, and manual verification must be audited.
- Provide editable, approved templates for acknowledgement, fee instructions, viva invitation, information request, admission/rejection, and onboarding.
- Only after final admission create a canonical member and issue a single-use, expiring, revocable account-creation link.
- Add tests proving that form submission, fee payment, or a viva invitation cannot independently create a member account.

### Add Phase 7A — polls and member consultation
- Build poll drafts, approval queue, member-feed cards, and shareable participation links.
- Require President or Vice President approval before publication.
- Implement authenticated audience eligibility, one-vote enforcement, anonymous/named modes, configurable result visibility, close scheduling, turnout, and audit.
- Keep polls advisory by default; formal voting requires separately approved quorum/tie/certification rules.
- Test share-link leakage, ineligible voting, duplicate/replayed submissions, post-close voting, and approval invalidation after edits.

### Expand Phase 7 — CMS and communications
- Add an Email Templates workspace using the shared CMS design system but a separate approval/publishing lifecycle.
- Implement outbound email through provider adapters, initially Resend, with multiple configured provider accounts/keys, outbox, delivery tracking, retries, and safe failover.
- Add official email receiving/shared inbox only after choosing and verifying an inbound routing/mailbox provider. Do not assume outbound Resend capability includes a full inbox.
- Add internal messaging as a separate member communication channel; define privacy, moderation, retention, and notification settings first.
- Keep official email, internal messages, public notices, and member-feed polls as distinct communication types.

### Add Phase 8A — storage operations and retention
- Establish D1/media usage dashboard, upload quotas, threshold alerts, and data-class retention rules.
- Implement dry-run-first cleanup for expired tokens, temporary exports, abandoned uploads, stale preview data, and orphaned media.
- Add retention holds, approval, verified backup/export, bounded deletion jobs, and audit reports.
- Never use cleanup as a shortcut to erase audit history, attendance records, official decisions, or required financial/admission evidence.
- Select external object storage only after account/payment constraints are verified; do not store large base64 images or attachments in D1.

### Updated implementation ticket candidates
- POLL-001 — Poll data model, draft/revision workflow, and executive approval.
- POLL-002 — Member feed, authenticated share links, eligibility, and one-vote enforcement.
- POLL-003 — Result visibility, turnout, formal-vote configuration, audit, and abuse tests.
- APP-001 — Configurable application stages and stage-event history.
- APP-002 — Optional fee records, provider adapter, signed webhook verification, and manual reconciliation.
- APP-003 — Viva scheduling, invitation/outcome workflow, and scoped evaluation access.
- APP-004 — Final admission decision and atomic single-use account invitation.
- COM-001 — Safe versioned email templates and executive activation approval.
- COM-002 — Multi-provider outbound adapter, outbox, delivery webhooks, retries, and suppression.
- COM-003 — Internal member messaging and scoped channels.
- COM-004 — Optional inbound mail routing/shared correspondence inbox.
- DATA-001 — Storage quotas, usage snapshots, and threshold alerts.
- DATA-002 — Retention policy registry, dry-run cleanup, holds, and audit reporting.

### Revised dependency order
1. Application foundation and CI/CD.
2. Identity, root/executive authority, permissions, and audit.
3. Canonical member roster, member directory, feed, and work hub.
4. Core application lifecycle and secure account invitation.
5. Attendance and participation.
6. Polls and member consultation.
7. Public site/registration cutover and CMS foundations.
8. Email templates, outbound provider abstraction, and notices.
9. Internal messaging; optional inbound correspondence integration.
10. Official office, documents, governance records, and advanced modules.
11. Storage dashboard, retention policy, and cleanup automation (basic quotas/monitoring must exist much earlier, before media uploads).

The exact implementation order may be refined after Phase 1 architecture validation. Foundational quota/monitoring and safe cleanup for temporary records are required from the first production data module; the full retention dashboard is a later capability.
