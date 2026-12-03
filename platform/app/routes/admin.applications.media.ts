import type { Route } from "./+types/admin.applications.media";

import { cloudflareContext } from "../cloudflare";
import { getApplicationMedia, isApplicationUserError } from "../lib/applications.server";
import { AuthorizationError } from "../lib/authorization.server";
import { requireVerifiedUser } from "../lib/require-user.server";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const { userId } = await requireVerifiedUser(env, request);

  try {
    const media = await getApplicationMedia(env.DB, userId, params.applicationId, params.kind);
    return new Response(media.bytes as BodyInit, {
      headers: {
        "Content-Type": media.mimeType,
        "Content-Length": String(media.bytes.length),
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        ETag: `"${media.sha256}"`,
      },
    });
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new Response("You do not have permission to view applicant photos.", {
        status: 403,
        statusText: "Restricted area",
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (isApplicationUserError(error)) {
      const status = error.name === "ApplicationNotFoundError" ? 404 : 400;
      throw new Response(error.message, {
        status,
        statusText: status === 404 ? "Photo not found" : "Invalid request",
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw error;
  }
}
