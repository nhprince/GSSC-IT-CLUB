import type { Route } from "./+types/admin.attendance.export";

import { cloudflareContext } from "../cloudflare";
import { AttendanceNotFoundError, exportAttendanceCsv } from "../lib/attendance.server";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);
  const sessionId = params.sessionId;

  try {
    const { csv, filename } = await exportAttendanceCsv(env.DB, userId, sessionId);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to export attendance.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof AttendanceNotFoundError) {
      throw new Response("The requested attendance session does not exist.", {
        status: 404,
        statusText: "Session not found",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }
}
