# GSSC IT Club Digital Operations Platform
## Product Requirements Document

**Status:** Planning baseline — policy confirmation required  
**Canonical repository:** nhprince/GSSC-IT-CLUB  
**Production domain:** https://gssc-it-club.stuckstudio.com  
**Hosting target:** Cloudflare Workers + Static Assets + D1

---

## 1. Product vision

Build one reliable digital operating system for Govt. Shaheed Suhrawardy College IT Club. It should work like a well-run digital office: one source of truth, defined authority, traceable decisions, clear workflows, and dependable records.

The product is bigger than a website or attendance spreadsheet. Public content, applications, approved membership, attendance, officer responsibilities, notices, documents, and reports should share one controlled data model and identity system.

### Product principles

1. One source of truth. No duplicate applicant/member lists or disconnected admin passwords.
2. Explicit authority. Every sensitive action is controlled by server-side permissions, role assignments, and scope.
3. Human decisions remain human decisions. Automation can prepare, validate, notify, and report, but cannot silently make constitutional decisions.
4. Traceability. Important changes record who changed what, when, and why.
5. Manual override is a first-class workflow. Authorized officers can correct mistakes without erasing history.
6. Privacy by default. Personal and confidential records never leak through public routes or CMS content.
7. Mobile-first operations. Attendance must work comfortably on a phone.
8. Progressive complexity. Members see a simple portal; officers see the tools their roles require.
9. Low operating cost. Prefer Cloudflare's low-cost/free services and avoid infrastructure requiring payment verification where possible.
10. Recoverability. Backups, migrations, deployment, and rollback are designed before production changes.

## 2. Current-state baseline

This assessment is based on the GitHub repositories, not a live production database or Cloudflare dashboard inspection.

### 2.1 Main website — GSSC-IT-CLUB

- Static HTML/CSS/JavaScript landing page.
- Sections: About, What We Do, Why Join, FAQ, call to action, Contact.
- Nine focus areas: web development, app development, AI/ML, cybersecurity, competitive programming, graphic design, content/media, robotics/hardware, and event management.
- Sticky navigation, mobile menu, scroll reveal, FAQ accordion, subtle magnetic buttons, dynamic footer year.
- Join buttons link to the separate registration domain.
- No backend, database, admin workspace, or CMS.

### 2.2 Registration application — GSSC-IT-CLUB-REG

- Six-step flow: personal, academic, contact/guardian, interests, documents, review.
- Optional profile photo and required ID/document photo.
- Browser camera capture, camera switching, upload fallback, client-side image compression.
- Cloudflare Pages Functions + D1.
- Admin login, dashboard stats, search/filter/sort, detail view, editing, deletion, CSV export, protected photo access, individual and bulk confirmation email through Resend.
- Registration rows live in a table named members.
- The existing confirmation status means an acknowledgement email was sent; it is not proof of admission or final membership.
- Admin authentication currently uses one shared password and a signed 24-hour cookie. It does not provide individual officer accounts or RBAC.

### 2.3 Important design implications

- Existing registration rows are applicants, not necessarily admitted members.
- Existing schema.sql contains DROP TABLE behavior. It must never be re-run against the live database.
- Existing base64 photos are stored in the same applicant row. Separate media storage is needed.
- Admin member lists are not paginated today.
- Important updates/deletions do not have a complete immutable audit trail.
- The public site, form, and admin use related but different typography/token definitions.
- The two GSSC repositories do not currently contain Khata-style automated CI/CD workflows.

## 3. Product surfaces and route map

One domain, one application, role-aware navigation.

| Route | Audience | Purpose |
|---|---|---|
| / | Public | Main club website |
| /about | Public | Club mission and structure |
| /activities | Public | Workshops, events, projects, gallery |
| /notices | Public | Published public notices |
| /register | Public | Applicant registration |
| /login | Members/officers | Sign in |
| /portal | Active members | Member dashboard |
| /portal/id | Active members | Digital membership ID |
| /portal/attendance | Active members | Personal attendance history |
| /admin | Authorized officers | Operations dashboard |
| /admin/attendance | Attendance officers | Sessions and register |
| /admin/applications | Membership officers | Applicant review |
| /admin/members | Member officers | Active roster and records |
| /admin/officers | Leadership | Officers, terms, delegation |
| /admin/notices | Publishing officers | Notices and notification |
| /admin/pages | CMS editors | Public page editor |
| /admin/documents | Authorized roles | Official document registry |
| /admin/reports | Authorized roles | Reports and exports |
| /admin/audit | Authorized leadership/advisors | Audit history |
| /admin/settings | Platform administrators | Roles, permissions, settings |
| /verify/:publicId | Public | Minimal Digital ID verification |

Routes are proposed; the permission model and domain remain stable even if route names change.

## 4. Users, roles, and authority

Roles must be configurable, not hard-coded to the current committee.

### 4.1 Initial role catalogue

| Role | Typical capability |
|---|---|
| **Platform Owner / Founder-Developer** | Permanent technical super-administrator; full platform, data, security, deployment, role, permission, and recovery authority. Bound to the designated developer-owner account, not an elected term. |
| **President** | Highest club governance authority; full executive administration, final membership decisions, and direct CMS publication. |
| **Vice President** | Equal executive administration and final operational authority alongside the President; direct CMS publication. Also the designated developer-owner in the initial deployment. |
| General Secretary | Official records, meetings, notices, correspondence, coordination |
| Secretary / Department Lead | Work within assigned department or committee |
| Membership Officer | Review applications and maintain member records |
| Attendance In-Charge | Create sessions, mark/correct attendance, close registers |
| Treasurer / Finance Officer | Finance records and reports, if approved |
| Faculty Advisor | Advisor oversight and specifically granted access |
| Active Member | Own profile, Digital ID, attendance, member notices |
| Applicant | Registration receipt and application status only |
| Public | Published public information only |

