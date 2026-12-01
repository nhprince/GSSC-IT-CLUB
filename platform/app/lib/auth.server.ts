import { betterAuth } from "better-auth";

type EmailKind = "verification" | "password-reset";
type EmailDeliveryObserver = (kind: EmailKind, delivered: boolean) => void;

interface AuthEnvironment extends CloudflareEnvironment {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

async function sendTransactionalEmail(
  env: AuthEnvironment,
  message: { to: string; subject: string; text: string },
) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();

  if (!apiKey || !from) {
    throw new Error("Transactional email is not configured for this environment.");
  }
  if (/[\r\n]/.test(from) || /[\r\n]/.test(message.to)) {
    throw new Error("Invalid email sender or recipient.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
  });

  if (!response.ok) {
    // Never include provider response bodies, tokens, or credentials in errors.
    throw new Error(`Transactional email delivery failed (HTTP ${response.status}).`);
  }
}

function buildAuth(
  env: AuthEnvironment,
  disableSignUp: boolean,
  observer?: EmailDeliveryObserver,
) {
  if (!env.DB || !env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) {
    return null;
  }

  let origin: string;
  try {
    origin = new URL(env.BETTER_AUTH_URL).origin;
  } catch {
    return null;
  }

  const deliver = async (
    kind: EmailKind,
    message: { to: string; subject: string; text: string },
  ) => {
    try {
      await sendTransactionalEmail(env, message);
      observer?.(kind, true);
    } catch (error) {
      observer?.(kind, false);
      throw error;
    }
  };

  return betterAuth({
    appName: "GSSC IT Club",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliver("password-reset", {
          to: user.email,
          subject: "Reset your GSSC IT Club platform password",
          text: [
            `Hello ${user.name},`,
            "",
            "A password reset was requested for your GSSC IT Club platform account.",
            "Use this single-use link within one hour:",
            url,
            "",
            "If you did not request this, you can ignore this email.",
          ].join("\n"),
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        await deliver("verification", {
          to: user.email,
          subject: "Verify your GSSC IT Club platform email",
          text: [
            `Hello ${user.name},`,
            "",
            "Verify your email address to activate your GSSC IT Club platform sign-in.",
            "This single-use link expires in one hour:",
            url,
            "",
            "If you did not request this account, you can ignore this email.",
          ].join("\n"),
        });
      },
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

/**
 * Public HTTP authentication uses this factory. Public self-registration
 * remains disabled; future member activation must be invitation-controlled.
 */
export function createAuth(env: CloudflareEnvironment) {
  return buildAuth(env, true);
}

/**
 * This factory is imported only by the local operator CLI. It is not wired to
 * any Worker route and is used solely to create the first verified identity.
 */
export function createBootstrapAuth(
  env: AuthEnvironment,
  observer?: EmailDeliveryObserver,
) {
  if (!env.RESEND_API_KEY?.trim() || !env.EMAIL_FROM?.trim()) {
    return null;
  }
  return buildAuth(env, false, observer);
}
