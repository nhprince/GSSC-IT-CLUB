import { betterAuth } from "better-auth";

/**
 * Build auth inside the request: Cloudflare D1 bindings are request-scoped.
 * Public sign-up is intentionally disabled. Account activation will use the
 * club-approved single-use membership invitation flow in a later phase.
 */
export function createAuth(env: CloudflareEnvironment) {
  if (!env.DB || !env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) {
    return null;
  }

  let origin: string;
  try {
    origin = new URL(env.BETTER_AUTH_URL).origin;
  } catch {
    return null;
  }

  return betterAuth({
    appName: "GSSC IT Club",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    advanced: {
      database: {
        generateId: () => crypto.randomUUID(),
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 12,
    },
  });
}