### 4.2 Permission catalogue

Examples of granular permissions:

- applications.view, applications.review, applications.approve, applications.reject
- members.view_basic, members.view_private, members.edit, members.archive, members.promote
- attendance.session.create, attendance.mark, attendance.close, attendance.override, attendance.export
- officers.view, officers.assign, officers.delegate
- notices.create, notices.publish, notices.schedule
- cms.edit, cms.review, cms.publish, cms.rollback
- documents.view_internal, documents.view_confidential, documents.upload, documents.approve
- reports.view, reports.export
- audit.view, roles.manage, settings.manage

The server must enforce the permission on every protected action. Hiding a button in the browser is not security.

### 4.3 Authority hierarchy and flexible permissions

There are two deliberately separate kinds of ultimate authority:

1. **Platform Owner authority:** a permanent technical root role assigned during initial setup to the founder/developer-owner account. This account has every platform permission, including confidential-data access, user and role administration, permission grants/revocations, system settings, deployment configuration, recovery, and audit access. It is independent of the person's current committee position and does not expire when an officer term ends. Other administrators cannot remove, demote, disable, or replace this root assignment through ordinary UI workflows. Recovery or ownership transfer requires a documented, audited break-glass procedure.
2. **Executive club authority:** the President and Vice President are the highest operational/governance administrators for the club. Both have full executive permissions by default, including final membership decisions, officer/committee administration, attendance oversight and override, official records, and direct CMS publication. The Platform Owner's technical authority is explicit and separately audited.

The Platform Owner can grant or revoke any permission to any user. The President and Vice President can also grant/revoke delegated club permissions within platform policy, with every assignment recorded. Permissions are independently assignable, not tied to a fixed job title: a user may receive a single permission, a bundle, a module scope, or a temporary assignment. The system must make it easy to grant, narrow, expire, and revoke access.

The normal rule is least privilege. A new user receives no operational authority until a role or permission is explicitly assigned. Executive and Platform Owner privileges are seeded as system-managed assignments, not ordinary role checkboxes.

**CMS publication is a protected exception:** content editors and other delegated CMS roles may create, edit, prepare, and submit drafts, but cannot publish or schedule public content. Direct publication is reserved to the Platform Owner, President, and Vice President. An ordinary CMS permission grant must never accidentally include publishing authority.

### 4.4 Time-bounded assignments and delegation

- Assignments have start and optional end dates.
- Support officer terms, acting appointments, and temporary delegation.
- Delegations record grantor, recipient, scope, reason, and expiry.
- A person may hold more than one role.
- A user cannot grant permissions they are not allowed to grant.
- Historical assignments remain available for correct attribution.

### 4.5 Manual override policy

Manual override is available throughout the platform wherever an authorized person may need to correct an automated result, an operational mistake, or a record entered incorrectly. The Platform Owner, President, and Vice President retain broad override authority. Other officers receive the override permissions needed for their assigned duties.

For every sensitive override:
1. Check the actor's effective permission on the server.
2. Show the original value and proposed value.
3. Require a human-readable reason, while allowing the authorized officer to choose the appropriate explanation for the situation.
4. Save the correction and append-only audit event together where possible.
5. Preserve actor, timestamp, reason, source record, and before/after values.
6. Never erase the original event; corrections create new events/revisions.

An authorized override may correct a record for any legitimate operational reason. The platform must not block an authorized override merely because an automatic rule produced a different result. It must preserve the audit trail. High-impact workflows may require a second approver only when a separately approved club policy says so.

## 5. Membership lifecycle

The platform must distinguish four separate concepts. The canonical active roster is stored separately from legacy registration submissions:

1. Application: a student's request to join.
2. Receipt acknowledgement: confirmation that the application reached the system.
3. Admission decision: an authorized human decision to approve or reject.
4. Membership status: active, suspended, resigned, expired, or alumni.

### 5.1 Application states

Proposed states: submitted, under_review, needs_information, approved, rejected, withdrawn.

Email delivery has its own status and timestamps. It must not be coupled to admission status.

### 5.2 One-click promotion

An authorized officer opens an application and selects **Approve & activate member**.

The platform then:
- Validates required fields and any required document review.
- Requires final approval from the President or Vice President by default. A user with explicitly granted `applications.approve` permission may be delegated this decision, but the President, Vice President, and Platform Owner retain their higher authority.
- Checks likely duplicates (student ID, normalized email, and configured signals).
- Shows the member record that will be created.
- Creates a canonical member record linked to the source application.
- Allocates a unique, non-recycled member number.
- Activates membership only after the approved action succeeds.
- Creates an invitation/onboarding token; it does not silently create a reusable password.
- Records approver, timestamp, and decision note.
- Sends admission/onboarding email if configured.
- Updates queue counts and notifications.

The action must be idempotent: retrying approval cannot create a duplicate member. Reversal uses a suspension/revocation workflow with reason and audit.

### 5.3 Manual path

Authorized officers may correct application fields, approve an authorized exception, or create a member manually when the application flow was legitimately bypassed. Manual creation records source and reason.

