/** Where people land after signing in when no destination was requested. */
export const DEFAULT_AFTER_SIGN_IN = "/admin/members";

/**
 * Only same-site relative paths are accepted as a post-sign-in destination, so a
 * crafted link can never send someone to another website after they sign in.
 */
export function safeNextPath(value: string | null | undefined) {
  if (!value || typeof value !== "string") return DEFAULT_AFTER_SIGN_IN;
  if (value.length > 500 || !value.startsWith("/")) return DEFAULT_AFTER_SIGN_IN;
  if (value.startsWith("//") || value.startsWith("/\\") || /[\r\n\\]/.test(value)) {
    return DEFAULT_AFTER_SIGN_IN;
  }
  const path = value.split(/[?#]/)[0];
  if (["/sign-in", "/sign-out", "/forgot-password", "/reset-password"].includes(path) || path.startsWith("/api/")) {
    return DEFAULT_AFTER_SIGN_IN;
  }
  return value;
}
