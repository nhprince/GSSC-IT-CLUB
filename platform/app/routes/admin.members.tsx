import {
  isRouteErrorResponse,
  Link,
  useLoaderData,
} from "react-router";
import type { Route } from "./+types/admin.members";

import { cloudflareContext } from "../cloudflare";
import { AuthorizationError } from "../lib/authorization.server";
import {
  listManagedMembers,
  ManagedRosterInputError,
  type ManagedMemberListResult,
} from "../lib/member-queries.server";
import { requireVerifiedUser } from "../lib/require-user.server";
import { SignOutButton } from "../components/sign-out-button";

function positiveInteger(value: string | null, fallback: number) {
  if (value === null || value.trim() === "") return fallback;
  if (!/^[0-9]{1,6}$/.test(value)) return Number.NaN;
  return Number(value);
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const url = new URL(request.url);

  let result: ManagedMemberListResult;
  try {
    result = await listManagedMembers(env.DB, userId, {
      search: url.searchParams.get("q") ?? "",
      status: url.searchParams.get("status") ?? "all",
      page: positiveInteger(url.searchParams.get("page"), 1),
      pageSize: positiveInteger(url.searchParams.get("pageSize"), 25),
    });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to view the administrative roster.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof ManagedRosterInputError) {
      throw new Response(error.message, {
        status: 400,
        statusText: "Invalid roster filters",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  return result;
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Member roster · GSSC IT Club" },
    {
      name: "description",
      content: "Restricted administrative view of the canonical GSSC IT Club member roster.",
    },
  ];
}

export default function AdminMembers() {
  const data = useLoaderData<typeof loader>();
  const firstRow = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const lastRow = Math.min(data.page * data.pageSize, data.total);

  function pageHref(page: number) {
    const params = new URLSearchParams();
    if (data.search) params.set("q", data.search);
    if (data.status !== "all") params.set("status", data.status);
    params.set("page", String(page));
    params.set("pageSize", String(data.pageSize));
    return `/admin/members?${params.toString()}`;
  }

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
        <SignOutButton />
      </header>

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">MEMBERSHIP MANAGEMENT</p>
          <h1>Member roster</h1>
          <p>Canonical membership records. Applicants and unapproved submissions are not shown here.</p>
        </div>
        <div className="admin-heading-actions">
          <Link className="button button-secondary admin-import-link" to="/admin/applications">
            Applications
          </Link>
          <Link className="button button-secondary admin-import-link" to="/admin/attendance">
            Attendance
          </Link>
          <Link className="button button-secondary admin-import-link" to="/admin/members/import">
            Import CSV
          </Link>
          <Link className="button button-primary admin-add-member-link" to="/admin/members/new">
            Add member <span aria-hidden="true">＋</span>
          </Link>
          <Link className="button button-secondary admin-back-link" to="/">Platform home</Link>
        </div>
      </section>

      <section className="admin-panel" aria-labelledby="roster-filters-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">FIND A RECORD</p>
            <h2 id="roster-filters-title">Search and filter</h2>
          </div>
          <span className="admin-count">{data.total.toLocaleString()} records</span>
        </div>

        <form className="roster-filter-form" method="get" action="/admin/members">
          <label>
            <span>Search</span>
            <input
              type="search"
              name="q"
              maxLength={100}
              defaultValue={data.search}
              placeholder="Member number, name or department"
            />
          </label>
          <label>
            <span>Membership status</span>
            <select name="status" defaultValue={data.status}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="resigned">Resigned</option>
              <option value="expired">Expired</option>
              <option value="alumni">Alumni</option>
            </select>
          </label>
          <label>
            <span>Rows per page</span>
            <select name="pageSize" defaultValue={String(data.pageSize)}>
              <option value="10">10</option>
              <option value="25">25</option>
              <option value="50">50</option>
            </select>
          </label>
          <input type="hidden" name="page" value="1" />
          <div className="roster-filter-actions">
            <button className="button button-primary" type="submit">Apply filters</button>
            <Link className="text-link" to="/admin/members">Clear</Link>
          </div>
        </form>
      </section>

      <section className="admin-panel roster-table-panel" aria-labelledby="roster-table-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">CANONICAL RECORDS</p>
            <h2 id="roster-table-title">All members</h2>
          </div>
          <p className="admin-result-range">
            {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of {data.total.toLocaleString()}
          </p>
        </div>

        {data.rows.length === 0 ? (
          <div className="roster-empty-state">
            <span className="roster-empty-mark" aria-hidden="true">—</span>
            <h3>No member records found</h3>
            <p>
              {data.total === 0
                ? "The canonical roster is currently empty. No records have been imported."
                : "Try a different search term or membership status."}
            </p>
          </div>
        ) : (
          <div className="roster-table-wrap">
            <table className="roster-table">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Department / session</th>
                  <th scope="col">Status</th>
                  <th scope="col">Joined</th>
                  <th scope="col"><span className="sr-only">Record action</span></th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <strong>{member.display_name}</strong>
                      <span className="roster-member-number">{member.member_number}</span>
                    </td>
                    <td>
                      <span>{member.department ?? "—"}</span>
                      <small>{member.academic_session ?? "Session not set"}</small>
                    </td>
                    <td>
                      <span className={`member-status status-${member.membership_status}`}>
                        {member.membership_status}
                      </span>
                    </td>
                    <td>{new Date(member.joined_at).toLocaleDateString("en-GB", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      timeZone: "UTC",
                    })}</td>
                    <td>
                      <Link className="roster-view-link" to={`/admin/members/${encodeURIComponent(member.id)}`}>
                        View <span aria-hidden="true">↗</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <nav className="roster-pagination" aria-label="Member roster pages">
          <span>Page {data.page.toLocaleString()} of {data.pageCount.toLocaleString()}</span>
          <div>
            {data.page > 1 ? (
              <Link className="button button-secondary" to={pageHref(data.page - 1)}>Previous</Link>
            ) : (
              <span className="button button-secondary is-disabled" aria-disabled="true">Previous</span>
            )}
            {data.page < data.pageCount ? (
              <Link className="button button-secondary" to={pageHref(data.page + 1)}>Next</Link>
            ) : (
              <span className="button button-secondary is-disabled" aria-disabled="true">Next</span>
            )}
          </div>
        </nav>
      </section>

      <footer className="footer">
        <span>GSSC IT Club · Restricted membership data</span>
        <span>Administrative access is audited</span>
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
          ? "Page not found"
          : "Roster unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "The roster could not be loaded."
    : "The roster could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · MEMBER OPERATIONS</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/">Return to platform home</Link>
    </main>
  );
}
