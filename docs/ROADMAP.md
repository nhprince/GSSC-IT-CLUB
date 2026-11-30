# GSSC IT Club Platform — Delivery Roadmap

**Status:** Proposed sequence; this is not a delivery-time estimate.  
**Delivery rule:** Ship small, verifiable stages. No phase may weaken the existing live registration service.

---

## Guiding strategy

Use one canonical repository and one domain, but do not merge the old source folders blindly. The target is a new unified application with explicit domain boundaries. The current public page and registration/admin workflows are source material to migrate, not the long-term architecture.

The canonical repository is nhprince/GSSC-IT-CLUB because it owns the intended public domain. GSSC-IT-CLUB-REG remains intact until its data, deployment, and routes are safely migrated.

## Phase 0 — Planning, access, and safety baseline

**Outcome:** An implementation contract before production data is touched.

- [x] Inspect GitHub repositories and current structures.
- [x] Inspect registration/admin routes, database schema, and authentication.
- [x] Inspect Khata CI/CD workflow patterns.
- [x] Select canonical repository and target architecture.
- [x] Record PRD, architecture, and roadmap.
- [ ] Confirm governance/policy decisions in PRD.
- [ ] Verify Cloudflare account, D1 database, Pages projects, domain config, and GitHub Actions permissions in dashboards.
- [ ] Determine current D1 row counts/storage use and verify backup/export.
- [ ] Confirm whether D:\Workspace\GSSC-IT-Club contains newer uncommitted files not present in GitHub.
- [ ] Create issue/milestone breakdown and branch strategy.

**Exit criteria:** Officers agree on admission authority, attendance scope/close rule, initial role assignments; current data has a verified recovery path.

## Phase 1 — Unified application skeleton

**Outcome:** Deployable, testable Worker without replacing production domain yet.

- Scaffold React Router v8 + TypeScript + Cloudflare Vite plugin.
- Configure Workers Static Assets and Wrangler.
- Add shared layout, route boundaries, error handling, tokens, and typed bindings.
- Add local D1 and synthetic fixtures.
- Add health/version endpoint.
- Add Vitest, Worker integration tests, Playwright, lint, format, strict TypeScript.
- Add PR CI and preview workflow with isolated data.
- Add deployment docs and runtime secret inventory.
- Deploy to a temporary Worker/preview URL.

**Exit criteria:** Skeleton builds/tests/deploys at a temporary URL and has no production DB/domain dependency.

## Phase 2 — Emergency attendance MVP (P0)

**Outcome:** The club can run a real attendance session through the unified app.

### Eligible roster bootstrap
- Create a canonical club_members table without renaming or modifying the existing legacy members table.
- Populate the first roster only from an officer-reviewed list of currently recognized active members; support manual entry and validated CSV import.
- Require the importing officer to confirm the roster source and record the import as an audited operation.
- Never bulk-import all legacy registration submissions as active members.

### Database and backend
- Add attendance session, roster snapshot, attendance record, attendance event, and minimal audit schemas.
- Add session create/open, roster snapshot, mark present, correction, close preview, finalize, reopen, list, and report actions.
- Enforce unique session/member records and idempotent writes.
- Authorize every operation server-side.
- Store actor and server timestamp for every action.

### Officer access
- Implement individual officer accounts and minimum RBAC needed for attendance.
- Provision first authorized accounts manually through a secure setup procedure.
- Do not expose live attendance writes under one shared admin password.

### Interface
- Attendance dashboard with sessions and status.
- Create-session flow.
- Mobile-first roster.
- Search by name/member ID; department/year filters.
- One-tap Present with saved/saving/error states.
- Counts and unmarked preview.
- Close/finalize flow.
- Correction dialog with reason.
- Printable register and CSV export.

### Tests
- In-charge can mark and refresh.
- Duplicate requests cannot create duplicate records.
- Unauthorized account cannot mark attendance.
- Unapproved application is not in the roster.
- Closed-session correction needs permission and reason.
- Final report matches audit history.

**Exit criteria:** Mobile and desktop end-to-end tests pass; an authorized club officer signs off; one real session can be operated without data loss. Keep legacy registration live until the later migration/cutover phase.

## Phase 3 — Applications and canonical membership

**Outcome:** Applications and admitted members become separate records.

- Design additive migration from legacy applicant table to applications.
- Preserve source IDs, submission timestamps, acknowledgement-email state, and photo references.
- Move base64 photos into media rows; validate type/size/checksum/retrieval.
- Add application states and review history.
- Add duplicate detection and pagination.
- Add one-click Approve & Activate Member.
- Add manual member creation with reason/source.
- Add suspension/resignation/archive with audited state changes.
- Add member number allocation and member-account relationship.
- Split email receipt status from admission decision.
- Keep pending/rejected applicants out of member services and attendance.

**Exit criteria:** Application/media counts reconcile; no applicant is accidentally admitted; repeat approval cannot duplicate members; new admissions create canonical active records.

