import {
  isRouteErrorResponse,
  Link,
  useLoaderData,
} from "react-router";
import type { Route } from "./+types/admin.member-detail";

import { cloudflareContext } from "../cloudflare";
import { AuthorizationError } from "../lib/authorization.server";
import {
  getManagedMemberDetail,
  type ManagedMemberDetail,
} from "../lib/member-queries.server";
import { MemberNotFoundError } from "../lib/members.server";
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

  return member;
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
