import type { ReactNode } from "react";
import {
  Form,
  isRouteErrorResponse,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
  useSearchParams,
} from "react-router";
import type { Route } from "./+types/admin.applications.detail";

import { cloudflareContext } from "../cloudflare";
import { formatClubDateTime } from "../lib/attendance.format";
import {
  addApplicationNote,
  approveApplication,
  ApplicationNotFoundError,
  getApplicationDetail,
  getApprovalPreview,
  isApplicationUserError,
  isReviewAction,
  transitionApplication,
  type ApprovalPreview,
} from "../lib/applications.server";
import {
  APPLICATION_STATUS_LABEL as STATUS_LABEL,
  isOpenApplicationStatus,
} from "../lib/applications.shared";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";

interface ActionResult {
  intent: string;
  error?: string;
  preview?: ApprovalPreview;
}

function result(value: ActionResult) {
  return value;
}

function plain(message: string, status: number, statusText: string) {
  return new Response(message, { status, statusText, headers: { "Cache-Control": "no-store" } });
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    return await getApplicationDetail(env.DB, userId, params.applicationId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw plain("You do not have permission to view this application.", 403, "Restricted area");
    }
    if (error instanceof ApplicationNotFoundError) {
      throw plain("The requested application does not exist.", 404, "Application not found");
    }
    throw error;
  }
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const applicationId = params.applicationId;
  const formData = await request.formData();
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };
  const intent = text("_intent");
  const base = `/admin/applications/${encodeURIComponent(applicationId)}`;

  try {
    if (isReviewAction(intent)) {
      await transitionApplication(env.DB, userId, applicationId, intent, {
        expectedUpdatedAt: text("expectedUpdatedAt"),
        note: text("note"),
        recommendation: text("recommendation"),
      });
      return redirect(`${base}?done=${intent}`);
    }

    switch (intent) {
      case "note": {
        await addApplicationNote(env.DB, userId, applicationId, text("note"));
        return redirect(`${base}?done=note`);
      }
      case "preview": {
        return result({ intent, preview: await getApprovalPreview(env.DB, userId, applicationId) });
      }
      case "approve": {
        await approveApplication(env.DB, userId, applicationId, {
          expectedUpdatedAt: text("expectedUpdatedAt"),
          note: text("note"),
          allowDuplicate: formData.get("allowDuplicate") === "on",
        });
        return redirect(`${base}?done=approve`);
      }
      default:
        throw plain("Unsupported application action.", 400, "Invalid application action");
    }
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof AuthorizationError) {
      throw plain("You do not have permission to perform this action.", 403, "Restricted area");
    }
    if (isApplicationUserError(error)) return result({ intent, error: error.message });
    return result({ intent, error: "That action could not be completed. Reload and try again." });
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Application · GSSC IT Club" }];
}

const NOTICES: Record<string, string> = {
  start_review: "Review started.",
  request_info: "Information requested from the applicant.",
  info_received: "Marked as information received.",
  recommend: "Recommendation recorded.",
  withdraw: "Application marked as withdrawn.",
  reject: "Application rejected.",
  reopen: "Application reopened for review.",
  note: "Note added.",
  approve: "Approved. The member record is active and linked to this application.",
};

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value && value.trim() ? value : "Not provided"}</dd>
    </div>
  );
}

function ActionForm({
  intent,
  stamp,
  title,
  noteLabel,
  noteRequired,
  button,
  children,
  danger,
}: {
  intent: string;
  stamp: string;
  title: string;
  noteLabel?: string;
  noteRequired?: boolean;
  button: string;
  children?: ReactNode;
  danger?: boolean;
}) {
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" && navigation.formData?.get("_intent") === intent;
  return (
    <Form method="post" className="application-action-form">
      <input type="hidden" name="_intent" value={intent} />
      <input type="hidden" name="expectedUpdatedAt" value={stamp} />
      <h3>{title}</h3>
      {children}
      {noteLabel ? (
        <label>
          <span>{noteLabel}</span>
          <textarea name="note" rows={2} maxLength={500} required={noteRequired} />
        </label>
      ) : null}
      <button className={`button ${danger ? "button-secondary" : "button-primary"}`} type="submit" disabled={busy}>
        {busy ? "Saving…" : button}
      </button>
    </Form>
  );
}

