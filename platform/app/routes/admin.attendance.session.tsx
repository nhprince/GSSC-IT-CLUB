import { useRef } from "react";
import {
  Form,
  isRouteErrorResponse,
  Link,
  redirect,
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigation,
  useSearchParams,
} from "react-router";
import type { Route } from "./+types/admin.attendance.session";

import { cloudflareContext } from "../cloudflare";
import { formatClubDateTime } from "../lib/attendance.format";
import {
  AttendanceNotFoundError,
  finalizeAttendanceSession,
  getAttendanceCapabilities,
  getAttendanceRegister,
  getFinalizationPreview,
  getSessionHistory,
  isAttendanceUserError,
  markAttendance,
  overrideAttendance,
  reopenAttendanceSession,
  type AttendanceHistoryEvent,
  type FinalizationPreview,
  type RegisterEntry,
} from "../lib/attendance.server";
import {
  ATTENDANCE_STATUSES,
  MARKABLE_STATUSES,
  type AttendanceStatus,
} from "../lib/attendance.shared";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";

interface ActionResult {
  intent: string;
  ok?: boolean;
  error?: string;
  preview?: FinalizationPreview;
}

function result(value: ActionResult) {
  return value;
}

function plainResponse(message: string, status: number, statusText: string) {
  return new Response(message, {
    status,
    statusText,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const url = new URL(request.url);
  const showHistory = url.searchParams.get("history") === "1";

  try {
    const register = await getAttendanceRegister(env.DB, userId, params.sessionId, {
      search: url.searchParams.get("q") ?? "",
      status: url.searchParams.get("status") ?? "all",
    });
    const capabilities = await getAttendanceCapabilities(env.DB, userId);
    const history: AttendanceHistoryEvent[] | null = showHistory
      ? await getSessionHistory(env.DB, userId, params.sessionId)
      : null;
    return { register, capabilities, history };
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw plainResponse("You do not have permission to view this register.", 403, "Restricted area");
    }
    if (error instanceof AttendanceNotFoundError) {
      throw plainResponse("The requested attendance session does not exist.", 404, "Session not found");
    }
    if (isAttendanceUserError(error)) {
      throw plainResponse(error.message, 400, "Invalid register filters");
    }
    throw error;
  }
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const sessionId = params.sessionId;
  const formData = await request.formData();
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };
  const intent = text("_intent");

  try {
    switch (intent) {
      case "mark": {
        await markAttendance(env.DB, userId, sessionId, text("memberId"), text("status"), text("requestId"));
        return result({ intent, ok: true });
      }
      case "override": {
        await overrideAttendance(
          env.DB,
          userId,
          sessionId,
          text("memberId"),
          text("status"),
          text("reason"),
        );
        return result({ intent, ok: true });
      }
      case "preview": {
        const preview = await getFinalizationPreview(env.DB, userId, sessionId);
        return result({ intent, preview });
      }
      case "finalize": {
        await finalizeAttendanceSession(env.DB, userId, sessionId, Number(text("expectedUnmarked")));
        return redirect(`/admin/attendance/${encodeURIComponent(sessionId)}?finalized=1`);
      }
      case "reopen": {
        await reopenAttendanceSession(env.DB, userId, sessionId, text("reason"));
        return redirect(`/admin/attendance/${encodeURIComponent(sessionId)}?reopened=1`);
      }
      default:
        throw plainResponse("Unsupported attendance action.", 400, "Invalid attendance action");
    }
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof AuthorizationError) {
      throw plainResponse("You do not have permission to perform this action.", 403, "Restricted area");
    }
    if (error instanceof AttendanceNotFoundError) {
      return result({ intent, error: error.message });
    }
    if (isAttendanceUserError(error)) {
      return result({ intent, error: error.message });
    }
    return result({ intent, error: "That action could not be completed. Please try again." });
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Attendance register · GSSC IT Club" }];
}

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  unmarked: "Unmarked",
  present: "Present",
  late: "Late",
  absent: "Absent",
  excused: "Excused",
};

