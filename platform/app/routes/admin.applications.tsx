import { Form, isRouteErrorResponse, Link, useLoaderData } from "react-router";
import type { Route } from "./+types/admin.applications";

import { cloudflareContext } from "../cloudflare";
import { formatClubDateTime } from "../lib/attendance.format";
import { isApplicationUserError, listApplications } from "../lib/applications.server";
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABEL as STATUS_LABEL,
} from "../lib/applications.shared";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";
import { SignOutButton } from "../components/sign-out-button";


export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const url = new URL(request.url);

  try {
    return await listApplications(env.DB, userId, {
      status: url.searchParams.get("status") ?? "open",
      search: url.searchParams.get("q") ?? "",
      page: Number(url.searchParams.get("page") ?? "1"),
    });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to view applications.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (isApplicationUserError(error)) {
      throw new Response(error.message, {
        status: 400,
        statusText: "Invalid filters",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Applications · GSSC IT Club" }];
}

function pageLink(status: string, search: string, page: number) {
  const params = new URLSearchParams();
  if (status !== "open") params.set("status", status);
  if (search) params.set("q", search);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return `/admin/applications${query ? `?${query}` : ""}`;
}

export default function AdminApplications() {
  const list = useLoaderData<typeof loader>();
  const openCount =
    list.counts.submitted + list.counts.under_review + list.counts.info_requested + list.counts.recommended;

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
        <span className="admin-access-pill">RESTRICTED · MEMBERSHIP APPLICATIONS</span>
        <SignOutButton />
      </header>

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">ADMISSION</p>
          <h1>Applications</h1>
          <p>Applicants are not members. Only an authorized approval creates an active member.</p>
        </div>
        <div className="admin-heading-actions">
          <Link className="button button-secondary admin-back-link" to="/admin/members">Member roster</Link>
        </div>
      </section>

      <nav className="application-tabs" aria-label="Application status">
        <Link
          to={pageLink("open", list.search, 1)}
          aria-current={list.statusFilter === "open" ? "page" : undefined}
        >
          Open <strong>{openCount}</strong>
        </Link>
        {APPLICATION_STATUSES.map((status) => (
          <Link
            key={status}
            to={pageLink(status, list.search, 1)}
            aria-current={list.statusFilter === status ? "page" : undefined}
          >
            {STATUS_LABEL[status]} <strong>{list.counts[status]}</strong>
          </Link>
        ))}
        <Link to={pageLink("all", list.search, 1)} aria-current={list.statusFilter === "all" ? "page" : undefined}>
          All
        </Link>
      </nav>

      <section className="admin-panel" aria-labelledby="queue-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">QUEUE</p>
            <h2 id="queue-title">{list.total} application{list.total === 1 ? "" : "s"}</h2>
          </div>
          <span className="admin-count">Page {list.page} of {list.pageCount}</span>
        </div>

        <Form method="get" className="attendance-filter-form">
          {list.statusFilter !== "open" ? <input type="hidden" name="status" value={list.statusFilter} /> : null}
          <label>
            <span className="sr-only">Search applications</span>
            <input
              type="search"
              name="q"
              defaultValue={list.search}
              maxLength={100}
              placeholder="Search name, student ID or email"
            />
          </label>
          <button className="button button-secondary" type="submit">Search</button>
          {list.search ? <Link className="text-link" to={pageLink(list.statusFilter, "", 1)}>Clear</Link> : null}
        </Form>

        {list.rows.length === 0 ? (
          <div className="roster-empty-state">
            <span className="roster-empty-mark" aria-hidden="true">—</span>
            <h3>No applications here</h3>
            <p>Nothing matches this view. Try another status or search.</p>
          </div>
        ) : (
          <ul className="attendance-session-list">
            {list.rows.map((row) => (
              <li key={row.id}>
                <Link to={`/admin/applications/${encodeURIComponent(row.id)}`}>
                  <div className="attendance-session-main">
                    <strong>{row.full_name}</strong>
                    <small>
                      {row.student_id} · {row.department} · {row.session} · {formatClubDateTime(row.submitted_at)}
                    </small>
                  </div>
                  <div className="attendance-session-meta">
                    {row.recommendation ? (
                      <span className="attendance-badge">Recommends {row.recommendation}</span>
                    ) : null}
                    <span className={`attendance-badge application-status-${row.status}`}>
                      {STATUS_LABEL[row.status]}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {list.pageCount > 1 ? (
          <div className="application-pager">
            {list.page > 1 ? (
              <Link className="button button-secondary" to={pageLink(list.statusFilter, list.search, list.page - 1)}>
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            {list.page < list.pageCount ? (
              <Link className="button button-secondary" to={pageLink(list.statusFilter, list.search, list.page + 1)}>
                Next →
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>

      <footer className="footer">
        <span>GSSC IT Club · Restricted applicant data</span>
        <span>Decisions are recorded permanently</span>
      </footer>
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const title =
    status === 401 ? "Sign in required" : status === 403 ? "Restricted area" : "Applications unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "Applications could not be loaded."
    : "Applications could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · APPLICATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/">Return home</Link>
    </main>
  );
}