## 6. Attendance and participation management

Attendance is a core platform module, not an emergency-only tool. It must cover official club participation: regular and executive meetings, general meetings, classes, training sessions, workshops, seminars, orientations, competitions, project sessions, event duty, official representation, and any custom activity configured by an authorized officer.

### 6.1 Intended outcome

The assigned Attendance In-Charge opens a session, sees its eligible member roster, taps **Present** beside each person who is physically present, and the platform records the actor and server timestamp. The in-charge can search/filter, correct mistakes, and close the register. At finalization, every remaining unmarked roster entry becomes absent automatically. Authorized authorities can override any attendance result later, for any operational reason, with an audit record.

### 6.2 Session workflow

1. Select New attendance session.
2. Choose a configured category (meeting, class, training, workshop, seminar, orientation, competition, project work, event duty, representation, or custom), title, date/time, location, and responsible in-charge.
3. Select the eligible audience: normally the active-member roster, optionally a relevant committee, project team, training batch, or event-specific participant list.
4. Snapshot the eligible roster so later member/profile changes do not rewrite the historical register.
5. Start the session; status becomes open.
6. Show an alphabetically sorted mobile-first roster with a large Present action, search, and filters.
7. Each tap saves a present record with server timestamp, actor, session, and member.
8. Show Present / Unmarked / Absent / Late / Excused counts and save state.
9. While open, the in-charge can undo or correct marks when permitted. Every correction is logged.
10. When the in-charge closes the session, the platform previews the number of unmarked entries and then, on explicit finalization, converts all remaining unmarked entries to absent in one server-side operation.
11. An authorized authority can override any mark, including after closure, with a reason. Reopening is a separately permissioned and audited action.
12. Reports and each member's own attendance history update from the committed register.

### 6.3 Attendance statuses

- unmarked — no decision yet.
- present — marked present.
- late — present after a configured threshold or manually marked late.
- absent — not present when finalized.
- excused — absence accepted under club policy.

Unmarked remains distinct from absent while a session is open. At finalization, all entries still unmarked become absent automatically. The finalization summary shows how many entries were converted. Later authorized overrides remain possible and auditable.

### 6.4 Attendance interface requirements

- Phone-first, large tap targets, high contrast.
- Session name, date/time, in-charge, and open/closed state visible.
- Search by name or student/member ID.
- Filters by department, year, or member group.
- Present only / Unmarked only / Exceptions quick filters.
- Sticky progress summary and visible save state.
- Optimistic UI only when failure is recoverable and clearly indicated.
- Unique session/member constraint prevents duplicates.
- Disable close/destructive actions while a write is pending.
- Undo recent marks while session is open.
- CSV export and printable register for normal reporting and continuity.
- Offline state must be explicit; Phase 1 must not pretend unsaved marks have been committed.

### 6.5 Corrections and overrides

An officer with attendance.override can change present/absent/late/excused at any time, including after closure, with a reason. The Platform Owner, President, and Vice President have this authority by default. Authorized officers may correct a result for any operational reason; the system preserves old/new status, actor, timestamp, and reason. The original action remains in history. Reopening a session is a separate permissioned and audited action.

### 6.6 Attendance acceptance criteria

- Only active members are included by default.
- Session uses a stable roster snapshot; future membership changes do not rewrite history.
- One effective attendance status per session/member.
- Successful Present tap records member, session, actor, and server timestamp.
- Refresh does not lose saved marks.
- Repeated requests do not create duplicates.
- UI distinguishes saved, saving, and failed.
- Closing shows preview and deliberate confirmation.
- Post-close correction requires permission and reason.
- Direct unauthorized API calls cannot read or mutate attendance.
- Final report can be reconstructed from records and audit history.

## 7. Member accounts and Digital ID

### 7.1 Account onboarding

- Officers/admins are invite-only.
- A member account becomes eligible only after final admission.
- Invitation goes to verified email, is single-use, and expires.
- Email/password supported.
- Google sign-in optional; account linking must verify ownership and must not let a random student claim a member record.
- Passkeys optional later.
- Require password reset, email verification, session revocation, and account disablement.
- Members see only fields explicitly allowed by policy.

### 7.2 Digital membership ID

- Unique, non-recycled member number and public random verification token.
- Shows club identity, member number, name, department/session, membership status, optional photo.
- QR opens a minimal verification page.
- Never expose phone, address, DOB, guardian details, document scans, or attendance history.
- Lost/reissued IDs are auditable.
- Suspended/disabled membership shows invalid on verification.

### 7.3 Member directory and work hub

Provide a searchable directory available only to authenticated active members and authorized officers. It is not an anonymous public directory. Default member-visible fields may include display name, member number, department/session, interests or skills, committee/team membership, and profile photo. Contact details are separately controlled by member privacy settings; phone numbers, private email addresses, date of birth, blood group, home address, guardian information, identity-document scans, and attendance history are never exposed in the directory.

The member portal should be a place where members can actually do club work, not merely view a profile. Over time it should include:
- Personal dashboard with assigned duties, deadlines, upcoming sessions, and notices.
- Committee/team and project workspaces.
- Assigned tasks, status updates, comments or progress notes, and submission links.
- Event and workshop participation/volunteer sign-ups.
- Meeting agendas and approved minutes for the member's permitted scope.
- Requests and submissions such as equipment/resource requests, activity reports, and absence explanations.
- Personal attendance history and Digital ID.

Members can discover other members and collaborate within the permissions of their committee, project, and event assignments. Confidential office records and private member information remain restricted.