function StatusBadge({ status }: { status: AttendanceStatus }) {
  return <span className={`attendance-badge attendance-status-${status}`}>{STATUS_LABEL[status]}</span>;
}

function RosterRow({
  entry,
  sessionOpen,
  canMark,
  canOverride,
}: {
  entry: RegisterEntry;
  sessionOpen: boolean;
  canMark: boolean;
  canOverride: boolean;
}) {
  const fetcher = useFetcher<typeof action>();
  const attempt = useRef<{ status: string; id: string } | null>(null);

  const pendingStatus = fetcher.formData?.get("status");
  const shownStatus = (
    typeof pendingStatus === "string" && fetcher.formData?.get("_intent") === "mark"
      ? pendingStatus
      : entry.status
  ) as AttendanceStatus;
  const busy = fetcher.state !== "idle";
  const error =
    fetcher.state === "idle" && fetcher.data && "error" in fetcher.data ? fetcher.data.error : undefined;

  function tap(status: AttendanceStatus) {
    // A retry after a failed attempt reuses the request id, so the server can
    // recognize it as the same tap and never record it twice.
    const reuse =
      attempt.current?.status === status && error ? attempt.current.id : null;
    const id = reuse ?? crypto.randomUUID();
    attempt.current = { status, id };
    fetcher.submit(
      { _intent: "mark", memberId: entry.member_id, status, requestId: id },
      { method: "post" },
    );
  }

  return (
    <li className="attendance-row" data-status={shownStatus}>
      <div className="attendance-row-person">
        <span className="roster-member-number">{entry.member_number}</span>
        <strong>{entry.display_name}</strong>
        <span className="attendance-row-state" aria-live="polite">
          <StatusBadge status={shownStatus} />
          {busy ? <small>Saving…</small> : null}
        </span>
      </div>

      {sessionOpen && canMark ? (
        <div className="attendance-actions" role="group" aria-label={`Mark ${entry.display_name}`}>
          {MARKABLE_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              className={`attendance-action attendance-action-${status}`}
              aria-pressed={shownStatus === status}
              disabled={busy}
              onClick={() => tap(status)}
            >
              {STATUS_LABEL[status]}
            </button>
          ))}
          {shownStatus !== "unmarked" ? (
            <button
              type="button"
              className="attendance-action attendance-action-undo"
              disabled={busy}
              onClick={() => tap("unmarked")}
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}

      {!sessionOpen && canOverride ? (
        <details className="attendance-override">
          <summary>Override mark</summary>
          <fetcher.Form method="post" className="attendance-override-form">
            <input type="hidden" name="_intent" value="override" />
            <input type="hidden" name="memberId" value={entry.member_id} />
            <label>
              <span>New status</span>
              <select name="status" defaultValue={entry.status === "absent" ? "excused" : "present"}>
                {MARKABLE_STATUSES.map((status) => (
                  <option key={status} value={status}>{STATUS_LABEL[status]}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Reason (required)</span>
              <input name="reason" required maxLength={500} placeholder="Why is this being changed?" />
            </label>
            <button className="button button-primary" type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save override"}
            </button>
          </fetcher.Form>
        </details>
      ) : null}

      {error ? (
        <p className="attendance-row-error" role="alert">
          {error}
          {sessionOpen && canMark ? " Tap the status again to retry." : ""}
        </p>
      ) : null}
    </li>
  );
}

export default function AdminAttendanceSession() {
  const { register, capabilities, history } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>() as ActionResult | undefined;
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const { session, counts, total, entries } = register;
  const open = session.status === "open";
  const submitting = navigation.state === "submitting";
  const base = `/admin/attendance/${encodeURIComponent(session.id)}`;

  const notice = searchParams.has("finalized")
    ? "Session finalized. Unmarked members were recorded as absent."
    : searchParams.has("reopened")
      ? "Session reopened. Earlier history is preserved."
      : null;

  const pageError =
    actionData && actionData.intent !== "mark" && actionData.intent !== "override"
      ? actionData.error
      : undefined;
  const preview = actionData?.intent === "preview" ? actionData.preview : undefined;

  return (
    <main className="shell admin-shell attendance-shell">
      <header className="topbar">
        <Link className="brand" to="/" aria-label="GSSC IT Club platform home">
          <span className="brand-mark">G</span>
          <span className="brand-copy">
            <strong>GSSC IT CLUB</strong>
            <small>Administrative workspace</small>
          </span>
        </Link>
        <span className="admin-access-pill">RESTRICTED · ATTENDANCE</span>
      </header>

      <div className="admin-breadcrumb">
        <Link to="/admin/attendance">Attendance</Link>
        <span aria-hidden="true">/</span>
        <span>{session.title}</span>
      </div>

      {notice ? (
        <div className="attendance-notice" role="status">{notice}</div>
      ) : null}

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">{session.type_label.toUpperCase()}</p>
          <h1>{session.title}</h1>
          <p>
            {formatClubDateTime(session.scheduled_start)}
            {session.location ? ` · ${session.location}` : ""}
            {session.in_charge_name ? ` · In charge: ${session.in_charge_name}` : ""}
            {session.reopen_count > 0 ? ` · Reopened ${session.reopen_count}×` : ""}
          </p>
        </div>
        <div className="admin-heading-actions">
          <span className={`attendance-badge attendance-session-${session.status}`}>{session.status}</span>
          <button className="button button-secondary" type="button" onClick={() => window.print()}>
            Print register
          </button>
          {capabilities.export ? (
            <a className="button button-secondary" href={`${base}/export`} download>
              Export CSV
            </a>
          ) : null}
        </div>
      </section>

      <section className="attendance-counts" aria-label="Register summary">
        {ATTENDANCE_STATUSES.map((status) => (
          <Link
            key={status}
            to={`${base}?status=${status}`}
            className={`attendance-count attendance-status-${status}`}
            aria-label={`${counts[status]} ${STATUS_LABEL[status]}`}
          >
            <strong>{counts[status]}</strong>
            <span>{STATUS_LABEL[status]}</span>
          </Link>
        ))}
        <div className="attendance-count attendance-count-total">
          <strong>{total}</strong>
          <span>On roster</span>
        </div>
      </section>

      <section className="admin-panel attendance-roster-panel" aria-labelledby="register-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">REGISTER</p>
            <h2 id="register-title">
              {open ? (capabilities.mark ? "Tap to mark" : "Register (read-only for you)") : "Finalized register"}
            </h2>
          </div>
          <span className="admin-count">{entries.length} shown</span>
        </div>

        <Form method="get" className="attendance-filter-form">
          <label>
            <span className="sr-only">Search the register</span>
            <input
              type="search"
              name="q"
              defaultValue={register.search}
              maxLength={100}
              placeholder="Search member number or name"
            />
          </label>
          <label>
            <span className="sr-only">Filter by status</span>
            <select name="status" defaultValue={register.statusFilter}>
              <option value="all">All statuses</option>
              {ATTENDANCE_STATUSES.map((status) => (
                <option key={status} value={status}>{STATUS_LABEL[status]}</option>
              ))}
            </select>
          </label>
          <button className="button button-secondary" type="submit">Filter</button>
          {register.search || register.statusFilter !== "all" ? (
            <Link className="text-link" to={base}>Clear</Link>
          ) : null}
        </Form>

        {entries.length === 0 ? (
          <div className="roster-empty-state">
            <span className="roster-empty-mark" aria-hidden="true">—</span>
            <h3>No members match</h3>
            <p>Try a different search or status filter.</p>
          </div>
        ) : (
          <ul className="attendance-roster">
            {entries.map((entry) => (
              <RosterRow
                key={entry.member_id}
                entry={entry}
                sessionOpen={open}
                canMark={capabilities.mark}
                canOverride={capabilities.override}
              />
            ))}
          </ul>
        )}
      </section>

      {open && capabilities.finalize ? (
        <section className="admin-panel" aria-labelledby="finalize-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">CLOSE THE REGISTER</p>
              <h2 id="finalize-title">Reconcile and finalize</h2>
            </div>
          </div>
          <p className="admin-muted">
            Finalizing records every unmarked member as absent, with a history entry for each.
            Review the summary first; if anything changes in the meantime you will be asked to confirm again.
          </p>
          {pageError ? <div className="form-error" role="alert">{pageError}</div> : null}

          {preview ? (
            <div className="attendance-reconcile">
              <ul>
                {ATTENDANCE_STATUSES.filter((status) => status !== "unmarked").map((status) => (
                  <li key={status}>
                    <span>{STATUS_LABEL[status]}</span>
                    <strong>{preview.counts[status]}</strong>
                  </li>
                ))}
                <li className="attendance-reconcile-warning">
                  <span>Unmarked → will become Absent</span>
                  <strong>{preview.unmarked}</strong>
                </li>
              </ul>
              <Form method="post" className="member-form-actions">
                <input type="hidden" name="_intent" value="finalize" />
                <input type="hidden" name="expectedUnmarked" value={preview.unmarked} />
                <button className="button button-primary" type="submit" disabled={submitting}>
                  {submitting ? "Finalizing…" : `Finalize session (${preview.unmarked} → absent)`}
                </button>
                <Link className="text-link" to={base}>Cancel</Link>
              </Form>
            </div>
          ) : (
            <Form method="post" className="member-form-actions">
              <input type="hidden" name="_intent" value="preview" />
              <button className="button button-primary" type="submit" disabled={submitting}>
                Review and finalize
              </button>
            </Form>
          )}
        </section>
      ) : null}

      {!open && capabilities.reopen ? (
        <section className="admin-panel" aria-labelledby="reopen-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">CORRECTIONS</p>
              <h2 id="reopen-title">Reopen this session</h2>
            </div>
          </div>
          <p className="admin-muted">
            Reopening is audited and keeps every earlier mark and override in the history.
          </p>
          {pageError ? <div className="form-error" role="alert">{pageError}</div> : null}
          <Form method="post" className="attendance-create-form">
            <input type="hidden" name="_intent" value="reopen" />
            <label className="member-form-wide">
              <span>Reason (required)</span>
              <input name="reason" required maxLength={500} placeholder="Why does this register need to reopen?" />
            </label>
            <div className="member-form-actions">
              <button className="button button-secondary" type="submit" disabled={submitting}>
                Reopen session
              </button>
            </div>
          </Form>
        </section>
      ) : null}

      <section className="admin-panel" aria-labelledby="history-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">APPEND-ONLY HISTORY</p>
            <h2 id="history-title">Change history</h2>
          </div>
          {history ? (
            <Link className="text-link" to={base}>Hide</Link>
          ) : (
            <Link className="text-link" to={`${base}?history=1`}>Show history</Link>
          )}
        </div>
        {history ? (
          history.length === 0 ? (
            <p className="admin-muted">No marks have been recorded yet.</p>
          ) : (
            <div className="roster-table-wrap">
              <table className="roster-table">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Member</th>
                    <th scope="col">Change</th>
                    <th scope="col">By</th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((event, index) => (
                    <tr key={`${event.member_id}-${event.occurred_at}-${index}`}>
                      <td>{formatClubDateTime(event.occurred_at)}</td>
                      <td>
                        <span className="roster-member-number">{event.member_number}</span> {event.display_name}
                      </td>
                      <td>
                        {STATUS_LABEL[event.previous_status]} → {STATUS_LABEL[event.new_status]}
                        <br />
                        <small>{event.event_kind.replace("_", " ")}</small>
                      </td>
                      <td>{event.event_kind === "auto_absent" ? "System (finalize)" : (event.actor_name ?? "—")}</td>
                      <td>{event.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <p className="admin-muted">Every mark, correction, override and automatic absence is kept permanently.</p>
        )}
      </section>

      <div className="admin-bottom-actions">
        <Link className="button button-secondary" to="/admin/attendance">← All sessions</Link>
      </div>

      <footer className="footer">
        <span>GSSC IT Club · Restricted attendance data</span>
        <span>Every change is recorded</span>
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
          ? "Session not found"
          : "Register unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "The register could not be loaded."
    : "The register could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · ATTENDANCE</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/admin/attendance">Return to attendance</Link>
    </main>
  );
}
