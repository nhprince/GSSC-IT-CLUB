import { createAuth } from "./auth.server";

export { DEFAULT_AFTER_SIGN_IN, safeNextPath } from "./auth-paths.shared";

/** Same-origin check for the forms in this module (login CSRF defence in depth). */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

/**
 * Sends a JSON request through Better Auth's own handler, so its origin check,
 * verified-email rule and rate limiting all apply exactly as for direct API calls.
 */
export async function callAuth(
  env: CloudflareEnvironment,
  request: Request,
  path: string,
  body: Record<string, unknown>,
) {
  const auth = createAuth(env);
  if (!auth) return null;

  const url = new URL(request.url);
  const headers = new Headers({ "Content-Type": "application/json", Origin: url.origin });
  for (const name of ["cookie", "user-agent", "cf-connecting-ip", "x-forwarded-for"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  return auth.handler(
    new Request(new URL(path, url.origin), { method: "POST", headers, body: JSON.stringify(body) }),
  );
}

/** Copies every Set-Cookie (session cookies) from an auth response onto a redirect. */
export function cookiesFrom(response: Response) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  return headers;
}

export async function errorCode(response: Response) {
  try {
    const data = (await response.clone().json()) as { code?: string };
    return data.code ?? "";
  } catch {
    return "";
  }
}