## 8. Public website and CMS

### 8.1 Public pages

Migrate current landing page content into the unified app as the initial CMS-managed pages. Preserve the club identity, logo, focus areas, and factual copy; make navigation, content, and notices manageable in the admin workspace.

### 8.2 Visual editor

Recommended editor: Puck, embedded in the admin app with a controlled club component registry.

Capabilities:
- Drag/drop sections and blocks.
- Reorder, duplicate, hide, delete.
- Nested layouts and responsive preview.
- Editable typography, spacing, images, buttons, cards, stats, links.
- Club-branded templates and reusable sections.
- Draft, review, publish, scheduled publish, rollback.
- Page history with author, timestamp, revision notes.
- Preview before publication.
- Save validated structured JSON in D1.

Editors cannot inject arbitrary JavaScript, read private data, or bypass rendering rules.

**Publication authority:** The Platform Owner, President, and Vice President may publish or schedule CMS changes directly. Other authorized roles may design pages, edit content, manage approved assets, prepare drafts, and submit them for approval, but they cannot publish or schedule public changes. The final release remains an executive/owner approval action.

### 8.3 Developer / code override mode

For trusted technical administrators:
- Constrained custom CSS, registered components, or approved page fragments.
- Preview in an isolated route/frame.
- Validate component names, schemas, CSS rules, and size.
- Do not evaluate arbitrary scripts or untrusted code from D1.
- Version and audit every override.
- Provide **Generate AI implementation prompt** and **Copy prompt**.

Generated prompt includes target page/component, component contracts, design tokens, breakpoints, route/data conventions, accessibility/security requirements, allowed/forbidden files, test expectations, and acceptance checklist. This helps admins use AI coding agents without turning CMS into arbitrary-code execution.

## 9. Notices and notifications

### Notice types
- Public notice/article.
- Important announcement banner.
- Time-limited popup/modal.
- Member-only notice.
- Officer-only operational notice.
- Event reminder.
- System announcement.

### Notice controls
- Draft, review, publish, schedule, expire, archive.
- Priority and audience targeting.
- Start/end time and timezone.
- Optional required acknowledgement.
- Popup frequency and dismissal persistence.
- Attachments and safe links.
- Author, approver, version history.

### Notification delivery
Start with in-app notifications and Resend email. Delivery must be queued/retryable/deduplicated. Web push and messaging integrations can come later with consent and delivery policy. Publishing a notice and successfully delivering an email are separate states.

## 10. Official office and governance modules

Introduce these after identity, member, permission, and audit foundations are stable.

### Office registry
- Current/historical committee, officers, positions, advisors, appointment/election dates, terms, acting roles, vacancies.
- Committee/department membership, delegation, handover checklist.
- Public directory fields controlled separately from private contact details.

### Meetings and resolutions
- Calendar, agenda, attendance, minutes, decisions, action items.
- Resolution numbering and status.
- Draft/review/approval workflow.
- Responsible officer and due date.
- Attach approved minutes/resolutions to official record registry.

### Document registry
- Letters, circulars, applications, minutes, resolutions, approvals, templates.
- Document number, category, owner, classification, status, date, version, retention.
- Restricted access, immutable version/access history, PDF/print outputs.

### Projects, activities, resources
- Events, workshops, training batches, competitions, project teams.
- Task owner, status, deadline, activity log.
- Equipment/inventory register and checkout/return.
- Room, projector, lab, resource booking requests if college policy permits.
- Member participation history.

### Finance (later, policy-approved)
- Budget proposals, approvals, income/expense records, receipts, period reports.
- Separate preparer and approver.
- Immutable ledger corrections (reversals rather than silent edits).
- No payment gateway or collection of financial credentials in the initial platform.

## 11. Reporting and exports

Initial reports:
- Active members by department/session.
- Applications by state/date.
- Attendance by session and member.
- Attendance percentage by period.
- Late/absent/excused summaries.
- Officer/activity overview.

CSV and printable/PDF-ready exports must respect permissions and filters. Neutralize formula-like CSV values to prevent spreadsheet formula injection. Sensitive exports should be audited and optionally require confirmation. Do not include private document blobs in general exports.

## 12. User experience and design system

### Brand direction

Retain the recognizable burgundy/gold identity, refined into one system:
- Primary burgundy based on #7f0206.
- Warm gold accent based on #b8862e.
- Warm off-white/white surfaces.
- Near-black text and clear muted hierarchy.
- Accessible semantic success/warning/danger/neutral tokens.
- Inter for interface/body, Space Grotesk for selected headings, IBM Plex Mono for identifiers/technical metadata.

Do not keep separate visual systems for landing, form, and admin.

### Shared tokens

One source of truth for color roles, semantic states, fonts, type scale, spacing, breakpoints, widths, borders, radius, elevation, focus rings, motion, buttons, fields, tables, badges, dialogs, alerts, and toasts.

### Interaction model

- Public pages: editorial, attractive, fast, readable.
- Member portal: small number of clear actions.
- Admin: desktop sidebar with grouped modules; responsive mobile navigation.
- Attendance: dedicated distraction-free working view.
- Progressive disclosure, meaningful empty states, clear confirmations, undo.
- Avoid modal-heavy workflows and dense phone tables.
- Keyboard navigation, screen reader support, reduced motion, readable contrast.
- English first, Bangla localization path.

## 13. Security, privacy, and operational requirements