## Phase 4 — Unified public site and production cutover

**Outcome:** Main domain serves the unified app.

- Migrate landing sections, logo, favicon, metadata, and factual copy.
- Replace external registration-domain links with internal /register.
- Rebuild six-step registration with typed state and server validation.
- Preserve camera capture/upload and compression where useful.
- Add registration rate limits, abuse controls, duplicate detection, and clear receipt email.
- Add public notices/activities projections.
- Update email sender links to canonical domain.
- Deploy/test under temporary URL.
- Rehearse D1 migration and production smoke tests.
- Cut gssc-it-club.stuckstudio.com to the new Worker.
- Redirect old registration hostname to /register.
- Keep legacy repos/deployments recoverable during the observation period.

**Exit criteria:** Main site, registration, email links, applications, and attendance work through one deployment and one data source.

## Phase 5 — Accounts, roles, Digital ID

**Outcome:** Each officer and admitted member has an account appropriate to their authority.

- Integrate Better Auth with D1.
- Add invitations and email verification.
- Configure email/password for officers and members.
- Add optional Google sign-in after verified-account linking tests.
- Add session/device management, revocation, password reset, and disablement.
- Add role definitions, permission catalogue, time-bounded assignments, delegation.
- Add role/authority management UI and history.
- Add member portal and self-service profile.
- Add Digital ID, public random QR verification, and revocation.
- Add personal attendance history.

**Exit criteria:** No shared operational password; role changes are enforced server-side; Google cannot claim another member's record; QR page exposes public-safe fields only.

## Phase 6 — CMS and notices

**Outcome:** Authorized officers publish public content without code deployments.

- Integrate Puck with controlled club component registry.
- Import current landing content into CMS data.
- Add page draft/review/publish/schedule/rollback.
- Add version history and preview links.
- Add notice types, popup/banner controls, priority, audience, scheduling, expiry, acknowledgement.
- Add notification inbox and Resend delivery status.
- Add constrained Code Override for trusted technical admins.
- Add AI Prompt Generator / Copy prompt for component-level coding requests.

**Exit criteria:** CMS editor can draft/preview a page, publisher can approve/publish, rollback restores earlier revision, and arbitrary scripts cannot be injected.

## Phase 7 — Official office and records

**Outcome:** Formal club administration becomes traceable.

- Officer/committee registry with terms and handover.
- Advisor registry with scoped access.
- Meeting calendar, agendas, minutes, resolutions, and action items.
- Official document register with numbering, classification, review, approval, versioning, retention.
- Templates and print/PDF-ready outputs.
- Activity, workshop, project, and committee/task management.
- Controlled reports and audit search.
- Optional resource/equipment booking.

**Exit criteria:** Official workflows move from draft/request through approval to archived record; historical office-holder actions remain attributable.

## Phase 8 — Advanced operations

**Outcome:** Reduce repetitive work without removing accountability.

- Optional passkeys.
- PWA/offline attendance draft queue with conflict resolution and visible sync.
- QR event check-in as an additional signal, not a replacement for officer-controlled attendance.
- Web push and notification preferences.
- Calendar integration and recurring schedules.
- Equipment/inventory and resource reservations.
- Advanced attendance/member analytics.
- Bangla localization.
- Finance/budget/ledger only after written approval rules, dual-control, and retention rules are agreed.

**Exit criteria:** Every automation has owner, permission boundary, retry/failure path, audit trail, and tested manual override.

---

## Delivery rules

1. Never implement every module in one giant branch/release.
2. Each phase starts with acceptance criteria and a data-impact review.
3. Use short-lived feature branches and pull requests.
4. No direct production schema changes outside reviewed migrations.
5. Keep migrations additive and reversible where possible.
6. Never use real student data in automated tests.
7. Every high-impact action gets permission tests and audit tests.
8. Every production release gets a deployment summary and smoke-test result.
9. Update documentation with schema and code changes.
10. Do not archive the legacy registration repository until migration/cutover sign-off.

## First implementation tickets

1. PLAT-001 — Scaffold React Router/TypeScript Worker and local D1.
2. PLAT-002 — Establish design tokens, layouts, accessible UI primitives.
3. PLAT-003 — Implement audit-event service and shared authorization interface.
4. SEC-001 — Initial individual officer authentication and attendance RBAC.
5. MEM-001 — Create canonical club_members roster and manual/CSV bootstrap.
6. PLAT-004 — Design/apply attendance schema migrations to local D1.
7. ATT-001 — Create/open attendance session with roster snapshot.
8. ATT-002 — Mobile roster and one-tap present.
9. ATT-003 — Manual correction, reason capture, event history.
10. ATT-004 — Reconcile unmarked roster and finalize session.
11. ATT-005 — Session register, CSV export, print view, acceptance tests.
12. CI-001 — Required CI and guarded Worker deployment pipeline.

Ticket order may change if authentication must land before the first attendance UI. Server-side authorization must exist before live attendance writes are exposed.
