import { Form, Link, redirect, useActionData, useNavigation } from "react-router";
import type { Route } from "./+types/reset-password";

import { cloudflareContext } from "../cloudflare";
import { callAuth, isSameOrigin } from "../lib/auth-forms.server";

export function loader({ request }: Route.LoaderArgs) {
  const params = new URL(request.url).searchParams;
  const token = params.get("token") ?? "";
  return { token, invalid: !token || params.has("error") };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  if (!isSameOrigin(request)) {
    throw new Response("Cross-site requests are not allowed.", { status: 403, statusText: "Forbidden" });
  }

  const formData = await request.formData();
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (password.length < 12 || password.length > 128) {
    return { error: "Choose a password of 12 to 128 characters." };
  }
  if (password !== confirm) return { error: "The two passwords do not match." };

  const response = await callAuth(env, request, "/api/auth/reset-password", { newPassword: password, token });
  if (!response) return { error: "Password reset is not available in this environment." };
  if (response.status === 429) return { error: "Too many attempts. Wait a minute and try again." };
  if (!response.ok) return { error: "This reset link is invalid or has expired. Request a new one." };

  return redirect("/sign-in?reset=1", { headers: { "Cache-Control": "no-store" } });
}

export function headers() {
  // The reset token lives in the URL; never leak it through the Referer header.
  return { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Choose a new password · GSSC IT Club" }];
}

export default function ResetPassword({ loaderData }: Route.ComponentProps) {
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

      <section className="auth-card" aria-labelledby="reset-title">
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1 id="reset-title">Choose a new password</h1>

        {loaderData.invalid ? (
          <>
            <div className="form-error" role="alert">This reset link is invalid or has expired.</div>
            <p className="auth-links"><Link to="/forgot-password">Request a new link</Link></p>
          </>
        ) : (
          <>
            <p className="admin-muted">Use at least 12 characters. Other devices will be signed out.</p>
            {actionData?.error ? <div className="form-error" role="alert">{actionData.error}</div> : null}
            <Form method="post" className="auth-form">
              <input type="hidden" name="token" value={loaderData.token} />
              <label>
                <span>New password</span>
                <input type="password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} autoFocus />
              </label>
              <label>
                <span>Confirm new password</span>
                <input type="password" name="confirm" autoComplete="new-password" required minLength={12} maxLength={128} />
              </label>
              <button className="button button-primary" type="submit" disabled={busy}>
                {busy ? "Saving…" : "Update password"}
              </button>
            </Form>
          </>
        )}
      </section>
    </main>
  );
}