### Protected data
Treat DOB, blood group, phone, address, guardian details, ID scans, application notes, attendance history, private officer contacts, and internal documents as private by default.

### Required controls
- Server-side auth and authorization.
- Individual accounts; no shared officer password.
- Permission checks on every protected route/action.
- Secure HttpOnly/SameSite cookies and HTTPS.
- CSRF/origin protection appropriate to framework.
- Rate limits for login, registration, invites, and email sends.
- Input validation, max lengths, file type/size validation.
- Prepared SQL statements.
- Session revocation and account deactivation.
- Append-only audit events.
- Soft-delete/archive and retention; hard delete limited to approved cleanup.
- Secrets in Cloudflare/GitHub secret stores only.
- Dependency/security scanning.
- No real student data in CI fixtures, preview deployments, or artifacts.

### D1 image storage

The user prefers D1 over R2 due payment verification constraints. Support constrained D1 media storage with strict limits:
- Store binary data separately from member/application rows, one asset per media row.
- Store MIME type, byte size, checksum, owner, classification, retention.
- Compress and resize before upload; enforce server-side limits.
- Validate actual file signatures.
- Private document routes require permission and private caching.
- Delete ID-document scans after verification/retention expiry where policy permits.
- Keep public decorative/club assets in repository static assets where appropriate.
- Track storage and warn before limits become critical.

Cloudflare's current D1 Free limits include 500 MB per database, 5 GB total account storage, a 2 MB maximum row/string/BLOB size, and 7-day Time Travel. D1 suits small constrained images, not an unlimited media archive. Revisit storage if growth requires it. Current limits are documented in ARCHITECTURE.md.

### Recovery
- Back up/export current D1 and verify counts/media retrieval before migration.
- Use ordered incremental migrations only.
- Test on sanitized copy and representative rows.
- Record migration version/checksum and deploy commit.
- Document rollback/forward-fix; test restore.
- Never put student PII into public CI artifacts.

## 14. Architecture and technology requirements

See ARCHITECTURE.md for complete decisions.

- Canonical repo: nhprince/GSSC-IT-CLUB.
- Cloudflare Workers + Static Assets.
- React Router v8 SSR, React, TypeScript, Cloudflare Vite plugin.
- D1 as primary relational database.
- Better Auth for authentication; club-owned RBAC tables for authority.
- Puck for constrained visual CMS.
- GitHub Actions as authoritative CI/CD.
- Wrangler deploys one Worker to the existing main domain.

Keep GSSC-IT-CLUB-REG read-only during transition; archive only after migration/cutover sign-off.

## 15. Non-functional requirements

| Area | Requirement |
|---|---|
| Availability | Graceful handling of service/network failure; no false success |
| Performance | Fast public rendering; paginate and index operations data |
| Consistency | Idempotent writes and uniqueness constraints |
| Security | Least privilege, server-side RBAC, audit, private-by-default |
| Usability | Attendance works on ordinary mobile browser |
| Accessibility | WCAG 2.2 AA target for core workflows |
| Maintainability | Strict TypeScript, modular domains, tests, documented decisions |
| Observability | Structured logs, request IDs, deployment health checks |
| Portability | Own source, schema, page content, and media metadata |
| Cost | Quotas monitored; no unbounded image storage/background jobs |

## 16. Release priorities

### P0 — Unified platform foundation
- Canonical repository and Cloudflare Workers application skeleton.
- Shared design system and accessible UI primitives.
- Safe D1 environment setup, migration approach, and tested backup/restore plan.
- Strict TypeScript, automated tests, isolated previews, and guarded GitHub Actions CI/CD.

### P1 — Identity, executive authority, and audit
- Individual accounts and session lifecycle.
- Permanent Platform Owner bootstrap.
- President and Vice President executive assignments.
- Flexible, scoped, time-bounded RBAC and permission delegation.
- Append-only audit-event foundation and permission tests.

### P2 — Canonical roster and member work hub
- Canonical active-member roster backed by club_members.
- Reviewed manual/CSV roster bootstrap; never infer membership from legacy registration submissions.
- Member invitations and authenticated accounts.
- Members-only directory with privacy controls.
- Committee/project workspaces, tasks, event sign-ups, and member requests.

### P3 — Attendance and participation management
- Attendance sessions for meetings, classes, workshops, training, competitions, project work, and all official events.
- One-tap present, autosave, search/filter, and roster snapshots.
- At finalization, unmarked entries become absent; authorized authorities can override for any reason with an audit record.
- Attendance summary, CSV/print register, and member attendance history.

### P4 — Membership lifecycle and application migration
- Application review queue.
- Receipt email separated from admission decision.
- President/VP final approval by default, with explicit permission delegation.
- Approve & activate workflow, member number, invitation, profile, Digital ID, and QR.
- Safe legacy application and photo migration.
- Officer roster and terms.

### P5 — Unified public website, CMS, and notices
- Unified public site and registration.
- Puck CMS, reusable blocks, revisions, preview, review, executive/owner publish, and rollback.
- Notices, popups, banners, scheduled publishing, and notifications.
- AI implementation prompt generator for trusted development workflows.

### P6 — Office operations
- Meeting records, minutes, resolutions, action items.
- Official document registry and templates.
- Events, workshops, committees, projects/tasks.
- Reports, controlled exports, retention, and audit search.

### P7 — Advanced systems
- Optional passkeys.
- PWA/offline attendance queue with explicit sync/conflict handling.
- QR check-in as supplement, not sole attendance mechanism.
- Web push.
- Resource/equipment booking.
- Finance module after approval controls.
- Bangla localization, analytics, and calendar integrations.

