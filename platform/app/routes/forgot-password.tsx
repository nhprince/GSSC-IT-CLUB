import { Form, Link, useActionData, useNavigation } from "react-router";
import type { Route } from "./+types/forgot-password";

import { cloudflareContext } from "../cloudflare";
import { callAuth, isSameOrigin } from "../lib/auth-forms.server";

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  if (!isSameOrigin(request)) {
    throw new Response("Cross-site requests are not allowed.", { status: 403, statusText: "Forbidden" });
  }

  const formData = await request.formData();
  const email = String(formData.get("email") ?? "").trim();
  if (!email) return { error: "Enter the email address of your account.", sent: false };

  const origin = new URL(request.url).origin;
  const response = await callAuth(env, request, "/api/auth/request-password-reset", {
    email,
    redirectTo: `${origin}/reset-password`,
  });
  if (response?.status === 429) return { error: "Too many attempts. Wait a minute and try again.", sent: false };

  // The same message whether or not the account exists, so addresses cannot be probed.
  return { sent: true as const, error: undefined };
}

export function headers() {
  return { "Cache-Control": "no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reset password · GSSC IT Club" }];
}

export default function ForgotPassword() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";

  return (
    <main className="shell auth-shell">
      <Link className="brand" to="/" aria-label="GSSC IT Club platform home">
        <span className="brand-mark">G</span>
        <span className="brand-copy">
          <strong>GSSC IT CLUB</strong>
          <small>Digital operations</small>
        </span>
      </Link>

      <section className="auth-card" aria-labelledby="forgot-title">
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1 id="forgot-title">Reset your password</h1>

        {actionData?.sent ? (
          <div className="attendance-notice" role="status">
            If an account exists for that address, a single-use reset link has been sent. It is valid for one hour.
          </div>
        ) : (
          <>
            <p className="admin-muted">Enter your account email and we will send you a link to choose a new password.</p>
            {actionData?.error ? <div className="form-error" role="alert">{actionData.error}</div> : null}
            <Form method="post" className="auth-form">
              <label>
                <span>Email address</span>
                <input type="email" name="email" autoComplete="username" required autoFocus maxLength={254} />
              </label>
              <button className="button button-primary" type="submit" disabled={busy}>
                {busy ? "Sending…" : "Send reset link"}
              </button>
            </Form>
          </>
        )}

        <p className="auth-links"><Link to="/sign-in">Back to sign in</Link></p>
      </section>
    </main>
  );
}