export default function AdminApplicationDetail() {
  const detail = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>() as ActionResult | undefined;
  const [searchParams] = useSearchParams();
  const navigation = useNavigation();
  const { application, capabilities, events, duplicates, member } = detail;

  const open = isOpenApplicationStatus(application.status);
  const done = searchParams.get("done");
  const notice = done ? NOTICES[done] : null;
  const error = actionData?.error;
  const preview = actionData?.intent === "preview" ? actionData.preview : undefined;
  const stamp = application.updated_at;
  const approving = navigation.state === "submitting" && navigation.formData?.get("_intent") === "approve";
  const blocked = preview ? preview.blockers.length > 0 : false;
  const approvedDuplicate = duplicates.some(
    (match) =>
      match.status === "approved" &&
      (match.matched_on.includes("student_id") || match.matched_on.includes("email")),
  );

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
        <span className="admin-access-pill">RESTRICTED · APPLICANT DATA</span>
      </header>

      <div className="admin-breadcrumb">
        <Link to="/admin/applications">Applications</Link>
        <span aria-hidden="true">/</span>
        <span>{application.full_name}</span>
      </div>

      {notice ? <div className="attendance-notice" role="status">{notice}</div> : null}

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">APPLICATION</p>
          <h1>{application.full_name}</h1>
          <p>
            {application.student_id} · Submitted {formatClubDateTime(application.submitted_at)}
            {application.recommendation ? ` · Recommended: ${application.recommendation}` : ""}
          </p>
        </div>
        <div className="admin-heading-actions">
          <span className={`attendance-badge application-status-${application.status}`}>
            {STATUS_LABEL[application.status]}
          </span>
          {member ? (
            <Link className="button button-secondary" to={`/admin/members/${encodeURIComponent(member.id)}`}>
              Member {member.member_number}
            </Link>
          ) : null}
        </div>
      </section>

      {duplicates.length > 0 ? (
        <section className="admin-panel application-duplicates" aria-labelledby="dup-title">
          <p className="eyebrow">POSSIBLE DUPLICATES</p>
          <h2 id="dup-title">Other applications share details with this one</h2>
          <ul>
            {duplicates.map((match) => (
              <li key={match.id}>
                <Link to={`/admin/applications/${encodeURIComponent(match.id)}`}>{match.full_name}</Link>{" "}
                <span className={`attendance-badge application-status-${match.status}`}>
                  {STATUS_LABEL[match.status]}
                </span>{" "}
                <small>
                  same {match.matched_on.map((field) => field.replace("_", " ")).join(", ")} ·{" "}
                  {formatClubDateTime(match.submitted_at)}
                </small>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="member-detail-grid">
        <article className="admin-panel">
          <p className="eyebrow">APPLICANT</p>
          <h2>Academic and contact</h2>
          <dl className="member-detail-list">
            <Field label="Student ID" value={application.student_id} />
            <Field label="Department" value={application.department} />
            <Field label="Year" value={application.year} />
            <Field label="Session" value={application.session} />
            <Field label="Email" value={application.email} />
            <Field label="Receipt email" value={application.receipt_email_status} />
          </dl>
        </article>

        <article className="admin-panel">
          <p className="eyebrow">PRIVATE DETAILS</p>
          <h2>Sensitive information</h2>
          {detail.privateVisible ? (
            <dl className="member-detail-list">
              <Field label="Phone" value={application.phone} />
              <Field label="Date of birth" value={application.date_of_birth} />
              <Field label="Blood group" value={application.blood_group} />
              <Field label="Present address" value={application.present_address} />
              <Field label="Permanent address" value={application.permanent_address} />
              <Field label="Guardian" value={application.guardian_name} />
              <Field label="Guardian phone" value={application.guardian_phone} />
            </dl>
          ) : (
            <p className="admin-muted">
              Sensitive details are visible only to application reviewers and approvers.
            </p>
          )}
        </article>
      </section>

      <section className="admin-panel">
        <p className="eyebrow">MOTIVATION</p>
        <h2>About the applicant</h2>
        <dl className="member-detail-list">
          <Field label="Reason to join" value={application.reason_to_join} />
          <Field label="Previous experience" value={application.previous_experience} />
          <Field label="Interests" value={application.interests.join(", ")} />
          <Field label="Social link" value={application.social_link} />
        </dl>
        {application.decision_note ? (
          <div className="member-creation-reason">
            <span>Decision note</span>
            <p>{application.decision_note}</p>
          </div>
        ) : null}
      </section>

      {detail.privateVisible ? (
        <section className="admin-panel" aria-labelledby="photos-title">
          <p className="eyebrow">PHOTOS AND DOCUMENTS</p>
          <h2 id="photos-title">Applicant images</h2>
          {detail.media.length === 0 ? (
            <p className="admin-muted">No photos are on file for this application.</p>
          ) : (
            <div className="application-media-grid">
              {detail.media.map((item) => {
                const href = `/admin/applications/${encodeURIComponent(application.id)}/media/${item.kind}`;
                return (
                  <figure key={item.kind}>
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      <img
                        src={href}
                        alt={item.kind === "profile_photo" ? "Applicant profile photo" : "Applicant ID document"}
                        loading="lazy"
                        width={180}
                      />
                    </a>
                    <figcaption>
                      {item.kind === "profile_photo" ? "Profile photo" : "ID document"} · {Math.round(item.byte_size / 1024)} KB
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          )}
          <p className="admin-muted">Each view of a photo or ID document is recorded in the audit log.</p>
        </section>
      ) : null}

      {capabilities.review ? (
        <section className="admin-panel" aria-labelledby="actions-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">REVIEW</p>
              <h2 id="actions-title">Actions</h2>
            </div>
          </div>
          {error && actionData?.intent !== "preview" ? (
            <div className="form-error" role="alert">{error}</div>
          ) : null}

          <div className="application-actions-grid">
            {application.status === "submitted" ? (
              <ActionForm intent="start_review" stamp={stamp} title="Start review" button="Start review" />
            ) : null}

            {application.status === "info_requested" ? (
              <ActionForm intent="info_received" stamp={stamp} title="Information received" noteLabel="Note (optional)" button="Mark received" />
            ) : null}

            {application.status === "under_review" ? (
              <ActionForm intent="recommend" stamp={stamp} title="Recommend an outcome" noteLabel="Reasoning (required)" noteRequired button="Record recommendation">
                <label>
                  <span>Recommendation</span>
                  <select name="recommendation" required defaultValue="approve">
                    <option value="approve">Approve</option>
                    <option value="reject">Reject</option>
                  </select>
                </label>
              </ActionForm>
            ) : null}

            {open && application.status !== "info_requested" ? (
              <ActionForm intent="request_info" stamp={stamp} title="Request information" noteLabel="What is needed (required)" noteRequired button="Request information" />
            ) : null}

            {open ? (
              <ActionForm intent="withdraw" stamp={stamp} title="Withdraw" noteLabel="Reason (required)" noteRequired button="Mark withdrawn" danger />
            ) : null}

            <Form method="post" className="application-action-form">
              <input type="hidden" name="_intent" value="note" />
              <h3>Add a note</h3>
              <label>
                <span>Note</span>
                <textarea name="note" rows={2} maxLength={500} required />
              </label>
              <button className="button button-secondary" type="submit">Add note</button>
            </Form>
          </div>
        </section>
      ) : null}

      {capabilities.approve ? (
        <section className="admin-panel" aria-labelledby="decision-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">FINAL DECISION</p>
              <h2 id="decision-title">Approve or reject</h2>
            </div>
          </div>

          {application.status === "approved" ? (
            <p className="admin-muted">
              Approved
              {member ? <> — member {member.member_number} is active.</> : "."}
            </p>
          ) : open ? (
            <>
              {actionData?.intent === "approve" && error ? (
                <div className="form-error" role="alert">{error}</div>
              ) : null}

              {preview ? (
                <div className="attendance-reconcile">
                  <p className="admin-muted">
                    Approving creates this active member and links it to the application. This is permanent;
                    reversal uses suspension with an audit reason.
                  </p>
                  <ul>
                    <li><span>Display name</span><strong>{preview.member.displayName}</strong></li>
                    <li><span>Department</span><strong>{preview.member.department}</strong></li>
                    <li><span>Session</span><strong>{preview.member.academicSession}</strong></li>
                    <li><span>Status</span><strong>active</strong></li>
                    <li><span>Member number</span><strong>{preview.member.memberNumber}</strong></li>
                  </ul>
                  {preview.blockers.map((message) => (
                    <div className="form-error" role="alert" key={message}>{message}</div>
                  ))}
                  <Form method="post" className="application-action-form">
                    <input type="hidden" name="_intent" value="approve" />
                    <input type="hidden" name="expectedUpdatedAt" value={preview.updatedAt} />
                    {blocked ? (
                      <label className="application-checkbox">
                        <input type="checkbox" name="allowDuplicate" />
                        <span>I verified this is a different person and want to override the duplicate warning.</span>
                      </label>
                    ) : null}
                    <label>
                      <span>Decision note{preview.noteRequired ? " (required)" : " (optional)"}</span>
                      <textarea name="note" rows={2} maxLength={500} required={preview.noteRequired} />
                    </label>
                    <div className="member-form-actions">
                      <button className="button button-primary" type="submit" disabled={approving}>
                        {approving ? "Approving…" : "Approve & activate member"}
                      </button>
                      <Link className="text-link" to={`/admin/applications/${encodeURIComponent(application.id)}`}>Cancel</Link>
                    </div>
                  </Form>
                </div>
              ) : (
                <div className="application-actions-grid">
                  <Form method="post" className="application-action-form">
                    <input type="hidden" name="_intent" value="preview" />
                    <h3>Approve &amp; activate</h3>
                    <p className="admin-muted">
                      You will review the member record before anything is created.
                      {approvedDuplicate ? " A duplicate was found; extra confirmation will be required." : ""}
                    </p>
                    <button className="button button-primary" type="submit">Review and approve</button>
                  </Form>
                  <ActionForm intent="reject" stamp={stamp} title="Reject" noteLabel="Reason (required)" noteRequired button="Reject application" danger />
                </div>
              )}
            </>
          ) : (
            <>
              {error && actionData?.intent === "reopen" ? (
                <div className="form-error" role="alert">{error}</div>
              ) : null}
              <div className="application-actions-grid">
                <ActionForm intent="reopen" stamp={stamp} title="Reopen for review" noteLabel="Why is it being reopened? (required)" noteRequired button="Reopen application" />
              </div>
            </>
          )}
        </section>
      ) : null}

      <section className="admin-panel member-history-panel" aria-labelledby="timeline-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">APPEND-ONLY HISTORY</p>
            <h2 id="timeline-title">Timeline</h2>
          </div>
          <span className="admin-count">{events.length} events</span>
        </div>
        <ol className="member-history-list">
          {events.map((event) => (
            <li key={event.id}>
              <span className="member-history-marker" aria-hidden="true" />
              <div className="member-history-content">
                <div className="member-history-topline">
                  <strong>{event.event_kind.replace("_", " ")}</strong>
                  <time dateTime={event.occurred_at}>{formatClubDateTime(event.occurred_at)}</time>
                </div>
                {event.note ? <p>{event.note}</p> : null}
                <small>{event.actor_name ?? "Applicant / system"}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="admin-bottom-actions">
        <Link className="button button-secondary" to="/admin/applications">← Back to applications</Link>
      </div>

      <footer className="footer">
        <span>GSSC IT Club · Restricted applicant data</span>
        <span>Photo access is audited</span>
      </footer>
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const title =
    status === 401
      ? "Sign in required"
      : status === 403
        ? "Restricted area"
        : status === 404
          ? "Application not found"
          : "Application unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "The application could not be loaded."
    : "The application could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · APPLICATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/admin/applications">Return to applications</Link>
    </main>
  );
}