## 17. First attendance release acceptance criteria

The attendance module is ready for operational use when:
1. Authorized in-charge opens a session quickly.
2. Active roster loads on ordinary mobile browser.
3. Present mark saves with server timestamp and actor.
4. Search works without full page reload.
5. Refresh preserves saved marks.
6. Retries do not create duplicates.
7. Closing shows the unmarked count and, on finalization, records all remaining unmarked members as absent.
8. Corrections require permission and reason.
9. Final register can be viewed, printed, exported.
10. Unauthorized user cannot read or mutate attendance.
11. Tests gate production deployment.
12. Existing applications/photos remain intact.

## 18. Confirmed governance decisions

The following are accepted product decisions and are no longer open questions:

1. **Executive authority:** The President and Vice President are the highest club administrators and both have final authority over club operations and membership decisions.
2. **Developer/platform authority:** The founder/developer-owner account is a permanent Platform Owner with full technical and administrative control, independent of elected office terms. The current Vice President also holds this root platform role.
3. **Flexible permissions:** The Platform Owner can grant or revoke any permission for any user. The President and Vice President can assign delegated club permissions. Grants can be granular, scoped, time-limited, and revoked.
4. **Attendance scope:** Attendance covers all official club meetings, classes, training, workshops, competitions, project work, events, and custom activities.
5. **Attendance finalization:** When a session is finalized, every remaining unmarked roster entry becomes absent. Authorized authorities may override a mark for any operational reason, with a mandatory audit reason.
6. **CMS publication:** The Platform Owner, President, and Vice President may publish directly. Other CMS-enabled users may create and edit drafts but cannot publish or schedule public changes.
7. **Member directory/workspace:** Active members may access a members-only directory and use their portal for assigned tasks, committee/project work, event sign-ups, submissions, and permitted internal resources. Sensitive personal information is excluded by default.
8. **Delivery approach:** There is no emergency deadline. Build the complete platform deliberately, in small tested phases, while preserving the current live systems until migration and cutover are verified.

Detailed authority and access-control rules are recorded in [GOVERNANCE-DECISIONS.md](./GOVERNANCE-DECISIONS.md).


---

## 20. Member polls and decision-making

The platform includes a first-class poll and member consultation module. Polls may be used to gather opinions, choose between proposals, select event preferences, and support club decisions. A poll is not automatically a constitutional vote or a binding resolution; each poll must declare its purpose and decision class.

### 20.1 Creation, approval, and publication

- Users with `polls.create` may prepare a poll with a title, neutral description, question, options, eligibility audience, opening/closing time, visibility, and result-release policy.
- Every poll must be approved by the President or Vice President before publication. The Platform Owner may administer the module and grant/revoke permissions; the executive approval requirement remains the default club publication workflow unless formally changed.
- An approver may approve, return for edits, or reject a draft. Approval records approver, timestamp, and the exact approved revision. Any material change after approval invalidates approval and requires re-approval.
- An approved poll can be published to the authenticated member feed and/or shared through a signed, revocable public-facing participation URL.
- A share link is only an access route; it does not make a poll public to the internet. Eligibility and authentication rules still apply. For member voting, a recipient must sign in and be an eligible active member.
- Draft, pending approval, scheduled, open, closed, cancelled, and archived states are distinct.

### 20.2 Voting integrity and results

- Default: one vote per eligible member per poll, enforced server-side with a unique constraint and idempotent submission.
- Poll creator chooses single-choice or multi-choice, optional/required response, opening and closing time, whether votes are changeable before close, whether results are visible during voting, and whether the poll is anonymous or named.
- Anonymous mode must separate ballot content from member identity in the data model and UI. The platform may record a minimal eligibility/participation receipt without storing a direct voter-to-choice mapping. Do not promise cryptographic anonymity; privileged database operators may still have infrastructure-level access.
- Named mode records voter and choice, and must be clearly labelled before voting.
- Restrict voting to the selected audience: all active members, a committee, project team, or another permissioned cohort. Applicants and suspended/inactive accounts are excluded unless an explicitly configured policy says otherwise.
- Record poll configuration and revision, eligible audience snapshot or reproducible eligibility rule, vote timestamps, close event, and audit history.
- Results include turnout and option counts/percentages; disclose only what the poll's result policy permits. Export is permissioned and audited.
- A poll may be advisory, preference-gathering, or a formally designated vote. Formal votes require an approved rule for quorum, eligible electorate, tie handling, abstention, and certification before publication.
- Polls cannot silently replace decisions requiring President/VP approval, advisor approval, or constitutional procedure. The result is evidence for a decision unless explicitly designated otherwise.
- Prevent duplicate votes, replay, link leakage, CSRF, automated abuse, and post-close writes. Provide rate limits and clear closing behavior.

### 20.3 Poll interface

- Poll cards appear in the member feed with purpose, closing time, eligibility, and voting status.
- The poll detail page shows the question, options, participation rules, and result visibility.
- Members can open a shared poll link, authenticate, and return to the poll.
- Admins get draft, approval queue, scheduling, audience selection, result, and audit views.

## 21. Application, fee, viva, admission, and account onboarding

Registration is an application, not membership creation. No applicant becomes a member or receives a member account merely by submitting the form or paying a fee.

### 21.1 Configurable application pipeline

The workflow must support configurable stages and branches, with a complete status history:

