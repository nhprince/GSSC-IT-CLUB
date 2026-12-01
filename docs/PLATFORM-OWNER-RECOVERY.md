# Platform Owner bootstrap and recovery runbook

**Status:** Preview-only implementation; production use is prohibited.  
**Applies to:** The isolated GSSC IT Club platform Worker and preview D1 only.  
**Last reviewed:** 2026-12-01

## 1. Purpose and authority boundary

The Platform Owner is the permanent technical root identity. It is not the club President, Vice President, or an ordinary delegated role.

The bootstrap command is a local operator tool. It is not a Worker route, API endpoint, CI job, or public signup path. Public Better Auth self-registration remains disabled. The command pins itself to the documented GSSC Cloudflare account, the dedicated preview D1 database UUID, and the preview auth origin. It refuses production, a mismatched account, a mismatched D1 binding, or an environment other than `preview`.

No member records, executive assignments, or production resources are created by this tool.

## 2. Required controls before running

- A trusted operator has access to the GSSC Cloudflare account using a scoped API token that can access the preview D1 binding.
- Node.js 22.22.3 or newer and platform dependencies are installed.
- The operator has a verified Resend sender domain and an API key that can send from the configured `EMAIL_FROM`.
- The preview `BETTER_AUTH_SECRET` is available through the approved secret manager. It must be the exact value installed on the preview Worker. If it was lost, rotate it deliberately in both the GitHub repository secret and preview Worker before creating an identity; do not guess or reuse a production secret.
- GitHub repository secrets `RESEND_API_KEY` and `EMAIL_FROM` are configured before relying on Worker-side password recovery. The preview workflow installs them when both are present. The operator CLI also receives these values through the local process environment.
- The operator has reviewed the current authority model and has an approved reason for the initial technical owner assignment.

Do not paste any secret, password, verification URL, or one-time challenge into chat, an issue, source control, or a screenshot. Do not use production identity data in synthetic tests.

## 3. Set local operator environment

Run from the repository's `platform/` directory in a trusted PowerShell terminal. Obtain these values from the organization's approved secret manager; do not put the values themselves in command history.

```powershell
$secure = Read-Host "Cloudflare API token" -AsSecureString
$env:CLOUDFLARE_API_TOKEN = [System.Net.NetworkCredential]::new("", $secure).Password

$env:CLOUDFLARE_ACCOUNT_ID = "89f7e2d36d8ec57f55770ee400685f53"

$secure = Read-Host "Preview Better Auth secret" -AsSecureString
$env:BETTER_AUTH_SECRET = [System.Net.NetworkCredential]::new("", $secure).Password

$secure = Read-Host "Resend API key" -AsSecureString
$env:RESEND_API_KEY = [System.Net.NetworkCredential]::new("", $secure).Password

$env:EMAIL_FROM = "GSSC IT Club <verified-sender@your-verified-domain>"
```

Replace the sender placeholder with the exact sender identity verified in Resend. Do not use that placeholder literally. Close the terminal after the operation so the process environment is discarded.

## 4. Prepare and verify the identity

Install dependencies if needed:

```powershell
npm install
```

Run the operator-only preparation command:

```powershell
npm run owner:bootstrap -- prepare --env preview
```

The tool prompts for the initial email and display name. It creates a Better Auth password credential through the supported sign-up API, with password entry hidden in the terminal, and sends a one-hour email-verification link. If a matching unverified credential account already exists, it resends verification instead. If the account is already verified and has a credential, it makes no identity change.

**This step does not assign Platform Owner authority.** Complete email verification from the mailbox, then rerun `prepare` to confirm readiness.

Email verification and password reset delivery use the configured Resend sender. Password-reset tokens expire after one hour, and password reset revokes existing sessions. Provider delivery must be tested using a non-production test identity before any production activation.

## 5. Issue and consume the one-time challenge

Issue a fresh challenge:

```powershell
npm run owner:bootstrap -- issue-challenge --env preview --operator "Operator full name or approved operator label" --reason "Approved initial GSSC platform bootstrap"
```

The tool generates 256 bits of random challenge material, stores only the SHA-256 digest, records an audit event, and prints the raw challenge once. Its validity is 15 minutes. Store it only in a password manager or transfer it directly to the same trusted operator for immediate use. Do not save it in a terminal transcript or issue comment.

Commit the owner assignment:

```powershell
npm run owner:bootstrap -- commit --env preview --email "verified-owner@example.com" --operator "Operator full name or approved operator label" --reason "Approved initial GSSC platform bootstrap"
```

The challenge is requested through hidden terminal input. The operation verifies the account email and password credential, then uses one D1 batch to:
1. insert the unique `platform_owners` row only if none exists;
2. consume the matching, unexpired, unrevoked challenge; and
3. append an operator-labelled audit event.

The challenge is single-use. Concurrent attempts, a second run, an expired/revoked challenge, an unverified account, a missing credential, or a wrong environment must fail closed. The D1 batch is expected to roll back if any SQL statement aborts.

The supplied operator label is an auditable label entered by the operator; it is not a cryptographically verified Cloudflare human identity. Retain Cloudflare account activity logs as independent infrastructure evidence.

## 6. Post-operation verification

Use read-only queries against the dedicated preview D1 only. Confirm:
- exactly one row exists in `platform_owners`;
- its `user_id` references the intended verified account;
- the challenge has `consumed_at` set and `revoked_at` unset;
- one `platform_owner.bootstrap_completed` audit event exists with the intended operator label;
- no member, applicant, executive, or attendance records were created.

Do not remove or edit the owner row to "test" recovery. Database triggers intentionally reject ordinary updates and deletes.

## 7. Break-glass recovery is separate

Normal President/VP delegation, role grants, password reset, and owner recovery are different procedures.

The current implementation has **no owner-transfer or break-glass command**. If the owner account is lost or compromised:
1. stop new onboarding and administrative changes;
2. preserve Cloudflare account logs, audit events, database exports/backups, and incident timestamps;
3. revoke compromised sessions/credentials through the supported account-recovery path where possible;
4. involve the designated club authority and a separately trusted technical operator;
5. approve a written recovery/transfer plan before any owner-table mutation;
6. require a reviewed, separately tested migration/procedure with independent audit evidence; and
7. verify access, audit integrity, and restore capability before resuming operations.

Never disable the owner-table triggers, manually edit/delete the singleton row, or use ordinary RBAC delegation as a substitute. A tested break-glass transfer procedure is still a production activation blocker and remains tracked separately from this one-time bootstrap implementation.

## 8. Production prohibition

This release only supports `--env preview`, is pinned to the preview account/database/origin, and must not be adapted by changing a flag to reach production. Production requires, at minimum:
- a separately provisioned and backed-up platform D1 database;
- a production-specific auth secret and email configuration;
- a reviewed production bootstrap and break-glass transfer/recovery procedure;
- verified password-reset and session-revocation drills;
- rate limits and abuse protections for verification and reset endpoints;
- role/route enforcement tests, governance/advisor approval, and a rehearsed restore plan.

Until all of those controls are accepted, leave production identity and the legacy registration system untouched.
