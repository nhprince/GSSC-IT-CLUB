import { createAuth } from "./auth.server";

export class AuthenticationRequiredError extends Error {
  readonly status = 401;

  constructor() {
    super("Sign in with a verified GSSC IT Club account to continue.");
    this.name = "AuthenticationRequiredError";
  }
}

export class AuthenticationUnavailableError extends Error {
  readonly status = 503;

  constructor() {
    super("Authentication is not configured in this environment.");
    this.name = "AuthenticationUnavailableError";
  }
}

export async function requireVerifiedUser(
  env: CloudflareEnvironment,
  request: Request,
) {
  const auth = createAuth(env);
  if (!auth || !env.DB) {
    throw new AuthenticationUnavailableError();
  }

  const result = await auth.api.getSession({ headers: request.headers });
  const userId = result?.user?.id;

  if (!userId) {
    throw new AuthenticationRequiredError();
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
    throw new AuthenticationRequiredError();
  }

  return { userId };
}