1. **Submitted:** application is received; send a receipt acknowledgement if enabled.
2. **Under review:** authorized reviewers inspect submitted information and documents.
3. **Fee required / fee pending (optional):** if the club chooses to charge an application/registration fee, issue payment instructions or a provider checkout/reference. Fee amount, due date, waiver, and payment provider are configurable.
4. **Payment verification:** never trust a browser redirect or applicant-uploaded screenshot as proof by itself. Prefer signed provider webhooks/reconciliation; manual verification requires an authorized finance officer, evidence reference, actor, timestamp, and audit entry. Support waived/not-required/refunded states if policy requires.
5. **Viva invited (optional):** authorized officers schedule or record an interview and send a configurable invitation with date, time, venue/meeting details, and instructions.
6. **Viva completed / further review:** store only necessary evaluation notes with strict access controls and retention rules.
7. **Approved or rejected:** final admission decision is made by the President or Vice President by default, or a specifically delegated approver under the permission policy. Approval is a distinct human action.
8. **Onboarding invitation issued:** after final approval, send the account-creation invitation.
9. **Account activated:** applicant follows the invitation and creates credentials; the token is consumed and cannot be reused.

Stages may be skipped when not applicable, but each skip/override records actor and reason. A payment being received does not guarantee admission; an interview invitation is not an admission decision.

### 21.2 Email sequence and applicant communications

Support separately configurable messages for:
- application received;
- fee instructions and payment receipt/verification;
- viva invitation, reminder, reschedule, and outcome;
- request for additional information;
- admission/selection decision;
- rejection or waitlist where used;
- account creation invitation and onboarding instructions.

The club may choose to send an early acknowledgement/conditional confirmation, then a viva invitation, then a final admission message. Template names and delivery state must not confuse acknowledgement, payment confirmation, selection, admission, and account activation.

### 21.3 Secure account creation link

- Generate a cryptographically random, high-entropy, single-use token; store only a secure hash of it.
- Bind token to the approved application/member record and verified destination email.
- Apply a short configurable expiry, revocation, resend invalidation, and attempt/rate limits.
- Consume token atomically when the account is created; concurrent/replayed requests must not create duplicate accounts.
- Do not place passwords or personal data in the URL. Use HTTPS, no third-party analytics on the token page, and a restrictive referrer policy.
- Require email verification and account recovery. The invitation grants account activation only; permissions derive from the canonical member record and server-side assignments.
- Record invitation issue, resend, revoke, expiry, and redemption events without storing the raw token.

### 21.4 Fee-provider boundaries

Payment collection is an optional module, subject to club policy, legal/college approval, provider availability, and finance controls. Keep payment records separate from admission status. Use provider adapters and verified webhooks; never store card/bank credentials. Provide manual cash/bank/mobile-financial-service reconciliation only with receipt/reference, dual review if required by policy, and audit history. Do not enable collection until the treasurer/advisors approve the process.

## 22. Communications: templates, outbound email, inbound correspondence, and internal messaging

Communications should be a platform-wide service used by applications, polls, notices, onboarding, attendance reminders, and official office workflows.

### 22.1 CMS-managed email templates

- Provide a dedicated Email Templates workspace integrated with the CMS design system, but separate from public page publishing.
- Authorized editors may create and edit drafts using safe variables, reusable branded headers/footers, Bangla/English content, plain-text fallback, preview, and test-send.
- Templates support named variables with schema validation and escaping (e.g. recipient name, application reference, viva details, invitation URL, event title). Missing/unknown variables block publication.
- President/VP/Platform Owner approval is required before a template becomes active for official transactional or mass communication. Editors cannot publish templates merely because they can edit public pages.
- Template revisions are versioned. Sent messages retain the exact template revision and rendered content metadata needed for audit, subject to privacy/retention policy.
- Prevent arbitrary HTML/script execution, header injection, unsafe links, and accidental exposure of private fields. Provide audience confirmation, preview, rate limits, unsubscribe/preference handling where legally/policy appropriate, and a test mode that cannot accidentally mail the full membership.

### 22.2 Outbound provider abstraction

- Build a provider adapter interface so Resend is one provider, not a hard-coded platform dependency.
- Support multiple configured provider accounts/API keys, sender identities, priority/failover, health status, per-provider rate limits, and routing rules.
- Secrets are encrypted/managed as deployment secrets or a dedicated secret store; never stored as plaintext in D1, returned to the browser, committed to Git, or shown after initial entry.
- Use an outbox/queue pattern with unique message IDs, idempotency keys, delivery attempts, provider response IDs, retry/backoff, bounce/complaint/suppression handling, and dead-letter review.
- Failover must avoid duplicate sends: only retry safely when provider acceptance is known or idempotency can be guaranteed. Track each attempt and final delivery state.
- Separate transactional, operational, and optional bulk communications; apply consent/preferences and rate controls.
- Email sending must be auditable without exposing message contents to users lacking correspondence access.

### 22.3 Inbound official email and mail-client scope

A full send-and-receive mail client is a distinct capability, not an automatic consequence of adding Resend. The architecture may provide a unified correspondence inbox for official domain addresses, but inbound support requires a provider with inbound routing/webhooks or a mail service that exposes mailbox APIs.

