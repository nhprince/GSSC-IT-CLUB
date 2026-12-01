import {
  Form,
  isRouteErrorResponse,
  Link,
  redirect,
  useActionData,
  useLoaderData,
} from "react-router";
import type { Route } from "./+types/admin.members.new";

import { cloudflareContext } from "../cloudflare";
import {
  AuthorizationError,
  requirePermission,
} from "../lib/authorization.server";
import {
  createManuallyReviewedMember,
  ManualAdmissionConfirmationError,
} from "../lib/member-admin.server";
import { requireVerifiedUser } from "../lib/require-user.server";
import { MEMBER_STATUSES, type MemberStatus } from "../lib/members.server";

function formText(formData: FormData, key: string, maxLength: number, optional = false) {
  const value = formData.get(key);
  if (typeof value !== "string") return optional ? "" : null;
  const normalized = value.trim();
  if (!normalized && optional) return "";
  if (!normalized || normalized.length > maxLength) return null;
  return normalized;
}

function safeCreateError(error: unknown) {
  if (error instanceof ManualAdmissionConfirmationError) return error.message;
  if (error instanceof Error) {
    const safePrefixes = [
      "Reason must contain",
      "Display name must contain",
      "Member number must contain",
      "Member number may contain",
      "Invalid membership status.",
      "Department must not exceed",
      "Academic session must not exceed",
      "Joined date must be",
      "A reason is required",
    ];
    const known = safePrefixes.find((prefix) => error.message.startsWith(prefix));
    if (known) return error.message;
  }
  return "The member record could not be created. Check the member number and try again.";
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    await requirePermission(env.DB, userId, "members.manage");
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to create member records.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  return { availableStatuses: MEMBER_STATUSES };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const formData = await request.formData();

  const memberNumber = formText(formData, "memberNumber", 24);
  const displayName = formText(formData, "displayName", 120);
  const department = formText(formData, "department", 80, true);
  const academicSession = formText(formData, "academicSession", 40, true);
  const joinedAt = formText(formData, "joinedAt", 32, true);
  const sourceReference = formText(formData, "sourceReference", 160, true);
  const reason = formText(formData, "reason", 500);
  const requestedStatus = formText(formData, "membershipStatus", 16);
  const decisionConfirmed = formData.get("decisionConfirmed") === "yes";

  if (!memberNumber || !displayName || !reason || !requestedStatus) {
    return {
      error: "Member number, display name, membership status, and decision reason are required.",
    };
  }

  if (!(MEMBER_STATUSES as readonly string[]).includes(requestedStatus)) {
    return { error: "Choose a valid membership status." };
  }

  try {
    const memberId = await createManuallyReviewedMember(
      env.DB,
      userId,
      {
        memberNumber,
        displayName,
        department,
        academicSession,
        joinedAt: joinedAt || undefined,
        sourceReference: sourceReference || undefined,
        membershipStatus: requestedStatus as MemberStatus,
        reason,
      },
      decisionConfirmed,
    );

    return redirect(`/admin/members/${encodeURIComponent(memberId)}?created=1`);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to create member records.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    return { error: safeCreateError(error) };
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Add member · GSSC IT Club" }];
}

export default function AdminMemberCreate() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  return (
    <main className="shell admin-shell">
      <header className="topbar">
        <Link className="brand" to="/" aria-label="GSSC IT Club platform home">
          <span className="brand-mark">G</span>
          <span className="brand-copy">
            <strong>GSSC IT CLUB</strong>
            <small>Administrative workspace</small>
          </span>
        </Link>
        <span className="admin-access-pill">RESTRICTED · MEMBER OPERATIONS</span>
      </header>

      <div className="admin-breadcrumb">
        <Link to="/admin/members">Member roster</Link>
        <span aria-hidden="true">/</span>
        <span>Add member</span>
      </div>

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">MANUAL MEMBER ENTRY</p>
          <h1>Add a member</h1>
          <p>Create a canonical record only after the club has already recognized the person as a member.</p>
        </div>
      </section>

      <section className="admin-panel member-create-panel">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">MEMBER RECORD</p>
            <h2>Membership information</h2>
          </div>
          <span className="admin-count">Manual source</span>
        </div>

        {actionData?.error ? (
          <div className="form-error" role="alert">{actionData.error}</div>
        ) : null}

        <Form method="post" className="member-admin-form">
          <div className="member-form-grid">
            <label>
              <span>Member number <i>*</i></span>
              <input
                name="memberNumber"
                required
                maxLength={24}
                pattern="[A-Za-z0-9][A-Za-z0-9-]{1,23}"
                placeholder="e.g. GSSC-IT-2026-001"
              />
              <small>Letters, numbers, and hyphens only. Must be unique.</small>
            </label>

            <label>
              <span>Full name <i>*</i></span>
              <input name="displayName" required maxLength={120} autoComplete="off" />
            </label>

            <label>
              <span>Department</span>
              <input name="department" maxLength={80} />
            </label>

            <label>
              <span>Academic session</span>
              <input name="academicSession" maxLength={40} placeholder="e.g. 2025–2026" />
            </label>

            <label>
              <span>Joined date</span>
              <input name="joinedAt" type="date" />
              <small>Leave blank to use the current date.</small>
            </label>

            <label>
              <span>Initial membership status <i>*</i></span>
              <select name="membershipStatus" defaultValue="active" required>
                {loaderData.availableStatuses.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>

            <label className="member-form-wide">
              <span>Decision reference <small>(optional)</small></span>
              <input
                name="sourceReference"
                maxLength={160}
                placeholder="Approved minutes, resolution, or officer record reference"
              />
            </label>

            <label className="member-form-wide">
              <span>Reason for creating this record <i>*</i></span>
              <textarea
                name="reason"
                required
                maxLength={500}
                rows={3}
                placeholder="Briefly describe the official decision or reviewed roster source."
              />
            </label>
          </div>

          <div className="member-decision-confirmation">
            <label>
              <input type="checkbox" name="decisionConfirmed" value="yes" required />
              <span>
                I confirm that the club has already approved or officially recognized this person as a member. This form records that decision; it does not approve an application.
              </span>
            </label>
          </div>

          <div className="member-form-actions">
            <Link className="button button-secondary" to="/admin/members">Cancel</Link>
            <button className="button button-primary" type="submit">Create member record</button>
          </div>
        </Form>
      </section>

      <footer className="footer">
        <span>GSSC IT Club · Restricted membership data</span>
        <span>Creation is recorded in audit history</span>
      </footer>
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const title = status === 401
    ? "Sign in required"
    : status === 403
      ? "Restricted area"
      : status === 503
        ? "Authentication unavailable"
        : "Member form unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "The member form could not be loaded."
    : "The member form could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · MEMBER OPERATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/admin/members">Return to roster</Link>
    </main>
  );
}
