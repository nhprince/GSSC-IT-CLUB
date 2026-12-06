import { redirect } from "react-router";

import { createAuth } from "./auth.server";

/** Authentication is checked from the current request's Better Auth session. */
export async function requireVerifiedUser(
  env: CloudflareEnvironment,
  request: Request,
) {
  const auth = createAuth(env);
  if (!auth || !env.DB) {
    throw new Response("Authentication is not configured in this environment.", {
      status: 503,
      statusText: "Authentication unavailable",
      headers: { "Cache-Control": "no-store" },
    });
  }

  const result = await auth.api.getSession({ headers: request.headers });
  const userId = result?.user?.id;

  if (!userId) {
    // A browser navigation goes to the sign-in page and comes back afterwards;
    // anything else (form posts, API-style calls) gets a plain 401.
    if (request.method === "GET" || request.method === "HEAD") {
      const url = new URL(request.url);
      throw redirect(`/sign-in?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`);
    }
    throw new Response("Sign in with a verified GSSC IT Club account to continue.", {
      status: 401,
      statusText: "Authentication required",
      headers: { "Cache-Control": "no-store" },
    });
  }

  const identity = await env.DB.prepare(
    `SELECT emailVerified
     FROM "user"
     WHERE id = ?
     LIMIT 1`,
  )
    .bind(userId)
    .first<{ emailVerified: number }>();

  if (!identity || identity.emailVerified !== 1) {
    throw new Response("A verified account is required to access the member roster.", {
      status: 403,
      statusText: "Verified account required",
      headers: { "Cache-Control": "no-store" },
    });
  }

  return { userId };
}