- Phase 1 of communications is outbound transactional/operational email and delivery tracking.
- A later inbound integration may receive messages through Cloudflare Email Routing/Email Workers or a compatible provider, validate source/webhook authenticity, normalize messages, and store message metadata/body/media under strict limits.
- Support multiple official aliases/mailboxes only after domain ownership, routing, mailbox ownership, retention, and access policy are verified.
- A correspondence console may support shared inboxes, assignment, labels, internal notes, reply/forward, attachments, and audit history. It is not intended to replace a full Gmail/Outlook IMAP/SMTP client unless a provider integration explicitly supports those capabilities.
- Keep inbound email bodies and attachments out of D1 where practical; use bounded object storage or provider-hosted message storage. Enforce attachment type/size limits and malware scanning where available.
- Email access is permissioned by mailbox/team; sensitive messages are not automatically visible to every member.

### 22.4 Internal member messaging

- Add authenticated member-to-member and group conversations, plus announcement/discussion channels for committees, projects, and events.
- Membership and channel access derive from current active-member status and scoped permissions.
- Support message delivery/read state, edit/delete policy, attachments under strict limits, reporting/moderation, mute/notification preferences, and message search within authorized scopes.
- Official announcements remain distinct from ordinary chat and use approval/publishing rules.
- Audit moderation and administrative access; do not make every private conversation visible to all officers by default.
- Define retention, export, legal/college oversight, abuse-reporting, and account-termination behavior before enabling messaging.
- Use pagination and bounded history; store large media outside D1. Avoid building real-time presence or elaborate chat features before core workflows are stable.

## 23. Data lifecycle, cleanup, and storage capacity management

The platform must actively manage D1 usage and media growth. No system can guarantee storage will never fill, so provide quotas, monitoring, early warnings, bounded uploads, and tested cleanup rather than promising unlimited capacity.

### 23.1 Storage principles

- D1 stores structured operational records and small metadata, not large photo/document/message attachment blobs.
- Keep media in a separately provisioned storage provider only after account/payment constraints are verified; if object storage is unavailable, enforce strict size/count limits and do not silently move base64 blobs into D1.
- Apply per-file, per-user, per-module, and total-storage limits; validate MIME type and actual file signature, not just filename.
- Use pagination and retention indexes; avoid unbounded queries and storing duplicated rendered data.
- Monitor D1 database size/limits, row counts, query latency, media usage, email outbox backlog, and cleanup failures. Provide threshold alerts and an admin storage dashboard.

### 23.2 Safe cleanup and retention

- Add a dry-run cleanup dashboard showing candidate records, estimated bytes, retention rule, and impact before execution.
- Automatically expire disposable data such as stale login/reset tokens, consumed/expired invitations, abandoned upload sessions, temporary exports, preview artifacts, and expired rate-limit/idempotency records after their required window.
- Remove orphaned media only after a grace period and a verified reference scan.
- Archive or minimize old application documents/photos only under a written retention policy and after any admission/appeal/college requirements are satisfied.
- Never automatically purge active member records, official decisions/resolutions, financial evidence, attendance history, required correspondence, or audit events simply to reclaim space.
- Keep append-only audit records in the primary operational store or a separately secured archive; cleanup must not rewrite history.
- For records eligible for deletion, use a staged workflow: dry run, approval by authorized authority, backup/export where required, deletion job, result report, and audit event.
- Support retention holds and legal/college holds that block deletion.
- Cleanup jobs are idempotent, resumable, rate-limited, observable, and safe under partial failure. Provide a manual export/backup and restore procedure.
- Do not delete a member's account or official records merely because they are inactive; follow membership lifecycle and retention policy.

### 23.3 Operational acceptance criteria

- Storage usage and configured thresholds are visible to authorized administrators.
- Uploads are rejected before exceeding configured limits.
- Every cleanup run has a dry-run preview, actor, scope, counts, outcome, and audit record.
- A failed cleanup can resume without deleting unrelated records.
- Orphan-media deletion requires a grace period and a confirmed absence of references.
- No production cleanup or retention schedule is enabled until retention periods and authority are approved.

## 24. Expanded product route map

Proposed additions (route names may change during implementation):
- `/portal/polls` and `/poll/:shareId` — member feed and shareable eligible poll participation.
- `/admin/polls` — draft, executive approval, scheduling, results, and audit.
- `/admin/communications/templates` — email template drafts and approval.
- `/admin/communications/outbox` — delivery queue, provider status, retries, suppression.
- `/admin/communications/inbox` — optional shared inbound correspondence console.
- `/portal/messages` — internal conversations and authorized channels.
- `/admin/storage` — usage, quotas, retention candidates, dry-run cleanup, and job history.
- `/admin/applications/:id` — staged review, optional fee, optional viva, final decision, and onboarding invitation.

## 25. Expanded acceptance checklist

- [ ] Polls require President/VP approval before publication; approval binds to an immutable revision.
- [ ] Only eligible authenticated members can vote; duplicate/replayed votes are rejected.
- [ ] Poll result visibility, anonymity mode, and decision class are explicit.
- [ ] Application submission, fee verification, viva, admission, and account activation are separate states.
- [ ] Only final admission can trigger a single-use, expiring account invitation.
- [ ] Email templates are versioned, previewable, safe, and approved before activation.
- [ ] Outbound providers are abstracted, secrets protected, and retries idempotent.
- [ ] Inbound email is implemented only with a verified receiving/routing provider.
- [ ] Internal messaging respects active membership, scoped access, retention, and moderation.
- [ ] Storage quotas and usage monitoring exist before media-heavy features are enabled.
- [ ] Cleanup is dry-run-first, auditable, retention-aware, and never purges protected official records.
