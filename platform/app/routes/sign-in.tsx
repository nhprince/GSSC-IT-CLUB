import { Form, Link, redirect, useActionData, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/sign-in";

import { cloudflareContext } from "../cloudflare";
import { createAuth } from "../lib/auth.server";
import { callAuth, cookiesFrom, errorCode, isSameOrigin } from "../lib/auth-forms.server";
import { safeNextPath } from "../lib/auth-paths.shared";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const next = safeNextPath(new URL(request.url).searchParams.get("next"));
  const auth = createAuth(env);
  const session = auth ? await auth.api.getSession({ headers: request.headers }) : null;
  if (session?.user?.id) throw redirect(next);
  return { configured: Boolean(auth) };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  if (!isSameOrigin(request)) {
    throw new Response("Cross-site sign-in is not allowed.", { status: 403, statusText: "Forbidden" });
  }

  const formData = await request.formData();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeNextPath(String(formData.get("next") ?? ""));

  if (!email || !password) return { error: "Enter your email address and password." };

  const response = await callAuth(env, request, "/api/auth/sign-in/email", { email, password });
  if (!response) return { error: "Sign-in is not available in this environment." };

  if (response.ok) return redirect(next, { headers: cookiesFrom(response) });

  const code = await errorCode(response);
  if (response.status === 403 || code === "EMAIL_NOT_VERIFIED") {
    return {
      error:
        "Your email address is not verified yet. We have sent a fresh verification link to your inbox; open it, then sign in.",
    };
  }
  if (response.status === 429) return { error: "Too many attempts. Wait a minute and try again." };
  return { error: "Incorrect email address or password." };
}

export function headers() {
  return { "Cache-Control": "no-store" };
}

export function meta({}: Route.MetaArgs) {
  return [{ title: "Sign in · GSSC IT Club" }];
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const [params] = useSearchParams();
  const busy = navigation.state === "submitting";
  const next = safeNextPath(params.get("next"));

  const notice = params.has("reset")
    ? "Your password was updated. Sign in with the new one."
    : params.has("signed-out")
      ? "You have been signed out."
      : null;

  return (
    <main className="shell auth-shell">
      <Link className="brand" to="/" aria-label="GSSC IT Club platform home">
        <span className="brand-mark">G</span>
        <span className="brand-copy">
          <strong>GSSC IT CLUB</strong>
          <small>Digital operations</small>
        </span>
      </Link>

      <section className="auth-card" aria-labelledby="sign-in-title">
        <p className="eyebrow">STAFF AND OFFICERS</p>
        <h1 id="sign-in-title">Sign in</h1>
        <p className="admin-muted">Use the account created for you by the club. Accounts cannot be self-registered.</p>

        {notice ? <div className="attendance-notice" role="status">{notice}</div> : null}
        {actionData?.error ? <div className="form-error" role="alert">{actionData.error}</div> : null}
        {!loaderData.configured ? (
          <div className="form-error" role="alert">Sign-in is not configured in this environment.</div>
        ) : null}

        <Form method="post" className="auth-form">
          <input type="hidden" name="next" value={next} />
          <label>
            <span>Email address</span>
            <input type="email" name="email" autoComplete="username" required autoFocus maxLength={254} />
          </label>
          <label>
            <span>Password</span>
            <input type="password" name="password" autoComplete="current-password" required maxLength={128} />
          </label>
          <button className="button button-primary" type="submit" disabled={busy || !loaderData.configured}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </Form>

        <p className="auth-links">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
      </section>
    </main>
  );
}
