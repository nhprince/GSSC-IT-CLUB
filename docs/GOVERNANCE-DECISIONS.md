# GSSC IT Club Platform — Governance and Product Decision Record

**Decision date:** 30 November 2026  
**Status:** User-approved product decisions for implementation  
**Canonical repository:** nhprince/GSSC-IT-CLUB  
**Related documents:** [PRD](./PRD.md) · [Architecture](./ARCHITECTURE.md) · [Roadmap](./ROADMAP.md)

> This document records the product owner's instructions for how the platform should operate. It is an implementation policy record, not a replacement for the club constitution, college rules, or advisor approval. Before the relevant workflows become official, reconcile the operational policy with those governing documents.

---

## 1. Product direction

Build one integrated digital operating platform for GSSC IT Club. It will bring the public website, registration, member accounts, attendance, notices, officer administration, official records, and content management into one application and one controlled data source.

This is a long-term project. There is no emergency attendance deadline and no requirement to rush features into production. Development should proceed in deliberate phases, with tested foundations and safe migrations.

### Approved platform principles

- One canonical GitHub repository: \`nhprince/GSSC-IT-CLUB\`.
- One production application on \`gssc-it-club.stuckstudio.com\`.
- One Cloudflare-hosted backend and D1 source of truth.
- One authentication and authorization model.
- Separate public, member, officer, and confidential-data access.
- Manual override for operationally important functions, with a preserved audit trail.
- Human approval for high-impact organizational decisions.
- Automated CI/CD that blocks deployment when required checks fail.
- Existing live systems remain available until migration and cutover are verified.

## 2. Authority model

The platform must distinguish the permanent technical owner from elected club leadership. Both forms of authority are intentionally supported.

### 2.1 Permanent Platform Owner — founder/developer

The founder/developer-owner account is the permanent technical root account.

**Approved authority:**
- Full access to every platform module and permission.
- Full control over user accounts, role definitions, role assignments, and permission grants/revocations.
- Ability to grant any user any individual permission, bundle, scope, or time-limited role.
- Full system configuration, integrations, deployment configuration, recovery, and audit access.
- Access to confidential operational records when required for platform administration.
- Ability to publish CMS changes.
- Ability to correct/override operational records, subject to audit history.

This role is independent of an elected office or committee term. It does not expire when the developer's Vice President term ends.

The initial deployment should assign this role to the developer-owner account controlled by the current Vice President/developer. This assignment must be bootstrapped through a documented secure process, not by trusting a public signup or browser-submitted role.

**Protection of root ownership:**
- Ordinary administrators cannot remove, demote, suspend, or replace the Platform Owner through normal UI or API actions.
- The Platform Owner can manage all other roles and permissions.
- Ownership transfer or account recovery requires a deliberate break-glass procedure, strong verification, and a permanent audit event.
- Root account changes and use of root privileges are always logged.

### 2.2 President and Vice President — executive administrators

The President and Vice President are the highest club executive administrators.

Both receive full executive permissions by default, including:
- Final authority over club operations and administrative decisions.
- Final membership approval authority.
- Officer, committee, and delegated-role administration.
- Attendance oversight, corrections, and overrides.
- Access to authorized official records and reports.
- Direct CMS publication and scheduling.
- Ability to assign/revoke delegated club permissions for other users, within the platform's policy.

The President and Vice President are peers at the executive permission level for the platform. Their authority should not depend on a single fixed, hard-coded list of allowed actions. The permission system remains configurable.

### 2.3 Relationship between Platform Owner and executive leadership

- The Platform Owner has permanent technical root authority.
- The President and Vice President have executive authority over club operations.
- The Platform Owner role does not silently replace the President/VP's governance decision-making.
- President/VP assignments are tied to official office terms and must retain historical validity.
- The Platform Owner assignment is separately maintained and is not removed as an automatic consequence of an officer-term change.
- Root/system actions and executive/governance actions must be distinguishable in the audit log.

This model preserves the developer's ability to maintain and recover the platform while preserving the club's explicit executive authority structure.

## 3. Flexible role and permission system

Permissions are configurable capabilities, not merely hard-coded job titles.

### 3.1 Permission administration

- The Platform Owner can grant and revoke any permission for any user.
- The President and Vice President can grant and revoke delegated club permissions.
- The interface should make granting, narrowing, expiring, and revoking permissions straightforward.
- Users can hold multiple roles or direct permissions.
- Permissions may be restricted to a module, committee, project, event, or other approved scope.
- Assignments may have start and expiry dates.
- Temporary acting roles and delegation must expire automatically.
- Revoke actions take effect server-side immediately or on the next validated request.
- Every grant, change, and revocation records the actor, recipient, permission, scope, dates, and reason.

### 3.2 Example permission families

- Applications: view, review, request information, recommend, approve, reject.
- Members: view basic profile, view private profile, edit, activate, suspend, archive.
- Attendance: create session, mark attendance, close session, override status, reopen session, export.
- Officers: view, assign, delegate, manage terms.
- CMS: edit draft, review, manage media, publish, schedule, rollback.
- Notices: draft, target audience, publish, schedule, archive.
- Documents: upload, view internal, view confidential, review, approve, archive.
- Projects/work hub: create workspace, assign tasks, update task, manage project members.
- Reports: view, export.
- Security: audit access, role management, system configuration.

### 3.3 Security rule

Every protected operation checks effective permission on the server. Hiding or disabling a button in the frontend is only a usability measure and never a substitute for backend authorization.

The Platform Owner and executive roles are system-managed assignments. They are not ordinary permissions that a CMS editor or other administrator can accidentally grant to themselves.

## 4. Attendance and participation policy

Attendance is a complete operational module covering all official club activities, not only regular meetings.

### 4.1 Supported attendance categories

- Regular club meetings.
- Executive committee meetings.
- General meetings.
- Classes and training sessions.
- Workshops, seminars, and orientations.
- Competitions and official representation.
- Project work sessions.
- Events and event-duty assignments.
- Custom categories configured by authorized officers.

A session can target the full active roster or a relevant committee, project team, training batch, or event-specific participant list.

### 4.2 Default marking workflow

1. An authorized in-charge creates and opens a session.
2. The platform snapshots the eligible roster.
3. The in-charge taps Present beside each person who is physically present.
4. Each successful mark records the session, member, officer, and server timestamp.
5. The register updates its totals and save state.
6. Marks remain editable by appropriately authorized users while the session is open.
7. At finalization, every roster entry still marked Unmarked automatically becomes Absent.
8. The platform records the finalization actor, timestamp, and number of entries converted.

### 4.3 Attendance statuses

- Unmarked — no status has been entered while the register is open.
- Present — present at the activity.
- Late — present after the applicable threshold or manually classified as late.
- Absent — no presence recorded at finalization.
- Excused — absence accepted by an authorized officer under the club's process.

### 4.4 Override and correction

The Platform Owner, President, and Vice President have attendance override authority by default. Other users may receive granular attendance override permissions.

An authorized user may correct a mark for any operational reason, including after a session has been finalized. The platform must not silently rewrite history.

Every correction:
- Requires a human-readable reason.
- Records the previous and new status.
- Records the acting account and server timestamp.
- Preserves the original mark/finalization event.
- Is visible in the record's history to users with audit permission.

Reopening a finalized session is a separate permissioned operation and must also be audited.

### 4.5 Attendance design constraints

- Unmarked is not treated as absent while a session remains open.
- At finalization, all remaining unmarked entries become absent automatically.
- Duplicate actions/retries must not create duplicate attendance records.
- Session roster snapshots preserve the historical eligible population.
- Applicants and rejected applications are not active-member attendance records.
- Network failures must be clearly shown; the interface must never claim an unsaved mark was committed.

## 5. CMS and public publishing policy

The club will have a hybrid visual CMS with structured drag-and-drop page design and a constrained developer override.

### 5.1 Editor roles

Users with CMS editing permissions may:
- Create new page drafts.
- Design pages with approved blocks and layouts.
- Reorder, duplicate, configure, and remove components.
- Manage approved public assets.
- Preview draft changes at desktop/mobile sizes.
- Submit changes for executive/owner publication.
- Use approved constrained customization options.

They cannot publish or schedule public content.

### 5.2 Publication authority

Only the following may publish or schedule public CMS changes:
- Platform Owner.
- President.
- Vice President.

The President and Vice President may publish directly. Other CMS-enabled officers and members can design and prepare content, but the final public release requires executive/owner approval.

This is a deliberate policy boundary. A broad CMS editing permission must not automatically include publication authority.

### 5.3 Revisions and safeguards

- Draft, preview, approval, publish, schedule, archive, and rollback states.
- Versioned content history with author and timestamp.
- Every public release is attributable to the approving publisher.
- No arbitrary JavaScript from D1 is executed on public pages.
- Developer overrides are restricted to approved component/configuration/CSS extension points and pass validation before publication.
- The AI Prompt Generator may prepare implementation prompts for coding agents, but production code changes still go through GitHub review and CI.

## 6. Member directory and work hub

Ordinary active members should have a useful internal directory and a place to carry out their club duties.

### 6.1 Directory visibility

The directory is available to authenticated active members and authorized officers only. It is not a public anonymous directory.

Default member-visible fields may include:
- Display name.
- Member number.
- Department and academic session.
- Skills and interests.
- Committee/project participation.
- Optional profile photo.

Contact visibility is separately controlled by member privacy settings. The directory must not expose private phone numbers, personal email addresses, DOB, blood group, home address, guardian details, ID-document scans, application notes, or attendance history.

### 6.2 Member work capabilities

The portal should progressively support:
- Personal dashboard, upcoming activities, and relevant notices.
- Assigned tasks, responsibilities, deadlines, and progress updates.
- Committee/team and project workspaces.
- Event and workshop volunteer sign-ups.
- Activity reports and project submissions.
- Requests for equipment, resources, or administrative assistance.
- Meeting agendas and approved minutes within permitted scope.
- Personal attendance history and Digital ID.

A member's visibility and actions are scoped to their own record, team, committee, project, or event assignments.

## 7. Membership and admission policy

The platform distinguishes an application from actual club membership.

### 7.1 Lifecycle

Application submitted → review → decision → active membership → optional suspension/resignation/expiry/alumni states.

Email receipt confirmation is a separate delivery event. It must never mean that an applicant has been admitted.

### 7.2 Final decision

The President and Vice President have final membership approval authority by default. Membership officers may review, verify, request information, and recommend. The Platform Owner can grant specific application permissions when needed. Explicitly delegated approval authority is recorded and scoped; President/VP/Platform Owner retain their higher administrative authority.

### 7.3 Activation

An approved application creates one canonical active-member record, a non-recycled member number, and (when appropriate) a single-use member account invitation. Approval is idempotent. Manual creation or exception approval must record the source and reason.

## 8. Manual override policy across the platform

Manual override is expected wherever automated or ordinary workflows can produce an incorrect operational result.

Examples:
- Correct attendance status after finalization.
- Reopen an attendance session.
- Correct an application or member record.
- Correct an officer assignment or term.
- Restore or supersede a CMS revision.
- Correct a notice's audience or publication state.
- Amend a document's status through a controlled revision.

Override is permission-controlled, but users with the appropriate authority may correct a record for any operational reason. Sensitive corrections require a reason and append-only before/after audit history. A correction does not erase the original event.

## 9. Security, privacy, and audit expectations

- Individual accounts; no shared operational administrator password.
- Server-side authorization on every protected route/action.
- Least privilege for ordinary roles; flexible explicit delegation for authorized leadership.
- Confidential records private by default.
- Member directory is authenticated and limited to safe fields.
- Public QR ID verification exposes minimal membership data only.
- Sensitive exports and administrative overrides are auditable.
- Secrets remain in Cloudflare/GitHub secret stores, never in source code or CMS content.
- Production data is not used in CI, preview deployments, or public artifacts.
- Migrations and cutover preserve the existing registration records and photographs.

## 10. Approved delivery approach

There is no emergency deadline. Build the platform step by step through reviewed, testable phases:

1. Unified Worker application, design system, tests, and CI/CD.
2. Individual identity, Platform Owner bootstrap, President/VP executive authority, RBAC, and audit.
3. Canonical active roster, members-only directory, and member work hub.
4. Comprehensive attendance and participation management.
5. Application review and membership lifecycle.
6. Unified public website and registration cutover.
7. Visual CMS, notices, and notifications.
8. Official office, meetings, resolutions, and document registry.
9. Advanced automation, passkeys, PWA/offline support, analytics, localization, and future modules.

Do not disable the existing public site or registration application until the replacement has passed migration, security, functional, and operational checks.

## 11. Items still requiring operational verification

These are not unresolved product preferences; they are implementation prerequisites:

- Verify the live Cloudflare account, D1 binding, custom domain, Worker permissions, and GitHub Actions secrets.
- Back up and reconcile the existing D1 data before migrations.
- Confirm the actual initial Platform Owner account through a secure bootstrap process.
- Confirm the President and Vice President accounts and their current term/authority.
- Obtain an officer-reviewed current active-member roster for initial population.
- Review the permission model and any relevant constitutional/advisor approval requirements before using it as the official authority register.
- Agree on data-retention periods for ID-document photographs and confidential documents.



---

## 12. Additional product decisions — polls, admissions, communications, and data lifecycle

These are approved product-direction decisions for planning and implementation. They remain subject to the college's applicable rules, advisor review, and any formal club policy required before production use.

### 12.1 Member polls
- Authorized users may prepare polls, but publication requires approval by the President or Vice President.
- Approved polls may appear in the authenticated member feed and be distributed using a shareable link.
- A share link does not bypass sign-in or eligibility checks for member-only voting.
- Default voting rule is one vote per eligible active member.
- Polls may be anonymous or named, with the mode and result visibility disclosed before voting.
- Polls are advisory by default. A binding/formal vote needs separately approved electorate, quorum, tie, and certification rules.

### 12.2 Application and admission workflow
- Registration submissions are applications only; applicants are not members.
- The application process supports review, optional registration-fee collection/verification, optional viva/interview, and a distinct final admission decision.
- Payment does not guarantee admission. Viva invitation/completion does not itself grant membership.
- After final approval, the system sends an account-creation invitation through a secure, single-use, expiring link.
- Only successful redemption creates/activates the member account. Applicant, payment, admission, invitation, and account states remain separate and auditable.

### 12.3 Official communications
- Email templates are editable through a dedicated CMS-integrated workspace with versioning, safe variables, preview, and executive/owner approval before activation.
- Outbound email must support provider abstraction, multiple configured provider accounts/keys, delivery tracking, and safe retries/failover. Resend is an initial provider, not a permanent lock-in.
- Receiving official domain email is a separate integration requiring verified inbound routing/mailbox support; it is not assumed to be included with outbound email sending.
- A simple internal messaging system for active members and permissioned groups is part of the product direction. Privacy, moderation, retention, and access boundaries must be designed before launch.

### 12.4 Storage hygiene and cleanup
- The platform must monitor D1/media use, enforce upload quotas, and alert before capacity limits are reached.
- Automated cleanup may expire temporary tokens, abandoned uploads, temporary exports, and confirmed orphan media after a grace period.
- Official records, attendance history, admission decisions, financial evidence, and audit history must not be silently purged to reclaim storage.
- Destructive cleanup is dry-run-first, retention-aware, approved, backed up where required, resumable, and audited.
- No design can guarantee storage will never fill; the goal is controlled growth, early warning, bounded uploads, and safe recovery.

### 12.5 Expanded communications and workflow scope
The member feed, polls, internal messaging, official email, notices, and application communications are separate but coordinated modules. The platform is intended to become the club's digital operating backbone; implementation remains phased and dependency-led rather than one monolithic release.
