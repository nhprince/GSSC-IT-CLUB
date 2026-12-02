import {
  Form,
  isRouteErrorResponse,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useSearchParams,
} from "react-router";
import type { Route } from "./+types/admin.member-detail";

import { cloudflareContext } from "../cloudflare";
import { formatClubDateTime } from "../lib/attendance.format";
import { getMemberAttendanceHistory } from "../lib/attendance.server";
import { AuthorizationError, hasPermission } from "../lib/authorization.server";
import {
  getManagedMemberDetail,
  type ManagedMemberDetail,
} from "../lib/member-queries.server";
import {
  changeClubMemberStatus,
  MemberConflictError,
  MemberNotFoundError,
  updateClubMemberProfile,
} from "../lib/members.server";
import {
  MEMBER_STATUSES,
  type MemberStatus,
} from "../lib/members.shared";
import { requireVerifiedUser } from "../lib/require-user.server";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const memberId = params.memberId;

  if (!memberId) {
    throw new Response("The requested member record does not exist.", {
      status: 404,
      statusText: "Member not found",
      headers: { "Cache-Control": "no-store" },
    });
  }

  let member: ManagedMemberDetail;
  try {
    member = await getManagedMemberDetail(env.DB, userId, memberId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to view this member record.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof MemberNotFoundError) {
      throw new Response("The requested member record does not exist.", {
        status: 404,
        statusText: "Member not found",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  const attendance = (await hasPermission(env.DB, userId, "attendance.read"))
    ? await getMemberAttendanceHistory(env.DB, userId, memberId, 25)
    : null;

  return { ...member, attendance };
}


export async function action({ request, params, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const memberId = params.memberId;

  if (!memberId) {
    throw new Response("The requested member record does not exist.", {
      status: 404,
      statusText: "Member not found",
      headers: { "Cache-Control": "no-store" },
    });
  }

  const formData = await request.formData();
  if (formData.get("_intent") === "update-profile") {
    const text = (key: string) => {
      const value = formData.get(key);
      return typeof value === "string" ? value : "";
    };
    try {
      await updateClubMemberProfile(env.DB, userId, memberId, {
        displayName: text("displayName"),
        department: text("department"),
        academicSession: text("academicSession"),
        reason: text("reason"),
        expectedUpdatedAt: text("expectedUpdatedAt"),
      });
      return redirect(`/admin/members/${encodeURIComponent(memberId)}?profile-updated=1`);
    } catch (error) {
      if (error instanceof AuthorizationError) {
        throw new Response("You do not have permission to edit member records.", {
          status: 403,
          statusText: "Restricted area",
          headers: { "Cache-Control": "no-store" },
        });
      }
      if (error instanceof MemberNotFoundError) {
        throw new Response("The requested member record does not exist.", {
          status: 404,
          statusText: "Member not found",
          headers: { "Cache-Control": "no-store" },
        });
      }
      if (error instanceof MemberConflictError) {
        return { profileError: error.message };
      }
      return {
        profileError:
          error instanceof Error && /must (contain|not exceed)/.test(error.message)
            ? error.message
            : "The profile could not be updated. Reload the record and try again.",
      };
    }
  }

  if (formData.get("_intent") !== "change-status") {
    throw new Response("Unsupported member action.", {
      status: 400,
      statusText: "Invalid member action",
      headers: { "Cache-Control": "no-store" },
    });
  }

  const requestedStatus = formData.get("membershipStatus");
  const reason = formData.get("reason");
  if (
    typeof requestedStatus !== "string" ||
    !(MEMBER_STATUSES as readonly string[]).includes(requestedStatus) ||
    typeof reason !== "string" ||
    !reason.trim() ||
    reason.trim().length > 500
  ) {
    return {
      statusError: "Choose a valid status and provide a reason of 1–500 characters.",
    };
  }

  try {
    await changeClubMemberStatus(env.DB, userId, memberId, {
      membershipStatus: requestedStatus as MemberStatus,
      reason: reason.trim(),
    });
    return redirect(`/admin/members/${encodeURIComponent(memberId)}?status-updated=1`);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to change membership status.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof MemberNotFoundError) {
      throw new Response("The requested member record does not exist.", {
        status: 404,
        statusText: "Member not found",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof MemberConflictError) {
      return { statusError: error.message };
    }
    return {
      statusError: "The membership status could not be changed. Reload the record and try again.",
    };
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Member record · GSSC IT Club" }];
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export default function AdminMemberDetail() {
  const member = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const [searchParams] = useSearchParams();
  const notice = searchParams.has("profile-updated")
    ? "Profile details saved and audited."
    : searchParams.has("status-updated")
      ? "Membership status updated and audited."
      : null;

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
        <span>{member.member_number}</span>
      </div>

      {notice ? (
        <div
          role="status"
          style={{
            padding: "12px 14px",
            marginBottom: 18,
            border: "1px solid #bfdcc9",
            borderRadius: 8,
            background: "#eff8f2",
            color: "#24593a",
            fontSize: 12,
            lineHeight: 1.6,
          }}
        >
          {notice}
        </div>
      ) : null}

      <section className="admin-page-heading member-detail-heading">
        <div>
          <p className="eyebrow">CANONICAL MEMBER RECORD</p>
          <h1>{member.display_name}</h1>
          <p>{member.member_number}</p>
        </div>
        <span className={`member-status status-${member.membership_status}`}>
          {member.membership_status}
        </span>
      </section>

      <section className="member-detail-grid">
        <article className="admin-panel">
          <p className="eyebrow">MEMBERSHIP INFORMATION</p>
          <h2>Record overview</h2>
          <dl className="member-detail-list">
            <div>
              <dt>Member number</dt>
              <dd>{member.member_number}</dd>
            </div>
            <div>
              <dt>Department</dt>
              <dd>{member.department ?? "Not set"}</dd>
            </div>
            <div>
              <dt>Academic session</dt>
              <dd>{member.academic_session ?? "Not set"}</dd>
            </div>
            <div>
              <dt>Joined</dt>
              <dd>{formatDate(member.joined_at)}</dd>
            </div>
            <div>
              <dt>Current status since</dt>
              <dd>{formatDate(member.status_changed_at)}</dd>
            </div>
            <div>
              <dt>Last record update</dt>
              <dd>{formatDate(member.updated_at)}</dd>
            </div>
          </dl>
        </article>

        <article className="admin-panel">
          <p className="eyebrow">SOURCE AND PROVENANCE</p>
          <h2>Record origin</h2>
          <dl className="member-detail-list">
            <div>
              <dt>Source type</dt>
              <dd>{member.source_type}</dd>
            </div>
            <div>
              <dt>Source reference</dt>
              <dd>{member.source_reference ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Import batch</dt>
              <dd>{member.source_batch_id ?? "Not applicable"}</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{formatDate(member.created_at)}</dd>
            </div>
          </dl>
          <div className="member-creation-reason">
            <span>Creation reason</span>
            <p>{member.creation_reason}</p>
          </div>
        </article>
      </section>

      <section className="admin-panel member-status-action-panel">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">PROFILE</p>
            <h2>Edit profile details</h2>
          </div>
        </div>
        <p className="admin-muted">
          Member number, join date, source and status cannot be edited here. Every edit is audited
          with its reason; the audit record lists the changed fields only.
        </p>
        {actionData && "profileError" in actionData && actionData.profileError ? (
          <div className="form-error" role="alert">{actionData.profileError}</div>
        ) : null}
        <Form method="post" className="member-status-form">
          <input type="hidden" name="_intent" value="update-profile" />
          <input type="hidden" name="expectedUpdatedAt" value={member.updated_at} />
          <label>
            <span>Display name</span>
            <input name="displayName" defaultValue={member.display_name} required maxLength={120} />
          </label>
          <label>
            <span>Department</span>
            <input name="department" defaultValue={member.department ?? ""} maxLength={80} />
          </label>
          <label>
            <span>Academic session</span>
            <input name="academicSession" defaultValue={member.academic_session ?? ""} maxLength={40} />
          </label>
          <label>
            <span>Reason for this edit</span>
            <textarea name="reason" required maxLength={500} rows={2} placeholder="Why is this correction being made?" />
          </label>
          <div className="member-form-actions">
            <button className="button button-primary" type="submit">Save profile changes</button>
          </div>
        </Form>
      </section>

      <section className="admin-panel member-status-action-panel">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">MEMBERSHIP LIFECYCLE</p>
            <h2>Change membership status</h2>
          </div>
        </div>
        <p className="admin-muted">
          Status changes are permanent history events. Provide a clear reason; the previous status will remain in the record.
        </p>
        {actionData?.statusError ? (
          <div className="form-error" role="alert">{actionData.statusError}</div>
        ) : null}
        <Form method="post" className="member-status-form">
          <input type="hidden" name="_intent" value="change-status" />
          <label>
            <span>New status</span>
            <select name="membershipStatus" defaultValue={member.membership_status} required>
              {MEMBER_STATUSES.map((status) => (
                <option key={status} value={status}>{status}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Reason for this change</span>
            <textarea
              name="reason"
              required
              maxLength={500}
              rows={3}
              placeholder="Explain the official reason for changing this membership status."
            />
          </label>
          <div className="member-form-actions">
            <button className="button button-primary" type="submit">
              Record status change
            </button>
          </div>
        </Form>
      </section>

      {member.attendance ? (
        <section className="admin-panel member-history-panel" aria-labelledby="member-attendance-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">PARTICIPATION</p>
              <h2 id="member-attendance-title">Attendance history</h2>
            </div>
            <span className="admin-count">
              {member.attendance.rate === null
                ? "No finalized sessions"
                : `${member.attendance.rate}% attendance`}
            </span>
          </div>
          <p className="admin-muted">
            Present {member.attendance.counts.present} · Late {member.attendance.counts.late} · Absent{" "}
            {member.attendance.counts.absent} · Excused {member.attendance.counts.excused}. The rate covers
            finalized sessions only; excused absences are not counted against the member.
          </p>
          {member.attendance.sessions.length === 0 ? (
            <p className="admin-muted">This member has not been on any session roster yet.</p>
          ) : (
            <ol className="member-history-list">
              {member.attendance.sessions.map((entry) => (
                <li key={entry.session_id}>
                  <span className="member-history-marker" aria-hidden="true" />
                  <div className="member-history-content">
                    <div className="member-history-topline">
                      <strong>
                        <Link to={`/admin/attendance/${encodeURIComponent(entry.session_id)}`}>{entry.title}</Link>
                      </strong>
                      <time dateTime={entry.scheduled_start}>{formatClubDateTime(entry.scheduled_start)}</time>
                    </div>
                    <p>
                      {entry.type_label} · {entry.status}
                      {entry.session_status === "open" ? " (session still open)" : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      <section className="admin-panel member-history-panel">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">APPEND-ONLY LIFECYCLE</p>
            <h2>Status history</h2>
          </div>
          <span className="admin-count">{member.status_history.length} events</span>
        </div>

        {member.status_history.length === 0 ? (
          <p className="admin-muted">No status events are recorded for this member.</p>
        ) : (
          <ol className="member-history-list">
            {member.status_history.map((event) => (
              <li key={event.id}>
                <span className="member-history-marker" aria-hidden="true" />
                <div className="member-history-content">
                  <div className="member-history-topline">
                    <strong>
                      {event.previous_status ?? "Membership created"}
                      {event.previous_status ? " → " : " · "}
                      {event.new_status}
                    </strong>
                    <time dateTime={event.changed_at}>{formatDate(event.changed_at)}</time>
                  </div>
                  <p>{event.reason}</p>
                  <small>
                    {event.change_source}
                    {event.changed_by_name ? ` · ${event.changed_by_name}` : ""}
                  </small>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="admin-bottom-actions">
        <Link className="button button-secondary" to="/admin/members">← Back to roster</Link>
      </div>

      <footer className="footer">
        <span>GSSC IT Club · Restricted membership data</span>
        <span>Record access is audited</span>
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
        : status === 404
          ? "Member not found"
          : "Member record unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "The requested member record could not be loaded."
    : "The requested member record could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · MEMBER OPERATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/admin/members">Return to roster</Link>
    </main>
  );
}
