import {
  Form,
  isRouteErrorResponse,
  Link,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import type { Route } from "./+types/admin.attendance";

import { cloudflareContext } from "../cloudflare";
import { clubLocalToIso, clubNowForInput, formatClubDateTime } from "../lib/attendance.format";
import {
  createAttendanceSession,
  getAttendanceCapabilities,
  isAttendanceUserError,
  listAttendanceSessions,
  listAttendanceSessionTypes,
} from "../lib/attendance.server";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";
import { SignOutButton } from "../components/sign-out-button";

function forbidden(message: string) {
  return new Response(message, {
    status: 403,
    statusText: "Restricted area",
    headers: { "Cache-Control": "no-store" },
  });
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    const [sessions, types, capabilities] = await Promise.all([
      listAttendanceSessions(env.DB, userId, { limit: 50 }),
      listAttendanceSessionTypes(env.DB, userId),
      getAttendanceCapabilities(env.DB, userId),
    ]);
    return { sessions, types, capabilities, defaultStart: clubNowForInput() };
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw forbidden("You do not have permission to view attendance.");
    }
    throw error;
  }
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const formData = await request.formData();

  if (formData.get("_intent") !== "create-session") {
    throw new Response("Unsupported attendance action.", {
      status: 400,
      statusText: "Invalid attendance action",
      headers: { "Cache-Control": "no-store" },
    });
  }

  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };

  try {
    const { sessionId } = await createAttendanceSession(env.DB, userId, {
      title: text("title"),
      typeKey: text("typeKey"),
      scheduledStart: clubLocalToIso(text("scheduledStart")),
      location: text("location"),
      inChargeUserId: userId,
    });
    return redirect(`/admin/attendance/${encodeURIComponent(sessionId)}`);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw forbidden("You do not have permission to create attendance sessions.");
    }
    if (isAttendanceUserError(error)) return { error: error.message };
    return { error: "The session could not be created. Please try again." };
  }
}

export function headers() {
  return { "Cache-Control": "private, no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Attendance · GSSC IT Club" }];
}

export default function AdminAttendance() {
  const { sessions, types, capabilities, defaultStart } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const creating = navigation.state === "submitting";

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
        <span className="admin-access-pill">RESTRICTED · ATTENDANCE</span>
        <SignOutButton />
      </header>

      <section className="admin-page-heading">
        <div>
          <p className="eyebrow">ATTENDANCE AND PARTICIPATION</p>
          <h1>Attendance sessions</h1>
          <p>Open a session, mark the register in one tap, then finalize to reconcile absences.</p>
        </div>
        <div className="admin-heading-actions">
          <Link className="button button-secondary admin-back-link" to="/">Platform home</Link>
        </div>
      </section>

      {capabilities.create ? (
        <section className="admin-panel" aria-labelledby="new-session-title">
          <div className="admin-panel-heading">
            <div>
              <p className="eyebrow">NEW SESSION</p>
              <h2 id="new-session-title">Open a session</h2>
            </div>
          </div>
          <p className="admin-muted">
            The register is a snapshot of every currently active member. Applicants and unapproved
            submissions are never included.
          </p>
          {actionData?.error ? (
            <div className="form-error" role="alert">{actionData.error}</div>
          ) : null}
          <Form method="post" className="attendance-create-form">
            <input type="hidden" name="_intent" value="create-session" />
            <label>
              <span>Title</span>
              <input name="title" required maxLength={160} placeholder="Weekly general meeting" />
            </label>
            <label>
              <span>Session type</span>
              <select name="typeKey" required defaultValue="regular_meeting">
                {types.map((type) => (
                  <option key={type.type_key} value={type.type_key}>{type.label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Starts (Bangladesh time)</span>
              <input type="datetime-local" name="scheduledStart" required defaultValue={defaultStart} />
            </label>
            <label>
              <span>Location (optional)</span>
              <input name="location" maxLength={160} placeholder="Computer lab" />
            </label>
            <div className="member-form-actions">
              <button className="button button-primary" type="submit" disabled={creating}>
                {creating ? "Opening…" : "Open session"}
              </button>
            </div>
          </Form>
        </section>
      ) : null}

      <section className="admin-panel" aria-labelledby="sessions-title">
        <div className="admin-panel-heading">
          <div>
            <p className="eyebrow">RECENT SESSIONS</p>
            <h2 id="sessions-title">Registers</h2>
          </div>
          <span className="admin-count">{sessions.length} shown</span>
        </div>

        {sessions.length === 0 ? (
          <div className="roster-empty-state">
            <span className="roster-empty-mark" aria-hidden="true">—</span>
            <h3>No attendance sessions yet</h3>
            <p>Open the first session above to start taking attendance.</p>
          </div>
        ) : (
          <ul className="attendance-session-list">
            {sessions.map((session) => (
              <li key={session.id}>
                <Link to={`/admin/attendance/${encodeURIComponent(session.id)}`}>
                  <div className="attendance-session-main">
                    <strong>{session.title}</strong>
                    <small>
                      {session.type_label} · {formatClubDateTime(session.scheduled_start)}
                      {session.location ? ` · ${session.location}` : ""}
                    </small>
                  </div>
                  <div className="attendance-session-meta">
                    <span className={`attendance-badge attendance-session-${session.status}`}>
                      {session.status}
                    </span>
                    <span>
                      {session.attended}/{session.total} present
                      {session.status === "open" ? ` · ${session.unmarked} unmarked` : ""}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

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
    status === 401 ? "Sign in required" : status === 403 ? "Restricted area" : "Attendance unavailable";
  const message = isRouteErrorResponse(error)
    ? error.statusText || "Attendance could not be loaded."
    : "Attendance could not be loaded.";

  return (
    <main className="shell error-page">
      <p className="eyebrow">GSSC IT CLUB · ATTENDANCE</p>
      <h1>{title}</h1>
      <p>{message}</p>
      <Link className="button button-secondary" to="/">Return home</Link>
    </main>
  );
}
